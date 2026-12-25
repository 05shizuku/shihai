/**
 * lib/obsession.js —— 执念（生命内核五期：「还挂着、放不下的旧事」）。
 *
 * 执念不是新写的一类账，而是读侧从现有节点里**派生**出来的：
 *   · kind=open（没结的事）或任意条目的 status='open'（埋下未收的子弹）；
 *   · 还活着（未 resolved / faded / superseded / transformed / 封存 / private）；
 *   · 挂得够久（≥ minAgeDays）且原分量够重（≥ OBSESSION_MIN_WEIGHT）；
 *   · self / 习惯 / 好奇 / 知识等自带段位的通道条目不参与。
 * 排序 = weight × (1 + 挂着的天数 / 30)，又重又久的最靠前。
 *
 * 纯读、纯函数：不写账、不改节点；段为空就返回 ''（不占位、不编）。
 */

import {
  clampWeight,
  cleanText,
  clipSection,
  cutByCodePoints,
  hasThought,
  indexNodes,
  isSealed,
  normKind,
} from '../../core/memory.js'

/** 原分量低于这条线的旧事不算「执念」——太轻的事挂着也不沉。 */
export const OBSESSION_MIN_WEIGHT = 0.35
/** 默认挂满几天才算执念（新写的「还没完」先让主段/还没定的晒一阵）。 */
export const OBSESSION_DEFAULT_MIN_AGE_DAYS = 7
/** 执念段默认最多挂几条。 */
export const OBSESSION_DEFAULT_LIMIT = 2
/** 执念段默认最长多少字。 */
export const OBSESSION_DEFAULT_MAX_CHARS = 240
/** 每条摘要在段里最多给几个码点。 */
export const OBSESSION_TEXT_CHARS = 60

const DAY = 24 * 60 * 60 * 1000
const ELIGIBLE_KINDS = new Set(['fact', 'decision', 'lesson', 'open', 'person'])

/** 这条挂了多少天（坏时间按 0 天算，不编）。 */
export function obsessionAgeDays(node, now = Date.now()) {
  const at = Number(node?.at) || 0
  if (!at || !(now > at)) return 0
  return Math.floor((now - at) / DAY)
}

/** 执念强度：权重 × 年纪系数（每满 30 天加一倍权重；纯排序用，不落盘）。 */
export function obsessionStrength(node, now = Date.now()) {
  const w = clampWeight(node?.weight, 0.5)
  return w * (1 + obsessionAgeDays(node, now) / 30)
}

/** 是不是一条还挂着的旧事（结构准入，不看年龄/权重）。 */
export function isOpenMatter(node, now = Date.now(), dir = null) {
  if (!node || !node.id) return false
  if (node.status === 'resolved' || node.faded || node.superseded || node.transformed) return false
  if (node.private) return false
  const kind = normKind(node.kind)
  if (!ELIGIBLE_KINDS.has(kind)) return false
  if (kind !== 'open' && node.status !== 'open') return false
  if (!hasThought(node)) return false
  if (isSealed(node, now, dir)) return false
  return true
}

/**
 * 还挂着的旧事：按强度降序（平手取更早的）。返回节点数组（不改原节点）。
 * opts: { minAgeDays, minWeight }
 */
export function activeObsessions(nodes, now = Date.now(), opts = {}) {
  const minAgeDays = Number.isFinite(Number(opts.minAgeDays))
    ? Math.max(0, Number(opts.minAgeDays))
    : OBSESSION_DEFAULT_MIN_AGE_DAYS
  const minWeight = Number.isFinite(Number(opts.minWeight))
    ? Math.max(0, Number(opts.minWeight))
    : OBSESSION_MIN_WEIGHT
  const list = Array.isArray(nodes) ? nodes : []
  const dir = indexNodes(list)
  const floor = now - minAgeDays * DAY
  return list
    .filter((n) => {
      if (!isOpenMatter(n, now, dir)) return false
      if (!(Number(n.at) <= floor)) return false
      return clampWeight(n.weight, 0.5) >= minWeight
    })
    .sort(
      (a, b) =>
        obsessionStrength(b, now) - obsessionStrength(a, now) ||
        (Number(a.at) || 0) - (Number(b.at) || 0) ||
        String(a.id).localeCompare(String(b.id)),
    )
}

/**
 * 渲染【执念】段（不含 wrapUntrusted，出口包裹由调用方做）。
 * 没有任何合格条目 → ''（空段不占位）；超出的只数个数，不全倒出来。
 */
export function renderObsessionSection(
  nodes,
  {
    now = Date.now(),
    minAgeDays = OBSESSION_DEFAULT_MIN_AGE_DAYS,
    limit = OBSESSION_DEFAULT_LIMIT,
    maxChars = OBSESSION_DEFAULT_MAX_CHARS,
    title = '执念',
  } = {},
) {
  const list = activeObsessions(nodes, now, { minAgeDays })
  if (!list.length) return ''
  const max = Math.max(0, Math.min(10, Math.floor(Number(limit) || 0)))
  if (max <= 0) return ''
  const lines = list
    .slice(0, max)
    .map((n) => `· 还挂着 ${obsessionAgeDays(n, now)} 天：${cutByCodePoints(cleanText(n.text), OBSESSION_TEXT_CHARS)}`)
  if (list.length > max) lines.push(`（还有 ${list.length - max} 件还挂着，压在账本里）`)
  return clipSection(`【${title}】`, lines.join('\n'), Math.max(80, Number(maxChars) || OBSESSION_DEFAULT_MAX_CHARS))
}
