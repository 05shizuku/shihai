/**
 * shaping.test.mjs —— 重大变故与冷静期（生命内核四期 G3）钉组。
 *
 * 钉族：
 *   T-1  大冲击记账：eventShocks 落点绝对值 ≥大冲击线才记 bigShots（insult 去甲 14 记、
 *        皮质醇 10 不记；praise 多巴胺 12 恰在线上记）
 *   T-2  14 天滚动环：超窗老条目出环；窗内保留
 *   T-3  条件②柱子三撞：同通道窗内三次大冲击 → pending（reason/magnitude=三撞之和/
 *        cooldownUntil 分档），触发即消费该通道的环（不重复触发）
 *   T-4  冷静期分档边界：12–20 → 24h、20–35 → 48h、>35 → 72h（含上沿；坏形兜 24）
 *   T-5  破极观察建档：冲击后读数 ≥建档线建 watch；同通道续档 peak 取大、atMs 取新；低于不建
 *   T-6  条件①破极判定：峰值过破极线 + 观察窗满 + 当前读数仍在未平线上 → 触发；
 *        已回落 / 峰值没过破极线 → 解除观察不触发；判定过一律出档
 *   T-7  条件①的 magnitude = 峰值 − 有效基线（chBase 优先，出厂基线兜底）→ 分档联动
 *   T-8  冷静期结算：到点 + 回落（< 触发时读数七成）→ chBase 朝读数移一步 + clamp 健康
 *        护栏带 + 出账；未回落 → 续期一程
 *   T-9  settleCheck 合并入口：日志零阿拉伯数字（文案零数字硬线）
 *   T-10 坏形兜底：state 无 shape / event 坏形 / nowMs 坏形 / 无 chBase —— 不炸不猜
 *   T-11 自定义 eventShocks 映射生效（cfg 深合并覆盖面）；sprout 按 dominant 细分并乘 level
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  BIG_SHOT_MIN,
  BIG_SHOT_WINDOW_MS,
  BREAK_LINE,
  BREAK_WINDOW_MS,
  WATCH_LINE,
  cooldownHoursOf,
  detectBreak,
  healthyRangeOf,
  observeShocks,
  settleCheck,
  settlePending,
} from '../lib/shaping.js'
import { DEFAULTS_V2 } from '../lib/body-v2.mjs'

const HOUR = 3_600_000
const NOW = new Date(2026, 11, 19, 12, 0, 0).getTime()

/** 中性起点 state（通道 = 出厂基线；shape 可覆写） */
const mkState = (over = {}) => ({
  v: 2,
  channels: {
    dopamine: 45,
    norepinephrine: 30,
    cortisol: 20,
    endorphin: 35,
    serotonin: 55,
    oxytocin: 30,
    ...(over.channels ?? {}),
  },
  chBase: over.chBase ?? {},
  shape: over.shape ?? { pending: [], watch: [], bigShots: [] },
})

const insult = { t: 'insult', atMs: NOW }
const praise = { t: 'praise', atMs: NOW }

test('T-1 大冲击记账：落点绝对值 ≥大冲击线才记 bigShots', () => {
  // insult：去甲 +14（≥12 记）、皮质醇 +10（<12 不记）、血清素 -5/多巴胺 -4（不记）
  const r = observeShocks(mkState(), insult, NOW)
  const rings = r.state.shape.bigShots
  assert.equal(rings.length, 1, '只有一条大冲击')
  assert.equal(rings[0].channel, 'norepinephrine')
  assert.equal(rings[0].magnitude, 14)
  assert.equal(rings[0].t, 'insult')
  assert.equal(rings[0].atMs, NOW)
  assert.equal(r.bigShotCount, 1)
  // praise：多巴胺 +12 恰在线上 → 记
  const p = observeShocks(mkState(), praise, NOW)
  assert.deepEqual(
    p.state.shape.bigShots.map((b) => b.channel),
    ['dopamine'],
    '多巴胺 12 恰在大冲击线上，记',
  )
  // 小冲击（meal 内啡肽 8）不记
  const m = observeShocks(mkState(), { t: 'meal', atMs: NOW }, NOW)
  assert.equal(m.state.shape.bigShots.length, 0, '内啡肽 8 不算大冲击')
  assert.equal(BIG_SHOT_MIN, 12, '大冲击线钉在任务书值')
})

test('T-2 十四天滚动环：超窗老条目出环，窗内保留', () => {
  const old = { atMs: NOW - BIG_SHOT_WINDOW_MS - 1, channel: 'norepinephrine', magnitude: 14, t: 'insult' }
  const fresh = { atMs: NOW - BIG_SHOT_WINDOW_MS + HOUR, channel: 'norepinephrine', magnitude: 14, t: 'insult' }
  const st = mkState({ shape: { pending: [], watch: [], bigShots: [old, fresh] } })
  const r = observeShocks(st, { t: 'sad', atMs: NOW }, NOW) // sad 无 ≥12 落点，只触发清窗
  assert.deepEqual(r.state.shape.bigShots, [fresh], '恰在窗界之外的出环，窗内的保留')
})

test('T-3 条件②柱子三撞：三次大冲击 → pending + 环消费（不重复触发）', () => {
  let st = mkState()
  const ins = { t: 'insult', atMs: NOW }
  // 测试手折核的增量（模拟拍后 channels——真实接线里 tickV2Core 已把 +14/+10 折进通道）
  const bump = (s) => ({
    ...s,
    channels: {
      ...s.channels,
      norepinephrine: Math.min(100, s.channels.norepinephrine + 14),
      cortisol: Math.min(100, s.channels.cortisol + 10),
    },
  })
  st = observeShocks(st, ins, NOW - 2 * HOUR).state
  st = bump(st)
  st = observeShocks(st, ins, NOW - HOUR).state
  st = bump(st)
  assert.equal(st.shape.pending.length, 0, '两撞不触发')
  st = bump(st) // 第三撞的核折算（拍后读数 72）
  const third = observeShocks(st, ins, NOW)
  st = third.state
  assert.equal(third.triggered.length, 1, '三撞触发条件②')
  const p = st.shape.pending[0]
  assert.equal(p.reason, '②柱子三撞', '台账 reason 字面（任务书原文）')
  assert.equal(p.channel, 'norepinephrine')
  assert.equal(p.magnitude, 42, 'magnitude = 三撞之和（14×3）')
  assert.equal(p.atReading, 72, 'atReading = 拍后读数（30+14+14+14）')
  assert.equal(p.cooldownUntil, NOW + 72 * HOUR, '三撞之和 42 落 >35 档 → 冷静期三天档')
  assert.equal(st.shape.bigShots.length, 0, '触发即消费：环已清空')
  // 已有 pending 时同通道不重复触发：再补一撞只记账
  st = observeShocks(st, ins, NOW).state
  assert.equal(st.shape.pending.length, 1, 'pending 在册，同通道不重复触发')
})

test('T-4 冷静期分档边界（含上沿；坏形兜底）', () => {
  assert.equal(cooldownHoursOf(12), 24)
  assert.equal(cooldownHoursOf(20), 24, '12–20 档含 20')
  assert.equal(cooldownHoursOf(20.01), 48)
  assert.equal(cooldownHoursOf(35), 48, '20–35 档含 35')
  assert.equal(cooldownHoursOf(35.01), 72)
  assert.equal(cooldownHoursOf(100), 72)
  assert.equal(cooldownHoursOf(Number.NaN), 24, '坏形兜最短档')
})

test('T-5 破极观察建档：读数 ≥建档线建 watch，续档 peak 取大、atMs 取新', () => {
  // 拍后读数 92（≥85）的通道被冲击 → 建档
  const st = mkState({ channels: { cortisol: 92 } })
  const r = observeShocks(st, insult, NOW) // insult 皮质醇 +10：读数拍后 92 ≥85
  assert.equal(r.state.shape.watch.length, 1)
  assert.equal(r.state.shape.watch[0].channel, 'cortisol')
  assert.equal(r.state.shape.watch[0].peak, 92)
  assert.equal(r.state.shape.watch[0].atMs, NOW)
  assert.deepEqual(r.watchAdded, ['cortisol'])
  // 同通道再撞（读数 96）：peak 取大、atMs 取新，不重复建
  const st2 = mkState({ channels: { cortisol: 96 }, shape: r.state.shape })
  const r2 = observeShocks(st2, insult, NOW + HOUR)
  assert.equal(r2.state.shape.watch.length, 1, '同通道不重复建档')
  assert.equal(r2.state.shape.watch[0].peak, 96, 'peak 取大')
  assert.equal(r2.state.shape.watch[0].atMs, NOW + HOUR, 'atMs 取新（观察窗从最近一撞起算）')
  // 低读数不建档
  const low = observeShocks(mkState(), { t: 'sad', atMs: NOW }, NOW)
  assert.equal(low.state.shape.watch.length, 0, 'sad 只把皮质醇打到 30，远低于建档线')
  assert.equal(WATCH_LINE, 85, '建档线钉在任务书值')
})

test('T-6 条件①破极判定：破极 + 窗满 + 未平 → 触发；回落/没破极 → 解除观察', () => {
  const watch = { channel: 'cortisol', atMs: NOW - BREAK_WINDOW_MS - 1, peak: 92 }
  // 窗满 + 峰值破极 + 读数仍在未平线上 → 触发
  const hot = detectBreak(mkState({ channels: { cortisol: 75 }, shape: { pending: [], watch: [watch], bigShots: [] } }), NOW)
  assert.equal(hot.triggered.length, 1)
  const p = hot.state.shape.pending[0]
  assert.equal(p.reason, '①破极12h未平', '台账 reason 字面（任务书原文）')
  assert.equal(p.channel, 'cortisol')
  assert.equal(p.magnitude, 72, '峰值 92 − 出厂基线 20 = 72')
  assert.equal(p.atReading, 75)
  assert.equal(p.cooldownUntil, NOW + 72 * HOUR, '超量 72 落 >35 档')
  assert.equal(hot.state.shape.watch.length, 0, '判定过即出档')
  // 已回落（读数低于未平线）→ 解除观察，不触发
  const calm = detectBreak(mkState({ channels: { cortisol: 50 }, shape: { pending: [], watch: [watch], bigShots: [] } }), NOW)
  assert.equal(calm.triggered.length, 0)
  assert.equal(calm.state.shape.watch.length, 0, '已回落解除观察')
  assert.equal(calm.state.shape.pending.length, 0)
  // 峰值没过破极线（85–90 之间建的档）→ 不触发，解除观察
  const notBreak = detectBreak(
    mkState({ channels: { cortisol: 80 }, shape: { pending: [], watch: [{ ...watch, peak: BREAK_LINE - 1 }], bigShots: [] } }),
    NOW,
  )
  assert.equal(notBreak.triggered.length, 0, '峰值恰在破极线上不算破极（严格大于）')
  assert.equal(notBreak.state.shape.watch.length, 0)
  // 窗未满 → 保留观察
  const early = detectBreak(
    mkState({ channels: { cortisol: 75 }, shape: { pending: [], watch: [{ ...watch, atMs: NOW - BREAK_WINDOW_MS + 1 }], bigShots: [] } }),
    NOW,
  )
  assert.equal(early.state.shape.watch.length, 1, '观察窗未满不动档')
  assert.equal(early.triggered.length, 0)
  assert.equal(BREAK_LINE, 90)
})

test('T-7 条件① magnitude 用 chBase 漂移基线优先 → 分档联动', () => {
  const watch = { channel: 'serotonin', atMs: NOW - BREAK_WINDOW_MS - 1, peak: 91 }
  // 出厂基线 55：超量 36 → >35 档（72h）
  const factory = detectBreak(mkState({ channels: { serotonin: 72 }, shape: { pending: [], watch: [watch], bigShots: [] } }), NOW)
  assert.equal(factory.state.shape.pending[0].magnitude, 36)
  assert.equal(factory.state.shape.pending[0].cooldownUntil, NOW + 72 * HOUR)
  // chBase 漂到 71（G2 抬过基线）：超量 20 → 12–20 档（24h）——基线漂得高，冷静期短
  const drifted = detectBreak(
    mkState({ channels: { serotonin: 72 }, chBase: { serotonin: 71 }, shape: { pending: [], watch: [watch], bigShots: [] } }),
    NOW,
  )
  assert.equal(drifted.state.shape.pending[0].magnitude, 20)
  assert.equal(drifted.state.shape.pending[0].cooldownUntil, NOW + 24 * HOUR, '基线已漂过 → 同样的破极冷静期更短')
})

test('T-8 冷静期结算：回落才动基线（移一步 + 护栏），未回落续期', () => {
  const pending = { at: NOW - 3 * HOUR, reason: '①破极12h未平', channel: 'cortisol', magnitude: 50, atReading: 75, cooldownUntil: NOW - 1 }
  // 回落（40 < 75×0.7 = 52.5）→ 基线 20 朝读数方向移一步到 22
  const s = settlePending(mkState({ channels: { cortisol: 40 }, shape: { pending: [pending], watch: [], bigShots: [] } }), NOW)
  assert.equal(s.settled.length, 1)
  assert.equal(s.settled[0].moved, true)
  assert.equal(s.state.chBase.cortisol, 22, '基线朝当前读数方向移一步')
  assert.equal(s.state.shape.pending.length, 0, '结算后出账')
  // 未回落（60 ≥ 52.5）→ 续期一程，基线不动
  const hot = settlePending(mkState({ channels: { cortisol: 60 }, shape: { pending: [pending], watch: [], bigShots: [] } }), NOW)
  assert.equal(hot.settled.length, 0)
  assert.equal(hot.extended.length, 1)
  assert.equal(hot.state.shape.pending.length, 1)
  assert.equal(hot.state.shape.pending[0].cooldownUntil, NOW + 24 * HOUR, '续期一程')
  assert.equal(hot.state.chBase.cortisol, undefined, '没结算不动基线')
  // 还没到点 → 原样保留
  const early = settlePending(
    mkState({ channels: { cortisol: 40 }, shape: { pending: [{ ...pending, cooldownUntil: NOW + HOUR }], watch: [], bigShots: [] } }),
    NOW,
  )
  assert.equal(early.settled.length, 0)
  assert.equal(early.state.shape.pending.length, 1, '没到点不动')
  // 护栏：chBase 已在护栏上沿（出厂 20 + 护栏带 20 = 40）→ 不越界
  const capped = settlePending(
    mkState({ channels: { cortisol: 40 }, chBase: { cortisol: 40 }, shape: { pending: [pending], watch: [], bigShots: [] } }),
    NOW,
  )
  assert.equal(capped.state.chBase.cortisol, 40, 'clamp 健康护栏带（20±20）')
  assert.deepEqual(healthyRangeOf('cortisol'), [0, 40], '护栏带 = 出厂基线 ±护栏带')
})

test('T-9 settleCheck 合并入口：日志零阿拉伯数字（文案零数字硬线）', () => {
  const watch = { channel: 'cortisol', atMs: NOW - BREAK_WINDOW_MS - 1, peak: 92 }
  const pending = { at: NOW - 3 * HOUR, reason: '①破极12h未平', channel: 'serotonin', magnitude: 50, atReading: 75, cooldownUntil: NOW - 1 }
  const st = mkState({
    channels: { cortisol: 75, serotonin: 40 },
    shape: { pending: [pending], watch: [watch], bigShots: [] },
  })
  const r = settleCheck(st, NOW)
  assert.ok(r.state.shape.pending.some((p) => p.reason === '①破极12h未平'), '条件①触发进 pending')
  assert.equal(r.state.chBase.serotonin, 53, '血清素回落结算：读数 40 在基线 55 下方 → 基线朝读数方向下移一步')
  assert.ok(r.logs.some((l) => l === '冷静期结算：serotonin 基线松动'), '结算文案逐字')
  assert.ok(r.logs.some((l) => l === '重大变故：cortisol 破极久久未平，进冷静期'), '触发文案逐字')
  for (const line of r.logs) {
    assert.ok(!/[0-9０-９]/.test(line), `零数字硬线：${line}`)
  }
})

test('T-10 坏形兜底：无 shape / 坏 event / 坏 nowMs / 无 chBase —— 不炸不猜', () => {
  const noShape = { v: 2, channels: mkState().channels, chBase: {} }
  const r = observeShocks(noShape, insult, NOW)
  assert.equal(r.state.shape.bigShots.length, 1, '无 shape → 从空台账起记')
  assert.equal(observeShocks(mkState(), null, NOW).state.shape.bigShots.length, 0, 'event 坏形不炸')
  assert.equal(observeShocks(mkState(), insult, Number.NaN).state.shape.bigShots.length, 0, 'nowMs 坏形不记账')
  assert.equal(observeShocks(null, insult, NOW).state, null, 'state 坏形原样回')
  assert.equal(detectBreak(mkState(), Number.NaN).triggered.length, 0, 'nowMs 坏形不判定')
  const s = settlePending(mkState(), NOW)
  assert.deepEqual(s.settled, [])
  assert.deepEqual(s.extended, [])
})

test('T-11 自定义 eventShocks 生效 + sprout 按 dominant 细分并乘 level', () => {
  // cfg 深合并覆盖面：自定义映射把 trust 冲到 30（一次就成大冲击）
  const custom = { trust: { trust: 30 } }
  const r = observeShocks(mkState(), { t: 'trust', atMs: NOW }, NOW, custom)
  assert.deepEqual(
    r.state.shape.bigShots.map((b) => b.channel),
    ['trust'],
    '自定义映射生效（cfg2.emotion.eventShocks 接线面）',
  )
  // 缺省走 DEFAULTS_V2（twin 面抽查：insult 去甲 14）
  const d = DEFAULTS_V2.emotion.eventShocks.insult.norepinephrine
  assert.equal(d, 14, '缺省映射来自 DEFAULTS_V2')
  // sprout 按 dominant 细分、乘 level（对齐核内 channelShock 的 mul 语义）
  const warmFull = observeShocks(mkState(), { t: 'sprout', dominant: 'warm', level: 1, atMs: NOW }, NOW)
  assert.equal(warmFull.state.shape.bigShots.length, 0, 'warm 最重落点催产素 6，不满大冲击线')
  const customSprout = observeShocks(
    mkState(),
    { t: 'sprout', dominant: 'warm', level: 1, atMs: NOW },
    NOW,
    { sprout: { warm: { oxytocin: 26 } } },
  )
  assert.equal(customSprout.state.shape.bigShots.length, 1, '满强度 warm 记账')
  const half = observeShocks(
    mkState(),
    { t: 'sprout', dominant: 'warm', level: 0.5, atMs: NOW },
    NOW,
    { sprout: { warm: { oxytocin: 23 } } },
  )
  assert.equal(half.state.shape.bigShots.length, 0, '半强度缩量后不满线（23×0.5=11.5 < 大冲击线）')
  const unknownSprout = observeShocks(
    mkState(),
    { t: 'sprout', dominant: 'mystery', level: 1, atMs: NOW },
    NOW,
    { sprout: { warm: { oxytocin: 26 } } },
  )
  assert.equal(unknownSprout.state.shape.bigShots.length, 0, '未知 dominant 不认（核同款：认不出不折）')
})
