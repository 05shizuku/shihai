/**
 * commands/evolution.mjs —— 进化循环机器（器官②，feature/native-ledger-tools）。
 *
 * evolution-engine-spec.md（2026-12-12 立）的插件原生实现——流程骨架，不是内容：
 *
 *   输入：一段时间的改进记录（窗内新增教训 + 未兑现的 willDo（vikarma 行）+ 探针失配报告）。
 *   聚类：同一失败形状复现 ≥2 次 → 候选（单次的不算，偶发不是模式）。
 *   提案：一次最多 1 条（spec 的规矩：一次立三条等于一条都没立）；候选多就排队，下周再上。
 *   类型只许四类：新习惯建议（habit）/ 工具说明更新（tool）/ 工具包建议（toolkit）/ 协议建议（protocol），
 *   每条必须挂证据引用（哪几条账、哪几次）。
 *   采纳账：上期提案下周期验一次——「跑住了（有使用证据）」和「没出事（可能没人碰到）」分开报。
 *   连续无候选 = 本周无课，如实记「无」，不硬凑。
 *
 * 机器与账本的分界（spec 2026-12-12 晨）：本文件是**流程骨架**——输入、聚类、门槛、
 * 一次一条、证据引用、排队；提案的**内容**（draft）一律从账本里现抄（willDo / 教训原文 /
 * 探针实录），机器不编内容。机器级 v1 的聚类是词面尺（lib/textsim.js）——语义上的
 * 「同一课」认不出是已知边界，不是 bug；认得出的形状先抓住。
 *
 * 提案只输出不自动应用：写习惯/改说明/装工具包都走实例自己的通道（remember 的规矩、
 * 采纳时实例自己拍板），本文件不写任何节点、不动任何工具说明。
 *
 * 触发：evolutionEnabled / evolutionSchedule（天，0 = 只手动）+ HTTP 面（POST /dsh-remember/evolution）。
 * 状态落 <dataDir>/evolution.json（lastRunAt / 现行提案 / 候选队列 / 已提过签名 / 采纳账）。
 */

import { join } from 'node:path'
import { SIM_THRESHOLD, clusterPairs, similarPairs } from '../lib/textsim.js'
import { atomicWriteJson, readJsonLines, readJsonSafe } from '../lib/store.js'
import { auditDue as isDue } from './audit.mjs'

const DAY = 24 * 60 * 60 * 1000

/** 提案类型优先序（同刻候选的 tie-break； vikarma 复现最硬——说了没做到 > 一切推断）。 */
export const EVOLUTION_PRIORITY = ['protocol', 'tool', 'habit', 'toolkit']

/** 状态文件里各 collection 的容量帽（采纳账留半年多的周期，队列防膨胀）。 */
const HISTORY_CAP = 52
const QUEUE_CAP = 20
const SIGS_CAP = 200

function cleanText(t, n = 400) {
  return String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
}

function cut(s, n) {
  const t = cleanText(s, n + 1)
  return t.length > n ? `${t.slice(0, n)}…` : t
}

function nodeTime(n) {
  return Number(n?.at) || 0
}

/** 候选的签名：类型 + 证据 id 集——同形状不重复提案。 */
function signatureOf(c) {
  return `${c.type}|${c.evidence.map((e) => e.id).sort().join(',')}`
}

/**
 * 周期输入：窗内的新增教训 + 未兑现 willDo（vikarma 行带上它的种子）。
 * 只看窗内的行；种子不在账上（被顶下也还在原话层）就带 null。
 */
export function collectImprovements(nodes, vikarmaRows, { now, windowMs }) {
  const list = Array.isArray(nodes) ? nodes : []
  const from = now - windowMs
  const lessons = list.filter(
    (n) => n && n.id && String(n.kind ?? '') === 'lesson' && nodeTime(n) >= from && nodeTime(n) <= now,
  )
  const violations = []
  for (const row of Array.isArray(vikarmaRows) ? vikarmaRows : []) {
    if (!row || String(row.kind ?? 'vikarma') !== 'vikarma') continue
    const seedId = String(row.seedId ?? '').trim()
    const at = Number(row.at) || 0
    if (!seedId || !at || at < from || at > now) continue
    const seed = list.find((n) => n && n.id === seedId) ?? null
    violations.push({ seedId, at, reason: cleanText(row.reason, 24), seed })
  }
  violations.sort((a, b) => a.at - b.at || a.seedId.localeCompare(b.seedId))
  return { lessons, violations }
}

/**
 * 候选生成（纯函数）。确定性映射——什么证据长什么提案：
 *   ①同一种子违熏 ≥2 → protocol（把那条 willDo 升格为协议条；草稿 = 种子 willDo 原文）
 *   ②教训近重复簇 ≥2 → habit（草稿 = 簇内最新一条的 willDo；没有 willDo 就不成案——不编内容）
 *   ③探针失配 ≥1 → tool（草稿 = 失配的工具与承诺实录）
 *   ④同一工具名出现在 ≥2 条独立证据的正文里 → toolkit（重复劳动绕不开同一工具）
 */
export function detectCandidates({ lessons, violations, probeReport, toolNames = [], simThreshold = SIM_THRESHOLD, minTextLen = 12 } = {}) {
  const candidates = []

  // ① 协议建议：同一种子被违熏 ≥2 次
  const bySeed = new Map()
  for (const v of violations) {
    if (!bySeed.has(v.seedId)) bySeed.set(v.seedId, [])
    bySeed.get(v.seedId).push(v)
  }
  for (const [seedId, list] of bySeed) {
    if (list.length < 2) continue
    const seed = list[0].seed
    const draft = cleanText(seed?.willDo)
    if (!draft) continue // 草稿只能从账上抄；种子没有 willDo 就不成案
    candidates.push({
      type: 'protocol',
      draft,
      evidence: [
        { kind: 'node', id: seedId, at: nodeTime(seed), note: '这条的 willDo 反复没兑现' },
        ...list.map((v) => ({ kind: 'vikarma', id: `vikarma:${v.seedId}:${v.at}`, at: v.at, note: v.reason || '违熏' })),
      ],
      firstAt: nodeTime(seed) || list[0].at,
    })
  }

  // ② 新习惯建议：教训近重复簇 ≥2
  const pairs = similarPairs(
    lessons.map((n) => ({ id: n.id, text: String(n.text ?? ''), node: n })),
    { threshold: simThreshold, minLength: minTextLen },
  )
  for (const c of clusterPairs(pairs)) {
    const newest = [...c.members].sort((a, b) => nodeTime(b.node) - nodeTime(a.node))[0]?.node
    const draft = cleanText(newest?.willDo)
    if (!draft) continue
    candidates.push({
      type: 'habit',
      draft,
      evidence: c.members.map((m) => ({ kind: 'node', id: m.id, at: nodeTime(m.node), note: '教训复现' })),
      firstAt: Math.min(...c.members.map((m) => nodeTime(m.node))),
    })
  }

  // ③ 工具说明更新建议：探针失配（失配报告作为一等输入，spec 第三相）
  const mismatches = Array.isArray(probeReport?.mismatches) ? probeReport.mismatches : []
  if (mismatches.length) {
    const m0 = mismatches[0]
    candidates.push({
      type: 'tool',
      draft: `更新工具说明（${m0.tool}）：说明承诺「${cut(m0.promise, 60)}」，实测与承诺不符（探针 ${m0.id ?? probeReport.id ?? ''}）`,
      evidence: [
        { kind: 'probe', id: probeReport.id || `probe:${probeReport.at ?? ''}`, at: probeReport.at ?? 0, note: `${mismatches.length} 处失配：${mismatches.map((m) => m.tool).join('、')}` },
        ...mismatches.map((m) => ({ kind: 'probe-item', id: m.id ?? '', at: probeReport.at ?? 0, note: `${m.tool}: ${cut(m.promise, 40)}` })),
      ],
      firstAt: probeReport.at ?? 0,
    })
  }

  // ④ 工具包建议：同一工具名在 ≥2 条独立证据的正文里出现
  const toolMentions = new Map()
  const evidenceTexts = [
    ...lessons.map((n) => ({ id: n.id, at: nodeTime(n), text: String(n.text ?? '') })),
    ...violations.map((v) => ({ id: v.seedId, at: v.at, text: String(v.seed?.text ?? '') })),
  ]
  for (const tool of Array.isArray(toolNames) ? toolNames : []) {
    const name = String(tool ?? '').trim()
    if (!name) continue
    const hits = []
    const seen = new Set()
    for (const ev of evidenceTexts) {
      if (!ev.text.includes(name) || seen.has(ev.id)) continue
      seen.add(ev.id)
      hits.push({ kind: 'node', id: ev.id, at: ev.at, note: `正文绕不开 ${name}` })
    }
    if (hits.length >= 2) toolMentions.set(name, hits)
  }
  for (const [tool, hits] of toolMentions) {
    candidates.push({
      type: 'toolkit',
      draft: `把围绕 ${tool} 的重复做法固化成工具包/脚本：${hits.length} 条独立记录都绕不开它`,
      evidence: hits,
      firstAt: Math.min(...hits.map((h) => h.at)),
    })
  }

  // 去重（同签名只留一个）+ 确定性排序：firstAt 升序 → 类型优先序 → 签名
  const seen = new Set()
  const out = []
  for (const c of candidates) {
    const sig = signatureOf(c)
    if (seen.has(sig)) continue
    seen.add(sig)
    out.push(c)
  }
  out.sort(
    (a, b) =>
      a.firstAt - b.firstAt ||
      EVOLUTION_PRIORITY.indexOf(a.type) - EVOLUTION_PRIORITY.indexOf(b.type) ||
      signatureOf(a).localeCompare(signatureOf(b)),
  )
  return out
}

/**
 * 采纳验收：上期提案「跑住了吗」——**区分跑住了（有使用证据）和没出事（可能没人碰到）**。
 * habit / protocol：账上找到正文 = 草稿的节点 → 立了；hits ≥1 = 跑住了；hits=0 = 立了没用；
 * 找不到 = 没证据（按没跑住算）。tool：下轮探针复核同一承诺（失配消失才算跑住）。
 */
export function checkAdoption(proposal, nodes) {
  if (!proposal) return null
  const list = Array.isArray(nodes) ? nodes : []
  if (proposal.type === 'tool') {
    return { status: 'delegated-to-probe', note: '下轮探针复核同一承诺——失配消失才算跑住，这里不代验' }
  }
  if (proposal.type === 'toolkit') {
    return { status: 'manual-check', note: '工具包的采纳走实例的装配流程，机器不验文件系统' }
  }
  const draft = cleanText(proposal.draft, 2000)
  if (!draft) return { status: 'no-evidence', note: '提案没有草稿，无从验收' }
  const hit = list.find((n) => n && cleanText(n?.text, 2000) === draft)
  if (!hit) return { status: 'no-evidence', note: '账上没找到立起来的那条——验收按没跑住算' }
  if ((Number(hit.hits) || 0) >= 1) return { status: 'ran', note: `有使用证据：${hit.id} 走过 ${hit.hits} 次` }
  return { status: 'adopted-unused', note: `${hit.id} 立了但一次没用过——「跑住了」要看使用证据，不是「没出事」` }
}

/**
 * 一个周期（纯函数）。nodes/vikarmaRows/probeReport/state 进，报告 + 下一份状态出。
 * state 不在就当首周期；候选与旧队列合并去重（已提过的签名永不重提——提案不是复读机）。
 */
export function evolutionCycle({ nodes, vikarmaRows = [], probeReport = null, state = null, now = Date.now(), windowDays = 7, toolNames = [], simThreshold = SIM_THRESHOLD } = {}) {
  const windowMs = windowDays * DAY
  const { lessons, violations } = collectImprovements(nodes, vikarmaRows, { now, windowMs })
  const found = detectCandidates({ lessons, violations, probeReport, toolNames, simThreshold })

  const prevQueue = Array.isArray(state?.queue) ? state.queue : []
  const proposedSigs = new Set(Array.isArray(state?.proposedSigs) ? state.proposedSigs : [])
  const prevSigOfProposal = state?.proposal ? signatureOf(state.proposal) : null

  // 旧队列原序在前（先来先出——候选多就排队），新候选按确定性序接在后面。
  // 2026-12-12 修：队列与新鲜候选之间也必须按签名去重——否则每周期都把「队列里
  // 等的那条」当新候选再加一遍，队列永远出不完（首版红测即此）。
  const seenSigs = new Set()
  const merged = [...prevQueue, ...found].filter((c) => {
    const sig = signatureOf(c)
    if (proposedSigs.has(sig) || sig === prevSigOfProposal) return false
    if (seenSigs.has(sig)) return false
    seenSigs.add(sig)
    return true
  })
  // 旧队列条目可能已经过了证据期（如 vikarma 行出了窗）——保留：排队就是排队，下周期照样出
  const queue = merged.slice(0, QUEUE_CAP)
  const adoptedCheck = checkAdoption(state?.proposal ?? null, nodes)
  const head = queue[0] ?? null
  const proposal = head
    ? {
        id: `evo-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        at: now,
        type: head.type,
        draft: head.draft,
        evidence: head.evidence,
        status: 'proposed',
      }
    : null
  const restQueue = head ? queue.slice(1) : queue

  const history = Array.isArray(state?.history) ? state.history : []
  const nextHistory = [...history]
  if (adoptedCheck && state?.proposal) {
    nextHistory.push({ at: now, kind: 'adopted-check', proposalId: state.proposal.id, type: state.proposal.type, check: adoptedCheck })
  }
  if (proposal) {
    nextHistory.push({ at: now, kind: 'proposal', proposalId: proposal.id, type: proposal.type, evidenceIds: proposal.evidence.map((e) => e.id) })
  }

  const nextState = {
    version: 1,
    lastRunAt: now,
    proposal,
    queue: restQueue,
    proposedSigs: [...proposedSigs, ...(proposal ? [signatureOf(proposal)] : [])].slice(-SIGS_CAP),
    history: nextHistory.slice(-HISTORY_CAP),
  }

  const report = {
    ok: true,
    at: now,
    windowDays,
    counts: {
      lessons: lessons.length,
      violations: violations.length,
      probeMismatches: Array.isArray(probeReport?.mismatches) ? probeReport.mismatches.length : 0,
      candidates: found.length,
      queued: restQueue.length,
    },
    proposal,
    queue: restQueue,
    adoptedCheck,
    note: proposal
      ? (restQueue.length > 0
          ? `提案 1 条（${proposal.type}）——一次最多 1 条；另 ${restQueue.length} 条排队下周期——只输出不自动应用：采纳走实例自己的通道，机器不写账本。`
          : `提案 1 条（${proposal.type}）——只输出不自动应用：采纳走实例自己的通道，机器不写账本。`)
      : '本周无课：没有复现 ≥2 次的模式，如实记无，不硬凑。',
  }
  return { report, nextState }
}

/**
 * 命令工厂：index.js 注入 { book, log, cfg, probeLast, toolNames }。
 * probeLast = () => 探针的上一次报告（器官③接上后失配进候选；没接 = null）。
 */
export function createEvolutionCommands({ book, log, cfg, now = () => Date.now(), probeLast = null, toolNames = [] }) {
  const stateFile = join(book.dataDir, 'evolution.json')

  function readState() {
    const raw = readJsonSafe(stateFile, null)
    return raw && typeof raw === 'object'
      ? raw
      : { version: 1, lastRunAt: 0, proposal: null, queue: [], proposedSigs: [], history: [] }
  }

  /** 上一次的周期报告（HTTP GET 面吃这个）。 */
  function lastEvolution() {
    const st = readState()
    return { lastRunAt: Number(st.lastRunAt) || 0, report: st.lastReport ?? null }
  }

  /** 跑一个周期（HTTP POST 面吃这个）。 */
  function runEvolutionCycle(opts = {}) {
    const rows = readJsonLines(book.files.vikarma, 0).filter((r) => r && String(r.kind ?? 'vikarma') === 'vikarma')
    const probeReport = typeof probeLast === 'function' ? probeLast() : null
    const { report, nextState } = evolutionCycle({
      nodes: book.nodes,
      vikarmaRows: rows,
      probeReport,
      state: readState(),
      now: now(),
      windowDays: opts.windowDays ?? 7,
      toolNames,
      simThreshold: opts.simThreshold,
    })
    nextState.lastReport = report
    try {
      atomicWriteJson(stateFile, nextState)
    } catch (err) {
      log(`进化状态写不进 ${stateFile}（报告只在本次回执里）：${String(err?.message ?? err).slice(0, 160)}`)
    }
    log(
      report.proposal
        ? `进化循环：候选 ${report.counts.candidates}，提案 1 条（${report.proposal.type}，一次最多 1 条）；采纳走实例的通道，机器不自动应用`
        : `进化循环：候选 ${report.counts.candidates}，本周无课（如实记无，不硬凑）`,
    )
    return report
  }

  /** 拍子用的到点判定（读状态文件 + 配置的 evolutionSchedule）。 */
  function evolutionDueNow(t = now()) {
    return isDue(readState().lastRunAt, t, cfg().evolutionSchedule)
  }

  return { runEvolutionCycle, lastEvolution, evolutionDue: evolutionDueNow }
}
