/**
 * shell/proactive-audit.mjs —— 主动决策专账与只读状态面（R12 批 B，设计书 §12/§11）。
 *
 * decisions.jsonl：append-only——决策/观察/过期/暂停四类事件逐条落（每次状态变化都有账，§4）。
 * 今日计数（§12 十一项的统计半边）：从 decisions.jsonl 的当日行算——不维持可漂移的内存计数。
 * 敏感纪律：记录里只有 intentId/result/reasonCodes/摘要引用，**不复制私人会话正文**（§11）。
 */

import { join } from 'node:path'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'

/**
 * createAudit({ dir, log, now }) → { record, today, recent, describe }。
 * dir = <shellDir>/proactive（decisions.jsonl 住这）。
 */
export function createAudit({ dir, log = () => {}, now = () => Date.now() } = {}) {
  if (!dir) throw new Error('audit：dir 缺')
  const file = join(dir, 'decisions.jsonl')

  function append(row) {
    try {
      mkdirSync(dir, { recursive: true })
      appendFileSync(file, JSON.stringify({ v: 1, at: now(), ...row }) + '\n', 'utf8')
    } catch (err) {
      log(`audit 写不进（${String(err?.message ?? err).slice(0, 100)}）——决策已生效，账面缺失是真话（§12 审计不静默）。`)
    }
  }

  /** 决策记录（approve/defer/reject——每个决策都有原因，设计书 §16 可解释）。 */
  function recordDecision(d) {
    append({ kind: 'decision', intentId: d.intentId, result: d.result, reasonCodes: d.reasonCodes ?? [], notBefore: d.notBefore ?? null, policyVersion: d.policyVersion ?? 1 })
  }

  /** 观察记录（observer 的候选/跳过/记忆不可用——证据链的起点）。 */
  function recordObservation(rows) {
    for (const r of rows) append({ kind: 'observation', ...r })
  }

  /** 过期记录（意图到期关闭——§4 expired）。 */
  function recordExpiry(intentId) {
    append({ kind: 'expiry', intentId })
  }

  function readAll() {
    if (!existsSync(file)) return []
    const out = []
    for (const l of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
      try {
        out.push(JSON.parse(l))
      } catch {
        log('audit 坏行隔离（不静默）——好行照读。')
      }
    }
    return out
  }

  function dayKey(ms) {
    const d = new Date(Number(ms) || now())
    const p = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  }

  /** 今日计数（§12：候选/批准/延迟/拒绝/过期；决策行为准——观察行不算候选计数）。 */
  function today() {
    const key = dayKey(now())
    const rows = readAll().filter((r) => dayKey(r.at) === key)
    const out = { candidates: 0, approved: 0, deferred: 0, rejected: 0, expired: 0, observations: rows.filter((r) => r.kind === 'observation').length }
    for (const r of rows) {
      // result 名（approve/defer/reject）→ 桶名（approved/deferred/rejected）——别错位
      if (r.kind === 'decision') {
        if (r.result === 'approve') out.approved += 1
        else if (r.result === 'defer') out.deferred += 1
        else if (r.result === 'reject') out.rejected += 1
      }
      if (r.kind === 'expiry') out.expired += 1
    }
    out.candidates = rows.filter((r) => r.kind === 'created').length
    return out
  }

  /** 最近 N 条（状态面用——最新在尾）。 */
  function recent(n = 10) {
    return readAll().slice(-Math.max(1, Math.floor(n)))
  }

  return { recordDecision, recordObservation, recordExpiry, today, recent }
}
