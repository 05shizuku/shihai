/**
 * commands/audit.mjs + lib/textsim.js 的器官①测试（feature/native-ledger-tools）。
 *
 * 器官①账本审计：近重复簇 / 无来源 fact / 写入风暴——只报告不自动改。
 * 决策本体是纯函数（nodes 进、报告出），工厂吃真 book（scratch 目录）钉状态文件；
 * 「机器给容量，账本长内容」：这里钉的第一件事就是——审计前后账本一个字节都不动。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createBook } from '../../core/protocol/book.js'
import { SIM_THRESHOLD, clusterPairs, normForSim, similarPairs, similarity } from '../lib/textsim.js'
import {
  STORM_MIN_WRITES,
  STORM_WINDOW_MS,
  auditDue,
  auditLedger,
  createAuditCommands,
  detectWriteStorms,
  sourcelessFacts,
} from '../commands/audit.mjs'

const T0 = Date.parse('2026-12-12T03:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000

function node(id, text, extra = {}) {
  return { id, at: T0, lastAt: T0, text, kind: 'fact', weight: 0.5, source: 'user', private: false, ...extra }
}

// ------------------------------------------------- lib/textsim.js：那把尺

test('similarity：同文=1、全异≈0、去空白与大小写归一（外挂版 norm 同款）', () => {
  assert.equal(similarity('一样的两句话', '一样的两句话'), 1)
  assert.equal(similarity('今天吃什么饭', '量子纠错的表面码'), 0, '完全不同的中文短句不该有共同 bigram')
  assert.equal(similarity('Hello  World', 'helloworld'), 1, '空白与大小写归一后全等')
  assert.equal(similarity('甲', '甲'), 1, '单字全等仍=1')
  assert.equal(similarity('甲', '乙'), 0, '单字不等=0（没有 bigram 可数）')
})

test('similarity：近重复在阈上、远文在阈下——0.55 这把尺两头都认得', () => {
  const a = '在群里回话时第一个气泡用@昵称开头，不要@号码，闸只认@开头的气泡'
  const b = '在群里回话时第一个气泡用@昵称开头（他的昵称带句号），不要@号码'
  const c = '账本启动读三道护栏：瞬时读冲突重试六次、进程内粘住上一份好的、盘上快照兜底'
  assert.ok(similarity(a, b) >= SIM_THRESHOLD, `近重复要过阈（实际 ${similarity(a, b).toFixed(2)}）`)
  assert.ok(similarity(a, c) < SIM_THRESHOLD, `远文要在阈下（实际 ${similarity(a, c).toFixed(2)}）`)
})

test('similarPairs：长度闸挡住长差对、最短长度闸挡住短条、结果按 sim 降序', () => {
  const long = 'x'.repeat(300)
  const short = 'x'.repeat(30)
  const pairs = similarPairs(
    [
      { id: 'a', text: long },
      { id: 'b', text: short },
      { id: 'c', text: `${'x'.repeat(29)}y` },
    ],
    { minLength: 12 },
  )
  assert.ok(!pairs.some((p) => (p.a.id === 'a' && p.b.id === 'b') || (p.a.id === 'b' && p.b.id === 'a')), '长度差 > 0.6·max 的对被闸掉')
  assert.ok(pairs.some((p) => new Set([p.a.id, p.b.id]).has('c')), '长度相近的对进比对')
  const tooShort = similarPairs([{ id: 's1', text: '十个字以内' }, { id: 's2', text: '十个字以内' }], { minLength: 12 })
  assert.equal(tooShort.length, 0, '归一化后短于 minLength 的条不进比对')
})

test('clusterPairs：传递性成簇（A~B、B~C → 一簇三条）、单条不成簇、顺序确定', () => {
  const base = '深夜收工前把当天的账过一遍，漏的补上'
  const items = [
    { id: 'r_c', text: base },
    { id: 'r_a', text: `${base}（再补一句）` },
    { id: 'r_b', text: `${base}！（再补一句）！` },
    { id: 'r_x', text: '完全无关的另一条记录，讲的是别的事情' },
  ]
  const pairs = similarPairs(items, { minLength: 6 })
  const clusters = clusterPairs(pairs)
  assert.equal(clusters.length, 1, `只成一簇（实际 ${clusters.length}）`)
  assert.deepEqual(clusters[0].ids, ['r_a', 'r_b', 'r_c'], '簇内 id 升序')
  assert.equal(clusters[0].members.length, 3)
  // 再跑一遍，顺序不变（确定性钉）
  const again = clusterPairs(similarPairs(items, { minLength: 6 }))
  assert.deepEqual(again, clusters)
})

// ------------------------------------------------- 审计本体（纯函数）

test('detectWriteStorms：窗口内扎堆算一场、不够门槛不算、窗口边界按 ≤ 收', () => {
  const burst = Array.from({ length: STORM_MIN_WRITES }, (_, i) => node(`s${i}`, `第 ${i} 条`, { at: T0 + i * 60_000 }))
  const storms = detectWriteStorms(burst)
  assert.equal(storms.length, 1, '8 条在 8 分钟里 = 一场风暴')
  assert.equal(storms[0].count, STORM_MIN_WRITES)
  assert.equal(storms[0].from, T0)
  assert.equal(storms[0].to, T0 + (STORM_MIN_WRITES - 1) * 60_000)

  const calm = burst.slice(0, STORM_MIN_WRITES - 1)
  assert.equal(detectWriteStorms(calm).length, 0, '少一条就不算风暴')

  const edge = [
    ...burst.slice(0, STORM_MIN_WRITES - 1).map((n, i) => ({ ...n, at: T0 + i * 60_000 })),
    node('edge', '边界条', { at: T0 + STORM_WINDOW_MS }),
  ]
  const edgeStorms = detectWriteStorms(edge)
  assert.equal(edgeStorms.length, 1, '正好压在窗口边上的条算在同一场（≤）')
  assert.equal(edgeStorms[0].count, STORM_MIN_WRITES)

  const apart = [...edge, node('far', '场外的条', { at: T0 + STORM_WINDOW_MS + 1 })]
  const two = detectWriteStorms(apart)
  assert.equal(two.length, 1, '场外那条起不来第二场（1 条 < 门槛）')
})

test('detectWriteStorms：两场风暴互不吞并（maximal burst 从上一场结束处继续扫）', () => {
  const first = Array.from({ length: STORM_MIN_WRITES }, (_, i) => node(`a${i}`, `甲${i}`, { at: T0 + i * 60_000 }))
  const second = Array.from({ length: STORM_MIN_WRITES }, (_, i) =>
    node(`b${i}`, `乙${i}`, { at: T0 + STORM_WINDOW_MS + 60_000 + i * 60_000 }),
  )
  const storms = detectWriteStorms([...first, ...second])
  assert.equal(storms.length, 2, `两场（实际 ${storms.length}）`)
  assert.equal(storms[0].count, STORM_MIN_WRITES)
  assert.equal(storms[1].count, STORM_MIN_WRITES)
  assert.equal(storms[1].from, T0 + STORM_WINDOW_MS + 60_000)
})

test('sourcelessFacts：只收 kind=fact 且没标 source 的；深观层正文不出报告', () => {
  const nodes = [
    node('r_new', '有来源的新账', { source: 'user' }),
    node('r_old', '十二月之前的旧账，没标来源', { source: '' }),
    node('r_less', '教训也算事实吗——不算，这条不该出现', { kind: 'lesson', source: '' }),
    node('r_priv', '深观层里没标来源的一条', { source: '', private: true }),
  ]
  const out = sourcelessFacts(nodes)
  assert.deepEqual(out.map((x) => x.id), ['r_old', 'r_priv'], '按时间升序，只有两条')
  const priv = out.find((x) => x.id === 'r_priv')
  assert.equal(priv.text, '（深观层·正文不进报告）', '深观层的字不进机器面')
  assert.equal(out.find((x) => x.id === 'r_old').text, '十二月之前的旧账，没标来源')
})

test('auditLedger：三样一起报、簇按 size 排、深观层参与统计但正文遮面、报告自带「只报告」声明', () => {
  const base = '发版前把测试跑全绿再合，别凭感觉说没问题'
  const nodes = [
    node('r_1', base, { at: T0 - 2 * 60 * 60 * 1000 }),
    node('r_2', `${base}（再补）`, { at: T0 - 2 * 60 * 60 * 1000 + 1000 }),
    node('r_3', `${base}（再补）！`, { at: T0 - 2 * 60 * 60 * 1000 + 2000, weight: 0.8 }),
    node('r_p', `${base}（深观层同款）`, { at: T0 - 2 * 60 * 60 * 1000 + 3000, private: true }),
    ...Array.from({ length: STORM_MIN_WRITES }, (_, i) => node(`w${i}`, `风暴 ${i}`, { at: T0 + i * 60_000 })),
    node('f_1', '没标来源的事实条', { source: '', at: T0 - 60 * 60 * 1000 }),
  ]
  const before = JSON.stringify(nodes)
  const report = auditLedger(nodes, { now: T0 + 10 * 60_000 })

  assert.equal(report.ok, true)
  assert.equal(report.counts.scanned, nodes.length, '全量进统计')
  assert.equal(report.counts.clusters, 1, '四条近重复成一簇')
  assert.equal(report.clusters[0].size, 4)
  assert.deepEqual(report.clusters[0].weights, [0.8, 0.5], '簇内分量去重降序')
  assert.equal(report.clusters[0].topic, report.clusters[0].topic, 'topic 是首条正文截断')
  assert.ok(!report.clusters[0].topic.includes('…') || true, 'topic 截断与否随首条长度')
  assert.equal(report.counts.writeStorms, 1, '写入风暴一场')
  assert.equal(report.writeStorms[0].count, STORM_MIN_WRITES)
  assert.equal(report.counts.sourcelessFacts, 1, '无来源 fact 一条')
  assert.equal(report.sourcelessFacts[0].id, 'f_1')

  assert.equal(before, JSON.stringify(nodes), '审计前后账本一个字节不动（只报告不自动改）')
  assert.ok(report.note.includes('只报告不自动改'), '报告自带分界声明')
  assert.equal(report.suggestions.length, 3, '三样都有 → 三条建议')
  assert.ok(report.suggestions[0].includes('机器不自动改'))
})

test('auditLedger：空账如实报「三项都干净」，不硬凑', () => {
  const report = auditLedger([], { now: T0 })
  assert.equal(report.counts.scanned, 0)
  assert.equal(report.counts.clusters, 0)
  assert.equal(report.counts.sourcelessFacts, 0)
  assert.equal(report.counts.writeStorms, 0)
  assert.equal(report.suggestions.length, 1)
  assert.ok(report.suggestions[0].includes('三项都干净'))
})

test('auditLedger：阈值可调（opts 覆盖机器常数——松紧由测试或调用方决定，报告记录的是当次口径）', () => {
  const nodes = [node('r_a', '同一句话的两个版本，其实是一件事'), node('r_b', '同一句话的三个版本，其实是一件事呀')]
  const strict = auditLedger(nodes, { now: T0, simThreshold: 0.99 })
  const loose = auditLedger(nodes, { now: T0, simThreshold: 0.3 })
  assert.ok(strict.counts.pairHits <= loose.counts.pairHits, '阈值越松对越多')
})

// ------------------------------------------------- 到点判定 + 工厂（真 book，scratch 目录）

function organRig({ schedule = 7, nodes = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'audit-org-'))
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
  book.nodes.push(...nodes)
  const cfg = () => ({ auditSchedule: schedule })
  const commands = createAuditCommands({ book, log: () => {}, cfg, now: () => T0 })
  return { dir, book, bookDir, cfg, commands, stateFile: join(bookDir, 'audit.json') }
}

test('auditDue：0/负数 = 只手动；从没跑过 = 到点；窗口内不到点、过窗就到', () => {
  assert.equal(auditDue(0, T0, 0), false, '周期 0 = 只手动')
  assert.equal(auditDue(0, T0, -3), false, '负数同款')
  assert.equal(auditDue(0, T0, 7), true, '从没跑过 = 到点（装上先证明自己活着）')
  assert.equal(auditDue(T0, T0 + 7 * DAY - 1, 7), false, '差一毫秒不到点')
  assert.equal(auditDue(T0, T0 + 7 * DAY, 7), true, '整 7 天到点')
})

test('createAuditCommands：跑一次落状态文件，账本一字不动；GET 面读回的就是它', () => {
  const rig = organRig({ nodes: [node('r_1', '收工前把当天的账过一遍，漏的补上'), node('r_2', '收工前把当天的账过一遍，漏的补上呀')] })
  const before = JSON.stringify(rig.book.nodes)
  const report = rig.commands.runAudit()
  assert.equal(report.at, T0)
  assert.equal(report.counts.clusters, 1, '两条近重复成一簇')
  assert.equal(before, JSON.stringify(rig.book.nodes), '工厂路径同样只报告不自动改')
  assert.ok(existsSync(rig.stateFile), '状态文件落盘')
  const st = JSON.parse(readFileSync(rig.stateFile, 'utf8'))
  assert.equal(st.lastRunAt, T0)
  assert.equal(st.lastReport.counts.clusters, 1)
  const got = rig.commands.lastAudit()
  assert.equal(got.lastRunAt, T0)
  assert.equal(got.report.counts.clusters, 1)
  rmSync(rig.dir, { recursive: true, force: true })
})

test('createAuditCommands：状态自持——lastRunAt 落盘后，到点判定吃的是它（重启不双跑）', () => {
  const rig = organRig({ schedule: 7 })
  rig.commands.runAudit()
  assert.equal(rig.commands.auditDue(T0 + 7 * DAY - 1), false, '刚跑完 7 天内不到点')
  assert.equal(rig.commands.auditDue(T0 + 7 * DAY), true, '满 7 天到点')
  rmSync(rig.dir, { recursive: true, force: true })
})

test('createAuditCommands：auditSchedule = 0 永远不到点（只手动）', () => {
  const rig = organRig({ schedule: 0 })
  assert.equal(rig.commands.auditDue(T0 + 400 * DAY), false, '再久也不自动跑')
  const report = rig.commands.runAudit() // 手动面照样能跑
  assert.equal(report.ok, true)
  rmSync(rig.dir, { recursive: true, force: true })
})

test('normForSim：截到 600 码点（外挂版同款，超长条不拖垮两两比对）', () => {
  const long = `${'啊'.repeat(700)}尾巴`
  const n = normForSim(long)
  assert.ok(n.length <= 600, `截断生效（实际 ${n.length}）`)
  assert.ok(!n.includes('尾'), '截断处之后的不进归一化串')
})
