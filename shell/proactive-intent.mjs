/**
 * shell/proactive-intent.mjs —— 主动意图账（R12 批 B，主动性重构设计书 §3/§4/§11）。
 *
 * 职责：ProactiveIntent 的持久化、显式状态机、去重、重启恢复。**只管意图的事实与生命周期**，
 * 不判断（decision 的事）、不发送（delivery 的事）、不观察（observer 的事）。
 *
 * 持久化（设计书 §11）：
 *   · proactive/intents.jsonl —— append-only 事件账（created/transition 两种事件，逐条落）；
 *   · proactive/state.json —— 可重建快照（atomicWriteJson；坏了从事件账 rebuild，坏行隔离出声）；
 *   · 重启恢复 = 从事件账重放（recover()），delivering 态在阶段 B 不存在（零外发）。
 *
 * 状态机（设计书 §4，显式迁移表——非法跳转 throw，禁止任意覆盖）：
 *   pending → approved | deferred | rejected | expired | cancelled
 *   approved → delivering | expired | cancelled      （delivering 在阶段 B 不可达——零外发）
 *   deferred → pending | expired | cancelled         （deferred ≠ 失败：复核后可回 pending）
 *   delivering → sent | failed
 *   sent → observing
 *   observing → closed
 *   rejected / expired / cancelled / closed = 终态
 *
 * 去重（设计书 §3.4）：dedupeKey = source|reasonCode|target.scene|首证据引用。
 *   活意图（非终态且未过期）撞 key → 拒建（合并语义）；终态撞 key → 允许新建但记 relatedTo
 *   （新证据关联旧意图——不复活旧意图本身）。
 */

import { join } from 'node:path'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { atomicWriteJson } from '../dsh-remember/lib/store.js'

/** 全部合法状态（设计书 §4 表）。 */
export const INTENT_STATUSES = ['pending', 'approved', 'deferred', 'rejected', 'expired', 'cancelled', 'delivering', 'sent', 'failed', 'observing', 'closed']
/** 终态（不可再迁移）。 */
export const TERMINAL_STATUSES = ['rejected', 'expired', 'cancelled', 'closed']

/** 显式状态机：from → 允许的 to 集合。 */
export const STATUS_TRANSITIONS = {
  pending: ['approved', 'deferred', 'rejected', 'expired', 'cancelled'],
  approved: ['delivering', 'expired', 'cancelled'],
  deferred: ['pending', 'expired', 'cancelled'],
  rejected: [],
  expired: [],
  cancelled: [],
  delivering: ['sent', 'failed'],
  sent: ['observing'],
  observing: ['closed'],
  closed: [],
}

/** 非法跳转真话（状态机不能被绕过——设计书 §4「禁止任意覆盖」）。 */
export function assertTransition(from, to) {
  const allowed = STATUS_TRANSITIONS[from]
  if (!allowed) throw new Error(`intent 状态机：未知状态 ${from}`)
  if (!allowed.includes(to)) {
    throw new Error(`intent 状态机：${from} → ${to} 是非法跳转（允许：${allowed.join('/') || '无——终态'}）`)
  }
}

/** 去重键（设计书 §3.4：稳定 dedupeKey，不只靠时间窗）。证据引用取自 reason.evidenceRefs[0]。 */
export function dedupeKeyOf({ source, reasonCode, target, reason }) {
  return [source, reasonCode, target?.scene ?? '', reason?.evidenceRefs?.[0] ?? ''].join('|')
}

/** 意图草稿校验（缺真话字段就拒建——意图不允许没有理由，设计书 §3.1）。 */
function validateDraft(d) {
  const bad = (why) => new Error(`intent 草稿不合法：${why}`)
  if (!d || typeof d !== 'object') throw bad('不是对象')
  if (!['memory', 'event', 'session', 'body', 'urge', 'followup'].includes(d.source)) throw bad(`source 不在值域（${d.source}）`)
  if (!['unfinished_topic', 'remembered_commitment', 'new_event_to_share', 'meaningful_followup', 'body_silence', 'body_expression', 'urge_signal'].includes(d.reasonCode)) throw bad(`reasonCode 不在值域（${d.reasonCode}）`)
  if (!['start_conversation', 'continue_topic', 'share_event', 'fulfill_commitment'].includes(d.action)) throw bad(`action 不在值域（${d.action}）`)
  if (!d.target?.scene) throw bad('target.scene 缺（目标身份不明确不生成可执行意图）')
  if (!d.reason?.summary) throw bad('reason.summary 缺（不允许没有理由的主动意图）')
  if (!Array.isArray(d.reason.evidenceRefs) || !d.reason.evidenceRefs.length) throw bad('reason.evidenceRefs 缺（证据必须可追溯）')
}

/**
 * createIntentStore({ dir, log, now }) → { create, get, list, transition, expireDue, counts, stateSnapshot }。
 * dir = <shellDir>/proactive（intents.jsonl + state.json 住这）。
 */
export function createIntentStore({ dir, log = () => {}, now = () => Date.now() } = {}) {
  if (!dir) throw new Error('intent store：dir 缺（proactive/ 数据家）')
  const eventsFile = join(dir, 'intents.jsonl')
  const stateFile = join(dir, 'state.json')

  // 内存视图：从事件账重放（构造时一次；之后随迁移同步前进）。
  const intents = new Map() // id → 当前意图视图（含 status/dedupeKey/relatedTo/...）
  let seq = 0

  function loadEvents() {
    if (!existsSync(eventsFile)) return []
    const out = []
    const lines = readFileSync(eventsFile, 'utf8').split('\n').filter(Boolean)
    for (const l of lines) {
      try {
        out.push(JSON.parse(l))
      } catch {
        log(`intent 事件账坏行隔离（不静默）：${l.slice(0, 60)}…——坏行跳过，好行照读（D-3 同族）。`)
      }
    }
    return out
  }

  function applyEvent(ev) {
    if (ev.type === 'created') {
      intents.set(ev.intent.id, { ...ev.intent })
      const n = Number(String(ev.intent.id).split('_')[2])
      if (Number.isFinite(n) && n > seq) seq = n
    } else if (ev.type === 'transition') {
      const cur = intents.get(ev.id)
      if (!cur) return
      // 二轮评审验收问题 2：重放必须过状态机——非法迁移（手改/损坏痕迹）跳过不执行，终态不复活
      try {
        assertTransition(cur.status, ev.to)
      } catch (err) {
        log('intent 事件账重放：非法迁移跳过（' + cur.id + ' ' + cur.status + '→' + ev.to + '）——' + String(err.message).slice(0, 80))
        return
      }
      cur.status = ev.to
      cur.decision = ev.decision ?? cur.decision ?? null
      if (ev.notBefore !== undefined) cur.notBefore = ev.notBefore
    }
  }

  function rebuild() {
    intents.clear()
    seq = 0
    for (const ev of loadEvents()) applyEvent(ev)
    snapshot()
  }

  function snapshot() {
    try {
      atomicWriteJson(stateFile, { v: 1, at: now(), intents: Object.fromEntries(intents) }, 0o600)
    } catch (err) {
      log(`intent 快照写不进（${String(err?.message ?? err).slice(0, 100)}）——事件账仍在，重启可重建。`)
    }
  }

  function appendEvent(ev) {
    mkdirSync(dir, { recursive: true })
    appendFileSync(eventsFile, JSON.stringify(ev) + '\n', 'utf8')
  }

  // 构造即恢复（设计书 §11：重启时从事件账恢复意图状态）。
  rebuild()

  /**
   * 建意图（带去重）。返回 { created:true, intent } 或 { created:false, why, existingId? }。
   * 终态撞 key → 允许新建但带 relatedTo（新证据关联，不复活旧意图——设计书 §3.4）。
   */
  function create(d) {
    validateDraft(d)
    const key = dedupeKeyOf(d)
    for (const cur of intents.values()) {
      if (cur.dedupeKey !== key) continue
      const live = !TERMINAL_STATUSES.includes(cur.status) && (Number(cur.expiresAt) || 0) > now()
      if (live) {
        return { created: false, why: `同 dedupeKey 活意图已存在（${cur.id}，${cur.status}）——合并语义，不重复建（§3.4）`, existingId: cur.id }
      }
    }
    seq += 1
    const id = `pi_${now().toString(36)}_${seq}`
    const intent = {
      version: 1,
      id,
      dedupeKey: key,
      source: d.source,
      reasonCode: d.reasonCode,
      target: { channel: d.target.channel ?? 'qq', scene: d.target.scene },
      action: d.action,
      reason: { summary: String(d.reason.summary).slice(0, 200), evidenceRefs: d.reason.evidenceRefs.map(String) },
      priority: d.priority ?? 'normal',
      urgency: d.urgency ?? 'low',
      createdAt: now(),
      notBefore: Number(d.notBefore) || 0,
      expiresAt: Number(d.expiresAt) || now() + 48 * 3600_000, // 缺省 48h 有效期（值得现在处理的理由才有效）
      status: 'pending',
      decision: null,
      delivery: null,
      feedback: null,
      relatedTo: d.relatedTo ?? [],
    }
    appendEvent({ v: 1, at: now(), type: 'created', intent })
    applyEvent({ type: 'created', intent })
    snapshot()
    return { created: true, intent }
  }

  function get(id) {
    return intents.get(String(id)) ?? null
  }

  function list({ status } = {}) {
    const all = [...intents.values()]
    return status ? all.filter((i) => i.status === status) : all
  }

  /** 显式迁移（非法跳转 throw——调用方捕获落真话）。 */
  function transition(id, to, { decision = undefined, notBefore = undefined } = {}) {
    const cur = intents.get(String(id))
    if (!cur) throw new Error(`intent 不存在：${id}`)
    assertTransition(cur.status, to)
    const ev = { v: 1, at: now(), type: 'transition', id: cur.id, from: cur.status, to, ...(decision !== undefined ? { decision } : {}), ...(notBefore !== undefined ? { notBefore } : {}) }
    appendEvent(ev)
    applyEvent(ev)
    snapshot()
    return intents.get(cur.id)
  }

  /** 到期意图批量关（设计书 §4：超过 expiresAt → expired；重启恢复后也不复活）。 */
  function expireDue() {
    const t = now()
    const out = []
    for (const cur of intents.values()) {
      if (TERMINAL_STATUSES.includes(cur.status)) continue
      if ((Number(cur.expiresAt) || 0) <= t && STATUS_TRANSITIONS[cur.status].includes('expired')) {
        transition(cur.id, 'expired')
        out.push(cur.id)
      }
    }
    return out
  }

  function counts() {
    const out = {}
    for (const s of INTENT_STATUSES) out[s] = 0
    for (const cur of intents.values()) out[cur.status] = (out[cur.status] ?? 0) + 1
    out.total = intents.size
    return out
  }

  function stateSnapshot() {
    return { v: 1, at: now(), intents: Object.fromEntries(intents) }
  }

  return { create, get, list, transition, expireDue, counts, stateSnapshot, rebuild }
}
