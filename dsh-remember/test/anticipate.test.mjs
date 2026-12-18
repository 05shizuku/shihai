/**
 * test/anticipate.test.mjs —— 预告的关心（像真人陪伴改造之四，G1）钉组。
 *
 * 七族钉：
 *   1. at 解析：日期型 / 时刻型 / ISO / 认不出 → null（不编）
 *   2. 窗口：远期不提、24h 内提、当天整天算数（夜里也提「今天」）、过了不提、
 *      remindBeforeHours 覆盖提前量
 *   3. 文案：规格例逐字「预告：明天她有考试——可以提前说句加油」；hint 覆盖；时刻型带钟点
 *   4. 行数帽：一次最多 ANTICIPATE_MAX_LINES 行，按事件时刻正序
 *   5. 懒创建：appendHerEvent 目录文件不存在就建；坏 at 写侧就拒
 *   6. 命令层快捷参数：remember({eventDate,eventLabel}) 只记日子不落账本节点；
 *      缺 eventDate 拒；坏 eventDate 拒（回执说清楚）
 *   7. 段渲染：无文件/无命中 → ''（空段不占位）；命中 → 预告行 + 出口包裹；
 *      anticipateEnabled=false → ''；文件戳 bust——当天新记的日子立刻看得见
 *
 * 隐私：合成口径——「考试/复诊」占位，零真名零号。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createBook, loadEmotionIndex, loadFeelTracker } from '../../core/protocol/book.js'
import {
  ANTICIPATE_DEFAULT_HOURS,
  ANTICIPATE_MAX_LINES,
  HER_EVENTS_FILE,
  appendHerEvent,
  localDayKey,
  normHerEvent,
  parseEventAt,
  parseHerEvents,
  renderAnticipateText,
  upcomingHerEvents,
} from '../lib/anticipate.js'
import { createEmotionCommands } from '../commands/emotion.mjs'
import { createLedgerCommands } from '../commands/ledger.mjs'
import { createRememberCommands } from '../commands/remember.mjs'
import { createStatusCommands } from '../commands/status.mjs'
import { MEMORY_NOTE } from '../../core/protocol/trust.js'

const HERE = dirname(fileURLToPath(import.meta.url))
// 本地时区的固定锚（本地 10:00——整天型窗口的边界算起来不骑线）
const T0 = new Date(2026, 11, 18, 10, 0, 0).getTime()
const HOUR = 3_600_000
const DAY = 24 * HOUR

/** T0 起第 n 天的本地 YYYY-MM-DD */
const dayOffset = (n) => localDayKey(T0 + n * DAY)

// ------------------------------------------------- rig（trust.test.mjs 同款形状）

const CFG = (extra = {}) => {
  const base = {
    enabled: true,
    recallAudience: 'off',
    maxTextLength: 1200,
    injectLimit: 3,
    openLimit: 3,
    maxChars: 1200,
    selfEnabled: true,
    unsettledEnabled: true,
    habitEnabled: true,
    curiosityEnabled: true,
    emotionEnabled: true,
    emotionSectionEnabled: true,
    narrationEnabled: true,
    streamEnabled: true,
    anticipateEnabled: true,
    ...extra,
  }
  return () => base
}

function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'anticipate-'))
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
  const emo = createEmotionCommands({ book, log: () => {}, cfg: CFG(), now: () => T0, resolveDshHome: () => dir })
  const ledger = createLedgerCommands({ book, log: () => {}, cfg: CFG(), now: () => T0, pulls: emo })
  const rememberCmds = createRememberCommands({ book, log: () => {}, cfg: CFG(), now: () => T0, ledger, emo })
  const status = createStatusCommands({
    book, log: () => {}, cfg: CFG(), now: () => T0, pulls: emo, ledger, emo,
    identity: { name: 'dsh-remember', version: '0.0.0', dataDir: dir },
    editable: {},
    env: { wakeSnapshot: () => ({}), listWorkspaces: () => [] },
  })
  return { dir, book, remember: rememberCmds.remember, status }
}

// ------------------------------------------------- 1. at 解析

test('at 解析：日期型/时刻型/ISO 收，认不出 → null（不编）', () => {
  const d = parseEventAt('2026-12-20')
  assert.ok(d && d.dateOnly === true, '日期型整天算数')
  assert.equal(localDayKey(d.moment), '2026-12-20')
  const tm = parseEventAt('2026-12-20 14:30')
  assert.ok(tm && tm.dateOnly === false, '时刻型按时刻算')
  assert.equal(new Date(tm.moment).getHours(), 14)
  assert.equal(new Date(tm.moment).getMinutes(), 30)
  const iso = parseEventAt('2026-12-20T14:30:00+08:00')
  assert.ok(iso && iso.dateOnly === false, 'ISO 也认')
  assert.equal(parseEventAt('明天'), null, '自然语言不认——宁可不提不编')
  assert.equal(parseEventAt(''), null)
  assert.equal(parseEventAt(null), null)
  assert.equal(parseEventAt('2026-13-40'), null, '非法日期不认')
})

test('normHerEvent：缺 label / 坏 at 的行不要；remindBeforeHours 非法回落 24', () => {
  assert.equal(normHerEvent({ at: '2026-12-20', label: '考试' }).remindBeforeHours, 24, '缺省 24')
  assert.equal(normHerEvent({ at: '2026-12-20', label: '考试', remindBeforeHours: 72 }).remindBeforeHours, 72)
  assert.equal(normHerEvent({ at: '2026-12-20', label: '考试', remindBeforeHours: -1 }).remindBeforeHours, 24, '非法回落')
  assert.equal(normHerEvent({ at: '2026-12-20', label: '  ' }), null, '没 label 的预告没有意义')
  assert.equal(normHerEvent({ at: '坏', label: '考试' }), null)
  assert.equal(normHerEvent('不是对象'), null)
})

// ------------------------------------------------- 2. 窗口

test('窗口：远期不提；24h 内提（明天）；当天整天算数（今天）；过了不提', () => {
  const evs = (arr) => parseHerEvents(arr.map((j) => JSON.stringify(j)).join('\n'))
  // 日期型
  const dayEvents = evs([
    { at: dayOffset(0), label: '今天的事' },
    { at: dayOffset(1), label: '明天的事' },
    { at: dayOffset(2), label: '后天的事' },
    { at: dayOffset(-1), label: '昨天的事' },
  ])
  const hits = upcomingHerEvents(dayEvents, T0)
  assert.deepEqual(hits.map((h) => h.label), ['今天的事', '明天的事'], '今天 + 明天命中，后天超 24h 不提，昨天不提')
  // 时刻型
  const timed = evs([
    { at: `${dayOffset(0)} 09:00`, label: '上午已过' },
    { at: `${dayOffset(0)} 20:00`, label: '今晚' },
    { at: `${dayOffset(1)} 09:00`, label: '明早' },
    { at: `${dayOffset(1)} 23:00`, label: '明晚超窗' },
  ])
  const tHits = upcomingHerEvents(timed, T0)
  assert.deepEqual(tHits.map((h) => h.label), ['今晚', '明早'], '时刻型按时刻算窗口，过点与超窗都不提')
})

test('窗口：remindBeforeHours 覆盖提前量（72h → 后天也提）', () => {
  const evs = parseHerEvents(JSON.stringify({ at: dayOffset(2), label: '出行', remindBeforeHours: 72 }))
  const hits = upcomingHerEvents(evs, T0)
  assert.equal(hits.length, 1, '提前 72h → 后天就提')
  assert.equal(upcomingHerEvents(parseHerEvents(JSON.stringify({ at: dayOffset(4), label: '远期', remindBeforeHours: 72 })), T0).length, 0, '仍在窗外不提')
})

// ------------------------------------------------- 3. 文案

test('文案：规格例逐字「预告：明天她有考试——可以提前说句加油」；hint 覆盖；时刻型带钟点', () => {
  const tomorrow = parseHerEvents(JSON.stringify({ at: dayOffset(1), label: '考试' }))
  const text = renderAnticipateText(upcomingHerEvents(tomorrow, T0), T0)
  assert.equal(text, '预告：明天她有考试——可以提前说句加油', '规格例逐字')
  const withHint = parseHerEvents(JSON.stringify({ at: dayOffset(1), label: '复诊', hint: '陪她去' }))
  assert.equal(
    renderAnticipateText(upcomingHerEvents(withHint, T0), T0),
    '预告：明天她有复诊——可以提前说句陪她去',
    'hint 覆盖默认的加油',
  )
  const timed = parseHerEvents(JSON.stringify({ at: `${dayOffset(0)} 20:00`, label: '晚上有约' }))
  assert.equal(
    renderAnticipateText(upcomingHerEvents(timed, T0), T0),
    `预告：今天 20:00 她有晚上有约——可以提前说句加油`,
    '时刻型带钟点（当天的）',
  )
  const today = parseHerEvents(JSON.stringify({ at: dayOffset(0), label: '答辩' }))
  assert.equal(renderAnticipateText(upcomingHerEvents(today, T0), T0), '预告：今天她有答辩——可以提前说句加油', '日期型当天的 → 今天')
})

// ------------------------------------------------- 4. 行数帽与排序

test('行数帽：一次最多 ANTICIPATE_MAX_LINES 行，按事件时刻正序', () => {
  // 四件在窗内（今天 12:00/13:00/15:00、明天 09:00 = 23h 后），乱序写——正序取前三
  const evs = parseHerEvents(
    [
      { at: `${dayOffset(0)} 15:00`, label: '丙' },
      { at: `${dayOffset(0)} 13:00`, label: '乙' },
      { at: `${dayOffset(1)} 09:00`, label: '丁' },
      { at: `${dayOffset(0)} 12:00`, label: '甲' },
      { at: `${dayOffset(1)} 20:00`, label: '明晚超窗' },
      { at: dayOffset(3), label: '远期的' },
    ]
      .map((j) => JSON.stringify(j))
      .join('\n'),
  )
  const hits = upcomingHerEvents(evs, T0)
  assert.ok(hits.length <= ANTICIPATE_MAX_LINES, `帽 ${ANTICIPATE_MAX_LINES} 生效`)
  assert.deepEqual(hits.map((h) => h.label), ['甲', '乙', '丙'], '按事件时刻正序取前三，超窗/远期出局')
})

// ------------------------------------------------- 5. 懒创建

test('appendHerEvent：目录文件不存在就建（懒创建）；连记两行；坏 at 写侧拒', () => {
  const dir = mkdtempSync(join(tmpdir(), 'anticipate-append-'))
  try {
    const dataDir = join(dir, 'nested', 'book') // 目录本身也不存在
    const r1 = appendHerEvent(dataDir, { at: '2026-12-20', label: '考试', remindBeforeHours: 24 }, T0)
    assert.equal(r1.ok, true, '懒创建成功')
    assert.equal(existsSync(join(dataDir, HER_EVENTS_FILE)), true, '文件在')
    const rows1 = readFileSync(join(dataDir, HER_EVENTS_FILE), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.deepEqual(
      { at: rows1[0].at, label: rows1[0].label, remindBeforeHours: rows1[0].remindBeforeHours },
      { at: '2026-12-20', label: '考试', remindBeforeHours: 24 },
      '行形状 = G1 规格 + recordedAt 附加',
    )
    assert.ok(Number.isFinite(rows1[0].recordedAt), 'recordedAt 在')
    const r2 = appendHerEvent(dataDir, { at: '2026-12-24 09:00', label: '复诊' }, T0 + 1)
    assert.equal(r2.ok, true)
    const rows2 = readFileSync(join(dataDir, HER_EVENTS_FILE), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(rows2.length, 2, '追加不覆盖')
    assert.equal(rows2[1].remindBeforeHours, 24, '缺省 24 落盘')
    const bad = appendHerEvent(dataDir, { at: '下周三', label: '说不出日子' }, T0)
    assert.equal(bad.ok, false, '坏 at 写侧就拒——坏行不进文件')
    assert.equal(readFileSync(join(dataDir, HER_EVENTS_FILE), 'utf8').trim().split('\n').length, 2, '文件没被污染')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ------------------------------------------------- 6. 命令层快捷参数

test('命令层快捷参数：remember({eventDate,eventLabel}) 只记日子不落账本节点', () => {
  const { book, remember } = rig()
  const out = remember({ eventDate: '2026-12-20', eventLabel: '考试' }, {})
  assert.equal(out.ok, true, '回执 ok')
  assert.match(out.note, /2026-12-20/, '回执带日子')
  assert.match(out.note, /考试/, '回执带事由')
  const rows = readFileSync(join(book.dataDir, HER_EVENTS_FILE), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(rows.length, 1)
  assert.deepEqual({ at: rows[0].at, label: rows[0].label }, { at: '2026-12-20', label: '考试' })
  assert.equal(book.nodes.length, 0, '不落账本节点（日子表是独立通路）')
  assert.equal(existsSync(join(book.dataDir, 'lines.jsonl')), false, '原话层零触碰')
})

test('命令层快捷参数：缺 eventDate 拒；坏 eventDate 拒（回执说清楚，零落盘）', () => {
  const { book, remember } = rig()
  const noDate = remember({ eventLabel: '考试' }, {})
  assert.equal(noDate.ok, false, '只给 label 不给日期 → 拒')
  assert.match(noDate.note, /eventDate/, '回执说清楚缺什么')
  const badDate = remember({ eventDate: '下周三', eventLabel: '考试' }, {})
  assert.equal(badDate.ok, false, '自然语言日期 → 拒（不编）')
  assert.match(badDate.note, /认得/, '回执说清格式')
  assert.equal(existsSync(join(book.dataDir, HER_EVENTS_FILE)), false, '两次都零落盘')
})

test('命令层快捷参数：text 与 eventDate 同给——只走日子通路；空 label 回落「有事」', () => {
  const { book, remember } = rig()
  const out = remember({ eventDate: '2026-12-20 09:00', eventLabel: '面试', text: '她想提前准备' }, {})
  assert.equal(out.ok, true)
  assert.equal(book.nodes.length, 0, '带了 eventDate 本回执只记日子')
  const rows = readFileSync(join(book.dataDir, HER_EVENTS_FILE), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(rows[0].label, '面试')
  const noLabel = remember({ eventDate: '2026-12-22' }, {})
  assert.equal(noLabel.ok, true)
  const rows2 = readFileSync(join(book.dataDir, HER_EVENTS_FILE), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(rows2[1].label, '有事', '空 label 回落——预告总得说点什么')
})

// ------------------------------------------------- 7. 段渲染

test('段渲染：无文件/无命中 → 空段不占位；命中 → 预告行 + 出口包裹', () => {
  const { book, status } = rig()
  assert.equal(status.currentAnticipateSection(T0), '', '没文件 → 空段（懒创建前的常态）')
  appendHerEvent(book.dataDir, { at: dayOffset(1), label: '考试' }, T0)
  const sec = status.currentAnticipateSection(T0)
  assert.ok(sec.includes('预告：明天她有考试——可以提前说句加油'), '命中注入规格例')
  assert.ok(sec.includes(MEMORY_NOTE), '出口 wrapUntrusted（label 是数据文件里的外部字）')
  // 只剩过去的事 → 空段
  const dir2 = mkdtempSync(join(tmpdir(), 'anticipate-past-'))
  try {
    mkdirSync(join(dir2, 'book'), { recursive: true })
    const b2 = createBook({ dataDir: join(dir2, 'book'), log: () => {}, dshHome: dir2, bodyHome: join(dir2, '.dsh-body'), rememberTag: 'dsh-remember', bodySourceTag: 'dsh-body' })
    loadFeelTracker(b2)
    loadEmotionIndex(b2)
    const emo2 = createEmotionCommands({ book: b2, log: () => {}, cfg: CFG(), now: () => T0, resolveDshHome: () => dir2 })
    const ledger2 = createLedgerCommands({ book: b2, log: () => {}, cfg: CFG(), now: () => T0, pulls: emo2 })
    const s2 = createStatusCommands({
      book: b2, log: () => {}, cfg: CFG(), now: () => T0, pulls: emo2, ledger: ledger2, emo: emo2,
      identity: { name: 'dsh-remember', version: '0.0.0', dataDir: dir2 },
      editable: {},
      env: { wakeSnapshot: () => ({}), listWorkspaces: () => [] },
    })
    appendFileSync(join(b2.dataDir, HER_EVENTS_FILE), JSON.stringify({ at: dayOffset(-2), label: '早过了的事' }) + '\n', 'utf8')
    assert.equal(s2.currentAnticipateSection(T0), '', '只剩过去的事 → 空段（不提旧账）')
  } finally {
    rmSync(dir2, { recursive: true, force: true })
  }
})

test('段渲染：anticipateEnabled=false → 空段（关档）；enabled=false 同样空', () => {
  const { book, status } = rig()
  appendHerEvent(book.dataDir, { at: dayOffset(1), label: '考试' }, T0)
  assert.ok(status.currentAnticipateSection(T0).includes('预告'), '开档命中（对照面）')
  const offCfg = () => ({ ...CFG()(), anticipateEnabled: false })
  const emo = createEmotionCommands({ book, log: () => {}, cfg: offCfg, now: () => T0, resolveDshHome: () => book.dataDir })
  const ledger = createLedgerCommands({ book, log: () => {}, cfg: offCfg, now: () => T0, pulls: emo })
  const offStatus = createStatusCommands({
    book, log: () => {}, cfg: offCfg, now: () => T0, pulls: emo, ledger, emo,
    identity: { name: 'dsh-remember', version: '0.0.0', dataDir: book.dataDir },
    editable: {},
    env: { wakeSnapshot: () => ({}), listWorkspaces: () => [] },
  })
  assert.equal(offStatus.currentAnticipateSection(T0), '', 'anticipateEnabled=false → 空段（关档）')
  const disCfg = () => ({ ...CFG()(), enabled: false })
  const emo3 = createEmotionCommands({ book, log: () => {}, cfg: disCfg, now: () => T0, resolveDshHome: () => book.dataDir })
  const ledger3 = createLedgerCommands({ book, log: () => {}, cfg: disCfg, now: () => T0, pulls: emo3 })
  const disStatus = createStatusCommands({
    book, log: () => {}, cfg: disCfg, now: () => T0, pulls: emo3, ledger: ledger3, emo: emo3,
    identity: { name: 'dsh-remember', version: '0.0.0', dataDir: book.dataDir },
    editable: {},
    env: { wakeSnapshot: () => ({}), listWorkspaces: () => [] },
  })
  assert.equal(disStatus.currentAnticipateSection(T0), '', 'enabled=false → 空段（总闸）')
})

test('段渲染：文件戳 bust——当天新记的日子立刻看得见（不必等明天）', () => {
  const { book, status } = rig()
  assert.equal(status.currentAnticipateSection(T0), '', '起手空段')
  appendHerEvent(book.dataDir, { at: dayOffset(1), label: '考试' }, T0)
  assert.ok(status.currentAnticipateSection(T0).includes('考试'), '文件变了 → 缓存 bust → 立刻看见（当日记，当天就能预告）')
  appendHerEvent(book.dataDir, { at: dayOffset(0), label: '晚上有约' }, T0)
  const sec = status.currentAnticipateSection(T0)
  assert.ok(sec.includes('考试'), '旧命中还在')
  assert.ok(sec.includes('晚上有约'), '新行也在（同日第二记也看得见）')
})

test('段渲染：坏行跳过不炸——好行照提（宁可不提不编）', () => {
  const { book, status } = rig()
  writeFileSync(
    join(book.dataDir, HER_EVENTS_FILE),
    ['不是 json', JSON.stringify({ at: '坏日期', label: '说不出的' }), JSON.stringify({ at: dayOffset(1), label: '考试' }), ''].join('\n'),
    'utf8',
  )
  const sec = status.currentAnticipateSection(T0)
  assert.ok(sec.includes('考试'), '好行照提')
  assert.ok(!sec.includes('说不出的'), '坏行不提')
})
