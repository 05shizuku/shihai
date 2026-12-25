/**
 * 激活度 —— 一条记忆此刻有多容易被想起。
 *
 * 四路**真实**信号，每路先各自归一化到 [0,1]，再按固定权重做一次凸组合
 * （权重和为 1，所以结果还在 [0,1]，不会越叠越大）：
 *
 *   · 分量淡  weight  —— 我自己写下的分量，按天淡（分量大的淡得慢）
 *   · 新近    recency —— 刚写下、刚被碰过的更热。**分钟到小时**的口径：
 *                        这就是中层那个刻度（快的感受在 dsh-body，慢的信念按月）
 *   · 契合    fit     —— 跟此刻真实的东西对不对得上：当前的目录、真的存在的文件、
 *                        真的刚发生过的事（身体那边的秒级事件 + 我刚写下的那几行）
 *   · 复现    repeat  —— 同一主题在这本账里又出现过几次，加上被想起的回声
 *                        （熏习势力：每次被翻到记 1 份，按 14 天 τ 衰减）—— 唤醒即复习
 *
 * 权重写死在代码里，不开面板口子 —— 分量是我写下的判断，那四条系数也不该让别人替我拨。
 */

import { fitOf } from './fit.js'
import { clampWeight, decayFactor, isTimelessKind } from './memory.js'

/**
 * 四路的权重。和为 1（凸组合）。
 * 分量占大头 —— 分量是我写下的判断，新近只该在它射程里加成：
 * 0.4/0.2 那版算过账，「三天前分量 0.9 的决定」会被「刚写的分量 0.5 的小事」压过；
 * 收成 0.45/0.15 之后分量重新主导，契合这一路才做得出真实的区分度。
 */
export const ACTIVATION_AXES = Object.freeze({
  weight: 0.45,
  recency: 0.15,
  fit: 0.25,
  repeat: 0.15,
})

/** 新近这一路的半衰期口径（分钟）：分量重的刚写时也更热。 */
export const RECENCY_TAU_BASE_MIN = 30
export const RECENCY_TAU_SPAN_MIN = 90

/** 复现这一路：攒到这么多次算满。 */
export const REPEAT_FULL = 4

/**
 * 熏习半衰期（2026-11-16，现行熏种子）：回声不再是硬计数 —— 每次被想起记 1 份，
 * 按 exp(-(now-at)/τ) 衰减。τ 夹在中间：比「刚写下」的新近（30–120 分钟）慢，
 * 比「分量淡」（2–30 天）快。刚被熏的 ≈1 份，一周前 ≈0.61，一个月前 ≈0.12
 * —— 最近被熏习的种子，现行倾向才显著更高。
 */
export const ECHO_TAU_MS = 14 * 24 * 60 * 60 * 1000

/**
 * 「被想起」的回声只数最近一个窗口的 —— 复现要说的是「最近又被翻出来」，
 * 不是一辈子的总账（一辈子的总数会让老条永远顶格，回弹就没意义了）。
 * 窗口取 3τ：衰减由指数负责，窗口只挡极端老数据 —— 边缘的势力已衰减到
 * exp(-3) ≈ 5%，一刀切不再有悬崖（7 天窗配 14 天 τ 会在边缘把 0.61 直接切零）。
 */
export const ECHO_WINDOW_MS = 3 * ECHO_TAU_MS

/**
 * R13.1（记忆验证状态·P0）：三态可信度——设计书 §2。
 *   unchecked = 尚未核验（缺省，旧数据读时派生）；verified = 有证据支持；
 *   unverified = 已发现不可靠或冲突（【存疑】隔离，不参与正常竞争）。
 * 乘子作用点：weight 轴的**贡献**（effectiveWeight = weightAxis × 乘子）——原始 weightAxis
 * 与记忆正文零改动（设计书 §2.3 要求 1/2）。unverified 的主闸在 rankNodes/searchNodes 的
 * 候选过滤（隔离区），这里的 0 乘子是兜底（即使漏过滤也不得分）。
 */
export const VERIFICATION_STATUSES = Object.freeze(['unchecked', 'verified', 'unverified'])
export const VERIFICATION_MULTIPLIER = Object.freeze({
  verified: 1.0,
  unchecked: 0.7, // 初始实验值（设计书 §2.3）：0.7 不是不可变常量，调整必须过离线样本
  unverified: 0.0,
})

/** 节点的验证状态（读时派生：旧数据缺字段 = unchecked——向后兼容缺省，零迁移写入）。 */
export function verificationStatusOf(node) {
  const s = String(node?.verificationStatus ?? '').trim()
  return VERIFICATION_STATUSES.includes(s) ? s : 'unchecked'
}

export function verificationMultiplierOf(node) {
  return VERIFICATION_MULTIPLIER[verificationStatusOf(node)] ?? 0.7
}

const MINUTE_MS = 60 * 1000

/**
 * 新近这一路的半衰期（分钟）。
 * 慢层（自我、思量、信念）不按分钟热，按月 —— τ = (30 + 270 × weight) 天。
 * 思量属于「我」的层（2026-11-18 定案 A）：它是我怎么看自己，淡忘按月不按天。
 */
export function recencyTauMinutes(weight, kind = '') {
  const k = String(kind ?? '').trim().toLowerCase()
  if (k === 'self' || k === 'narration' || k === 'wisdom') {
    return (30 + 270 * clampWeight(weight)) * 24 * 60
  }
  return RECENCY_TAU_BASE_MIN + RECENCY_TAU_SPAN_MIN * clampWeight(weight)
}

/** 新近：1.0 = 刚刚写下或刚被碰过。只会随时间变小。 */
export function recencyAxis(node, now) {
  if (!node) return 0
  // 知识没有时间锚点（2026-12-25）：新近这一路不随时间扣分，恒为 1（不增不减）。
  if (isTimelessKind(node.kind)) return 1
  const t = Number(node.lastAt ?? node.at)
  const n = Number(now)
  if (!Number.isFinite(t) || !Number.isFinite(n)) return 0
  const mins = Math.max(0, (n - t) / MINUTE_MS)
  return Math.exp(-mins / recencyTauMinutes(node.weight, node.kind))
}

/** 分量淡：我写下的分量，按天淡（淡到一半还剩六成那一层在这里）。 */
export function weightAxis(node, now) {
  if (!node) return 0
  // R10B-02（P0-4「挂锚不被顶、不衰减」）：挂锚的条不随日子淡出——decay 取 1（self 的同款豁免
  // 早已住 selfWeight：memory.js `if (node.anchor)`）。锚替身份/画像说话，锚在位，淡出止步；
  // 锚退下（replace_anchor）自然回到通用 τ。锚只有 self/person 两处可挂（写入闸管住）。
  // 知识（2026-12-25）同锚：不随时间淡，decay 取 1。
  const decay = node.anchor || isTimelessKind(node.kind) ? 1 : decayFactor(node.weight, node.lastAt ?? node.at, now, node.kind)
  const base = clampWeight(node.weight) * (0.55 + 0.45 * decay)
  return Math.max(0, Math.min(1, base))
}

/**
 * 主题键：同一组标签 = 同一主题。
 * 没有标签的条不产生主题邻居（不然空标签会把所有条都算成一伙）。
 */
export function themeKey(node) {
  const tags = (Array.isArray(node?.tags) ? node.tags : [])
    .map((t) => String(t ?? '').trim().toLowerCase())
    .filter(Boolean)
    .sort()
  return tags.length ? tags.join('|') : ''
}

/** 账本里每个主题各有几条（死的、被人按下去的、被新条顶掉的都不算）。 */
export function repeatCounts(nodes) {
  const counts = new Map()
  for (const n of Array.isArray(nodes) ? nodes : []) {
    if (!n || n.sealed || n.superseded) continue
    const key = themeKey(n)
    if (!key) continue
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  return counts
}

/**
 * 复现：同一主题又出现过几次 + 惯用的复现次数（习惯/好奇的 hits）+ 被碰过几次
 * + 被想起的回声（熏习势力：窗口内每次被翻到记 1 份、按 τ 衰减的和，可为小数）
 * —— 唤醒即复习。合计仍按 REPEAT_FULL 归一化。
 */
export function repeatAxis(node, counts, echoCount = 0) {
  if (!node) return 0
  const hits = Math.max(0, Number(node.hits) || 0)
  const touches = Array.isArray(node.touches) ? node.touches.length : 0
  const key = themeKey(node)
  const peers = key && counts && typeof counts.get === 'function' ? Math.max(0, (counts.get(key) || 0) - 1) : 0
  const echoes = Math.max(0, Number(echoCount) || 0)
  const total = hits + touches + peers + echoes
  return Math.max(0, Math.min(1, total / REPEAT_FULL))
}

/** 契合：跟此刻真实的东西对不对得上。 */
export function fitAxis(node, ctx = {}) {
  if (!node) return 0
  const raw = Array.isArray(ctx.events) ? ctx.events : []
  // 事件里可能有这条自己刚写下的那行 —— 不摘掉的话自己跟自己对得上，topic 恒为 1。
  const events = raw
    .filter(
      (e) =>
        !(e && typeof e === 'object' && e.id != null && String(e.id) === String(node.id ?? '')),
    )
    .map((e) => (e && typeof e === 'object' ? e.text ?? '' : e))
  const f = fitOf(node, {
    cwd: String(ctx.cwd ?? ''),
    roots: Array.isArray(ctx.roots) ? ctx.roots : [],
    events,
    exists: typeof ctx.exists === 'function' ? ctx.exists : undefined,
  })
  return Number(f.fit) || 0
}

/**
 * 一条记忆此刻的激活度。
 * 返回 { activation, axes } —— axes 是四路各自归一化后的值，拆开能看见是哪一路在起作用。
 */
export function activationOf(node, now, ctx = {}) {
  if (!node || node.sealed) {
    return { activation: -1, axes: { weight: 0, recency: 0, fit: 0, repeat: 0 } }
  }
  const axes = {
    weight: weightAxis(node, now),
    recency: recencyAxis(node, now),
    fit: fitAxis(node, ctx),
    repeat: repeatAxis(
      node,
      ctx.repeatCounts,
      ctx.echoes && typeof ctx.echoes.get === 'function' ? ctx.echoes.get(node.id) || 0 : 0,
    ),
  }
  // R13.1：验证系数作用于 weight 轴贡献（effectiveWeight = weightAxis × 乘子）——
  // 原始 weightAxis 在 axes 里保持原值（观测面不撒谎），乘子只进竞争分。
  const vMult = verificationMultiplierOf(node)
  let activation =
    ACTIVATION_AXES.weight * (axes.weight * vMult) +
    ACTIVATION_AXES.recency * axes.recency +
    ACTIVATION_AXES.fit * axes.fit +
    ACTIVATION_AXES.repeat * axes.repeat
  // 待众缘：众缘和合的跃升（识海路线图五）。缺省 ctx 不带 conditions —— 底座行为逐位不变。
  if (ctx.conditions && typeof ctx.conditions === 'object') {
    activation += conditionRise(node, ctx.conditions)
  }
  return { activation: Math.max(0, Math.min(1, activation)), axes, verification: verificationStatusOf(node), verificationMultiplier: vMult }
}

// ---------------------------------------------------------------- 待众缘（识海路线图五，2026-11-28 拍板）
//
// 线性凸组合仍是底座（ADR-0002 不推翻）；其上加「众缘和合」的跃升项：
// 多条缘同时命中时非线性加成，命中不足两条不加——「众缘和合」不是线性加权，
// 是条件聚合。跃升吃的是节点自带的缘（染色 moodAt、正文与身体词的重叠、
// 最近被现行过、深夜的沉色），全部读时现算，不写回、不开面板口子。

/** 跃升档位（裁量 2026-11-28；复核=考卷重放与两周观测）：两缘小跃、三缘大跃，封顶即 step3 */
export const RISE = Object.freeze({ two: 0.08, three: 0.18 })
/** 等无间缘窗（约定 2026-11-28，出处=识海路线图五「刚想过的事更容易再被想起」）：最近这么久内被现行过的算此缘 */
export const RECENT_RECALL_MS = 30 * 60 * 1000
/** 深夜时段（约定 2026-11-28，出处=识海路线图五「深夜和清晨的激活倾向不同」；与 urge 安静段 23:30–07:30 同族取整点） */
export const DEEP_NIGHT_START_H = 23
export const DEEP_NIGHT_END_H = 6
/** 深夜共鸣的色（裁量 2026-11-28）：深夜里低色（孤单/低落）的种子更容易现行 */
const NIGHT_COLORS = new Set(['lonely', 'down'])

/** 清晨时段（2026-12-10，识海.txt:57「深夜**和清晨**的激活倾向不同」的后半个字面；
 *  与 DEEP_NIGHT_END_H=6 接续不重叠，取整点同族；复核=两周观测晨缘命中分布） */
export const DAWN_START_H = 6
export const DAWN_END_H = 9
/** 清晨共鸣的色（裁量 2026-12-10）：清晨里亮色（暖/喜/好奇）的种子更容易现行——
 *  与深夜缘的低色互为镜像：时段换了，共鸣的色也换。calm 照旧不算（无色不共鸣）。 */
const DAWN_COLORS = new Set(['warm', 'pleased', 'curious'])

/** 当下是不是深夜（本地时）。 */
export function isDeepNight(now) {
  const d = new Date(Number(now))
  if (!Number.isFinite(d.getTime())) return false
  const h = d.getHours()
  return h >= DEEP_NIGHT_START_H || h < DEEP_NIGHT_END_H
}

/** 当下是不是清晨（本地时；06:00–09:00，与深夜缘时段互斥——DEEP_NIGHT 止于 06:00）。 */
export function isEarlyMorning(now) {
  const d = new Date(Number(now))
  if (!Number.isFinite(d.getTime())) return false
  const h = d.getHours()
  return h >= DAWN_START_H && h < DAWN_END_H
}

/** 正文与缘词的命中（裁量 2026-11-28，复核=两周观测误命中分布）：standing 句子是
 *  「此刻有点饿／此刻刚吃过／心里不平静」三族——先剥脚手架虚词再取双字/剩字，
 *  不然「有点/此刻」这类最高频泛化双字会给无关老账白送身体缘
 *（2026-11-28 审核抓的误命中：'项目排期有点紧' 曾命中 '此刻有点饿'）。 */
const BODY_STOP_WORDS = new Set(['此刻', '有点', '一点', '心里', '很'])
const BODY_STOP_CHARS = new Set(['的', '了', '在', '是'])

export function textHitsBody(text, bodyWords) {
  const s = String(text ?? '')
  const w = String(bodyWords ?? '')
  if (!s || !w) return false
  const runs = w.match(/[\u4e00-\u9fff]{2,}/g)
  if (!runs) return false
  const tokens = []
  for (const seg of runs) {
    let rest = seg
    for (const stop of BODY_STOP_WORDS) rest = rest.split(stop).join('')
    if (rest.length >= 2) {
      for (let i = 0; i + 2 <= rest.length; i++) {
        const bg = rest.slice(i, i + 2)
        if (!BODY_STOP_CHARS.has(bg[0]) && !BODY_STOP_CHARS.has(bg[1])) tokens.push(bg)
      }
    }
    // 剥完只剩一个实字的也认（「饿」）：身体词的字本来就少，单字命中是这路缘的主力
    if (rest.length === 1 && !BODY_STOP_CHARS.has(rest)) tokens.push(rest)
  }
  return tokens.some((tok) => s.includes(tok))
}

/**
 * 众缘命中数（0–5，读时现算）：
 *   ① 情绪基调缘：节点的染色（moodAt.dominant）与当下主导情绪同色（calm 不算）
 *   ② 身体缘：身体现状词（standing 折出的「此刻有点饿」一类）与节点正文双字重叠
 *   ③ 等无间缘：这条种子最近 RECENT_RECALL_MS 内被现行过（ctx.recentRecalls Map<id,at>）
 *   ④ 深夜共鸣缘：深夜 + 节点染色是低色（lonely/down）
 *   ⑤ 清晨共鸣缘（2026-12-10，识海.txt:57 的「清晨」半个字面）：清晨 + 节点染色是亮色
 *      （warm/pleased/curious）——与④时段互斥（DEEP_NIGHT 止于 06:00，DAWN 起于 06:00），不会双计
 */
export function conditionMatches(node, conditions = {}) {
  if (!node || !conditions || typeof conditions !== 'object') return 0
  let n = 0
  const tone = String(conditions.tone ?? 'calm')
  if (tone !== 'calm' && node.moodAt && String(node.moodAt.dominant ?? '') === tone) n += 1
  if (Array.isArray(conditions.bodyWords) ? textHitsBody(node.text, conditions.bodyWords.join(' ')) : textHitsBody(node.text, conditions.bodyWords)) n += 1
  if (conditions.recentRecalls && typeof conditions.recentRecalls.has === 'function' && conditions.recentRecalls.has(String(node.id ?? ''))) n += 1
  if (conditions.deepnight === true && node.moodAt && NIGHT_COLORS.has(String(node.moodAt.dominant ?? ''))) n += 1
  if (conditions.dawn === true && node.moodAt && DAWN_COLORS.has(String(node.moodAt.dominant ?? ''))) n += 1
  return n
}

/** 跃升项：两缘 +0.08，三缘及以上 +0.18，一缘与零缘不加（众缘和合，不是单缘起意）。 */
export function conditionRise(node, conditions = {}) {
  const n = conditionMatches(node, conditions)
  if (n >= 3) return RISE.three
  if (n === 2) return RISE.two
  return 0
}

/** 质性激活词（2026-11-28，识海路线图七「这条最近常被想起 / 这条快沉下去了」）：
 *  对她的工具回执不报分数——memory_list 行尾用它替代 toFixed(2)。设置页（同伴的仪表盘）保留数值。
 *  档位：词表=约定（出处=路线图七原文）；0.55/0.3 两档=裁量（当时理由：与注入池的
 *  实际激活分布对齐的粗分界；复核=两周观测 memory_list 行尾分布，偏了就挪档）。 */
export function activationWordOf(act) {
  const a = Number(act)
  if (!Number.isFinite(a)) return '快沉下去了'
  if (a >= 0.55) return '最近常被想起'
  if (a >= 0.3) return '偶尔浮上来'
  return '快沉下去了'
}
