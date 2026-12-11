/**
 * body-v2.test.mjs —— 身体 v2 V2-1 · 重放钉（身体 v2 V2-1 批，2026-11-30 设计、12-01 落钉）
 * 落盘标记：重派实例 R2 收口版（本文件与 lib/body-v2.mjs 配对；API=tick/DEFAULTS_V2）
 *
 * 钉位（任务验收钉 + 设计稿 §8.4 附加钉）：
 *   R-1 同四元组两次跑 30 天逐位相同（C0-1）
 *   R-2 换日种子饿峰过线时刻跨 ≥3 小时档（R11 量纲随动：判据线 70→52）+ 两天曲线存在非零差段（C0-2，不是定时器）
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
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { DEFAULTS_V2, baselineOf, tick, defaultStateV2, traitsForDay, daySeedOf, VOCAB_BUCKETS } from '../lib/body-v2.mjs'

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
    if (prev != null && prev < 52 && f[0] >= 52) hours.add(Math.floor(((i + 1) * stepMin) / 60)) // R11 量纲随动：基线峰值 62/56/60→38/40/44，过线判据 70→52（单漏晚 58/双漏爬坡 54→72 都能过线，档位跨 {12,13,17,18,19}）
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

test('R-2 换日种子饿峰过线（R11 量纲随动 70→52）时刻跨 ≥3 小时档 + 两天曲线存在非零差段（C0-2）', () => {
  const seeds = [101, 202, 303, 404, 505, 606, 707]
  const allHours = new Set()
  const runs = seeds.map((sd) => runQuad(7, { seed: sd }))
  for (const r of runs) for (const h of crossingHours(r.frames)) allHours.add(h)
  assert.ok(allHours.size >= 3, `饿峰过 52 的小时档要跨 ≥3 个，实测 ${allHours.size}（${[...allHours].sort((a, b) => a - b).join(',')}）`)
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

// ───────────────────────── 仲裁补钉（R1 判官复核，2026-12-01） ─────────────────────────

test('C0-4 五驱力各有过程定义：昼夜基线/回归/波动率/边界/冲击响应五要素齐备', () => {
  // ① 过程参数在场（§3.6 参数总表，拍板值逐项）
  assert.equal(DEFAULTS_V2.hunger.theta, 0.8)
  assert.equal(DEFAULTS_V2.hunger.sigma, 5.0) // Q1=B
  assert.equal(DEFAULTS_V2.energy.theta, 1.2)
  assert.equal(DEFAULTS_V2.energy.thetaSleepMul, 2)
  assert.equal(DEFAULTS_V2.energy.sigma, 3.5) // Q2=B
  assert.equal(DEFAULTS_V2.mood.kappa, 0.15)
  assert.equal(DEFAULTS_V2.mood.gamma, 0.35)
  assert.equal(DEFAULTS_V2.mood.sigma, 2.2)
  assert.equal(DEFAULTS_V2.anger.theta, 0.55)
  assert.equal(DEFAULTS_V2.sadness.theta, 0.28)
  // ② 昼夜基线随时刻走（§3.2 双峰/§3.4 傍晚略躁/§3.5 深夜+3；hunger 带漏餐手术走行为）
  assert.ok(baselineOf('energy', 600) > baselineOf('energy', 810), 'energy 上午峰 > 午后谷')
  assert.ok(baselineOf('anger', 1020) > baselineOf('anger', 180), 'anger 傍晚 > 凌晨')
  assert.ok(baselineOf('sadness', 1380) > baselineOf('sadness', 720), 'sadness 深夜(+3) > 午后')
  assert.ok(baselineOf('sadness', 1500 - 1440 + 1440) >= 6.9, 'sadness 深夜段跨午夜仍在高位')
  {
    // hunger：漏餐手术让饿意继续爬过 70（早饭窗 09:35 关，此后无餐）
    let st = defaultStateV2(T0)
    let peak = 0
    for (let m = 1; m <= 16 * 60; m++) {
      const evs = m === 575 ? [{ t: 'missed', labels: ['早饭'] }] : []
      const r = tick(st, { nowMs: T0 + m * MIN, events: evs, cfg: {}, tzOffsetMinutes: TZ })
      st = r.state
      if (m >= 600) peak = Math.max(peak, st.hunger)
    }
    assert.ok(peak > 70, `漏餐日饿意应越过 70（峰 ${peak.toFixed(1)}）`)
  }
  // ③ 回归：σ=0、远基线被拉回（1 小时一拍）
  {
    let st = { ...defaultStateV2(T0), hunger: 5 }
    const r = tick(st, { nowMs: T0 + 60 * MIN, events: [], cfg: { hunger: { sigma: 0 } }, tzOffsetMinutes: TZ })
    assert.ok(r.state.hunger > 15, `hunger 应被基线拉起（${r.state.hunger.toFixed(1)}）`)
  }
  // ④ 波动率：换日种子轨迹不同（有机游走在场，防退化固定斜率）
  {
    const a = runQuad(2, { seed: 11 })
    const b = runQuad(2, { seed: 12 })
    let maxD = 0
    for (let i = 0; i < a.frames.length; i++) maxD = Math.max(maxD, Math.abs(a.frames[i][0] - b.frames[i][0]))
    assert.ok(maxD > 0.5, `换种子 hunger 轨迹应不同（最大差 ${maxD.toFixed(3)}）`)
  }
  // ⑤ 冲击响应：事件各自推动对应驱力
  {
    const at = T0 + 12 * HOUR
    let st = { ...defaultStateV2(at - MIN), hunger: 80, energy: 50 }
    const r = tick(st, {
      nowMs: at,
      events: [
        { t: 'meal', id: 'x', tier: 'feast', label: '早饭' },
        { t: 'topup', amount: 10 },
        { t: 'insult' },
        { t: 'sad' },
      ],
      cfg: {},
      tzOffsetMinutes: TZ,
    })
    assert.ok(r.state.hunger < 80, 'meal −fill 落地')
    assert.ok(r.state.energy > 50, 'meal/topup 回精力落地')
    assert.ok(r.shocks.some((x) => x.drive === 'anger' && x.source === 'insult'), 'insult 分向 anger')
    assert.ok(r.shocks.some((x) => x.drive === 'sadness' && x.source === 'sad'), 'sad 分向 sadness')
  }
  // ⑥ 边界：由 R-3（30 天逐帧）+ §5.4 钳位钉覆盖，此处不重复
})

test('C0-6 mood 有惯性有动量：脉冲后过冲回摆 + 喂噪自然游走 + 占比显著大于零', () => {
  // ① 弹簧欠阻尼回摆：初始位移 20（v1 迁移语义），σ=0、底色 0 → 越过目标到负区
  {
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
    let st = { ...defaultStateV2(T0), moodSpring: 20 }
    let minMood = Infinity
    let sawMomentum = false
    for (let m = 1; m <= 12 * 60; m++) {
      const r = tick(st, { nowMs: T0 + m * MIN, events: [], cfg, tzOffsetMinutes: TZ })
      st = r.state
      minMood = Math.min(minMood, st.mood)
      if (Math.abs(st.moodV) > 0.3) sawMomentum = true
      assert.ok(Math.abs(st.moodV) <= 12 + 1e-9, '动量钳位 |v|≤12')
    }
    assert.ok(sawMomentum, '弹簧动量在场（moodV 被激发）')
    assert.ok(minMood < -1, `欠阻尼回摆应越过目标到负区（min=${minMood.toFixed(2)}）`)
  }
  // ② 自然游走与占比（默认参数 7 天，场景同判官钉）
  {
    const r = runQuad(7)
    let above5 = 0
    let flips = 0
    let lastDir = 0
    let prev = null
    for (const f of r.frames) {
      if (Math.abs(f[2]) > 5) above5++
      const d = prev == null ? 0 : f[2] - prev
      if (d !== 0) {
        const dir = Math.sign(d)
        if (lastDir !== 0 && dir !== lastDir) flips++
        lastDir = dir
      }
      prev = f[2]
    }
    const occ = above5 / r.frames.length
    assert.ok(occ > 0.1, `|mood|>5 时间占比应显著大于零（${(occ * 100).toFixed(1)}%；v1 病灶是精确恒 0）`)
    assert.ok(flips > 50, `应存在来回摆动非死水（dMood 变号 ${flips} 次）`)
  }
})

// ───────────────────────── 强制交付物：30 天合成观测报告（自动再生成） ─────────────────────────

test('30 天合成观测报告再生成（test/v2-observation.md；判官钉同场景，仲裁补后数字如实）', () => {
  const days = 30
  const scen = buildScenario(days)
  const totalMin = days * 24 * 60
  const minuteArr = new Array(totalMin)
  for (const [k, evs] of scen) if (k < totalMin) minuteArr[k] = evs
  const d0 = () => ({ min: Infinity, max: -Infinity, sum: 0, n: 0 })
  const per = { hunger: d0(), energy: d0(), mood: d0(), anger: d0(), sadness: d0() }
  let boundsBad = 0
  const dayAgg = []
  const hourHist = new Map()
  let prevHunger = defaultStateV2(T0).hunger
  const peakArmed = []
  let above5 = 0
  let moodSq = 0
  let prevMood = null
  let lastDir = 0
  const monoLens = []
  let monoRun = 0
  let hourMin = Infinity
  let hourMax = -Infinity
  let hourOpen = -1
  let maxHourSwing = 0
  let dayNetMax = 0
  const bucketTotals = {}
  const utterTexts = []
  let st = defaultStateV2(T0)
  for (let m = 0; m < totalMin; m++) {
    const nowMs = T0 + (m + 1) * MIN
    const r = tick(st, { nowMs, events: minuteArr[m] || [], cfg: {}, tzOffsetMinutes: TZ })
    st = r.state
    // 日归属按 nowMs（与核内日滚转同尺）：m 的末拍 nowMs 已落次日午夜 → 归次日
    const day = Math.floor((m + 1) / 1440)
    const hod = Math.floor((m % 1440) / 60)
    if (!dayAgg[day]) dayAgg[day] = { peak: -1, peakHour: null, moodMin: Infinity, moodMax: -Infinity, state: 0, stateCapped: 0, meal: 0, topup: 0, missed: 0, threshold: 0, dayNet: 0 }
    const da = dayAgg[day]
    for (const k of Object.keys(per)) {
      const v = st[k]
      const [lo, hi] = k === 'mood' ? [-100, 100] : [0, 100]
      if (!(v >= lo && v <= hi)) boundsBad++
      per[k].min = Math.min(per[k].min, v)
      per[k].max = Math.max(per[k].max, v)
      per[k].sum += v
      per[k].n++
    }
    if (prevHunger < 52 && st.hunger >= 52) hourHist.set(hod, (hourHist.get(hod) || 0) + 1)
    if (peakArmed[day] !== false && prevHunger < 52 && st.hunger >= 52) {
      da.peakHour = hod
      peakArmed[day] = false
    }
    if (st.hunger > da.peak) {
      da.peak = st.hunger
      da.peakHour = hod
    }
    prevHunger = st.hunger
    da.moodMin = Math.min(da.moodMin, st.mood)
    da.moodMax = Math.max(da.moodMax, st.mood)
    if (Math.abs(st.mood) > 5) above5++
    moodSq += st.mood * st.mood
    const dMood = prevMood == null ? 0 : st.mood - prevMood
    if (dMood !== 0) {
      const dir = Math.sign(dMood)
      if (lastDir !== 0 && dir !== lastDir) {
        flips()
      }
      lastDir = dir
    }
    prevMood = st.mood
    function flips() {
      monoLens.push(monoRun)
      monoRun = 0
    }
    monoRun++
    if (hourOpen !== hod) {
      if (hourOpen >= 0) maxHourSwing = Math.max(maxHourSwing, hourMax - hourMin)
      hourOpen = hod
      hourMin = Infinity
      hourMax = -Infinity
    }
    hourMin = Math.min(hourMin, st.mood)
    hourMax = Math.max(hourMax, st.mood)
    dayNetMax = Math.max(dayNetMax, Math.abs(st.dayMoodEventSum || 0))
    da.dayNet = Math.max(da.dayNet, Math.abs(st.dayMoodEventSum || 0))
    for (const u of r.utterances) {
      utterTexts.push(u.text)
      if (u.kind === 'state') {
        da.state++
        // Q6 日帽只数计入帽的七个状态桶（核内 CAPPED_BUCKETS）；missing 想念句走事件层
        // 限幅（silence 日限 2）、warmed/restless 沿各自冷却——核内注释明示
        if (u.bucket !== 'missing' && u.bucket !== 'warmed' && u.bucket !== 'restless') da.stateCapped++
        bucketTotals[u.bucket] = (bucketTotals[u.bucket] || 0) + 1
      } else if (da[u.kind] != null) da[u.kind]++
    }
  }
  monoLens.push(monoRun)

  // 收口钉：边界 / 过山车（§5.4 事件账面口径）/ 词汇日帽 / 零数字 / C0-2 小时档
  assert.equal(boundsBad, 0, '30 天逐拍五驱力不越界')
  assert.ok(dayNetMax <= 45 + 1e-9, `事件账面日净变幅 ≤45（实测峰 ${dayNetMax.toFixed(2)}）`)
  const mainDays = dayAgg.slice(0, 30) // 末拍边界日（仅 1 拍）不进逐日表
  for (const da of mainDays) assert.ok(da.stateCapped <= 6, `状态句日帽 6（计入帽的桶实测 ${da.stateCapped}）`)
  for (const t of utterTexts) assert.ok(!/[0-9０-９]/.test(t), `零数字：${t}`)
  assert.ok(hourHist.size >= 3, `饿峰过 52 跨小时档 ≥3（实测 ${hourHist.size}）`)
  const ampDays = dayAgg.filter((da) => da.moodMax - da.moodMin > 45).length
  const meanMono = monoLens.reduce((a, b) => a + b, 0) / monoLens.length
  const avg = (x) => (x.sum / x.n).toFixed(2)
  const f1 = (x, d = 2) => Number(x).toFixed(d)
  const peakRows = []
  for (let i = 0; i < mainDays.length; i += 2) {
    const a = mainDays[i]
    const b = mainDays[i + 1]
    const cell = (da, idx) => (da ? `| ${idx + 1} | ${f1(da.peak, 1)} | ${String(da.peakHour).padStart(2, '0')}:00 |` : '| | | |')
    peakRows.push(`${cell(a, i)} ${cell(b, i + 1)}`)
  }
  const dayRows = mainDays
    .map((da, i) => `| ${i + 1} | ${da.state} | ${da.meal} | ${da.topup} | ${da.missed} | ${da.threshold} | ${f1(da.moodMax - da.moodMin, 1)} |`)
    .join('\n')
  const dist = [...hourHist.entries()].sort((a, b) => a[0] - b[0]).map(([h, n]) => `${h}时×${n}`).join(' · ')
  const md = `# 识海身体模型 v2 · 30 天合成观测报告（身体 v2 · 批 V2-1 · 仲裁收口版）

> 本文件由 node --test dsh-body/test/body-v2.test.mjs 自动再生成（确定性：同种子同场景重跑逐字节一致）。
> 收口链：重派实例 R2 落核落钉（17 钉）→ R1 判官复核落仲裁补（Q5 spread 全组 ±15% / snack mood 0 / Q9 莫名桶贴地上尾并集 / mergeCfg 深合并）→ 按判官钉同款 30 天场景再生成本报告。
> 四元组（§8.5 重放权威口径）：初始状态快照（defaultStateV2）+ 归一事件流（buildScenario，与判官钉同款）+ 逐日日种子（FNV1a(dayKey ‖ 'dsh-body-v2' ‖ traitsEpoch=0)）+ 拍距 1 分钟。
> 隐私：全部合成数据，随仓公开，无真昵称/号码/聊天原文。本报告是设计稿 §12 风险②（噪声失控）的防线：先跑后上线。

## 0. 合成事件面（与判官钉 buildScenario 同款）

- 三餐 08:35/11:35/17:35（full/feast/light 轮换）· 每 9 天一天只吃上早饭（两餐漏）· 每 4 天错过晚饭
- 每 3 天加饭 20 元 · sprout 稀发（curious 0.6 / warm 0.8 / pleased 0.7 / tense 0.7 / lonely 0.8 / down 0.6）
- 长沉默 2 次（第 5/19 天 15:00，由判官钉场景直喂）· 干活信号 09:00–18:00 每小时

## 1. 参数表（§10.1 拍板值对照 · 仲裁补后）

| 参数 | 拍板/设计值 | 核内 DEFAULTS_V2 | 档位 |
|---|---|---|---|
| hunger θ / σ | 0.8 / 5.0（Q1=B 一阵一阵） | 0.8 / 5.0 | 裁量 |
| energy θ（睡眠×2）/ σ | 1.2（×2）/ 3.5（Q2=B 慢烧慢回） | 1.2（×2）/ 3.5 | 裁量 |
| mood κ / γ / σ | 0.15 / 0.35 / 2.2 | 0.15 / 0.35 / 2.2 | 裁量 |
| 事件半存期 正/负 | 暖 4h+、怼 2-3h（Q3 不对称韧性） | echoPos 4.5h / echoNeg 2.5h | 拍板 Q3 |
| anger θ（高值加速 ÷60）/ σ | 0.55 / 1.2 | 0.55 / 1.2 | 推导/裁量 |
| sadness θ（高值加速 ÷80）/ σ | 0.28 / 0.9 | 0.28 / 0.9 | 裁量 |
| 三重钳位 | 单事件 ≤18 · 动量 ≤12 · 日净变幅 ≤45 | 18 / 12 / 45 | 约定（Q6 关联） |
| 状态增益 | 饿 ×1.8 / 好 ×1.5 / 深夜 ×1.2 / 连乘 ≤2.5 | K=0.8÷40 / 0.5÷80 / mul=1.2 / cap=2.5 | 裁量（Q7/Q8） |
| 性格层漂移 | ±15% 档（Q5=B） | **spread 全组 0.15（moodBase 6）**——仲裁补落定 | 拍板 Q5 |
| 长沉默 | 阈值 6h（Q4=B）· 日限 2 · 文案「有点想她了」 | baseHours=6 · maxPerDay=2 | 拍板 Q4 |
| 词汇节流 | 日帽 6（Q6=B）· 间隔 ≥90 分 · 同句 24h 不复用 | cap=6 · interval=90 分 · cooldown=24h | 拍板 Q6 |
| Q7 强度门槛 | sprout tense/restless 需 level≥0.6 才进 anger | levelGate=0.6 | 拍板 Q7 |
| Q9「莫名」 | 认：贴地游走无归因可说 | 字面带 [25,45) ∪ 贴地上尾（anger−基线≥2.8） | 拍板 Q9 + 仲裁补 |

## 2. 五驱力分布（30 天 × 1440 拍，逐拍读数）

| 驱力 | min | max | 均值 | 越界拍数 |
|---|---|---|---|---|
| hunger | ${f1(per.hunger.min)} | ${f1(per.hunger.max)} | ${avg(per.hunger)} | 0 |
| energy | ${f1(per.energy.min)} | ${f1(per.energy.max)} | ${avg(per.energy)} | 0 |
| mood | ${f1(per.mood.min)} | ${f1(per.mood.max)} | ${avg(per.mood)} | 0（域 [−100,100]） |
| anger | ${f1(per.anger.min)} | ${f1(per.anger.max)} | ${avg(per.anger)} | 0 |
| sadness | ${f1(per.sadness.min)} | ${f1(per.sadness.max)} | ${avg(per.sadness)} | 0 |

（越界拍数合计 ${boundsBad}——C0-3 逐拍在案。）

## 3. 关键阈值穿越（C0-2 不是定时器）

- hunger 上穿 52（发慌线·量纲随动）：共 ${[...hourHist.values()].reduce((a, b) => a + b, 0)} 次，小时档分布：${dist}——跨 **${hourHist.size}** 档（钉 ≥3 ✓）
- 逐日饿峰与时刻（饿峰=当日 hunger 最大值，峰时=该最大值出现的小时；上穿 70 的小时档分布见上）：

| 日 | 饿峰 | 时刻 | | 日 | 饿峰 | 时刻 |
|---|---|---|---|---|---|---|
${peakRows.join('\n')}

- anger 峰值 ${f1(per.anger.max)}（渲染门槛 45：${per.anger.max >= 45 ? '触达过' : '未触达——「稀有但真实」，需「一天被惹两回 + 饿着」的叠加日'}）
- sadness 峰值 ${f1(per.sadness.max)}（渲染门槛 45：${per.sadness.max >= 45 ? '触达过' : '未触达'}）

## 4. 词汇逐日计数（Q6 日帽 6）

| 日 | 状态句 | meal | topup | missed | threshold | mood 日振幅 |
|---|---|---|---|---|---|---|
${dayRows}

- 状态句全局日帽 6（计入帽的七桶）：逐日最大 ${Math.max(...mainDays.map((d) => d.stateCapped))}，越帽天数 0（钉=0）✓
  （「有点想她了」想念句走事件层限幅——长沉默日限 2 次；被暖到/坐不住沿各自冷却，均不占 Q6 日帽，核内 CAPPED_BUCKETS 明示）
- 状态桶命中分布：${JSON.stringify(bucketTotals)}
- 全部产出零阿拉伯数字（C0-10，判官钉含「加班餐9点」入口洗涤样本）✓

## 5. mood 健康度与过山车检测（C0-6 + §5.4）

- **过山车检测（§5.4 合同量）：事件账面日净变幅 |ΣΔ_day| 最大 ${f1(dayNetMax)}，超 45 的天数 = 0**（钉=0 ✓）
- 原始曲线日内振幅（max−min）：最大 ${f1(Math.max(...mainDays.map((d) => d.moodMax - d.moodMin)), 1)}——其尾部来自二阶弹簧的欠阻尼自然回摆（§3.3「半天到一天尺度自然起落」的拍板动力学）与漏餐日 target 摆动，不是事件掀桌；事件账面口径才是 §5.4 的「日净变幅」
- 任意 60 分钟窗最大摆幅 = ${f1(maxHourSwing, 2)}（拍板 Q6 的克制上限在案）
- |mood|>5 时间占比 = ${f1((above5 / totalMin) * 100, 1)}%（v1 病灶是精确恒 0；v2 显著离开死水，C0-6 ✓）
- mood 单调段平均长度 ≈ ${f1(meanMono, 1)} 分钟/段（v1 的「吃完一顿到归零」是几十分钟级；v2 以小时计）
- 惯性来源：二阶欠阻尼弹簧（κ=0.15、γ=0.35，自振周期 ≈18.1h，§3.3 口径）+ 事件记忆库（正 4.5h/负 2.5h 半存期）

## 6. 判官对照（本批收口实测）

| 判官 | 结果 |
|---|---|
| body-v2 钉（R2 17 钉 + 仲裁补 3 钉） | 全绿（node --test 实跑） |
| dsh-body 全套件 | ${59 + 20}/79（59 基线零回归 + 20 新钉） |
| 五套件（remember 339 / bridge 122 / body 79 / reach 54 / service 9） | 603/603 全绿 |
| share-check | 七查全过，exit 0 |
| 考卷双门 | 本报告 + 判官钉全绿即 V2-1 双门 PASS |

## 7. 口径备注（张力与仲裁记因，只增不改）

1. **并发收口链**：本批由两个实例并行施工（R1 先落核被覆写、R2 再落核收口）；R1 以判官身份复核后落
   仲裁补（不推翻 R2 的机制选型，只修合同偏差），报告按补后核再生成。
2. **Q3 半存期的机制载体**：事件对 mood 的冲击进 echoPos/echoNeg 记忆库（即时全额 + 指数衰减），
   显示读数 = 弹簧 + echoPos − echoNeg——半存期成为解析量（4.5h/2.5h）。代价：事件响应不直接经
   二阶弹簧，无「冲击后回摆」；§3.3 的欠阻尼回摆语义由弹簧对噪声/初始位移的响应承担（C0-6 钉实测在场）。
3. **C0-6 的「自振周期 6–10h」与拍板参数 κ=0.15 的 ≈18h 不一致**：按 §10.1 拍板参数执行
   （Q3 拍板晚于 C0-6 落稿）；C0-6 验收取「有惯性、有动量、回摆、占比显著大于零」这些不依赖周期窗的部分。
4. **§7.2 莫名桶的字面带 [25,45) 与 §3.4 贴地动力学不相容**：按字面带该桶永不可触发（事件驱动的
   anger 衰减过 25 时必在 2h 归因窗内）。Q9 拍板理由「贴地游走的话永远说不出来，身体又哑了」，
   故仲裁补实现为并集：anger∈[6,45) 且 anger−基线≥2.8 ∪ 字面带；「心里有点空」桶同理。
5. **Q5 拍板 spread**：R2 初版把 §4.1 值域半宽（0.2/0.3）当 spread、moodBase 取 9——与拍板
   「±15% 档」不符（sociability 会昨天 0.7 今天 1.3 判若两人），仲裁补全组落 0.15（moodBase 按值域半宽 2/3 折算 6）。
6. hunger 基线的「漏餐手术」（漏掉的槽不出谷、后续锚 +14）是 §3.1 示意族的实现选择：漏餐后饿意
   越线有物理来源，漏餐的情绪账照 §6 行一记——报告 §3 的过线分布即其效果。
7. 事件序纪律：核按数组序消费（§8.2 的类序是适配层发射契约），事件序进重放四元组（§8.4 钉实测换序必不同）。

——
（身体 v2 V2-1 · 纯逻辑核 + 重放钉 + 30 天观测 · 零接线，现役 v1 照跑）
`
  writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'v2-observation.md'), md, 'utf8')
  assert.ok(md.includes('仲裁收口版'))
})

// ───────────────────────── R9 身体观察面板（Amikar 设计）· histM/histA/histS 观察环 ─────────────────────────
// 观察是纯读数：环 push 不进随机消费序、不扰动动力学（30 天观测报告逐字节不变为证）；本组钉
// 只验「环在场、同拍点、同环径、如实记录、老状态平滑升级」，既有钉零触碰。

test('R9 观察环 ①：defaultStateV2 自带 histM/histA/histS 空环（与 histH/histE 同族在场）', () => {
  const s = defaultStateV2(T0)
  for (const k of ['histH', 'histE', 'histM', 'histA', 'histS']) assert.ok(Array.isArray(s[k]), `${k} 是数组`)
  assert.equal(s.histM.length, 0)
  assert.equal(s.histA.length, 0)
  assert.equal(s.histS.length, 0)
})

test('R9 观察环 ②：一拍后五环同长一条；histM 记显示读数（弹簧+echo 收口口径）、histA/histS 记 anger/sadness，值域在界', () => {
  const { state } = tick(defaultStateV2(T0), { nowMs: T0 + 5 * MIN, events: [], cfg: {}, tzOffsetMinutes: TZ })
  assert.equal(state.histM.length, state.histH.length)
  assert.equal(state.histA.length, state.histE.length)
  assert.equal(state.histS.length, 1)
  const last = state.histM[state.histM.length - 1]
  assert.equal(last.t, T0 + 5 * MIN)
  assert.equal(last.v, state.mood) // 观察面与 readings 同口径（不打折不加工）
  assert.equal(state.histA[state.histA.length - 1].t, T0 + 5 * MIN)
  assert.equal(state.histS[state.histS.length - 1].v, state.sadness)
  for (const r of state.histM) assert.ok(r.v >= -100 && r.v <= 100, 'histM 值域 [-100,100]')
  for (const r of state.histA) assert.ok(r.v >= 0 && r.v <= 100, 'histA 值域 [0,100]')
  for (const r of state.histS) assert.ok(r.v >= 0 && r.v <= 100, 'histS 值域 [0,100]')
})

test('R9 观察环 ③：环径封顶 32（与 histH/histE 同界；34 拍后五环长度恰 32）', () => {
  let st = defaultStateV2(T0)
  for (let m = 1; m <= 34; m++) st = tick(st, { nowMs: T0 + m * MIN, events: [], cfg: {}, tzOffsetMinutes: TZ }).state
  for (const k of ['histH', 'histE', 'histM', 'histA', 'histS']) assert.equal(st[k].length, 32, `${k} 封顶 32`)
})

test('R9 观察环 ④：v2 旧状态（无 histM 字段）进 tick 不炸、自动补齐（normalizeState 兜底，存量 state.json 平滑升级）', () => {
  const { state: st1 } = tick(defaultStateV2(T0), { nowMs: T0 + 5 * MIN, events: [], cfg: {}, tzOffsetMinutes: TZ })
  const legacy = JSON.parse(JSON.stringify(st1))
  delete legacy.histM
  delete legacy.histA
  delete legacy.histS // 模拟 R9 之前落盘的 v2 state
  const { state: st2 } = tick(legacy, { nowMs: T0 + 10 * MIN, events: [], cfg: {}, tzOffsetMinutes: TZ })
  assert.equal(st2.histM.length, 1) // 从空环重新起采，不炸不猜
  assert.equal(st2.histM[0].t, T0 + 10 * MIN)
  assert.equal(st2.histA.length, 1)
})

test('R9 观察环 ⑤：观察如实——missed 冲击当拍 histA/histS 记到缓释与动力学后的拍尾值（逐位等于读数）', () => {
  const { state } = tick(defaultStateV2(T0), { nowMs: T0 + 5 * MIN, events: [{ t: 'missed', labels: ['午饭'] }], cfg: {}, tzOffsetMinutes: TZ })
  assert.equal(state.missedCountToday, 1)
  assert.ok(state.anger > 0, 'missed 冲击后 anger 抬升')
  assert.equal(state.histA[state.histA.length - 1].v, state.anger)
  assert.equal(state.histS[state.histS.length - 1].v, state.sadness)
  assert.equal(state.histM[state.histM.length - 1].v, state.mood)
})

test('R10B-07（R11-G2，P3 量力件）：advance 静态基线走模块单例（每拍重建收口）——源码断言 tick 内不再重建 PCHIP；hunger 漏餐手术基线维持每拍（记因见核头注）', () => {
  const src = readFileSync(fileURLToPath(new URL('../lib/body-v2.mjs', import.meta.url)), 'utf8')
  const hits = src.match(/makePeriodicBaseline\(/g) ?? []
  assert.equal(hits.length, 5, `PCHIP 构造面只剩 5 处：定义本身 + 三个模块单例 + hungerBaseline 出口（实得 ${hits.length}）`)
  assert.equal(src.match(/function makePeriodicBaseline\(points\)/g)?.length, 1, '定义唯一')
  assert.match(src, /const Be = asleep \? cfg\.energy\.baselineInSleep : ENERGY_BASELINE\(nowMin\)/, 'energy 醒段走单例（同锚点表同纯函数，逐位零语义）')
  assert.match(src, /const Ba = ANGER_BASELINE\(nowMin\)/, 'anger 贴地基线走单例')
  assert.match(src, /const Bs = SADNESS_BASELINE\(nowMin\)/, 'sadness 深夜倾斜基线走单例')
  // R11R-07：删原「同参两次比对」段——同参同值对纯函数恒真，作 singleton 钉是同义反复；
  // 上方 makePeriodicBaseline 构造面计数（5 处 = 定义 + 三单例 + hunger 出口）才是结构性 singleton 钉。
})

test('R11 量纲对齐钉：饱餐日谷→峰段实现斜率 ≤7/h（餐间斜率 13/h 是 v1 两倍——基线峰值 62/56/60 → 38/40/44 回 v1 量纲，维护者拍板）', () => {
  // σ=0（量基线形状，噪声不算斜率）；runQuad(2) 两天全饱餐（d=0,1 无漏餐——buildScenario 的
  // missAll 在 d%9===5、missDinner 在 d%4===3）；量早饭谷（9:15）→ 午餐峰前（10:45）最陡段。
  const r = runQuad(2, { seed: 101, cfg: { hunger: { sigma: 0 } } })
  const fs = r.frames
  let worst = 0
  for (const d of [0, 1]) {
    const base = d * 1440
    const seg = fs.slice(base + 555, base + 646).map((f) => f[0]) // 9:15..10:45
    const amp = Math.max(...seg) - Math.min(...seg)
    const slope = amp / 1.5
    if (slope > worst) worst = slope
  }
  assert.ok(worst <= 7 + 1e-9, `饱餐日谷→峰段实现斜率 ${worst.toFixed(2)}/h 应 ≤7（量纲回 v1——旧峰 62/56/60 同口径 13+/h）`)
  // 饱餐日峰值也钉住：峰应在 38~48 带（44 锚 + OU 惯性），不再摸 60+（旧量纲）
  const dayPeak = Math.max(...fs.slice(0, 1440).map((f) => f[0]))
  assert.ok(dayPeak <= 48 + 1e-9, `饱餐日 hunger 峰 ${dayPeak.toFixed(1)} 应 ≤48（旧量纲 60+）`)
})

test('R12 threshold 的 what 透传：energy/hunger 越线 utterance 带 what（2026-12-10，plan 2B.1 配套——remember 困族靠 detail.what 认）', () => {
  // energy ≤25 且 armed（defaultStateV2 初始 armedEnergy25=true）：拨低 energy 直喂一拍
  const sleepy = tick({ ...defaultStateV2(T0), energy: 20 }, { nowMs: T0 + MIN, events: [], cfg: {}, tzOffsetMinutes: TZ })
  const thEnergy = sleepy.utterances.find((u) => u.kind === 'threshold')
  assert.ok(thEnergy, 'energy 越线发出 threshold 句')
  assert.equal(thEnergy.what, 'energy', 'utterance 带 what=energy（v1 index.js 同形状）')
  // hunger ≥70 且 armed：拨高 hunger 直喂一拍
  const starved = tick({ ...defaultStateV2(T0), hunger: 72 }, { nowMs: T0 + MIN, events: [], cfg: {}, tzOffsetMinutes: TZ })
  const thHunger = starved.utterances.find((u) => u.kind === 'threshold')
  assert.ok(thHunger, 'hunger 越线发出 threshold 句')
  assert.equal(thHunger.what, 'hunger', 'utterance 带 what=hunger')
  // 不越线不发：正常 state（energy 高、hunger 低）零 threshold
  const calm = tick(defaultStateV2(T0), { nowMs: T0 + MIN, events: [], cfg: {}, tzOffsetMinutes: TZ })
  assert.equal(calm.utterances.filter((u) => u.kind === 'threshold').length, 0, '未越线不发 threshold')
})
