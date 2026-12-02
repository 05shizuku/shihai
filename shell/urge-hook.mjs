/**
 * shell/urge-hook.mjs —— urge 灯钩子（R6 壳批 C，施工稿 §2.6 #30 / §3.2 钩子总线行 / §3.3「主动」）。
 *
 * 裁决器语义逐字继承 dsh-reach（说明书 L24 四道闸链的宿主半边）：parseUrge / renderUrgeText
 * 直接 import `dsh-reach/lib/reach.js` 单实现复用（不写第二套认灯/渲染——六版纪律同族）。
 * 壳不重复裁决：亮没亮、干不干跑、新鲜度、票号、时段双保险全在 parseUrge（reach 侧同款）；
 * 冷却/日池/安静段的日常裁决在 amikar 侧 urge.mjs——壳只认「亮着且未消费」。
 *
 * 消费语义（同票不叫第二次，reach lastUrgeToken 同款）：
 *   ① 总线幂等：任务对象 id = `proactive-${token}`，bus.publish 对同 id 去重（L243，进程内）；
 *   ② 落盘凭据：<shellDir>/urge-consumed.json 记已消费票号（进程重启后仍不二叫——
 *      reach 的 state.lastUrgeToken 同位；cap 100 条 FIFO，壳不是日志系统）。
 *   消费标记在本拍轮次走完后落（reach runUrgeWake 的记账时点同款：叫过了就算，说不说由她）。
 *   部署日注：§3.3 的「消费标记回写 urge 侧」= amikar 侧灯的自清协议（同 reach 只读不写灯的
 *   单写者纪律，壳不碰别人家的文件）；壳侧凭据即本文件的消费账。
 *
 * 场景（#30）：壳会话（scene=private:<uid>，受众=companion）——目标册解析顺序：
 *   opts.targetScene（测试/部署显式点名）→ 会话账里最近一册 qq-private-*（同伴私聊白名单场，
 *   白名单即同伴）→ 冷启动兜底 'private:companion'（打真话；部署日由桥侧白名单落真形）。
 *
 * 挂载（server.mjs 追加位）：cfg.urgeStatePath 缺省空 = 钩子休眠（路径进配置不进稿；
 * 生产并存期壳不认灯——reach 在 DSH 侧照役，切换日才轮到壳）。tick 每分钟一拍（#32 心跳同族），
 * alive 谓词（锁在自家手）为假时自停——壳停了灯钩子不留悬空拍。
 */

import { join } from 'node:path'
import { readJsonSafe, atomicWriteJson } from '../dsh-remember/lib/store.js'
import { parseUrge, renderUrgeText } from '../dsh-reach/lib/reach.js'

/** 灯的保鲜窗（施工稿 #30：litAt 保鲜 15 分钟——比 reach 缺省 10 分钟宽，批 C 口径，出处=施工稿）。 */
export const URGE_FRESH_MS = 15 * 60_000
/** tick 拍距：一分钟（#32 壳心跳同族拍；测试可注入更短）。 */
export const URGE_TICK_MS = 60_000
/** 消费凭据账的容量（FIFO；票号是账本 id 形，不属隐私，但壳一切账面有界）。 */
const CONSUMED_CAP = 100
/** 冷启动兜底场（真话注记随行；部署日由桥白名单落真形）。 */
const FALLBACK_SCENE = 'private:companion'

/** 消费凭据账：<shellDir>/urge-consumed.json { v:1, tokens: { <token>: <atMs> } }。 */
function consumedFile(shellDir) {
  return join(shellDir, 'urge-consumed.json')
}

function readConsumed(shellDir) {
  const raw = readJsonSafe(consumedFile(shellDir), null)
  const tokens = raw && typeof raw.tokens === 'object' && !Array.isArray(raw.tokens) ? raw.tokens : {}
  return tokens
}

function markConsumed(shellDir, token, atMs, log) {
  const tokens = readConsumed(shellDir)
  tokens[String(token)] = atMs
  // FIFO 容量：按消费时刻留最新 CONSUMED_CAP 条。
  const keep = Object.entries(tokens)
    .sort((a, b) => (Number(b[1]) || 0) - (Number(a[1]) || 0))
    .slice(0, CONSUMED_CAP)
  try {
    atomicWriteJson(consumedFile(shellDir), { v: 1, tokens: Object.fromEntries(keep) }, 0o600)
  } catch (err) {
    log(`urge 消费凭据写不进（${String(err?.message ?? err).slice(0, 120)}）——重启后同票可能再叫一声（真话记档）。`)
  }
}

/** 目标册解析（见头注顺序）。 */
function resolveScene(sessions, targetScene, log) {
  const explicit = String(targetScene ?? '').trim()
  if (explicit) return explicit
  try {
    const books = (sessions?.list?.() ?? [])
      .filter((b) => typeof b?.sid === 'string' && b.sid.startsWith('qq-private-'))
      .filter((b) => Number(b?.lastAt) > 0)
      .sort((a, b) => (Number(b.lastAt) || 0) - (Number(a.lastAt) || 0))
    if (books.length) {
      const uid = books[0].sid.slice('qq-private-'.length)
      if (uid) return `private:${uid}` // QQ 号是数字字母，sid 清洗不伤形（会话账 sid 规则，sessions.mjs SID_SAFE）
    }
  } catch { /* 账读不出走兜底（真话随行） */ }
  log('urge 目标册：会话账里没有 qq-private 册——用冷启动兜底场 private:companion（部署日由桥白名单落真形）。')
  return FALLBACK_SCENE
}

/**
 * createUrgeHook({ cfg, bus, sessions, proactive, shellDir, log, now, alive, targetScene, freshMs })
 * → { tick(), start(opts), stop(), describe() }。
 * cfg.urgeStatePath：amikar 侧灯文件路径（state/urge.json；缺省空 = 休眠）。
 */
export function createUrgeHook({ cfg = {}, bus, sessions = null, proactive = null, shellDir, log = () => {}, now = () => Date.now(), alive = null, targetScene = '', freshMs = URGE_FRESH_MS } = {}) {
  if (!bus || typeof bus.publish !== 'function') throw new Error('urge-hook：bus 缺——灯钩子经总线走任务对象（注册表语义，§3.2）。')
  if (!proactive) throw new Error('urge-hook：proactive 缺——主动回话路径不另起第二条（proactive.mjs 单实现）。')
  const lampPath = String(cfg.urgeStatePath ?? '').trim()
  let timer = null
  let running = false

  /** 一拍：认灯 → 未消费 → 组任务对象 kind:'proactive' → 总线（钩子里跑主动回话）→ 记消费。 */
  async function tick() {
    if (!lampPath) return { fired: false, why: 'urgeStatePath 未配置——钩子休眠（路径进配置不进稿）。' }
    if (typeof alive === 'function' && !alive()) {
      stop()
      return { fired: false, why: '壳锁已不在手——灯钩子自停（不留悬空拍）。' }
    }
    const lamp = readJsonSafe(lampPath, null)
    // R11：灯窗透传（与 /web/urge 同款——parseUrge 的时段双保险跟随壳配置的 lampWindow*，未配置回退档）
    const sig = parseUrge(lamp, now(), {
      urgeFreshMs: freshMs,
      ...(cfg && cfg.lampWindowStart !== undefined ? { lampWindowStart: cfg.lampWindowStart } : {}),
      ...(cfg && cfg.lampWindowEnd !== undefined ? { lampWindowEnd: cfg.lampWindowEnd } : {}),
    })
    if (!sig.ok) return { fired: false, why: `灯不接：${sig.why}` }
    const token = sig.urge.token
    if (readConsumed(shellDir)[token]) return { fired: false, why: '同票已消费（不二叫，reach lastUrgeToken 同款）。' }
    const t = now()
    const task = {
      v: 1,
      kind: 'proactive', // 任务对象冻结值域内的 kind（说明书 §十一 L227–263）——事件对象零扩展的核对口径见 proactive.mjs 头注
      id: `proactive-${token}`,
      at: t,
      scene: resolveScene(sessions, targetScene, log),
      target: '',
      payload: { text: renderUrgeText(sig.urge) }, // 裁决器文案单实现复用（reach.js renderUrgeText）
      originRefs: [token], // litAt/token 即凭据（§3.3）
      priority: 'urge 主动',
    }
    log(`urge 灯接了（票 ${token.slice(0, 24)}，强度 ${sig.urge.intensity}）——任务对象进总线。`)
    const r = await bus.publish(task) // 总线幂等（同 id 去重）+ 失败可见（L244）
    if (r.duplicate) return { fired: false, why: '总线幂等去重：同票这一进程里已经走过（不二叫）。' }
    const hookResult = (r.results ?? []).find((x) => x.name === 'shell:urge-proactive') ?? null
    const reply = hookResult?.ok ? hookResult.value : null
    if (!hookResult) {
      log(`urge 总线没人接（handled=${r.handled}）——挂载位丢了，真话记档；票照记消费（防死循环重发）。`)
    } else if (!hookResult.ok) {
      log(`urge 钩子失败（${hookResult.code ?? 'HOOK_THREW'}）：${String(hookResult.error ?? '').slice(0, 160)}`)
    }
    markConsumed(shellDir, token, t, log) // 叫过了就算（reach 记账时点同款）
    return { fired: true, token, reply, duplicateChecked: true }
  }

  function tickGuarded() {
    if (running) return
    running = true
    tick()
      .catch((err) => log(`urge tick 异常（真话）：${String(err?.stack ?? err?.message ?? err).slice(0, 200)}`))
      .finally(() => {
        running = false
      })
  }

  /** 起拍（server 挂载位调；opts.intervalMs 测试注入）。返回 stop。 */
  function start({ intervalMs = URGE_TICK_MS } = {}) {
    if (timer) return stop
    const ms = Math.max(10, Number(intervalMs) || URGE_TICK_MS)
    timer = setInterval(tickGuarded, ms)
    if (typeof timer.unref === 'function') timer.unref()
    log(`urge 灯钩子起拍（${Math.round(ms / 1000)}s/拍）${lampPath ? `：灯=${lampPath}` : '：urgeStatePath 未配置，拍空转（休眠）'}。`)
    return stop
  }

  function stop() {
    if (timer) {
      clearInterval(timer)
      timer = null
      log('urge 灯钩子停拍。')
    }
  }

  /** 观测面（零原文零票号全文）。 */
  function describe() {
    return {
      mounted: Boolean(lampPath),
      lampPath,
      freshMs,
      consumedCount: Object.keys(readConsumed(shellDir)).length,
      ticking: Boolean(timer),
    }
  }

  return { tick, start, stop, describe }
}
