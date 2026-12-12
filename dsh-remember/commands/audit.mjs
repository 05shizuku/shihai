/**
 * commands/audit.mjs —— 账本审计例程（器官①，feature/native-ledger-tools）。
 *
 * 外挂版（Plugin/audit-ledger.py）的插件原生移植：读插件自己的 book.nodes
 * （不读外部 jsonl），一次跑完三样：
 *   ①近重复簇——归一化文本相似度 ≥ 0.55（尺在 lib/textsim.js，①②共用）
 *   ②kind=fact 且无来源标注的条目
 *   ③写入风暴——一个窗口里扎堆写入
 *
 * 结构化报告（簇清单 / 无来源清单 / 风暴清单 / 建议动作），**只报告不自动改**：
 * fade、合并、补标是账本侧的决定（实例 owner 或 AI 本人走 forget / remember 的规矩），
 * 机器不碰任何节点的分量与正文——机器给容量，账本长内容。
 *
 * 深观层的条参与统计，但正文不进报告（机器面不搬深观层的字，privacy.test 同门口径）。
 *
 * 触发：配置 auditEnabled / auditSchedule（天，0 = 只手动）+ HTTP 面（POST /dsh-remember/audit）。
 * 决策本体在本文件（纯函数可测），index.js 只做接线与拍子。
 */

import { join } from 'node:path'
import { SIM_MIN_TEXT, SIM_THRESHOLD, clusterPairs, similarPairs } from '../lib/textsim.js'
import { atomicWriteJson, readJsonSafe } from '../lib/store.js'

/** 写入风暴的窗口（毫秒）与门槛（条数）——机器常数，opts 可覆盖（测试用）。 */
export const STORM_WINDOW_MS = 10 * 60 * 1000
export const STORM_MIN_WRITES = 8

/** 报告里每条的正文截多长（外挂版 60/70 字同量级）。 */
const SNIP = 70
/** 单个风暴最多报多少个成员 id（防一条风暴把报告撑爆；截了出声）。 */
const STORM_IDS_MAX = 50
/** 单个簇最多报多少个成员 id（同上）。 */
const CLUSTER_IDS_MAX = 100

function cut(s, n = SNIP) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n)}…` : t
}

function nodeTime(n) {
  return Number(n?.at) || 0
}

function nodeWeight(n) {
  const w = Number(n?.weight)
  return Number.isFinite(w) ? w : 0.5
}

/** 深观层的条参与统计，但正文不进报告。 */
function reportText(n, n2 = SNIP) {
  return n?.private ? '（深观层·正文不进报告）' : cut(n?.text, n2)
}

/**
 * 写入风暴：按写入时刻排序后，聚「同一起点的一个窗口」里的 maximal burst——
 * 从 i 起把所有落在 [at_i, at_i + windowMs] 的都算同一场；够 minWrites 就是一场，
 * 从这场结束处继续扫（不重复计）。顺序确定性：按 (at, id) 排。
 */
export function detectWriteStorms(nodes, { windowMs = STORM_WINDOW_MS, minWrites = STORM_MIN_WRITES } = {}) {
  const sorted = (Array.isArray(nodes) ? nodes : [])
    .filter((n) => n && n.id && nodeTime(n) > 0)
    .map((n) => ({ id: n.id, at: nodeTime(n), private: Boolean(n.private) }))
    .sort((a, b) => a.at - b.at || String(a.id).localeCompare(String(b.id)))
  const storms = []
  let i = 0
  while (i < sorted.length) {
    let j = i + 1
    while (j < sorted.length && sorted[j].at - sorted[i].at <= windowMs) j += 1
    const count = j - i
    if (count >= minWrites) {
      storms.push({ from: sorted[i].at, to: sorted[j - 1].at, count, ids: sorted.slice(i, j) })
      i = j
    } else {
      i += 1
    }
  }
  return storms
}

/** 无来源 fact：kind=fact 且 source 没标（分层记忆 2026-12-09 之前的旧账形状）。 */
export function sourcelessFacts(nodes) {
  return (Array.isArray(nodes) ? nodes : [])
    .filter((n) => n && n.id && String(n.kind ?? 'fact') === 'fact' && !String(n.source ?? '').trim())
    .map((n) => ({ id: n.id, at: nodeTime(n), weight: nodeWeight(n), text: reportText(n) }))
    .sort((a, b) => a.at - b.at || String(a.id).localeCompare(String(b.id)))
}

/**
 * 审计本体：一次跑完三样，返回结构化报告。不改任何节点、不写任何账本文件——
 * 报告本身由 createAuditCommands 的状态文件承载（<dataDir>/audit.json）。
 */
export function auditLedger(
  nodes,
  {
    now = Date.now(),
    simThreshold = SIM_THRESHOLD,
    minTextLen = SIM_MIN_TEXT,
    stormWindowMs = STORM_WINDOW_MS,
    stormMinWrites = STORM_MIN_WRITES,
  } = {},
) {
  const list = Array.isArray(nodes) ? nodes : []
  const items = []
  for (const n of list) {
    if (!n || !n.id || typeof n.text !== 'string') continue
    items.push({
      id: n.id,
      kind: String(n.kind ?? 'fact'),
      weight: nodeWeight(n),
      at: nodeTime(n),
      private: Boolean(n.private),
      text: n.text,
    })
  }
  const pairs = similarPairs(items, { threshold: simThreshold, minLength: minTextLen })
  const rawClusters = clusterPairs(pairs)
  const clusters = rawClusters.map((c) => {
    const truncated = c.ids.length > CLUSTER_IDS_MAX
    return {
      ids: truncated ? c.ids.slice(0, CLUSTER_IDS_MAX) : c.ids,
      ...(truncated ? { truncated } : {}),
      size: c.members.length,
      maxSim: Math.round(c.maxSim * 100) / 100,
      weights: [...new Set(c.members.map((m) => m.weight))].sort((a, b) => b - a),
      topic: reportText(c.members[0], 60),
    }
  })
  const noSrc = sourcelessFacts(list)
  const storms = detectWriteStorms(list, { windowMs: stormWindowMs, minWrites: stormMinWrites }).map((s) => {
    const truncated = s.ids.length > STORM_IDS_MAX
    return {
      from: s.from,
      to: s.to,
      count: s.count,
      ids: truncated ? s.ids.slice(0, STORM_IDS_MAX).map((m) => m.id) : s.ids.map((m) => m.id),
      ...(truncated ? { truncated } : {}),
    }
  })
  const suggestions = []
  if (clusters.length)
    suggestions.push(`近重复 ${clusters.length} 簇：人工判读后留一条（fade 走 forget 的 mode，机器不自动改）`)
  if (noSrc.length)
    suggestions.push(`无来源 fact ${noSrc.length} 条：来源是写时的判断，补标走 review 的重写，机器不代笔`)
  if (storms.length)
    suggestions.push(
      `写入风暴 ${storms.length} 场（≥${stormMinWrites} 条 / ${Math.round(stormWindowMs / 60000)} 分钟）：先看是不是批量导入或测试写入`,
    )
  if (!suggestions.length) suggestions.push('三项都干净：无近重复簇、fact 全有出处、无写入风暴')
  return {
    ok: true,
    at: now,
    counts: {
      scanned: items.length,
      clusters: clusters.length,
      sourcelessFacts: noSrc.length,
      writeStorms: storms.length,
      pairHits: pairs.length,
    },
    clusters,
    sourcelessFacts: noSrc,
    writeStorms: storms,
    suggestions,
    note: '只报告不自动改：fade / 合并 / 补标走账本自己的规矩（forget / remember），机器不碰分量与正文。',
  }
}

/**
 * 到点了吗：intervalDays ≤ 0 / 非法 = 只手动（永不自动跑）；
 * 从没跑过（lastRunAt = 0）= 到点——装上先证明自己活着。
 */
export function auditDue(lastRunAt, now, intervalDays) {
  const days = Number(intervalDays)
  if (!Number.isFinite(days) || days <= 0) return false
  const last = Number(lastRunAt) || 0
  return now - last >= days * 24 * 60 * 60 * 1000
}

/**
 * 命令工厂：index.js 注入 { book, log, cfg }；报告落 <dataDir>/audit.json
 * （状态自持——lastRunAt 跨重启有效，重装不双跑）。
 */
export function createAuditCommands({ book, log, cfg, now = () => Date.now() }) {
  const stateFile = join(book.dataDir, 'audit.json')

  function readState() {
    const raw = readJsonSafe(stateFile, null)
    return raw && typeof raw === 'object' ? raw : { version: 1, lastRunAt: 0, lastReport: null }
  }

  /** 上一次的审计（HTTP GET 面吃这个）。 */
  function lastAudit() {
    const st = readState()
    return { lastRunAt: Number(st.lastRunAt) || 0, report: st.lastReport ?? null }
  }

  /** 跑一次审计（HTTP POST 面吃这个；报告落盘，账本一字不动）。 */
  function runAudit(opts = {}) {
    const report = auditLedger(book.nodes, { ...opts, now: now() })
    try {
      atomicWriteJson(stateFile, { version: 1, lastRunAt: report.at, lastReport: report })
    } catch (err) {
      log(`审计报告写不进 ${stateFile}（报告只在本次回执里）：${String(err?.message ?? err).slice(0, 160)}`)
    }
    log(
      `账本审计：簇 ${report.counts.clusters}、无来源 fact ${report.counts.sourcelessFacts}、` +
        `风暴 ${report.counts.writeStorms}（只报告不自动改）`,
    )
    return report
  }

  /** 拍子用的到点判定（读状态文件 + 配置的 auditSchedule）。 */
  function auditDueNow(t = now()) {
    return auditDue(readState().lastRunAt, t, cfg().auditSchedule)
  }

  return { runAudit, lastAudit, auditDue: auditDueNow }
}
