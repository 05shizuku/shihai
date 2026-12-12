/**
 * test/probe.test.mjs —— commands/probe.mjs 的器官③测试（feature/native-ledger-tools）。
 *
 * 探针框架 = 「最懒的第一次用户」路径走一遍承诺清单，比对承诺与实际：
 * 承诺了而没发生的，就是失效。钉三件事：
 *   ①比对逻辑本身对：可控的假承诺 → 兑现/失配/探针自己坏了（errors）三条路分得清；
 *   ②真承诺端到端：首批五条全部真跑（真命令层 / 真纯函数）→ 兑现；
 *   ③只测不改：探针跑完，真账本一个字节都不动，报告只落自己的 probe.json。
 * 另外钉一条**真反例**：把「没答四问的习惯也进开头」当承诺去验，必须报失配——
 * 证明框架听得见真渲染的拒绝，不是见谁都点头。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createBook, loadEmotionIndex, loadFeelTracker } from '../../core/protocol/book.js'
import { makeNode, renderHabitSection } from '../../core/memory.js'
import { detectCandidates } from '../commands/evolution.mjs'
import { PROMISE_LIST, createProbeCommands, probeDue, runProbe } from '../commands/probe.mjs'

const T0 = Date.parse('2026-12-12T03:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000

// ------------------------------------------------- 比对框架（可控的假承诺）

function fakePromise(id, verify, extra = {}) {
  return { id, source: `测试用出处·${id}`, promise: `测试用承诺·${id}`, verify, ...extra }
}

test('runProbe：verify 回 ok=true = 兑现，进 verified 不进 mismatches（实测与证据都留着）', () => {
  const report = runProbe({
    promises: [fakePromise('p_ok', () => ({ ok: true, actual: '实测：真的发生了', evidence: '证据：一次真跑' }))],
    rig: () => ({}),
    now: T0,
  })
  assert.equal(report.ok, true)
  assert.equal(report.at, T0)
  assert.equal(report.counts.promises, 1)
  assert.equal(report.counts.verified, 1)
  assert.equal(report.counts.mismatches, 0)
  assert.equal(report.mismatches.length, 0)
  assert.equal(report.verified[0].id, 'p_ok')
  assert.equal(report.verified[0].actual, '实测：真的发生了')
  assert.equal(report.verified[0].evidence, '证据：一次真跑')
  assert.ok(report.note.includes('全兑现'), '全兑现时 note 说出声')
})

test('runProbe：ok=false = 失配——承诺原文、实测、证据并排放（失配报告是可读的证据）', () => {
  const report = runProbe({
    promises: [fakePromise('p_bad', () => ({ ok: false, actual: '实测：只跑到第 1 次', evidence: '证据：x' }))],
    rig: () => ({}),
    now: T0,
  })
  assert.equal(report.counts.mismatches, 1)
  const m = report.mismatches[0]
  assert.equal(m.id, 'p_bad')
  assert.equal(m.promised, '测试用承诺·p_bad', '承诺原文照抄')
  assert.equal(m.promise, m.promised, 'promise 与 promised 同一句（进化循环②读 promise，spec 写 promised）')
  assert.equal(m.actual, '实测：只跑到第 1 次')
  assert.equal(m.evidence, '证据：x')
  assert.equal(m.tool, '测试用出处·p_bad', '出处挂在 tool 上（②的探针输入形状）')
  assert.ok(report.note.includes('p_bad'), '失配时 note 点名')
  assert.deepEqual(report.mismatch, report.mismatches, 'mismatch 与 mismatches 是同一份清单')
})

test('runProbe：verify 抛异常 = errors，不混进 mismatches（不拿探针的 bug 怪插件）', () => {
  const logs = []
  const report = runProbe({
    promises: [fakePromise('p_boom', () => {
      throw new Error('探针自己炸了')
    })],
    rig: () => ({}),
    log: (s) => logs.push(String(s)),
    now: T0,
  })
  assert.equal(report.counts.errors, 1)
  assert.equal(report.counts.mismatches, 0, '探针坏了不算产品失配')
  assert.equal(report.errors[0].id, 'p_boom')
  assert.match(report.errors[0].error, /探针自己炸了/)
  assert.ok(logs.some((l) => l.includes('不算产品失配')), '错误要出声，别静默当通过')
})

test('runProbe：verify 什么都不回 / 不回对象 = 失配（承诺没验证到就算没兑现，fail-closed）', () => {
  const none = runProbe({ promises: [fakePromise('p_none', () => null)], rig: () => ({}), now: T0 })
  assert.equal(none.counts.mismatches, 1)
  assert.match(none.mismatches[0].actual, /没给出结果/)
  const empty = runProbe({ promises: [fakePromise('p_empty', () => ({ ok: false }))], rig: () => ({}), now: T0 })
  assert.equal(empty.counts.mismatches, 1)
  assert.match(empty.mismatches[0].actual, /没报实测/)
})

test('runProbe：一条承诺一份 rig，跑完就拆（承诺之间不互相污染，临时账本不留痕）', () => {
  const made = []
  const disposed = []
  const report = runProbe({
    promises: [fakePromise('a', (rig) => ({ ok: rig.tag === 'a', actual: rig.tag, evidence: '' })), fakePromise('b', (rig) => ({ ok: rig.tag === 'b', actual: rig.tag, evidence: '' }))],
    rig: (p) => {
      const r = { tag: p.id, dispose: () => disposed.push(p.id) }
      made.push(p.id)
      return r
    },
    now: T0,
  })
  assert.deepEqual(made, ['a', 'b'], '每条各拿一份新 rig')
  assert.deepEqual(disposed, ['a', 'b'], '跑完就拆（异常路径也拆——finally）')
  assert.equal(report.counts.verified, 2)
})

test('runProbe：空了就是空了——没有承诺时如实记 0，不硬凑（spec：无候选 = 本周无课）', () => {
  const report = runProbe({ promises: [], now: T0 })
  assert.equal(report.counts.promises, 0)
  assert.equal(report.counts.mismatches, 0)
  assert.equal(report.mismatches.length, 0)
})

// ------------------------------------------------- 真反例：框架听得见真渲染的拒绝

test('真反例：把「没答四问的习惯也进开头」当承诺去验，必须报失配（不是见谁都点头）', () => {
  const wrongClaim = fakePromise('wrong-claim', (rig) => {
    const now = rig.now()
    // 真渲染器 + 真节点：四问一条没答 → 快通路不该收它
    const blind = makeNode({ kind: 'habit', context: '没答四问的情境', text: '没答四问的习惯', hits: 3 }, now)
    const sec = renderHabitSection([blind], { now, limit: 3, maxChars: 320 })
    return { ok: sec.includes('没答四问的习惯'), actual: `段原文：${sec || '（空段）'}`, evidence: 'renderHabitSection 真渲染' }
  })
  // 这条不需要真账本：验证函数只吃一个 now（真节点工厂在同一份 core 里）
  const report = runProbe({ promises: [wrongClaim], rig: () => ({ now: () => T0 }), now: T0 })
  assert.equal(report.counts.mismatches, 1, '假承诺必须被抓住')
  assert.equal(report.counts.verified, 0)
  assert.match(report.mismatches[0].actual, /空段|【习惯】/, '实测里能看见段原文')
})

// ------------------------------------------------- 真承诺：首批五条端到端

test('承诺清单：首批 5 条，id 唯一、出处与承诺文本都写全（清单是 curated 的，不是编的）', () => {
  assert.ok(PROMISE_LIST.length >= 3 && PROMISE_LIST.length <= 5, `首批 3-5 条（实际 ${PROMISE_LIST.length}）`)
  const ids = PROMISE_LIST.map((p) => p.id)
  assert.equal(new Set(ids).size, ids.length, 'id 不重复')
  for (const p of PROMISE_LIST) {
    assert.ok(String(p.source ?? '').trim().length > 0, `${p.id} 要有出处`)
    assert.ok(String(p.promise ?? '').trim().length > 0, `${p.id} 要有承诺原文`)
    assert.equal(typeof p.verify, 'function', `${p.id} 的验证函数要真跑`)
  }
})

test('真承诺端到端：五条全部走通真命令层/真纯函数，零失配零错误', () => {
  const report = runProbe({ now: T0 })
  assert.deepEqual(report.errors, [], `探针自己没过：${JSON.stringify(report.errors)}`)
  assert.deepEqual(report.mismatches, [], `有承诺没发生：${JSON.stringify(report.mismatches, null, 2)}`)
  assert.equal(report.counts.verified, PROMISE_LIST.length)
  for (const v of report.verified) assert.ok(v.actual.length > 0, `${v.id} 要报实测`)
})

test('真承诺①：习惯第 3 次上快通路，实测里带着真次数与段状态（不是一句「通过」）', () => {
  const only = PROMISE_LIST.find((p) => p.id === 'habit-third-time-fast-path')
  assert.ok(only, '这条承诺在清单里')
  const report = runProbe({ promises: [only], now: T0 })
  assert.equal(report.counts.mismatches, 0, JSON.stringify(report.mismatches))
  const actual = report.verified[0].actual
  assert.match(actual, /hits=3/, '实测要点出第 3 次')
  assert.match(actual, /状态=fast/, '实测要点出快通路状态')
  assert.match(actual, /挂上了/, '实测要报开头段挂没挂上')
  assert.match(actual, /没答四问/, '反向半边（四问门槛）也在实测里')
})

test('真承诺②：还没定的晒至多三条——实测报出「晒了几条 + 尾注」', () => {
  const only = PROMISE_LIST.find((p) => p.id === 'unsettled-show-at-most-3')
  const report = runProbe({ promises: [only], now: T0 })
  assert.equal(report.counts.mismatches, 0, JSON.stringify(report.mismatches))
  const actual = report.verified[0].actual
  assert.match(actual, /晒了 3 条/)
  assert.match(actual, /还有 2 条/)
})

test('真承诺③：审计只报告不自动改——真工厂跑完，memory.json 字节不变', () => {
  const only = PROMISE_LIST.find((p) => p.id === 'audit-report-only')
  const report = runProbe({ promises: [only], now: T0 })
  assert.equal(report.counts.mismatches, 0, JSON.stringify(report.mismatches))
  assert.match(report.verified[0].actual, /一个字节没动/)
})

test('真承诺④：进化一次最多一条提案——实测报出候选/提案/排队三个数', () => {
  const only = PROMISE_LIST.find((p) => p.id === 'evolution-one-proposal-per-cycle')
  const report = runProbe({ promises: [only], now: T0 })
  assert.equal(report.counts.mismatches, 0, JSON.stringify(report.mismatches))
  const actual = report.verified[0].actual
  assert.match(actual, /候选 2 个/)
  assert.match(actual, /提案 1 条/)
  assert.match(actual, /排队 1 条/)
})

test('真承诺⑤：深观层正文不进报告——报告里只留「（深观层·正文不进报告）」', () => {
  const only = PROMISE_LIST.find((p) => p.id === 'deep-layer-body-stays-out-of-report')
  const report = runProbe({ promises: [only], now: T0 })
  assert.equal(report.counts.mismatches, 0, JSON.stringify(report.mismatches))
  assert.match(report.verified[0].actual, /没有深观层正文/)
})

// ------------------------------------------------- 一等输入：③的失配喂进②的候选

test('接线：探针失配报告喂进器官② → 出 tool 类候选（探针报告是一等输入，不是摆设）', () => {
  const probe = runProbe({
    promises: [fakePromise('p_bad', () => ({ ok: false, actual: '实测：没发生', evidence: '证据：只跑了一次' }))],
    rig: () => ({}),
    now: T0,
  })
  const candidates = detectCandidates({ lessons: [], violations: [], probeReport: probe })
  assert.equal(candidates.length, 1, '一条失配 → 一个候选')
  assert.equal(candidates[0].type, 'tool', '失配走工具说明更新那一类')
  assert.ok(candidates[0].evidence.some((e) => e.kind === 'probe'), '证据里挂着探针那次报告')
  assert.ok(String(candidates[0].draft).includes('p_bad'), `草稿点名失配的承诺（实际：${candidates[0].draft}）`)
  // 兑现的报告不该凭空生候选（无失配 = 无课，不硬凑）
  const clean = runProbe({ promises: [fakePromise('p_ok', () => ({ ok: true, actual: '发生了', evidence: 'e' }))], rig: () => ({}), now: T0 })
  assert.equal(detectCandidates({ lessons: [], violations: [], probeReport: clean }).length, 0, '全兑现时②不硬凑候选')
})

// ------------------------------------------------- 只测不改：真账本一个字节不碰

function bookRig({ nodes = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'probe-org-'))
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
  loadFeelTracker(book)
  loadEmotionIndex(book)
  book.nodes.push(...nodes)
  return { dir, book, bookDir, stateFile: join(bookDir, 'probe.json') }
}

test('createProbeCommands：跑一轮落 probe.json，真账本节点数与字节都不动', () => {
  const node = { id: 'r_keep', at: T0, lastAt: T0, text: '真账本里的一条', kind: 'fact', weight: 0.6, source: 'user' }
  const rig = bookRig({ nodes: [node] })
  const before = JSON.stringify(rig.book.nodes)
  const commands = createProbeCommands({ book: rig.book, log: () => {}, cfg: () => ({ probeSchedule: 7 }), now: () => T0 })
  const report = commands.runProbe()
  assert.equal(report.at, T0)
  assert.equal(report.counts.mismatches, 0)
  assert.equal(JSON.stringify(rig.book.nodes), before, '探针不写账本节点')
  assert.equal(rig.book.nodes.length, 1, '也没多出探针自己的节点')
  assert.ok(existsSync(rig.stateFile), '报告落自己的 probe.json')
  const st = JSON.parse(readFileSync(rig.stateFile, 'utf8'))
  assert.equal(st.lastRunAt, T0)
  assert.equal(st.lastReport.counts.promises, PROMISE_LIST.length)
  const got = commands.lastProbe()
  assert.equal(got.lastRunAt, T0)
  assert.equal(got.report.counts.verified, PROMISE_LIST.length)
  rmSync(rig.dir, { recursive: true, force: true })
})

test('createProbeCommands：状态自持——跑完 7 天内不到点，满 7 天到点；周期 0 永远只手动', () => {
  const rig = bookRig()
  const commands = createProbeCommands({ book: rig.book, log: () => {}, cfg: () => ({ probeSchedule: 7 }), now: () => T0 })
  commands.runProbe()
  assert.equal(commands.probeDue(T0 + 7 * DAY - 1), false, '刚跑完不到点')
  assert.equal(commands.probeDue(T0 + 7 * DAY), true, '满 7 天到点')
  const manual = createProbeCommands({ book: rig.book, log: () => {}, cfg: () => ({ probeSchedule: 0 }), now: () => T0 })
  assert.equal(manual.probeDue(T0 + 400 * DAY), false, '周期 0 只手动')
  rmSync(rig.dir, { recursive: true, force: true })
})

test('probeDue：从没跑过 = 到点；负周期 = 只手动（与审计同一把尺）', () => {
  assert.equal(probeDue(0, T0, 7), true, '装上先证明自己活着')
  assert.equal(probeDue(0, T0, 0), false)
  assert.equal(probeDue(0, T0, -1), false)
})
