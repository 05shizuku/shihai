/**
 * lib/guard.js —— 时段护栏（纯逻辑）：发声窗口判断。
 *
 * 「想说话就说话」的边界：深夜不打扰主人作息。
 * 默认窗口 08:00-23:00（quietStart 23:00 = 23:00 后安静到次日 08:00）。
 * 纯函数：时刻入参（分钟数），不读钟。
 */

/** "HH:MM" → 分钟数；坏形 → null（调用方按保守方向处理） */
export function hhmmToMin(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s ?? '').trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return null
  return h * 60 + min
}

/**
 * quietNow(nowMin, { quietStart, quietEnd }) → boolean
 * 跨午夜窗口支持（quietStart 23:00 → quietEnd 08:00 = 23:00→24:00 ∪ 0:00→8:00）。
 * 任何时刻解析失败 → true（保守方向：宁可静音，不可半夜吵人）。
 */
export function quietNow(nowMin, { quietStart = '23:00', quietEnd = '08:00' } = {}) {
  const now = Math.floor(Number(nowMin))
  if (!Number.isFinite(now) || now < 0) return true
  const start = hhmmToMin(quietStart)
  const end = hhmmToMin(quietEnd)
  if (start === null || end === null) return true
  const cur = now % 1440
  if (start === end) return false
  if (start < end) return cur >= start && cur < end
  return cur >= start || cur < end
}
