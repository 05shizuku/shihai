/**
 * test/knowledge.test.mjs —— 知识类（kind: knowledge，2026-12-25）的钉组。
 *
 * 用户原话：「这些可以不需要淡忘的……这个类别应该与记忆分离，也不需要时间锚点，
 * 只需要记得并且能吸收设计的正确观点什么的」。
 *
 * 六族钉：
 *   1. 枚举扩展：KINDS 加 knowledge、normKind 归一、KIND_LABEL=知识
 *   2. 不衰减：score / decayFactor / tauDays / weightAxis / recencyAxis 都不随时间扣分
 *   3. 与记忆分离：主段「我记得的」候选不含 knowledge
 *   4. 知识段：单独渲染【知识】段，有条目、无「N 天前」等相对时间文案，按 weight 高者优先、受 limit 约束
 *   5. remember kind=knowledge 能落账（不需要答三问也能进知识段）
 *   6. memory_list 的 kind 统计里出现 knowledge
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createBook, loadEmotionIndex, loadFeelTracker } from '../../core/protocol/book.js'
import {
  KIND_LABEL,
  KINDS,
  KNOWLEDGE_LIMIT_DEFAULT,
  activeKnowledgeNodes,
  decayFactor,
  makeNode,
  normKind,
  renderKnowledgeSection,
  renderLine,
  renderSection,
  score,
  tauDays,
} from '../../core/memory.js'
import { recencyAxis, weightAxis } from '../../core/activation.js'
import { createEmotionCommands } from '../commands/emotion.mjs'
import { createLedgerCommands } from '../commands/ledger.mjs'
import { createRememberCommands } from '../commands/remember.mjs'

const NOW = Date.parse('2026-12-25T02:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000

const CFG = (extra = {}) => {
  const base = {
    enabled: true,
    recallAudience: 'off',
    maxTextLength: 1200,
    injectLimit: 3,
    openLimit: 3,
    maxChars: 1200,
    habitLimit: 3,
    knowledgeEnabled: true,
    knowledgeSectionOrder: 8676,
    knowledgeMaxChars: 800,
    knowledgeSectionLimit: 8,
    selfMaxChars: 800,
    selfEnabled: true,
    unsettledEnabled: true,
    unsettledMaxChars: 800,
    habitEnabled: true,
    habitMaxChars: 800,
    curiosityEnabled: true,
    curiosityLimit: 3,
    curiosityMaxChars: 800,
    emotionEnabled: true,
    emotionSectionEnabled: true,
    emotionMaxChars: 800,
    narrationEnabled: true,
    narrationIntervalDays: 7,
    narrationSectionMaxChars: 800,
    streamEnabled: true,
    streamSectionMaxChars: 800,
    ...extra,
  }
  return () => base
}

function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'knowledge-'))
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
  const emo = createEmotionCommands({ book, log: () => {}, cfg: CFG(), now: () => NOW, resolveDshHome: () => dir })
  const ledger = createLedgerCommands({ book, log: () => {}, cfg: CFG(), now: () => NOW, pulls: emo })
  const cmds = createRememberCommands({ book, log: () => {}, cfg: CFG(), now: () => NOW, ledger, emo })
  return { dir, book, ledger, remember: cmds.remember }
}

const kn = (text, extra = {}) =>
  makeNode({ text, kind: 'knowledge', weight: 0.8, at: NOW, lastAt: NOW, ...extra }, NOW)

// ------------------------------------------------- 1. 枚举扩展

test('枚举扩展：KINDS 含 knowledge、normKind 归一、KIND_LABEL=知识', () => {
  assert.ok(KINDS.includes('knowledge'), 'knowledge 在 KINDS 里')
  assert.equal(normKind('knowledge'), 'knowledge', 'normKind 认得 knowledge')
  assert.equal(normKind('KNOWLEDGE'), 'knowledge', '大小写归一')
  assert.equal(KIND_LABEL.knowledge, '知识', 'KIND_LABEL.knowledge = 知识')
})

// ------------------------------------------------- 2. 不衰减

test('不衰减：score 在 0 / 30 / 300 天后完全一样，不看时间', () => {
  const n = kn('写下来的才算数——这是观点，不是记忆')
  const s0 = score(n, NOW)
  const s30 = score(n, NOW + 30 * DAY)
  const s300 = score(n, NOW + 300 * DAY)
  assert.equal(s30, s0, '30 天后分数不降')
  assert.equal(s300, s0, '300 天后分数不降')
  assert.ok(s0 > 0, '分数为正')
  assert.equal(decayFactor(0.8, NOW, NOW + 300 * DAY, 'knowledge'), 1, 'decayFactor 恒为 1')
  assert.equal(tauDays(0.8, 'knowledge'), Infinity, 'τ = ∞：没有半衰期')
})

test('不衰减（激活度两路）：weightAxis / recencyAxis 不随时间扣分', () => {
  const n = kn('可吸收观点', { weight: 0.8 })
  assert.equal(weightAxis(n, NOW + 300 * DAY), weightAxis(n, NOW), 'weightAxis 300 天不变')
  assert.equal(recencyAxis(n, NOW + 300 * DAY), recencyAxis(n, NOW), 'recencyAxis 300 天不变')
  assert.equal(recencyAxis(n, NOW), 1, '知识没有时间锚点：新近一路恒为 1')
})

test('对照：普通 memory 会随时间淡（确认上述不降不是分数公式坏了）', () => {
  const f = makeNode({ text: '普通事实', kind: 'fact', weight: 0.8, at: NOW, lastAt: NOW }, NOW)
  assert.ok(score(f, NOW + 30 * DAY) < score(f, NOW), 'fact 30 天后分数下降')
})

// ------------------------------------------------- 3. 与记忆分离

test('主段「我记得的」不含 knowledge（不跟普通记忆抢位置）', () => {
  const know = kn('知识条不该进我记得的', { known: '答过四问' })
  const fact = makeNode({ text: '普通事实记得的', kind: 'fact', weight: 0.5, at: NOW, lastAt: NOW, known: '想过' }, NOW)
  const sec = renderSection([know, fact], { now: NOW, limit: 5 })
  assert.ok(sec.includes('普通事实记得的'), '主段有普通记忆')
  assert.ok(!sec.includes('知识条不该进我记得的'), '主段排除 knowledge')
})

test('普通记忆的候选池把 knowledge 让给知识段（即使 knowledge 分量更高）', () => {
  const know = kn('分量 0.95 的知识', { weight: 0.95, known: '想过' })
  const fact = makeNode({ text: '分量 0.1 的事实', kind: 'fact', weight: 0.1, at: NOW, lastAt: NOW, known: '想过' }, NOW)
  const sec = renderSection([know, fact], { now: NOW, limit: 1 })
  assert.ok(sec.includes('分量 0.1 的事实'), '主段只剩普通记忆')
  assert.ok(!sec.includes('分量 0.95 的知识'), 'knowledge 不在主段候选里')
})

// ------------------------------------------------- 4. 知识段渲染

test('知识段：有条目、带【知识】头、无相对时间文案', () => {
  const old = kn('先记着的一条知识', { weight: 0.6, at: NOW - 40 * DAY, lastAt: NOW - 40 * DAY })
  const sec = renderKnowledgeSection([old], { now: NOW })
  assert.ok(sec.includes('【知识】'), '有【知识】段头')
  assert.ok(sec.includes('先记着的一条知识'), '有条目')
  assert.ok(!/天前|小时前|分钟前|刚写下/.test(sec), '不带「N 天前」这类相对时间文案')
  assert.ok(!sec.includes('分量'), '知识段只列观点，不亮分量')
})

test('renderLine 渲染 knowledge 行也不带相对时间', () => {
  const old = kn('老知识', { weight: 0.6, at: NOW - 40 * DAY, lastAt: NOW - 40 * DAY })
  const line = renderLine(old, NOW)
  assert.ok(line.includes('【知识】'), 'kind 标签是【知识】')
  assert.ok(!/天前|小时前|分钟前|刚写下/.test(line), '行里没有相对时间')
})

test('知识段：按 weight 高者优先，受 limit 约束（默认 8）', () => {
  const low = kn('低分量知识', { weight: 0.2 })
  const high = kn('高分量知识', { weight: 0.9 })
  const mid = kn('中分量知识', { weight: 0.5 })
  const sec = renderKnowledgeSection([low, high, mid], { now: NOW, limit: 2 })
  assert.ok(sec.includes('高分量知识'), '最高的在')
  assert.ok(sec.includes('中分量知识'), '第二高的在')
  assert.ok(!sec.includes('低分量知识'), 'limit=2 时低分量被截掉')
  assert.equal(KNOWLEDGE_LIMIT_DEFAULT, 8, '默认上限 8')
  const many = Array.from({ length: 10 }, (_, i) => kn(`知识${i}`, { weight: 0.1 + i * 0.05 }))
  assert.equal(activeKnowledgeNodes(many, NOW).length, 8, '默认最多取 8 条')
})

test('知识段：空 / limit=0 / 按住 / 退下的不进段', () => {
  assert.equal(renderKnowledgeSection([], { now: NOW }), '', '空 = 空串')
  const n = kn('知识')
  assert.equal(renderKnowledgeSection([n], { now: NOW, limit: 0 }), '', 'limit=0 不挂')
  assert.equal(renderKnowledgeSection([{ ...n, sealed: true }], { now: NOW }), '', '按住的进不去')
  assert.equal(renderKnowledgeSection([{ ...n, superseded: true }], { now: NOW }), '', '退下的进不去')
})

// ------------------------------------------------- 5. remember 落账

test('remember kind=knowledge 能落账（不需要三问），并进知识段', async () => {
  const r = rig()
  try {
    const got = await r.remember({ text: '设计里的正确观点：先拢信息再动手', kind: 'knowledge' }, {})
    assert.equal(got.ok, true, '落账成功')
    const node = r.book.nodes.find((n) => n.id === got.id)
    assert.ok(node, '节点在账本里')
    assert.equal(node.kind, 'knowledge', 'kind 落成 knowledge')
    assert.equal(node.weight, 0.5, '默认分量 0.5')
    assert.ok(!String(got.note).includes('只进了原话层'), '知识不套「只进原话层」的回执（记住即挂知识段）')
    assert.ok(String(got.note).includes('知识'), '回执说明知识类的边界')
    const sec = renderKnowledgeSection(r.book.nodes, { now: NOW })
    assert.ok(sec.includes('先拢信息再动手'), '没答三问的知识照样进【知识】段')
  } finally {
    rmSync(r.dir, { recursive: true, force: true })
  }
})

// ------------------------------------------------- 6. memory_list 统计

test('memory_list 的 kind 统计里出现 knowledge', async () => {
  const r = rig()
  try {
    const got = await r.remember({ text: '可吸收的观点', kind: 'knowledge', weight: 0.7 }, {})
    assert.equal(got.ok, true)
    const list = r.ledger.memoryList({}, {})
    assert.ok(list.ok, 'memory_list 返回 ok')
    assert.ok(list.summary.includes('知识 1'), `摘要分类里有「知识 1」（实际：${list.summary}）`)
  } finally {
    rmSync(r.dir, { recursive: true, force: true })
  }
})
