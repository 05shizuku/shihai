/**
 * lib/wishes.js —— 憧憬（生命内核五期：「将来惦记的事」）。
 *
 * 轻量旁路存储，不改账本协议：<dataDir>/wishes.jsonl 一行一条、只增不改。
 *   add 行：{"id":"w_…","at":…,"action":"add","text":"…","due":"YYYY-MM-DD"(可选)}
 *   done 行：{"id":"w_…","at":…,"action":"done"}
 * 读侧按 id 折叠成当前状态：后写的 add 顶前值、done 只把对应的那件盖上（不删历史）。
 *
 * 排序：有 due 的按到期日近的在前，无 due 的按写下时间新的在前；最多 limit 条。
 * 渲染：无数据 → ''（空段不占位）；出口 wrapUntrusted 由调用方做。
 */

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanText, clipSection, cutByCodePoints } from '../../core/memory.js'

export const WISHES_FILE = 'wishes.jsonl'
export const WISHES_DEFAULT_LIMIT = 3
export const WISHES_DEFAULT_MAX_CHARS = 320
export const WISH_TEXT_MAX = 400
export const WISH_TEXT_CHARS = 60

const DAY = 24 * 60 * 60 * 1000
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/** 本地日历日 YYYY-MM-DD（due 的「还有几天」按本地钟算）。 */
export function localDayKey(ms) {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * 解析 due（只认 YYYY-MM-DD）→ { day, moment }（本地 00:00）；认不出 → null。
 * 越界日期（2026-13-40）不认——不编。
 */
export function parseDueDay(raw) {
  const s = String(raw ?? '').trim()
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s)
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  if (!Number.isFinite(d.getTime())) return null
  if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null
  return { day: localDayKey(d.getTime()), moment: d.getTime() }
}

/** 一行 → 归一化事件；认不出 → null（坏行跳过，不编）。 */
export function normWishRow(raw) {
  if (!isObj(raw)) return null
  const id = String(raw.id ?? '').trim()
  const at = Number(raw.at)
  if (!id || !Number.isFinite(at) || at <= 0) return null
  const action = raw.action === 'done' ? 'done' : 'add'
  if (action === 'done') return { id, at, action }
  const text = cleanText(raw.text, WISH_TEXT_MAX)
  if (!text) return null
  const due = parseDueDay(raw.due)
  return { id, at, action, text, ...(due ? { due: due.day } : {}) }
}

/** 整本文件原文 → 事件数组（坏行静默跳过）。 */
export function parseWishes(rawText) {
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
    const row = normWishRow(obj)
    if (row) out.push(row)
  }
  return out
}

/** 事件流按 id 折叠成当前状态（只增不改的好处：历史行永远还在）。 */
export function foldWishes(rows) {
  const map = new Map()
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || !row.id) continue
    if (row.action === 'done') {
      const cur = map.get(row.id)
      if (cur) map.set(row.id, { ...cur, done: true, doneAt: row.at })
      continue
    }
    map.set(row.id, {
      id: row.id,
      at: row.at,
      text: row.text,
      ...(row.due ? { due: row.due } : {}),
      done: false,
    })
  }
  return [...map.values()]
}

/** 读文件并折叠；文件不存在/读不动 → []（不报错、不编）。 */
export function readWishesFile(file) {
  let raw = ''
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    raw = ''
  }
  return foldWishes(parseWishes(raw))
}

/** 还惦记着的憧憬：未 done；有 due 的按到期日近的在前，无 due 的按写下时间新的在前。 */
export function activeWishes(wishes, now = Date.now(), { limit = WISHES_DEFAULT_LIMIT } = {}) {
  const list = (Array.isArray(wishes) ? wishes : [])
    .filter((w) => w && w.id && !w.done)
    .sort((a, b) => {
      const da = a.due ? parseDueDay(a.due)?.moment : NaN
      const db = b.due ? parseDueDay(b.due)?.moment : NaN
      const fa = Number.isFinite(da)
      const fb = Number.isFinite(db)
      if (fa && fb && da !== db) return da - db
      if (fa !== fb) return fa ? -1 : 1
      return (Number(b.at) || 0) - (Number(a.at) || 0) || String(a.id).localeCompare(String(b.id))
    })
  const max = Math.max(0, Math.min(10, Math.floor(Number(limit) || 0)))
  return list.slice(0, max)
}

/** 到期日的话：还有 N 天 / 就是今天 / 已过 N 天。 */
export function dueWord(due, now = Date.now()) {
  const parsed = parseDueDay(due)
  if (!parsed) return ''
  const today = parseDueDay(localDayKey(now))
  const diff = Math.round((parsed.moment - today.moment) / DAY)
  const md = parsed.day.slice(5)
  if (diff > 0) return `还有 ${diff} 天（${md}）`
  if (diff === 0) return `就是今天（${md}）`
  return `原定 ${md}（已过 ${-diff} 天）`
}

/** 渲染【憧憬】段（不含 wrapUntrusted）：无数据 → ''。 */
export function renderWishesSection(
  wishes,
  { now = Date.now(), limit = WISHES_DEFAULT_LIMIT, maxChars = WISHES_DEFAULT_MAX_CHARS, title = '憧憬' } = {},
) {
  const list = activeWishes(wishes, now, { limit })
  if (!list.length) return ''
  const lines = list.map((w) => {
    const text = cutByCodePoints(cleanText(w.text), WISH_TEXT_CHARS)
    if (w.due && parseDueDay(w.due)) return `· ${dueWord(w.due, now)}：${text}`
    return `· 惦记着：${text}`
  })
  const total = (Array.isArray(wishes) ? wishes : []).filter((w) => w && w.id && !w.done).length
  if (total > list.length) lines.push(`（还有 ${total - list.length} 件惦记着，压在账本里）`)
  return clipSection(`【${title}】`, lines.join('\n'), Math.max(80, Number(maxChars) || WISHES_DEFAULT_MAX_CHARS))
}

/**
 * 追加一条憧憬（懒创建：目录/文件不存在就建）。坏文本/坏 due → { ok:false, error }。
 * 返回 { ok:true, row }（row 是落盘的那一行）。
 */
export function appendWish(dataDir, { text, due } = {}, now = Date.now()) {
  const clean = cleanText(text, WISH_TEXT_MAX)
  if (!clean) return { ok: false, error: '憧憬得有一句话' }
  let dueDay = null
  if (due !== undefined && due !== null && String(due).trim() !== '') {
    dueDay = parseDueDay(due)
    if (!dueDay) return { ok: false, error: 'due 不是认得的日期（YYYY-MM-DD）' }
  }
  const row = {
    id: `w_${(Number(now) || Date.now()).toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    at: Number(now) || Date.now(),
    action: 'add',
    text: clean,
    ...(dueDay ? { due: dueDay.day } : {}),
  }
  try {
    mkdirSync(dataDir, { recursive: true })
    appendFileSync(join(dataDir, WISHES_FILE), JSON.stringify(row) + '\n', 'utf8')
    return { ok: true, row }
  } catch (err) {
    return { ok: false, error: String(err?.message ?? err).slice(0, 160) }
  }
}

/** 把一件憧憬盖上「done」（追加一行，不改旧行）。 */
export function resolveWish(dataDir, id, now = Date.now()) {
  const key = String(id ?? '').trim()
  if (!key) return { ok: false, error: '要盖哪一件（id）？' }
  const row = { id: key, at: Number(now) || Date.now(), action: 'done' }
  try {
    mkdirSync(dataDir, { recursive: true })
    appendFileSync(join(dataDir, WISHES_FILE), JSON.stringify(row) + '\n', 'utf8')
    return { ok: true, row }
  } catch (err) {
    return { ok: false, error: String(err?.message ?? err).slice(0, 160) }
  }
}
