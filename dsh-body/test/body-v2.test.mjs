/**
 * body-v2.test.mjs —— 身体 v2 V2-1 · 重放钉（身体 v2 V2-1 批，2026-11-30 设计、12-01 落钉）
 * 落盘标记：重派实例 R2 收口版（本文件与 lib/body-v2.mjs 配对；API=tick/DEFAULTS_V2）
 *
 * 钉位（任务验收钉 + 设计稿 §8.4 附加钉）：
 *   R-1 同四元组两次跑 30 天逐位相同（C0-1）
 *   R-2 换日种子饿峰过 70 时刻跨 ≥3 小时档 + 两天曲线存在非零差段（C0-2，不是定时器）
 *   R-3 连打 30 天五驱力不越界（C0-3；含动量/记忆库钳位）
 *   R-4 import 面零 DSH 依赖、核内随机源/时钟禁用（C0-8）
 *   R-5 正事件半存期 ≥4h、负 2-3h（Q3 拍板的不对称韧性）
 *   Q7 sprout tense/restless 强度门槛：level<0.6 不进 anger
 *   Q4 长沉默文案「有点想她了」+ 日限 2 次
 *   Q6 状态句全局日帽 6（§7.3 三层节流之上限钉）
 *   Q8 深夜因子：23:00–01:00 负向冲击 ×1.2
 *   Q9 状态句「莫名」只在没有归因时说（§7.2 无归因诚实）
 *   C0-10 全部词汇零阿拉伯数字（含数字餐名入口）
 *   §5.4 三重钳位（单事件 18 / 日净变幅 45 / 动量 12）
 *   §8.4 附加：事件序敏感 / 崩溃续跑逐位 / 补算粗化容差 / 今天层零状态重算 / v1 入读迁移
 *
 * 运行：node --test test/body-v2.test.mjs（dsh-body 全套件的一路；v1 的 59 基线照跑零回归）
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tick, defaultStateV2, traitsForDay, daySeedOf, VOCAB_BUCKETS } from '../lib/body-v2.mjs'

const TZ = 480
const MIN = 60000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const T0 = Date.parse('2026-12-01T00:00:00+08:00')

// ───────────────────────── 合成场景（确定性，无随机：三餐/漏餐/加饭/sprout/长沉默/干活信号） ─────────────────────────

function buildScenario(days) {
  const byMin = new Map()
  const push = (ms, ev) => {
    const k = Math.floor((ms - T0) / MIN)
    if (k < 0 || k >= days * 24 * 60) return
    if (!byMin.has(k)) byMin.set(k, [])
    byMin.get(k).push(ev)
  }
  for (let d = 0; d < days; d++) {
    const ds = T0 + d * DAY
    const missAll = d % 9 === 5 // 每 9 天有一天只吃上早饭
    const missDinner = !missAll && d % 4 === 3 // 每 4 天有一天错过晚饭
    const plan = missAll
      ? [['breakfast', 'full']]
      : [['breakfast', 'full'], ['lunch', d % 3 === 0 ? 'feast' : 'full'], ['dinner', 'light']]
    for (const [id, tier] of plan) {
      const h = id === 'breakfast' ? 8 : id === 'lunch' ? 11 : 17
      const label = id === 'breakfast' ? '早饭' : id === 'lunch' ? '午饭' : '晚饭'
      push(ds + (h * 60 + 35) * MIN, { t: 'meal', id, tier, label })
    }
    if (missAll) {
      push(ds + (12 * 60 + 35) * MIN, { t: 'missed', labels: ['午饭'] })
      push(ds + (18 * 60 + 35) * MIN, { t: 'missed', labels: ['晚饭'] })
    }
    if (missDinner) push(ds + (18 * 60 + 35) * MIN, { t: 'missed', labels: ['晚饭'] })
    if (d % 3 === 1) push(ds + 15 * HOUR, { t: 'topup', amount: 20 })
    if (d % 3 === 0) push(ds + 10 * HOUR, { t: 'sprout', dominant: 'curious', level: 0.6 })
    if (d % 5 === 2) push(ds + 20 * HOUR, { t: 'sprout', dominant: 'warm', level: 0.8 })
    if (d % 7 === 3) push(ds + (21 * 60 + 30) * MIN, { t: 'sprout', dominant: 'pleased', level: 0.7 })
    if (d % 7 === 5) push(ds + 16 * HOUR, { t: 'sprout', dominant: 'tense', level: 0.7 })
    if (d === 11) push(ds + (23 * 60 + 30) * MIN, { t: 'sprout', dominant: 'lonely', level: 0.8 })
    if (d === 20) push(ds + 13 * HOUR, { t: 'sprout', dominant: 'down', level: 0.6 })
    if (d === 4 || d === 18) push(ds + 15 * HOUR, { t: 'silence' })
    for (let h = 9; h <= 18; h++) push(ds + h * HOUR, { t: 'activity' })
  }
  return byMin
}

/** 跑一个四元组：状态快照 + 归一事件流 + 日种子 + 拍距（§8.5 重放权威口径） */
function runQuad(days, opts = {}) {
  const { cfg = {}, seed = null, startState = null, stepMin = 1, scen = null } = opts
  const source = scen || buildScenario(days)
  const totalMin = days * 24 * 60
  const minuteArr = new Array(totalMin)
  for (const [k, evs] of source) if (k < totalMin) minuteArr[k] = evs
  let st = startState || defaultStateV2(T0)
  const frames = []
  const utterances = []
  const shocks = []
  const steps = Math.floor(totalMin / stepMin)
  for (let m = 0; m < steps; m++) {
    const from = m * stepMin
    const to = from + stepMin
    const evs = []
    for (let k = from; k < to && k < totalMin; k++) if (minuteArr[k]) evs.push(...minuteArr[k])
    const input = { nowMs: T0 + to * MIN, events: evs, cfg, tzOffsetMinutes: TZ }
    if (seed != null) input.daySeed = seed
    const r = tick(st, input)
    st = r.state
    for (const u of r.utterances) utterances.push({ ...u, minute: to })
    for (const x of r.shocks) shocks.push({ ...x, minute: to })
    frames.push([st.hunger, st.energy, st.mood, st.anger, st.sadness, st.seq, st.moodV, st.echoPos, st.echoNeg])
  }
  return { frames, utterances, shocks, state: st }
}

function crossingHours(frames, stepMin = 1) {
  const hours = new Set()
  let prev = null
  frames.forEach((f, i) => {
    if (prev != null && prev < 70 && f[0] >= 70) hours.add(Math.floor(((i + 1) * stepMin) / 60))
    prev = f[0]
  })
  return hours
}

// ───────────────────────── R 系重放钉 ─────────────────────────

test('R-1 同四元组两次跑 30 天逐位相同（C0-1）', () => {
  const a = runQuad(30)
  const b = runQuad(30)
  assert.equal(a.frames.length, 30 * 24 * 60)
  assert.equal(JSON.stringify(a.frames), JSON.stringify(b.frames), '逐帧读数+seq+动量逐位相同')
  assert.deepEqual(a.utterances, b.utterances, '每一条事件词汇逐位相同')
  assert.deepEqual(a.shocks, b.shocks, '每一次冲击逐位相同')
})

test('R-2 换日种子饿峰过 70 时刻跨 ≥3 小时档 + 两天曲线存在非零差段（C0-2）', () => {
  const seeds = [101, 202, 303, 404, 505, 606, 707]
  const allHours = new Set()
  const runs = seeds.map((sd) => runQuad(7, { seed: sd }))
  for (const r of runs) for (const h of crossingHours(r.frames)) allHours.add(h)
  assert.ok(allHours.size >= 3, `饿峰过 70 的小时档要跨 ≥3 个，实测 ${allHours.size}（${[...allHours].sort((a, b) => a - b).join(',')}）`)
  // 任意两天 hunger 曲线逐分钟差值存在非零段（防退化成固定斜率锯齿）
  const f1 = runs[0].frames
  const f2 = runs[1].frames
  let diffNZ = 0
  let maxDiff = 0
  for (let i = 0; i < 24 * 60; i++) {
    const d = Math.abs(f1[i][0] - f2[i][0])
    if (d > 1e-9) diffNZ++
    if (d > maxDiff) maxDiff = d
  }
  assert.ok(diffNZ > 60 && maxDiff > 0.5, `两天曲线要有实质差段（非零分钟 ${diffNZ}，最大差 ${maxDiff.toFixed(3)}）`)
})

test('R-3 连打 30 天五驱力不越界（C0-3）', () => {
  const r = runQuad(30)
  assert.equal(r.frames.length, 30 * 24 * 60)
  let i = 0
  for (const f of r.frames) {
    i++
    const [hunger, energy, mood, anger, sadness, seq, moodV, echoPos, echoNeg] = f
    assert.ok(hunger >= 0 && hunger <= 100, `hunger 越界 @帧${i}: ${hunger}`)
    assert.ok(energy >= 0 && energy <= 100, `energy 越界 @帧${i}: ${energy}`)
    assert.ok(anger >= 0 && anger <= 100, `anger 越界 @帧${i}: ${anger}`)
    assert.ok(sadness >= 0 && sadness <= 100, `sadness 越界 @帧${i}: ${sadness}`)
    assert.ok(mood >= -100 && mood <= 100, `mood 越界 @帧${i}: ${mood}`)
    assert.ok(Math.abs(moodV) <= 12 + 1e-9, `动量越界 @帧${i}: ${moodV}`)
    assert.ok(echoPos >= 0 && echoPos <= 100 && echoNeg >= 0 && echoNeg <= 100, `记忆库越界 @帧${i}`)
    assert.ok(Number.isFinite(seq) && seq >= 0, `seq 非法 @帧${i}`)
  }
})

test('R-4 import 面零 DSH 依赖、核内随机源/时钟禁用（C0-8）', () => {
  const here = dirname(fileURLToPath(import.meta.url))
  const raw = readFileSync(join(here, '..', 'lib', 'body-v2.mjs'), 'utf8')
  // C0-8 管的是代码不是文档：剥掉块注释与行注释再扫（头注里的自述不算违例）
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  assert.ok(!/^\s*import\b/m.test(src), '核不允许任何 import（含 node: 前缀）')
  assert.ok(!/require\s*\(/.test(src), '核不允许 require')
  assert.ok(!/node:/.test(src), '核不允许 node: 前缀')
  assert.ok(!/Math\.random/.test(src), '随机必须从（日种子×seq）确定性导出')
  assert.ok(!/Date\.now/.test(src), '时刻必须一律入参')
  assert.ok(!/new Date/.test(src), '核内不构造宿主时区 Date（时区固定偏移入参）')
  assert.ok(!/\bprocess\./.test(src), '核不碰进程环境')
  assert.ok(!/\bglobalThis\b/.test(src), '核不碰全局')
})

test('R-5 正事件半存期 ≥4h、负 2-3h（Q3 不对称韧性）', () => {
  // 干净测量场：全部 σ=0、特征不漂、θ_h=θ_e=0（冻住驱力偏差），弹簧起点 0、target 0
  const cfg = {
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
  const halfLife = (eventList) => {
    let st = defaultStateV2(T0)
    const r0 = tick(st, { nowMs: T0 + MIN, events: eventList, cfg, tzOffsetMinutes: TZ })
    st = r0.state
    const peak = Math.abs(st.mood)
    assert.ok(peak > 0.5, `事件要推动 mood（实测 ${st.mood}）`)
    for (let m = 1; m < 14 * 60; m++) {
      const r = tick(st, { nowMs: T0 + (m + 1) * MIN, events: [], cfg, tzOffsetMinutes: TZ })
      st = r.state
      if (Math.abs(st.mood) <= peak / 2) return m + 1
    }
    return 14 * 60
  }
  const posMin = halfLife([{ t: 'sprout', dominant: 'warm', level: 1 }])
  const negMin = halfLife([{ t: 'sprout', dominant: 'tense', level: 1 }])
  assert.ok(posMin >= 4 * 60, `正事件半存期要 ≥4h（实测 ${(posMin / 60).toFixed(2)}h）`)
  assert.ok(Math.abs(posMin - 4.5 * 60) <= 0.35 * 60, `正事件半存期应贴拍板值 4.5h（实测 ${(posMin / 60).toFixed(2)}h）`)
  assert.ok(negMin >= 2 * 60 && negMin <= 3 * 60, `负事件半存期要在 2-3h（实测 ${(negMin / 60).toFixed(2)}h）`)
  assert.ok(Math.abs(negMin - 2.5 * 60) <= 0.35 * 60, `负事件半存期应贴拍板值 2.5h（实测 ${(negMin / 60).toFixed(2)}h）`)
})

// ───────────────────────── 拍板钉（§10.1） ─────────────────────────

test('Q7 sprout tense/restless 强度门槛：level<0.6 不进 anger', () => {
  const at = T0 + 14 * HOUR
  const run1 = (level, dominant) => {
    const st = defaultStateV2(at - MIN)
    return tick(st, { nowMs: at, events: [{ t: 'sprout', dominant, level }], cfg: {}, tzOffsetMinutes: TZ })
  }
  for (const dominant of ['tense', 'restless']) {
    const low = run1(0.5, dominant)
    assert.ok(!low.shocks.some((x) => x.source === 'sprout' && x.drive === 'anger'), `${dominant}@0.5 不进 anger`)
    assert.ok(low.state.echoNeg > 0, `${dominant}@0.5 仍进 mood（负向）`)
    const high = run1(0.7, dominant)
    const aShock = high.shocks.find((x) => x.source === 'sprout' && x.drive === 'anger')
    assert.ok(aShock && aShock.amount > 0, `${dominant}@0.7 进 anger`)
  }
})

test('Q4 长沉默文案「有点想她了」+ 日限 2 次', () => {
  const base = T0 + 10 * HOUR
  let st = defaultStateV2(base - MIN)
  const texts = []
  for (let i = 0; i < 3; i++) {
    const r = tick(st, { nowMs: base + i * MIN, events: [{ t: 'silence' }], cfg: {}, tzOffsetMinutes: TZ })
    st = r.state
    for (const u of r.utterances) if (u.bucket === 'missing') texts.push(u.text)
  }
  assert.deepEqual(texts, ['有点想她了', '有点想她了'], 'Q4 拍板固定文案，一天最多两次')
})

test('Q6 状态句全局日帽 6（七桶齐触发，只出六句）', () => {
  const at = T0 + 13 * HOUR + 30 * MIN
  const cfg = {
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
    vocab: { minIntervalMin: 0 }, // 本钉只考日帽，不考间隔
  }
  let st = {
    ...defaultStateV2(at - MIN),
    hunger: 40,
    energy: 74,
    anger: 30,
    sadness: 25,
    moodSpring: 30,
    histH: [{ t: at - MIN - 20 * MIN, v: 30 }, { t: at - MIN - 5 * MIN, v: 36 }], // 20 分钟爬升 ≥8
    histE: [{ t: at - MIN - 10 * MIN, v: 67 }], // 10 分钟回升 ≥6
  }
  const r = tick(st, { nowMs: at, events: [], cfg, tzOffsetMinutes: TZ })
  st = r.state
  const stateTexts = r.utterances.filter((u) => u.kind === 'state')
  assert.equal(stateTexts.length, 6, `七桶需求只出六句（实测 ${stateTexts.length}）`)
  assert.equal(st.stateEmitCountToday, 6)
  assert.ok(!stateTexts.some((u) => u.bucket === 'goodMood'), '排在桶序末位的 goodMood 被日帽挡下')
  // 零数字钉顺带：状态句池全量扫
  for (const pool of Object.values(VOCAB_BUCKETS)) for (const t of pool) assert.ok(!/[0-9０-９]/.test(t))
})

test('Q8 深夜因子：23:00–01:00 负向冲击 ×1.2', () => {
  const cfg = {
    stateGain: { hungerK: 0, moodK: 0 }, // 隔离：只看深夜因子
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
  const amountAt = (hour, min) => {
    const at = T0 + hour * HOUR + min * MIN
    const st = defaultStateV2(at - MIN)
    const r = tick(st, { nowMs: at, events: [{ t: 'sprout', dominant: 'tense', level: 0.7 }], cfg, tzOffsetMinutes: TZ })
    const x = r.shocks.find((s) => s.source === 'sprout' && s.drive === 'anger')
    assert.ok(x, 'tense@0.7 应有 anger 冲击')
    return x.amount
  }
  const dayAmt = amountAt(14, 0)
  const nightAmt = amountAt(23, 30)
  assert.ok(Math.abs(nightAmt - 1.2 * dayAmt) < 1e-9, `深夜冲击应为白天 ×1.2（${nightAmt} vs ${dayAmt}）`)
})

test('Q9 状态句「莫名」只在没有归因时说', () => {
  const at = T0 + 14 * HOUR
  const cfg = {
    traits: {
      appetite: { mu: 1, spread: 0, lo: 0.85, hi: 1.15 },
      resilience: { mu: 1, spread: 0, lo: 0.8, hi: 1.2 },
      sociability: { mu: 1, spread: 0, lo: 0.7, hi: 1.3 },
      sensitivity: { mu: 1, spread: 0, lo: 0.85, hi: 1.15 },
      moodBase: { mu: 0, spread: 0, lo: -8, hi: 10 },
    },
    hunger: { theta: 0, sigma: 0 },
    energy: { theta: 0, sigma: 0, workPerHour: 0, restPerHour: 0, sleepRecoverPerHour: 0 },
    mood: { kappa: 0, gamma: 0, sigma: 0 },
    anger: { theta: 0, sigma: 0 },
    sadness: { theta: 0, sigma: 0 },
  }
  const run1 = (lastNeg) => {
    const st = {
      ...defaultStateV2(at - MIN),
      anger: 30,
      ...(lastNeg != null ? { lastNegativeEventAtMs: lastNeg } : {}),
    }
    return tick(st, { nowMs: at, events: [], cfg, tzOffsetMinutes: TZ }).utterances.filter((u) => u.bucket === 'inexplicable')
  }
  const clean = run1(null)
  assert.equal(clean.length, 1, '贴地游走的烦躁无归因 → 说「莫名」')
  assert.ok(VOCAB_BUCKETS.inexplicable.includes(clean[0].text))
  const blamed = run1(at - HOUR)
  assert.equal(blamed.length, 0, '近 2h 有负向事件归因 → 不说「莫名」')
})

// ───────────────────────── 钳位与词汇面 ─────────────────────────

test('C0-10 全部词汇零阿拉伯数字（含数字餐名入口）', () => {
  const r = runQuad(30)
  const texts = r.utterances.map((u) => u.text)
  // 数字餐名从入口洗（v1 stripDigits 口径继承）
  const at = T0 + 12 * HOUR
  const st = defaultStateV2(at - MIN)
  const r2 = tick(st, { nowMs: at, events: [{ t: 'meal', id: 'lunch', tier: 'full', label: '加班餐9点' }], cfg: {}, tzOffsetMinutes: TZ })
  for (const u of r2.utterances) texts.push(u.text)
  for (const t of texts) assert.ok(!/[0-9０-９]/.test(t), `词汇出现数字：${t}`)
})

test('§5.4 三重钳位：单事件 18 / 日净变幅 45', () => {
  const at = T0 + 14 * HOUR
  const cfg = {
    traits: {
      appetite: { mu: 1, spread: 0, lo: 0.85, hi: 1.15 },
      resilience: { mu: 1, spread: 0, lo: 0.8, hi: 1.2 },
      sociability: { mu: 1, spread: 0, lo: 0.7, hi: 1.3 },
      sensitivity: { mu: 1, spread: 0, lo: 0.85, hi: 1.15 },
      moodBase: { mu: 0, spread: 0, lo: -8, hi: 10 },
    },
    hunger: { theta: 0, sigma: 0 },
    energy: { theta: 0, sigma: 0, workPerHour: 0, restPerHour: 0, sleepRecoverPerHour: 0 },
    mood: { kappa: 0, gamma: 0, sigma: 0 },
    anger: { theta: 0, sigma: 0 },
    sadness: { theta: 0, sigma: 0 },
  }
  // 饿着被怼：stateGainNeg 最大 ×1.8 → 单事件 Δ=−18 正好贴钳位
  let st = { ...defaultStateV2(at - MIN), hunger: 100 }
  const r1 = tick(st, { nowMs: at, events: [{ t: 'insult' }], cfg, tzOffsetMinutes: TZ })
  st = r1.state
  assert.ok(Math.abs(st.mood) <= 18 + 1e-9, `单事件 |Δ| ≤ 18（实测 ${st.mood}）`)
  // 连打：日净变幅 ≤45，反向修正不受阻
  let sumMax = Math.abs(st.dayMoodEventSum)
  for (let i = 0; i < 8; i++) {
    const r = tick(st, { nowMs: at + (i + 1) * MIN, events: [{ t: 'praise' }], cfg, tzOffsetMinutes: TZ })
    st = r.state
    sumMax = Math.max(sumMax, Math.abs(st.dayMoodEventSum))
  }
  assert.ok(sumMax <= 45 + 1e-9, `日净变幅 ≤45（实测 ${sumMax}）`)
  assert.ok(st.echoPos > 0, '钳位丢弃后反向修正仍生效（echoPos>0）')
})

// ───────────────────────── §8.4 附加钉 ─────────────────────────

test('§8.4 事件序敏感：同输入打乱事件顺序输出不同，且各自重放稳定', () => {
  const at = T0 + 14 * HOUR
  const step = (order) => {
    let st = defaultStateV2(at - MIN)
    const r1 = tick(st, { nowMs: at, events: order, cfg: {}, tzOffsetMinutes: TZ })
    st = r1.state
    const r2 = tick(st, { nowMs: at + 30 * MIN, events: [], cfg: {}, tzOffsetMinutes: TZ })
    return [r1, r2]
  }
  const a = step([
    { t: 'sprout', dominant: 'warm', level: 0.8 },
    { t: 'sprout', dominant: 'tense', level: 0.7 },
  ])
  const b = step([
    { t: 'sprout', dominant: 'tense', level: 0.7 },
    { t: 'sprout', dominant: 'warm', level: 0.8 },
  ])
  assert.ok(JSON.stringify(a) !== JSON.stringify(b), '事件序参与随机轨迹（§8.2）')
  const a2 = step([
    { t: 'sprout', dominant: 'warm', level: 0.8 },
    { t: 'sprout', dominant: 'tense', level: 0.7 },
  ])
  assert.equal(JSON.stringify(a), JSON.stringify(a2), '各自重放逐位稳定')
})

test('§8.4 崩溃续跑：盘上状态+盘上 seq 续跑与不中断逐位相等', () => {
  const full = runQuad(2)
  // 手工重跑：600 拍处深拷贝状态（模拟存盘→重启），续跑比对
  let st = defaultStateV2(T0)
  const frames = []
  const minuteArr = new Array(2 * 24 * 60)
  for (const [k, evs] of buildScenario(2)) minuteArr[k] = evs
  for (let m = 0; m < 2 * 24 * 60; m++) {
    const r = tick(st, { nowMs: T0 + (m + 1) * MIN, events: minuteArr[m] || [], cfg: {}, tzOffsetMinutes: TZ })
    st = r.state
    if (m === 600) st = JSON.parse(JSON.stringify(st)) // 「存盘 → 重启」
    frames.push([st.hunger, st.energy, st.mood, st.anger, st.sadness, st.seq, st.moodV, st.echoPos, st.echoNeg])
  }
  assert.equal(JSON.stringify(frames), JSON.stringify(full.frames), '崩溃续跑逐位一致')
})

test('§8.4 补算粗化与实时细拍差异进容差带（R-5 设计钉）', () => {
  const fine = runQuad(1, { stepMin: 1 })
  const coarse = runQuad(1, { stepMin: 60 })
  assert.equal(coarse.frames.length, 24)
  const cmp = (idx, name, band) => {
    let maxD = 0
    for (let h = 0; h < 24; h++) {
      for (let m = 0; m < 60; m++) {
        const fi = h * 60 + m
        maxD = Math.max(maxD, Math.abs(fine.frames[fi][idx] - coarse.frames[h][idx]))
      }
    }
    assert.ok(maxD <= band, `${name} 粗化差异 ${maxD.toFixed(2)} 超容差 ${band}`)
    return maxD
  }
  // 带宽记因（§8.5 容差带）：差异来自两源——①噪声 √dt 路径（±σ·√h 量级）；
  // ②事件时距量化（粗拍把餐 fill/漏餐手术并进整点拍，餐前后基线差最多 ~40，
  // OU 一小时拉力 θ·ΔB·1h ≈ 0.8×40 → hunger 带宽 45 是实测 36.75 的上浮）。
  const dh = cmp(0, 'hunger', 45)
  const de = cmp(1, 'energy', 30)
  const dm = cmp(2, 'mood', 30)
  const da = cmp(3, 'anger', 20)
  const ds = cmp(4, 'sadness', 20)
  assert.ok(dh + de + dm + da + ds > 0, '粗化与细拍必有差异（噪声 √dt 依赖，§8.5）')
})

test('今天层：特征由日期决定且零状态可重算（§4.2）', () => {
  const a = traitsForDay(T0 + 3 * DAY, {}, TZ)
  const b = traitsForDay(T0 + 3 * DAY, {}, TZ)
  assert.deepEqual(a, b, '同日重算逐位相同')
  const c = traitsForDay(T0 + 4 * DAY, {}, TZ)
  assert.notEqual(a.dayKey, c.dayKey)
  assert.ok(a.appetite >= 0.85 && a.appetite <= 1.15, 'appetite ∈ [0.85,1.15]')
  assert.ok(a.resilience >= 0.8 && a.resilience <= 1.2, 'resilience ∈ [0.8,1.2]')
  assert.ok(a.sociability >= 0.7 && a.sociability <= 1.3, 'sociability ∈ [0.7,1.3]')
  assert.ok(a.sensitivity >= 0.85 && a.sensitivity <= 1.15, 'sensitivity ∈ [0.85,1.15]')
  assert.ok(a.moodBase >= -8 && a.moodBase <= 10, 'moodBase ∈ [-8,10]')
  assert.equal(typeof a.daySeed, 'number')
  assert.ok(a.daySeed === (daySeedOf(a.dayKey, 0) >>> 0), '日种子 = FNV1a(dayKey‖dsh-body-v2‖epoch)')
})

test('v1 形状入读迁移：mood 不跳变、零 echo（C0-9 的核侧前提）', () => {
  const at = T0 + 12 * HOUR
  const v1ish = { hunger: 30, energy: 80, mood: -6, anger: 0, sadness: 0, lastTickMs: at - MIN, seq: 5 }
  const r = tick(v1ish, { nowMs: at, events: [], cfg: {}, tzOffsetMinutes: TZ })
  assert.ok(Math.abs(r.state.moodSpring - -6) <= 0.01, `v1 mood 直入弹簧，读数不跳变超容差（一拍自然位移，实测 ${r.state.moodSpring}）`)
  assert.equal(r.state.echoPos + r.state.echoNeg, 0, '迁移零记忆库残留')
  assert.ok(r.state.seq > 5, `seq 从盘上继续不重摇（5 + 一拍 5 枚 ξ，实测 ${r.state.seq}）`)
})
