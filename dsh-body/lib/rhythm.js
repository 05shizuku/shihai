/**
 * rhythm.js —— 自适应作息（2026-12-19 猫猫拍板）：
 * 静态睡眠窗（23:00–08:00）适配不了动态作息（有时 7 点起有时 9 点还没起），
 * 改成从实际行为学出来的动态窗口。
 *
 * 三件事：
 *   ① 采集：mood-events / body-events 的事件时间戳 + 宿主渲染信号 → activity-log.jsonl，
 *      每天一行 {date, firstActive, lastActive}，滚动保留最近 14 天（index.js 只做读写接线）；
 *   ② 学习：最近 learnDays(7) 天、样本 ≥ minSamples(3) 才学——醒点=首次活跃均值，
 *      睡点=末次活跃均值+30 分钟（收尾之后还要一会儿才真睡下），各带 ±varianceHours(1.5h)
 *      浮动带；离群（偏离均值 > 3 小时的天）先剔再算。末次活跃常跨午夜（23:45/00:15），
 *      均值按钟面圆算——不会把一窝深夜平均成正午；
 *   ③ 渐变：醒窗开始前 1 小时到醒窗均值 =「可能醒了（置信度渐升）」；
 *      睡窗均值前 1 小时到均值 =「可能在收尾」、均值到均值+1 小时 =「可能睡了」；
 *      其余时段按学到的窗判睡着/醒着（白天醒着不给状态行，跟从前一样不多话）。
 *
 * 纪律：
 *   · 纯判定全在本模块（可测）；index.js 只做接线（读事件、落文件、把状态行递给渲染）；
 *   · enabled=false 或样本不够 → 调用方完全回退静态行为（向后兼容）；
 *   · 文案零阿拉伯数字（「只描述感觉，不报数字」硬线，测试守住）。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parseHHMM } from './body.js'

/** 一天的分钟数（钟面圆的周长） */
export const MINUTES_PER_DAY = 1440

/** 'HH:MM' → 分钟（0–1439）；认不出 → null。承 parseHHMM 宽松口径（全角冒号/分钟一位都收）。 */
export function hhmmToMin(s) {
  return parseHHMM(s)
}

/** 分钟 → 'HH:MM'（补零；越界绕钟面回卷；非法 → ''） */
export function minToHHMM(min) {
  const m = Math.floor(Number(min))
  if (!Number.isFinite(m)) return ''
  const t = ((m % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}

/** 时刻(ms) → 当地日键 YYYY-MM-DD（采集按当地钟面走，跟 v1 三餐/睡眠判定同一帧） */
export function localDateKey(ms) {
  const d = new Date(ms)
  const t = d.getTime()
  if (!Number.isFinite(t)) return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 时刻(ms) → 当地钟面的分钟数 */
export function localMinute(ms) {
  const d = new Date(ms)
  if (!Number.isFinite(d.getTime())) return NaN
  return d.getHours() * 60 + d.getMinutes()
}

/** 时刻换轴：ms 数直收；ISO 串 Date.parse；认不出 → NaN（不造时刻、不谎报） */
function msOf(v) {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : NaN
  if (typeof v === 'string' && v.trim()) {
    const t = Date.parse(v)
    return Number.isFinite(t) ? t : NaN
  }
  return NaN
}

/**
 * collectActivityRows(existing, streams, opts) → 新的 activity 行数组（按日期升序）。
 *
 *   existing: 盘上现有行（{date, firstActive, lastActive}，坏形行忽略）
 *   streams:  { moodEvents, bodyEvents, renderFirstMs, renderLastMs }
 *             —— mood/body 是两份事件流（行带 at：ms 数或 ISO 串都认）；
 *                renderFirst/Last 是宿主当天渲染信号的最早/最晚时刻（她这会儿在干活，
 *                这是行为证据；进程内存账，index.js 接线递进来）。
 *   opts:     { nowMs, keepDays = 14 }
 *
 * 规则：
 *   · 未来时刻（at > nowMs）不算（时钟偏差别把明天提前写进账）；
 *   · 同一天有行为证据（mood 流/渲染信号）就按它记；没有才用 body 流兜底——
 *     body 的三餐/状态行是心跳按钟点排的，不随她起卧走，只配当「机器活着」的兜底
 *     （拍板学的是她的作息，不是饭点的作息；三餐行会把醒点钉死在早饭铃上）；
 *   · 快照覆盖到的天整行重算（两份流都是 append-only，尾读足以覆盖 14 天）；
 *     快照没覆盖到的旧天原样保留（读不到 ≠ 没发生）；
 *   · 超过 keepDays 的旧行裁掉（按日期留最近）。
 */
export function collectActivityRows(existing, streams, opts = {}) {
  const nowMs = Number(opts.nowMs) || Date.now()
  const keepDays = Math.max(1, Math.floor(Number(opts.keepDays) || 14))
  const strong = new Map() // 行为证据：date → [ms]
  const weak = new Map() // 心跳兜底：date → [ms]
  const push = (map, ms) => {
    const t = Number(ms)
    if (!Number.isFinite(t) || t <= 0 || t > nowMs) return
    const key = localDateKey(t)
    if (!key) return
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(t)
  }
  for (const ev of Array.isArray(streams?.moodEvents) ? streams.moodEvents : []) push(strong, msOf(ev?.at))
  for (const ev of Array.isArray(streams?.bodyEvents) ? streams.bodyEvents : []) push(weak, msOf(ev?.at))
  push(strong, streams?.renderFirstMs)
  push(strong, streams?.renderLastMs)

  const firstLastOf = (map, key) => {
    const list = map.get(key)
    if (!list || !list.length) return null
    let min = list[0]
    let max = list[0]
    for (const v of list) {
      if (v < min) min = v
      if (v > max) max = v
    }
    return {
      date: key,
      firstActive: minToHHMM(localMinute(min)),
      lastActive: minToHHMM(localMinute(max)),
    }
  }

  const covered = new Set([...strong.keys(), ...weak.keys()])
  const fresh = []
  for (const key of covered) {
    const row = firstLastOf(strong, key) || firstLastOf(weak, key)
    if (row) fresh.push(row)
  }
  const kept = (Array.isArray(existing) ? existing : []).filter((r) => {
    const d = String(r?.date ?? '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || covered.has(d)) return false
    return hhmmToMin(r?.firstActive) != null && hhmmToMin(r?.lastActive) != null
  })
  return [...kept, ...fresh]
    .sort((a, b) => (String(a.date) < String(b.date) ? -1 : String(a.date) > String(b.date) ? 1 : 0))
    .slice(-keepDays)
}

/** 钟面圆距离：两时刻在钟面上的最短弧（分钟，0–720） */
function circularDist(a, b) {
  const d = Math.abs((((a - b) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY)
  return d > MINUTES_PER_DAY / 2 ? MINUTES_PER_DAY - d : d
}

/** 钟面圆均值：把时刻当钟面角求向量平均（跨午夜的凌晨簇不会平均成正午）。空集 → null。 */
function circularMean(mins) {
  const vals = (Array.isArray(mins) ? mins : []).filter((m) => Number.isFinite(m))
  if (!vals.length) return null
  let s = 0
  let c = 0
  for (const m of vals) {
    const a = (m / MINUTES_PER_DAY) * Math.PI * 2
    s += Math.sin(a)
    c += Math.cos(a)
  }
  if (Math.abs(s) < 1e-9 && Math.abs(c) < 1e-9) {
    // 反向相消（两拨人对称摊在钟面两侧）：圆均值没有意义，退回算术均值（病态输入，别崩就行）
    let sum = 0
    for (const m of vals) sum += m
    return (((Math.round(sum / vals.length) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY)
  }
  let ang = Math.atan2(s, c)
  if (ang < 0) ang += Math.PI * 2
  return Math.round((ang / (Math.PI * 2)) * MINUTES_PER_DAY) % MINUTES_PER_DAY
}

/** 离群预算：偏离均值超过 3 小时的天先剔掉再算（拍板口径；两侧独立剔）。 */
const OUTLIER_MIN = 180

/** 带离群剔除的圆均值：先按全样本算一轮，剔掉离群再算一轮。剔光 = 数据不可信 → null。 */
function robustCircularMean(mins) {
  const vals = (Array.isArray(mins) ? mins : []).filter((m) => Number.isFinite(m))
  if (!vals.length) return null
  const first = circularMean(vals)
  if (first == null) return null
  const kept = vals.filter((v) => circularDist(v, first) <= OUTLIER_MIN)
  if (!kept.length) return null
  return circularMean(kept) ?? first
}

const clampNum = (v, def, lo, hi) => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def
}

/**
 * learnRhythm(rows, opts) → rhythm | null
 *   rows: activity 行（{date, firstActive, lastActive}；乱序也行，内部按日期排）
 *   opts: { learnDays = 7, varianceHours = 1.5, minSamples = 3 }
 *
 * 返回 null = 样本不够/数据不可信（调用方回退静态配置）。
 * rhythm: { samples, wakeMin, sleepMin, wakeBandMin, sleepBandMin }
 *   wakeMin       首次活跃的圆面均值（分钟）——她常在什么时候动
 *   sleepMin      末次活跃的圆面均值 + 30 分钟——收尾之后还要一会儿才真睡下
 *   wakeBandMin   醒窗浮动带（±分钟，varianceHours × 60）
 *   sleepBandMin  睡窗浮动带（同上）
 */
export function learnRhythm(rows, opts = {}) {
  const learnDays = Math.max(1, Math.floor(clampNum(opts.learnDays, 7, 1, 366)))
  const bandMin = Math.round(clampNum(opts.varianceHours, 1.5, 0.1, 12) * 60)
  const minSamples = Math.max(1, Math.floor(clampNum(opts.minSamples, 3, 1, learnDays)))
  const recent = (Array.isArray(rows) ? rows : [])
    .filter((r) => r && hhmmToMin(r?.firstActive) != null && hhmmToMin(r?.lastActive) != null)
    .sort((a, b) => (String(a.date) < String(b.date) ? -1 : String(a.date) > String(b.date) ? 1 : 0))
    .slice(-learnDays)
  if (recent.length < minSamples) return null
  const wake = robustCircularMean(recent.map((r) => hhmmToMin(r.firstActive)))
  const sleep = robustCircularMean(recent.map((r) => hhmmToMin(r.lastActive)))
  if (wake == null || sleep == null) return null
  return {
    samples: recent.length,
    wakeMin: wake,
    sleepMin: (sleep + 30) % MINUTES_PER_DAY,
    wakeBandMin: bandMin,
    sleepBandMin: bandMin,
  }
}

/** 渐变带的宽度（拍板口径：睡窗均值前 1 小时到均值+1 小时；醒窗开始再往前 1 小时起坡） */
const EDGE_MIN = 60

/**
 * sleepState(nowMin, rhythm) → { state, line }
 *   nowMin: 当地钟面分钟；rhythm: learnRhythm 的产出（null = 没学到）
 *
 * 以睡均值 s 为锚顺钟面走（d = now − s）：
 *   [s, s+60)                     drifting 「可能刚睡下，也可能还在磨蹭」
 *   [s+60, 醒窗开始−1h)           asleep   「按她的节奏，这会儿多半睡了」（学到的窗，硬判段）
 *   [醒窗开始−1h, 醒均值)         waking   置信度渐升：三段文案（多半还睡着→可能醒了→可能刚醒）
 *   [醒均值, 睡均值−1h)           awake    line ''（白天跟从前一样，不多话）
 *   [睡均值−1h, s)                winding  「可能在收尾今天的事，还没睡」
 * 醒窗开始 = 醒均值 − wakeBandMin（item 2 的浮动带）。
 * 学到的窗太窄（< max(3h, 浮动带+2h)）或没学到 → { state:'unknown', line:'' }，回静态。
 */
export function sleepState(nowMin, rhythm) {
  const t = ((Math.floor(Number(nowMin)) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY
  if (!rhythm || !Number.isFinite(rhythm.wakeMin) || !Number.isFinite(rhythm.sleepMin)) {
    return { state: 'unknown', line: '' }
  }
  const s = ((Math.round(rhythm.sleepMin) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY
  const w = ((Math.round(rhythm.wakeMin) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY
  const wb = Math.max(0, Math.round(Number(rhythm.wakeBandMin) || 0))
  const span = (((w - s) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY // 睡→醒 的跨度
  // 窗太窄/太宽都不可信：渐变带（睡侧 2h + 醒侧 wb+1h）还没摆下就没法渐变了
  if (span < Math.max(180, wb + 120) || span > MINUTES_PER_DAY - EDGE_MIN) {
    return { state: 'unknown', line: '' }
  }
  const d = (((t - s) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY
  if (d < EDGE_MIN) return { state: 'drifting', line: '可能刚睡下，也可能还在磨蹭' }
  const asleepLen = span - wb - EDGE_MIN * 2 // [s+60, 醒窗开始−1h)
  if (d < EDGE_MIN + asleepLen) return { state: 'asleep', line: '按她的节奏，这会儿多半睡了' }
  if (d < span) {
    const p = (d - (span - wb - EDGE_MIN)) / (wb + EDGE_MIN) // 0→1 置信度渐升
    if (p < 1 / 3) return { state: 'waking', line: '多半还睡着，快到她常醒的时候了' }
    if (p < 2 / 3) return { state: 'waking', line: '可能醒了，也可能还赖一会儿床' }
    return { state: 'waking', line: '可能刚醒' }
  }
  if (d < MINUTES_PER_DAY - EDGE_MIN) return { state: 'awake', line: '' }
  return { state: 'winding', line: '可能在收尾今天的事，还没睡' }
}

// ────────────────────────── activity-log.jsonl 读写（index.js 接线用） ──────────────────────────

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** 行整形：非法字段丢弃、HH:MM 归一（补零）；不合法 → null */
function normRow(r) {
  const date = String(r?.date ?? '')
  const first = hhmmToMin(r?.firstActive)
  const last = hhmmToMin(r?.lastActive)
  if (!DATE_RE.test(date) || first == null || last == null) return null
  return { date, firstActive: minToHHMM(first), lastActive: minToHHMM(last) }
}

/** 读 activity-log.jsonl：坏行跳过、BOM 剥离（全家读口纪律）、HH:MM 归一。文件不在 = 空。 */
export function readActivityLog(file) {
  if (!file || !existsSync(file)) return []
  let text = ''
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  const rows = []
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim()
    if (!s) continue
    try {
      const row = normRow(JSON.parse(s))
      if (row) rows.push(row)
    } catch {
      /* 坏行跳过，不算崩 */
    }
  }
  return rows
}

/** 写 activity-log.jsonl：整文件原子重写（≤14 行，tmp+rename）。写不进去返回 false，不抛。 */
export function writeActivityLog(file, rows) {
  if (!file || !Array.isArray(rows)) return false
  const normed = rows.map(normRow)
  if (normed.some((r) => r == null)) return false
  try {
    mkdirSync(dirname(file), { recursive: true })
    const body = `${normed.map((r) => JSON.stringify(r)).join('\n')}\n`
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmp, body, 'utf8')
    try {
      renameSync(tmp, file)
    } catch (err) {
      try {
        rmSync(tmp, { force: true })
      } catch {
        /* 清不掉就算了，下一拍重试 */
      }
      return false
    }
    return true
  } catch {
    return false
  }
}
