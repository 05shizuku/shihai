/**
 * lib/principle-match.js —— recall 冲突标记的尺（生命内核四期 G4「骨气/第一原则」读侧）。
 *
 * 任务书口径：recall 输出的每条记忆，若文本命中某条 active 原则的关键词
 * （**分词重合 ≥2 实词的简化实现**），行尾加「（⚠ 与我的原则冲突）」——只标记不拦截。
 *
 * 简化实现（宁松勿严的对面：这是冲突标记，宁严勿松——误标会冤枉一条普通记忆，
 * 所以门槛取「至少两个实词词元重合」）：
 *   · 英文/数字：连续 [a-z0-9]+ 词（小写化），长度 ≥2 算实词；
 *   · 中文：连续汉字段切二元组（2-gram）——两个 2-gram 重合 ≈ 四个连续字重合，
 *     「重大决定」撞「重大决定」命中，「决定」单词撞不命中（宁严勿松）；
 *   · 长度不足 2 的中文段不出词元（单字虚词「的了吗」天然排除）。
 *
 * 纯函数、零 IO、不读钟。调用方（commands/recall.mjs）负责把 active 原则喂进来。
 */

/** 文本 → 实词词元集合（小写化；英文词 + 中文 2-gram） */
export function tokenizeText(s) {
  const body = String(s ?? '').toLowerCase()
  const tokens = new Set()
  // 英文/数字词
  for (const w of body.match(/[a-z0-9]+/g) ?? []) {
    if (w.length >= 2) tokens.add(w)
  }
  // 中文连续段 → 2-gram
  for (const seg of body.match(/[\u4e00-\u9fff]+/g) ?? []) {
    if (seg.length < 2) continue
    for (let i = 0; i < seg.length - 1; i++) tokens.add(seg.slice(i, i + 2))
  }
  return tokens
}

/** 两段文本的实词重合数 */
export function overlapCount(textA, textB) {
  const a = tokenizeText(textA)
  const b = tokenizeText(textB)
  let n = 0
  for (const t of a) if (b.has(t)) n++
  return n
}

/** 冲突门槛：实词词元重合 ≥2 才算「命中原则关键词」 */
export const PRINCIPLE_MATCH_MIN = 2

/**
 * conflictWithPrinciples(text, principles) → 命中的原则 id 数组（空数组 = 无冲突）
 * principles 喂 active 原则即可（调用方过滤）；原则正文空、文本空 → 无冲突。
 */
export function conflictWithPrinciples(text, principles) {
  const hits = []
  const body = String(text ?? '')
  if (!body.trim()) return hits
  for (const p of Array.isArray(principles) ? principles : []) {
    if (!p || typeof p !== 'object') continue
    if (overlapCount(body, p.text) >= PRINCIPLE_MATCH_MIN) hits.push(String(p.id ?? ''))
  }
  return hits
}
