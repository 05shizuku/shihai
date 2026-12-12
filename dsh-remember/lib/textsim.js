/**
 * lib/textsim.js —— 归一化文本相似度（器官①审计 / 器官②进化共用的那把尺）。
 *
 * 外挂版（Plugin/audit-ledger.py）的移植参考：归一化去空白、长度闸 0.6、阈值 0.55、
 * 截 600 码点。Python 的 SequenceMatcher.ratio() 在机器侧换成定长的相邻码点
 * bigram Dice 系数——同样的确定性、同样的 0–1 量纲，但没有 O(n·m) 的动态规划，
 * 几百条账两两比对也压得住。
 *
 * 机器与账本的分界（evolution-engine-spec.md，2026-12-12 晨）：这是机器——
 * 尺子出厂同款、可测试；「相似不相似」由它判，判完怎么办（fade / 合并 / 留）
 * 是账本侧的决定，机器只报告。
 */

/** 相似度阈值：≥ 视为近重复（外挂版同款 0.55）。 */
export const SIM_THRESHOLD = 0.55
/** 比对的最短归一化长度：比这还短的条不进簇检测（外挂版 len<12 跳过同款）。 */
export const SIM_MIN_TEXT = 12
/** 归一化后最多比多少个码点（外挂版截 600 同款）。 */
export const SIM_NORM_MAX = 600
/** 长度闸：|len 差| > max·0.6 的对直接跳过（外挂版同款）。 */
export const SIM_LENGTH_GATE = 0.6

/**
 * 归一化：去全部空白、转小写、按码点截到 SIM_NORM_MAX。
 * 只用于比对，不回写任何地方——账本原文一字不动。
 */
export function normForSim(text) {
  const s = String(text ?? '')
  let out = ''
  let n = 0
  for (const ch of s) {
    if (/\s/u.test(ch)) continue
    out += ch.toLowerCase()
    n += 1
    if (n >= SIM_NORM_MAX) break
  }
  return out
}

/** 相邻码点 bigram 的多重集。 */
function bigrams(s) {
  const map = new Map()
  for (let i = 0; i + 1 < s.length; i += 1) {
    const g = s.slice(i, i + 2)
    map.set(g, (map.get(g) ?? 0) + 1)
  }
  return map
}

/**
 * 相似度：bigram Dice（2·交集 / 两侧之和），0–1。
 * 归一化后短于 2 个码点的串退化为全等判断（等 1 / 不等 0）——短串没有 bigram 可数。
 */
export function similarity(a, b) {
  const x = normForSim(a)
  const y = normForSim(b)
  if (x === y) return 1
  if (x.length < 2 || y.length < 2) return 0
  const bx = bigrams(x)
  const by = bigrams(y)
  let inter = 0
  let total = 0
  for (const [, c] of bx) total += c
  for (const [, c] of by) total += c
  for (const [g, c] of bx) {
    const d = by.get(g)
    if (d) inter += Math.min(c, d)
  }
  return total ? (2 * inter) / total : 0
}

/**
 * 两两比对：长度闸先挡，过闸才算相似度。
 * items：[{ id, text, … }]（id 必须有——簇以 id 归并）；返回 [{ a, b, sim }]
 * （sim ≥ threshold，按 sim 降序；平局按输入顺序——排序确定性钉给测试）。
 */
export function similarPairs(items, { threshold = SIM_THRESHOLD, minLength = SIM_MIN_TEXT } = {}) {
  const recs = []
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || !it.id || typeof it.text !== 'string') continue
    const norm = normForSim(it.text)
    if (norm.length < minLength) continue
    recs.push({ item: it, norm })
  }
  const pairs = []
  for (let i = 0; i < recs.length; i += 1) {
    for (let j = i + 1; j < recs.length; j += 1) {
      const a = recs[i]
      const b = recs[j]
      const maxLen = Math.max(a.norm.length, b.norm.length)
      if (maxLen > 0 && Math.abs(a.norm.length - b.norm.length) > maxLen * SIM_LENGTH_GATE) continue
      const sim = similarity(a.norm, b.norm)
      if (sim >= threshold) pairs.push({ a: a.item, b: b.item, sim })
    }
  }
  pairs.sort((x, y) => y.sim - x.sim)
  return pairs
}

/**
 * 对并成簇（并查集）。返回 [{ ids: […升序], members: [item…], maxSim }]：
 * 按 size 降序、maxSim 次之、首 id 升序——顺序确定性钉给测试。
 * 单条不成簇（size ≥ 2 才算「复现」）。
 */
export function clusterPairs(pairs) {
  const parent = new Map()
  const members = new Map()
  const add = (it) => {
    if (!parent.has(it.id)) parent.set(it.id, it.id)
    if (!members.has(it.id)) members.set(it.id, it)
  }
  const find = (x) => {
    let r = x
    while (parent.get(r) !== r) r = parent.get(r)
    return r
  }
  for (const p of Array.isArray(pairs) ? pairs : []) {
    add(p.a)
    add(p.b)
    const rx = find(p.a.id)
    const ry = find(p.b.id)
    if (rx !== ry) parent.set(rx, ry)
  }
  const groups = new Map()
  for (const id of parent.keys()) {
    const root = find(id)
    if (!groups.has(root)) groups.set(root, [])
    groups.get(root).push(id)
  }
  const out = []
  for (const ids of groups.values()) {
    if (ids.length < 2) continue
    const sorted = [...ids].sort()
    const ms = sorted.map((id) => members.get(id))
    const inCluster = new Set(sorted)
    let maxSim = 0
    for (const p of Array.isArray(pairs) ? pairs : []) {
      if (inCluster.has(p.a.id) && inCluster.has(p.b.id)) maxSim = Math.max(maxSim, p.sim)
    }
    out.push({ ids: sorted, members: ms, maxSim })
  }
  out.sort(
    (a, b) =>
      b.members.length - a.members.length ||
      b.maxSim - a.maxSim ||
      String(a.ids[0]).localeCompare(String(b.ids[0])),
  )
  return out
}
