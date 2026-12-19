/**
 * life-kernel-2-recall.test.mjs —— 生命内核二期「记忆红线因果链」读侧钉。
 *
 * 设计文档 life-kernel-design.md 二·3「多年前的子弹正中眉心」（读路径）：
 *   · 顺藤摸瓜：recall 沿链递归带出（链·第N环），链尾闭环章（已闭环），≥3 环提总卡。
 * 纯逻辑的钉在 chain.test.mjs；写侧的钉在 life-kernel-2-write.test.mjs。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createBook, loadEmotionIndex, loadFeelTracker } from '../../core/protocol/book.js'
import { createEmotionCommands } from '../commands/emotion.mjs'
import { createLedgerCommands } from '../commands/ledger.mjs'
import { createRecallCommands } from '../commands/recall.mjs'

const T0 = Date.parse('2026-12-19T02:00:00.000Z')

function nodeOf(id, text, audience = 'any', extra = {}) {
  return {
    id,
    at: T0 - 600_000,
    lastAt: T0 - 600_000,
    text,
    kind: 'fact',
    weight: 0.8,
    changes: '',
    conflicts: '',
    willDo: '',
    known: '',
    tags: [],
    refs: [],
    touches: [],
    audience,
    happenedAt: 0,
    prev: '',
    prevSelf: '',
    anchor: false,
    anchorWhy: '',
    restoredAt: 0,
    replaces: [],
    contexts: [],
    hits: 0,
    answered: false,
    moodAt: null,
    sealed: false,
    sealUntil: 0,
    sealCond: '',
    faded: false,
    superseded: false,
    supersededBy: '',
    supersededAt: 0,
    transformed: false,
    transformedBy: '',
    transformedAt: 0,
    slot: '',
    context: '',
    ...extra,
  }
}

/** recall 命令 rig（commands.test.mjs 的 recallRig 同构） */
function recallRig() {
  const dir = mkdtempSync(join(tmpdir(), 'lk2r-'))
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
  const cfg = () => ({ enabled: true, recallAudience: 'off' })
  const emo = createEmotionCommands({ book, log: () => {}, cfg, now: () => T0, resolveDshHome: () => dir })
  const ledger = createLedgerCommands({ book, log: () => {}, cfg, now: () => T0, pulls: emo })
  const recall = createRecallCommands({ book, log: () => {}, cfg, now: () => T0, pulls: emo, ledger, emo })
  return { dir, book, recall }
}

/** 设计文档的原型故事：埋子弹 → 有后续 → 跨年闭环 */
function chainBook() {
  const { book, recall } = recallRig()
  book.nodes.push(
    nodeOf('r_bullet', '猫猫跟同事吵了一架，吃了顿好的解气', 'any', { at: T0 - 3 * 86400_000, lastAt: T0 - 3 * 86400_000 }),
    nodeOf('r_followup', '两周后她说那个同事又甩锅了', 'any', {
      at: T0 - 2 * 86400_000,
      lastAt: T0 - 2 * 86400_000,
      refs: ['r_bullet'],
    }),
    nodeOf('r_close', '两年后那个同事被开除了，这事算了了', 'any', {
      at: T0 - 86400_000,
      lastAt: T0 - 86400_000,
      refs: ['r_followup'],
      status: 'resolved',
    }),
  )
  return { book, recall }
}

test('顺藤摸瓜：命中中段 → 前因（第1环）后果（第3环）按时间带出；链尾闭环章；3 环提总卡', () => {
  const { recall } = chainBook()
  const out = recall.recall({ query: '甩锅' }, { cwd: 'D:\\work', sessionId: 's-lk2' })
  const iHit = out.items.findIndex((l) => l.startsWith('r_followup '))
  assert.ok(iHit >= 0, `命中中段（items: ${out.items.join(' / ')}）`)
  assert.ok(out.items[iHit + 1]?.startsWith('r_bullet ') && out.items[iHit + 1].endsWith('（链·第1环）'), `前因第1环（${out.items[iHit + 1]}）`)
  assert.ok(
    out.items[iHit + 2]?.startsWith('r_close ') && out.items[iHit + 2].endsWith('（链·第3环）（已闭环）'),
    `后果第3环 + 链尾闭环章（${out.items[iHit + 2]}）`,
  )
  assert.ok(out.note.includes('这条链有 3 环了，可以考虑写一张来龙去脉总卡'), `总览伏笔（${out.note}）`)
})

test('顺藤摸瓜：命中闭环那条 → 整串拽出，闭环章盖在命中主行上（尾条是命中本身）', () => {
  const { recall } = chainBook()
  const out = recall.recall({ query: '开除' }, { cwd: 'D:\\work', sessionId: 's-lk2' })
  const iHit = out.items.findIndex((l) => l.startsWith('r_close '))
  assert.ok(iHit >= 0, '命中闭环条')
  assert.ok(out.items[iHit + 1]?.startsWith('r_bullet ') && out.items[iHit + 1].endsWith('（链·第1环）'), '前因第1环')
  assert.ok(out.items[iHit + 2]?.startsWith('r_followup ') && out.items[iHit + 2].endsWith('（链·第2环）'), '中段第2环')
  assert.ok(out.items[iHit]?.endsWith('（已闭环）'), `尾条是命中本身 → 章盖主行（${out.items[iHit]}）`)
})

test('顺藤摸瓜红线：sealed 中间环断藤——那一头拽不出来（翻身位行不算链行）', () => {
  const { book, recall } = recallRig()
  book.nodes.push(
    nodeOf('r_s1', '埋下子弹的那件事', 'any', { at: T0 - 3 * 86400_000, lastAt: T0 - 3 * 86400_000 }),
    nodeOf('r_s2', '被按住的后续', 'any', { at: T0 - 2 * 86400_000, lastAt: T0 - 2 * 86400_000, refs: ['r_s1'], sealed: true }),
    nodeOf('r_s3', '更后面的进展', 'any', { at: T0 - 86400_000, lastAt: T0 - 86400_000, refs: ['r_s2'] }),
  )
  const out = recall.recall({ query: '进展' }, { cwd: 'D:\\work', sessionId: 's-lk2' })
  assert.ok(out.items.some((l) => l.startsWith('r_s3 ')), '命中条照常')
  // 断藤看的是链行：r_s1 可能以「翻身位」被单独拾起（既有机制），但绝不带着链环标出现
  assert.ok(
    !out.items.some((l) => (l.startsWith('r_s1 ') || l.startsWith('r_s2 ')) && l.includes('（链·')),
    'sealed 断藤：r_s2 不上链，r_s1 在藤的那一头也拽不出来（无链行）',
  )
  assert.ok(!out.items.some((l) => l.includes('被按住的后续')), '按住的条连翻身位也不进（按住就是不参与）')
})

test('顺藤摸瓜红线：private 环普通轮不上链，deep 轮上（深观是她自己的权利）', () => {
  const { book, recall } = recallRig()
  // 语料垫够（searchNodes 的 MIN_RELEVANCE 在单文档语料上 idf 塌缩会误杀——R1D-15 同款教训）
  book.nodes.push(
    nodeOf('r_fill1', '海边看日出的那个傍晚', 'any', { at: T0 - 5 * 86400_000, lastAt: T0 - 5 * 86400_000 }),
    nodeOf('r_fill2', '桥梁工程验收要注意伸缩缝', 'any', { at: T0 - 4 * 86400_000, lastAt: T0 - 4 * 86400_000 }),
    nodeOf('r_fill3', '画展筹备的预算表订好了', 'any', { at: T0 - 3 * 86400_000, lastAt: T0 - 3 * 86400_000 }),
  )
  book.nodes.push(
    nodeOf('r_p1', '私账的开头', 'any', { at: T0 - 2 * 86400_000, lastAt: T0 - 2 * 86400_000 }),
    nodeOf('r_p2', '深观层的那一页后续', 'any', { at: T0 - 86400_000, lastAt: T0 - 86400_000, refs: ['r_p1'], private: true }),
  )
  const out = recall.recall({ query: '私账的开头' }, { cwd: 'D:\\work', sessionId: 's-lk2' })
  assert.ok(out.items.some((l) => l.startsWith('r_p1 ')), `命中公开条（items: ${out.items.join(' / ')}）`)
  assert.ok(!out.items.some((l) => l.includes('深观层的那一页后续')), '普通轮 private 不上链')
  const deep = recall.recall({ query: '私账的开头', deep: true }, { cwd: 'D:\\work', sessionId: 's-lk2' })
  assert.ok(deep.items.some((l) => l.startsWith('r_p2 ') && l.endsWith('（链·第2环）')), 'deep 轮 private 上链')
})

test('顺藤摸瓜防爆炸：8 环链最多带出 5 条，总卡提示报全链环数', () => {
  const { book, recall } = recallRig()
  const nodes = []
  for (let i = 1; i <= 8; i += 1) {
    nodes.push(
      nodeOf(`r_c${i}`, i === 1 ? '子弹一号埋在这' : `后续第 ${i} 段进展`, 'any', {
        at: T0 - (9 - i) * 86400_000,
        lastAt: T0 - (9 - i) * 86400_000,
        refs: i > 1 ? [`r_c${i - 1}`] : [],
      }),
    )
  }
  book.nodes.push(...nodes)
  const out = recall.recall({ query: '子弹一号' }, { cwd: 'D:\\work', sessionId: 's-lk2' })
  const chainRows = out.items.filter((l) => /（链·第\d+环）$/.test(l))
  assert.equal(chainRows.length, 5, `最多带 5 条（实际 ${chainRows.length}）`)
  assert.ok(chainRows.every((l, idx) => l.endsWith(`（链·第${idx + 2}环）`)), '第2..6环依次带出')
  assert.ok(out.note.includes('这条链有 8 环了'), `总卡提示报全链环数（${out.note}）`)
})

test('总览伏笔：两环的链不提总卡（≥3 才提）；无 refs 的普通命中行为不变', () => {
  const { book, recall } = recallRig()
  book.nodes.push(
    nodeOf('r_t1', '埋下子弹的那件事', 'any', { at: T0 - 2 * 86400_000, lastAt: T0 - 2 * 86400_000 }),
    nodeOf('r_t2', '后续的进展记一笔', 'any', { at: T0 - 86400_000, lastAt: T0 - 86400_000, refs: ['r_t1'] }),
    nodeOf('r_plain', '一条没有红线的普通记忆'),
  )
  const out = recall.recall({ query: '进展' }, { cwd: 'D:\\work', sessionId: 's-lk2' })
  assert.ok(out.items.some((l) => l.startsWith('r_t1 ') && l.endsWith('（链·第1环）')), '两环链照带')
  assert.ok(!out.note.includes('总卡'), '两环不提总卡')
  const plain = recall.recall({ query: '普通记忆' }, { cwd: 'D:\\work', sessionId: 's-lk2' })
  assert.equal(plain.items.filter((l) => l.includes('（链·')).length, 0, '无 refs → 无链行')
  assert.ok(!plain.note.includes('总卡'), '无链 → 无总卡提示')
})

test('多命中同链：链行只跟第一条命中走，不重复拽；总卡只提一次', () => {
  const { book, recall } = recallRig()
  book.nodes.push(
    nodeOf('r_m1', '画展筹备的第一次会议', 'any', { at: T0 - 3 * 86400_000, lastAt: T0 - 3 * 86400_000 }),
    nodeOf('r_m2', '画展筹备改到滨江仓库', 'any', { at: T0 - 2 * 86400_000, lastAt: T0 - 2 * 86400_000, refs: ['r_m1'] }),
    nodeOf('r_m3', '画展筹备的请柬印好了', 'any', { at: T0 - 86400_000, lastAt: T0 - 86400_000, refs: ['r_m2'] }),
  )
  const out = recall.recall({ query: '画展筹备', limit: 5 }, { cwd: 'D:\\work', sessionId: 's-lk2' })
  const chainRows = out.items.filter((l) => /（链·第\d+环）$/.test(l))
  assert.equal(chainRows.length, 0, '成员全是命中条，无可带出')
  assert.equal((out.note.match(/来龙去脉总卡/g) ?? []).length, 1, '同一条链只提一次')
})
