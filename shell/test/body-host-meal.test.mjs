/**
 * shell/test/body-host-meal.test.mjs —— R9 三餐喂核 钉（2026-12-02）。
 *
 * 病根（维护者实报「吃饭没减饥饿」）：shell/body-host.mjs 只喂 sprout/topup 两类事件，
 * 三餐 meal 事件从来没人喂核 → 核的 meal 分支（body-v2.mjs:805-822）永不执行 → hunger 只涨不降、
 * mealsEaten 停在旧日。核零改，本批补齐「喂」。
 *
 * 钉面（五颗，全部临时目录夹具；核零改、v1 index.js 零改）：
 *   ① 到点吃：窗口内 + 该槽没吃 → 喂 {t:'meal', tier, id, label, fill} → 核减 hunger
 *      + mealsEaten 加今日键 + 词汇行落 body-events（kind=meal，文案带餐名）；
 *   ② 已吃过不判到点/不判漏：今日该槽已在 mealsEaten → 既不喂 meal 也不喂 missed；
 *   ③ 同餐不重喂：下一拍同窗口内重跑 → 零 meal 事件、mealsEaten 不重复、零新词汇行；
 *   ④ 漏餐：窗口已过且没吃 → 喂 {t:'missed', labels} → 核 anger/sadness 冲击 + missedCountToday 加
 *      + 漏餐词汇；下一拍同槽不重喂（侧账 missedFedKeys 记键）；
 *   ⑤ 档位映射（纯函数）：同名键直用 / 无 tiers 时按 fill 最近邻 / 读不出余额落 light（照吃不假）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tickOnce, mealPlanOf, mealTierKeyOf } from '../body-host.mjs'
import { atomicWriteJson } from '../../dsh-remember/lib/store.js'
import { tempHome, cleanup } from './helpers.mjs'

/** 确定性时刻（东八区）：12:40 = 中饭窗口内（11:30 + 90min）；15:00 = 早饭/中饭窗口都已过。 */
const T_MEAL = new Date('2026-12-02T12:40:00+08:00').getTime()
const T_MEAL_NEXT = T_MEAL + 60_000
const T_MISS = new Date('2026-12-02T15:00:00+08:00').getTime()
const T_MISS_NEXT = T_MISS + 60_000
const DAY = '2026-12-02'
const PREV_DAY = '2026-12-01'

/** v1 state 夹具（body.js defaultState 形状；mealsToday 是 v1 的吃账，迁移进 v2 的 mealsEaten）。 */
function v1State(atMs, mealsToday) {
  return {
    version: 1,
    hunger: 42.5,
    energy: 81.25,
    mood: -7.5,
    anger: 0,
    sadness: 0,
    lastTick: new Date(atMs).toISOString(),
    lastActiveAt: new Date(atMs - 30 * 60_000).toISOString(),
    lastMeal: {
      at: new Date(atMs - 20 * 3600_000).toISOString(),
      id: 'dinner',
      label: '晚饭',
      tier: 'full',
      tierLabel: '一顿正餐',
      fill: 40,
      balance: 8,
      topUp: false,
    },
    mealsToday,
    missed: [],
    missedKeys: [],
    lastMissedAt: null,
    lastMissedLabels: [],
    moodEventsConsumed: 0,
    lastSeenBalance: 8,
    topUpCount: 0,
  }
}

/** 现役形状 v1 config（C0-9：不改一字照跑；三餐窗口/档位均为 v1 DEFAULTS 同族）。 */
function v1Config() {
  return {
    tickMs: 60_000,
    meals: [
      { id: 'breakfast', label: '早饭', at: '08:30', windowMinutes: 90 },
      { id: 'lunch', label: '中饭', at: '11:30', windowMinutes: 90 },
      { id: 'dinner', label: '晚饭', at: '17:30', windowMinutes: 120 },
    ],
    tiers: [
      { min: 5, key: 'full', fill: 40, mood: 6, label: '一顿正餐' },
      { min: 2, key: 'seven', fill: 30, mood: 4, label: '七分饱' },
      { min: 0.5, key: 'three', fill: 15, mood: 2, label: '垫了垫' },
      { min: 0.0000001, key: 'sip', fill: 5, mood: 0, label: '喝了点水' },
    ],
    sleep: { start: '00:00', end: '08:00' },
    maxCatchUpHours: 12,
    missedGraceMinutes: 5,
    topUpEnabled: false, // 本套件只钉三餐面，不混余额加饭接线
  }
}

/** 余额账夹具（store.js readBalance 只认 lastBalance）。 */
function writeUsageFile(home, lastBalance) {
  writeFileSync(join(home, '.dshw-usage.json'), JSON.stringify({ lastBalance, date: DAY }), 'utf8')
}

function bodyHomeFixture({ atMs, mealsToday }) {
  const { home } = tempHome()
  const bodyHome = join(home, '.dsh-body')
  mkdirSync(bodyHome, { recursive: true })
  atomicWriteJson(join(bodyHome, 'state.json'), v1State(atMs, mealsToday), 0o600)
  atomicWriteJson(join(bodyHome, 'config.json'), v1Config(), 0o600)
  writeUsageFile(home, 8) // 余额 8 → v1 档位 full（fill 40）
  return { home, bodyHome, eventsFile: join(bodyHome, 'body-events.jsonl') }
}

function vocabKinds(file) {
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l))
}

test('① 到点吃：中饭窗口内 + 今日没吃 → meal 事件喂核 → hunger 降 + mealsEaten 加今日键 + 词汇行落账', async () => {
  const fx = bodyHomeFixture({ atMs: T_MEAL - 60_000, mealsToday: [`${PREV_DAY}:breakfast`, `${PREV_DAY}:lunch`, `${PREV_DAY}:dinner`, `${DAY}:breakfast`] })
  try {
    const logs = []
    const r = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T_MEAL, log: (m) => logs.push(m) })
    const meal = r.events.find((e) => e.t === 'meal')
    assert.ok(meal, 'meal 事件已喂核（本轮接线的核心断言）')
    assert.equal(meal.id, 'lunch', '喂的是窗口内的中饭槽')
    assert.equal(meal.label, '中饭', '餐名取自 config（v1 同源标签）')
    assert.equal(meal.tier, 'full', '余额 8 → v1 档位 full（同名键直用）')
    assert.equal(meal.fill, 40, '份量 = 配置档位的 fill（核按 tier 键取同一份量）')
    assert.ok(!r.events.some((e) => e.t === 'missed'), '早饭今日已吃 → 不判漏餐')
    // 核 meal 分支四个落点：hunger 降 / mealsEaten 加键 / 词汇 / lastMeal 更新
    assert.ok(r.state.hunger < 10, `核减 hunger（42.5 → ${r.state.hunger.toFixed(2)}，fill 40）`)
    assert.ok(r.state.mealsEaten.includes(`${DAY}:lunch`), 'mealsEaten 记今日中饭（核的账键 `${civ.dayKey}:${id}`）')
    assert.ok(r.utterances.some((u) => u.kind === 'meal'), '核出 meal 词汇')
    const lines = vocabKinds(fx.eventsFile)
    assert.ok(lines.some((l) => l.kind === 'meal' && l.text.includes('中饭')), '词汇行落 body-events（kind=meal，文案带餐名）')
    assert.ok(logs.some((m) => m.includes('三餐检测')), '真话面：三餐检测日志在场')
    const written = JSON.parse(readFileSync(join(fx.bodyHome, 'state.json'), 'utf8'))
    assert.ok(written.mealsEaten.includes(`${DAY}:lunch`), 'state.json 落盘也带今日中饭（壳正常写）')
  } finally {
    cleanup(fx.home)
  }
})

test('② 已吃过不判到点也不判漏：今日该槽在 mealsEaten → 零 meal 零 missed（核的账键为判据）', async () => {
  const fx = bodyHomeFixture({ atMs: T_MEAL - 60_000, mealsToday: [`${DAY}:breakfast`, `${DAY}:lunch`] })
  try {
    const r = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T_MEAL, log: () => {} })
    assert.equal(r.events.length, 0, '今日早饭中饭都吃过 → 本拍零归一事件')
    assert.ok(!r.state.mealsEaten.includes(`${DAY}:dinner`), '晚饭键没被顺带写（窗口未到）')
  } finally {
    cleanup(fx.home)
  }
})

test('③ 同餐不重喂：下一拍还在中饭窗口内 → 零 meal 事件、mealsEaten 不重复、零新词汇行', async () => {
  const fx = bodyHomeFixture({ atMs: T_MEAL - 60_000, mealsToday: [`${DAY}:breakfast`] })
  try {
    const r1 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T_MEAL, log: () => {} })
    assert.equal(r1.events.filter((e) => e.t === 'meal').length, 1, '首拍喂一顿')
    const afterFirst = vocabKinds(fx.eventsFile).length
    assert.equal(r1.state.mealsEaten.filter((k) => k === `${DAY}:lunch`).length, 1, '中饭键只一条')
    const r2 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T_MEAL_NEXT, log: () => {} })
    assert.equal(r2.events.filter((e) => e.t === 'meal').length, 0, '第二拍不重喂（mealsEaten 已有今日中饭）')
    assert.equal(r2.state.mealsEaten.filter((k) => k === `${DAY}:lunch`).length, 1, '账键不重复')
    assert.equal(vocabKinds(fx.eventsFile).length, afterFirst, '零新词汇行（第二拍无 meal 产出）')
  } finally {
    cleanup(fx.home)
  }
})

test('④ 漏餐喂 missed：窗口已过且没吃 → 核 anger/sadness 冲击 + missedCountToday 加；下一拍同槽不重喂', async () => {
  const fx = bodyHomeFixture({ atMs: T_MISS - 60_000, mealsToday: [`${PREV_DAY}:breakfast`, `${PREV_DAY}:lunch`, `${PREV_DAY}:dinner`] })
  try {
    const logs = []
    const r1 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T_MISS, log: (m) => logs.push(m) })
    const missed = r1.events.find((e) => e.t === 'missed')
    assert.ok(missed, 'missed 事件已喂核（漏餐走 v2 路径）')
    assert.deepEqual(missed.labels, ['早饭', '中饭'], '早饭中饭窗口都过了且没吃')
    assert.equal(r1.events.filter((e) => e.t === 'meal').length, 0, '窗口已过 = 不再喂 meal')
    assert.equal(r1.state.missedCountToday, 2, '核的漏餐账加 2（missedCountToday）')
    assert.ok(r1.state.anger > 0 && r1.state.sadness > 0, `anger/sadness 有冲击（${r1.state.anger.toFixed(2)}/${r1.state.sadness.toFixed(2)}）`)
    assert.ok(r1.utterances.some((u) => u.kind === 'missed'), '核出漏餐词汇')
    assert.ok(vocabKinds(fx.eventsFile).some((l) => l.kind === 'missed'), '词汇行落 body-events（kind=missed）')
    assert.ok(logs.some((m) => m.includes('漏餐检测')), '真话面：漏餐检测日志在场')
    const side = JSON.parse(readFileSync(join(fx.bodyHome, 'shell-host.json'), 'utf8'))
    assert.deepEqual(side.missedFedKeys.slice().sort(), [`${DAY}:breakfast`, `${DAY}:lunch`], '侧账记已喂槽位键（防重喂的账）')
    // 下一拍：同槽不再重喂（不然每小时都会再抽一次冲击）
    const r2 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T_MISS_NEXT, log: () => {} })
    assert.equal(r2.events.filter((e) => e.t === 'missed').length, 0, '第二拍不重喂')
    assert.equal(r2.state.missedCountToday, 2, '漏餐账不再加')
    assert.ok(r2.state.lastMissedAtMs === r1.state.lastMissedAtMs, 'lastMissedAtMs 不被重喂顶掉')
  } finally {
    cleanup(fx.home)
  }
})

test('⑤ 档位映射（纯函数）：同名键直用 / 无 tiers 时按 fill 最近邻 / 饭点表优先取 config', () => {
  const v2Default = { feast: { fill: 40 }, full: { fill: 30 }, light: { fill: 15 }, snack: { fill: 5 } }
  assert.equal(mealTierKeyOf({ full: { fill: 40 }, seven: { fill: 30 } }, { key: 'seven', fill: 30 }), 'seven', '同名键直用（配置真值优先）')
  assert.equal(mealTierKeyOf(v2Default, { key: 'full', fill: 40 }), 'full', '同名键：份量交给核自己的参数表（核是数值的单一作者）')
  assert.equal(mealTierKeyOf(v2Default, { key: 'seven', fill: 30 }), 'full', 'v1 seven 30 无同名键 → 最近邻 full 30')
  assert.equal(mealTierKeyOf(v2Default, { key: 'three', fill: 15 }), 'light', 'v1 three 15 → light 15')
  assert.equal(mealTierKeyOf(v2Default, { key: 'sip', fill: 5 }), 'snack', 'v1 sip 5 → snack 5')
  assert.equal(mealTierKeyOf(v2Default, { key: 'unknown', fill: 20 }), 'light', '余额读不出（fill 20）落 light —— 照吃不假')
  assert.equal(mealTierKeyOf({}, { key: 'full', fill: 40 }), 'full', '核表空 → 兜 full（不炸）')
  const plan = mealPlanOf(v1Config(), null)
  assert.deepEqual(plan.map((m) => m.id), ['breakfast', 'lunch', 'dinner'], '餐槽三顿')
  assert.equal(plan[1].label, '中饭', '标签取 config')
  assert.equal(plan[2].windowMinutes, 120, '逐餐窗口取 config（v1 同源）')
  const fromV2 = mealPlanOf(null, { meals: { breakfast: '08:30', lunch: '11:30', dinner: '17:30', windowMinutes: 60 } })
  assert.equal(fromV2.length, 3, 'config 缺 meals 时退回 v2 meals 对象')
  assert.equal(fromV2[0].label, '早饭', '退回路的默认中文名（v1 DEFAULTS 同源）')
})

test('⑥ R10B-01 余额恰为 0 =「没吃上」：到点不喂 meal（不出「吃过X」假词汇、不记吃饭账），改喂 missed；三拍不重喂不双记', async () => {
  const fx = bodyHomeFixture({ atMs: T_MEAL - 60_000, mealsToday: [`${DAY}:breakfast`] })
  try {
    writeUsageFile(fx.home, 0) // 余额恰为 0 → v1 tierOf 落 none 档（fill 0 / mood −12）——修复前会被最近邻喂成 snack(5)
    const logs = []
    const r1 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T_MEAL, log: (m) => logs.push(m) })
    assert.equal(r1.events.filter((e) => e.t === 'meal').length, 0, 'none 档不喂 meal（修掉「没钱被记成吃上了」的假话）')
    const missed = r1.events.find((e) => e.t === 'missed')
    assert.ok(missed, '改喂 missed（真话：没吃上就是没吃上）')
    assert.deepEqual(missed.labels, ['中饭'], '漏的是窗口内的中饭槽')
    assert.ok(!r1.state.mealsEaten.includes(`${DAY}:lunch`), 'mealsEaten 不记这顿（没吃就是没吃，漏餐判定不被假账关掉）')
    assert.ok(!r1.utterances.some((u) => u.kind === 'meal'), '核不出 meal 词汇')
    assert.ok(r1.state.missedCountToday >= 1, '核的漏餐账 +1')
    assert.ok(!vocabKinds(fx.eventsFile).some((l) => l.kind === 'meal'), '词汇行零 meal（body-events 落盘面同样真话）')
    assert.ok(logs.some((m) => m.includes('余额为 0')), '真话面：none 档检测日志在场')
    const side = JSON.parse(readFileSync(join(fx.bodyHome, 'shell-host.json'), 'utf8'))
    assert.ok(side.missedFedKeys.includes(`${DAY}:lunch`), '侧账记中饭槽键（与 missedEntries 同键格式，防双记的前提）')
    // 第二拍（仍在窗口内）：meal 不重喂、missed 同键已喂 → 零事件
    const r2 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T_MEAL_NEXT, log: () => {} })
    assert.equal(r2.events.length, 0, '第二拍零事件（none 槽已入防重账）')
    // 第三拍（窗口关后）：missedEntries 扫出同键 → fedSet 去重，不双记冲击
    const r3 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T_MISS, log: () => {} })
    assert.equal(r3.events.filter((e) => e.t === 'missed').length, 0, '窗口关后同槽不双记（missedEntries 同键被 fedSet 挡住）')
    assert.equal(r3.state.missedCountToday, r1.state.missedCountToday, '漏餐账不再加')
  } finally {
    cleanup(fx.home)
  }
})
