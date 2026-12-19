/**
 * emotion-palette.mjs —— 情绪 7 通道调色盘 → 克制人话（生命内核一期，2026-12-19）
 *
 * 设计稿：knowledge/life-kernel-design.md §三「情绪机制：7 通道 RGB 调色盘」。
 * 两条硬原则落在这里：
 *   ① 绝不压回单个标签，允许矛盾情绪并存——每个模板都是一句带转折/并存关系的人话
 *      （「又急又气又心疼，嘴硬心软」「本来有点蔫，被逗笑了一下」），不是「当前情绪=生气」；
 *   ② 不报数值——输出文本里没有一个阿拉伯数字，只有感觉的底色。
 *
 * 输入是 body-v2 的 state（channels 六通道 0–100 ＋ 既有 energy 0–100 = 7 通道）。
 * 通道按「绝对水平 ∪ 相对常态基线的偏离」判高/低（level ∈ high/mid/low）：
 * 多巴胺「突然升高」这类快通道看偏离，血清素/催产素这类慢通道看绝对水平，两条都认。
 * 模板按特异性排序（三重矛盾 → 双通道 → 单通道 → 平淡兜底），取第一条命中的；
 * 模板文本不可含数字（test/emotion-palette.test.mjs 有断言）。
 *
 * 纯函数、无 import、不读钟：渲染侧（lib/body.js renderBody）直接把 state 递进来。
 * 注意门控本期只留伏笔：channelLevels() 是给将来门控消费的只读探针，这里不做任何门控决策。
 */

/** 6 个新通道（顺序固定；+ energy = 7 通道） */
export const NEW_CHANNELS = ['dopamine', 'norepinephrine', 'cortisol', 'endorphin', 'serotonin', 'oxytocin']
export const ALL_CHANNELS = [...NEW_CHANNELS, 'energy']

/** 与 body-v2 DEFAULTS_V2.emotion.channels 的 baseline 默认值对齐（自身独立一份，渲染侧不依赖核配置） */
export const BASELINES = {
  dopamine: 45,
  norepinephrine: 30,
  cortisol: 20,
  endorphin: 35,
  serotonin: 55,
  oxytocin: 30,
}

/** 判高/低：绝对水平（hi/lo）∪ 相对基线的偏离（dh/dl）；energy 无固定基线，只看绝对水平 */
const RULES = {
  dopamine: { hi: 66, lo: 28, dh: 12, dl: -12 },
  norepinephrine: { hi: 58, lo: 18, dh: 12, dl: -12 },
  cortisol: { hi: 52, lo: 12, dh: 14, dl: -10 },
  endorphin: { hi: 58, lo: 20, dh: 14, dl: -12 },
  serotonin: { hi: 70, lo: 35, dh: 12, dl: -12 },
  oxytocin: { hi: 58, lo: 20, dh: 14, dl: -10 },
  energy: { hi: 82, lo: 35 },
}

const clamp100 = (v, d) => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : d
}

/**
 * 7 通道读数（0–100）：state.channels 六通道 + state.energy；缺失/坏值兜基线（energy 兜 60）。
 * 返回新对象，不改 state。
 */
export function channelSnapshot(state) {
  const s = state && typeof state === 'object' ? state : {}
  const ch = s.channels && typeof s.channels === 'object' ? s.channels : null
  if (!ch) return null // v1 旧状态没有通道：不凭空造底色
  const out = {}
  for (const k of NEW_CHANNELS) out[k] = clamp100(ch[k], BASELINES[k])
  out.energy = clamp100(s.energy, 60)
  return out
}

/** 每通道 level：'high' | 'low' | 'mid'（绝对水平 ∪ 相对基线偏离） */
export function channelLevels(state) {
  const snap = channelSnapshot(state)
  if (!snap) return null
  const out = {}
  for (const k of ALL_CHANNELS) {
    const r = RULES[k]
    const v = snap[k]
    const base = BASELINES[k]
    let lvl = 'mid'
    if (v >= r.hi || (base != null && v - base >= r.dh)) lvl = 'high'
    else if (v <= r.lo || (base != null && v - base <= r.dl)) lvl = 'low'
    out[k] = lvl
  }
  return out
}

const matches = (levels, when) => {
  for (const k of Object.keys(when)) {
    const want = when[k]
    const got = levels[k]
    if (Array.isArray(want) ? !want.includes(got) : got !== want) return false
  }
  return true
}

/**
 * 情绪底色模板：特异性由高到低，取第一条命中。每条都是人话句子，允许矛盾并存；
 * 绝不写「当前情绪=生气」这种单标签。无数字。
 */
export const TONE_TEMPLATES = [
  // ── 三重矛盾（设计稿原例：高催产素 + 高皮质醇 + 高去甲肾上腺素） ──
  { when: { oxytocin: 'high', cortisol: 'high', norepinephrine: 'high' }, text: '又急又气又心疼，嘴硬心软' },
  { when: { dopamine: 'high', norepinephrine: 'high', cortisol: 'high' }, text: '又兴奋又紧张，心口发紧，可还是想往前冲' },
  // ── 双通道矛盾/并存（先写「一高一低/一正一负」的并存，再写同向叠加） ──
  { when: { serotonin: 'low', dopamine: 'high' }, text: '本来有点蔫，被逗笑了一下' },
  { when: { oxytocin: 'high', cortisol: 'high' }, text: '又气又心疼，嘴上不一定饶人，心里已经软了' },
  { when: { cortisol: 'high', norepinephrine: 'high' }, text: '绷得紧，火气有点压不住，话容易冲' },
  { when: { serotonin: 'low', oxytocin: 'high' }, text: '底气有点虚，但心里还惦记着在意的人，没真冷下去' },
  { when: { endorphin: 'high', cortisol: 'high' }, text: '难事还压着，人已经松下来一截，又累又舒坦' },
  { when: { dopamine: 'high', energy: 'low' }, text: '心里想折腾，身子有点跟不上，兴致是兴致，人是累的' },
  { when: { cortisol: 'high', energy: 'low' }, text: '又烦又累，一点就着，其实是想歇' },
  { when: { dopamine: 'low', cortisol: 'high' }, text: '提不起劲，心里还闷着一股烦' },
  { when: { dopamine: 'low', serotonin: 'low' }, text: '蔫蔫的，心里那点底气也不太够' },
  { when: { serotonin: 'low', cortisol: 'high' }, text: '心里没底又绷着，容易往坏处想，其实未必有那么糟' },
  { when: { oxytocin: 'low', cortisol: 'high' }, text: '心里有点凉，又烦，想先把门关小一点' },
  { when: { serotonin: 'low', energy: 'low' }, text: '底气不太足，人也没什么力气，只想安静待着' },
  { when: { serotonin: 'high', dopamine: 'low' }, text: '心里稳稳的，就是没什么特别想玩的，淡淡的也挺好' },
  { when: { norepinephrine: 'high', cortisol: 'low' }, text: '人很提神，但不烦，正好能专心' },
  { when: { dopamine: 'high', norepinephrine: 'high', oxytocin: 'high' }, text: '兴致上来了，人也精神，想凑近多说两句' },
  { when: { dopamine: 'high', norepinephrine: 'high' }, text: '来了兴致，脑子转得快，有点坐不住' },
  { when: { oxytocin: 'high', serotonin: 'high' }, text: '心里踏实，也亲，觉得身边是安全的' },
  { when: { endorphin: 'high', serotonin: 'high' }, text: '松快又安稳，像刚把一口气喘匀' },
  { when: { dopamine: 'high', endorphin: 'high' }, text: '又开心又松快，是真被哄到了' },
  { when: { oxytocin: 'high', energy: 'low' }, text: '心里软下来，人还是累的，就想靠一会儿' },
  // ── 单通道（仍是完整的句子，不贴标签） ──
  { when: { oxytocin: 'high' }, text: '心是软的，有点想靠近谁、护着谁' },
  { when: { cortisol: 'high' }, text: '心里闷着一股烦躁，忍着没发作' },
  { when: { norepinephrine: 'high' }, text: '人绷起来了，精神头足，也有点静不下来' },
  { when: { endorphin: 'high' }, text: '松快下来了，像把憋着的一口气叹出去' },
  { when: { dopamine: 'high' }, text: '兴致上来了，有点想找点事做' },
  { when: { serotonin: 'low' }, text: '心里有点没着落，底气不太足，别的倒没什么' },
  { when: { serotonin: 'high' }, text: '心里有底，稳稳当当的' },
  { when: { dopamine: 'low' }, text: '提不起什么劲，淡淡的' },
  { when: { energy: 'low' }, text: '人有点累，懒得动，脑子也不想多转' },
  { when: { energy: 'high' }, text: '人挺清醒，身上有劲' },
]

export const TONE_FALLBACK = '心里大致平稳，没什么大起伏'

/**
 * 7 通道混合态 → 一句克制人话（无数字）。v1 旧状态没有 channels → 返回 ''（注入段不多话）。
 */
export function emotionTone(state) {
  const levels = channelLevels(state)
  if (!levels) return ''
  for (const t of TONE_TEMPLATES) {
    if (matches(levels, t.when)) return t.text
  }
  return TONE_FALLBACK
}
