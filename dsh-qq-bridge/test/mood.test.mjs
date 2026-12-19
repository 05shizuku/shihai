/**
 * dsh-qq-bridge 心情传染单测（G3，像真人陪伴批三）：只测 lib/mood.js 的纯逻辑——
 * classifyMood 词表正负两组、makeMoodRow 行形状、shouldMarkMood 发方限幅（冷却 + 日帽）、
 * applyMoodMark 决定+记账一体。跑法：node --test test/mood.test.mjs
 *
 * 纪律口径：不上 ML；误判可容忍（mood 弹簧自愈）；限幅在发方（remember 执受反射弧先例）。
 * 隐私：测试词全合成，无真昵称/号码/聊天原文。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  MOOD_NEGATIVE_WORDS,
  MOOD_POSITIVE_WORDS,
  applyMoodMark,
  classifyMood,
  makeMoodRow,
  shouldMarkMood,
} from '../lib/mood.js'

const MINUTE = 60_000
const now = new Date(2026, 11, 18, 12, 0, 0, 0).getTime() // 2026-12-18 12:00

// ---------------------------------------------------------------- 词表

test('classifyMood：正面词命中（开心/哈哈）——任务点的两个词都在正面组', () => {
  assert.equal(classifyMood('今天好开心呀').mood, 'positive')
  assert.equal(classifyMood('哈哈哈哈笑死我了').mood, 'positive')
  assert.equal(classifyMood('今天好开心呀').word, '开心')
})

test('classifyMood：负面词命中（难过/累/烦）——累烦收成语，单字不裸放（积累/麻烦不误伤）', () => {
  assert.equal(classifyMood('有点难过').mood, 'negative')
  assert.equal(classifyMood('今天好累啊').mood, 'negative')
  assert.equal(classifyMood('好烦啊').mood, 'negative')
  assert.equal(classifyMood('积累经验'), null, '「积累」不含「累」的成语形态——不误伤')
  assert.equal(classifyMood('麻烦你了'), null, '「麻烦」是客气话——不误伤')
  assert.equal(classifyMood('累计三单'), null)
})

test('classifyMood：负面优先——「不开心」标 negative 不标 positive（先查正面会命中「开心」）', () => {
  const r = classifyMood('我今天不开心')
  assert.equal(r.mood, 'negative')
  assert.equal(r.word, '不开心')
})

test('classifyMood：大多数消息没有情绪信号 → null（不标）', () => {
  assert.equal(classifyMood('帮我看看这个文件'), null)
  assert.equal(classifyMood(''), null)
  assert.equal(classifyMood(null), null)
})

test('词表本身：正负面各一组、无重复、无空串', () => {
  for (const [name, list] of [['正面', MOOD_POSITIVE_WORDS], ['负面', MOOD_NEGATIVE_WORDS]]) {
    assert.ok(list.length >= 10, `${name}组是一组词，不是三两个`)
    assert.equal(new Set(list).size, list.length, `${name}组无重复`)
    for (const w of list) assert.equal(w.trim(), w, `${name}组词不带空白：${w}`)
  }
  for (const pos of MOOD_POSITIVE_WORDS) {
    assert.ok(!MOOD_NEGATIVE_WORDS.includes(pos), `「${pos}」不该两边都在`)
  }
})

// ---------------------------------------------------------------- 行形状

test('makeMoodRow：positive→praise、negative→sad、from=dsh-qq-bridge、text=命中词（隐私最小）', () => {
  const pos = makeMoodRow('positive', '开心', now)
  assert.deepEqual(pos, { at: now, kind: 'praise', text: '开心', from: 'dsh-qq-bridge' })
  const neg = makeMoodRow('negative', '难过', now)
  assert.equal(neg.kind, 'sad')
})

// ---------------------------------------------------------------- 发方限幅

test('shouldMarkMood：冷却内不标（同段情绪算同一段），过了冷却放行', () => {
  const state = { lastAt: now - 5 * MINUTE, day: '2026-12-18', dayCount: 1 }
  assert.equal(shouldMarkMood(state, now, { moodCooldownMinutes: 20 }).ok, false, '距上次 5 分钟 < 20 → 不标')
  const state2 = { lastAt: now - 21 * MINUTE, day: '2026-12-18', dayCount: 1 }
  assert.equal(shouldMarkMood(state2, now, { moodCooldownMinutes: 20 }).ok, true, '过了冷却 → 放行')
  assert.equal(shouldMarkMood({ lastAt: 0 }, now, {}).ok, true, '从没标过 → 放行')
})

test('shouldMarkMood：日帽——到帽不标，换日重置', () => {
  const state = { lastAt: now - 60 * MINUTE, day: '2026-12-18', dayCount: 8 }
  const r = shouldMarkMood(state, now, { moodCooldownMinutes: 20, moodDailyCap: 8 })
  assert.equal(r.ok, false, '今天已标 8 次（帽 8）→ 不标')
  const nextDay = now + 24 * 60 * 60_000
  const r2 = shouldMarkMood(state, nextDay, { moodDailyCap: 8 })
  assert.equal(r2.ok, true, '换日重置 → 放行')
  assert.equal(r2.dayCount, 0, '换日计数归零')
})

test('shouldMarkMood：坏配置回落默认档（冷却 20、帽 8）——限幅永不失效', () => {
  const state = { lastAt: now - 5 * MINUTE, day: '2026-12-18', dayCount: 1 }
  assert.equal(shouldMarkMood(state, now, { moodCooldownMinutes: '垃圾' }).ok, false, '冷却坏值 → 默认 20 分钟仍拦')
  const state2 = { lastAt: now - 60 * MINUTE, day: '2026-12-18', dayCount: 8 }
  assert.equal(shouldMarkMood(state2, now, { moodDailyCap: null }).ok, false, '帽坏值 → 默认 8 仍拦')
})

// ---------------------------------------------------------------- 决定+记账一体

test('applyMoodMark：命中并过闸 → row + state 推进；不命中 → null 且 state 不动', () => {
  const state = { lastAt: 0, day: '', dayCount: 0 }
  const r1 = applyMoodMark(state, '今天好开心', now, { moodCooldownMinutes: 20, moodDailyCap: 8 })
  assert.ok(r1.row, '命中出 row')
  assert.equal(r1.row.kind, 'praise')
  assert.equal(r1.mood, 'positive')
  assert.equal(state.lastAt, now, '记账：lastAt 推进')
  assert.equal(state.dayCount, 1, '记账：日计数 +1')
  const snap = { ...state }
  const r2 = applyMoodMark(state, '帮我看看文件', now + MINUTE, {})
  assert.equal(r2.row, null, '没命中不出 row')
  assert.deepEqual(state, snap, '没命中 state 不动')
})

test('applyMoodMark：冷却里命中 → null（限幅在发方——刷屏不会把弹簧打成钟摆）', () => {
  const state = { lastAt: 0, day: '', dayCount: 0 }
  const cfg = { moodCooldownMinutes: 30, moodDailyCap: 8 }
  const r1 = applyMoodMark(state, '好开心', now, cfg)
  assert.ok(r1.row)
  const r2 = applyMoodMark(state, '难过', now + 10 * MINUTE, cfg)
  assert.equal(r2.row, null, '10 分钟后又一次负面 → 冷却里，不标')
  const r3 = applyMoodMark(state, '又难过了', now + 31 * MINUTE, cfg)
  assert.ok(r3.row, '过了冷却 → 标')
  assert.equal(r3.row.kind, 'sad')
})

test('applyMoodMark：日帽兜底——一天最多 moodDailyCap 次（逐次推进可数）', () => {
  const state = { lastAt: 0, day: '', dayCount: 0 }
  const cfg = { moodCooldownMinutes: 0, moodDailyCap: 3 } // 冷却关掉，只看帽
  let marks = 0
  for (let i = 0; i < 10; i++) {
    const r = applyMoodMark(state, '好开心', now + i * MINUTE, cfg)
    if (r.row) marks++
  }
  assert.equal(marks, 3, '帽 3 → 一天最多 3 次')
  assert.equal(state.dayCount, 3)
})
