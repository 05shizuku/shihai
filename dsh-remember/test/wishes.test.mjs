/**
 * test/wishes.test.mjs —— 五期 · 憧憬（wishes.jsonl 旁路存储）钉组。
 * 1. 解析/折叠：add 后 done 盖上、同 id 后写 add 顶前值、坏行跳过、坏 due 不带 due
 * 2. 写：appendWish 懒创建 / 坏文本拒 / 坏 due 拒；resolveWish 追加 done 不改旧行
 * 3. 排序：有 due 的按到期日近的在前，无 due 的按写下时间新的在前
 * 4. 渲染：空段 ''、到期文案（还有 N 天 / 就是今天 / 已过 N 天）、限条数
 * 5. 状态读侧：currentWishesSection 文件戳 bust
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createBook } from '../../core/protocol/book.js'
import { createStatusCommands } from '../commands/status.mjs'
import {
  WISHES_FILE,
  activeWishes,
  appendWish,
  dueWord,
  foldWishes,
  parseDueDay,
  parseWishes,
  readWishesFile,
  renderWishesSection,
  resolveWish,
} from '../lib/wishes.js'

const T0 = new Date(2026, 11, 25, 12, 0, 0).getTime()
const DAY = 24 * 60 * 60 * 1000
const dayOffset = (n) => {
  const d = new Date(T0 + n * DAY)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const STUB_CFG = (extra = {}) => () => ({ enabled: true, recallAudience: 'off', ...extra })

function statusFor(book, cfg = STUB_CFG()) {
  const noop = () => {}
  return createStatusCommands({
    book,
    log: noop,
    cfg,
    now: () => T0,
    pulls: {
      pullFast: noop,
      pullIntent: noop,
      pullEmotion: noop,
      fastAllEvents: () => [],
      intentAllEvents: () => [],
      fastSourcePath: () => '',
      intentSourcePaths: () => [],
      weighedEmotionIds: () => new Set(),
    },
    ledger: {
      activationScorer: () => () => 0,
      currentAudience: () => 'solo',
      echoStats: () => ({}),
      echoCounts: () => new Map(),
      intentEventAudience: () => 'solo',
    },
    emo: {
      emotionStateRaw: () => ({ lines: [], dominant: '', label: '', level: 0, levels: {}, coefficients: {}, lastAt: 0 }),
    },
    identity: { name: 'dsh-remember', version: '0.0.0', dataDir: book.dataDir },
    editable: {},
    env: { wakeSnapshot: () => ({}), listWorkspaces: () => [] },
  })
}

test('parseDueDay：只认 YYYY-MM-DD，越界不认', () => {
  assert.equal(parseDueDay('2027-01-01').day, '2027-01-01')
  assert.equal(parseDueDay('2026-13-40'), null)
  assert.equal(parseDueDay('明年'), null)
  assert.equal(parseDueDay(''), null)
})

test('解析/折叠：done 盖上、后写 add 顶前值、坏行跳过', () => {
  const text = [
    '不是 json',
    JSON.stringify({ id: 'w_1', at: T0 - 2 * DAY, action: 'add', text: '想去看海', due: dayOffset(5) }),
    JSON.stringify({ id: 'w_2', at: T0 - DAY, action: 'add', text: '想学做菜', due: '坏日期' }),
    JSON.stringify({ id: 'w_1', at: T0 - DAY, action: 'done' }),
    JSON.stringify({ id: 'w_3', at: T0 - 1000, action: 'add', text: '想读完那本书' }),
    JSON.stringify({ id: 'w_3', at: T0 - 500, action: 'add', text: '想读完那本书（上册）' }),
    JSON.stringify({ id: 'w_4', at: T0, action: 'add', text: '   ' }),
    '',
  ].join('\n')
  const folded = foldWishes(parseWishes(text))
  const byId = Object.fromEntries(folded.map((w) => [w.id, w]))
  assert.equal(folded.length, 3, 'w_4 空文本不要')
  assert.equal(byId.w_1.done, true)
  assert.equal(byId.w_2.due, undefined, '坏 due 不带 due，但这事还留着')
  assert.equal(byId.w_3.text, '想读完那本书（上册）', '后写 add 顶前值')
  const active = activeWishes(folded, T0, { limit: 10 }).map((w) => w.id).sort()
  assert.deepEqual(active, ['w_2', 'w_3'], 'done 的退出活跃表')
})

test('排序：有 due 按到期日近的在前；无 due 按写下时间新的在前；到期日优先于无 due', () => {
  const wishes = [
    { id: 'w_nodue_old', at: T0 - 9 * DAY, text: '旧愿望', done: false },
    { id: 'w_due_far', at: T0 - 3 * DAY, text: '远期', due: dayOffset(30), done: false },
    { id: 'w_due_near', at: T0 - 1 * DAY, text: '近期', due: dayOffset(2), done: false },
    { id: 'w_nodue_new', at: T0 - 1 * DAY, text: '新愿望', done: false },
  ]
  const order = activeWishes(wishes, T0, { limit: 10 }).map((w) => w.id)
  assert.deepEqual(order, ['w_due_near', 'w_due_far', 'w_nodue_new', 'w_nodue_old'])
})

test('写：appendWish 懒创建；坏文本/坏 due 拒；resolveWish 追加 done 不改旧行', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wishes-'))
  try {
    const dataDir = join(dir, 'book')
    const got = appendWish(dataDir, { text: '想学会做那道菜', due: dayOffset(3) }, T0)
    assert.equal(got.ok, true)
    const got2 = appendWish(dataDir, { text: '想把那本书读完' }, T0 + 1000)
    assert.equal(got2.ok, true)
    assert.equal(appendWish(dataDir, { text: '   ' }, T0).ok, false)
    assert.equal(appendWish(dataDir, { text: 'x', due: '明天' }, T0).ok, false)
    const file = join(dataDir, WISHES_FILE)
    const before = readFileSync(file, 'utf8')
    const closed = resolveWish(dataDir, got.row.id, T0 + 5000)
    assert.equal(closed.ok, true)
    const after = readFileSync(file, 'utf8')
    assert.ok(after.startsWith(before), '旧行一个字不改（只增不改）')
    assert.equal(resolveWish(dataDir, '', T0).ok, false)
    const active = readWishesFile(file)
    assert.equal(active.length, 2)
    assert.equal(active.find((w) => w.id === got.row.id).done, true)
    assert.equal(active.find((w) => w.id === got2.row.id).done, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('渲染：空段 ""；到期文案；无 due 的「惦记着」；限条数', () => {
  assert.equal(renderWishesSection([], { now: T0 }), '')
  assert.equal(renderWishesSection([{ id: 'w_1', at: T0, text: 'x', done: true }], { now: T0 }), '')
  assert.equal(dueWord(dayOffset(3), T0), `还有 3 天（${dayOffset(3).slice(5)}）`)
  assert.equal(dueWord(dayOffset(0), T0), `就是今天（${dayOffset(0).slice(5)}）`)
  assert.equal(dueWord(dayOffset(-2), T0), `原定 ${dayOffset(-2).slice(5)}（已过 2 天）`)
  const wishes = [
    { id: 'w_a', at: T0 - 1000, text: '想去看海', due: dayOffset(3), done: false },
    { id: 'w_b', at: T0 - 2000, text: '想学做菜', done: false },
    { id: 'w_c', at: T0 - 3000, text: '想读完书', done: false },
  ]
  const sec = renderWishesSection(wishes, { now: T0, limit: 2 })
  assert.ok(sec.includes('【憧憬】'))
  assert.ok(sec.includes('还有 3 天') && sec.includes('想去看海'))
  assert.ok(sec.includes('惦记着：想学做菜'))
  assert.ok(!sec.includes('想读完书'))
  assert.ok(sec.includes('还有 1 件惦记着'))
})

test('状态读侧：currentWishesSection 读文件；文件戳 bust；开关关掉为空', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wishes-status-'))
  try {
    const book = createBook({ dataDir: join(dir, 'book'), log: () => {}, dshHome: dir, bodyHome: '' })
    const status = statusFor(book)
    assert.equal(status.currentWishesSection(T0), '', '开始空段')
    const got = appendWish(book.dataDir, { text: '想去看海', due: dayOffset(2) }, T0)
    const sec = status.currentWishesSection(T0)
    assert.ok(sec.includes('【憧憬】') && sec.includes('想去看海'), '文件变了 → 缓存 bust')
    const off = statusFor(book, STUB_CFG({ wishesEnabled: false }))
    assert.equal(off.currentWishesSection(T0), '', '开关关掉 → 空段')
    const dis = statusFor(book, STUB_CFG({ enabled: false }))
    assert.equal(dis.currentWishesSection(T0), '', '总闸关掉 → 空段')
    assert.ok(got.ok)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
