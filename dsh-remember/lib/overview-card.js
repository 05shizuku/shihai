/**
 * lib/overview-card.js —— 来龙去脉总卡（生命内核八期）。
 *
 * 设计稿 §二·3 第 4 条：一件事来回扯了五六回，她闲着时把这串贴整理成一张
 * 「来龙去脉总览贴」压在最上面，以后想起来一眼全明白。二期已经铺好了「顺藤摸瓜」
 * （recall 沿 refs 双向递归）和「≥3 环提一句可以考虑写总卡」的伏笔；这一期做
 * **真去写总卡** 的最小可运行版：
 *   · 给一个种子 id，沿 refs 双向把整条链拎出来（复用 collectChain，环号按时间，
 *     第 1 环 = 最早埋下的子弹）；
 *   · 每环一行「日期 + 一句」（第一句原文，截到 OVERVIEW_CARD_SENTENCE_MAX 码点），
 *     不编、不评、不替旧账改一个字；
 *   · --write 时把这张卡当一条普通账落进现有记账路（文本以【来龙去脉】开头、
 *     refs 指全链、weight 默认 0.6、source='review'）。
 *
 * 红线沿用 recall 普通轮（不深观）：private / 封存 / superseded 的条不上链、不穿过；
 * 总卡自己也不当「环」——它只是压在这一串上面的一张总览。
 * 读侧（commands/recall.mjs）：链上挂着一张总卡时，链尾标「（总卡 r_xxx）」；
 * 没有总卡就一点不动（既不改环号，也不再提「可以考虑写总卡」）。
 */

import { cleanText, cutByCodePoints, indexNodes, isSealed } from '../../core/memory.js'
import { localDayKey } from './anticipate.js'
import { CHAIN_SCAN_MAX, buildBacklinks, collectChain } from './chain.js'

/** 总卡正文的开头就是它的身份标记（读侧靠这个认，不新开协议字段）。 */
export const OVERVIEW_CARD_PREFIX = '【来龙去脉】'
/** 总卡默认分量（写卡是她自己的决定；这只是工具的默认值，可带 weight 改）。 */
export const OVERVIEW_CARD_WEIGHT = 0.6
/** 总卡来源：自己复盘掂出来的，不是用户原话，也不是工具验证。 */
export const OVERVIEW_CARD_SOURCE = 'review'
/** 每环那一句最多留多少码点（24 环 × 64 字也在 maxTextLength=2000 以内）。 */
export const OVERVIEW_CARD_SENTENCE_MAX = 48

/** 这条节点是不是一张来龙去脉总卡（正文开头认；旧条没有这个标记）。 */
export function isOverviewCard(node) {
  return Boolean(node && String(node.text ?? '').startsWith(OVERVIEW_CARD_PREFIX))
}

/** 一句里去掉换行/多余空白；取第一句（到第一个句末标点），长过 max 就按码点截。 */
export function oneSentence(text, max = OVERVIEW_CARD_SENTENCE_MAX) {
  let s = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!s) return ''
  const m = s.match(/^(.{1,400}?[。！？!?；;])/)
  if (m) s = m[1]
  const cap = Math.max(1, Math.floor(Number(max) || OVERVIEW_CARD_SENTENCE_MAX))
  if (Array.from(s).length > cap) return `${cutByCodePoints(s, cap)}…`
  return s
}

/** 把一条链（已按时间升序）起草成总卡文本：开头【来龙去脉】，每环一行「日期 + 一句」。 */
export function buildOverviewCardText(chainNodes) {
  const nodes = Array.isArray(chainNodes) ? chainNodes.filter(Boolean) : []
  const firstDay = nodes.length ? localDayKey(Number(nodes[0].at) || 0) : ''
  const lastDay = nodes.length ? localDayKey(Number(nodes[nodes.length - 1].at) || 0) : ''
  const head = `${OVERVIEW_CARD_PREFIX}共 ${nodes.length} 环${firstDay ? `（${firstDay} → ${lastDay}）` : ''}`
  const lines = [head]
  for (const n of nodes) {
    const day = localDayKey(Number(n.at) || 0)
    const sentence = oneSentence(n.text)
    const closed = n.status === 'resolved' ? '（已闭环）' : ''
    lines.push(`· ${day} ${sentence}${closed}`)
  }
  return lines.join('\n')
}

/**
 * 从种子沿 refs 双向拎出故事链（不含总卡自己）。
 * 返回 { ok, why?, seed, nodes（按时间升序）, ids, size, card（这条链已有的总卡|null） }。
 * why: seed-not-found | private-seed | ineligible-seed | empty。
 * 种子本身是一张总卡时，从它的 refs 里找回这一串故事（改卡/重写用）。
 */
export function collectOverviewChain(nodes, seedId, { now = Date.now(), includePrivate = false } = {}) {
  const list = Array.isArray(nodes) ? nodes : []
  const id = String(seedId ?? '').trim()
  const byId = indexNodes(list)
  const seed = id ? byId.get(id) ?? null : null
  if (!seed) return { ok: false, why: 'seed-not-found', seed: null, nodes: [], ids: [], size: 0, card: null }
  const isEligible = (n) =>
    Boolean(n) &&
    !isOverviewCard(n) &&
    !n.superseded &&
    !isSealed(n, now, byId) &&
    (includePrivate || !n.private)
  let seeds = []
  if (isOverviewCard(seed)) {
    if (seed.private && !includePrivate) {
      return { ok: false, why: 'private-seed', seed, nodes: [], ids: [], size: 0, card: null }
    }
    seeds = (Array.isArray(seed.refs) ? seed.refs : [])
      .map((r) => byId.get(String(r ?? '').trim()))
      .filter((n) => n && isEligible(n))
  } else {
    if (seed.private && !includePrivate) {
      return { ok: false, why: 'private-seed', seed, nodes: [], ids: [], size: 0, card: null }
    }
    if (!isEligible(seed)) {
      return { ok: false, why: 'ineligible-seed', seed, nodes: [], ids: [], size: 0, card: null }
    }
    seeds = [seed]
  }
  if (!seeds.length) return { ok: false, why: 'empty', seed, nodes: [], ids: [], size: 0, card: null }
  const backlinks = buildBacklinks(list)
  const g = collectChain({ seeds, byId, backlinks, isEligible })
  const story = g.nodes.filter((n) => !isOverviewCard(n))
  if (!story.length) return { ok: false, why: 'empty', seed, nodes: [], ids: [], size: 0, card: null }
  const idSet = new Set(story.map((n) => n.id))
  // 这条链已有的总卡：总卡 refs 指向链上任一环即认（refs 有上限，指到最早那几环也够）。
  const card =
    list
      .filter(
        (n) =>
          isOverviewCard(n) &&
          !n.superseded &&
          !isSealed(n, now, byId) &&
          (includePrivate || !n.private) &&
          Array.isArray(n.refs) &&
          n.refs.some((r) => idSet.has(String(r ?? '').trim())),
      )
      .sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0))[0] ?? null
  return {
    ok: true,
    seed,
    nodes: story,
    ids: story.map((n) => n.id),
    size: story.length,
    card,
    scanMax: CHAIN_SCAN_MAX,
  }
}

/** 给 remember 的入参（走现有记账路）：文本、refs 指全链、默认分量 0.6、source=review。 */
export function overviewCardArgs(chain, { weight } = {}) {
  const nodes = Array.isArray(chain?.nodes) ? chain.nodes : []
  const w = Number(weight)
  const weightValue = Number.isFinite(w) ? Math.max(0, Math.min(1, w)) : OVERVIEW_CARD_WEIGHT
  return {
    // 草稿每环一行；现有记账路的 cleanText 会把换行收成空白——入账前换成「；」隔开，
    // 存进去还是一环一段看得清（不新开协议字段）。
    text: buildOverviewCardText(nodes).replace(/\n/g, '；'),
    kind: 'fact',
    weight: weightValue,
    source: OVERVIEW_CARD_SOURCE,
    refs: nodes.map((n) => n.id),
    tags: ['来龙去脉', '总卡'],
    known: cleanText('这一串的来龙去脉，一张卡写在上面。', 200),
  }
}
