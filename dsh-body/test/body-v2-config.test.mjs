/**
 * body-v2-config.test.mjs —— 身体 v2 V2-2 · 配置兼容层（身体 v2 V2-2 批，2026-12-01 落钉）
 * 落盘标记：与 lib/body-v2.mjs 的 V2-2 追加段配对（API=mergeV2Cfg/migrateStateV1toV2）
 *
 * 钉位（设计稿 §9.4 配置面 + §11 V2-2 行 + C0-9）：
 *   K-1 现役 v1 config（index.js DEFAULTS 形状）不改一字喂进 → v2 形状逐项消化（形状钉 + 纯函数钉）
 *   K-2 行为·三餐锚随 v1 meals 平移 + cfg.v2.meals 覆盖赢 v1（三层优先级行为钉）
 *   K-3 行为·饭钱档位：v1 tiers 数组按 key 消化，fill/mood 照抄；无键 fallback 落 v1 full 档
 *   K-4 行为·睡眠窗透传：v1 sleep 23:00–08:00 → 窗内回血、窗外照掉
 *   K-5 行为·漏餐手术窗：missedGraceMinutes→grace、windowMinutes 取三餐最大（分歧时刻钉）
 *   K-6 v1-only 宿主键（tickMs/fastSectionName/denyRoots/rates/initial/…）不影响核输出（逐位）
 *   K-7 坏配置不炸：非对象/cfg.v2 坏形/坏槽坏档/坏数字 → 出口完整 + 核内 clamp 兜底不出界
 *   M-1 迁移字段逐项映射（v1 state 全字段样板 → v2 形状；时刻换轴；丢弃面不在输出）
 *   M-2 迁移零跳变·读数容差：首拍五轴位移 ≤ 容差（公式记因）+ 连 5 拍不发散
 *   M-3 迁移零跳变·纯形状翻译：migrated ≡ 手摆 v2 基准（deepEqual，锁死无隐藏动力学状态）
 *   M-4 坏 v1 钳位兜底：非对象/缺字段/超界/坏类型/坏时刻逐项兜底
 *   M-5 迁移确定性：同 (v1,nowMs,daySeed) 逐位；seq=daySeed>>>0；换种子换相位
 *   M-6 衔接·现役 config + 现役 state 一起喂 v2 核照跑 2 天（C0-9 完整形态：五轴界内）
 *
 * 「考卷双门」口径（承 dsh-remember/docs/adr/0007 + V2-1 报告 §6 先例）：
 *   第一门 = 本文件钉全绿 + body-v2.test 20 钉零回归；第二门 = 迁移/消化在案（本文件即交付物）。
 *
 * 运行：node --test test/body-v2-config.test.mjs
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeV2Cfg, migrateStateV1toV2, tick, defaultStateV2, daySeedOf } from '../lib/body-v2.mjs'

const TZ = 480
const MIN = 60000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const T0 = Date.parse('2026-12-01T00:00:00+08:00')

// ───────────── 现役 v1 config 形状（index.js DEFAULTS + 设计稿附录 A 记载的现役值：三餐 08:30/11:30/17:30、sleep 00:00–08:00；全部合成样值，零真账） ─────────────

const V1_CONFIG = {
  tickMs: 300000,
  dataDir: '',
  stateFile: '',
  moodFile: '',
  balanceFile: '',
  fishHome: '',
  applyToAll: false,
  targetRoot: '',
  targetSessionIds: [],
  allowRoots: [],
  denyRoots: ['E:\\demo\\workspace'],
  sectionName: 'dsh-body',
  sectionOrder: 8800,
  maxCatchUpHours: 12,
  missedGraceMinutes: 5,
  topUpEnabled: true,
  debug: false,
  sleep: { start: '00:00', end: '08:00' },
  rates: {},
  initial: {},
  meals: [
    { id: 'breakfast', label: '早饭', at: '08:30', windowMinutes: 90 },
    { id: 'lunch', label: '中饭', at: '11:30', windowMinutes: 90 },
    { id: 'dinner', label: '晚饭', at: '17:30', windowMinutes: 120 },
  ],
  tiers: [
    { min: 5, key: 'full', label: '吃饱', fill: 40, mood: 6 },
    { min: 2, key: 'seven', label: '七分饱', fill: 30, mood: 4 },
    { min: 0.5, key: 'three', label: '三分饱', fill: 15, mood: 2 },
    { min: 0.0000001, key: 'sip', label: '只喝到点水', fill: 5, mood: 0 },
  ],
  eventsFile: '',
  eventsEnabled: true,
  fastEnabled: true,
  fastSectionName: 'dsh-body:fast',
  fastSectionOrder: 8750,
  fastTtlMinutes: 120,
  fastMaxLines: 5,
  fastMaxChars: 300,
}

// σ 全组归零的观测场（确定性；traits spread 只影响峰高不影响锚时刻）——cfg.v2 覆盖路径自身也是被测面
const QUIET = {
  hunger: { sigma: 0 },
  energy: { sigma: 0 },
  mood: { sigma: 0 },
  anger: { sigma: 0 },
  sadness: { sigma: 0 },
}

/** 跑一个 config 若干天（固定种子、固定步长），返回逐帧五轴+seq 与词汇 */
function runCfg(cfg, { days = 1, stepMin = 1, seed = 7, startState = null, eventsAt = null } = {}) {
  const totalMin = days * 24 * 60
  let st = startState || defaultStateV2(T0)
  const frames = []
  const utterances = []
  const steps = Math.floor(totalMin / stepMin)
  for (let m = 0; m < steps; m++) {
    const evs = eventsAt ? eventsAt(m * stepMin, (m + 1) * stepMin) : []
    const r = tick(st, { nowMs: T0 + (m + 1) * stepMin * MIN, events: evs, cfg, tzOffsetMinutes: TZ, daySeed: seed })
    st = r.state
    frames.push([st.hunger, st.energy, st.mood, st.anger, st.sadness, st.seq])
    for (const u of r.utterances) utterances.push(u)
  }
  return { frames, utterances, state: st }
}

/** 早餐段 [06:00,08:34] 的 hunger 局部峰（分钟）——σ=0 时 hunger 贴基线带时滞爬升、被餐点截断，峰=吃饭前最后一拍 */
function breakfastPeakMinute(frames, stepMin = 1) {
  const lo = Math.floor((6 * 60) / stepMin)
  const hi = Math.floor((8 * 60 + 34) / stepMin)
  let best = lo
  for (let i = lo; i <= hi && i < frames.length; i++) if (frames[i][0] > frames[best][0]) best = i
  return (best + 1) * stepMin
}

// ───────────────────── K 系：配置兼容（mergeV2Cfg） ─────────────────────

test('K-1 现役 v1 config 不改一字 → v2 形状逐项消化 + 纯函数（两次逐位、不改入参）', () => {
  const before = JSON.stringify(V1_CONFIG)
  const out = mergeV2Cfg(V1_CONFIG)
  // meals：数组 → 对象（三餐锚 + 窗取最大 120 + grace 5）
  assert.deepEqual(out.meals, { breakfast: '08:30', lunch: '11:30', dinner: '17:30', windowMinutes: 120, graceMinutes: 5 })
  // tiers：数组 → tiers.meal 数据键（key 名照抄、fill/mood 照抄；v2 默认档保留共存）
  assert.equal(out.tiers.meal.full.fill, 40) // v1「吃饱」的 40，不是 v2 默认 full 的 30
  assert.equal(out.tiers.meal.full.mood, 6)
  assert.equal(out.tiers.meal.seven.fill, 30)
  assert.equal(out.tiers.meal.three.fill, 15)
  assert.equal(out.tiers.meal.sip.fill, 5)
  assert.equal(out.tiers.meal.sip.mood, 0)
  assert.equal(out.tiers.meal.feast.fill, 14) // v2 默认档未被破坏（数据键共存）——R11 量纲随动后 feast 默认 14（旧 40）
  assert.deepEqual(out.tiers.topup, mergeV2Cfg(null).tiers.topup) // topup 档默认原样
  // sleep 同形状透传；maxCatchUpHours(12h) → maxTickMinutes(720min)
  assert.deepEqual(out.sleep, { start: '00:00', end: '08:00' })
  assert.equal(out.maxTickMinutes, 720)
  // 未覆盖的 v2 参数保持默认
  assert.equal(out.vocab.dailyCap, 6)
  assert.equal(out.hunger.sigma, 5.0)
  assert.equal(out.mood.halfLifePosH, 4.5)
  // cfg.v2 子对象面（§9.4）：覆盖生效——cfg.v2.* 是唯一的 v2 过程参数通道（§9.4 的面 =
  // { traitsEpoch, hunger:{θ,σ}, …, traits, vocab }；meals/tiers/sleep 是 v1 键，走顶层消化）
  assert.equal(mergeV2Cfg({ ...V1_CONFIG, v2: { vocab: { dailyCap: 3 } } }).vocab.dailyCap, 3)
  assert.equal(mergeV2Cfg({ v2: { hunger: { sigma: 2 } } }).hunger.sigma, 2)
  assert.equal(mergeV2Cfg({ hunger: { sigma: 2 } }).hunger.sigma, 5, 'v2 形状键不在顶层消化面上（顶层只认 v1 键；v2 参数必须走 cfg.v2）')
  // 纯函数：两次调用逐位同；入参零改动
  assert.equal(JSON.stringify(mergeV2Cfg(V1_CONFIG)), JSON.stringify(mergeV2Cfg(V1_CONFIG)))
  assert.equal(JSON.stringify(V1_CONFIG), before, 'mergeV2Cfg 不改入参')
})

test('K-2 行为·三餐锚随 v1 meals 平移；cfg.v2.meals 覆盖赢 v1（三层优先级行为钉）', () => {
  const early = {
    ...V1_CONFIG,
    meals: [
      { id: 'breakfast', label: '早饭', at: '07:30', windowMinutes: 90 },
      { id: 'lunch', label: '中饭', at: '12:30', windowMinutes: 90 },
      { id: 'dinner', label: '晚饭', at: '18:30', windowMinutes: 120 },
    ],
  }
  const feed = (bAt) => (fromMin, toMin) => {
    const evs = []
    const mealAt = (h, m) => h * 60 + m
    const hit = (min) => min > fromMin && min <= toMin
    if (hit(mealAt(7, 35)) && bAt === '07:30') evs.push({ t: 'meal', id: 'breakfast', tier: 'full', label: '早饭' })
    if (hit(mealAt(8, 35)) && bAt === '08:30') evs.push({ t: 'meal', id: 'breakfast', tier: 'full', label: '早饭' })
    if (hit(mealAt(12, 35))) evs.push({ t: 'meal', id: 'lunch', tier: 'seven', label: '中饭' })
    if (hit(mealAt(18, 35))) evs.push({ t: 'meal', id: 'dinner', tier: 'three', label: '晚饭' })
    return evs
  }
  // 情形 A：v1 早 07:30（07:35 喂餐）→ σ=0 时 hunger 贴基线带时滞爬升、被餐点截断，
  // 早段峰 = 吃饭前最后一拍 ≈07:34（基线锚 06:45 之上是时滞爬升段）
  const cfgA = mergeV2Cfg({ ...early, v2: QUIET })
  const a = runCfg(cfgA, { days: 1, eventsAt: feed('07:30') })
  const peakA = breakfastPeakMinute(a.frames)
  assert.ok(peakA >= 435 && peakA <= 454, `v1 早 07:30 的早峰应贴餐点（07:35 前最后一拍；实测 ${Math.floor(peakA / 60)}:${String(peakA % 60).padStart(2, '0')}）`)
  // 情形 B：cfg.v2.meals.breakfast='08:30' 覆盖 v1（08:35 喂餐）→ 峰平移到 ≈08:34（v2 赢 v1）
  const cfgB = mergeV2Cfg({ ...early, v2: { ...QUIET, meals: { breakfast: '08:30' } } })
  assert.equal(cfgB.meals.breakfast, '08:30')
  const b = runCfg(cfgB, { days: 1, eventsAt: feed('08:30') })
  const peakB = breakfastPeakMinute(b.frames)
  assert.ok(peakB >= 495 && peakB <= 514, `覆盖后早峰应平移到 08:35 餐点前（实测 ${Math.floor(peakB / 60)}:${String(peakB % 60).padStart(2, '0')}）`)
  // 情形 C：不消化时的对照——v1 meals 数组若被裸深合并整替换，早峰锚会失明（此处只锁 A/B 差 ≥40 分钟）
  assert.ok(Math.abs(peakB - peakA) >= 40, `覆盖要真的平移峰（${peakA} → ${peakB}）`)
})

test('K-3 行为·饭钱档位：v1 tierKey 直查消化表（fill/mood 照抄），无键 fallback 落 v1 full 档', () => {
  const cfg = mergeV2Cfg({ ...V1_CONFIG, v2: QUIET })
  const at = T0 + 12 * HOUR + 35 * MIN
  const run1 = (tier) => {
    const st = { ...defaultStateV2(at - MIN), hunger: 50 }
    return tick(st, { nowMs: at, events: [{ t: 'meal', id: 'lunch', tier, label: '中饭' }], cfg, tzOffsetMinutes: TZ, daySeed: 7 })
  }
  const seven = run1('seven').state
  assert.ok(seven.hunger > 17.5 && seven.hunger < 21.5, `seven fill=30（50−30±回归；实测 ${seven.hunger.toFixed(2)}）`)
  // mood=4 进记忆库后同拍衰减一次（半存期 4.5h 的解析值；Q3 不对称韧性的公式复用）
  assert.ok(
    Math.abs(seven.echoPos - 4 * Math.exp(-(Math.log(2) / 4.5) / 60)) < 1e-9,
    `seven mood=4 进记忆库（v1 档位 mood 照抄；实测 ${seven.echoPos.toFixed(4)}）`,
  )
  const sip = run1('sip').state
  assert.ok(sip.hunger > 43 && sip.hunger < 46, `sip fill=5（实测 ${sip.hunger.toFixed(2)}）`)
  assert.equal(sip.echoPos, 0, 'sip（只喝到点水）mood=0，承 v1')
  const feast = run1('feast').state // feast 是 v2 原生键（数据键共存）→ 直查落 v2 默认档 14（R11 量纲随动；旧 40）
  assert.ok(feast.hunger > 33 && feast.hunger < 39, `feast 落 v2 默认档 14（实测 ${feast.hunger.toFixed(2)}；50−14±回归）`)
  const unknown = run1('banquet').state // 完全无名的键 → fallback cfg.tiers.meal.full = v1 的 40
  assert.ok(unknown.hunger > 7.5 && unknown.hunger < 12, `无名键 fallback 落 v1 full=40（实测 ${unknown.hunger.toFixed(2)}）`)
})

test('K-4 行为·睡眠窗透传：v1 sleep 23:00–08:00 → 窗内回血，00:00 窗对照在 23:30 照掉', () => {
  const at = T0 + 23 * HOUR + 30 * MIN // 23:30
  const run1 = (sleep) => {
    const cfg = mergeV2Cfg({ ...V1_CONFIG, sleep, v2: QUIET })
    const st = { ...defaultStateV2(at - MIN), energy: 70 }
    return tick(st, { nowMs: at, events: [], cfg, tzOffsetMinutes: TZ, daySeed: 7 }).state
  }
  const inWindow = run1({ start: '23:00', end: '08:00' })
  assert.ok(inWindow.energy > 70.5, `23:30 在 23:00–08:00 窗内应大步回血（+${(inWindow.energy - 70).toFixed(2)}）`)
  const outWindow = run1({ start: '00:00', end: '08:00' })
  assert.ok(outWindow.energy < 70, `23:30 不在 00:00–08:00 窗内，精力照掉（${(outWindow.energy - 70).toFixed(2)}）`)
  assert.ok(inWindow.energy - outWindow.energy > 1, '两窗一拍差要显著（θ×2 + 回血 15/h 的窗内项）')
})

test('K-5 行为·漏餐手术窗：grace 生效 + windowMinutes 取三餐最大（分歧时刻=早餐 510+120+grace）', () => {
  // σ=0、无事件、mealsEaten 空：deadline 前基线走「预期轨道」，deadline 后转漏餐手术（锚 +14 抬升）
  const runByGrace = (grace) => {
    const cfg = mergeV2Cfg({ ...V1_CONFIG, missedGraceMinutes: grace, v2: QUIET })
    return runCfg(cfg, { days: 1 }).frames
  }
  const a = runByGrace(5)
  const b = runByGrace(120)
  let split = -1
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i][0] - b[i][0]) > 1e-9) {
      split = (i + 1)
      break
    }
  }
  // 早餐 deadline = breakfast(510=08:30) + windowMinutes + grace；win 取三餐最大 120 → grace=5 时 635（10:35）
  // 首分歧 = deadline 后第一拍（nowMin > deadline 才判漏）。若 win 错取了 lunch 的 90，分歧会提前到 605（10:05）——本钉把它挡回「取最大」
  assert.ok(split >= 634 && split <= 646, `曲线分歧应落在 10:35 附近（deadline=510+120+5；实测第 ${split} 分钟 ≈ ${Math.floor(split / 60)}:${String(split % 60).padStart(2, '0')}）`)
})

test('K-6 v1-only 宿主键面不影响核输出（喂与不喂逐位同）', () => {
  const withNoise = {
    ...V1_CONFIG,
    tickMs: 777,
    fastSectionName: 'x:fast',
    fastMaxLines: 1,
    sectionOrder: 1,
    denyRoots: [],
    allowRoots: ['E:\\elsewhere'],
    targetSessionIds: ['session-abc'],
    extraUnknownKey: { a: 1 },
    rates: { hungerPerHourAwake: 999, energyDrainPerHour: 999 },
    initial: { mood: -99, hunger: 99 },
    topUpEnabled: false,
    debug: true,
  }
  const feed = (fromMin, toMin) => {
    const evs = []
    for (const [h, tier] of [[8, 'full'], [12, 'seven'], [18, 'three']]) {
      const min = h * 60 + 35
      if (min > fromMin && min <= toMin) evs.push({ t: 'meal', id: h === 8 ? 'breakfast' : h === 12 ? 'lunch' : 'dinner', tier, label: '饭' })
    }
    if (10 * 60 > fromMin && 10 * 60 <= toMin) evs.push({ t: 'sprout', dominant: 'curious', level: 0.6 })
    return evs
  }
  const a = runCfg(mergeV2Cfg(V1_CONFIG), { days: 1, stepMin: 5, eventsAt: feed })
  const b = runCfg(mergeV2Cfg(withNoise), { days: 1, stepMin: 5, eventsAt: feed })
  assert.equal(JSON.stringify(a.frames), JSON.stringify(b.frames), 'v1-only 键不改变核动力学（逐帧逐位）')
  assert.deepEqual(a.utterances, b.utterances, '词汇逐位同')
})

test('K-7 坏配置不炸：非对象/cfg.v2 坏形/坏槽坏档/坏数字 → 出口完整 + 核内 clamp 兜底', () => {
  const dflt = mergeV2Cfg(null)
  for (const bad of [undefined, null, 'x', 42, [], true]) {
    const out = mergeV2Cfg(bad)
    assert.deepEqual(out, dflt, `坏整体（${JSON.stringify(bad)}）→ 纯默认`)
  }
  for (const badV2 of [null, 42, 'x', [], true]) {
    const out = mergeV2Cfg({ v2: badV2 })
    assert.equal(out.vocab.dailyCap, 6, `cfg.v2=${JSON.stringify(badV2)} → 忽略走默认`)
  }
  // 坏槽/坏档/坏时刻：认不出的跳过（走默认），不炸不猜
  const badSlots = mergeV2Cfg({
    meals: [{ id: 'lunch', at: '25:00', windowMinutes: 90 }, { id: 'supper', at: '21:00', windowMinutes: 60 }, { id: 'dinner', at: 'nope' }],
    tiers: [{ min: 1 }, { key: '', fill: 9 }, { key: 'full', fill: 'x' }, { key: 'seven', fill: 30 }],
    sleep: { start: 'nope', end: '8:00' },
  })
  // 三餐只认 breakfast/lunch/dinner 且 at 合法：supper 是未知 id 跳过、lunch '25:00' 非法跳过、
  // dinner 'nope' 非法跳过 → 本组无有效槽 → meals 整键不产，mergeCfg 落默认
  assert.equal(badSlots.meals.dinner, '17:30', '坏槽全跳过 → 三餐落默认')
  assert.equal(badSlots.meals.lunch, '11:30', 'at 非法的槽跳过（该槽落默认）')
  assert.equal(badSlots.meals.windowMinutes, 60, '窗默认（本组无有效槽可取最大）')
  assert.equal(mergeV2Cfg({ meals: [{ id: 'lunch', at: '25:00' }] }).meals.lunch, '11:30', '全槽无效 → 该槽落默认')
  assert.equal(badSlots.tiers.meal.seven.fill, 30, '有效档照收')
  assert.equal(badSlots.tiers.meal.full.fill, 10, 'fill 无效的档整条跳过 → full 落 v2 默认 10（R11 量纲随动，旧 30；v1 的 40 只经有效档覆盖，见 K-1）')
  assert.equal(badSlots.sleep.start, '00:00', 'sleep 非法字段跳过走默认')
  assert.equal(badSlots.sleep.end, '8:00', '8:00（分钟一位）合法收下且原样透传（宽松 parseHHMM 口径承 v1；消化层不重写用户字符串）')
  // 已知边界（记因，非病）：cfg.v2 面是 v2 形状专用，v1 数组形状塞进 cfg.v2 会按 deepInto 整替换——
  // 行为退化（三餐锚失明）但不炸；v1 键的正确通道是 config 顶层（K-2/K-3 已钉消化路径）
  const mislaid = mergeV2Cfg({ v2: { meals: [{ id: 'lunch', at: '11:30' }] } })
  assert.ok(Array.isArray(mislaid.meals), 'v1 数组进 cfg.v2 → 整替换（已知边界，适配层不得这样喂）')
  // 坏数字透传（清洗是设置页职责）+ 核内 clamp 兜底不出界（C0-3）
  const badNum = mergeV2Cfg({ ...V1_CONFIG, v2: { hunger: { sigma: 'abc' }, mood: { kappa: null } } })
  assert.equal(badNum.hunger.sigma, 'abc')
  let st = defaultStateV2(T0)
  for (let m = 1; m <= 3; m++) {
    const r = tick(st, { nowMs: T0 + m * MIN, events: [{ t: 'insult' }], cfg: badNum, tzOffsetMinutes: TZ })
    st = r.state
    for (const [v, lo, hi] of [[st.hunger, 0, 100], [st.energy, 0, 100], [st.mood, -100, 100], [st.anger, 0, 100], [st.sadness, 0, 100]]) {
      assert.ok(v >= lo && v <= hi && Number.isFinite(v), `坏数字下五轴仍在界内（${v}）`)
    }
  }
})

// ───────────────────── M 系：state v1→v2 迁移（migrateStateV1toV2） ─────────────────────

const LAST_TICK = '2026-11-30T11:45:00.000Z' // 北京 19:45（设计稿考古读数时刻；合成样值）
const V1_STATE = {
  version: 1,
  hunger: 30,
  energy: 80,
  mood: -6,
  anger: 4,
  sadness: 7,
  lastTick: LAST_TICK,
  lastActiveAt: '2026-11-30T11:40:00.000Z',
  lastMeal: { id: 'dinner', label: '晚饭', at: '2026-11-30T10:30:00.000Z', tier: 'full', tierLabel: '吃饱', fill: 40, balance: 12.5 },
  mealsToday: ['2026-11-30:breakfast', '2026-11-30:lunch', '2026-11-30:dinner'],
  missed: [],
  missedKeys: [],
  lastMissedAt: '2026-11-27T10:00:00.000Z',
  lastMissedLabels: ['午饭'],
  moodEventsConsumed: 105,
  lastMoodEvent: { at: '2026-11-30T09:00:00.000Z', kind: 'sprout', text: '心头一动', detail: { seedId: 's1', dominant: 'curious', level: 0.6 }, source: 'dsh-remember' },
  lastSeenBalance: 12.5,
  lastTopUp: { at: '2026-11-30T08:00:00.000Z', amount: 20, fill: 45, mood: 12, tierLabel: '一大勺' },
  topUpCount: 18,
}
const NOW = Date.parse('2026-11-30T19:46:00+08:00')
const SEED = 777

test('M-1 迁移字段逐项映射：五驱力/弹簧/账面时刻换轴/丢弃面不在输出', () => {
  const mig = migrateStateV1toV2(V1_STATE, NOW, SEED)
  // 版本与相位
  assert.equal(mig.v, 2)
  assert.equal(mig.seq, SEED)
  assert.equal(mig.atMs, Date.parse(LAST_TICK), 'lastTick(ISO) → atMs（不是迁移时刻）')
  // 五驱力 + 零跳变核心：mood 直入弹簧、动量/记忆库清零、显示读数与 v1 逐位同
  assert.equal(mig.hunger, 30)
  assert.equal(mig.energy, 80)
  assert.equal(mig.moodSpring, -6)
  assert.equal(mig.moodV, 0)
  assert.equal(mig.echoPos, 0)
  assert.equal(mig.echoNeg, 0)
  assert.equal(mig.mood, -6, '显示读数 = spring + echo ≡ v1.mood（迁移瞬间零跳变）')
  assert.equal(mig.anger, 4)
  assert.equal(mig.sadness, 7)
  assert.equal(mig.dayMoodEventSum, 0)
  // 餐槽键同形搬运（`${dayKey}:${mealId}`，v1 mealSlotDayKey 与 v2 eatMeal 同构）
  assert.deepEqual(mig.mealsEaten, ['2026-11-30:breakfast', '2026-11-30:lunch', '2026-11-30:dinner'])
  assert.equal(mig.missedCountToday, 0)
  assert.equal(mig.lastMissedAtMs, Date.parse('2026-11-27T10:00:00.000Z'))
  // lastMeal/lastTopUp：at(ISO) → atMs，fill/账面照搬
  assert.deepEqual(mig.lastMeal, { atMs: Date.parse('2026-11-30T10:30:00.000Z'), id: 'dinner', label: '晚饭', tier: 'full', fill: 40 })
  assert.deepEqual(mig.lastTopUp, { atMs: Date.parse('2026-11-30T08:00:00.000Z'), amount: 20, fill: 45, mood: 12, tierLabel: '一大勺' })
  // lastMoodEvent：时刻换轴、账面保留
  assert.equal(mig.lastMoodEvent.atMs, Date.parse('2026-11-30T09:00:00.000Z'))
  assert.equal(mig.lastMoodEvent.kind, 'sprout')
  assert.equal(mig.lastMoodEvent.source, 'dsh-remember')
  assert.equal(mig.lastMoodEvent.at, undefined, '旧 at 轴移除（只留 atMs）')
  // 活动信号 + 计数
  assert.equal(mig.lastHostActiveAtMs, Date.parse('2026-11-30T11:40:00.000Z'))
  assert.equal(mig.topUpCount, 18)
  // v1 没有的 v2 面：清零/空起
  assert.equal(mig.silenceCountToday, 0)
  assert.equal(mig.lastSilenceAtMs, null)
  assert.equal(mig.lastNegativeEventAtMs, null)
  assert.deepEqual(mig.pendingA, [])
  assert.deepEqual(mig.pendingS, [])
  assert.deepEqual(mig.buckets, {})
  assert.equal(mig.stateEmitCountToday, 0)
  assert.deepEqual(mig.recentTexts, [])
  assert.deepEqual(mig.histH, [])
  assert.deepEqual(mig.histE, [])
  // 武装推导：hunger 30 < 60/65 → 双武装；energy 80 > 35 → 武装
  assert.equal(mig.armedHunger70, true)
  assert.equal(mig.armedHunger75, true)
  assert.equal(mig.armedEnergy25, true)
  // 丢弃面：v2 核不管的键不进迁移输出
  for (const k of ['version', 'lastSeenBalance', 'moodEventsConsumed', 'missedKeys', 'lastMissedLabels', 'lastActiveAt', 'lastTick']) {
    assert.ok(!(k in mig), `v1 键 ${k} 不进 v2 输出（丢弃面或换轴）`)
  }
})

test('M-2 迁移零跳变·读数容差：首拍五轴位移 ≤ 容差 + 连 5 拍不发散', () => {
  const mig = migrateStateV1toV2(V1_STATE, NOW, SEED)
  const last = { hunger: 30, energy: 80, mood: -6, anger: 4, sadness: 7 }
  // 容差记因（一拍界 = θ·|B−X|/60 + σ·√(dt/60)，dt=1min）：
  //   hunger ≤ 0.8·60/60 + 5·0.129 ≈ 1.45 → 3；energy ≤ 1.2·30/60 + 3.5·0.129 ≈ 1.05 → 3；
  //   mood ≤ 2.2·0.129 + 动量一步 ≈ 0.6 → 2；anger ≤ 1.2·0.129 + 回归 ≈ 0.35 → 2；sadness ≤ 0.3 → 2
  const band1 = { hunger: 3, energy: 3, mood: 2, anger: 2, sadness: 2 }
  const axes = ['hunger', 'energy', 'mood', 'anger', 'sadness']
  let st = mig
  for (let m = 1; m <= 5; m++) {
    const r = tick(st, { nowMs: NOW + m * MIN, events: [], cfg: {}, tzOffsetMinutes: TZ, daySeed: SEED })
    st = r.state
    const band = m === 1 ? band1 : { hunger: 4, energy: 4, mood: 3, anger: 2, sadness: 2 } // 连拍累计游走 √m 放大
    for (const ax of axes) {
      assert.ok(Math.abs(st[ax] - last[ax]) <= band[ax], `迁移后第 ${m} 拍 ${ax} 位移 ${Math.abs(st[ax] - last[ax]).toFixed(3)} ≤ ${band[ax]}`)
    }
  }
})

test('M-3 迁移零跳变·纯形状翻译：migrated ≡ 手摆 v2 基准（无隐藏动力学状态）', () => {
  const mig = migrateStateV1toV2(V1_STATE, NOW, SEED)
  // 手摆基准 = defaultStateV2 底 + 与迁移同值的五驱力/账面 + 同一 armed 推导 + 同 seq
  const hand = {
    ...defaultStateV2(NOW),
    seq: SEED,
    atMs: Date.parse(LAST_TICK),
    hunger: 30,
    energy: 80,
    moodSpring: -6,
    mood: -6,
    anger: 4,
    sadness: 7,
    mealsEaten: ['2026-11-30:breakfast', '2026-11-30:lunch', '2026-11-30:dinner'],
    lastMissedAtMs: Date.parse('2026-11-27T10:00:00.000Z'),
    lastHostActiveAtMs: Date.parse('2026-11-30T11:40:00.000Z'),
    armedHunger70: true,
    armedHunger75: true,
    armedEnergy25: true,
    topUpCount: 18,
    lastTopUp: { atMs: Date.parse('2026-11-30T08:00:00.000Z'), amount: 20, fill: 45, mood: 12, tierLabel: '一大勺' },
    lastMeal: { atMs: Date.parse('2026-11-30T10:30:00.000Z'), id: 'dinner', label: '晚饭', tier: 'full', fill: 40 },
    lastMoodEvent: { kind: 'sprout', text: '心头一动', detail: { seedId: 's1', dominant: 'curious', level: 0.6 }, source: 'dsh-remember', atMs: Date.parse('2026-11-30T09:00:00.000Z') },
  }
  assert.deepEqual(mig, hand, '迁移是纯形状翻译：逐字段等于「defaultStateV2 + 同值手摆」，不引入任何隐藏偏置')
  // 且两者喂核首拍逐位同（形状翻译的动力学推论）
  const a = tick(mig, { nowMs: NOW + MIN, events: [], cfg: {}, tzOffsetMinutes: TZ, daySeed: SEED })
  const b = tick(hand, { nowMs: NOW + MIN, events: [], cfg: {}, tzOffsetMinutes: TZ, daySeed: SEED })
  assert.equal(JSON.stringify(a), JSON.stringify(b), '同形状 → 同首拍（逐位）')
})

test('M-4 坏 v1 钳位兜底：非对象/缺字段/超界/坏类型/坏时刻逐项兜底', () => {
  const NOW2 = Date.parse('2026-12-01T08:00:00+08:00')
  // 整体非对象 → 纯默认
  assert.deepEqual(migrateStateV1toV2(null, NOW2, 1), defaultStateV2(NOW2))
  assert.deepEqual(migrateStateV1toV2(undefined, NOW2, 1), defaultStateV2(NOW2))
  assert.deepEqual(migrateStateV1toV2(42, NOW2, 1), defaultStateV2(NOW2))
  assert.deepEqual(migrateStateV1toV2('x', NOW2, 1), defaultStateV2(NOW2))
  // 缺字段 → 该字段走默认（hunger 25 / energy 78 / mood 0 / anger 0 / sadness 0），atMs 兜迁移时刻
  const empty = migrateStateV1toV2({}, NOW2, 1)
  assert.equal(empty.hunger, 25)
  assert.equal(empty.energy, 78)
  assert.equal(empty.moodSpring, 0)
  assert.equal(empty.anger, 0)
  assert.equal(empty.sadness, 0)
  assert.equal(empty.atMs, NOW2)
  assert.equal(empty.seq, 1)
  // 超界 → clamp 进域
  const over = migrateStateV1toV2({ hunger: 150, energy: -20, mood: -250, anger: -5, sadness: 200 }, NOW2, 1)
  assert.equal(over.hunger, 100)
  assert.equal(over.energy, 0)
  assert.equal(over.mood, -100)
  assert.equal(over.moodSpring, -100)
  assert.equal(over.anger, 0)
  assert.equal(over.sadness, 100)
  // 坏类型/缺失（null/空串按缺失兜默认，Number(null)=0 的陷阱要挡掉）→ 默认（不猜）
  const badType = migrateStateV1toV2({ hunger: 'abc', energy: null, mood: NaN, anger: {}, sadness: 'x' }, NOW2, 1)
  assert.equal(badType.hunger, 25)
  assert.equal(badType.energy, 78)
  assert.equal(badType.mood, 0)
  assert.equal(badType.anger, 0)
  assert.equal(badType.sadness, 0)
  // 坏时刻：lastTick 解析失败 → atMs=nowMs；账面时刻认不出 → 整条置 null（不谎报）
  const badTime = migrateStateV1toV2(
    { lastTick: 'not-a-date', lastMeal: { at: 'x', id: 'lunch', label: '中饭', fill: 30 }, lastTopUp: { at: 'x', amount: 5 }, lastMoodEvent: { at: 'x', kind: 'praise' }, lastMissedAt: 'x', lastActiveAt: 'x' },
    NOW2,
    1,
  )
  assert.equal(badTime.atMs, NOW2)
  assert.equal(badTime.lastMeal, null)
  assert.equal(badTime.lastTopUp, null)
  assert.equal(badTime.lastMoodEvent, null)
  assert.equal(badTime.lastMissedAtMs, null)
  assert.equal(badTime.lastHostActiveAtMs, null)
  // missed 三形态：数组 → 长度；数字 → 钳位 [0,3]；其它 → 0
  assert.equal(migrateStateV1toV2({ missed: ['午饭', '晚饭'] }, NOW2, 1).missedCountToday, 2)
  assert.equal(migrateStateV1toV2({ missed: 7 }, NOW2, 1).missedCountToday, 3)
  assert.equal(migrateStateV1toV2({ missed: 'x' }, NOW2, 1).missedCountToday, 0)
  // lastTick 数字形（防御性）：直接收
  assert.equal(migrateStateV1toV2({ lastTick: 123456789 }, NOW2, 1).atMs, 123456789)
  // 高读数武装推导：hunger 80 → 不武装（不重复报 v1 已报过的饿）；energy 20 → 不武装
  const high = migrateStateV1toV2({ hunger: 80, energy: 20 }, NOW2, 1)
  assert.equal(high.armedHunger70, false)
  assert.equal(high.armedHunger75, false)
  assert.equal(high.armedEnergy25, false)
})

test('M-5 迁移确定性：同 (v1,nowMs,daySeed) 逐位；seq=daySeed>>>0；换种子换相位', () => {
  const a = migrateStateV1toV2(V1_STATE, NOW, SEED)
  const b = migrateStateV1toV2(V1_STATE, NOW, SEED)
  assert.equal(JSON.stringify(a), JSON.stringify(b), '同输入两次迁移逐位相同')
  assert.equal(a.seq, SEED >>> 0)
  const c = migrateStateV1toV2(V1_STATE, NOW, SEED + 1)
  assert.equal(c.seq, (SEED + 1) >>> 0)
  assert.notEqual(a.seq, c.seq, '换 daySeed → 换随机相位（跨日迁移不共用抽签序）')
  assert.equal(JSON.stringify({ ...a, seq: 0 }), JSON.stringify({ ...c, seq: 0 }), '除 seq 相位外形状逐位同')
})

test('M-6 衔接·现役 config + 现役 state 一起喂 v2 核照跑 2 天（C0-9 完整形态）', () => {
  const cfg = mergeV2Cfg(V1_CONFIG) // 现役 config 不改一字
  const seed = daySeedOf('2026-12-01', 0) // 迁移相位用当日日种子（与 traitsForDay 同源）
  let st = migrateStateV1toV2(V1_STATE, T0, seed) // 现役 state 原样迁移
  st = { ...st, atMs: T0 - 5 * MIN } // 首拍拍距 5 分钟（现役 tickMs 心跳）
  const eventsAt = (fromMin, toMin) => {
    const evs = []
    for (const [h, tier] of [[8, 'full'], [11, 'seven'], [17, 'three']]) {
      const min = h * 60 + 35
      if (min > fromMin && min <= toMin) evs.push({ t: 'meal', id: h === 8 ? 'breakfast' : h === 11 ? 'lunch' : 'dinner', tier, label: '饭' })
    }
    if (10 * 60 > fromMin && 10 * 60 <= toMin) evs.push({ t: 'sprout', dominant: 'curious', level: 0.6 })
    if (15 * 60 > fromMin && 15 * 60 <= toMin) evs.push({ t: 'topup', amount: 20 })
    if (14 * 60 > fromMin && 14 * 60 <= toMin) evs.push({ t: 'missed', labels: ['加餐'] })
    for (let h = 9; h <= 18; h++) {
      const min = h * 60
      if (min > fromMin && min <= toMin) evs.push({ t: 'activity' })
    }
    return evs
  }
  let frames = 0
  let stateUtter = 0
  for (let m = 0; m < 2 * 24 * 60; m += 5) {
    const r = tick(st, { nowMs: T0 + (m + 5) * MIN, events: eventsAt(m, m + 5), cfg, tzOffsetMinutes: TZ })
    st = r.state
    frames++
    stateUtter += r.utterances.length
    for (const [v, lo, hi] of [[st.hunger, 0, 100], [st.energy, 0, 100], [st.mood, -100, 100], [st.anger, 0, 100], [st.sadness, 0, 100]]) {
      assert.ok(v >= lo && v <= hi && Number.isFinite(v), `2 天逐拍界内（第 ${m + 5} 分钟：${v}）`)
    }
  }
  assert.equal(frames, 2 * 24 * 12)
  assert.ok(st.seq > seed, 'seq 从迁移相位继续增长（随机消费序在案）')
  assert.ok(stateUtter > 0, '迁移态上词汇通路活着（餐句/状态句在产）')
  assert.equal(st.v, 2)
})
