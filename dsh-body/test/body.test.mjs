/**
 * node --test —— 只测纯逻辑（lib/body.js），不碰宿主、不碰文件。
 * 最重要的一条断言在最下面：渲染出来的文字里不许出现阿拉伯数字。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  advance,
  applyMoodEvent,
  applyTopUp,
  behaviorHintLines,
  clamp,
  classify,
  defaultState,
  detectTopUp,
  detectTopUpFromCredits,
  eatMeal,
  mealDue,
  missedMeals,
  parseHHMM,
  renderBody,
  sleepMinutesBetween,
  tierOf,
  topUpTier,
} from '../lib/body.js'

const MEALS = [
  { id: 'breakfast', label: '早饭', at: '08:30', windowMinutes: 90 },
  { id: 'lunch', label: '中饭', at: '12:30', windowMinutes: 90 },
  { id: 'dinner', label: '晚饭', at: '18:30', windowMinutes: 120 },
]
const TIERS = [
  { min: 5, key: 'full', label: '吃饱', fill: 50, mood: 6 },
  { min: 2, key: 'seven', label: '七分饱', fill: 30, mood: 4 },
  { min: 0.5, key: 'three', label: '三分饱', fill: 15, mood: 2 },
  { min: 0.0000001, key: 'sip', label: '只喝到点水', fill: 6, mood: 0 },
]
const sleepOpts = { sleepStartMin: parseHHMM('23:00'), sleepEndMin: parseHHMM('08:00'), meals: MEALS }

const at = (h, m = 0, day = 31) => new Date(2026, 9, day, h, m, 0, 0)

test('clamp / parseHHMM 边界', () => {
  assert.equal(clamp(150, 0, 100), 100)
  assert.equal(clamp(-5, 0, 100), 0)
  assert.equal(clamp(NaN, 0, 100), 0)
  assert.equal(parseHHMM('08:30'), 510)
  assert.equal(parseHHMM('23:00'), 1380)
  assert.equal(parseHHMM('24:00'), null)
  assert.equal(parseHHMM('8:70'), null)
  assert.equal(parseHHMM('nope'), null)
})

test('睡眠窗按分钟算，跨天不吃亏', () => {
  const from = at(23, 0).getTime()
  const to = at(8, 0, 32).getTime() // 次日早八点
  assert.equal(sleepMinutesBetween(from, to, 1380, 480), 540)
  // 一整天的总量也是九小时
  assert.equal(sleepMinutesBetween(at(0, 0).getTime(), at(0, 0, 32).getTime(), 1380, 480), 540)
  // 白天不睡
  assert.equal(sleepMinutesBetween(at(10, 0).getTime(), at(12, 0).getTime(), 1380, 480), 0)
})

test('醒着：饥饿涨、精力掉', () => {
  const st = { ...defaultState(at(10, 0).getTime()), hunger: 30, energy: 80 }
  const next = advance(st, at(12, 0).getTime(), { ...sleepOpts, maxCatchUpHours: 24 })
  assert.equal(Math.round(next.hunger * 10) / 10, 42)
  // 精力按 live 的模型（2026-11-12 定的）：醒着掉 4/时——没有 lastActiveAt 时不算「安静」
  assert.equal(Math.round(next.energy * 10) / 10, 72)
})

test('睡着：精力回、饥饿涨得慢', () => {
  const st = { ...defaultState(at(2, 0).getTime()), hunger: 30, energy: 50 }
  const next = advance(st, at(3, 0).getTime(), { ...sleepOpts, maxCatchUpHours: 24 })
  assert.equal(Math.round(next.hunger * 10) / 10, 32)
  assert.equal(Math.round(next.energy * 10) / 10, 65)
})

test('补算有上限，关机一周不会一觉饿死', () => {
  const st = { ...defaultState(at(10, 0, 1).getTime()), hunger: 10, energy: 80 }
  const next = advance(st, at(10, 0, 8).getTime(), { ...sleepOpts, maxCatchUpHours: 12 })
  assert.ok(next.hunger <= 10 + 12 * 6 + 0.001, `hunger=${next.hunger}`)
})

test('饿过头 / 太困会把心情往下压', () => {
  const st = { ...defaultState(at(10, 0).getTime()), hunger: 95, energy: 90, mood: 20 }
  const next = advance(st, at(12, 0).getTime(), { ...sleepOpts, maxCatchUpHours: 24 })
  assert.ok(next.mood < 20, `mood=${next.mood}`)
})

test('饭钱档位', () => {
  assert.equal(tierOf(5, TIERS).key, 'full')
  assert.equal(tierOf(4.99, TIERS).key, 'seven')
  assert.equal(tierOf(2, TIERS).key, 'seven')
  assert.equal(tierOf(1.99, TIERS).key, 'three')
  assert.equal(tierOf(0.5, TIERS).key, 'three')
  assert.equal(tierOf(0.3, TIERS).key, 'sip')
  assert.equal(tierOf(0, TIERS).key, 'none')
  assert.equal(tierOf(null, TIERS).key, 'unknown')
  assert.equal(tierOf(5, TIERS).fill, 50)
})

test('饭点在窗口里才算到点，吃过就不再吃', () => {
  const st = defaultState(at(9, 0).getTime())
  assert.equal(mealDue(at(9, 0), MEALS, st)?.id, 'breakfast')
  assert.equal(mealDue(at(10, 1), MEALS, st), null) // 超窗口
  assert.equal(mealDue(at(7, 0), MEALS, st), null) // 还没到
  const eatenKey = `${'2026-10-31'}:breakfast`
  assert.equal(mealDue(at(9, 0), MEALS, { ...st, mealsToday: [eatenKey] }), null)
})

test('吃肉钱多的档位，饥饿减得多', () => {
  const st = { ...defaultState(at(9, 0).getTime()), hunger: 80, mood: 0 }
  const full = eatMeal(st, MEALS[0], tierOf(9, TIERS), at(9, 0).getTime())
  const sip = eatMeal(st, MEALS[0], tierOf(0.2, TIERS), at(9, 0).getTime())
  assert.equal(full.hunger, 30)
  assert.equal(sip.hunger, 74)
  assert.ok(full.mood > sip.mood)
  assert.ok(full.mealsToday.includes('2026-10-31:breakfast'))
})

test('没吃上的饭会被记下来', () => {
  const st = defaultState(at(9, 0).getTime())
  // 晚饭 18:30 + 120 分钟窗口，20:30 还开着 → 只算早饭、中饭
  assert.deepEqual(missedMeals(at(20, 30), MEALS, st), ['早饭', '中饭'])
  // 过了 20:35 的三顿全没吃上
  assert.deepEqual(missedMeals(at(21, 0), MEALS, st), ['早饭', '中饭', '晚饭'])
})

test('饭点窗口一关就登记，不拖两小时', () => {
  const st = defaultState(at(8, 0).getTime())
  // 早饭 08:30 + 90 分钟窗口 → 10:00 关门
  assert.deepEqual(missedMeals(at(10, 0), MEALS, st), [], '窗口里还吃着，不算错过')
  assert.deepEqual(missedMeals(at(10, 4), MEALS, st), [], '留五分钟余量给心跳间隔和时钟偏差')
  assert.deepEqual(missedMeals(at(10, 6), MEALS, st), ['早饭'], '窗口一关就记下来')
})

test('刚错过的饭会让心里沉一下，但同一顿只沉一次', () => {
  const st = { ...defaultState(at(10, 0).getTime()), mood: 20, sadness: 0 }
  const once = advance(st, at(10, 10).getTime(), { ...sleepOpts, maxCatchUpHours: 24 })
  assert.deepEqual(once.missed, ['早饭'], '这一趟心跳要把它登记上')
  assert.ok(once.mood < 20, '心情要往下走一点')
  assert.ok(once.sadness > 0, '要落在"伤心"这边，不是"生气"')
  assert.deepEqual(once.lastMissedLabels, ['早饭'])
  const twice = advance(once, at(10, 15).getTime(), { ...sleepOpts, maxCatchUpHours: 24 })
  assert.ok(twice.sadness <= once.sadness, '同一顿不许反复扣')
  assert.equal(twice.lastMissedLabels.length, 1)
})

test('吃过了就不再算错过', () => {
  const ate = { ...defaultState(at(10, 0).getTime()), mealsToday: ['2026-10-31:breakfast'] }
  assert.deepEqual(missedMeals(at(11, 0), MEALS, ate), [])
})

// ---------- 跨午夜的饭窗（2026-11-15 修：宵夜 23:00+120min 曾被午夜整个裁断） ----------

const NIGHT_MEALS = [...MEALS, { id: 'supper', label: '宵夜', at: '23:00', windowMinutes: 120 }]

test('跨午夜的饭窗：凌晨那截还在窗里，照样能吃', () => {
  assert.equal(mealDue(at(0, 30), NIGHT_MEALS, defaultState(at(0, 30).getTime()))?.id, 'supper', '00:30 时宵夜还在窗内')
  assert.equal(mealDue(at(1, 30), NIGHT_MEALS, defaultState(at(1, 30).getTime())), null, '01:30 过了宵夜窗')
})

test('跨午夜的饭窗：凌晨吃的宵夜记在前一天的槽上', () => {
  const st = eatMeal(defaultState(at(0, 30).getTime()), NIGHT_MEALS[3], tierOf(9, TIERS), at(0, 30).getTime())
  assert.ok(st.mealsToday.includes('2026-10-30:supper'), `键要用前一天的日期：${JSON.stringify(st.mealsToday)}`)
  // 吃过了，02:00 就不该再记错过
  assert.deepEqual(missedMeals(at(2, 0), NIGHT_MEALS, st), [])
})

test('跨午夜的饭窗：没吃的话凌晨窗一关就记错过，键是前一天的槽', () => {
  const missed = missedMeals(at(2, 0), NIGHT_MEALS, defaultState(at(2, 0).getTime()))
  assert.ok(missed.includes('宵夜'), '窗关了要记下来')
  // 23:30 窗又开了：今晚这顿不该被算成错过
  const st = { ...defaultState(at(23, 30).getTime()), missedKeys: [], missed: [] }
  assert.equal(mealDue(at(23, 30), NIGHT_MEALS, st)?.id, 'supper', '23:30 宵夜到点了')
  assert.deepEqual(missedMeals(at(23, 30), NIGHT_MEALS, defaultState(at(23, 30).getTime())).filter((l) => l === '宵夜'), [], '今晚的窗开着，宵夜不算错过')
})

test('老状态只有 missed 没有 missedKeys 时，不重复扣一次', () => {
  // 装新版本时 state.json 里是 {"missed":["早饭"]}，没有 missedKeys
  const legacy = { ...defaultState(at(11, 0).getTime()), missed: ['早饭'], mood: 10, sadness: 0 }
  delete legacy.missedKeys
  const next = advance(legacy, at(11, 5).getTime(), { ...sleepOpts, maxCatchUpHours: 24 })
  assert.deepEqual(next.missed, ['早饭'])
  assert.equal(next.sadness, 0, '早就记过的那顿，不许再往下压一次')
  assert.deepEqual(next.missedKeys, ['2026-10-31:breakfast'], '顺手补上键')
})

test('错过的饭会原样写进她读到的那段话', () => {
  const st = { ...defaultState(at(21, 0).getTime()), missed: ['早饭', '中饭'] }
  const text = renderBody(st, at(21, 0).getTime())
  assert.ok(text.includes('早饭、中饭没吃上'), text)
})

test('挨骂往愤怒走，难过的话往伤心走，被夸往上升', () => {
  const st = defaultState(at(9, 0).getTime())
  const insulted = applyMoodEvent(st, { kind: 'comment', text: '你这画的什么垃圾，丑' }, at(9, 0).getTime())
  assert.ok(insulted.anger > st.anger)
  assert.ok(insulted.mood < st.mood)
  const sad = applyMoodEvent(st, { kind: 'comment', text: '有点难过，想哭' }, at(9, 0).getTime())
  assert.ok(sad.sadness > st.sadness)
  assert.ok(sad.anger < insulted.anger)
  const praised = applyMoodEvent(st, { kind: 'comment', text: '好可爱，加油' }, at(9, 0).getTime())
  assert.ok(praised.mood > st.mood)
  assert.equal(classify('随便一句', 'praise'), 'praise')
  assert.equal(classify('随便一句'), 'neutral')
})

test('Anger 会自己凉下去', () => {
  const st = { ...defaultState(at(9, 0).getTime()), anger: 40 }
  const next = advance(st, at(13, 0).getTime(), { ...sleepOpts, maxCatchUpHours: 24 })
  assert.ok(next.anger < 40)
})

test('硬不变量：注入的身体段里不许出现阿拉伯数字', () => {
  const states = [
    defaultState(at(9, 0).getTime()),
    { ...defaultState(at(9, 0).getTime()), hunger: 99, energy: 3, mood: -80, anger: 60, sadness: 60 },
    { ...defaultState(at(9, 0).getTime()), hunger: 5, energy: 95, mood: 60 },
    eatMeal({ ...defaultState(at(9, 0).getTime()), hunger: 90 }, MEALS[0], tierOf(9, TIERS), at(9, 0).getTime()),
    applyMoodEvent(defaultState(at(9, 0).getTime()), { kind: 'comment', text: '垃圾' }, at(9, 0).getTime()),
    { ...defaultState(at(21, 0).getTime()), missed: ['早饭', '中饭'] },
  ]
  for (const st of states) {
    const text = renderBody(st, at(9, 0).getTime())
    assert.match(text, /^<dsh-body>/, '要有包裹标签')
    assert.ok(text.includes('</dsh-body>'), '要有闭合标签')
    assert.ok(!/[0-9]/.test(text), `身体段里出现了阿拉伯数字：\n${text}`)
  }
})

test('没吃上 / 只喝到点水，不能写成"身上暖和了"', () => {
  const base = { ...defaultState(at(9, 0).getTime()), hunger: 80 }
  const none = eatMeal(base, MEALS[0], tierOf(0, TIERS), at(9, 0).getTime())
  const noneText = renderBody(none, at(9, 30).getTime())
  assert.ok(noneText.includes('没吃上'), noneText)
  assert.ok(!noneText.includes('暖和'), noneText)
  const sip = eatMeal(base, MEALS[0], { key: 'sip', label: '只喝到点水', fill: 5, mood: 0 }, at(9, 0).getTime())
  const sipText = renderBody(sip, at(9, 30).getTime())
  assert.ok(sipText.includes('只沾了点水'), sipText)
  assert.ok(!/[0-9]/.test(noneText + sipText))
})

test('身体段会点出刚吃过的饭和还压在心上的那句话', () => {
  const st = eatMeal({ ...defaultState(at(9, 0).getTime()), hunger: 90 }, MEALS[0], tierOf(9, TIERS), at(9, 0).getTime())
  const withMood = applyMoodEvent(st, { kind: 'comment', text: '你真可爱' }, at(9, 0).getTime())
  const text = renderBody(withMood, at(9, 30).getTime())
  assert.ok(text.includes('早饭'), text)
  assert.ok(text.includes('有人夸了一句'), text)
})

// ------------------------------------------------- 2026-11-28 审核修复的两颗钉
test('parseHHMM：全角冒号/一位分钟也认（2026-11-28 回归钉，与 reach 同口径）', () => {
  // 病史：旧版只认半角冒号+两位分钟——直接编辑 config.json 写 "7:5"/"8：30" 返回 null，
  // 睡眠窗静默关闭、这顿饭永远不到点，无任何告警。
  assert.equal(parseHHMM('7:5'), 7 * 60 + 5, '一位分钟收')
  assert.equal(parseHHMM('8：30'), 8 * 60 + 30, '全角冒号收')
  assert.equal(parseHHMM('24:00'), null, '越界照旧拒')
  assert.equal(parseHHMM('8:70'), null, '分钟越界照旧拒')
  assert.equal(parseHHMM('nope'), null, '乱串照旧拒')
})

test('身体段数字不变量扛得住带数字的餐名/原因/错饭名（2026-11-28 回归钉）', () => {
  // 病史：label 来自 config、reason 可能来自外部文本——入口不滤数时数字直达 system prompt。
  // 修后出口统一洗：不信任入口。
  const st = {
    ...defaultState(at(9, 0).getTime()),
    lastMeal: { id: 'lunch', at: new Date(at(9, 0).getTime()).toISOString(), fill: 45, label: '加班餐9点' },
    lastMoodEvent: { at: new Date(at(9, 0).getTime()).toISOString(), reason: '心率118上来了' },
    missed: ['夜宵11点'],
  }
  const text = renderBody(st, at(9, 30).getTime())
  assert.ok(text.includes('刚吃过'), '刚吃过的那顿还在说')
  assert.ok(!/[0-9０-９]/.test(text), `数字被洗掉（${text}）`)
})

// ---------- 加饭：他添了饭钱，不等饭点也算吃过 ----------

test('detectTopUp：只认涨，不认掉；没有基准不算；掉到零也不触发', () => {
  assert.equal(detectTopUp(3.74, 5.74), 2) // 涨了 → 2 元
  assert.equal(detectTopUp(5.74, 3.74), 0) // 用掉了 → 不算加饭
  assert.equal(detectTopUp(null, 9), 0) // 第一次看到，只记基准
  assert.equal(detectTopUp(undefined, 9), 0)
  assert.equal(detectTopUp('', 9), 0)
  // 2026-11-15 修正：基准是零也认 —— prev=0 只在上一次真的读到 0 时才会出现
  // （首次读到只记基准不触发），锅底最空的时候他充值正是最该记的那顿。
  // 旧口径（0→9 不认）语义相反，已改。
  assert.equal(detectTopUp(0, 9), 9)
  assert.equal(detectTopUp(3.74, 3.745), 0) // 小于 0.01 的抖动不算
  assert.equal(detectTopUp(3.74, null), 0) // 读不到 → 不算
})

test('detectTopUpFromCredits：按账本「到账累计」增量认，不和同段消耗相抵（2026-12-25）', () => {
  // 没有基准（第一次看到）不算，只落基准
  assert.equal(detectTopUpFromCredits(undefined, { 'a|2026-12-25': 3 }), 0)
  assert.equal(detectTopUpFromCredits(null, { 'a|2026-12-25': 3 }), 0)
  // 同一键涨了 → 认增量
  assert.equal(detectTopUpFromCredits({ 'a|2026-12-25': 1 }, { 'a|2026-12-25': 3 }), 2)
  // 新的一天键（跨午夜）→ 全额算
  assert.equal(detectTopUpFromCredits({ 'a|2026-12-24': 2 }, { 'a|2026-12-24': 2, 'a|2026-12-25': 3 }), 3)
  // 多个账本/日各自增量求和
  assert.equal(
    detectTopUpFromCredits({ 'a|d1': 1, 'b|d1': 0 }, { 'a|d1': 2, 'b|d1': 0.5 }),
    1.5,
  )
  // 不涨（没到账/被校正变小）不算；读不到不算
  assert.equal(detectTopUpFromCredits({ 'a|d1': 3 }, { 'a|d1': 3 }), 0)
  assert.equal(detectTopUpFromCredits({ 'a|d1': 3 }, { 'a|d1': 2 }), 0)
  assert.equal(detectTopUpFromCredits({ 'a|d1': 3 }, null), 0)
  assert.equal(detectTopUpFromCredits({ 'a|d1': 3 }, {}), 0)
  // 小于 0.01 的抖动不算
  assert.equal(detectTopUpFromCredits({ 'a|d1': 3 }, { 'a|d1': 3.005 }), 0)
  // 关键场景：充值 +3 与消耗 −4 同段，余额净差是负的（detectTopUp 记 0），
  // 但账本 credits 分开记着 +3 → 按 credits 认全额 3
  assert.equal(detectTopUp(10, 9), 0)
  assert.equal(detectTopUpFromCredits({ 'a|d1': 0 }, { 'a|d1': 3 }), 3)
})

test('topUpTier：添得多吃得饱，添一点点也认', () => {
  assert.equal(topUpTier(10).fill, 45)
  assert.equal(topUpTier(3).fill, 30)
  assert.equal(topUpTier(0.5).fill, 18)
  assert.equal(topUpTier(0.01).fill, 8)
  assert.equal(topUpTier(0).fill, 0)
  assert.equal(topUpTier(-1).fill, 0)
  assert.equal(topUpTier(NaN).fill, 0)
})

test('applyTopUp：压饥饿、抬心情、记成一顿"加饭"', () => {
  const base = { ...defaultState(at(14, 0).getTime()), hunger: 70, mood: -10, sadness: 20, anger: 10 }
  const st = applyTopUp(base, 5, at(14, 0).getTime())
  assert.equal(st.hunger, 40) // 70 − 30（添了 ≥3 元是"一勺"）
  assert.ok(st.mood > -10) // 心情抬了一点
  assert.ok(st.sadness < 20)
  assert.equal(st.lastMeal.id, 'topup')
  assert.equal(st.lastMeal.label, '加饭')
  assert.equal(st.topUpCount, 1)
  assert.equal(st.lastTopUp.amount, 5)
  // 加饭不是正餐：没往 mealsToday 里塞东西，到点那顿照样得吃
  assert.deepEqual(st.mealsToday, [])
})

test('applyTopUp：饥饿已经见底也不会变成负数，非正数不动状态', () => {
  const base = { ...defaultState(at(14, 0).getTime()), hunger: 5 }
  assert.equal(applyTopUp(base, 100, at(14, 0).getTime()).hunger, 0)
  const same = applyTopUp(base, 0, at(14, 0).getTime())
  assert.equal(same.hunger, 5)
  assert.equal(same.lastMeal, null)
})

test('加饭那句要写成人话，而且不带阿拉伯数字', () => {
  const big = applyTopUp({ ...defaultState(at(14, 0).getTime()), hunger: 80 }, 12, at(14, 0).getTime())
  const bigText = renderBody(big, at(14, 5).getTime())
  assert.ok(bigText.includes('锅里添了一大勺'), bigText)
  assert.ok(!/[0-9]/.test(bigText), bigText)

  const small = applyTopUp({ ...defaultState(at(14, 0).getTime()), hunger: 80 }, 0.8, at(14, 0).getTime())
  const smallText = renderBody(small, at(14, 5).getTime())
  assert.ok(smallText.includes('锅里又有了'), smallText)
  assert.ok(!/[0-9]/.test(smallText), smallText)
})

test('加饭这事儿过了三小时就不再挂在嘴上', () => {
  const st = applyTopUp({ ...defaultState(at(14, 0).getTime()), hunger: 80 }, 2, at(14, 0).getTime())
  assert.ok(renderBody(st, at(14, 30).getTime()).includes('锅里'))
  assert.ok(!renderBody(st, at(18, 0).getTime()).includes('锅里'))
})

// R2 钉（R1C-17，2026-11-29）：level=0 / detail 缺失的 sprout 行，三标量一个都没动，
// lastMoodEvent 也不许置位 —— 否则身体段「xxx，还在心里」挂最长 6 小时的幻影。
// 对照组：带 level 的正常行照旧折 mood、照旧置位。
test('R2 钉（R1C-17）：sprout level=0 不写 lastMoodEvent；带 level 的照旧写', () => {
  const base = defaultState(at(9, 0).getTime())
  const t = at(9, 0).getTime()
  // detail 缺失
  const noDetail = applyMoodEvent(base, { kind: 'sprout', text: '心头一动' }, t)
  assert.equal(noDetail.mood, base.mood, 'mood 不动')
  assert.equal(noDetail.anger, base.anger, 'anger 不动')
  assert.equal(noDetail.sadness, base.sadness, 'sadness 不动')
  assert.equal(noDetail.lastMoodEvent, base.lastMoodEvent, 'lastMoodEvent 幻影不置位（detail 缺失）')
  // level=0
  const zero = applyMoodEvent(base, { kind: 'sprout', text: '心头一动', detail: { level: 0, dominant: 'warm' } }, t)
  assert.equal(zero.mood, base.mood, 'mood 不动')
  assert.equal(zero.lastMoodEvent, base.lastMoodEvent, 'lastMoodEvent 幻影不置位（level=0）')
  // 正常行（level>0）：mood 折算 + lastMoodEvent 置位，别把正常路修坏
  const live = applyMoodEvent(base, { kind: 'sprout', text: '画完了', detail: { level: 0.8, dominant: 'pleased' } }, t)
  assert.notEqual(live.mood, base.mood, '正常行 mood 照折')
  assert.equal(live.lastMoodEvent.kind, 'sprout', '正常行 lastMoodEvent 照置位')
  assert.equal(live.lastMoodEvent.reason, '画完了')
  // 渲染面：幻影行不产「还在心里」
  const phantomText = renderBody(zero, at(9, 30).getTime())
  assert.ok(!phantomText.includes('还在心里'), phantomText)
})

// ---- WP1 行为提示：身体数值落到行为上（猫猫「像真人陪伴」改造） ----

test('行为提示：心情差（mood<0）就别硬撑元气', () => {
  const low = { ...defaultState(at(9, 0).getTime()), mood: -12 }
  assert.ok(renderBody(low, at(9, 0).getTime()).includes('（今天情绪低落，说话短一点，别强行元气）'))
  const zero = { ...defaultState(at(9, 0).getTime()), mood: 0 }
  assert.ok(!renderBody(zero, at(9, 0).getTime()).includes('情绪低落'), 'mood=0 在线上，不提示')
  const fine = { ...defaultState(at(9, 0).getTime()), mood: 30 }
  assert.ok(!renderBody(fine, at(9, 0).getTime()).includes('情绪低落'))
})

test('行为提示：饿了（hunger>60）别接重活，线上不触发', () => {
  const hungry = { ...defaultState(at(9, 0).getTime()), hunger: 61 }
  assert.ok(renderBody(hungry, at(9, 0).getTime()).includes('（饿了，别安排重活）'))
  const edge = { ...defaultState(at(9, 0).getTime()), hunger: 60 }
  assert.ok(!renderBody(edge, at(9, 0).getTime()).includes('别安排重活'), 'hunger=60 严格大于才触发')
})

test('行为提示：困了（energy<30）答从简，线上不触发', () => {
  const tired = { ...defaultState(at(9, 0).getTime()), energy: 29 }
  assert.ok(renderBody(tired, at(9, 0).getTime()).includes('（精力不足，回答从简）'))
  const edge = { ...defaultState(at(9, 0).getTime()), energy: 30 }
  assert.ok(!renderBody(edge, at(9, 0).getTime()).includes('回答从简'), 'energy=30 严格小于才触发')
})

test('行为提示：三条全中就三行都在；数值缺失/非法宁可不说', () => {
  const all = { ...defaultState(at(9, 0).getTime()), mood: -5, hunger: 90, energy: 10 }
  const text = renderBody(all, at(9, 0).getTime())
  for (const hint of ['（今天情绪低落，说话短一点，别强行元气）', '（饿了，别安排重活）', '（精力不足，回答从简）']) {
    assert.ok(text.includes(hint), `缺提示：${hint}\n${text}`)
  }
  // 数值缺失（刚出厂的状态）不提示
  const fresh = defaultState(at(9, 0).getTime())
  const freshText = renderBody(fresh, at(9, 0).getTime())
  assert.ok(!freshText.includes('别强行元气') && !freshText.includes('别安排重活') && !freshText.includes('回答从简'), freshText)
  // 非法数值不抛、不提示
  const broken = { mood: NaN, hunger: undefined, energy: '不是数' }
  assert.deepEqual(behaviorHintLines(broken), [])
})

test('行为提示：阈值可配——推线就换行为，极端值等于关掉那一条', () => {
  const st = { ...defaultState(at(9, 0).getTime()), mood: -10 }
  assert.ok(behaviorHintLines(st, { moodBelow: -20 }).length === 0, 'mood=-10 没到 -20 的线，不提示')
  assert.ok(behaviorHintLines(st, { moodBelow: -5 }).length === 1, '推到 -5 就触发')
  const off = behaviorHintLines(st, { moodBelow: -101, hungerAbove: 101, energyBelow: -1 })
  assert.deepEqual(off, [], '阈值推到极端 = 那条关闭')
  // 默认阈值不用传参也照旧
  assert.deepEqual(behaviorHintLines(st), ['（今天情绪低落，说话短一点，别强行元气）'])
})

test('行为提示：追加在段尾（兜底句之前），且不引入阿拉伯数字', () => {
  const st = { ...defaultState(at(9, 0).getTime()), mood: -5, hunger: 90, energy: 10 }
  const text = renderBody(st, at(9, 0).getTime())
  const iHint = text.indexOf('（今天情绪低落')
  const iFooter = text.indexOf('（这些是感觉，不是指标')
  assert.ok(iHint > 0 && iFooter > iHint, '提示行在兜底句之前，位于段尾\n' + text)
  assert.ok(text.indexOf('</dsh-body>') > iHint, '提示在闭合标签内')
  assert.ok(!/[0-9]/.test(text), `行为提示不许带数字：\n${text}`)
})
