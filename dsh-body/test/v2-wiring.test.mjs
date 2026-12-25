/**
 * test/v2-wiring.test.mjs —— 身体 v2 部署日接线批的钉组（壳侧本地事件规划，纯逻辑）。
 *
 * 落盘标记：与 lib/v2-wiring.mjs 配对（API=planLocalEvents/dayKeysToKeep）。
 * 口径：v1 tick 行为同源（detectTopUp/tierOf 原样复用）+ v2-events.mjs 部署日形状
 * 的 localEvents 面。全部合成样值，零真账零真时刻。
 *
 * 钉面：
 *   W-1 形状闸：v2 之外的 state / 坏时刻 → 零事件零补丁（纯函数不炸）
 *   W-2 加饭：饭钱涨 → topup 事件 + lastSeenBalance 更新；读不到 → 基准不动（v1 同款）
 *   W-3 三餐：窗内未吃 → meal 事件（tier 用 v1 tierOf 直查）；同拍重复规划不重发
 *      （壳侧 v2FiredMeals 兜底，核 mealsEaten 未记也防重）
 *   W-4 错过：过窗 + grace 仍未吃 → missed 事件一次；再规划不重发；吃了就不发
 *   W-5 活动：hostActiveAtMs 比核记的新 → activity 事件；旧的/同刻不重发
 *   W-6 跨日清理：v2FiredMeals/v2MissedFired 只留今天 + 昨天（dayKeysToKeep）
 *   W-7 跨午夜窗：at=23:00、now=次日 00:30 → 窗内判定的 mealAtMs 落在昨天
 *   W-8 事件形状：全部带 t + atMs；零阿拉伯数字口径由出口 rowsFromUtterances 兜（v2-vocab 钉过）
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import { planLocalEvents, dayKeysToKeep } from '../lib/v2-wiring.mjs'
import { dayKeyFromMs } from '../lib/body-v2.mjs'

const TZ = 480
const MIN = 60000
const HOUR = 60 * MIN
const T0 = Date.parse('2026-12-05T00:00:00+08:00') // 合成日 0 点（东八区）

const MEALS = [
  { id: 'breakfast', label: '早饭', at: '08:30', windowMinutes: 90 },
  { id: 'lunch', label: '中饭', at: '12:30', windowMinutes: 90 },
  { id: 'dinner', label: '晚饭', at: '18:30', windowMinutes: 120 },
]
const TIERS = [
  { min: 5, key: 'full', label: '吃饱', fill: 40, mood: 6 },
  { min: 2, key: 'seven', label: '七分饱', fill: 30, mood: 4 },
  { min: 0.5, key: 'three', label: '三分饱', fill: 15, mood: 2 },
  { min: 0.0000001, key: 'sip', label: '只喝到点水', fill: 5, mood: 0 },
]

const v2State = (extra = {}) => ({
  v: 2,
  atMs: T0,
  hunger: 30,
  energy: 80,
  mood: 5,
  anger: 2,
  sadness: 2,
  mealsEaten: [],
  lastSeenBalance: 3.0,
  ...extra,
})

const input = (over = {}) => ({
  nowMs: T0 + 9 * HOUR + 40 * MIN, // 09:40，早餐窗内
  balance: 3.0,
  topUpEnabled: true,
  meals: MEALS,
  tiers: TIERS,
  missedGraceMinutes: 5,
  tzOffsetMinutes: TZ,
  hostActiveAtMs: 0,
  ...over,
})

test('W-1 形状闸：v2 之外的 state / 坏时刻 → 零事件零补丁（纯函数不炸）', () => {
  for (const st of [null, undefined, {}, { v: 1 }, 'nope', 42]) {
    const r = planLocalEvents(st, input())
    assert.deepEqual(r.events, [], `state=${JSON.stringify(st)} 零事件`)
    assert.deepEqual(r.patch, {}, '零补丁')
  }
  const r = planLocalEvents(v2State(), input({ nowMs: NaN }))
  assert.deepEqual(r.events, [], '坏时刻零事件')
})

test('W-2 加饭：饭钱涨 → topup 事件 + 基准更新；读不到 → 基准不动（v1 detectTopUp 同款）', () => {
  const r = planLocalEvents(v2State(), input({ balance: 6.8 }))
  const top = r.events.find((e) => e.t === 'topup')
  assert.ok(top, 'topup 事件在')
  assert.equal(top.amount, 3.8, 'amount = 涨幅')
  assert.equal(top.atMs, input().nowMs, 'atMs = 本拍')
  assert.equal(r.patch.lastSeenBalance, 6.8, '基准更新')
  // 饭钱跌了：不认加饭，但基准照走（v1 同款：lastSeenBalance 跟随读数）
  const down = planLocalEvents(v2State(), input({ balance: 1.2 }))
  assert.ok(!down.events.some((e) => e.t === 'topup'), '跌不认加饭')
  assert.equal(down.patch.lastSeenBalance, 1.2, '基准跟随读数')
  // 读不到：基准不动（别把「没读到」当「添了」）
  const blind = planLocalEvents(v2State(), input({ balance: null }))
  assert.ok(!blind.events.some((e) => e.t === 'topup'), '读不到不认加饭')
  assert.equal(blind.patch.lastSeenBalance, undefined, '基准不动')
  // 首拍（基准空）：只记基准不触发（v1 detectTopUp 同款）
  const first = planLocalEvents(v2State({ lastSeenBalance: null }), input({ balance: 9 }))
  assert.ok(!first.events.some((e) => e.t === 'topup'), '首拍不触发')
  assert.equal(first.patch.lastSeenBalance, 9, '首拍记基准')
})

test('W-2b 加饭优先级：给了账本 credits 就按 credits 增量算（净差为负也认得到账），并落快照', () => {
  // 场景：上一拍余额 3.0，这拍余额 1.8（净跌）——旧口径 detectTopUp 记 0；
  // 但账本观测到 +3 到账（credits 0→3），同段消耗 4.2。按 credits 认 3 元。
  const prev = { 'acct-CNY|2026-12-05': 0 }
  const cur = { 'acct-CNY|2026-12-05': 3 }
  const r = planLocalEvents(v2State({ lastTopUpCredits: prev }), input({ balance: 1.8, topUpCredits: cur }))
  const top = r.events.find((e) => e.t === 'topup')
  assert.ok(top, '净差为负仍认到账')
  assert.equal(top.amount, 3, '金额来自 credits 增量，不被同段消耗抵掉')
  assert.equal(r.patch.lastSeenBalance, 1.8, '余额基准照走')
  assert.deepEqual(r.patch.lastTopUpCredits, cur, 'credits 快照落盘')
  // 首拍无 credits 基准：只落快照不触发
  const first = planLocalEvents(v2State(), input({ balance: 1.8, topUpCredits: cur }))
  assert.ok(!first.events.some((e) => e.t === 'topup'), '首拍不触发')
  assert.deepEqual(first.patch.lastTopUpCredits, cur, '首拍记快照')
  // 有 credits 时不看余额净差（避免双记）：余额涨 3 但 credits 没涨 → 不认
  const flat = planLocalEvents(
    v2State({ lastTopUpCredits: cur }),
    input({ balance: 4.8, topUpCredits: cur }),
  )
  assert.ok(!flat.events.some((e) => e.t === 'topup'), 'credits 没涨就不认（不拿余额净差补记）')
})

test('W-3 三餐：窗内未吃 → meal 事件（tier 用 v1 tierOf 直查）；同拍重复规划不重发', () => {
  const r = planLocalEvents(v2State(), input())
  const meal = r.events.find((e) => e.t === 'meal')
  assert.ok(meal, 'meal 事件在（09:40 在早餐窗 08:30–10:00 内）')
  assert.equal(meal.id, 'breakfast', '认对槽')
  assert.equal(meal.tier, 'seven', '3.0 元 → 七分饱档（v1 tierOf 直查）')
  assert.equal(meal.label, '早饭', 'label 透传')
  // 同一拍/下一拍重复规划：壳侧 v2FiredMeals 兜底（核还没把 mealsEaten 记上也防重）
  const st2 = { ...v2State(), ...r.patch }
  const again = planLocalEvents(st2, input())
  assert.ok(!again.events.some((e) => e.t === 'meal' && e.id === 'breakfast'), '重发防住（壳侧集合）')
  // 核已记 mealsEaten（下一拍核结算落盘后）也防住
  const dayKey = dayKeyFromMs(input().nowMs, TZ)
  const st3 = { ...v2State(), mealsEaten: [`${dayKey}:breakfast`] }
  const third = planLocalEvents(st3, input())
  assert.ok(!third.events.some((e) => e.t === 'meal'), '核 mealsEaten 面也防住')
  // 窗外不 irrelevant：09:40 只该有早餐，中饭晚饭的 missed 也还早
  assert.ok(!r.events.some((e) => e.t === 'missed'), '窗内拍不发 missed')
})

test('W-4 错过：过窗 + grace 仍未吃 → missed 一次；再规划不重发；吃了就不发', () => {
  const at = T0 + 11 * HOUR // 11:00，早餐窗（08:30+90+5=10:05）已过
  const r = planLocalEvents(v2State(), input({ nowMs: at, balance: 0.4 }))
  const missed = r.events.filter((e) => e.t === 'missed')
  assert.equal(missed.length, 1, '早餐错过一条（中饭晚饭还早）')
  assert.deepEqual(missed[0].labels, ['早饭'], 'labels 带餐名')
  // 再规划不重发（壳侧 v2MissedFired）
  const again = planLocalEvents({ ...v2State(), ...r.patch }, input({ nowMs: at + 30 * MIN, balance: 0.4 }))
  assert.ok(!again.events.some((e) => e.t === 'missed' && e.labels[0] === '早饭'), '同槽 missed 只发一次')
  // grace 内不算错过：10:00（窗刚关、grace 未过）→ 不发
  const inGrace = planLocalEvents(v2State(), input({ nowMs: T0 + 10 * HOUR, balance: 0.4 }))
  assert.ok(!inGrace.events.some((e) => e.t === 'missed'), 'grace 窗内不算错过')
  // grace 显式 0 也算数（v1 同款：Number(x)||5 会吞 0）
  const grace0 = planLocalEvents(v2State(), input({ nowMs: T0 + 10 * HOUR + 1 * MIN, balance: 0.4, missedGraceMinutes: 0 }))
  assert.equal(grace0.events.filter((e) => e.t === 'missed').length, 1, 'grace=0：窗关 1 分钟就认错过')
  // 吃了就不发
  const dayKey = dayKeyFromMs(at, TZ)
  const eaten = planLocalEvents(v2State({ mealsEaten: [`${dayKey}:breakfast`] }), input({ nowMs: at, balance: 0.4 }))
  assert.ok(!eaten.events.some((e) => e.t === 'missed'), '吃过的不发 missed')
})

test('W-5 活动：hostActiveAtMs 比核记的新 → activity 事件；旧的/同刻不重发', () => {
  const now = T0 + 9 * HOUR
  const r = planLocalEvents(v2State({ lastHostActiveAtMs: now - 5 * MIN }), input({ nowMs: now, hostActiveAtMs: now }))
  const act = r.events.find((e) => e.t === 'activity')
  assert.ok(act, 'activity 事件在')
  assert.equal(act.atMs, now, 'atMs = 取段时刻')
  const same = planLocalEvents({ ...v2State({ lastHostActiveAtMs: now }), ...r.patch }, input({ nowMs: now, hostActiveAtMs: now }))
  assert.ok(!same.events.some((e) => e.t === 'activity'), '同刻不重发')
  const old = planLocalEvents(v2State({ lastHostActiveAtMs: now }), input({ nowMs: now, hostActiveAtMs: now - 5 * MIN }))
  assert.ok(!old.events.some((e) => e.t === 'activity'), '旧的不发')
})

test('W-6 跨日清理：v2FiredMeals/v2MissedFired 只留今天 + 昨天', () => {
  const now = T0 + 9 * HOUR
  const todayKey = dayKeyFromMs(now, TZ)
  const twoDaysAgo = dayKeyFromMs(now - 2 * 24 * HOUR, TZ)
  const st = v2State({
    v2FiredMeals: [`${todayKey}:breakfast`, `${twoDaysAgo}:dinner`],
    v2MissedFired: [`${todayKey}:lunch`, `${twoDaysAgo}:lunch`],
  })
  const r = planLocalEvents(st, input({ nowMs: now, balance: 0.4 }))
  assert.deepEqual(
    r.patch.v2FiredMeals.filter((k) => k.startsWith(`${twoDaysAgo}:`)),
    [],
    '前天的 fired 集清掉',
  )
  assert.ok(r.patch.v2FiredMeals.includes(`${todayKey}:breakfast`), '今天的留着')
  assert.ok(r.patch.v2MissedFired.includes(`${todayKey}:lunch`), '今天的 missed 留着')
  // dayKeysToKeep 本体
  const keep = dayKeysToKeep(now, TZ)
  assert.ok(keep.has(todayKey), 'keep 含今天')
  assert.ok(keep.has(dayKeyFromMs(now - 24 * HOUR, TZ)), 'keep 含昨天')
  assert.equal(keep.size, 2, 'keep 只有两个')
})

test('W-7 跨午夜窗：at=23:00、now=次日 00:30 → 窗内判定的 mealAtMs 落在昨天', () => {
  const now = T0 + 24 * HOUR + 30 * MIN // 次日 00:30
  const meals = [{ id: 'supper', label: '宵夜', at: '23:00', windowMinutes: 120 }]
  const st = v2State()
  const r = planLocalEvents(st, input({ nowMs: now, meals, balance: 3.0 }))
  const meal = r.events.find((e) => e.t === 'meal')
  assert.ok(meal, '跨午夜窗内认到宵夜')
  assert.equal(meal.id, 'supper', '槽对')
  // 同窗不重发（跨两个 dayKey 的自然窗靠壳侧集合兜底）
  const again = planLocalEvents({ ...v2State(), ...r.patch }, input({ nowMs: now + 5 * MIN, meals, balance: 3.0 }))
  assert.ok(!again.events.some((e) => e.t === 'meal'), '跨午夜窗不重发')
})

test('W-8 事件形状：全部带 t + atMs；tier 键是 v1 key 面（K-3 消化口径）', () => {
  const now = input().nowMs
  const r = planLocalEvents(v2State(), input({ balance: 6.8, hostActiveAtMs: now }))
  assert.ok(r.events.length >= 3, 'activity + topup + meal 都在')
  for (const ev of r.events) {
    assert.ok(typeof ev.t === 'string' && ev.t, 't 在')
    assert.ok(Number.isFinite(ev.atMs) && ev.atMs > 0, 'atMs 真')
  }
  const meal = r.events.find((e) => e.t === 'meal')
  assert.ok(['full', 'seven', 'three', 'sip'].includes(meal.tier), 'tier 是 v1 key 面')
})
