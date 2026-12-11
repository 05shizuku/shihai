/**
 * v2-vocab.test.mjs —— 身体 v2 V2-4 · 词汇出口钉（身体 v2 V2-4 批，2026-12-01 落钉）
 * 落盘标记：与 lib/v2-vocab.mjs 配对（API=rowsFromUtterances/renderFastLines/V2_STATE_KIND）
 *
 * 钉位（任务验收钉 + 设计稿 §7/§11 V2-4 行 + V2-1 报告 §7 遗留三件）：
 *   W-1 出口行形状：核 utterances → body-events 行（显式 kind:'state' + bucket 审计位；
 *       事件句四 kind 原样；未知/空话/数字脏文本按出口口径丢弃或洗涤）
 *   W-2 Q6 日帽 6 跨天重置：首日七桶需求只出六句（goodMood 被帽挡），次日计数器归零重开
 *   W-3 想念句限幅独立（遗留口径③钉字面化）：silence 日限 2 独立生效、不占 Q6 日帽 6、
 *       出口不重套帽（8 行全透传）、次日配额重置
 *   W-4 状态句零阿拉伯数字复验：VOCAB_BUCKETS 全池 + 出口洗涤（C0-10 出口统一洗双保险）
 *   W-5 遗留口径①钉字面化：echo 无冲击回摆——事件响应（echo 库）单调衰减无过冲，
 *       回摆语义由弹簧对噪声/初始位移的欠阻尼响应承担（C0-6 ①已钉弹簧面）
 *   W-6 遗留口径②钉字面化：C0-6 周期窗 6-10h vs 拍板 κ=0.15 的 ≈18h——按拍板执行，
 *       实测自振周期贴解析值 T=2π/√(κ−(γ/2)²)≈18.2h（在 6-10h 字面窗外，口径注记在案）
 *   W-7 'state' 不进情绪流（协议层防自指，C0-5 / §11 V2-4 行）：core/emotion.js
 *       FAST_TO_EMOTION 无 'state' 映射 → recognizeEmotion 返回 null；core/fast.js
 *       normFastEvent 未知 kind → 'other'；FAST_KINDS 不含 'state'（core/ 零触碰的行为复核）
 *   W-8 快层消费路径：rows → renderFastLines 直通 v1 renderFastSection 语义
 *       （【刚刚】头、TTL、maxLines、maxChars 整行回退、最新在前、零数字）
 *
 * 隐私：全部合成文本与合成时刻，随仓公开，无真昵称/号码/聊天原文。
 * 运行：node --test test/v2-vocab.test.mjs
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defaultStateV2, tick, VOCAB_BUCKETS } from '../lib/body-v2.mjs'
import { V2_STATE_KIND, renderFastLines, rowsFromUtterances } from '../lib/v2-vocab.mjs'
import { FAST_TO_EMOTION, recognizeEmotion } from '../../core/emotion.js'
import { FAST_KINDS, normFastEvent } from '../../core/fast.js'

const here = dirname(fileURLToPath(import.meta.url))
const TZ = 480
const MIN = 60000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const T0 = Date.parse('2026-12-01T00:00:00+08:00')

// ───────────────────────── 七桶齐触发的饱和场（V2-1 Q6 钉同款：σ 全零 + 特征钉死 + 手摆历史环） ─────────────────────────

const SATURATE_CFG = {
  traits: {
    appetite: { mu: 0.85, spread: 0, lo: 0.85, hi: 1.15 }, // <0.92：胃口不振必触发
    resilience: { mu: 1, spread: 0, lo: 0.8, hi: 1.2 },
    sociability: { mu: 1, spread: 0, lo: 0.7, hi: 1.3 },
    sensitivity: { mu: 1, spread: 0, lo: 0.85, hi: 1.15 },
    moodBase: { mu: 5, spread: 0, lo: -8, hi: 10 }, // >2：状态好桶可触发
  },
  hunger: { theta: 0, sigma: 0 },
  energy: { theta: 0, sigma: 0, workPerHour: 0, restPerHour: 0, sleepRecoverPerHour: 0 },
  mood: { kappa: 0, gamma: 0, sigma: 0 },
  anger: { theta: 0, sigma: 0 },
  sadness: { theta: 0, sigma: 0 },
  vocab: { minIntervalMin: 0 }, // 本批钉只考日帽/配额，不考 90 分钟间隔
}

/** 饱和态手摆：hunger 40（20 分钟爬 ≥8）、energy 74（10 分钟升 ≥6 且 <75 午后谷）、anger 30、sadness 25、mood 30 */
function saturateState(at) {
  return {
    ...defaultStateV2(at - MIN),
    hunger: 40,
    energy: 74,
    anger: 30,
    sadness: 25,
    moodSpring: 30,
    histH: [{ t: at - MIN - 20 * MIN, v: 30 }, { t: at - MIN - 5 * MIN, v: 36 }],
    histE: [{ t: at - MIN - 10 * MIN, v: 67 }],
  }
}

/** σ 全零的干净测量场（W-5/W-6 用；moodBase 0 → 弹簧 target 0） */
const FROZEN = {
  traits: {
    appetite: { mu: 1, spread: 0, lo: 0.85, hi: 1.15 },
    resilience: { mu: 1, spread: 0, lo: 0.8, hi: 1.2 },
    sociability: { mu: 1, spread: 0, lo: 0.7, hi: 1.3 },
    sensitivity: { mu: 1, spread: 0, lo: 0.85, hi: 1.15 },
    moodBase: { mu: 0, spread: 0, lo: -8, hi: 10 },
  },
  hunger: { theta: 0, sigma: 0 },
  energy: { theta: 0, sigma: 0, workPerHour: 0, restPerHour: 0, sleepRecoverPerHour: 0 },
  mood: { sigma: 0 },
  anger: { theta: 0, sigma: 0 },
  sadness: { theta: 0, sigma: 0 },
}

// ───────────────────────── W-1 出口行形状 ─────────────────────────

test('W-1 出口行形状：显式 kind=state + bucket 审计位；事件句原样；未知/空话不发', () => {
  const at = T0 + 13 * HOUR + 30 * MIN
  const utterances = [
    { kind: 'state', text: '今天胃口不太好', at, bucket: 'poorAppetite' },
    { kind: 'state', text: '有点想她了', at: at + MIN, bucket: 'missing' },
    { kind: 'meal', text: '吃过中饭了，胃里踏实一点', at: at + 2 * MIN },
    { kind: 'topup', text: '他往锅里添了饭，肚子一下子暖了', at: at + 3 * MIN },
    { kind: 'threshold', text: '饿到有点发慌了', at: at + 4 * MIN },
    { kind: 'mood', text: '心头一动', at: at + 5 * MIN }, // v2 核不发 kind:'mood'——防御性丢弃面
    { kind: 'nonsense', text: '外来的', at: at + 6 * MIN },
    { kind: 'state', text: '', at: at + 7 * MIN, bucket: 'x' }, // 空话不发（宁缺不空话）
    { kind: 'state', text: '丢了', at: 0, bucket: 'x' }, // 时刻不真不发
    { kind: 'state', text: '加班餐9点吃', at: at + 8 * MIN, bucket: 'x' }, // 脏文本：出口统一洗
  ]
  const rows = rowsFromUtterances(utterances)
  assert.deepEqual(
    rows.map((r) => [r.kind, r.text]),
    [
      [V2_STATE_KIND, '今天胃口不太好'],
      [V2_STATE_KIND, '有点想她了'],
      ['meal', '吃过中饭了，胃里踏实一点'],
      ['topup', '他往锅里添了饭，肚子一下子暖了'],
      ['threshold', '饿到有点发慌了'],
      [V2_STATE_KIND, '加班餐点吃'], // 9 被出口洗涤（C0-10：藏的是她看自己的眼睛）
    ],
    'state 显式 kind；事件句四 kind 原样；mood/未知/空话/零时刻不发',
  )
  assert.deepEqual(rows[0].detail, { bucket: 'poorAppetite' }, 'bucket 留审计位（想念句限幅口径靠它验）')
  assert.deepEqual(rows[1].detail, { bucket: 'missing' })
  assert.ok(!('detail' in rows[2]), '事件句不带 bucket 位')
  for (const r of rows) {
    assert.equal(r.source, 'dsh-body')
    assert.ok(!/[0-9０-９]/.test(r.text), `出口行零数字：${r.text}`)
  }
  // 纯函数：不改入参
  const before = JSON.stringify(utterances)
  rowsFromUtterances(utterances)
  assert.equal(JSON.stringify(utterances), before)
  assert.deepEqual(rowsFromUtterances(null), [])
  assert.deepEqual(rowsFromUtterances('x'), [])
})

test('W-1b threshold 的 what 透传：utterance.what → 落盘行 detail:{what}（2026-12-10，plan 2B.1 配套）', () => {
  const at = T0 + 14 * HOUR
  // 核侧新形状：threshold 带 what（hunger/energy 两族，body-v2.mjs emitThreshold 透传）
  const utterances = [
    { kind: 'threshold', text: '困得撑不住了', at, what: 'energy' },
    { kind: 'threshold', text: '饿到有点发慌了', at: at + MIN, what: 'hunger' },
    { kind: 'meal', text: '吃过中饭了，胃里踏实一点', at: at + 2 * MIN }, // 事件句不带 what → 零变化
    { kind: 'threshold', text: '旧形状兜底', at: at + 3 * MIN }, // 不带 what 的 threshold（兼容面）→ 无 detail
  ]
  const rows = rowsFromUtterances(utterances)
  assert.equal(rows.length, 4)
  assert.deepEqual(rows[0].detail, { what: 'energy' }, 'energy 越线行带 what（remember 困族靠它认）')
  assert.deepEqual(rows[1].detail, { what: 'hunger' }, 'hunger 越线行带 what')
  assert.ok(!('detail' in rows[2]), 'meal 行不带 detail（零变化）')
  assert.ok(!('detail' in rows[3]), '不带 what 的 threshold 行不加空 detail（宁缺不造）')
  // 与 v1 noteEvent 行形状对齐：detail.what 是 remember 侧 deriveStandingBodyStates 的唯一认法
  assert.equal(rows[0].source, 'dsh-body')
})

// ───────────────────────── W-2 Q6 日帽跨天重置 ─────────────────────────

test('W-2 词汇日帽 6 跨天重置：首日七桶需求只出六句，次日计数器归零重开', () => {
  const at1 = T0 + 13 * HOUR + 30 * MIN
  const r1 = tick(saturateState(at1 - MIN), { nowMs: at1, events: [], cfg: SATURATE_CFG, tzOffsetMinutes: TZ })
  const s1 = r1.state
  const day1 = r1.utterances.filter((u) => u.kind === 'state')
  assert.equal(day1.length, 6, `七桶需求只出六句（实测 ${day1.length}）`)
  assert.equal(s1.stateEmitCountToday, 6, '首日贴帽')
  assert.ok(!day1.some((u) => u.bucket === 'goodMood'), '桶序末位的 goodMood 被日帽挡下')
  // 跨天：历史环重新手摆（新的一天有新的「阵」），日滚转重置全部当日口径
  const at2 = T0 + DAY + 13 * HOUR + 30 * MIN
  const s1b = { ...s1, histH: [{ t: at2 - MIN - 20 * MIN, v: 30 }, { t: at2 - MIN - 5 * MIN, v: 36 }], histE: [{ t: at2 - MIN - 10 * MIN, v: 67 }] }
  const r2 = tick(s1b, { nowMs: at2, events: [], cfg: SATURATE_CFG, tzOffsetMinutes: TZ })
  const day2 = r2.utterances.filter((u) => u.kind === 'state')
  assert.equal(r2.state.dayKey !== s1.dayKey, true, '跨天在案')
  assert.equal(day2.length, 6, `次日日帽重开再出六句（实测 ${day2.length}）`)
  assert.equal(r2.state.stateEmitCountToday, 6, '次日计数器从 0 重开（跨天重置钉）')
  // 两天的句子池：24h 不复用冷却到期 → 变体照常可出（非死锁）
  assert.ok(day2.every((u) => !/[0-9０-９]/.test(u.text)))
})

// ───────────────────────── W-3 想念句限幅独立（遗留口径③） ─────────────────────────

test('W-3 想念句不占 Q6 日帽（口径③）：silence 日限 2 独立生效、出口不重套帽、次日配额重置', () => {
  // 首日 12:00 先把七桶的六句吃满
  const at1 = T0 + 12 * HOUR
  let st = tick(saturateState(at1 - MIN), { nowMs: at1, events: [], cfg: SATURATE_CFG, tzOffsetMinutes: TZ }).state
  assert.equal(st.stateEmitCountToday, 6, '前置：状态句日帽已吃满 6')
  // 同日 12:05 连喂三声长沉默：想念句只出两句（silence 日限 2，事件层限幅），且不占状态句帽
  const at2 = at1 + 5 * MIN
  const r2 = tick(st, { nowMs: at2, events: [{ t: 'silence' }, { t: 'silence' }, { t: 'silence' }], cfg: SATURATE_CFG, tzOffsetMinutes: TZ })
  st = r2.state
  const missing = r2.utterances.filter((u) => u.bucket === 'missing')
  assert.deepEqual(missing.map((u) => u.text), ['有点想她了', '有点想她了'], 'Q4 拍板文案 + 长沉默日限 2（第三声静默）')
  assert.equal(st.stateEmitCountToday, 6, '想念句不占 Q6 日帽（口径③钉字面：状态句计数原样 6）')
  assert.equal(st.silenceCountToday, 2, '事件层限幅的计数器独立在案')
  // 出口不重套帽：6 句饱和 + 2 句想念 = 8 行全透传（出口只洗不裁，§7.3 三层节流单源在核）
  const rows = rowsFromUtterances(r2.utterances)
  assert.equal(rows.length, 2)
  assert.equal(rows.filter((r) => r.detail?.bucket === 'missing').length, 2, '出口按 bucket 透传想念句，不重套日帽')
  // 次日配额重置：长沉默日限重新起算
  const at3 = T0 + DAY + 12 * HOUR
  const r3 = tick(st, { nowMs: at3, events: [{ t: 'silence' }, { t: 'silence' }, { t: 'silence' }], cfg: SATURATE_CFG, tzOffsetMinutes: TZ })
  const missing3 = r3.utterances.filter((u) => u.bucket === 'missing')
  assert.equal(missing3.length, 2, '想念句次日配额重置（再出两句，第三声仍被日限挡）')
  assert.equal(r3.state.silenceCountToday, 2)
})

// ───────────────────────── W-4 零阿拉伯数字复验（C0-10） ─────────────────────────

test('W-4 状态句零阿拉伯数字复验：VOCAB_BUCKETS 全池 + 出口洗涤 + 端到端链', () => {
  for (const [bucket, pool] of Object.entries(VOCAB_BUCKETS)) {
    for (const t of pool) assert.ok(!/[0-9０-９]/.test(t), `桶 ${bucket} 出现数字：${t}`)
  }
  // 出口洗涤双保险：脏文本进 → 零数字出（v1 stripDigits 口径继承）
  const dirty = rowsFromUtterances([
    { kind: 'state', text: '第3次了，饿到70了', at: T0 + 1 },
    { kind: 'meal', text: '吃过午饭了（12点30）', at: T0 + 2 },
    { kind: 'state', text: '全角７也在洗的面上', at: T0 + 3 },
  ])
  for (const r of dirty) assert.ok(!/[0-9０-９]/.test(r.text), `出口未洗净：${r.text}`)
  // 端到端：核 tick 产出 → 出口 → 快层渲染，全链零数字
  const at = T0 + 13 * HOUR + 30 * MIN
  const r = tick(saturateState(at - MIN), { nowMs: at, events: [], cfg: SATURATE_CFG, tzOffsetMinutes: TZ })
  const section = renderFastLines(rowsFromUtterances(r.utterances), { now: at + MIN, ttlMinutes: 120, maxLines: 5, maxChars: 300 })
  assert.ok(!/[0-9０-９]/.test(section), `快层段零数字：${section}`)
})

// ───────────────────────── W-5 遗留口径①：echo 无冲击回摆 ─────────────────────────

test('W-5 口径①：事件响应（echo 库）单调衰减无回摆——回摆语义由弹簧承担', () => {
  const at = T0 + 14 * HOUR
  let st = defaultStateV2(at - MIN)
  const r0 = tick(st, { nowMs: at, events: [{ t: 'sprout', dominant: 'warm', level: 1 }], cfg: FROZEN, tzOffsetMinutes: TZ })
  st = r0.state
  const peak = st.mood
  assert.ok(peak > 0.5, `事件推动 mood（实测 ${peak}）`)
  // 之后 12 小时：σ=0、target=0、弹簧零位静止——mood = echoPos 纯指数衰减，逐拍不升（无过冲）
  let prev = peak
  for (let m = 1; m <= 12 * 60; m++) {
    const r = tick(st, { nowMs: at + m * MIN, events: [], cfg: FROZEN, tzOffsetMinutes: TZ })
    st = r.state
    assert.ok(st.mood <= prev + 1e-12, `事件库响应单调衰减，第 ${m} 分钟出现回摆 ${prev} → ${st.mood}（口径①：回摆由弹簧噪声承担，事件库不背）`)
    prev = st.mood
  }
  // 对照面（不重钉，只指路）：弹簧对初始位移的欠阻尼过冲回摆已由 V2-1 C0-6 ① 钉死
  // （body-v2.test.mjs「C0-6 mood 有惯性有动量」① 段：初始位移 20 → 越过目标到负区）。
})

// ───────────────────────── W-6 遗留口径②：C0-6 周期窗 6-10h vs 拍板 ≈18h ─────────────────────────

test('W-6 口径②：自振周期按拍板 κ=0.15/γ=0.35 执行 ≈18.2h（在 C0-6 字面窗 6-10h 外，口径注记在案）', () => {
  // 解析口径：T = 2π/√(κ−(γ/2)²)；κ=0.15、γ=0.35 → ω_d≈0.34551/h → T≈18.18h
  const kappa = 0.15
  const gamma = 0.35
  const omegaD = Math.sqrt(kappa - (gamma / 2) ** 2)
  const tAnalytic = (2 * Math.PI) / omegaD
  assert.ok(tAnalytic > 18 && tAnalytic < 18.4, `解析周期 ≈18.2h（实测 ${tAnalytic.toFixed(3)}h）`)
  assert.ok(tAnalytic > 10, '拍板参数的周期在 C0-6 字面窗（6–10h）之外——按 §10.1 拍板执行，C0-6 验收取不依赖周期窗的部分（口径②注记）')
  // 行为实测：σ=0、初始位移 20、target 0，1 分钟拍跑 48h，按 mood 符号翻转测周期
  let st = { ...defaultStateV2(T0), moodSpring: 20 }
  const frames = []
  for (let m = 1; m <= 48 * 60; m++) {
    const r = tick(st, { nowMs: T0 + m * MIN, events: [], cfg: FROZEN, tzOffsetMinutes: TZ })
    st = r.state
    frames.push(st.mood)
  }
  const crossings = []
  for (let i = 1; i < frames.length && crossings.length < 3; i++) {
    if (frames[i - 1] > 0 !== frames[i] > 0 && frames[i] !== frames[i - 1]) crossings.push(i + 1) // 分钟序
  }
  assert.ok(crossings.length >= 3, `48h 内应有 ≥3 次过零（实测 ${crossings.length}）`)
  const periodMin = crossings[2] - crossings[0] // 同向过零间隔 = 一个整周期
  const periodH = periodMin / 60
  assert.ok(periodH > 17 && periodH < 19.5, `实测自振周期 ${periodH.toFixed(2)}h 应贴解析值 18.18h（±0.7h，欧拉 1 分钟拍误差内）`)
  assert.ok(periodH > 10, `实测周期在 6-10h 字面窗外（口径②：按拍板执行，不回改 κ）`)
})

// ───────────────────────── W-7 'state' 不进情绪流（协议层防自指） ─────────────────────────

test("W-7 协议复核：FAST_TO_EMOTION 无 'state' → recognizeEmotion null；normFastEvent 未知 kind → 'other'", () => {
  // core/ 零触碰的行为复核：身体 v2 的显式 kind:'state' 行，到识海侧的归宿是「不折情绪」
  assert.ok(!('state' in FAST_TO_EMOTION), "FAST_TO_EMOTION 无 'state' 映射（C0-5 协议层防自指）")
  assert.equal(recognizeEmotion({ source: 'fast', kind: V2_STATE_KIND, text: '今天胃口不太好' }), null, "'state' 行认不出情绪 → 不折（防自指）")
  const normed = normFastEvent({ at: T0 + 1, kind: V2_STATE_KIND, text: '有点想她了', source: 'dsh-body' })
  assert.ok(normed, 'state 行照常进快层账（【刚刚】段可见，§7.4 注入面）')
  assert.equal(normed.kind, 'other', "remember 侧未知 kind 归 'other'（§7.4 的「复用 other 归类」面）")
  assert.ok(!FAST_KINDS.includes('state'), "FAST_KINDS 不扩 'state'（core/ 零触碰；body 账面显式、快层归 other）")
  // 正对照：事件句 kind 仍在 FAST_TO_EMOTION（v1 面原样）
  assert.ok(FAST_TO_EMOTION.meal && FAST_TO_EMOTION.topup && FAST_TO_EMOTION.missed && FAST_TO_EMOTION.threshold)
  // 身体出口产 'state' 行的形状（W-1 已钉）与协议面的对接：source='dsh-body' + kind='state'
  const row = rowsFromUtterances([{ kind: 'state', text: '莫名有点烦', at: T0 + 1, bucket: 'inexplicable' }])[0]
  assert.equal(recognizeEmotion({ source: 'fast', kind: row.kind, text: row.text }), null, '出口行喂进识海情绪引擎 → null（端到端防自指）')
})

// ───────────────────────── W-8 快层消费路径（限幅承 v1） ─────────────────────────

test('W-8 快层消费路径：【刚刚】渲染承 v1 语义——TTL/maxLines/maxChars 整行回退/最新在前', () => {
  const at = T0 + 13 * HOUR + 30 * MIN
  const texts = [
    '胃里一阵一阵地翻腾',
    '眼皮有点沉',
    '心里有点空',
    '莫名有点烦',
    '今天胃口不太好',
    '困意从背后漫上来',
    '说不出的舒坦',
    '饿意冒上来了',
  ]
  const utterances = texts.map((text, i) => ({ kind: 'state', text, at: at + i * MIN, bucket: 'x' }))
  const rows = rowsFromUtterances(utterances)
  assert.equal(rows.length, 8)
  // maxLines：8 行只取最新 5 行，最新的在前
  const sec = renderFastLines(rows, { now: at + 8 * MIN, ttlMinutes: 120, maxLines: 5, maxChars: 300 })
  assert.ok(sec.startsWith('【刚刚】'))
  const lines = sec.split('\n').slice(1)
  assert.equal(lines.length, 5, `maxLines 限幅（实测 ${lines.length}）`)
  assert.ok(lines[0].includes('饿意冒上来了'), '最新在前')
  assert.ok(!lines.some((l) => l.includes('胃里一阵一阵地翻腾')), '最老的行被 maxLines 裁掉')
  // TTL：老行出窗
  const stale = renderFastLines([{ at: at - 3 * HOUR, text: '早就说过的话' }], { now: at + 8 * MIN, ttlMinutes: 120, maxLines: 5, maxChars: 300 })
  assert.equal(stale, '', 'TTL 外的行不进段')
  // maxChars：超预算按整行回退（不留半截行），尾部 …
  const tiny = renderFastLines(rows.slice(0, 3), { now: at + 8 * MIN, ttlMinutes: 120, maxLines: 5, maxChars: 40 })
  assert.ok(tiny.startsWith('【刚刚】'))
  assert.ok(tiny.length <= 40, `maxChars 封顶（实测 ${tiny.length}）`)
  assert.ok(tiny.endsWith('…'))
  const bodyLines = tiny.slice(4).split('\n').filter((l) => l.trim())
  for (const l of bodyLines) assert.ok(l.endsWith('…') || l.startsWith('·'), `整行回退不留半截：${l}`)
  // 零数字：渲染面（含 relWords 相对时间词）全程无数字
  assert.ok(!/[0-9０-９]/.test(sec) && !/[0-9０-９]/.test(tiny))
})
