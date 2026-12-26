/**
 * test/sleep-replay.test.mjs —— 六期 · 睡眠重放钉组。
 * 1. 候选：够老/够分量/活着/有想法；新的、轻的、private、unverified、sealed、无想法、自有段位的通道不走
 * 2. 窗口：默认本地 02:00–05:00；边界；跨午夜窗口；start==end 空窗口
 * 3. 抽签：按 weight 加权、不放回；5–8 条；池子不够有几条算几条；rng 可注入
 * 4. 调度：开关/窗口/同一夜只重放一次；force 手动绕过
 * 5. 落回声：走 noteEcho 同一扇门（source='sleep'）、不动节点正文/分量、日志/状态落盘
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createBook, loadEchoIndex, noteEcho } from '../../core/protocol/book.js'
import { applyConfigPatch } from '../lib/config.js'
import { localDayKey } from '../lib/anticipate.js'
import {
  SLEEP_REPLAY_LOG_FILE,
  SLEEP_REPLAY_QUERY,
  pickSleepReplay,
  runSleepReplay,
  sleepCandidates,
  sleepRecolorCandidates,
  sleepReplayDue,
  sleepWindowOf,
} from '../lib/sleep-replay.js'

const T0 = new Date(2026, 11, 25, 12, 0, 0).getTime()
const at = (h, m = 0, day = 25) => new Date(2026, 11, day, h, m, 0).getTime()
const DAY = 24 * 60 * 60 * 1000
const node = (id, extra = {}) => ({
  id,
  kind: 'fact',
  at: T0 - 30 * DAY,
  weight: 0.6,
  changes: '想过',
  text: `旧账 ${id}`,
  refs: [],
  ...extra,
})
const rngSeq = (arr) => {
  const q = [...arr]
  return () => (q.length ? q.shift() : 0)
}

test('候选：够老/够分量/活着/有想法；新的、轻的、private、unverified、sealed 不走', () => {
  const nodes = [
    node('a'),
    node('new', { at: T0 - 2 * DAY }),
    node('light', { weight: 0.1 }),
    node('prv', { private: true }),
    node('unv', { verificationStatus: 'unverified' }),
    node('sealed', { sealed: true }),
    node('nothought', { changes: '' }),
    node('self', { kind: 'self' }),
    node('habit', { kind: 'habit' }),
    node('cur', { kind: 'curiosity' }),
    node('know', { kind: 'knowledge' }),
  ]
  assert.deepEqual(sleepCandidates(nodes, T0).map((n) => n.id), ['a'])
  assert.deepEqual(
    sleepCandidates([node('a'), node('old', { at: T0 - 8 * DAY })], T0, { minAgeDays: 3 }).map((n) => n.id),
    ['a', 'old'],
    'minAgeDays 可配',
  )
})

test('窗口：默认本地 02:00–05:00；边界；跨午夜归前一夜；start==end 空窗口', () => {
  const cfg = {}
  assert.equal(sleepWindowOf(at(1, 59), cfg).inWindow, false, '01:59 还没到')
  assert.equal(sleepWindowOf(at(2, 0), cfg).inWindow, true, '02:00 到点')
  assert.equal(sleepWindowOf(at(4, 59), cfg).inWindow, true, '04:59 还在窗内')
  assert.equal(sleepWindowOf(at(5, 0), cfg).inWindow, false, '05:00 到点结束')
  assert.equal(sleepWindowOf(at(3), cfg).nightKey, localDayKey(at(3)), '同一夜的键是本地日')

  const wrap = { sleepReplayStartHour: 23, sleepReplayEndHour: 2 }
  assert.equal(sleepWindowOf(at(23, 30), wrap).inWindow, true, '跨午夜：23:30 在窗内')
  assert.equal(sleepWindowOf(at(1, 30), wrap).inWindow, true, '跨午夜：01:30 在窗内')
  assert.equal(sleepWindowOf(at(2, 0), wrap).inWindow, false, '跨午夜：02:00 结束')
  assert.equal(sleepWindowOf(at(1, 30), wrap).nightKey, localDayKey(at(1, 30) - DAY), '凌晨那段归前一夜')

  const closed = { sleepReplayStartHour: 3, sleepReplayEndHour: 3 }
  assert.equal(sleepWindowOf(at(3), closed).open, false, 'start==end 不当全天')
  assert.equal(sleepWindowOf(at(3), closed).inWindow, false)
})

test('抽签：按 weight 加权、不放回；5–8 条；池子不够有几条算几条', () => {
  const pool = Array.from({ length: 12 }, (_, i) => node(`r_${String(i).padStart(2, '0')}`, { weight: 0.3 + i * 0.05 }))

  const five = pickSleepReplay(pool, T0, { rng: () => 0 })
  assert.equal(five.length, 5, 'rng=0 → 抽最少 5 条')
  assert.equal(new Set(five.map((n) => n.id)).size, 5, '不放回')
  assert.deepEqual(five.map((n) => n.id), ['r_00', 'r_01', 'r_02', 'r_03', 'r_04'])

  const eight = pickSleepReplay(pool, T0, { rng: rngSeq([0.999, 0, 0, 0, 0, 0, 0, 0, 0]) })
  assert.equal(eight.length, 8, 'rng 高位 → 抽最多 8 条')
  assert.equal(new Set(eight.map((n) => n.id)).size, 8)

  const small = pickSleepReplay(pool.slice(0, 3), T0, { rng: () => 0 })
  assert.equal(small.length, 3, '池子只有 3 条就重读 3 条，不凭空凑数')

  const heavy = pickSleepReplay([node('light', { weight: 0.26 }), node('heavy', { weight: 0.95 })], T0, {
    rng: rngSeq([0, 0.99, 0]),
    minItems: 1,
    maxItems: 1,
  })
  assert.equal(heavy[0].id, 'heavy', '按 weight 加权（rng 靠后 → 抽重的）')
})

test('调度：开关/窗口/同一夜只重放一次', () => {
  const cfg = { sleepReplayEnabled: true, sleepReplayStartHour: 2, sleepReplayEndHour: 5 }
  assert.equal(sleepReplayDue({}, at(3), { ...cfg, sleepReplayEnabled: false }), false, '默认开关不打开')
  assert.equal(sleepReplayDue({}, at(1), cfg), false, '窗口外不跑')
  assert.equal(sleepReplayDue({}, at(3), cfg), true, '窗口内没跑过 → 到点')
  assert.equal(sleepReplayDue({ night: localDayKey(at(3)) }, at(4), cfg), false, '同一夜只重放一次')
  assert.equal(
    sleepReplayDue({ night: localDayKey(at(3)) }, at(3, 0, 26), cfg),
    true,
    '下一夜到点又能跑',
  )
})

test('runSleepReplay：关着不跑；到点走 noteEcho 记 source=sleep；不动节点；日志/状态落盘；一晚一次', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sleep-replay-'))
  try {
    const book = createBook({ dataDir: join(dir, 'book'), log: () => {}, dshHome: dir, bodyHome: '' })
    book.nodes = Array.from({ length: 10 }, (_, i) =>
      node(`r_${String(i).padStart(2, '0')}`, { weight: 0.4 + i * 0.05, text: `旧账 ${i}` }),
    )
    const cfg = {
      sleepReplayEnabled: true,
      sleepReplayStartHour: 2,
      sleepReplayEndHour: 5,
      sleepReplayMinAgeDays: 7,
      sleepReplayMinItems: 5,
      sleepReplayMaxItems: 8,
    }
    const echoFile = book.files.echo

    const off = runSleepReplay({ book, cfg: { ...cfg, sleepReplayEnabled: false }, now: at(3), state: {}, dataDir: dir })
    assert.equal(off.ok, false)
    assert.equal(off.why, 'off')
    assert.equal(existsSync(echoFile), false, '关着不写任何东西')

    const noon = runSleepReplay({ book, cfg, now: at(12), state: {}, dataDir: dir })
    assert.equal(noon.ok, false)
    assert.equal(noon.why, 'not-due', '白天窗口外不跑')
    assert.equal(existsSync(echoFile), false, '窗口外不写任何东西')

    // 第一拍 rng=0.3 → 抽 5 + floor(0.3*4)=6 条；之后都取最前 → r_00..r_05
    const got = runSleepReplay({
      book,
      cfg,
      now: at(3),
      state: {},
      rng: rngSeq([0.3, 0, 0, 0, 0, 0, 0]),
      dataDir: dir,
    })
    assert.equal(got.ok, true)
    assert.equal(got.why, 'echoed')
    assert.equal(got.picked.length, 6)
    assert.deepEqual(got.picked.map((n) => n.id), ['r_00', 'r_01', 'r_02', 'r_03', 'r_04', 'r_05'])
    assert.equal(got.rows, 2, '6 条分批走 noteEcho（5+1）→ 2 行回声')
    assert.equal(got.state.night, localDayKey(at(3)))

    const rows = readFileSync(echoFile, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
    assert.equal(rows.length, 2)
    assert.equal(rows[0].kind, 'echo')
    assert.equal(rows[0].source, 'sleep')
    assert.equal(rows[0].query, SLEEP_REPLAY_QUERY)
    assert.deepEqual(rows[0].refs, ['r_00', 'r_01', 'r_02', 'r_03', 'r_04'])
    assert.deepEqual(rows[1].refs, ['r_05'])
    assert.ok(book.echoAt.get('r_00')?.length === 1, '回声进内存索引')
    for (const n of book.nodes) {
      assert.equal(n.weight, 0.4 + Number(n.id.slice(2)) * 0.05, '节点分量不动')
      assert.equal(n.text, `旧账 ${Number(n.id.slice(2))}`, '节点正文不动')
    }

    const logFile = join(dir, SLEEP_REPLAY_LOG_FILE)
    assert.equal(existsSync(logFile), true, '轻量日志落盘')
    const logRows = readFileSync(logFile, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
    assert.equal(logRows.length, 1)
    assert.equal(logRows[0].night, localDayKey(at(3)))
    assert.equal(logRows[0].count, 6)
    assert.deepEqual(logRows[0].ids, ['r_00', 'r_01', 'r_02', 'r_03', 'r_04', 'r_05'])
    assert.equal(logRows[0].echoRows, 2)

    const again = runSleepReplay({ book, cfg, now: at(4), state: got.state, dataDir: dir, rng: () => 0 })
    assert.equal(again.ok, false)
    assert.equal(again.why, 'not-due', '同一夜不重复重放')

    const forced = runSleepReplay({ book, cfg, now: at(12), state: got.state, dataDir: dir, rng: () => 0, force: true })
    assert.equal(forced.ok, true, '手动 force 不受窗口/一夜限制')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('配置：六期 6 键进白名单与区间；越界拒', () => {
  const ok = applyConfigPatch({
    overrides: {},
    effective: {},
    patch: {
      sleepReplayEnabled: true,
      sleepReplayStartHour: 2,
      sleepReplayEndHour: 5,
      sleepReplayMinAgeDays: 7,
      sleepReplayMinItems: 5,
      sleepReplayMaxItems: 8,
      sleepReplayRecolorEnabled: true,
      sleepReplayRecolorMinWeight: 0.5,
      sleepReplayRecolorMax: 2,
    },
  })
  assert.equal(ok.ok, true)
  assert.equal(ok.overrides.sleepReplayEnabled, true)
  assert.equal(ok.overrides.sleepReplayMaxItems, 8)
  assert.equal(ok.overrides.sleepReplayRecolorEnabled, true)
  assert.equal(ok.overrides.sleepReplayRecolorMinWeight, 0.5)
  assert.equal(ok.overrides.sleepReplayRecolorMax, 2)
  const bad = applyConfigPatch({
    overrides: {},
    effective: {},
    patch: {
      sleepReplayStartHour: 24,
      sleepReplayEndHour: 25,
      sleepReplayMinItems: 0,
      sleepReplayMaxItems: 21,
      sleepReplayRecolorMinWeight: 0.1,
      sleepReplayRecolorMax: 9,
    },
  })
  assert.equal(bad.accepted.length, 0)
  assert.equal(bad.rejected.length, 6)
})

test('九期·重染色候选：心境门槛、分量门槛、夜上限、7 天冷却与「明显变了才染」', () => {
  const picked = [
    node('a', { weight: 0.4 }),
    node('b', { weight: 0.55 }),
    node('c', { weight: 0.7 }),
    node('d', { weight: 0.9 }),
  ]
  const warm = { dominant: 'warm', level: 0.5 }
  assert.deepEqual(sleepRecolorCandidates(picked, { state: null, now: T0 }), [], '没心境不染')
  assert.deepEqual(sleepRecolorCandidates(picked, { state: { dominant: 'calm' }, now: T0 }), [], '平静不染')
  assert.deepEqual(sleepRecolorCandidates(picked, { state: { dominant: 'warm', level: 0.1 }, now: T0 }), [], '太淡不染')
  const got = sleepRecolorCandidates(picked, { state: warm, now: T0, minWeight: 0.5, max: 2 })
  assert.deepEqual(got.map((n) => n.id), ['d', 'c'], '分量门槛 0.5 + 按 weight 从高到低取前 2')
  assert.deepEqual(
    sleepRecolorCandidates(picked, { state: warm, now: T0, minWeight: 0.5, max: 8 }).map((n) => n.id),
    ['d', 'c', 'b'],
    'b 0.55 过门槛，a 0.4 不过',
  )
  const cooling = new Map([['d', { at: T0 - 2 * DAY, dominant: 'pleased', level: 0.9 }]])
  assert.deepEqual(
    sleepRecolorCandidates(picked, { state: warm, now: T0, minWeight: 0.5, max: 8, recolorAt: cooling }).map((n) => n.id),
    ['c', 'b'],
    '7 天内染过的不再染',
  )
  const same = new Map([['d', { at: T0 - 8 * DAY, dominant: 'warm', level: 0.5 }]])
  assert.deepEqual(
    sleepRecolorCandidates(picked, { state: warm, now: T0, minWeight: 0.5, max: 8, recolorAt: same }).map((n) => n.id),
    ['c', 'b'],
    '隔了一周但情绪没明显变（同主导、同强度）也不染',
  )
  const changed = sleepRecolorCandidates(picked, {
    state: { dominant: 'warm', level: 0.9 },
    now: T0,
    minWeight: 0.5,
    max: 8,
    recolorAt: same,
  })
  assert.ok(changed.some((n) => n.id === 'd'), '隔了一周且强度差 ≥0.3 才再染')
})

test('九期·runSleepReplay 重染色：只染今晚抽中的重条、写 recolor 行（source=sleep）、原始账不动、日志带重染色与跨夜统计', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sleep-recolor-'))
  try {
    const book = createBook({ dataDir: join(dir, 'book'), log: () => {}, dshHome: dir, bodyHome: '' })
    book.nodes = Array.from({ length: 10 }, (_, i) =>
      node(`r_${String(i).padStart(2, '0')}`, { weight: 0.4 + i * 0.05, text: `旧账 ${i}` }),
    )
    const cfg = {
      sleepReplayEnabled: true,
      sleepReplayStartHour: 2,
      sleepReplayEndHour: 5,
      sleepReplayMinAgeDays: 7,
      sleepReplayMinItems: 5,
      sleepReplayMaxItems: 8,
      sleepReplayRecolorEnabled: true,
      sleepReplayRecolorMinWeight: 0.5,
      sleepReplayRecolorMax: 2,
    }
    const warm = { dominant: 'warm', level: 0.5 }
    const mood = { dopamine: 60, energy: 70 }
    const got = runSleepReplay({
      book,
      cfg,
      now: at(3),
      state: {},
      rng: rngSeq([0.3, 0, 0, 0, 0, 0, 0]),
      dataDir: dir,
      emotionState: warm,
      mood,
    })
    assert.equal(got.ok, true)
    assert.equal(got.rows, 2, '6 条分批走 noteEcho（5+1）→ 2 行回声')
    assert.equal(got.recolorRows.length, 2, '一晚最多染 2 条')
    assert.deepEqual(got.recolorRows.map((r) => r.ref), ['r_05', 'r_04'], '只染抽中里头最重的两条')

    const rows = readFileSync(book.files.echo, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
    assert.equal(rows.filter((r) => r.kind === 'echo').length, 2, '回声照旧')
    const recolors = rows.filter((r) => r.kind === 'recolor')
    assert.equal(recolors.length, 2, 'recolor 行落 echo.jsonl')
    for (const r of recolors) {
      assert.equal(r.source, 'sleep', '读侧分得清是夜里重读染的')
      assert.equal(r.dominant, 'warm')
      assert.equal(r.level, 0.5)
      assert.ok(r.id.startsWith('rc_'))
      assert.equal(typeof r.note, 'string')
      assert.ok(r.note.length > 0, 'note 是此刻感觉的人话')
    }
    assert.deepEqual(recolors.map((r) => r.ref), ['r_05', 'r_04'])
    assert.ok(book.recolorAt.has('r_05') && book.recolorAt.has('r_04'), '限流索引更新')
    for (const n of book.nodes) {
      const i = Number(n.id.slice(2))
      assert.equal(n.weight, 0.4 + i * 0.05, '节点分量不动')
      assert.equal(n.text, `旧账 ${i}`, '节点正文不动')
      assert.equal(n.at, T0 - 30 * DAY, '节点时间不动')
    }

    const logRow = JSON.parse(readFileSync(join(dir, SLEEP_REPLAY_LOG_FILE), 'utf8').trim())
    assert.equal(logRow.recolored, 2)
    assert.equal(logRow.recolors.length, 2)
    assert.deepEqual(logRow.recolors.map((r) => r.ref), ['r_05', 'r_04'])
    assert.equal(logRow.nights, 1, '第一夜')
    assert.equal(logRow.counts.r_00, 1, '今晚重读到的每条 count=1')
    assert.equal(logRow.counts.r_05, 1)
    assert.equal(logRow.totalReread, 6)
    assert.equal(logRow.totalRecolors, 2)
    assert.deepEqual(logRow.mood, mood, '7 通道心境快照记进日志')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('九期·重染色默认关/心境平静/读不到心境：都不写 recolor 行，回声照旧', () => {
  const runOnce = (recolorCfg, emotionState) => {
    const dir = mkdtempSync(join(tmpdir(), 'sleep-recolor-gate-'))
    try {
      const book = createBook({ dataDir: join(dir, 'book'), log: () => {}, dshHome: dir, bodyHome: '' })
      book.nodes = Array.from({ length: 10 }, (_, i) =>
        node(`r_${String(i).padStart(2, '0')}`, { weight: 0.4 + i * 0.05 }),
      )
      const cfg = {
        sleepReplayEnabled: true,
        sleepReplayStartHour: 2,
        sleepReplayEndHour: 5,
        sleepReplayMinAgeDays: 7,
        sleepReplayMinItems: 5,
        sleepReplayMaxItems: 8,
        ...recolorCfg,
      }
      const got = runSleepReplay({
        book,
        cfg,
        now: at(3),
        state: {},
        rng: rngSeq([0.3, 0, 0, 0, 0, 0, 0]),
        dataDir: dir,
        emotionState,
      })
      const rows = existsSync(book.files.echo) ? readFileSync(book.files.echo, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []
      return { got, recolors: rows.filter((r) => r.kind === 'recolor').length, echoes: rows.filter((r) => r.kind === 'echo').length }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  const on = { sleepReplayRecolorEnabled: true }
  const warm = { dominant: 'warm', level: 0.5 }
  const a = runOnce({}, warm)
  assert.equal(a.got.ok, true)
  assert.equal(a.recolors, 0, '开关默认关 → 不染')
  assert.equal(a.echoes, 2, '回声照旧')
  const b = runOnce(on, { dominant: 'calm', level: 0 })
  assert.equal(b.got.ok, true)
  assert.equal(b.recolors, 0, '平静不染')
  const c = runOnce(on, null)
  assert.equal(c.got.ok, true)
  assert.equal(c.recolors, 0, '读不到心境不染，也不炸')
  const d = runOnce(on, { dominant: 'warm', level: 0.1 })
  assert.equal(d.got.ok, true)
  assert.equal(d.recolors, 0, '情绪太淡不染')
})

test('九期·跨夜统计：nights/counts/total 累加；同一心境 + 7 天冷却内不重复染；recolor 行重启可读回限流索引', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sleep-recolor-night-'))
  try {
    const book = createBook({ dataDir: join(dir, 'book'), log: () => {}, dshHome: dir, bodyHome: '' })
    book.nodes = Array.from({ length: 10 }, (_, i) =>
      node(`r_${String(i).padStart(2, '0')}`, { weight: 0.4 + i * 0.05 }),
    )
    const cfg = {
      sleepReplayEnabled: true,
      sleepReplayStartHour: 2,
      sleepReplayEndHour: 5,
      sleepReplayMinAgeDays: 7,
      sleepReplayMinItems: 5,
      sleepReplayMaxItems: 8,
      sleepReplayRecolorEnabled: true,
      sleepReplayRecolorMinWeight: 0.5,
      sleepReplayRecolorMax: 2,
    }
    const warm = { dominant: 'warm', level: 0.5 }
    const n1 = runSleepReplay({
      book,
      cfg,
      now: at(3),
      state: {},
      rng: rngSeq([0.3, 0, 0, 0, 0, 0, 0]),
      dataDir: dir,
      emotionState: warm,
    })
    assert.equal(n1.recolorRows.length, 2)
    const n2 = runSleepReplay({
      book,
      cfg,
      now: at(3, 0, 26),
      state: n1.state,
      rng: rngSeq([0.3, 0, 0, 0, 0, 0, 0]),
      dataDir: dir,
      emotionState: warm,
    })
    assert.equal(n2.ok, true)
    assert.deepEqual(
      n2.recolorRows.map((r) => r.ref),
      ['r_03', 'r_02'],
      '7 天冷却内的 r_05/r_04 不重复染，改染次重的两条',
    )

    const logRows = readFileSync(join(dir, SLEEP_REPLAY_LOG_FILE), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
    assert.equal(logRows.length, 2)
    assert.equal(logRows[0].nights, 1)
    assert.equal(logRows[1].nights, 2, '含今晚共重放了两夜')
    assert.equal(logRows[1].counts.r_05, 2, '同一条跨夜被重读 2 次')
    assert.equal(logRows[1].totalReread, 12, '累计重读条次')
    assert.equal(logRows[1].totalRecolors, 4, '第二夜染的是另两条，累计染色条次 4')

    const reopened = createBook({ dataDir: join(dir, 'book'), log: () => {}, dshHome: dir, bodyHome: '' })
    loadEchoIndex(reopened, at(3, 0, 26))
    assert.equal(reopened.recolorAt.get('r_05')?.dominant, 'warm', 'recolor 行重启后读回限流索引')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('noteEcho 默认源仍是 recall（旧行为零变化）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sleep-src-'))
  try {
    const book = createBook({ dataDir: join(dir, 'book'), log: () => {}, dshHome: dir, bodyHome: '' })
    book.nodes = [node('r_z')]
    const got = noteEcho(book, [book.nodes[0]], '普通翻账', T0, null, false)
    assert.equal(got, true)
    const row = JSON.parse(readFileSync(book.files.echo, 'utf8').trim().split('\n')[0])
    assert.equal(row.source, 'recall')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
