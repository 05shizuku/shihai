/**
 * lib/adjudication.js —— R13.2 锚点冲突裁决账（设计书 §3 + 维护者五约束）。
 *
 * 职责：锚点冲突的**独立审计账**——detected/pending/adjudicated 状态机、append-only 事件账、
 * 双轨裁决（她/维护者，adjudicator 字段记来源）、**崩溃安全的事务恢复**（阻塞验收项）。
 *
 * 事务模式（append-only 审计 ≠ 业务状态天然可靠——终审警示的兑现）：
 *   ①append 意图事件（status: executing, decision 已定）
 *   ②执行节点变更（supersede/换旗/建新节点——全部幂等）
 *   ③append 完成事件（status: adjudicated, resolvedAt）
 *   ↳ 重启时 recover()：找 executing 无完成事件的事务 → 重新执行节点变更（幂等）→ 补完成事件。
 *
 * 状态机（设计书 §五约束 1）：pending → adjudicated（keep_anchor | replace_anchor | split_memory）。
 *   detected 即 pending（规则命中 = 冲突候选进入待裁决——不存在跳过 pending 的路径）。
 */

import { join } from 'node:path'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'

/** 裁决决策值域（设计书 §3.3 三种显式裁决）。 */
export const ADJUDICATION_DECISIONS = ['keep_anchor', 'replace_anchor', 'split_memory']

/** 事件账的一行（append-only）。 */
function appendEvent(file, ev) {
  mkdirSync(join(file, '..'), { recursive: true })
  appendFileSync(file, JSON.stringify(ev) + '\n', 'utf8')
}

/**
 * createAdjudicationLedger({ dir, log, now, execute })
 *   execute(decision, record) → 节点变更的执行器（由调用方注入——replace/split 的具体动作），
 *   必须幂等（重复执行无副作用）；返回 truthy = 执行成功。
 * recover()：重启恢复——executing 无完成事件的事务重跑 execute 并补完成事件。
 */
export function createAdjudicationLedger({ dir, log = () => {}, now = () => Date.now(), execute = null } = {}) {
  if (!dir) throw new Error('adjudication ledger：dir 缺')
  const file = join(dir, 'anchor-adjudications.jsonl')

  function loadAll() {
    if (!existsSync(file)) return []
    const out = []
    for (const l of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
      try {
        out.push(JSON.parse(l))
      } catch {
        log('裁决账坏行隔离（不静默）：' + l.slice(0, 60) + '…')
      }
    }
    return out
  }

  /** 按 eventId 折叠出当前记录（detected/pending/adjudicated/executing/adjudicated-done）。 */
  function fold(events) {
    const byId = new Map()
    for (const ev of events) {
      if (ev.type === 'detected') {
        byId.set(ev.eventId, { ...ev, status: 'pending', decision: null, resolvedAt: null })
      } else if (ev.type === 'executing') {
        const cur = byId.get(ev.eventId)
        if (cur) cur.status = 'executing'
      } else if (ev.type === 'adjudicated') {
        const cur = byId.get(ev.eventId)
        if (cur) {
          cur.status = 'adjudicated'
          cur.decision = ev.decision
          cur.adjudicator = ev.adjudicator ?? cur.adjudicator
          cur.reason = ev.reason ?? cur.reason
          cur.resolvedAt = ev.resolvedAt ?? now()
        }
      }
    }
    return byId
  }

  /**
   * 冲突候选入账（detected = pending）：锚门命中 + 规则版冲突启发命中时调用。
   * 重复检测：同 anchorId+challengerId 且未终态 → 返回既有记录（不重复建——约束 4）。
   */
  function detect({ anchorId, challengerId, anchorText, challengerText, challengerStatus, ruleHits, meta }) {
    const all = loadAll()
    const folded = fold(all)
    for (const rec of folded.values()) {
      // R13.2 终审修正（独立验收员低危项①）：重复检测挡一切未终态（pending/executing）——
      // 崩溃恢复窗口内同对候选不再建冗余记录；已裁决（adjudicated）的旧候选允许新证据重新触发。
      if (rec.anchorId === anchorId && rec.challengerId === challengerId && rec.status !== 'adjudicated') {
        return { created: false, eventId: rec.eventId, why: '同锚同挑战者的待裁决记录已存在（约束 4：重复检测）' }
      }
    }
    const eventId = 'adj_' + now().toString(36) + '_' + folded.size
    const ev = {
      v: 1,
      type: 'detected',
      eventId,
      at: now(),
      anchorId,
      challengerId,
      anchorText: String(anchorText ?? '').slice(0, 200),
      challengerText: String(challengerText ?? '').slice(0, 200),
      challengerStatus: String(challengerStatus ?? 'unchecked'),
      ruleHits: (ruleHits ?? []).map(String).slice(0, 6),
      adjudicator: meta?.adjudicator ?? null,
      meta: meta ?? {},
    }
    appendEvent(file, ev)
    log(`裁决账：冲突候选入账 ${eventId}（锚 ${anchorId} ← 挑战 ${challengerId}，${challengerStatus}）——pending 待裁决`)
    return { created: true, eventId, record: fold([ev, ...[]]).get(eventId) ?? fold(loadAll()).get(eventId) }
  }

  /** 待裁决清单。 */
  function pending() {
    const folded = fold(loadAll())
    return [...folded.values()].filter((r) => r.status === 'pending')
  }

  function get(eventId) {
    return fold(loadAll()).get(String(eventId)) ?? null
  }

  /**
   * 显式裁决（双轨：adjudicator 记来源——'amikar' | 'maintainer' | …）。
   * 两阶段：①append executing（意图）→ ②execute()（节点变更，幂等）→ ③append adjudicated（完成）。
   * 崩溃恢复：executing 无完成 → recover() 重跑 execute（幂等）→ 补完成。
   */
  function adjudicate(eventId, { decision, adjudicator, reason, evidence = [], meta = null } = {}) {
    if (!ADJUDICATION_DECISIONS.includes(decision)) {
      return { ok: false, why: `decision 不在值域（${ADJUDICATION_DECISIONS.join('/')}），收到：${decision}` }
    }
    if (!String(adjudicator ?? '').trim()) {
      return { ok: false, why: '裁决必须记录 adjudicator（约束：人和系统都可裁决，但权限与责任明确）' }
    }
    if (!String(reason ?? '').trim()) {
      return { ok: false, why: '裁决必须记录 reason（可追溯性）' }
    }
    const all = loadAll()
    const rec = fold(all).get(String(eventId))
    if (!rec) return { ok: false, why: `裁决事件不存在：${eventId}` }
    if (rec.status === 'adjudicated') return { ok: false, why: `已裁决过（${rec.decision}，${new Date(rec.resolvedAt).toISOString()}）——不重复裁决（约束 4）` }
    // ① 意图事件（先记录，后执行——崩溃恢复的锚点）；meta 随事件落账（split 条件等执行参数）
    const execEv = { v: 1, type: 'executing', eventId: rec.eventId, at: now(), decision, adjudicator, reason: String(reason).slice(0, 300), evidence: (evidence ?? []).map(String).slice(0, 8), ...(meta ? { meta } : {}) }
    appendEvent(file, execEv)
    // ② 执行节点变更（幂等执行器；失败 = 留 executing 态，recover() 续做）
    if (typeof execute === 'function') {
      try {
        const ok = execute({ decision, record: { ...rec, ...(meta ? { meta } : {}) }, evidence: execEv.evidence })
        if (!ok) {
          log(`裁决 ${rec.eventId} 的节点变更执行器返回否——留 executing 态待恢复（真话）。`)
          return { ok: false, why: '节点变更执行失败——裁决意图已留账，recover() 可续做' }
        }
      } catch (err) {
        log(`裁决 ${rec.eventId} 执行异常：${String(err?.message ?? err).slice(0, 150)}——留 executing 态待恢复。`)
        return { ok: false, why: '节点变更执行异常——裁决意图已留账，recover() 可续做' }
      }
    }
    // ③ 完成事件
    appendEvent(file, { v: 1, type: 'adjudicated', eventId: rec.eventId, at: now(), decision, adjudicator, reason: String(reason).slice(0, 300), resolvedAt: now() })
    log(`裁决完成：${rec.eventId} ${decision}（by ${adjudicator}）`)
    return { ok: true, eventId: rec.eventId, decision }
  }

  /**
   * 崩溃恢复（阻塞验收项）：executing 态的事务重跑 execute（幂等）→ 补完成事件。
   * 重启时调用；重复执行已完成的裁决不会发生（只找 executing）。
   */
  function recover() {
    const all = loadAll()
    const folded = fold(all)
    const stuck = [...folded.values()].filter((r) => r.status === 'executing')
    const done = []
    for (const r of stuck) {
      // 找到对应的 executing 事件（decision 在其上）
      const ev = [...all].reverse().find((e) => e.type === 'executing' && e.eventId === r.eventId)
      if (!ev) continue
      if (typeof execute === 'function') {
        try {
          const ok = execute({ decision: ev.decision, record: { ...r, ...(ev.meta ? { meta: ev.meta } : {}) }, evidence: ev.evidence ?? [] })
          if (ok) {
            appendEvent(file, { v: 1, type: 'adjudicated', eventId: r.eventId, at: now(), decision: ev.decision, adjudicator: ev.adjudicator, reason: ev.reason ?? '', resolvedAt: now(), recovered: true })
            done.push(r.eventId)
            log(`裁决恢复：${r.eventId} ${ev.decision} 节点变更已续做并补完成事件。`)
          }
        } catch (err) {
          log(`裁决恢复失败（${r.eventId}）：${String(err?.message ?? err).slice(0, 120)}——留待下次。`)
        }
      }
    }
    return { stuck: stuck.length, recovered: done }
  }

  return { detect, pending, get, adjudicate, recover, loadAll }
}


/**
 * R13.2（规则版冲突启发，约束 3）：同槽/同 context 已由锚门结构性保证——这里判「文本是否
 * 在说同一件事」：抽取 2 字以上词元求交集，共享 ≥2 个词元 = 冲突候选（规则版允许误报——
 * 命中只产生待裁决候选，不是替换授权；语义四维版留接口：conflictSemantic(anchor, challenger)）。
 * 东京/大阪例：两年份不同但共享词元「用户/住」——候选成立，是否真矛盾交给裁决（不自动判）。
 */
export function conflictHeuristic(anchorText, challengerText) {
  const tokens = (s) => {
    const out = new Set()
    const clean = String(s ?? '').replace(/[\s\p{P}]+/gu, ' ')
    for (const w of clean.split(' ')) {
      if (w.length >= 2) out.add(w)
      // 中文双字滑窗（无空格分词的兜底）
      for (let i = 0; i + 2 <= w.length; i++) if (/[\u4e00-\u9fff]/.test(w[i])) out.add(w.slice(i, i + 2))
    }
    return out
  }
  const a = tokens(anchorText)
  const b = tokens(challengerText)
  const shared = [...a].filter((x) => b.has(x))
  return { candidate: shared.length >= 2, shared: shared.slice(0, 8), rule: 'text_overlap' }
}
