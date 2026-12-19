/**
 * rhythm.test.mjs —— 自适应作息（2026-12-19 猫猫拍板）：
 *   ① 采集合并（collectActivityRows）：两份事件流 + 渲染信号 → 每天一行首末活跃，
 *      行为证据优先、心跳兜底、快照外旧账保留、14 天滚动；
 *   ② 学习（learnRhythm）：最近 7 天、样本 ≥3 才学、离群（>3h）先剔再算、
 *      跨午夜的末次活跃按钟面圆均值（不许把深夜平均成正午）；
 *   ③ 渐变（sleepState）：醒窗开始前 1 小时到醒均值=可能醒了（置信度渐升）、
 *      睡均值前 1 小时到均值=可能在收尾、均值到均值+1 小时=可能睡了、其余按学到的窗；
 *   ④ activity-log.jsonl 读写（坏行跳过/BOM/原子重写）与 renderBody 状态行接线。
 *   node --test test/rhythm.test.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { renderBody } from '../lib/body.js'
import {
  MINUTES_PER_DAY,
  collectActivityRows,
  hhmmToMin,
  learnRhythm,
  localDateKey,
  localMinute,
  minToHHMM,
  readActivityLog,
  sleepState,
  writeActivityLog,
} from '../lib/rhythm.js'

const NOW = new Date(2026, 11, 19, 10, 0, 0, 0).getTime() // 2026-12-19 10:00 当地
const MIN = 60 * 1000
const at = (y, mo, d, h, mi = 0) => new Date(y, mo, d, h, mi, 0, 0).getTime()

function tmp() {
  return mkdtempSync(join(tmpdir(), 'dsh-body-rhythm-'))
}

// ────────────────────────── 时刻换轴 ──────────────────────────

test('hhmmToMin/minToHHMM：宽松口径承 parseHHMM，归一补零，越界绕钟面回卷', () => {
  assert.equal(hhmmToMin('07:32'), 452)
  assert.equal(hhmmToMin('7:5'), 425, '分钟一位也收（宽松口径）')
  assert.equal(hhmmToMin('8：30'), 510, '全角冒号也收')
  assert.equal(hhmmToMin('25:00'), null)
  assert.equal(hhmmToMin('nope'), null)
  assert.equal(minToHHMM(452), '07:32')
  assert.equal(minToHHMM(0), '00:00')
  assert.equal(minToHHMM(1439), '23:59')
  assert.equal(minToHHMM(MINUTES_PER_DAY), '00:00', '越界绕回')
  assert.equal(minToHHMM(-5), '23:55', '负数也绕回')
  assert.equal(minToHHMM(NaN), '')
})

test('localDateKey/localMinute：按当地钟面走（与 v1 三餐/睡眠判定同一帧）', () => {
  const ms = at(2026, 11, 18, 7, 32)
  assert.equal(localDateKey(ms), '2026-12-18')
  assert.equal(localMinute(ms), 452)
  assert.equal(localDateKey(NaN), '')
})

// ────────────────────────── ① 采集合并 ──────────────────────────

test('collectActivityRows：两份流合并出每天首末活跃；未来时刻与无时刻的行不算', () => {
  const rows = collectActivityRows(
    [],
    {
      moodEvents: [
        { at: at(2026, 11, 18, 7, 32), kind: 'sprout' },
        { at: at(2026, 11, 18, 23, 45), kind: 'sprout' },
        { at: at(2026, 11, 19, 8, 1), kind: 'sprout' },
        { at: at(2026, 11, 19, 9, 0) + 24 * 60 * MIN, kind: 'sprout' }, // 明天 = 未来时刻
        { kind: 'sprout' }, // 没 at
        { at: '昨天的字', kind: 'sprout' }, // 时刻认不出
        { at: '2026-12-17T22:10:00', kind: 'sprout' }, // ISO 串也认（本地钟面）
      ],
      bodyEvents: [{ at: at(2026, 11, 18, 8, 30), kind: 'meal' }],
      renderFirstMs: at(2026, 11, 19, 6, 50),
      renderLastMs: at(2026, 11, 19, 9, 40),
    },
    { nowMs: NOW },
  )
  assert.deepEqual(
    rows,
    [
      { date: '2026-12-17', firstActive: '22:10', lastActive: '22:10' },
      { date: '2026-12-18', firstActive: '07:32', lastActive: '23:45' },
      { date: '2026-12-19', firstActive: '06:50', lastActive: '09:40' },
    ],
    '首末活跃按事件时刻取 min/max；渲染信号并进今天；未来/坏时刻不计',
  )
})

test('collectActivityRows：行为证据优先，心跳兜底——三餐行不把醒点钉死在早饭铃上', () => {
  const rows = collectActivityRows(
    [],
    {
      // 18 号有 mood 行（她 11:44 才有动静）：行为证据说了算，body 的 08:32 早饭行只配兜底
      moodEvents: [{ at: at(2026, 11, 18, 11, 44), kind: 'sprout' }],
      bodyEvents: [
        { at: at(2026, 11, 18, 8, 32), kind: 'meal' },
        // 17 号只有心跳行（mood 流干着）：body 兜底也能记个大概
        { at: at(2026, 11, 17, 9, 34), kind: 'state' },
        { at: at(2026, 11, 17, 23, 4), kind: 'state' },
      ],
    },
    { nowMs: NOW },
  )
  assert.deepEqual(rows, [
    { date: '2026-12-17', firstActive: '09:34', lastActive: '23:04' },
    { date: '2026-12-18', firstActive: '11:44', lastActive: '11:44' },
  ])
})

test('collectActivityRows：快照覆盖的天整行重算，快照外的旧账原样保留，14 天滚动裁尾', () => {
  const existing = [
    { date: '2026-11-01', firstActive: '07:00', lastActive: '23:00' }, // 快照外 → 保留
    { date: '2026-12-18', firstActive: '07:32', lastActive: '22:00' }, // 快照内 → 重算
    { date: '坏日期', firstActive: '07:00', lastActive: '23:00' }, // 坏形 → 丢
    { date: '2026-11-02', firstActive: 'nope', lastActive: '23:00' }, // 坏时刻 → 丢
  ]
  const old = at(2026, 10, 5, 8, 0)
  const rows = collectActivityRows(
    existing,
    {
      moodEvents: [
        { at: at(2026, 11, 18, 9, 0), kind: 'sprout' },
        { at: old, kind: 'sprout' },
      ],
    },
    { nowMs: NOW },
  )
  const d18 = rows.find((r) => r.date === '2026-12-18')
  assert.deepEqual(d18, { date: '2026-12-18', firstActive: '09:00', lastActive: '09:00' }, '覆盖到的天重算')
  assert.ok(rows.some((r) => r.date === '2026-11-01'), '快照外的旧账保留')
  assert.ok(!rows.some((r) => r.date === '坏日期'), '坏形行不进账')
  // 14 天滚动：塞一堆更老的天，只留最近 14 天
  const many = Array.from({ length: 20 }, (_, i) => ({
    date: `2026-${String(11).padStart(2, '0')}-${String(28 - i).padStart(2, '0')}`,
    firstActive: '07:00',
    lastActive: '23:00',
  }))
  const rolled = collectActivityRows(many, {}, { nowMs: NOW, keepDays: 14 })
  assert.equal(rolled.length, 14)
  assert.equal(rolled[0].date, '2026-11-15', '裁掉最老的（11-09 起的 20 天只留最近 14 天）')
})

// ────────────────────────── ② 学习 ──────────────────────────

test('learnRhythm：样本不够（< minSamples）→ null，回退静态', () => {
  assert.equal(learnRhythm([], {}), null)
  assert.equal(
    learnRhythm(
      [
        { date: '2026-12-17', firstActive: '07:32', lastActive: '23:45' },
        { date: '2026-12-18', firstActive: '07:20', lastActive: '23:33' },
      ],
      { minSamples: 3 },
    ),
    null,
    '两天不够三天',
  )
  // 坏行滤掉后不够也不学
  assert.equal(
    learnRhythm(
      [
        { date: '2026-12-16', firstActive: 'nope', lastActive: '23:00' },
        { date: '2026-12-17', firstActive: '07:32', lastActive: '23:45' },
        { date: '2026-12-18', firstActive: '07:20', lastActive: '23:33' },
      ],
      { minSamples: 3 },
    ),
    null,
  )
})

test('learnRhythm：醒点=首次活跃均值，睡点=末次活跃均值+30 分钟', () => {
  const rows = [
    { date: '2026-12-16', firstActive: '07:32', lastActive: '23:45' },
    { date: '2026-12-17', firstActive: '07:20', lastActive: '23:33' },
    { date: '2026-12-18', firstActive: '07:44', lastActive: '23:57' },
  ]
  const r = learnRhythm(rows, {})
  assert.ok(r, '三天够学')
  assert.equal(r.samples, 3)
  assert.equal(r.wakeMin, 452, '07:20/07:32/07:44 的均值 = 07:32')
  assert.equal(r.sleepMin, 15, '23:33/23:45/23:57 均值 23:45，+30 分钟 = 次日 00:15')
  assert.equal(r.wakeBandMin, 90, '±1.5 小时浮动带')
  assert.equal(r.sleepBandMin, 90)
})

test('learnRhythm：离群（偏离均值 >3 小时）先剔再算——一晚熬夜不拖歪节奏', () => {
  const rows = [
    { date: '2026-12-15', firstActive: '07:32', lastActive: '23:45' },
    { date: '2026-12-16', firstActive: '02:09', lastActive: '23:50' }, // 02:09 是离群（凌晨才有的动静）
    { date: '2026-12-17', firstActive: '07:20', lastActive: '23:33' },
    { date: '2026-12-18', firstActive: '07:44', lastActive: '23:57' },
  ]
  const r = learnRhythm(rows, {})
  assert.equal(r.wakeMin, 452, '02:09 被剔掉，醒点仍是 07:32')
  assert.equal(r.samples, 4, 'samples 记窗内天数（离群剔除只影响均值）')
})

test('learnRhythm：跨午夜的末次活跃按钟面圆均值——不许把 23:45/00:15 平均成正午', () => {
  const rows = [
    { date: '2026-12-16', firstActive: '07:32', lastActive: '23:45' },
    { date: '2026-12-17', firstActive: '07:20', lastActive: '00:15' }, // 熬到凌晨
    { date: '2026-12-18', firstActive: '07:44', lastActive: '23:50' },
  ]
  const r = learnRhythm(rows, {})
  assert.ok(r.sleepMin >= 1425 + 30 - MINUTES_PER_DAY - 10 && r.sleepMin <= 1440, `睡点应贴着午夜（实际 ${minToHHMM(r.sleepMin)}）`)
  assert.ok(r.sleepMin < 600 || r.sleepMin > 900, '算术均值会把 23:45/00:15 平均成正午——不许')
})

test('learnRhythm：只看最近 learnDays 天；浮动带随 varianceHours 走', () => {
  const rows = []
  for (let i = 0; i < 8; i++) {
    const d = new Date(2026, 11, 19 - i)
    // 最老的那天（2026-12-12）故意是离群：learnDays=7 应该根本看不见它
    const first = i === 7 ? '23:00' : '07:32'
    rows.push({ date: localDateKey(d.getTime()), firstActive: first, lastActive: '23:45' })
  }
  const r = learnRhythm(rows, { learnDays: 7 })
  assert.equal(r.samples, 7, '8 天只学最近 7 天')
  assert.equal(r.wakeMin, 452, '最老的离群天不在窗内')
  const wide = learnRhythm(rows, { learnDays: 7, varianceHours: 2 })
  assert.equal(wide.wakeBandMin, 120, 'varianceHours 2 → ±2 小时')
})

// ────────────────────────── ③ 渐变判定 ──────────────────────────

const R = { samples: 5, wakeMin: 495, sleepMin: 15, wakeBandMin: 90, sleepBandMin: 90 } // 醒 08:15、睡 00:15

test('sleepState：没学到/窗不可信 → unknown，一行话都不给（回静态）', () => {
  assert.deepEqual(sleepState(600, null), { state: 'unknown', line: '' })
  assert.deepEqual(sleepState(600, { wakeMin: NaN, sleepMin: 15 }), { state: 'unknown', line: '' })
  // 窗太窄（睡 00:15 醒 02:15，两小时）：渐变带摆不下，不信
  assert.deepEqual(
    sleepState(600, { samples: 3, wakeMin: 135, sleepMin: 15, wakeBandMin: 90, sleepBandMin: 90 }),
    { state: 'unknown', line: '' },
  )
})

test('sleepState：睡侧渐变——收尾（均值前 1 小时）→ 刚睡下（均值到均值+1 小时）→ 硬睡段', () => {
  assert.equal(sleepState(1425, R).state, 'winding', '23:45 = 睡均值 00:15 前 1 小时内')
  assert.equal(sleepState(1425, R).line, '可能在收尾今天的事，还没睡')
  assert.equal(sleepState(15, R).state, 'drifting', '00:15 = 睡均值')
  assert.equal(sleepState(30, R).line, '可能刚睡下，也可能还在磨蹭')
  assert.equal(sleepState(74, R).state, 'drifting', '01:14 还差一分钟漂移带才关')
  assert.equal(sleepState(75, R).state, 'asleep', '01:15 漂移带关 → 硬睡段')
  assert.equal(sleepState(180, R).line, '按她的节奏，这会儿多半睡了')
})

test('sleepState：醒侧渐升——醒窗开始前 1 小时起坡，到醒均值满', () => {
  // 醒窗开始 = 08:15 − 90 分 = 06:45；再往前 1 小时 = 05:45 起坡，08:15 满信
  assert.equal(sleepState(344, R).state, 'asleep', '05:44 还差一分钟到坡底，仍是硬睡段')
  assert.equal(sleepState(345, R).state, 'waking', '05:45 坡底起步')
  assert.equal(sleepState(345, R).line, '多半还睡着，快到她常醒的时候了')
  assert.equal(sleepState(420, R).line, '可能醒了，也可能还赖一会儿床', '07:00 坡中')
  assert.equal(sleepState(479, R).line, '可能刚醒', '07:59 贴着醒均值')
  assert.equal(sleepState(495, R).state, 'awake', '08:15 醒均值 = 醒着（原逻辑，白天不多话）')
  assert.equal(sleepState(600, R).line, '', '白天醒着不给状态行')
})

test('sleepState：浮动带收窄 → 起坡点推迟；awake/winding 边界闭合', () => {
  const narrow = { ...R, wakeBandMin: 30 } // 醒窗开始 = 07:45，坡 = [06:45, 08:15)
  assert.equal(sleepState(400, narrow).state, 'asleep', '06:40 还在硬睡段（带窄了坡晚起）')
  assert.equal(sleepState(405, narrow).state, 'waking', '06:45 起坡')
  // 全天 24 小时逐分钟扫一遍：每种状态都该有着落，winding 一小时收尾
  const states = new Map()
  for (let m = 0; m < MINUTES_PER_DAY; m++) {
    const { state } = sleepState(m, R)
    states.set(state, (states.get(state) || 0) + 1)
  }
  assert.equal([...states.values()].reduce((a, b) => a + b, 0), MINUTES_PER_DAY, '全天每分钟都有判定')
  for (const key of ['drifting', 'asleep', 'waking', 'awake', 'winding']) {
    assert.ok(states.get(key) > 0, `${key} 段非空`)
  }
  assert.equal(states.get('drifting'), 60, '漂移带整一小时')
  assert.equal(states.get('winding'), 60, '收尾带整一小时')
  assert.equal(states.get('waking'), 150, '醒坡 = 浮动带 90 + 起坡提前量 60')
})

// ────────────────────────── ④ 落盘与渲染接线 ──────────────────────────

test('activity-log 读写：原子重写、坏行跳过、BOM 剥离、文件不在 = 空', () => {
  const dir = tmp()
  try {
    const file = join(dir, 'nested', 'activity-log.jsonl')
    assert.deepEqual(readActivityLog(file), [], '文件不在 = 空（目录也能建出来）')
    assert.equal(
      writeActivityLog(file, [
        { date: '2026-12-18', firstActive: '07:32', lastActive: '23:45' },
        { date: 'bad', firstActive: '07:32', lastActive: '23:45' },
      ]),
      false,
      '坏行整批拒写（宁可不写，不写半截账）',
    )
    assert.equal(
      writeActivityLog(file, [
        { date: '2026-12-18', firstActive: '07:32', lastActive: '23:45' },
        { date: '2026-12-19', firstActive: '6:50', lastActive: '23:59' },
      ]),
      true,
    )
    assert.deepEqual(readActivityLog(file), [
      { date: '2026-12-18', firstActive: '07:32', lastActive: '23:45' },
      { date: '2026-12-19', firstActive: '06:50', lastActive: '23:59' },
    ], '读回归一（补零）')
    // 手工放一段带 BOM 和坏行的账，读口要兜得住
    writeFileSync(
      file,
      '\uFEFF' +
        [
          JSON.stringify({ date: '2026-12-01', firstActive: '08:00', lastActive: '23:00' }),
          '这不是 JSON',
          JSON.stringify({ date: '2026-12-02', firstActive: 'x', lastActive: '23:00' }),
        ].join('\n') +
        '\n',
      'utf8',
    )
    assert.deepEqual(readActivityLog(file), [{ date: '2026-12-01', firstActive: '08:00', lastActive: '23:00' }], 'BOM 剥离 + 坏行跳过')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('renderBody：作息状态行跟在三觉之后；空串不添行；零数字硬线守住', () => {
  const st = { hunger: 30, energy: 80, mood: 0, anger: 0, sadness: 0 }
  const base = renderBody(st, NOW)
  assert.ok(!base.includes('可能刚醒'), '不带状态行时跟从前一字不差')
  const withNote = renderBody(st, NOW, {}, '可能刚醒')
  const lines = withNote.split('\n')
  // 输出形如 <dsh-body> / 身体的此刻： / hunger / energy / mood / 状态行 / … / </dsh-body>
  assert.equal(lines[5], '· 可能刚醒', '状态行跟在三觉之后')
  assert.ok(withNote.includes('· 可能刚醒'))
  assert.equal(/[0-9０-９]/.test(withNote), false, '注入文本不许出现阿拉伯数字')
  const dirty = renderBody(st, NOW, {}, '第3天了可能刚醒')
  assert.ok(dirty.includes('· 第天了可能刚醒'), '入口的数字也统一洗掉（不信任入口）')
})
