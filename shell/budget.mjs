/**
 * shell/budget.mjs —— 双维熔断闸（M2.5，吸收《DSH可执行任务书》§3.1.1 硬闸门哲学）：
 *   她可以 7×24 自主干活，但必须有刹车型安全带——token/费用超限 = 硬熔断，不是提示词承诺。
 *
 * 维度（v1 落地 token 维度；CNY 维度缺价格表，配置位预留不造假闸）：
 *   · 单日全局：本地自然日滚动的 token 硬上限（usage.jsonl 当日 usageIn+usageOut 求和）；
 *   · 单任务：agent-loop 的 usageTotal 已是单轮计量 + MAX_TOOL_ROUNDS×2 封顶（已有飞跑保护）。
 *
 * 数据真源：usage.jsonl（append-only，壳进程唯一写者）——启动回放当日行得初始累计，
 * 之后 record() 内存增量（真源不变：重启即从盘上重算，零持久化新格式）。
 *
 * 行为：
 *   · preflight()：跨日自动重置；达 100% → { ok:false, truth 人话 }（agent-loop 抛
 *     ChannelError('BUDGET_TRIPPED')——responder NOT_OUTAGE_CODES 收纳 =「通道活着、错在请求」族，
 *     不触发断供竿，人话原样进对话流）；达 warnPct → 一次性预警（log + status 亮黄，不阻塞）。
 *   · record(in, out)：每次模型调用后累加（agent-loop 的 summary/主/压缩重试三处挂点）。
 *   · status()：{ enabled, dayKey, used, limit, pct, tripped, warned }（/web/budget + 底栏灯）。
 *
 * 零依赖；审计走 log（壳日志）——audit.jsonl 写面留在 server 接线（v1.1）。
 * 已知第 4 消费点：shell/lib/channel-test.mjs（维护者手动通道测试/健康缓存）直连模型——
 * 不走本闸、不落 usage.jsonl（手动触发量小；边界如实记，M2.5 复审核注）。
 *
 * ★覆盖边界（M2.5 复审②）：本闸只闸**壳对话引擎自身**的模型调用（agent-loop 三处挂点）。
 *   DSH 侧消耗（teammate 会话、DSH 宿主内模型调用）不在本闸——那本账在 DSH 侧，别把
 *   「识海熔断了她还烧」当错觉，它是设计边界；立项书「usage.jsonl 按 sid 分账」说的是
 *   壳账本内部维度，两本账不混。BUDGET_DEFAULTS 与 config.mjs 双定义同值——护栏真源在
 *   config.sanitize（下限 100_000），本文件的 Math.max(1,…) 只是直调兜底。
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const BUDGET_DEFAULTS = { enabled: true, dailyEnabled: false, dailyTokenLimit: 25_000_000, warnPct: 80, maxTurnTokens: 2_000_000 }
// 2026-12-06 维护者拍板：①单日总闸**先不启用**（dailyEnabled:false——她与群友的真实协作量大，
// 单日额度等量测数据攒够再定阈值启用）②单轮闸放宽到 2M（群友可能让她看插件图纸/长文档，
// 一轮消耗会很大；2M 纯防失控不防工作；sanitize 上限同步 5M）。

function dayKeyOf(ms) {
  const d = new Date(ms)
  const p = (x) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function createBudget({ cfg, shellDir, log = () => {}, now = () => Date.now() } = {}) {
  const conf = cfg && typeof cfg === 'object' ? cfg : {}
  // v2.0 设置中心：配置可变（applyCfg 原地热更新——闭包同一实例，loop/web 面的引用全部照旧生效）
  let enabled = conf.enabled !== false
  let dailyEnabled = conf.dailyEnabled === true // M-B 单日总闸开关（2026-12-06 维护者拍板：缺省不启用，等量测数据）
  let limit = Math.max(1, Math.floor(Number(conf.dailyTokenLimit) || BUDGET_DEFAULTS.dailyTokenLimit))
  let warnPct = Math.min(100, Math.max(1, Math.floor(Number(conf.warnPct) || BUDGET_DEFAULTS.warnPct)))
  let maxTurnTokens = Math.min(5_000_000, Math.max(20_000, Math.floor(Number(conf.maxTurnTokens) || BUDGET_DEFAULTS.maxTurnTokens)))
  /** v2.0 设置中心热更新：sanitize 后的 budget 段原地生效（不改闭包引用——loop 挂点无需重建）。 */
  function applyCfg(next) {
    const c = next && typeof next === 'object' ? next : {}
    enabled = c.enabled !== false
    dailyEnabled = c.dailyEnabled === true
    limit = Math.max(1, Math.floor(Number(c.dailyTokenLimit) || BUDGET_DEFAULTS.dailyTokenLimit))
    warnPct = Math.min(100, Math.max(1, Math.floor(Number(c.warnPct) || BUDGET_DEFAULTS.warnPct)))
    maxTurnTokens = Math.min(5_000_000, Math.max(20_000, Math.floor(Number(c.maxTurnTokens) || BUDGET_DEFAULTS.maxTurnTokens)))
    log(`预算闸：配置热更新（${enabled ? '开' : '关'} · 单日${dailyEnabled ? '闸' : '只记'} · 单轮 ${maxTurnTokens.toLocaleString()} · 单日 ${limit.toLocaleString()} · 预警 ${warnPct}%）。`)
    return status()
  }
  const usageFile = join(shellDir, 'usage.jsonl')

  const st = { dayKey: dayKeyOf(now()), used: 0, warned: false, tripped: false }

  function rollIfNeeded(nw) {
    const dk = dayKeyOf(nw)
    if (dk === st.dayKey) return
    st.dayKey = dk
    st.used = 0
    st.warned = false
    st.tripped = false
    log(`预算闸：跨日重置（${dk}，昨日累计清零，队列解锁）。`)
  }

  // 启动回放：当日行求和（append-only 文件整读一次——190KB 级毫秒；坏行真话跳过不假装）
  try {
    if (existsSync(usageFile)) {
      const dk = st.dayKey
      for (const line of readFileSync(usageFile, 'utf8').split('\n')) {
        if (!line.trim()) continue
        try {
          const r = JSON.parse(line)
          if (r && dayKeyOf(Number(r.at)) === dk) st.used += (Number(r.usageIn) || 0) + (Number(r.usageOut) || 0)
        } catch { /* 坏行跳过（账不撒谎——坏行不计入也不静默吞文件） */ }
      }
      if (st.used >= limit) st.tripped = true
      log(`预算闸：当日回放 ${st.used.toLocaleString()} / ${limit.toLocaleString()} tok（${usageFile}）。`)
    }
  } catch (err) {
    log(`预算闸：usage.jsonl 回放读不出（${String(err?.message ?? err).slice(0, 120)}）——按 0 起算（真话见日志）。`)
  }

  function preflight(nw) {
    rollIfNeeded(nw ?? now())
    if (!enabled) return { ok: true }
    if (!dailyEnabled) return { ok: true } // M-B 单日总闸停用（维护者拍板）——单轮闸（checkTurn）仍独立在岗
    if (st.tripped || st.used >= limit) {
      if (!st.tripped) {
        st.tripped = true
        log(`预算闸：硬熔断（今日 ${st.used.toLocaleString()} / ${limit.toLocaleString()} tok）——新调用拒绝，跨日自动解锁。`)
      }
      return {
        ok: false,
        code: 'BUDGET_TRIPPED',
        truth: `今日预算已熔断（${st.used.toLocaleString()} / ${limit.toLocaleString()} tok）——队列锁定：跨日自动解锁，或由维护者在 config.json 的 budget 段提额。`,
      }
    }
    const pct = Math.min(999, Math.round((st.used / limit) * 100))
    if (pct >= warnPct && !st.warned) {
      st.warned = true
      log(`预算闸：今日用量 ${pct}%（${st.used.toLocaleString()} / ${limit.toLocaleString()} tok）——预警一次（不阻塞，达 100% 硬熔断）。`)
    }
    return { ok: true, pct }
  }

  function record(inTok, outTok, nw) {
    rollIfNeeded(nw ?? now())
    if (!enabled) return
    st.used += (Number(inTok) || 0) + (Number(outTok) || 0) // 单日闸停用（dailyEnabled:false）时**照常累计**——status 仍可见当日总量，只是不触顶
    if (dailyEnabled && st.used >= limit && !st.tripped) {
      st.tripped = true
      log(`预算闸：调用后触顶（今日 ${st.used.toLocaleString()} / ${limit.toLocaleString()} tok）——下一次调用起拒绝。`)
    }
  }

  /** M-B-1 单轮熔断（任务书 §3.1.1 单任务维度）：tool loop 每轮结束后拿累计用量查——
   *  超 maxTurnTokens（缺省 80k）即拒（人话真话，BUDGET_TRIPPED 族，不进断供竿）。
   *  防「一轮对话里的工具循环无限烧」——单日闸管总量，这把管单轮。 */
  function checkTurn(turnTokens) {
    if (!enabled) return { ok: true }
    const used = Number(turnTokens) || 0
    if (used > maxTurnTokens) {
      return {
        ok: false,
        code: 'BUDGET_TRIPPED',
        truth: `单轮用量已超限（${used.toLocaleString()} / ${maxTurnTokens.toLocaleString()} tok）——这一轮的工具循环被刹住（单日总闸之外的单轮硬闸；提额见 config.json 的 budget.maxTurnTokens，或把任务拆小）。`,
      }
    }
    return { ok: true, pct: Math.min(999, Math.round((used / maxTurnTokens) * 100)) }
  }

  function status(nw) {
    rollIfNeeded(nw ?? now())
    const pct = Math.min(999, Math.round((st.used / limit) * 100))
    return {
      enabled,
      dailyEnabled, // M-B：单日总闸开关（false=只记不闸——底栏灯据此隐藏预警/熔断态）
      dayKey: st.dayKey,
      used: st.used,
      limit,
      pct,
      tripped: dailyEnabled && (st.tripped || st.used >= limit),
      warned: dailyEnabled && (st.warned || pct >= warnPct),
      warnPct,
      maxTurnTokens,
    }
  }

  return { preflight, record, checkTurn, status, applyCfg }
}

