/**
 * shell/proactive-decision.mjs —— 主动决策引擎（R12 批 B，主动性重构设计书 §6）。
 *
 * 输入：意图 + 上下文（会话活性/今日已发/上次发送时刻）。输出：显式决策对象。
 * result 只允许 approve | defer | reject（设计书 §6）；过期是**意图状态**，管线在决策前处理。
 *
 * 十条硬规则（设计书 §6.2，顺序执行，模型不可绕过）——阶段 B 形状：
 *   R0 未知 mode → reject（安全关闭：坏配置不出同意票）
 *   R1 人工暂停 → defer（直到解除；notBefore 不定）
 *   R2 不在 allowedWindow → defer（notBefore = 窗口起点）
 *   R3 会话进行中（pauseOnLiveConversation && target 册活跃）→ defer（30 分钟后复核）
 *   R4 证据不可追溯 → reject（管线预检 evidenceRefs 可解析；这里兜底）
 *   R5 日限达到 → defer（明日窗口起点；B 阶段 sent 恒 0——规则在位，阶段 D 生效）
 *   R6 冷却未到 → defer（notBefore = lastSentAt + minIntervalHours）
 *   R7 待办同目标超 maxPendingPerTarget → defer（防止 approved 堆积）
 *   通过 → approve（reasonCodes 记录通过理由）
 *
 * 阶段 B 铁律（评审约束 B）：**approve 只进观察记录**——本件输出决策对象就停，
 * delivery 模块在阶段 B 不存在；管线不会（也无法）把 approve 变成发送。
 */

export const POLICY_VERSION = 1

/** HH:mm → 当天分钟数；解析失败返回 null（调用方走安全默认）。 */
function parseHHMM(s) {
  const m = /^(\d{1,2})[:：](\d{1,2})$/.exec(String(s ?? '').trim())
  if (!m) return null
  const h = Number(m[1])
  const mi = Number(m[2])
  if (h > 23 || mi > 59) return null
  return h * 60 + mi
}

/** 当前时刻的当天分钟（系统本地钟——窗口判定用宿主本地时间，与灯窗同口径）。 */
function minutesNow(d) {
  return d.getHours() * 60 + d.getMinutes()
}

/** 下一次窗口起点的 ms（今晚已过起点→明天；深夜已过 end→明天起点）。 */
function nextWindowStart(now, startMin, endMin) {
  const d = new Date(now)
  const cur = minutesNow(d)
  const todayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  if (startMin <= endMin) {
    // 同日窗：07:30-23:30 形
    if (cur < startMin) return todayStart + startMin * 60_000
    return todayStart + 86_400_000 + startMin * 60_000
  }
  // 跨午夜窗（22:00-06:00 形）：凌晨（cur < endMin）算今晨已开窗外——下一起点在今晚
  return todayStart + startMin * 60_000 + (cur >= endMin ? 0 : 86_400_000)
}

/**
 * createDecision({ cfg, log, now }) → { decide(intent, ctx), policyVersion }。
 * cfg = cfg.proactive（清洗后的安全形状）；ctx = { liveConversation, sentToday, lastSentAt, evidenceOk, pendingForTarget }。
 */
export function createDecision({ cfg = {}, log = () => {}, now = () => Date.now() } = {}) {
  const mode = String(cfg.mode ?? 'observe')

  function decide(intent, ctx = {}) {
    const t = now()
    const out = (result, reasonCodes, notBefore = null) => ({ intentId: intent.id, result, reasonCodes, notBefore, decidedAt: t, policyVersion: POLICY_VERSION })

    // R0：未知 mode = 安全拒绝（坏配置不出同意票——设计书 §13 坏配置=安全关闭）。
    if (mode !== 'observe' && mode !== 'limited') return out('reject', ['unknown_mode'])
    // R1：人工暂停（优先于一切——设计书 §12 紧急暂停优先于队列和重试）。
    if (ctx.paused === true) return out('defer', ['manual_pause'], null)
    // R2：主动时段窗——**fail-closed**（二轮终审 P1）：任一端解析失败（垃圾配置）都不得跳过
    // 时段闸——安全行为 = defer（意图本身可能没问题，但配置烂的时候不能放行）。
    const startMin = parseHHMM(cfg.allowedWindow?.start)
    const endMin = parseHHMM(cfg.allowedWindow?.end)
    if (startMin == null || endMin == null) {
      return out('defer', ['invalid_allowed_window'], null)
    }
    {
      const cur = minutesNow(new Date(t))
      const inWindow = startMin <= endMin ? cur >= startMin && cur <= endMin : cur >= startMin || cur <= endMin
      if (!inWindow) return out('defer', ['outside_allowed_window'], nextWindowStart(t, startMin, endMin))
    }
    // R3：目标会话进行中——不打断实时对话（设计书 §6.2 规则 6 / §8 P0）。
    if (cfg.pauseOnLiveConversation !== false && ctx.liveConversation === true) {
      return out('defer', ['live_conversation'], t + 30 * 60_000)
    }
    // R4：证据不可追溯（管线预检失败或引用缺失——设计书 §6.2 规则 8）。
    if (ctx.evidenceOk === false || !Array.isArray(intent.reason?.evidenceRefs) || !intent.reason.evidenceRefs.length) {
      return out('reject', ['evidence_untraceable'])
    }
    // R5：日限（只数真实发送成功——B 阶段恒 0，规则在位阶段 D 生效；设计书 §7）。
    const dailyLimit = Math.max(1, Number(cfg.dailySendLimit) || 1)
    if (Number(ctx.sentToday) >= dailyLimit) {
      const d = new Date(t)
      const tomorrow = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 5, 0, 0).getTime()
      return out('defer', ['daily_send_limit'], tomorrow)
    }
    // R6：最短间隔冷却（设计书 §7 minIntervalHours）。
    const minH = Math.max(1, Number(cfg.minIntervalHours) || 12)
    const last = Number(ctx.lastSentAt) || 0
    if (last && t - last < minH * 3600_000) {
      return out('defer', ['cooldown'], last + minH * 3600_000)
    }
    // R7：同目标待办堆积上限（approved 未消费的堆太多 = 时机不对——设计书 §7 maxPendingPerTarget）。
    const maxPending = Math.max(1, Number(cfg.maxPendingPerTarget) || 3)
    if (Number(ctx.pendingForTarget) > maxPending) {
      return out('defer', ['too_many_pending_for_target'], t + 60 * 60_000)
    }
    // 通过（reasonCodes 记录通过依据——可解释性，设计书 §16）。
    return out('approve', ['concrete_reason', 'in_window', 'no_conflict'])
  }

  return { decide, policyVersion: POLICY_VERSION }
}
