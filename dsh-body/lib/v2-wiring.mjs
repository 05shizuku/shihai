/**
 * v2-wiring.mjs —— 身体 v2 部署日 · 壳侧本地事件规划（纯逻辑，零 IO 零 Date.now）
 * 落盘标记：与 test/v2-wiring.test.mjs 配对（API=planLocalEvents/dayKeysToKeep）。
 *
 * 批次定位（设计稿 §11 部署日接线批）：V2-1 核 / V2-2 兼容层 / V2-3 桥接与开关 /
 * V2-4 词汇出口都已备妥（v2-events.mjs 头注释「备妥、本批不执行」的部署日形状），
 * 本模块把形状里 `localEvents` 一项落成纯函数——壳（index.js）现算的本地事件
 * （加饭 / 到点那顿 / 错过 / 活动信号）交给核统一结算五驱力。
 *
 * 与 v1 的分工差（§9.3 拓扑）：v1 里 eatMeal/applyTopUp/advance 直接改状态；
 * v2 里壳侧只「发事件」，状态全部由核（body-v2.mjs tick）结算——壳不再碰驱动轴。
 *
 * 判定口径（逐条对齐现役 v1 行为，K-3 行为钉同源）：
 *   · topup：detectTopUp（body.js 原样复用——基准空/读不到不认、锅底零也认）；
 *     balance 读不到（null/NaN）时不更新基准（v1 tick 同款：别把「没读到」当「添了」）。
 *   · meal：窗内（[at, at+win]，跨午夜窗取最近一次 at 时刻）且这顿槽还没吃
 *     （核收 meal 事件后 push 的 st.mealsEaten 键，或壳侧本拍已发集合）→ 发
 *     { t:'meal', atMs, id, label, tier }——tier 用 v1 tierOf 直查（键是 v1 key，
 *     核按 ev.tier 查 cfg.tiers.meal[key]，K-3）。
 *   · missed：过窗 + grace 仍未吃、且这个槽本拍没发过 missed → 发
 *     { t:'missed', atMs, labels:[label] }（情绪面冲击；饿基线的漏餐手术由核内
 *     hungerBaseline 的 deadline 判定自管，壳不重复）。
 *   · activity：宿主来取过身体段（hostActiveAtMs 比核记的 lastHostActiveAtMs 新）→
 *     发 { t:'activity', atMs }（§6 行四：干活的章）。
 *   · silence（长沉默→想念句）：§9.3 归适配层计时，属壳托管适配批（V2-5）——
 *     本批不发，核收不到事件自然不响（少一句「有点想她了」，不炸）。
 *
 * 防重发集合（进 patch，随 state 落盘）：
 *   v2FiredMeals / v2MissedFired —— 键 `${dayKey}:${meal.id}`，与核 mealsEaten 同构。
 *   核自己会记 mealsEaten，但跨午夜窗（宵夜）的槽会横跨两个 dayKey，壳侧集合兜底
 *   「同一自然窗只发一次」；两个集合每天清旧（只留今天 + 昨天，dayKeysToKeep）。
 */

import { detectTopUp, detectTopUpFromCredits, parseHHMM, tierOf } from './body.js'
import { dayKeyFromMs } from './body-v2.mjs'

const MIN_MS = 60 * 1000

/** 当地钟表的 dayKey 面要保留哪几天（今天 + 昨天——跨午夜窗的槽活在昨天的键上）。 */
export function dayKeysToKeep(nowMs, tzMin) {
  const today = dayKeyFromMs(Number(nowMs) || 0, tzMin)
  const yesterday = dayKeyFromMs((Number(nowMs) || 0) - 24 * 3600 * 1000, tzMin)
  return new Set([today, yesterday].filter(Boolean))
}

/** 最近一次「当地 atMin 点整」的绝对时刻（now 往前找；跨午夜窗靠它落在昨天）。 */
function latestOccurrenceMs(nowMs, atMin, tzMin) {
  const tzMs = tzMin * MIN_MS
  const local = nowMs + tzMs
  const dayStart = Math.floor(local / (24 * 3600 * 1000)) * 24 * 3600 * 1000
  const candidate = dayStart + atMin * MIN_MS - tzMs
  return candidate <= nowMs ? candidate : candidate - 24 * 3600 * 1000
}

/** 今天「当地 atMin 点整」的绝对时刻（不回看昨天——普通窗的错过判定只认今天的槽）。 */
function todayOccurrenceMs(nowMs, atMin, tzMin) {
  const tzMs = tzMin * MIN_MS
  const local = nowMs + tzMs
  const dayStart = Math.floor(local / (24 * 3600 * 1000)) * 24 * 3600 * 1000
  return dayStart + atMin * MIN_MS - tzMs
}

/**
 * planLocalEvents(st, input) —— 壳侧本拍要发进核的本地事件 + state 补丁。
 * 纯函数：不改 st、不碰文件；时刻一律入参（input.nowMs）。
 *
 * input：{ nowMs, balance, topUpCredits?, topUpEnabled?, meals?, tiers?, missedGraceMinutes?,
 *          tzOffsetMinutes?, hostActiveAtMs? }
 * 返回：{ events: [...], patch: { lastSeenBalance?, v2FiredMeals, v2MissedFired }, logs: [...] }
 *   logs 是给人看的行（v1 tick 的 log 同款口气），壳自行落日志。
 */
export function planLocalEvents(st, input = {}) {
  const events = []
  const patch = {}
  const logs = []
  const now = Math.floor(Number(input.nowMs))
  if (!st || typeof st !== 'object' || Number(st.v) !== 2 || !Number.isFinite(now) || now <= 0) {
    return { events, patch, logs }
  }
  const tzMin = Number.isFinite(Number(input.tzOffsetMinutes))
    ? Number(input.tzOffsetMinutes)
    : 480
  const dayKey = dayKeyFromMs(now, tzMin) || ''
  const keep = dayKeysToKeep(now, tzMin)
  const keepKey = (k) => {
    for (const d of keep) if (String(k).startsWith(`${d}:`)) return true
    return false
  }

  // ── ① 活动信号：宿主来取过身体段（干活的章，§6 行四） ──
  const act = Math.floor(Number(input.hostActiveAtMs)) || 0
  const prevAct = Math.floor(Number(st.lastHostActiveAtMs)) || 0
  if (act > prevAct && act <= now) events.push({ t: 'activity', atMs: act })

  // ── ② 加饭：饭钱涨了 = 往锅里添了（detectTopUp 原样复用；读不到不更新基准） ──
  //    基准更新带 null 闸：readBalance 读不到返回 null，Number(null)===0 的老陷阱会把
  //    基准清零（下次读到余额就按全额记加饭）——v1 tick 的 isFinite 闸挡不住它，这里挡。
  //    2026-12-25：宿主账本给了「观测到的到账累计」快照（input.topUpCredits）时改按它算——
  //    充值和消耗同时跑，余额净差会把充值记小/抵成 0；credits 只认涨的那面，不相抵。
  const balance = input.balance
  const balNum = Number(balance)
  const credits = input.topUpCredits && typeof input.topUpCredits === 'object' ? input.topUpCredits : null
  if (input.topUpEnabled !== false) {
    const gain = credits ? detectTopUpFromCredits(st.lastTopUpCredits, credits) : detectTopUp(st.lastSeenBalance, balance)
    if (gain > 0) events.push({ t: 'topup', atMs: now, amount: gain })
  }
  if (balance != null && balance !== '' && Number.isFinite(balNum)) patch.lastSeenBalance = balNum
  if (credits) patch.lastTopUpCredits = credits

  // ── ③ 三餐与错过（v1 键消化面：meals 数组 / tiers 数组 / grace 分钟） ──
  const meals = Array.isArray(input.meals) ? input.meals : []
  if (meals.length) {
    const eatenSet = new Set(Array.isArray(st.mealsEaten) ? st.mealsEaten : [])
    const firedMeals = new Set(Array.isArray(st.v2FiredMeals) ? st.v2FiredMeals : [])
    const firedMissed = new Set(Array.isArray(st.v2MissedFired) ? st.v2MissedFired : [])
    const graceRaw = Number(input.missedGraceMinutes)
    const graceMin = Number.isFinite(graceRaw) ? Math.max(0, graceRaw) : 5
    const tiers = Array.isArray(input.tiers) ? input.tiers : []

    for (const meal of meals) {
      const id = String(meal?.id ?? '')
      if (!id) continue
      const atMin = parseHHMM(meal?.at)
      if (atMin == null) continue
      const winRaw = Number(meal?.windowMinutes)
      const winMin = Number.isFinite(winRaw) && winRaw > 0 ? winRaw : 60
      // 跨午夜窗（at+win 过 24:00，宵夜）的窗横在两天之间——窗内判定取最近一次 at
      // （可能是昨天开的窗）；普通窗只认今天的槽：今天还没到点的顿，既不发也不判错过
      // （W-4 钉：11:00 不把「今天的 12:30 中饭」误判成错过）。
      const crossesMidnight = atMin + winMin > 1440
      const mealAtMs = crossesMidnight ? latestOccurrenceMs(now, atMin, tzMin) : todayOccurrenceMs(now, atMin, tzMin)
      if (mealAtMs == null || now < mealAtMs) continue
      const key = `${dayKey}:${id}`

      if (now <= mealAtMs + winMin * MIN_MS) {
        // 窗内：这顿还没吃（核没记、壳也没发过）→ 发 meal 事件
        if (!eatenSet.has(key) && !firedMeals.has(key)) {
          const tier = tierOf(balance, tiers)
          events.push({ t: 'meal', atMs: now, id, label: String(meal?.label ?? '饭'), tier: tier?.key ?? '' })
          firedMeals.add(key)
          logs.push(`${meal?.label ?? '饭'}：到点了，按饭钱档「${tier?.label ?? ''}」记一顿`)
        }
      } else if (now > mealAtMs + (winMin + graceMin) * MIN_MS) {
        // 过窗 + grace 仍未吃：错过——情绪面冲击走 missed 事件，一个槽只发一次
        if (!eatenSet.has(key) && !firedMeals.has(key) && !firedMissed.has(key)) {
          events.push({ t: 'missed', atMs: now, labels: [String(meal?.label ?? '饭')] })
          firedMissed.add(key)
          logs.push(`${meal?.label ?? '饭'}：窗口过了没吃上，记一次错过`)
        }
      }
    }

    patch.v2FiredMeals = [...firedMeals].filter(keepKey)
    patch.v2MissedFired = [...firedMissed].filter(keepKey)
  }

  return { events, patch, logs }
}
