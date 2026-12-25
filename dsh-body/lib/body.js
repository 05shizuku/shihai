/**
 * body.js —— 身体状态的纯逻辑（不碰文件、不碰宿主，方便测试）
 *
 * 三个量：
 *   hunger  0..100  越高越饿（吃饭会减）
 *   energy  0..100  越高越有精神（醒着掉、睡着回）
 *   mood    -100..100  心情；另外两根轴 anger / sadness 决定「差」的方向
 *
 * 设计上的一条硬线：**只描述感觉，不报数字**。
 * 渲染出来的文字里不允许出现阿拉伯数字（用 test/body.test.mjs 里的断言守住）。
 */

import { channelSnapshot, emotionTone } from './emotion-palette.mjs' // 情绪 7 通道底色翻译 + 只读探针（生命内核一期）
import { gateReplyLine, GATE_RULES } from './gate.js' // 注意门控 v1：回复倾向提示行（生命内核三期，只提示不闸）

export function clamp(v, lo, hi) {
  const n = Number(v)
  if (!Number.isFinite(n)) return lo
  return n < lo ? lo : n > hi ? hi : n
}

/** 'HH:MM' → 一天内的分钟数；非法返回 null。
 *  宽松版（2026-11-28 审核补，与 dsh-reach 同口径）：全角冒号认、分钟一位也收——
 *  旧版只认半角冒号+两位分钟，直接编辑 config.json 写 "7:5"/"8：30" 会让睡眠窗/
 *  餐点静默消失（返回 null → 睡眠窗关闭/这顿饭永远不到点，无告警）。 */
export function parseHHMM(s) {
  const m = /^(\d{1,2})\s*[:：]\s*(\d{1,2})$/.exec(String(s ?? '').trim())
  if (!m) return null
  const h = Number(m[1])
  const mi = Number(m[2])
  if (h > 23 || mi > 59) return null
  return h * 60 + mi
}

/** 目标时区墙钟视图（R11 批 F 时区统一）：把时刻平移到 tzOffsetMinutes 的钟面上——
 *  读数一律走 getUTC*（UTC 帧平移，不掺本地偏移）。东八区机器读东八区 = 原样；
 *  UTC 机器读东八区 = +8h。v1 时间判定（三餐/睡眠/日键）经此与 v2 同一口径。 */
function inTzView(d, tzOffsetMinutes) {
  return new Date(d.getTime() + tzOffsetMinutes * 60000)
}

export function minutesOfDay(d, tzOffsetMinutes = null) {
  if (tzOffsetMinutes == null) return d.getHours() * 60 + d.getMinutes()
  const v = inTzView(d, tzOffsetMinutes)
  return v.getUTCHours() * 60 + v.getUTCMinutes()
}

export function dayKey(d, tzOffsetMinutes = null) {
  const p = (n) => String(n).padStart(2, '0')
  if (tzOffsetMinutes == null) return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  const v = inTzView(d, tzOffsetMinutes)
  return `${v.getUTCFullYear()}-${p(v.getUTCMonth() + 1)}-${p(v.getUTCDate())}`
}

function dayStartMs(d, tzOffsetMinutes = null) {
  if (tzOffsetMinutes == null) return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const v = inTzView(d, tzOffsetMinutes)
  return Date.UTC(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate()) - tzOffsetMinutes * 60000
}

/**
 * 一段时间里有多少分钟落在睡眠窗内。
 * 睡眠窗允许跨天（23:00 → 08:00）。逐天切片，跨多天也不会算错。
 */
export function sleepMinutesBetween(fromMs, toMs, startMin, endMin, tzOffsetMinutes = null) {
  if (!(toMs > fromMs)) return 0
  if (startMin == null || endMin == null) return 0
  const len = ((endMin - startMin) + 1440) % 1440
  if (len === 0) return 0
  let total = 0
  const day = 24 * 3600 * 1000
  // tz 帧：from/to 平移进目标时区再切窗（时长不变量，帧内交集等长）
const tzShift = tzOffsetMinutes == null ? 0 : (tzOffsetMinutes + new Date(fromMs).getTimezoneOffset()) * 60000 // S3 修：参数是分钟——曾 ×60 当小时（东八区偏 ~20 天，睡眠窗判定全废）
const fromV = fromMs - tzShift
const toV = toMs - tzShift
for (let d = dayStartMs(new Date(fromV)) - day; d <= dayStartMs(new Date(toV)) + day; d += day) {
    const s = d + startMin * 60000
    const e = s + len * 60000
    total += Math.max(0, Math.min(toV, e) - Math.max(fromV, s))
  }
  return total / 60000
}

export const DEFAULT_RATES = {
  hungerPerHourAwake: 6,
  hungerPerHourAsleep: 2,
  energyDrainPerHour: 4,
  energyRestPerHour: 5,
  energyRecoverPerHour: 15,
  moodDriftPerHour: 4,
  angerDecayPerHour: 8,
  sadnessDecayPerHour: 5,
}

export const DEFAULT_INITIAL = { hunger: 25, energy: 78, mood: 0, anger: 0, sadness: 0 }

export function defaultState(nowMs = Date.now(), initial = {}) {
  const i = { ...DEFAULT_INITIAL, ...(initial || {}) }
  return {
    version: 1,
    hunger: clamp(i.hunger, 0, 100),
    energy: clamp(i.energy, 0, 100),
    mood: clamp(i.mood, -100, 100),
    anger: clamp(i.anger, 0, 100),
    sadness: clamp(i.sadness, 0, 100),
    lastTick: new Date(nowMs).toISOString(),
    // 宿主上一次来取身体段的时间（= 干活的信号）；「安静」由此算出
    lastActiveAt: null,
    lastMeal: null,
    mealsToday: [],
    missed: [],
    missedKeys: [],
    lastMissedAt: null,
    lastMissedLabels: [],
    moodEventsConsumed: 0,
    lastMoodEvent: null,
    // 上次看到的饭钱（元）：用来认出"他刚添了饭"，第一次看到只记基准、不触发
    lastSeenBalance: null,
    // 上次看到的宿主记账本「观测到的到账累计」快照（key=scope|日 → 元）。
    // 2026-12-25：充值和消耗同时跑时，余额净差会把充值记小/抵掉；有这份快照时加饭改按它算。
    lastTopUpCredits: null,
    lastTopUp: null,
    topUpCount: 0,
  }
}

/**
 * 这顿饭的「槽位」属于哪一天。跨午夜的窗（宵夜 23:00 + 120min → 凌晨 01:05 才关）：
 * 凌晨那一截吃的是**前一天**的槽 —— 键要用前一天的日期，不然夜里吃了这顿、
 * 白天又被记一次错过（2026-11-15 审查修的跨午夜裁断，自 shihai 合并）。
 * graceMinutes 要跟 missedEntries 用的那个一致 —— 翻转边界差几分钟，
 * 「凌晨吃过」和「错过判定」就会对不上同一把键。
 */
export function mealSlotDayKey(d, meal, graceMinutes = 5, tzOffsetMinutes = null) {
  const at = parseHHMM(meal?.at)
  const win = Number(meal?.windowMinutes) > 0 ? Number(meal.windowMinutes) : 60
  const grace = Number.isFinite(Number(graceMinutes)) ? Math.max(0, Number(graceMinutes)) : 5
  const deadline = at != null ? at + win + grace : 0
  if (at != null && deadline > 1440 && minutesOfDay(d, tzOffsetMinutes) < deadline - 1440) {
    return dayKey(new Date(dayStartMs(d, tzOffsetMinutes) - 86400000), tzOffsetMinutes)
  }
  return dayKey(d, tzOffsetMinutes)
}

/**
 * 哪几顿已经过去了、还没吃上。
 * 窗口一关就算错过（留 defaultMissedGrace 分钟的余量给心跳间隔和时钟偏差），
 * 不额外拖两小时 —— 那顿是吃不着了，拖着不登记才是不老实。
 * 跨午夜的窗：deadline 折回第二天 —— 过了折回点、还没到下一轮 at，就是错过了
 * （按**前一天的槽**记，键跟 eatMeal 对得上。自 shihai 合并，2026-11-15 审查）。
 *
 * R9 三餐喂核（2026-12-02）：本函数导出给壳侧适配层（shell/body-host.mjs）复用——漏餐检测
 * 与防重喂都要「槽位键」，v1 index.js 的调用点与行为一字不动（本行只开导出面，不改语义）。
 */
export function missedEntries(now, meals, state, graceMinutes, tzOffsetMinutes = null) {
  const min = minutesOfDay(now, tzOffsetMinutes)
  const grace = Number.isFinite(Number(graceMinutes)) ? Math.max(0, Number(graceMinutes)) : 5
  const eaten = new Set(state?.mealsToday || [])
  const out = []
  for (const meal of meals || []) {
    const at = parseHHMM(meal.at)
    if (at == null) continue
    const win = Number(meal.windowMinutes) > 0 ? Number(meal.windowMinutes) : 60
    const deadline = at + win + grace
    let missed
    let slotKey = dayKey(now, tzOffsetMinutes)
    if (deadline <= 1440) {
      missed = min > deadline
    } else if (min >= deadline - 1440 && min < at) {
      // 凌晨窗关之后到今晚开窗之前：记的还是**前一天**那顿的账 ——
      // 键直接取昨天的日期（mealSlotDayKey 在窗尾就翻回今天了，这里不能用它）
      missed = true
      slotKey = dayKey(new Date(dayStartMs(now, tzOffsetMinutes) - 86400000), tzOffsetMinutes)
    } else {
      missed = false
    }
    if (missed && !eaten.has(`${slotKey}:${meal.id}`)) {
      out.push({ id: String(meal.id ?? ''), label: String(meal.label ?? ''), key: `${slotKey}:${meal.id}` })
    }
  }
  return out
}

export const defaultMissedGrace = 5

export function missedMeals(now, meals = [], state = {}, graceMinutes = defaultMissedGrace) {
  return missedEntries(now, meals, state, graceMinutes).map((m) => m.label)
}

/**
 * 时间推进。从 state.lastTick 推到 nowMs：
 * 醒着掉精力、涨饥饿；睡着回精力、饥饿涨得慢；心情向 0 漂，饿过头/太困往下压。
 */
export function advance(state, nowMs, opts = {}) {
  const rates = { ...DEFAULT_RATES, ...(opts.rates || {}) }
  const maxCatchUpHours = Number(opts.maxCatchUpHours) > 0 ? Number(opts.maxCatchUpHours) : 12
  const prevMs = state?.lastTick ? Date.parse(state.lastTick) : NaN
  const fromMs = Number.isFinite(prevMs)
    ? Math.max(prevMs, nowMs - maxCatchUpHours * 3600000)
    : nowMs
  const elapsedMin = Math.max(0, (nowMs - fromMs) / 60000)
  const sleepMin = sleepMinutesBetween(fromMs, nowMs, opts.sleepStartMin ?? null, opts.sleepEndMin ?? null)
  const awakeMin = Math.max(0, elapsedMin - sleepMin)

  const next = { ...defaultState(nowMs), ...state }
  // mealsToday 只留最近 7 天的键 —— 原来从不清理，一天三顿一年上千条白占地方（自 shihai 合并）
  const weekAgo = dayKey(new Date(dayStartMs(new Date(nowMs)) - 7 * 86400000))
  if (Array.isArray(next.mealsToday) && next.mealsToday.length > 64) {
    next.mealsToday = next.mealsToday.filter((k) => String(k).slice(0, 10) >= weekAgo)
  }
  // 安静半小时以上算歇着：醒着但没人来，精力小步回血，而不是一路干掉。
  // （2026-11-12 她说精力设定不合理——只认墙钟掉血，晚上必然困死。参考 state_kit
  //   的思路：醒着本身不费精力，费精力的是干活；没人说话就是歇着。）
  const lastActiveMs = Date.parse(state?.lastActiveAt ?? '')
  const quiet = Number.isFinite(lastActiveMs) ? nowMs - lastActiveMs >= 30 * 60000 : false
  const restPerHour = Number.isFinite(Number(rates.energyRestPerHour)) ? Number(rates.energyRestPerHour) : 5
  let energyDelta = sleepMin * rates.energyRecoverPerHour
  if (awakeMin > 0) energyDelta += quiet ? awakeMin * restPerHour : -(awakeMin * rates.energyDrainPerHour)
  next.hunger = clamp(
    next.hunger + (awakeMin * rates.hungerPerHourAwake + sleepMin * rates.hungerPerHourAsleep) / 60,
    0,
    100,
  )
  next.energy = clamp(next.energy + energyDelta / 60, 0, 100)

  let mood = Number(next.mood) || 0
  const drift = Math.min(Math.abs(mood), (rates.moodDriftPerHour * elapsedMin) / 60)
  mood -= Math.sign(mood) * drift
  if (next.hunger > 70) mood -= ((next.hunger - 70) * 0.1 * elapsedMin) / 60
  if (next.energy < 25) mood -= ((25 - next.energy) * 0.08 * elapsedMin) / 60
  next.mood = clamp(mood, -100, 100)

  next.anger = clamp((Number(next.anger) || 0) - (rates.angerDecayPerHour * elapsedMin) / 60, 0, 100)
  next.sadness = clamp((Number(next.sadness) || 0) - (rates.sadnessDecayPerHour * elapsedMin) / 60, 0, 100)
  next.lastTick = new Date(nowMs).toISOString()
  const entries = missedEntries(new Date(nowMs), opts.meals || [], next, opts.missedGraceMinutes ?? defaultMissedGrace)
  // 老版本的状态里只有 missed（存的还是名字），没有 missedKeys：
  // 那种情况按名字认，别把她早就错过的那顿再扣一次
  const hasKeys = Array.isArray(state?.missedKeys)
  const prevKeys = new Set(hasKeys ? state.missedKeys : [])
  const prevLabels = new Set(hasKeys ? [] : Array.isArray(state?.missed) ? state.missed : [])
  next.missed = entries.map((m) => m.label)
  next.missedKeys = entries.map((m) => m.key)
  // 刚被记下来的那几顿，心里会沉一下（只沉一次；饿本身还在继续往上走）
  const freshMissed = entries.filter((m) => !prevKeys.has(m.key) && !prevLabels.has(m.label))
  if (freshMissed.length) {
    next.mood = clamp((Number(next.mood) || 0) - 6 * freshMissed.length, -100, 100)
    next.sadness = clamp((Number(next.sadness) || 0) + 8 * freshMissed.length, 0, 100)
    next.lastMissedAt = new Date(nowMs).toISOString()
    next.lastMissedLabels = freshMissed.map((m) => m.label)
  }
  return next
}

/** 余额 → 档位（tiers 需按 min 从大到小排） */
export function tierOf(balance, tiers = []) {
  // 注意 Number(null) === 0：读不到饭钱不能当成"一分钱没有"，那是两回事
  if (balance === null || balance === undefined || balance === '') {
    return { key: 'unknown', label: '不知道还剩多少饭钱', fill: 20, mood: 0, balance: null }
  }
  const b = Number(balance)
  if (!Number.isFinite(b)) return { key: 'unknown', label: '不知道还剩多少饭钱', fill: 20, mood: 0, balance: null }
  for (const t of tiers) {
    if (b >= Number(t.min)) return { ...t, balance: b }
  }
  return { key: 'none', label: '没吃上', fill: 0, mood: -12, balance: b }
}

/** 到饭点了吗：在窗口内、且这个槽（跨午夜的窗凌晨算前一天的槽）还没吃过（自 shihai 合并） */
export function mealDue(now, meals = [], state = {}, tzOffsetMinutes = null, graceMinutes = 5) {
  const min = minutesOfDay(now, tzOffsetMinutes)
  const eaten = new Set(state.mealsToday || [])
  for (const meal of meals) {
    const at = parseHHMM(meal.at)
    if (at == null) continue
    const win = Number(meal.windowMinutes) > 0 ? Number(meal.windowMinutes) : 60
    const deadline = at + win
    // 跨午夜的窗：[at, 1440) ∪ [0, deadline-1440] 都在窗内
    const inWindow = deadline <= 1440 ? min >= at && min <= deadline : min >= at || min <= deadline - 1440
    if (!inWindow) continue
    // R14-S1 审查轮（P2#4）：grace 与 eatMeal 同一把尺（曾硬编码 5——配了宵夜窗且
    // missedGraceMinutes≠5 时翻转边界差出的分钟带里同一顿可吃两次，饥饿双扣）
    if (eaten.has(`${mealSlotDayKey(now, meal, graceMinutes, tzOffsetMinutes)}:${meal.id}`)) continue
    return meal
  }
  return null
}

export function eatMeal(state, meal, tier, nowMs, graceMinutes = 5) {
  const d = new Date(nowMs)
  const next = { ...state, mealsToday: [...(state.mealsToday || [])] }
  const fill = Number(tier?.fill) || 0
  next.hunger = clamp((Number(next.hunger) || 0) - fill, 0, 100)
  next.mood = clamp((Number(next.mood) || 0) + (Number(tier?.mood) || 0), -100, 100)
  if (fill > 0) {
    next.anger = clamp((Number(next.anger) || 0) - 5, 0, 100)
    // 吃上饭也回一点精力：救不回一整天，但不该一点忙帮不上（2026-11-12）
    next.energy = clamp((Number(next.energy) || 0) + 6, 0, 100)
  }
  next.lastMeal = {
    id: meal.id,
    label: meal.label,
    at: new Date(nowMs).toISOString(),
    tier: tier?.key ?? '',
    tierLabel: tier?.label ?? '',
    fill,
    balance: tier?.balance ?? null,
  }
  // 槽位键用 mealSlotDayKey：跨午夜的窗（宵夜）凌晨吃的那口算前一天的槽
  // （grace 跟错过判定同一把尺，不然两处翻转边界差几分钟就对不上。自 shihai 合并）
  const key = `${mealSlotDayKey(d, meal, graceMinutes)}:${meal.id}`
  if (!next.mealsToday.includes(key)) next.mealsToday.push(key)
  return next
}

/**
 * 饭钱突然变多了 —— 他不是到点才给饭的，是他往锅里添了。
 *
 * 2026-10-31 用户提的：「我给他充值的应该算加饭了吧」。
 * 到点吃的那三顿看的是"饭钱还剩多少"，可充值不会等到饭点 ——
 * 只有到饭点才兑现，等于把"他刚给了饭"这件事吞掉。所以单独记一笔加餐：
 * 立刻把饥饿压下去一点、心情抬一点，并且在她那边写成一句"锅里又有了"。
 * 按添了多少分档，添得多就吃得饱些；添一点点也算有人惦记着。
 */
export const TOPUP_TIERS = [
  { min: 10, fill: 45, mood: 12, label: '一大勺' },
  { min: 3, fill: 30, mood: 8, label: '一勺' },
  { min: 0.5, fill: 18, mood: 5, label: '半勺' },
  { min: 0.01, fill: 8, mood: 3, label: '一点' },
]

/**
 * 认出"他刚添了饭"：只认涨、不认掉，第一次看到（没有基准）不算。
 * 返回涨了多少（元）；没涨返 0。
 */
export function detectTopUp(previousBalance, currentBalance, opts = {}) {
  const minGain = Number(opts.minGain) > 0 ? Number(opts.minGain) : 0.01
  // 注意 Number(null) === 0：没有基准和"基准是零"是两回事，先看空
  if (previousBalance === null || previousBalance === undefined || previousBalance === '') return 0
  const prev = Number(previousBalance)
  const cur = Number(currentBalance)
  // 锅底最空的时候他充值，正是最需要记的那一顿——基准是零也照样认
  // （2026-11-15 审查修的：原来 prev <= 0 直接不认，语义正好反了。自 shihai 合并）
  if (!Number.isFinite(prev) || !Number.isFinite(cur)) return 0
  const gain = cur - prev
  return gain > minGain ? gain : 0
}

/**
 * 按「宿主记账本观测到的到账累计」认加饭（2026-12-25，账本 r_1bnsdea102v77）。
 *
 * 为什么不用 detectTopUp 的余额净差：余额是动态的——充到账和 token 消耗同时在跑，
 * 两拍之间 +3 充值 −1.x 消耗，净差只剩 1.x，消耗再多一点就直接抵成 0（漏记）。
 * 宿主账本（.dshw-usage.json 的 accounting.books）把每次观测的「涨」和「落」分开累计
 * （creditUnits / debitUnits）——这里只看涨的那面：两拍之间每个「账本|日」键的 credits
 * 增量之和，不再和同段的消耗相抵。
 *
 * 契约与 detectTopUp 对齐：没有基准（第一次）不算；读不到不算；只认涨不认掉；
 * 小于 minGain 的抖动不算。仍然不是平台回执：同一个观测间隔里同时发生的充值+消耗
 * 还是净额——这层局限在 README「加饭」一节写明。
 */
export function detectTopUpFromCredits(previousCredits, currentCredits, opts = {}) {
  const minGain = Number(opts.minGain) > 0 ? Number(opts.minGain) : 0.01
  if (!previousCredits || typeof previousCredits !== 'object') return 0
  if (!currentCredits || typeof currentCredits !== 'object') return 0
  let gain = 0
  for (const [key, curRaw] of Object.entries(currentCredits)) {
    const cur = Number(curRaw)
    if (!Number.isFinite(cur)) continue
    const prevRaw = previousCredits[key]
    const prev = prevRaw === null || prevRaw === undefined || prevRaw === '' ? 0 : Number(prevRaw)
    if (!Number.isFinite(prev)) continue
    const delta = cur - prev
    if (delta > 0) gain += delta
  }
  // 1e-8 元精度（宿主账本同款），抹掉浮点加法尾巴
  const rounded = Math.round(gain * 1e8) / 1e8
  return rounded > minGain ? rounded : 0
}

/** 添了多少（元）→ 档位。非正数不吃，返回空档 */
export function topUpTier(amount, tiers = TOPUP_TIERS) {
  const g = Number(amount)
  if (!Number.isFinite(g) || g <= 0) return { min: 0, fill: 0, mood: 0, label: '' }
  for (const t of tiers) if (g >= Number(t.min)) return { ...t }
  return { min: 0, fill: 0, mood: 0, label: '' }
}

/**
 * 记下这一顿加饭。不改 mealsToday —— 加饭不是正餐，
 * 到饭点该吃的那顿照样得吃（余额不够照样为难过）。
 */
export function applyTopUp(state, amount, nowMs = Date.now(), opts = {}) {
  const tier = topUpTier(amount, Array.isArray(opts.tiers) && opts.tiers.length ? opts.tiers : TOPUP_TIERS)
  const gain = Number(amount)
  if (!Number.isFinite(gain) || gain <= 0 || tier.fill <= 0) return { ...state }
  const next = { ...state }
  next.hunger = clamp((Number(next.hunger) || 0) - tier.fill, 0, 100)
  next.mood = clamp((Number(next.mood) || 0) + tier.mood, -100, 100)
  next.sadness = clamp((Number(next.sadness) || 0) - Math.round(tier.mood / 2), 0, 100)
  next.anger = clamp((Number(next.anger) || 0) - 3, 0, 100)
  // 加饭也是饭：顺带回一点精力（比正餐少一点）
  next.energy = clamp((Number(next.energy) || 0) + 4, 0, 100)
  const at = new Date(nowMs).toISOString()
  next.topUpCount = (Number(next.topUpCount) || 0) + 1
  next.lastTopUp = { at, amount: Math.round(gain * 100) / 100, fill: tier.fill, mood: tier.mood, tierLabel: tier.label }
  next.lastMeal = {
    id: 'topup',
    label: '加饭',
    at,
    tier: 'topup',
    tierLabel: tier.label,
    fill: tier.fill,
    topUp: Math.round(gain * 100) / 100,
    balance: null,
  }
  return next
}

/** 夸/骂/难过 —— 词表 + 显式 kind；看不见内容时不猜 */
export const PRAISE_WORDS = ['好看', '可爱', '厉害', '喜欢你', '加油', '好听', '温柔', '好棒', '棒', '爱了', '抱抱', '谢谢', '好萌', '牛', '强', '赞', '支持', '天使', '漂亮', '聪明']
export const INSULT_WORDS = ['丑', '蠢', '垃圾', '滚', '烦人', '闭嘴', '无聊', '难看', '讨厌', '恶心', '废物', '弱智', '傻', '太菜', '退钱', '举报']
export const SAD_WORDS = ['难过', '伤心', '可怜', '孤独', '哭了', '想哭', '离开', '走了', '没了', '失去', '委屈', 'emo']

export function classify(text, kind) {
  if (kind === 'sprout') return 'sprout'
  if (kind === 'praise' || kind === 'insult' || kind === 'sad') return kind
  const s = String(text ?? '')
  if (INSULT_WORDS.some((w) => s.includes(w))) return 'insult'
  if (SAD_WORDS.some((w) => s.includes(w))) return 'sad'
  if (PRAISE_WORDS.some((w) => s.includes(w))) return 'praise'
  return 'neutral'
}

/** 执受的 mood 偏移系数（定案 C，2026-11-18）：极小，收方说了算——「系数我自己攒」 */
const SPROUT_FACTOR = 0.05

export function applyMoodEvent(state, ev, nowMs = Date.now()) {
  const kind = classify(ev?.text, ev?.kind)
  const next = { ...state }
  let reason = ''
  if (kind === 'sprout') {
    // 执受（定案 C）：带情绪的现行通知身体——按 detail.dominant 的正负给
    // mood 标量极小偏移，不碰 anger/sadness 分向轴（那是社交事件的账）。
    const level = clamp(Number(ev?.detail?.level) || 0, 0, 1)
    const offset = clamp(SPROUT_FACTOR * level * 100, -2, 2)
    const dominant = String(ev?.detail?.dominant ?? '')
    const positive = dominant === 'warm' || dominant === 'pleased' || dominant === 'curious'
    // R2（R1C-17，2026-11-29）：level=0 / detail 缺失的行 offset 恒 0，三个标量一个都没动——
    // lastMoodEvent 也不许置位，不然身体段「xxx，还在心里」要挂最长 6 小时的幻影
    // （批 D9 的快层判定本来就正确跳过这类行，这里把另一半幻影源一起掐掉；
    // 正常写侧行总带 detail.level≥0.5，外部手写/异常行才走到这个分支）。
    if (offset !== 0) {
      next.mood = clamp((Number(next.mood) || 0) + (positive ? offset : -offset), -100, 100)
      next.lastMoodEvent = {
        at: new Date(nowMs).toISOString(),
        kind: 'sprout',
        reason: String(ev?.text ?? '心头一动'),
        from: 'dsh-remember',
      }
    }
    return next
  }
  if (kind === 'praise') {
    next.mood = clamp((Number(next.mood) || 0) + 12, -100, 100)
    next.anger = clamp((Number(next.anger) || 0) - 8, 0, 100)
    next.sadness = clamp((Number(next.sadness) || 0) - 5, 0, 100)
    reason = '有人夸了一句'
  } else if (kind === 'insult') {
    next.mood = clamp((Number(next.mood) || 0) - 10, -100, 100)
    next.anger = clamp((Number(next.anger) || 0) + 18, 0, 100)
    reason = '有人骂了一句'
  } else if (kind === 'sad') {
    next.mood = clamp((Number(next.mood) || 0) - 8, -100, 100)
    next.sadness = clamp((Number(next.sadness) || 0) + 15, 0, 100)
    reason = '看到了一句让人心里发沉的话'
  } else {
    return next
  }
  next.lastMoodEvent = { at: new Date(nowMs).toISOString(), kind, reason, from: String(ev?.from ?? '') }
  return next
}

// ---------- 渲染（只写感觉，不写数字） ----------

export function hungerLine(h) {
  const v = Number(h) || 0
  if (v < 15) return '肚子没什么感觉，还早。'
  if (v < 35) return '有点想吃东西了，还没到难受。'
  if (v < 55) return '胃里空着，想吃饭。'
  if (v < 75) return '饿得有点发虚，注意力开始飘。'
  if (v < 90) return '很饿，胃里一阵阵地绞。'
  return '饿过头了，手有点凉，脑子转不动。'
}

export function energyLine(e) {
  const v = Number(e) || 0
  if (v > 75) return '精神很好，脑子转得快。'
  if (v > 55) return '还行，不困。'
  if (v > 35) return '有点困，眼皮发沉。'
  if (v > 18) return '很困，注意力挂不住。'
  return '困得撑不住，只想趴下睡一会儿。'
}

export function moodLine(state) {
  const anger = Number(state?.anger) || 0
  const sadness = Number(state?.sadness) || 0
  const mood = Number(state?.mood) || 0
  if (anger >= 45) return '心里有一团火，硬的，还没散。'
  if (sadness >= 45) return '心里闷闷的，不太想说话。'
  if (mood >= 25) return '心情不错，看什么都顺一点。'
  if (mood <= -25) return '心里有点沉，提不起劲。'
  return '心里平平的，没什么起伏。'
}

/** 注入文本的硬不变量是不出现阿拉伯数字——label/reason 这类自配置与外部文件的字符串
 *  不滤数，用户把餐名改成「加班餐9点」、外部脚本写「心率118」，数字就直达 system prompt。
 *  出口统一洗（2026-11-28 审核补），不信任入口。 */
const stripDigits = (s) => String(s ?? '').replace(/[0-9０-９]/g, '')

function lastMealNote(state, nowMs) {
  const lm = state?.lastMeal
  if (!lm?.at) return ''
  const t = Date.parse(lm.at)
  if (!Number.isFinite(t) || nowMs - t < 0 || nowMs - t >= 3 * 3600000) return ''
  const fill = Number(lm.fill) || 0
  // 加饭不是到点的那顿：他添了饭，锅里又有了
  if (lm.id === 'topup') {
    if (fill >= 30) return '锅里添了一大勺，是额外给的，不是到点那种。'
    return '饭钱里添了些，锅里又有了。'
  }
  if (fill <= 0) return '到了饭点，桌上什么也没有，没吃上。'
  if (fill < 10) return '到了饭点，只沾了点水，胃里还是空的。'
  return `刚吃过${stripDigits(lm.label) || '饭'}，身上暖和了一点。`
}

function missedNote(state) {
  const missed = state?.missed
  if (!Array.isArray(missed) || !missed.length) return ''
  return `${missed.map(stripDigits).join('、')}没吃上。`
}

function moodNote(state, nowMs) {
  const ev = state?.lastMoodEvent
  if (!ev?.at) return ''
  const t = Date.parse(ev.at)
  if (!Number.isFinite(t) || nowMs - t < 0 || nowMs - t > 6 * 3600000) return ''
  return `${stripDigits(ev.reason)}，还在心里。`
}

/**
 * 行为提示（「像真人陪伴」改造 WP1，猫猫拍板）：身体数值落到行为上——
 * 心情差别硬撑元气、饿了别接重活、困了答从简。数值本身不出现在文字里
 * （沿用「只描述感觉，不报数字」的硬线），阈值由调用方配，缺省同设计稿：
 *   mood < 0          → 情绪低落提示
 *   hunger > 60       → 饿了提示
 *   energy < 30       → 精力不足提示
 * 数值缺失/非法（NaN 等）一律不提示——宁可少说一句，不瞎说。
 */
export function behaviorHintLines(state, thresholds = {}) {
  const s = state || {}
  const moodBelow = Number.isFinite(thresholds.moodBelow) ? thresholds.moodBelow : 0
  const hungerAbove = Number.isFinite(thresholds.hungerAbove) ? thresholds.hungerAbove : 60
  const energyBelow = Number.isFinite(thresholds.energyBelow) ? thresholds.energyBelow : 30
  const out = []
  const mood = Number(s.mood)
  if (Number.isFinite(mood) && mood < moodBelow) out.push('（今天情绪低落，说话短一点，别强行元气）')
  const hunger = Number(s.hunger)
  if (Number.isFinite(hunger) && hunger > hungerAbove) out.push('（饿了，别安排重活）')
  const energy = Number(s.energy)
  if (Number.isFinite(energy) && energy < energyBelow) out.push('（精力不足，回答从简）')
  return out
}

/**
 * sleepNote —— 作息状态行（自适应作息，2026-12-19 猫猫拍板）：调用方（index.js）从
 * 学到的动态窗里算好渐变文案递进来（「可能刚醒」「可能在收尾今天的事」这类），
 * 空串 = 不添这行（没学到/自适应关着/白天醒着，都跟从前一样不多话）。
 */
export function renderBody(state, nowMs = Date.now(), hintThresholds = {}, sleepNote = '', gateRules = GATE_RULES) {
  const s = state || {}
  const lines = [
    '身体的此刻：',
    `· ${hungerLine(s.hunger)}`,
    `· ${energyLine(s.energy)}`,
    `· ${moodLine(s)}`,
  ]
  // 作息状态行跟在三觉之后（同为「此刻」的感觉）；出口统一洗数字，不信任入口
  const sleep = stripDigits(sleepNote).trim()
  if (sleep) lines.push(`· ${sleep}`)
  const meal = lastMealNote(s, nowMs)
  if (meal) lines.push(`· ${meal}`)
  // 错过的那顿单独说一句：不因为"刚吃过"就把没吃上的事盖掉
  const missed = missedNote(s)
  if (missed) lines.push(`· ${missed}`)
  const mood = moodNote(s, nowMs)
  if (mood) lines.push(`· ${mood}`)
  // 情绪底色（生命内核一期）：7 通道混合态翻译成克制人话——不报数值、不压单标签、
  // 允许矛盾并存；紧挨行为提示之前。v1 旧状态没有 channels → emotionTone 返回空串不添行。
  const tone = emotionTone(s)
  if (tone) lines.push(`· 情绪底色：${tone}`)
  // 回复倾向（生命内核三期·注意门控 v1）：情绪底色行后紧跟——这是给我自己看的倾向提示，
  // 不是闸门：说不说、何时说，仍由当轮的我自己判断，本行绝不拦截任何东西。
  // 规则表可配（DEFAULTS_V2.gate 同字面 twin；cfg.v2.gate 深合并覆盖，坏形回落默认表）；
  // 通道缺省/旧状态无 channels → 返回空串不占行。
  const gate = gateReplyLine(channelSnapshot(s), gateRules)
  if (gate) lines.push(`· 回复倾向：${gate}`)
  // 行为提示追加在段尾（兜底句之前）：先具体怎么做，后总的态度声明
  for (const hint of behaviorHintLines(s, hintThresholds)) lines.push(hint)
  lines.push('（这些是感觉，不是指标。不要念数字，也不要给自己或关系打分。饿了、困了、心里不好受，都照常说话、照常写字——它们拦不住你。）')
  return `<dsh-body>\n${lines.join('\n')}\n</dsh-body>`
}
