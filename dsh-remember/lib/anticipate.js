/**
 * lib/anticipate.js —— 预告的关心（像真人陪伴改造之四，G1）。
 *
 * 她的日子（考试／复诊／生日……）住 <dataDir>/her-events.jsonl，一行一条：
 *   {"at":"2026-12-20","label":"考试","remindBeforeHours":24}
 * 读侧：dsh-remember:anticipate 段渲染时查未来窗口内的事件，命中注入
 *   「预告：明天她有考试——可以提前说句加油」；没有事件 → 空段不占位（不编）。
 *
 * 设计分寸：
 *   · 纯函数只此一份（commands/status.mjs 与 service/server.mjs 共用，先例 = person 段）；
 *     文件缓存（本日键 + 文件戳 bust）与 wrapUntrusted 出口包裹住在 status.mjs。
 *   · at 只给到「日」（YYYY-MM-DD）时这一天整天算数：当天任何时刻都命中
 *     （夜里也该知道「今天她有考试」）；带了具体时刻（HH:MM / ISO）就按时刻算窗口。
 *   · 提前量按每条的 remindBeforeHours（缺省 24 小时）；命中的多事件按时间正序，
 *     最多 ANTICIPATE_MAX_LINES 行——开头只挂几条是这本账的规矩，预告不例外。
 *   · 解析不了的行跳过，宁可不提不编；本模块绝不抛（调用方 catch 也只是兜底）。
 */

import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

/** 一小时的毫秒数 */
const HOUR = 3_600_000
/** 一天的毫秒数 */
const DAY = 24 * HOUR

export const HER_EVENTS_FILE = 'her-events.jsonl'
export const ANTICIPATE_DEFAULT_HOURS = 24
/** 预告段一次最多提几件——再多就该整理日子而不是堆 prompt */
export const ANTICIPATE_MAX_LINES = 3

/** 本地时区的 YYYY-MM-DD（日期字词「今天/明天」按她的钟算，不按 UTC） */
export function localDayKey(ms) {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * 解析 at 字段 → { moment, dateOnly }。
 *   YYYY-MM-DD            → 当日本地 00:00，dateOnly=true（整天算数）
 *   YYYY-MM-DD HH:MM[:SS] → 当地该时刻，dateOnly=false
 *   其余（ISO 8601 等）   → Date.parse 吃得下就按时刻算，dateOnly=false
 * 认不出 → null（不编）。
 */
export function parseEventAt(raw) {
  const s = String(raw ?? '').trim()
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s)
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    // JS Date 对越界分量静默 rollover（2026-13-40 → 2027-02-09）——分量回对不上就不认
    if (!Number.isFinite(d.getTime())) return null
    if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null
    return { moment: d.getTime(), dateOnly: true }
  }
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s)
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0))
    if (!Number.isFinite(d.getTime())) return null
    if (
      d.getFullYear() !== Number(m[1]) ||
      d.getMonth() !== Number(m[2]) - 1 ||
      d.getDate() !== Number(m[3]) ||
      d.getHours() !== Number(m[4]) ||
      d.getMinutes() !== Number(m[5])
    ) {
      return null
    }
    return { moment: d.getTime(), dateOnly: false }
  }
  const t = Date.parse(s)
  if (Number.isFinite(t)) return { moment: t, dateOnly: false }
  return null
}

/** 归一一条事件行：认不出的字段 → null（坏行跳过，不编） */
export function normHerEvent(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const atParsed = parseEventAt(raw.at)
  if (!atParsed) return null
  const label = String(raw.label ?? '').trim()
  if (!label) return null
  const hours = Number(raw.remindBeforeHours)
  return {
    at: String(raw.at).trim(),
    label,
    remindBeforeHours: Number.isFinite(hours) && hours > 0 ? hours : ANTICIPATE_DEFAULT_HOURS,
    hint: String(raw.hint ?? '').trim(),
    moment: atParsed.moment,
    dateOnly: atParsed.dateOnly,
  }
}

/** 解析整个文件原文 → 事件数组（坏行静默跳过；空文件/空串 → []） */
export function parseHerEvents(rawText) {
  const out = []
  for (const line of String(rawText ?? '').split(/\r?\n/)) {
    const s = line.trim()
    if (!s) continue
    let obj = null
    try {
      obj = JSON.parse(s)
    } catch {
      continue
    }
    const ev = normHerEvent(obj)
    if (ev) out.push(ev)
  }
  return out
}

/** 日期字词：同一本地日历日=今天，差 1=明天，差 2=后天，更远=「N 天后」 */
function dayWord(fromMs, toMs) {
  const a = localDayKey(fromMs)
  const b = localDayKey(toMs)
  if (a === b) return '今天'
  const diff = Math.round((Date.parse(`${b}T00:00:00`) - Date.parse(`${a}T00:00:00`)) / DAY)
  if (diff === 1) return '明天'
  if (diff === 2) return '后天'
  return `${diff} 天后`
}

/**
 * 窗口内的预告 → 渲染用的命中列表（按事件时刻正序，最多 ANTICIPATE_MAX_LINES 条）。
 *   时刻型：now < moment ≤ now + remindBeforeHours*HOUR
 *   全天型：event 日与本日或窗口内的日期重叠（当天整天算数，夜里也提「今天」）
 */
export function upcomingHerEvents(events, t) {
  const now = Number(t) || 0
  const hits = []
  for (const ev of events ?? []) {
    if (ev.dateOnly) {
      const dayEnd = ev.moment + DAY // YYYY-MM-DD 当天的最后一刻（次日凌晨前都算当天）
      if (dayEnd <= now) continue // 日子过完了
      if (ev.moment - now > ev.remindBeforeHours * HOUR) continue // 还没到提前量
    } else {
      if (ev.moment <= now) continue // 时刻过了
      if (ev.moment - now > ev.remindBeforeHours * HOUR) continue // 还没到提前量
    }
    hits.push(ev)
  }
  hits.sort((a, b) => a.moment - b.moment)
  return hits.slice(0, ANTICIPATE_MAX_LINES)
}

/** 渲染段文本（不含 wrapUntrusted——出口包裹由调用方做）：命中必非空才调 */
export function renderAnticipateText(hits, t) {
  const lines = []
  for (const ev of hits ?? []) {
    // 日期型「明天她有考试」；时刻型带钟点「明天 14:00 她有面试」（钟点后留空格断句）
    const when = ev.dateOnly
      ? dayWord(t, ev.moment)
      : `${dayWord(t, ev.moment)} ${new Date(ev.moment).toTimeString().slice(0, 5)}`
    const label = ev.label
    const hint = ev.hint || '加油'
    lines.push(ev.dateOnly ? `预告：${when}她有${label}——可以提前说句${hint}` : `预告：${when} 她有${label}——可以提前说句${hint}`)
  }
  return lines.join('\n')
}

/**
 * 追加一条她的日子（懒建：目录与文件不存在就建——「不存在则懒创建」）。
 * 行形状（G1 规格）：{"at":"2026-12-20","label":"考试","remindBeforeHours":24,"recordedAt":...}
 * at 认不出 → { ok:false, error }（写侧就拒，别让坏行进文件）。
 */
export function appendHerEvent(dataDir, { at, label, remindBeforeHours, hint }, t) {
  const parsed = parseEventAt(at)
  if (!parsed) return { ok: false, error: 'at 不是认得的日期（YYYY-MM-DD，可带 HH:MM）' }
  const row = {
    at: String(at).trim(),
    label: String(label ?? '').trim() || '有事',
    remindBeforeHours:
      Number.isFinite(Number(remindBeforeHours)) && Number(remindBeforeHours) > 0
        ? Number(remindBeforeHours)
        : ANTICIPATE_DEFAULT_HOURS,
    ...(String(hint ?? '').trim() ? { hint: String(hint).trim() } : {}),
    recordedAt: Number(t) || Date.now(),
  }
  try {
    mkdirSync(dataDir, { recursive: true })
    appendFileSync(join(dataDir, HER_EVENTS_FILE), JSON.stringify(row) + '\n', 'utf8')
    return { ok: true, row }
  } catch (err) {
    return { ok: false, error: String(err?.message ?? err).slice(0, 160) }
  }
}
