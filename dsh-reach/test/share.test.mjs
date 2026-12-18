/**
 * dsh-reach 想起你冲动单测（G2，像真人陪伴第二批之二）：只测 lib/reach.js 的纯逻辑——
 * makeShareRow / normShareRow / parseShareQueue / pickShareRows / makeShareEntry，
 * 以及 share 条在既有管线（isDue / describeWhen / renderDeliveryText）里的语义。
 * 跑法：node --test test/share.test.mjs
 *
 * 设计口径：队列文件只增不改（冲动账），收进账是 mode:'idle' 的普通记录——
 * 安静判定、递话、列表全复用现成的路；测的是「队」本身和「复用」的接缝。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  ENTRY_TEXT_MAX,
  SHARE_STALE_MS,
  TRIGGER_SHARE,
  describeWhen,
  isDue,
  makeShareEntry,
  makeShareRow,
  normShareRow,
  parseShareQueue,
  pickShareRows,
  renderDeliveryPrompt,
  renderDeliveryText,
  STATUS,
} from '../lib/reach.js'

const MINUTE = 60 * 1000
const DAY = 24 * MINUTE
const now = new Date(2026, 11, 18, 12, 0, 0, 0).getTime() // 2026-12-18 12:00

// ---------------------------------------------------------------- 队列行

test('makeShareRow：形状对（sh_ 前缀、at=now、text 去空格）', () => {
  const row = makeShareRow({ text: '  看到一个会跳舞的机器人  ', note: '想给她看', sessionId: 's1', cwd: 'C:\\x', now })
  assert.ok(row.id.startsWith('sh_'), 'id 前缀 sh_（与定时留话的 r_ 分家）')
  assert.equal(row.at, now)
  assert.equal(row.text, '看到一个会跳舞的机器人')
  assert.equal(row.note, '想给她看')
  assert.equal(row.sessionId, 's1')
})

test('makeShareRow：超长 text 按码点截断（与 makeEntry 同一上限）', () => {
  const long = '好'.repeat(ENTRY_TEXT_MAX + 50)
  const row = makeShareRow({ text: long, now })
  assert.equal(Array.from(row.text).length, ENTRY_TEXT_MAX)
})

test('normShareRow：缺 id / 空 text / 坏 at 的行不要（手写文件容错）', () => {
  assert.equal(normShareRow({ id: 'sh_1', at: now, text: '有货' }).text, '有货')
  assert.equal(normShareRow({ id: '', at: now, text: '有货' }), null, '没 id 收不进账')
  assert.equal(normShareRow({ id: 'sh_1', at: now, text: '   ' }), null, '空话不成行')
  assert.equal(normShareRow({ id: 'sh_1', at: '昨天', text: '有货' }), null, 'at 认不出不要')
  assert.equal(normShareRow('不是对象'), null)
  assert.equal(normShareRow(null), null)
})

test('parseShareQueue：坏行跳过，好行照收，空文件给空队', () => {
  const raw = ['', '不是 json', JSON.stringify({ id: 'sh_a', at: now - MINUTE, text: '第一句' }), '', JSON.stringify({ id: 'sh_b', at: now - 2 * MINUTE, text: '第二句' }), ''].join('\n')
  const rows = parseShareQueue(raw)
  assert.deepEqual(rows.map((r) => r.id), ['sh_a', 'sh_b'], '坏行静默跳过（宁可不提不编）')
  assert.equal(parseShareQueue('').length, 0)
  assert.equal(parseShareQueue(null).length, 0)
})

// ---------------------------------------------------------------- 收队

test('pickShareRows：只收没见过的；shareDone/在账的行不重收；过时（>7 天）的冲动让它过去', () => {
  const rows = [
    { id: 'sh_old', at: now - SHARE_STALE_MS - MINUTE, text: '一周前的好玩' },
    { id: 'sh_1', at: now - 5 * MINUTE, text: '刚想的' },
    { id: 'sh_sent', at: now - 30 * MINUTE, text: '已经说过的' },
    { id: 'sh_2', at: now - 2 * MINUTE, text: '又想的' },
  ]
  const known = new Set(['sh_sent'])
  const picked = pickShareRows(rows, known, now)
  assert.deepEqual(picked.map((r) => r.id), ['sh_1', 'sh_2'], '在账的不重收，过时的不收，新的按文件序收')
  assert.equal(pickShareRows([], known, now).length, 0)
})

test('makeShareEntry：mode idle + share 旗 + createdAt 取行上的冲动时刻', () => {
  const row = makeShareRow({ text: '想起一句', sessionId: 's1', cwd: 'C:\\x', now: now - 5 * MINUTE })
  const entry = makeShareEntry(row, now)
  assert.equal(entry.id, row.id)
  assert.equal(entry.mode, 'idle', '安静窗口语义——他安静下来才递')
  assert.equal(entry.share, true, 'share 旗在——递话正文与列表认得出这是「想说的」')
  assert.equal(entry.status, STATUS.pending)
  assert.equal(entry.createdAt, now - 5 * MINUTE, '时刻取冲动发生的时刻，不是收账时刻')
  assert.equal(entry.dueAt, null, 'idle 不定死时刻')
})

// ---------------------------------------------------------------- 管线复用接缝

test('isDue：share 条走 idle 判定——他安静够 idleMinutes 才到点（复用现有路）', () => {
  const row = makeShareRow({ text: '想起一句', sessionId: 's1', now: now - 40 * MINUTE })
  const entry = makeShareEntry(row, now)
  // 他 35 分钟前还在说话 → 才安静 35 分钟 ≥ 30 → 到点
  assert.equal(isDue(entry, now, { lastActivity: now - 35 * MINUTE, idleMinutes: 30 }), true)
  // 他 10 分钟前刚说过话 → 不到点
  assert.equal(isDue(entry, now, { lastActivity: now - 10 * MINUTE, idleMinutes: 30 }), false)
  // 没有活动记录 → 按冲动的 createdAt 起算（40 分钟 ≥ 30 → 到点）
  assert.equal(isDue(entry, now, { lastActivity: 0, idleMinutes: 30 }), true)
  // 已经送过的不重叫
  entry.status = STATUS.sent
  assert.equal(isDue(entry, now, { lastActivity: now - 60 * MINUTE, idleMinutes: 30 }), false)
})

test('describeWhen：share 条说人话（等他安静 N 分钟之后）', () => {
  const row = makeShareRow({ text: '想起一句', now })
  const entry = makeShareEntry(row, now)
  assert.equal(describeWhen(entry, now, { idleMinutes: 30 }), '等他安静 30 分钟之后')
})

test('renderDeliveryText：share 条是「想起他了」，不是「到点了」；普通条原样（回归面）', () => {
  const shareEntry = makeShareEntry(makeShareRow({ text: '看到一个会跳舞的机器人', note: '想给她看', now: now - 5 * MINUTE }), now)
  const shareText = renderDeliveryText(shareEntry)
  assert.ok(shareText.includes('【自己留给自己的话 · 想起他了】'), 'share 条的来历说清')
  assert.ok(shareText.includes('想跟他说的'), 'share 条的口径：想跟他说的')
  assert.ok(shareText.includes('看到一个会跳舞的机器人'), '原话在')
  assert.ok(shareText.includes('你当时写下的原因：想给她看'), 'note 在')
  // 普通条零变化（回归面：到点的话还是「到点了」）
  const plain = { id: 'r_x', text: '定时的话', note: '', createdAt: now - DAY, share: false }
  const plainText = renderDeliveryText(plain)
  assert.ok(plainText.includes('【自己留给自己的话 · 到点了】'), '普通条口径原样')
  assert.ok(!plainText.includes('想起他了'), '普通条不带 share 口径')
})

test('renderDeliveryPrompt：share 条正文带自标记 TRIGGER_SHARE 与原话（冷会话也认得出）', () => {
  const shareEntry = makeShareEntry(makeShareRow({ text: '好玩的想告诉她', now }), now)
  const prompt = renderDeliveryPrompt(shareEntry)
  assert.ok(prompt.startsWith(TRIGGER_SHARE), '正文第一行是触发标记')
  assert.ok(prompt.includes('【reach · 递话'), '自标记在（不是用户发的消息）')
  assert.ok(prompt.includes('好玩的想告诉她'), '原话在正文里（段落挂不上也有货）')
})
