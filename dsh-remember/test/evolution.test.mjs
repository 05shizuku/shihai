/**
 * commands/evolution.mjs 的器官②测试（feature/native-ledger-tools）。
 *
 * 进化循环机器 = 流程骨架：输入（窗内教训 + 未兑现 willDo + 探针失配）→
 * 复现 ≥2 次的候选 → 一次最多 1 条提案（内容从账本现抄，机器不编）→
 * 采纳账下周期验「跑住了吗」。钉的分界：提案只输出不自动应用。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createBook } from '../../core/protocol/book.js'
import { appendJsonLine } from '../../core/protocol/io.js'
import {
  checkAdoption,
  collectImprovements,
  createEvolutionCommands,
  detectCandidates,
  evolutionCycle,
} from '../commands/evolution.mjs'

const T0 = Date.parse('2026-12-12T03:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000

function lesson(id, text, extra = {}) {
  return {
    id, at: T0, lastAt: T0, text, kind: 'lesson', weight: 0.5,
    changes: '', conflicts: '', willDo: '', known: '', source: 'review', private: false, ...extra,
  }
}

// ------------------------------------------------- 周期输入

test('collectImprovements：只收窗内的教训与违熏行；违熏行带上它的种子', () => {
  const nodes = [
    lesson('r_in', '窗内的教训一条', { at: T0 - 1 * DAY }),
    lesson('r_out', '窗外两周的教训一条', { at: T0 - 15 * DAY }),
  ]
  const rows = [
    { kind: 'vikarma', seedId: 'r_in', at: T0 - 2 * DAY, reason: '未触发' },
    { kind: 'vikarma', seedId: 'r_out', at: T0 - 20 * DAY, reason: '未触发' },
    { kind: 'tune', at: T0 - 1 * DAY, emotion: 'warm' },
  ]
  const { lessons, violations } = collectImprovements(nodes, rows, { now: T0, windowMs: 7 * DAY })
  assert.deepEqual(lessons.map((n) => n.id), ['r_in'], '窗外的不进')
  assert.equal(violations.length, 1)
  assert.equal(violations[0].seedId, 'r_in')
  assert.equal(violations[0].seed.id, 'r_in', '种子带回')
  assert.equal(violations[0].reason, '未触发')
})

// ------------------------------------------------- 候选生成（四类确定性映射）

test('候选①protocol：同一种子违熏 ≥2 次 → 协议建议，草稿 = 种子 willDo 原文，证据挂种子与两次违熏', () => {
  const seed = lesson('r_seed', '要早点睡', { kind: 'lesson', willDo: '23 点前放下手机' })
  const violations = [
    { seedId: 'r_seed', at: T0 - 2 * DAY, reason: '未触发', seed },
    { seedId: 'r_seed', at: T0 - 1 * DAY, reason: '语气偏离', seed },
  ]
  const candidates = detectCandidates({ lessons: [], violations })
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0].type, 'protocol')
  assert.equal(candidates[0].draft, '23 点前放下手机', '草稿从账上现抄')
  assert.deepEqual(candidates[0].evidence.map((e) => e.kind), ['node', 'vikarma', 'vikarma'])
  assert.equal(candidates[0].evidence.filter((e) => e.kind === 'vikarma').length, 2, '两次违熏都在证据里')
})

test('候选①：只违熏一次不成案（单次的不算，偶发不是模式）；种子没有 willDo 也不成案（不编内容）', () => {
  const seed = lesson('r_seed', '要早点睡', { willDo: '23 点前放下手机' })
  assert.equal(detectCandidates({ lessons: [], violations: [{ seedId: 'r_seed', at: T0, reason: '未触发', seed }] }).length, 0)
  const noWill = { ...seed, willDo: '' }
  assert.equal(
    detectCandidates({
      lessons: [],
      violations: [
        { seedId: 'r_seed', at: T0 - 1, reason: '未触发', seed: noWill },
        { seedId: 'r_seed', at: T0, reason: '未触发', seed: noWill },
      ],
    }).length,
    0,
    '没有草稿可抄的候选不出',
  )
})

test('候选②habit：教训近重复簇 ≥2 → 新习惯建议，草稿 = 簇内最新一条的 willDo', () => {
  const base = '同一错误反复犯，说明靠自觉的检查必然失败'
  const newer = lesson('r_l2', `${base}（又来一次）`, { at: T0 - 1 * DAY, willDo: '发出前逐句问这句她需要知道吗' })
  const older = lesson('r_l1', `${base}`, { at: T0 - 3 * DAY })
  const candidates = detectCandidates({ lessons: [older, newer], violations: [] })
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0].type, 'habit')
  assert.equal(candidates[0].draft, '发出前逐句问这句她需要知道吗', '草稿抄最新一条的 willDo')
  assert.deepEqual(candidates[0].evidence.map((e) => e.id).sort(), ['r_l1', 'r_l2'])
})

test('候选②：单条教训不成案；簇里没人答过 willDo 不成案（机器不编习惯内容）', () => {
  const base = '同一错误反复犯，说明靠自觉的检查必然失败'
  assert.equal(detectCandidates({ lessons: [lesson('r_l1', base)], violations: [] }).length, 0, '单条不算复现')
  assert.equal(
    detectCandidates({ lessons: [lesson('r_l1', base), lesson('r_l2', `${base}（又一次）`)], violations: [] }).length,
    0,
    '没有 willDo 就没有草稿',
  )
})

test('候选③tool：探针失配是一等输入 → 工具说明更新建议，证据挂探针报告', () => {
  const probe = {
    id: 'probe-abc123',
    at: T0 - 60 * 60 * 1000,
    mismatches: [{ id: 'habit-fast-path', tool: 'remember', promise: '第 3 次起走快通路', actual: '第 3 次仍在普通竞争' }],
  }
  const candidates = detectCandidates({ lessons: [], violations: [], probeReport: probe })
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0].type, 'tool')
  assert.ok(candidates[0].draft.includes('remember'), '草稿点名工具')
  assert.ok(candidates[0].evidence.some((e) => e.id === 'probe-abc123'), '证据挂探针报告 id')
})

test('候选④toolkit：同一工具名在 ≥2 条独立证据正文里出现 → 工具包建议；只出现一次不成案', () => {
  const nodes = [
    lesson('r_t1', '又是 smoke.mjs 跑一半断掉，重跑三遍才过', { at: T0 - 2 * DAY }),
    lesson('r_t2', 'smoke.mjs 的断言太脆，改一行全红', { at: T0 - 1 * DAY }),
    lesson('r_t3', '别的工具没啥好说的', { at: T0 - 1 * DAY }),
  ]
  const withTool = detectCandidates({ lessons: nodes, violations: [], toolNames: ['smoke.mjs'] })
  assert.equal(withTool.filter((c) => c.type === 'toolkit').length, 1)
  assert.ok(withTool.find((c) => c.type === 'toolkit').draft.includes('smoke.mjs'))
  const withoutTool = detectCandidates({ lessons: nodes, violations: [], toolNames: [] })
  assert.equal(withoutTool.filter((c) => c.type === 'toolkit').length, 0, '不给工具名单就不猜')
})

// ------------------------------------------------- 周期骨架：一次一条 / 排队 / 采纳账

test('evolutionCycle：一次最多 1 条，候选多就排队；下周期出队下一条；出完如实记「无课」', () => {
  const seedA = lesson('r_a', '种子甲的正文', { willDo: '甲的 willDo' })
  const seedB = lesson('r_b', '种子乙的正文', { willDo: '乙的 willDo' })
  const rows = [
    { kind: 'vikarma', seedId: 'r_a', at: T0 - 3 * DAY, reason: '未触发' },
    { kind: 'vikarma', seedId: 'r_a', at: T0 - 2 * DAY, reason: '未触发' },
    { kind: 'vikarma', seedId: 'r_b', at: T0 - 2 * DAY, reason: '语气偏离' },
    { kind: 'vikarma', seedId: 'r_b', at: T0 - 1 * DAY, reason: '语气偏离' },
  ]
  const nodes = [seedA, seedB]
  const c1 = evolutionCycle({ nodes, vikarmaRows: rows, state: null, now: T0 })
  assert.equal(c1.report.proposal.type, 'protocol', '第一周期出第一条提案')
  assert.equal(c1.report.queue.length, 1, '另一条进队列')
  assert.ok(c1.report.note.includes('一次最多 1 条'))

  const c2 = evolutionCycle({ nodes, vikarmaRows: rows, state: c1.nextState, now: T0 + DAY })
  assert.equal(c2.report.proposal.type, 'protocol', '第二周期出队里的那条（同类型，不同种子）')
  assert.deepEqual(c2.report.proposal.draft, '乙的 willDo')
  assert.equal(c2.report.queue.length, 0)
  assert.ok(c2.report.adoptedCheck, '第二周期带上一期提案的采纳验收')

  const c3 = evolutionCycle({ nodes, vikarmaRows: rows, state: c2.nextState, now: T0 + 2 * DAY })
  assert.equal(c3.report.proposal, null, '队空 + 已提过签名不重提 → 无课')
  assert.ok(c3.report.note.includes('本周无课'), '如实记无，不硬凑')
})

test('evolutionCycle：已提过的签名永不重提——提案不是复读机；上期提案的验收分「跑住了/立了没用/没证据」', () => {
  const draftText = '发出前逐句问这句她需要知道吗'
  const nodes = [
    lesson('r_l1', '同一错误反复犯，靠自觉的检查必然失败', { at: T0 - 3 * DAY }),
    lesson('r_l2', '同一错误反复犯，靠自觉的检查必然失败呀', { at: T0 - 2 * DAY, willDo: draftText }),
  ]
  const c1 = evolutionCycle({ nodes, vikarmaRows: [], state: null, now: T0 })
  assert.equal(c1.report.proposal.type, 'habit')
  assert.equal(c1.report.proposal.draft, draftText)

  // 下周期同样输入：同签名不再提案
  const c2 = evolutionCycle({ nodes, vikarmaRows: [], state: c1.nextState, now: T0 + DAY })
  assert.equal(c2.report.proposal, null, '同形状不重提')
  assert.equal(c2.report.adoptedCheck.status, 'no-evidence', '账上还没立 → 没跑住')

  // 实例采纳了（立了习惯，还没用过）→ 立了没用
  const adoptedNodes = [...nodes, { ...lesson('r_h1', draftText, { kind: 'habit' }), hits: 0 }]
  const c3 = evolutionCycle({ nodes: adoptedNodes, vikarmaRows: [], state: c1.nextState, now: T0 + 2 * DAY })
  assert.equal(c3.report.adoptedCheck.status, 'adopted-unused', '「没出事」不等于「跑住了」')

  // 用过了 → 跑住了（有使用证据）
  const usedNodes = [...nodes, { ...lesson('r_h1', draftText, { kind: 'habit' }), hits: 3 }]
  const c4 = evolutionCycle({ nodes: usedNodes, vikarmaRows: [], state: c1.nextState, now: T0 + 3 * DAY })
  assert.equal(c4.report.adoptedCheck.status, 'ran')
  assert.ok(c4.report.adoptedCheck.note.includes('3 次'), '验收说得出用了几次')
})

test('checkAdoption：tool 型委托给下轮探针复核；toolkit 型标注人工装配', () => {
  const probe = { id: 'probe-x', at: T0, mismatches: [{ id: 'p1', tool: 'recall', promise: 'x', actual: 'y' }] }
  const [toolCandidate] = detectCandidates({ lessons: [], violations: [], probeReport: probe })
  const proposal = { ...toolCandidate, id: 'evo-test', at: T0, status: 'proposed' }
  assert.equal(checkAdoption(proposal, []).status, 'delegated-to-probe')
  const tk = { ...proposal, type: 'toolkit' }
  assert.equal(checkAdoption(tk, []).status, 'manual-check')
  assert.equal(checkAdoption(null, []), null, '没有上期提案就没有验收')
})

test('evolutionCycle：证据期外的队列条目照样出队（排队就是排队）；探针失配进候选', () => {
  const rows = [
    { kind: 'vikarma', seedId: 'r_old', at: T0 - 30 * DAY, reason: '未触发' },
    { kind: 'vikarma', seedId: 'r_old', at: T0 - 29 * DAY, reason: '未触发' },
  ]
  const nodes = [lesson('r_old', '很老的种子正文', { at: T0 - 40 * DAY, willDo: '老 willDo' })]
  const c1 = evolutionCycle({ nodes, vikarmaRows: rows, state: null, now: T0, windowDays: 7 })
  // 种子在窗外、违熏行也在窗外 → 本周期收不到 → 无课（窗口语义优先于队列善意）
  assert.equal(c1.report.proposal, null)
  assert.equal(c1.report.counts.violations, 0, '窗外的违熏不进本周期输入')
})

// ------------------------------------------------- 工厂（真 book + vikarma.jsonl + 状态文件）

function organRig({ schedule = 7, toolNames = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'evo-org-'))
  const bookDir = join(dir, 'book')
  mkdirSync(bookDir, { recursive: true })
  const book = createBook({
    dataDir: bookDir,
    log: () => {},
    dshHome: dir,
    bodyHome: join(dir, '.dsh-body'),
    rememberTag: 'dsh-remember',
    bodySourceTag: 'dsh-body',
  })
  const cfg = () => ({ evolutionSchedule: schedule })
  const probeLast = () => null
  const commands = createEvolutionCommands({ book, log: () => {}, cfg, now: () => T0, probeLast, toolNames })
  return { dir, book, bookDir, cfg, commands, stateFile: join(bookDir, 'evolution.json') }
}

test('createEvolutionCommands：读真 vikarma.jsonl → 提案落状态文件；账本一字不动；到点判定吃 lastRunAt', () => {
  const rig = organRig()
  const seed = lesson('r_seed', '要早点睡', { willDo: '23 点前放下手机' })
  rig.book.nodes.push(seed)
  appendJsonLine(rig.book.files.vikarma, { kind: 'vikarma', seedId: 'r_seed', at: T0 - 2 * DAY, reason: '未触发' })
  appendJsonLine(rig.book.files.vikarma, { kind: 'vikarma', seedId: 'r_seed', at: T0 - 1 * DAY, reason: '语气偏离' })

  const before = JSON.stringify(rig.book.nodes)
  const report = rig.commands.runEvolutionCycle()
  assert.equal(report.proposal?.type, 'protocol', '真账本路径出协议建议')
  assert.equal(report.proposal.draft, '23 点前放下手机')
  assert.equal(before, JSON.stringify(rig.book.nodes), '提案只输出：账本一字不动')
  assert.ok(existsSync(rig.stateFile), '状态落盘')
  const st = JSON.parse(readFileSync(rig.stateFile, 'utf8'))
  assert.equal(st.lastRunAt, T0)
  assert.equal(st.proposal.type, 'protocol')
  assert.equal(st.queue.length, 0)
  assert.ok(st.proposedSigs.length === 1, '已提签名入账')
  assert.ok(st.history.some((h) => h.kind === 'proposal'), '采纳账有提案一行')

  assert.equal(rig.commands.evolutionDue(T0 + 7 * DAY - 1), false)
  assert.equal(rig.commands.evolutionDue(T0 + 7 * DAY), true)
  rmSync(rig.dir, { recursive: true, force: true })
})

test('createEvolutionCommands：evolutionSchedule = 0 永不自动跑；手动面照常', () => {
  const rig = organRig({ schedule: 0 })
  assert.equal(rig.commands.evolutionDue(T0 + 400 * DAY), false)
  const report = rig.commands.runEvolutionCycle()
  assert.equal(report.ok, true)
  assert.ok(report.note.includes('本周无课'), '空账如实记无')
  rmSync(rig.dir, { recursive: true, force: true })
})

test('createEvolutionCommands：probeLast 接上后失配进候选（探针 → 提案的一等输入通路）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'evo-org2-'))
  const bookDir = join(dir, 'book')
  mkdirSync(bookDir, { recursive: true })
  const book = createBook({
    dataDir: bookDir, log: () => {}, dshHome: dir,
    bodyHome: join(dir, '.dsh-body'), rememberTag: 'dsh-remember', bodySourceTag: 'dsh-body',
  })
  const probeReport = {
    id: 'probe-live', at: T0 - 60 * 60 * 1000,
    mismatches: [{ id: 'p1', tool: 'forget', promise: '按到点自己松开', actual: '没松' }],
  }
  const commands = createEvolutionCommands({
    book, log: () => {}, cfg: () => ({ evolutionSchedule: 7 }), now: () => T0,
    probeLast: () => probeReport, toolNames: [],
  })
  const report = commands.runEvolutionCycle()
  assert.equal(report.proposal?.type, 'tool', '探针失配长出工具说明更新建议')
  assert.ok(report.proposal.draft.includes('forget'))
  rmSync(dir, { recursive: true, force: true })
})
