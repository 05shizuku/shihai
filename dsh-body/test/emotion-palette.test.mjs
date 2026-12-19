/**
 * emotion-palette.test.mjs —— 生命内核一期：情绪底色翻译 + 注入段接线
 *
 * 配对实现：lib/emotion-palette.mjs（7 通道混合态 → 克制人话）
 *          ＋ lib/body.js renderBody（注入段「情绪底色」行，紧挨行为提示）。
 * 基线：既有 144 钉只涨不跌；本文件只钉新增翻译与注入，不动旧钉。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { EMOTION_CHANNEL_DEFAULTS, tick, defaultStateV2 } from '../lib/body-v2.mjs'
import {
  ALL_CHANNELS,
  TONE_TEMPLATES,
  TONE_FALLBACK,
  channelSnapshot,
  channelLevels,
  emotionTone,
} from '../lib/emotion-palette.mjs'
import { renderBody } from '../lib/body.js'

const TZ = 480
const MIN = 60000
const NOW = Date.parse('2026-12-19T10:00:00+08:00')
const SEED = 7

function fresh(now = NOW) {
  return { ...defaultStateV2(now), atMs: now }
}

function step(prev, events, minutes = 0) {
  return tick(prev, {
    nowMs: prev.atMs + minutes * MIN,
    events,
    cfg: {},
    tzOffsetMinutes: TZ,
    daySeed: SEED,
  }).state
}

test('T-1 情绪底色翻译：设计稿两组原例逐字命中（矛盾并存，不压单标签）', () => {
  const st = (ch, extra = {}) => ({
    ...defaultStateV2(NOW),
    channels: { ...EMOTION_CHANNEL_DEFAULTS, ...ch },
    ...extra,
  })
  const a = emotionTone(st({ oxytocin: 85, cortisol: 75, norepinephrine: 70 }))
  assert.equal(a, '又急又气又心疼，嘴硬心软')
  assert.ok(a.includes('气') && a.includes('心疼'), '矛盾情绪并存：气与心疼同句')
  assert.ok(!/当前情绪/.test(a), '不是单标签')

  const b = emotionTone(st({ serotonin: 25, dopamine: 60 }))
  assert.equal(b, '本来有点蔫，被逗笑了一下')
  assert.ok(b.includes('蔫') && b.includes('逗笑'), '低血清素 + 升高的多巴胺同句并存')

  // 相对基线偏离也认：多巴胺从 45 升到 60（半存期短，看「突然升高」）
  const lv = channelLevels(st({ dopamine: 60 }))
  assert.equal(lv.dopamine, 'high')
  // 慢通道看绝对水平：血清素 25 即使没有大偏离也是 low
  assert.equal(channelLevels(st({ serotonin: 25 })).serotonin, 'low')
})

test('T-2 模板池自检：每条都无数字、无单标签句式；全中段走兜底，无 channels 返回空串', () => {
  for (const t of TONE_TEMPLATES) {
    assert.ok(t.text.length >= 6, `模板句够长：${t.text}`)
    assert.ok(!/[0-9０-９]/.test(t.text), `模板不含数字：${t.text}`)
    assert.ok(!/当前情绪\s*=/.test(t.text), `模板不是「当前情绪=」单标签：${t.text}`)
    assert.ok(Object.keys(t.when).length >= 1)
  }
  assert.ok(!/[0-9０-９]/.test(TONE_FALLBACK))

  const calm = {
    ...defaultStateV2(NOW),
    energy: 70,
    channels: { dopamine: 45, norepinephrine: 30, cortisol: 20, endorphin: 35, serotonin: 55, oxytocin: 30 },
  }
  assert.equal(emotionTone(calm), TONE_FALLBACK)
  assert.equal(emotionTone({ mood: 5, anger: 0, sadness: 0 }), '', 'v1 无 channels → 不凭空造底色')
  assert.equal(emotionTone({ ...defaultStateV2(NOW), channels: null }), '')
  assert.equal(emotionTone(null), '')
})

test('T-3 注入段：renderBody「情绪底色」行紧挨行为提示，不报数字；v1 旧状态不添行', () => {
  const st = {
    ...defaultStateV2(NOW),
    hunger: 30,
    energy: 78,
    mood: 5,
    anger: 0,
    sadness: 0,
    channels: { ...EMOTION_CHANNEL_DEFAULTS, oxytocin: 85, cortisol: 75, norepinephrine: 70 },
  }
  const text = renderBody(st, NOW, {})
  assert.ok(text.includes('\n· 情绪底色：又急又气又心疼，嘴硬心软\n'))
  assert.ok(!/[0-9０-９]/.test(text), '整段注入文本无阿拉伯数字')
  assert.ok(text.indexOf('情绪底色') < text.indexOf('（这些是感觉'), '在兜底句之前')

  // 行为提示仍在，且情绪底色排在提示之前（相邻）
  const low = renderBody({ ...st, mood: -10 }, NOW, {})
  assert.ok(low.includes('情绪底色'))
  assert.ok(low.includes('（今天情绪低落，说话短一点，别强行元气）'))
  assert.ok(low.indexOf('情绪底色') < low.indexOf('（今天情绪低落'))

  // 旧 v1 状态没有 channels：不添行、文本照旧
  const v1 = renderBody({ hunger: 30, energy: 78, mood: 5, anger: 0, sadness: 0 }, NOW, {})
  assert.ok(!v1.includes('情绪底色'))
})

test('T-4 端到端：事件改变通道 → 底色跟着变；通道值可供将来门控消费', () => {
  let st = fresh()
  st = step(st, [{ t: 'praise' }, { t: 'praise' }])
  assert.equal(st.channels.dopamine, 45 + 24)
  assert.ok(renderBody(st, NOW, {}).includes('· 情绪底色：'))

  const beforeCortisol = st.channels.cortisol
  st = step(st, [{ t: 'sad' }])
  assert.equal(st.channels.cortisol, beforeCortisol + 10)
  assert.equal(st.channels.serotonin, 55 - 6)

  // 供将来注意门控消费的只读面：7 通道快照 + 分级
  const snap = channelSnapshot(st)
  assert.equal(Object.keys(snap).length, 7)
  assert.equal(snap.energy, st.energy)
  const levels = channelLevels(st)
  assert.deepEqual(Object.keys(levels).sort(), ALL_CHANNELS.slice().sort())
  for (const k of ALL_CHANNELS) assert.ok(['high', 'mid', 'low'].includes(levels[k]))
  // 通道持久化在 state 里（重启后可从 state.json 读到）
  assert.equal(typeof st.channels.serotonin, 'number')
})
