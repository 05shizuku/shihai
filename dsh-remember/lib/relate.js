/**
 * lib/relate.js —— 写前翻旧（生命内核二期：「多年前的子弹正中眉心」）。
 *
 * remember 落新账之前翻一眼旧本子：新写的这句跟哪条旧账讲的是同一件事，就把新条
 * refs 指过去（红线从新条拉到旧条——旧账一字不动、不 touch，只增不改红线）。
 *
 * 机器与账本的分界（同 textsim.js 的分界声明）：这把尺只判「像不像同一件事」；
 * 判完挂不挂、挂哪几条，是命令层（commands/remember.mjs）的决定。
 *
 * 宁松勿严（2026-12-19 猫猫拍板）：误挂 refs 无害——只是多一条关联，recall 侧的红线
 * 照样把 sealed/superseded/private 挡在外面；漏挂才是损失（子弹断了线，多年后正中
 * 眉心时拽不出前因后果）。所以三条判据有一条中就算相关：
 *   1. 近重复：textsim 的 bigram Dice ≥ RELATE_SIM_THRESHOLD —— 同一句话的改写/重述；
 *   2. 关键词重合 ≥ RELATE_SHARED_MIN 个：CJK 二字组 + 拉丁/数字词（去虚词停用表）
 *      ——换了说法但讲的是同样的东西；
 *   3. 同一事件关键词：重合 1 个、但该词在既有账里够稀有（≤ RELATE_RARE_DF_MAX 条
 *      提过）——「同事」「火锅」这类专属名词，提一次就是同一件事的信号。
 */

import { similarity } from './textsim.js'

/** 近重复阈值（textsim 出厂同款 0.55）。 */
export const RELATE_SIM_THRESHOLD = 0.55
/** 关键词重合 ≥ 几个算「讲的是同一件事」。 */
export const RELATE_SHARED_MIN = 2
/** 「同一事件关键词」：该词在既有账里至多出现在几条上，才算稀有信号。 */
export const RELATE_RARE_DF_MAX = 2
/** 一条新账最多自动牵几根红线（宁松勿严，但也不把账本焊成蛛网）。 */
export const RELATE_LINK_MAX = 3

/**
 * 高频虚词停用表：二字组里「我们/自己/时候」这类到处出现的，不算「同一件事」的证据。
 * 只收虚词、时间副词与程度副词——宁少勿滥，漏网的交给稀有度判据（判据 3）兜底。
 */
const STOP_KEYWORDS = new Set([
  '我们', '你们', '他们', '她们', '自己', '大家', '别人',
  '一个', '一下', '一起', '一些', '一点', '有点', '这个', '那个', '这种', '那种', '这些', '那些',
  '这样', '那样', '这样子', '什么', '怎么', '为什么', '哪里', '哪个',
  '现在', '以前', '以后', '今天', '明天', '昨天', '时候', '当时', '刚才', '最近', '过去', '将来',
  '已经', '还是', '就是', '不是', '没有', '可以', '可能', '应该', '需要', '觉得', '感觉', '知道',
  '因为', '所以', '但是', '然后', '不过', '如果', '虽然', '而且', '或者', '只是', '真的', '非常', '特别',
])

/**
 * 提取关键词：拉丁/数字词整词（≥2 位），CJK 连续段滑二字窗（无词典分词的土办法：
 * 二字组是汉语里最稳的伪词单位），滤停用表。单字不成词（太噪）。
 */
export function extractKeywords(text) {
  const s = String(text ?? '').toLowerCase()
  const out = new Set()
  for (const m of s.matchAll(/[a-z0-9][a-z0-9._-]+/g)) {
    const t = m[0].replace(/^[._-]+|[._-]+$/g, '')
    if (t.length >= 2) out.add(t)
  }
  for (const m of s.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const r = m[0]
    for (let i = 0; i + 1 < r.length; i += 1) out.add(r.slice(i, i + 2))
  }
  for (const sw of STOP_KEYWORDS) out.delete(sw)
  return out
}

/** 关键词文档频率：每个词在几条既有账上出现过（稀有度判据的底）。 */
export function keywordDf(nodes) {
  const df = new Map()
  for (const n of Array.isArray(nodes) ? nodes : []) {
    if (!n || typeof n.text !== 'string') continue
    for (const k of extractKeywords(n.text)) df.set(k, (df.get(k) ?? 0) + 1)
  }
  return df
}

/**
 * 新 text 与既有账的相关判定。
 * 返回 [{ node, why, sim, shared, rare }]，最多 linkMax 条；排序：
 * sim 降序 → shared 降序 → 旧账时间升序（确定性钉给测试）。
 * why：'similar' 近重复 ｜ 'keywords' 重合够数 ｜ 'rare-keyword' 单个稀有事件词。
 */
export function relateToOld({ text, nodes, excludeIds = [], linkMax = RELATE_LINK_MAX } = {}) {
  const kw = extractKeywords(text)
  if (!kw.size) return []
  const df = keywordDf(nodes)
  const excluded = new Set((Array.isArray(excludeIds) ? excludeIds : []).map((id) => String(id ?? '').trim()))
  const items = []
  for (const n of Array.isArray(nodes) ? nodes : []) {
    if (!n || !n.id || typeof n.text !== 'string') continue
    if (excluded.has(String(n.id).trim())) continue
    const old = extractKeywords(n.text)
    let shared = 0
    let rare = null
    for (const k of kw) {
      if (!old.has(k)) continue
      shared += 1
      if (!rare && (df.get(k) ?? 0) <= RELATE_RARE_DF_MAX) rare = k
    }
    const sim = similarity(text, n.text)
    let why = ''
    if (sim >= RELATE_SIM_THRESHOLD) why = 'similar'
    else if (shared >= RELATE_SHARED_MIN) why = 'keywords'
    else if (shared >= 1 && rare) why = 'rare-keyword'
    if (!why) continue
    items.push({ node: n, why, sim, shared, rare })
  }
  items.sort(
    (a, b) =>
      b.sim - a.sim ||
      b.shared - a.shared ||
      (Number(a.node.at) || 0) - (Number(b.node.at) || 0) ||
      String(a.node.id).localeCompare(String(b.node.id)),
  )
  return items.slice(0, Math.max(0, linkMax))
}
