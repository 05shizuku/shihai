/**
 * emotion-channels.test.mjs —— 生命内核一期：7 通道 RGB 激素调色盘（核侧）
 *
 * 配对实现：lib/body-v2.mjs（通道状态/事件映射/回落/入读归一/迁移）。
 * 基线：既有 144 钉只涨不跌；本文件只钉新增机制，不动旧钉。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULTS_V2,
  EMOTION_CHANNELS,
  EMOTION_CHANNEL_DEFAULTS,
  tick,
  defaultStateV2,
  migrateStateV1toV2,
} from '../lib/body-v2.mjs'

const TZ = 480
const MIN = 60000
const NOW = Date.parse('2026-12-19T10:00:00+08:00')
const SEED = 7

function fresh(now = NOW) {
  return { ...defaultStateV2(now), atMs: now }
}

function step(prev, events, opts = {}) {
  const { atMs = NOW, minutes = 0, cfg = {}, daySeed = SEED } = opts
  return tick(prev, {
    nowMs: atMs + minutes * MIN,
    events,
    cfg,
    tzOffsetMinutes: TZ,
    daySeed,
  }).state
}

test('C-1 7 通道形状：6 个新通道 + 既有 energy，0–100 连续值，基线对齐 DEFAULTS_V2', () => {
  const st = defaultStateV2(NOW)
  assert.equal(EMOTION_CHANNELS.length, 6)
  for (const k of EMOTION_CHANNELS) {
    assert.equal(typeof st.channels[k], 'number')
    assert.ok(st.channels[k] >= 0 && st.channels[k] <= 100)
    assert.equal(st.channels[k], EMOTION_CHANNEL_DEFAULTS[k], `${k} 初值 = 基线`)
    assert.equal(st.channels[k], DEFAULTS_V2.emotion.channels[k].baseline, `${k} 态与配置同源`)
    assert.ok(DEFAULTS_V2.emotion.channels[k].halfLifeMin > 0)
  }
  assert.equal(typeof st.energy, 'number', '精力是第 7 通道（既有字段复用）')
  // 快慢档位：去甲最快 < 多巴胺 < 内啡肽 < 皮质醇 < 血清素 < 催产素（设计稿 §三）
  const hl = (k) => DEFAULTS_V2.emotion.channels[k].halfLifeMin
  assert.ok(hl('norepinephrine') < hl('dopamine'))
  assert.ok(hl('dopamine') < hl('endorphin'))
  assert.ok(hl('endorphin') < hl('cortisol'))
  assert.ok(hl('cortisol') < hl('serotonin'))
  assert.ok(hl('serotonin') < hl('oxytocin'))
  // 旧驱力保留（兼容层，不降级删除）
  for (const k of ['mood', 'anger', 'sadness', 'hunger', 'energy']) assert.equal(typeof st[k], 'number')
})

test('C-2 事件映射：praise→多巴胺+/催产素+；sad→皮质醇+/血清素-；meal→内啡肽+/血清素+；insult→去甲+/皮质醇+', () => {
  const base = fresh()
  const ch = (ev) => step(base, [ev]).channels

  const praise = ch({ t: 'praise' })
  assert.equal(praise.dopamine, base.channels.dopamine + 12)
  assert.equal(praise.oxytocin, base.channels.oxytocin + 6)
  assert.equal(praise.cortisol, base.channels.cortisol - 4)

  const sad = ch({ t: 'sad' })
  assert.equal(sad.cortisol, base.channels.cortisol + 10)
  assert.equal(sad.serotonin, base.channels.serotonin - 6)
  assert.equal(sad.dopamine, base.channels.dopamine - 4)

  const meal = ch({ t: 'meal', tier: 'full', label: '饭' })
  assert.equal(meal.endorphin, base.channels.endorphin + 8)
  assert.equal(meal.serotonin, base.channels.serotonin + 4)
  assert.equal(meal.cortisol, base.channels.cortisol - 3)

  const insult = ch({ t: 'insult' })
  assert.equal(insult.norepinephrine, base.channels.norepinephrine + 14)
  assert.equal(insult.cortisol, base.channels.cortisol + 10)

  // topup（加饭）与 sprout（按 dominant 细分、随 level 缩放）
  const topup = ch({ t: 'topup', amount: 20 })
  assert.equal(topup.endorphin, base.channels.endorphin + 5)
  assert.equal(topup.oxytocin, base.channels.oxytocin + 2)

  const sprout = ch({ t: 'sprout', dominant: 'curious', level: 0.5 })
  assert.equal(sprout.dopamine, base.channels.dopamine + 4)
  assert.equal(sprout.norepinephrine, base.channels.norepinephrine + 2)

  const tense = ch({ t: 'sprout', dominant: 'tense', level: 1 })
  assert.equal(tense.norepinephrine, base.channels.norepinephrine + 8)
  assert.equal(tense.cortisol, base.channels.cortisol + 6)

  // 增量钳在 0–100
  const topped = { ...base, channels: { ...base.channels, dopamine: 98 } }
  assert.equal(step(topped, [{ t: 'praise' }]).channels.dopamine, 100)
})

test('C-3 回落：偏离向常态基线指数回落，半存期照快慢档（不是归零）', () => {
  const start = { ...fresh(), channels: Object.fromEntries(EMOTION_CHANNELS.map((k) => [k, 100])) }
  const h1 = step(start, [], { minutes: 60 }).channels
  // 各通道基线不同、初值同为 100：比较「偏离还剩原偏离的几成」（归一后的衰减比）
  const dev = (k) => Math.abs(h1[k] - EMOTION_CHANNEL_DEFAULTS[k]) / (100 - EMOTION_CHANNEL_DEFAULTS[k])
  assert.ok(dev('norepinephrine') < dev('dopamine'), '去甲比多巴胺退得快')
  assert.ok(dev('dopamine') < dev('endorphin'), '多巴胺比内啡肽快')
  assert.ok(dev('endorphin') < dev('cortisol'), '内啡肽比皮质醇快')
  assert.ok(dev('cortisol') < dev('serotonin'), '皮质醇比血清素快')
  assert.ok(dev('serotonin') < dev('oxytocin'), '血清素比催产素快')

  // 多巴胺半存期 25 分钟：偏离恰好减半（向基线 45 靠，不是向 0）
  const d25 = step(start, [], { minutes: 25 }).channels.dopamine
  assert.ok(Math.abs(d25 - (45 + (100 - 45) / 2)) < 1e-6, `多巴胺 25 分钟偏离减半（实得 ${d25}）`)

  // 低于基线时同样向基线回升
  const lowStart = { ...fresh(), channels: { ...fresh().channels, dopamine: 0 } }
  const d25low = step(lowStart, [], { minutes: 25 }).channels.dopamine
  assert.ok(Math.abs(d25low - (45 + (0 - 45) / 2)) < 1e-6)

  // 12 小时后：多巴胺几乎回到基线；催产素（半存期 72h）还在高位——很慢
  const later = step(start, [], { minutes: 720 }).channels
  assert.ok(Math.abs(later.dopamine - 45) < 1e-3)
  assert.ok(later.oxytocin > 60, '催产素很慢，12 小时退不了多少')
})

test('C-4 配置开关与半存期可调：enabled=false 事件不加、时间不回落；halfLifeMin 覆盖生效', () => {
  const base = fresh()
  const off = { emotion: { enabled: false } }
  const offPraise = step(base, [{ t: 'praise' }], { cfg: off })
  assert.deepEqual(offPraise.channels, base.channels, '关掉后事件不动通道')

  const high = { ...base, atMs: NOW, channels: { ...base.channels, dopamine: 100 } }
  const offDecay = step(high, [], { minutes: 60, cfg: off })
  assert.equal(offDecay.channels.dopamine, 100, '关掉后时间不回落')

  const fast = { emotion: { channels: { dopamine: { halfLifeMin: 1 } } } }
  const fastDecay = step(high, [], { minutes: 60, cfg: fast }).channels.dopamine
  assert.ok(Math.abs(fastDecay - 45) < 1e-6, `半存期覆盖为 1 分钟后 60 分钟基本回基线（实得 ${fastDecay}）`)
})

test('C-5 兼容：旧五驱力/词汇/冲击不被情绪层改动（同拍 emotion on/off 逐位同）', () => {
  const events = [
    { t: 'praise' },
    { t: 'sad' },
    { t: 'insult' },
    { t: 'meal', tier: 'full', label: '饭' },
    { t: 'sprout', dominant: 'curious', level: 0.7 },
  ]
  const on = tick(fresh(), { nowMs: NOW, events, cfg: {}, tzOffsetMinutes: TZ, daySeed: SEED })
  const off = tick(fresh(), { nowMs: NOW, events, cfg: { emotion: { enabled: false } }, tzOffsetMinutes: TZ, daySeed: SEED })
  for (const ax of ['hunger', 'energy', 'mood', 'moodSpring', 'echoPos', 'echoNeg', 'anger', 'sadness', 'seq']) {
    assert.equal(on.state[ax], off.state[ax], `旧驱力 ${ax} 逐位不变`)
  }
  assert.deepEqual(on.utterances, off.utterances, '词汇输出逐位不变')
  assert.deepEqual(on.shocks, off.shocks, '冲击账逐位不变')
  assert.notEqual(JSON.stringify(on.state.channels), JSON.stringify(off.state.channels), '开时通道有变化')
  assert.deepEqual(off.state.channels, fresh().channels, '关时通道保持基线')
})

test('C-6 入读归一：旧 v2 state 无 channels 补基线；坏值/越界钳位；v1 迁移带基线通道', () => {
  const legacy = defaultStateV2(NOW)
  delete legacy.channels
  const r = step({ ...legacy, atMs: NOW }, [], { cfg: { emotion: { enabled: false } } })
  assert.deepEqual(r.channels, EMOTION_CHANNEL_DEFAULTS)

  const bad = {
    ...defaultStateV2(NOW),
    atMs: NOW,
    channels: { dopamine: 999, norepinephrine: -50, cortisol: 'x', serotonin: null },
  }
  const r2 = step(bad, [], { minutes: 1, cfg: { emotion: { enabled: false } } })
  assert.equal(r2.channels.dopamine, 100)
  assert.equal(r2.channels.norepinephrine, 0)
  assert.equal(r2.channels.cortisol, EMOTION_CHANNEL_DEFAULTS.cortisol)
  assert.equal(r2.channels.serotonin, EMOTION_CHANNEL_DEFAULTS.serotonin)
  assert.equal(r2.channels.endorphin, EMOTION_CHANNEL_DEFAULTS.endorphin)
  assert.equal(r2.channels.oxytocin, EMOTION_CHANNEL_DEFAULTS.oxytocin)

  const mig = migrateStateV1toV2({ hunger: 30, energy: 80, mood: 0 }, NOW, 5)
  assert.deepEqual(mig.channels, EMOTION_CHANNEL_DEFAULTS, 'v1 迁移不虚报底色，从基线起')
})
