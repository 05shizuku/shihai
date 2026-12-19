/**
 * lib/chain.js —— 红线串后续的顺藤摸瓜（生命内核二期）。
 *
 * 一件事常常分好几个阶段、隔几个月甚至几年才闭环：埋下子弹（1 号贴）→ 有后续
 * （2 号贴 refs 指回 1 号贴）→ 跨年闭环（3 号贴盖章已闭环）。recall 命中其中
 * 任何一张，沿 refs（正着走 + 反着拽）把整串前因后果拎出来——「顺着红线一拽，
 * 整串全出来」。
 *
 * 红线由调用方守：本模块只负责「怎么拽」，不感知可见性——遍历只经过 isEligible
 * 放行的条（recall 侧挡 sealed/superseded/private，与 WP2 红线同口径），种子自身
 * 无条件入链（它是查询命中，可见性已由调用方把关）。环号按时间排：第 1 环 =
 * 最早埋下的那颗子弹。
 */

/** 一条链最多带出几条（防爆炸；总环数另计，回执 note 里报）。 */
export const CHAIN_SHOW_MAX = 5
/** 遍历上限：连通链点数到这就停（账本条数级别远小于此，纯兜底）。 */
export const CHAIN_SCAN_MAX = 24
/** 链达到几环才提「可以写一张来龙去脉总卡」。 */
export const CHAIN_HINT_MIN = 3

/**
 * 反向索引：id → 指向它的条目 id 列表（谁 refs 了我）。
 * ref 目标全记（含 f_/i_/e_ 事件 id——建图时无法分辨）；链遍历只在 byId 里
 * 找得到节点的目标上走（collectChain），事件 id 自然出局——链只串 r_ 节点。
 */
export function buildBacklinks(nodes) {
  const back = new Map()
  for (const n of Array.isArray(nodes) ? nodes : []) {
    if (!n || !n.id) continue
    for (const r of Array.isArray(n.refs) ? n.refs : []) {
      const key = String(r ?? '').trim()
      if (!key || key === n.id) continue
      if (!back.has(key)) back.set(key, [])
      back.get(key).push(n.id)
    }
  }
  return back
}

/**
 * 从种子沿 refs 双向收集连通链（BFS）。
 * seeds：命中条数组（自身无条件入链）；byId：id → 节点 的 Map；backlinks：buildBacklinks
 * 的产物；isEligible(node) → boolean，放行才入链、不放行不穿过（藤在那儿断）。
 * 返回 { ids: [全链 id，含种子], nodes: [全链节点，按 at 升序、平局按 id],
 *        size: 全链条数, newest: 时间最新的那条节点 }。
 * refs 指向已删/不存在的 id → 静默跳过（宁漏不炸）。
 */
export function collectChain({ seeds, byId, backlinks, isEligible, scanMax = CHAIN_SCAN_MAX } = {}) {
  const seedList = (Array.isArray(seeds) ? seeds : []).filter((n) => n && n.id)
  if (!seedList.length) return { ids: [], nodes: [], size: 0, newest: null }
  const cap = Math.max(1, Math.floor(Number(scanMax) || CHAIN_SCAN_MAX))
  const comp = new Set()
  const queue = []
  for (const s of seedList) {
    if (!comp.has(s.id)) {
      comp.add(s.id)
      queue.push(s)
    }
  }
  while (queue.length && comp.size < cap) {
    const cur = queue.shift()
    const nextIds = [...(Array.isArray(cur.refs) ? cur.refs : []), ...(backlinks.get(cur.id) ?? [])]
    for (const raw of nextIds) {
      const key = String(raw ?? '').trim()
      if (!key || comp.has(key)) continue
      const w = byId && typeof byId.get === 'function' ? byId.get(key) : null
      if (!w || !isEligible || !isEligible(w)) continue
      comp.add(key)
      queue.push(w)
      if (comp.size >= cap) break
    }
  }
  const nodes = [...comp]
    .map((id) => byId.get(id))
    .filter(Boolean)
    .sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0) || String(a.id).localeCompare(String(b.id)))
  return {
    ids: nodes.map((n) => n.id),
    nodes,
    size: nodes.length,
    newest: nodes.length ? nodes[nodes.length - 1] : null,
  }
}

/** 环号：全链按时间升序（collectChain 的排序），第 1 环 = 最早。返回 Map<id, 环号>。 */
export function ringNumbers(chainNodes) {
  const rings = new Map()
  for (const [i, n] of (Array.isArray(chainNodes) ? chainNodes : []).entries()) rings.set(n.id, i + 1)
  return rings
}
