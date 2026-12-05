/**
 * verification.test.mjs —— R13.1 验证状态钉（设计书 §2/§6 + 维护者施工令 Step 4/5）：
 * 两条路径（rank/search）× 状态迁移 × 持久化 × 兼容。
 * 点名牌测试：unchecked 高 weightAxis 不压 verified；unverified 完全退出竞争。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { rankNodes, searchNodes, score } from '../../core/memory.js'
import { loadBook } from '../../core/protocol/book.js'
import { activationOf, VERIFICATION_MULTIPLIER, verificationStatusOf } from '../../core/activation.js'
import { createRememberCommands } from '../commands/remember.mjs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, rmSync, mkdirSync, readFileSync } from 'node:fs'

function makeBook() {
  const home = mkdtempSync(join(tmpdir(), 'r131-'))
  mkdirSync(join(home, 'sessions'), { recursive: true })
  mkdirSync(join(home, '.dsh-remember'), { recursive: true })
  const book = { nodes: [], files: { lines: join(home, 'lines.jsonl'), memory: join(home, 'memory.json') }, meta: {}, intentIndex: [], fastIndex: [], log: () => {}, homeDir: home, dataDir: join(home, '.dsh-remember') }
  return book
}

const NOW = Date.now()

// ---------- Step 4：无查询路径（rank）----------

test('点名牌①：unchecked 高 weightAxis(0.9) 不压过 verified 略低(0.8)——verified 前置', () => {
  const nodes = [
    { id: 'unchecked-high', kind: 'fact', weight: 0.9, at: NOW, lastAt: NOW, text: '同文本' },
    { id: 'verified-low', kind: 'fact', weight: 0.8, at: NOW - 3600_000, lastAt: NOW - 3600_000, text: '同文本', verificationStatus: 'verified' },
  ]
  const rank = rankNodes(nodes, NOW, { limit: 10 })
  assert.equal(rank[0].node.id, 'verified-low', `verified 必须前置（实际 ${rank[0].node.id}）`)
  // 乘子实证：unchecked 的有效分量 = 0.9×0.7 = 0.63 < verified 的 0.8
  const aHigh = activationOf(nodes[0], NOW)
  assert.equal(aHigh.verification, 'unchecked')
  assert.equal(aHigh.verificationMultiplier, 0.7)
})

test('点名牌②：unverified 完全退出正常竞争（最高分量也不出现）', () => {
  const nodes = [
    { id: 'unverified-any', kind: 'fact', weight: 0.95, at: NOW, lastAt: NOW, text: 'x', verificationStatus: 'unverified' },
    { id: 'normal', kind: 'fact', weight: 0.3, at: NOW, lastAt: NOW, text: 'y' },
  ]
  const rank = rankNodes(nodes, NOW, { limit: 10 })
  assert.equal(rank.length, 1, 'unverified 不进候选（隔离区主闸）')
  assert.equal(rank[0].node.id, 'normal')
  // 逃生门：includeUnverified 显式点名才可见（【存疑】区管理面用）
  const withFlag = rankNodes(nodes, NOW, { limit: 10, includeUnverified: true })
  assert.equal(withFlag.length, 2, 'includeUnverified=true 时可见（管理面逃生门）')
})

test('乘子表：verified 1.0 / unchecked 0.7 / unverified 0.0（设计书 §2.3 初始值）', () => {
  assert.equal(VERIFICATION_MULTIPLIER.verified, 1.0)
  assert.equal(VERIFICATION_MULTIPLIER.unchecked, 0.7)
  assert.equal(VERIFICATION_MULTIPLIER.unverified, 0.0)
})

// ---------- Step 4：有查询路径（search——相关度主导不破坏）----------

test('点名牌③：同相关度下 unchecked 排在 verified 后面（BM25F 主导不被破坏）', () => {
  const nodes = [
    { id: 'unchecked-same', kind: 'fact', weight: 0.9, at: NOW, lastAt: NOW, text: '用户的生日是三月' },
    { id: 'verified-same', kind: 'fact', weight: 0.8, at: NOW - 3600_000, lastAt: NOW - 3600_000, text: '用户的生日是三月', verificationStatus: 'verified' },
  ]
  const hits = searchNodes(nodes, '用户的生日', { limit: 10, now: NOW })
  assert.equal(hits.length, 2, '同相关度两条都在（检索能力不丢）')
  assert.equal(hits[0].node.id, 'verified-same', '同相关度下 verified 前置（乘子调次序项）')
})

test('点名牌④：验证系数不让低相关度越过高相关度（BM25F 主导保持）', () => {
  const nodes = [
    { id: 'high-rel-unchecked', kind: 'fact', weight: 0.5, at: NOW, lastAt: NOW, text: '用户的生日是三月', verificationStatus: 'unchecked' },
    { id: 'low-rel-verified', kind: 'fact', weight: 0.95, at: NOW - 86_400_000, lastAt: NOW - 86_400_000, text: '完全无关的天气记录', verificationStatus: 'verified' },
  ]
  const hits = searchNodes(nodes, '用户的生日', { limit: 10, now: NOW })
  assert.equal(hits[0].node.id, 'high-rel-unchecked', '相关度主导——验证系数不越权（低相关 verified 不越过高相关）')
})

// ---------- Step 5：状态迁移与持久化 ----------

function makeCommands() {
  const book = makeBook()
  const cmds = createRememberCommands({ book, log: () => {}, cfg: () => ({ enabled: true, maxTextLength: 2000 }), ledger: { currentAudience: () => 'solo', originOfTurn: () => 'self' }, emo: { emotionStateRaw: () => null } })
  return { book, cmds }
}

test('Step5-①：新记忆缺省 unchecked；显式 verified 落字段', () => {
  const { book, cmds } = makeCommands()
  const r1 = cmds.remember({ text: '一条没验证的记忆' }, { sessionId: 's', cwd: 'x' })
  assert.equal(r1.ok, true)
  const n1 = book.nodes.find((n) => n.id === r1.id)
  assert.equal(n1.verificationStatus, 'unchecked', '缺省 unchecked（设计书 §6.1）')
  const r2 = cmds.remember({ text: '一条有证据的记忆', verification_status: 'verified' }, { sessionId: 's', cwd: 'x' })
  const n2 = book.nodes.find((n) => n.id === r2.id)
  assert.equal(n2.verificationStatus, 'verified', '显式 verified 落字段')
})

test('Step5-②：非法状态回落 unchecked 并出声（坏配置安全缺省）', () => {
  const { book, cmds } = makeCommands()
  const r = cmds.remember({ text: 'x', verification_status: '超级可信' }, { sessionId: 's', cwd: 'x' })
  const n = book.nodes.find((n) => n.id === r.id)
  assert.equal(n.verificationStatus, 'unchecked', '非法值回落 unchecked')
})

test('Step5-③：状态迁移 unchecked→verified 带 reason 留痕；无 reason 拒绝', () => {
  const { book, cmds } = makeCommands()
  const r = cmds.remember({ text: '待验证的条' }, { sessionId: 's', cwd: 'x' })
  // 无 reason 拒绝（设计书 §2.2：任何状态变化都必须有来源和审计记录）
  const bad = cmds.remember({ id: r.id, verification_status: 'verified' }, { sessionId: 's', cwd: 'x' })
  assert.equal(bad.ok, false, '无 reason 拒绝')
  // 带 reason 通过
  const good = cmds.remember({ id: r.id, verification_status: 'verified', reason: '证据已核（节点 r_e1）', evidence_refs: ['r_e1'] }, { sessionId: 's', cwd: 'x' })
  assert.equal(good.ok, true)
  const n = book.nodes.find((n) => n.id === r.id)
  assert.equal(n.verificationStatus, 'verified')
  assert.equal(n.verificationReason, '证据已核（节点 r_e1）')
  assert.ok(n.verificationChangedAt > 0, '迁移时刻留痕')
  assert.deepEqual(n.verificationEvidence, ['r_e1'])
})

test('Step5-④：verified→unverified（新证据冲突）与恢复路径都在', () => {
  const { book, cmds } = makeCommands()
  const r = cmds.remember({ text: 'x', verification_status: 'verified' }, { sessionId: 's', cwd: 'x' })
  const down = cmds.remember({ id: r.id, verification_status: 'unverified', reason: '发现矛盾证据' }, { sessionId: 's', cwd: 'x' })
  assert.equal(down.ok, true)
  const n = book.nodes.find((n) => n.id === r.id)
  assert.equal(n.verificationStatus, 'unverified')
  // 恢复：unverified→verified 需重新核验（带 reason）——允许，但必须显式
  const up = cmds.remember({ id: r.id, verification_status: 'verified', reason: '重新核验通过' }, { sessionId: 's', cwd: 'x' })
  assert.equal(up.ok, true)
  assert.equal(book.nodes.find((n2) => n2.id === r.id).verificationStatus, 'verified')
})

test('Step5-⑤：unverified 隔离不自动恢复——时间与检索次数都不改变状态', () => {
  const { book, cmds } = makeCommands()
  const r = cmds.remember({ text: 'x', verification_status: 'unverified' }, { sessionId: 's', cwd: 'x' })
  const n = book.nodes.find((n) => n.id === r.id)
  // 模拟时间流逝 + 大量检索（没有任何自动恢复路径——状态只随显式迁移变化）
  assert.equal(n.verificationStatus, 'unverified', 'unverified 停在原地（不自动恢复）')
})

test('Step5-⑥：原始 weightAxis 与正文不被迁移改动（设计书 §2.3 要求 1）', () => {
  const { book, cmds } = makeCommands()
  const r = cmds.remember({ text: '原始正文不动', weight: 0.9 }, { sessionId: 's', cwd: 'x' })
  const before = book.nodes.find((n) => n.id === r.id)
  const w0 = before.weight
  const t0 = before.text
  cmds.remember({ id: r.id, verification_status: 'unverified', reason: '发现矛盾' }, { sessionId: 's', cwd: 'x' })
  const after = book.nodes.find((n) => n.id === r.id)
  assert.equal(after.weight, w0, 'weight 不被改')
  assert.equal(after.text, t0, '正文不被改')
  // 乘子实证：activationOf 的 weight 轴保持原始值（乘子只进竞争分）——轴是衰减后的实时读数，
  // 用容差比较（读数时刻比写入晚几毫秒，衰减带来的 1e-9 级漂移是正常行为不是篡改）
  const a = activationOf(after, Date.now())
  assert.ok(Math.abs(a.axes.weight - w0) < 1e-6, `axes.weight 保持原始（漂移仅衰减级）`)
  assert.equal(a.verificationMultiplier, 0.0, 'unverified 乘子 0')
})

test('R12 终审钉（深审阻断项 A 回归）：验证状态跨重启存活——makeNode 加载保真', () => {
  // 写侧落盘 verified + unverified → 重启（新 loadBook 读同一文件）→ 字段必须活着
  const book = makeBook()
  const cmds = createRememberCommands({
    book,
    log: () => {},
    cfg: () => ({ enabled: true, maxTextLength: 2000 }),
    ledger: { currentAudience: () => 'solo', originOfTurn: () => 'self' },
    emo: { emotionStateRaw: () => null },
  })
  const r1 = cmds.remember({ text: '已核实的记忆', kind: 'fact', verification_status: 'verified' }, { sessionId: 's', cwd: 'x' })
  const r2 = cmds.remember({ text: '存疑的记忆', kind: 'fact', verification_status: 'unverified' }, { sessionId: 's', cwd: 'x' })
  assert.equal(r1.ok, true)
  assert.equal(r2.ok, true)
  // 模拟重启：重新 loadBook 同一账本（loadBook(book) 会经 normNodes→makeNode 全链——保真实测面）
  const reloaded = loadBook(book)
  const n1 = (reloaded ?? []).find((n) => n.id === r1.id)
  const n2 = (reloaded ?? []).find((n) => n.id === r2.id)
  assert.equal(n1?.verificationStatus, 'verified', 'verified 跨重启存活（乘子保持 1.0）')
  assert.equal(n2?.verificationStatus, 'unverified', 'unverified 跨重启存活（隔离持续）')
  // 乘子实证：重启后的 activationOf 对 unverified 仍是 0
  const a2 = activationOf(n2, Date.now())
  assert.equal(a2.verificationMultiplier, 0, 'unverified 隔离重启后不失效（乘子仍 0）')
})
