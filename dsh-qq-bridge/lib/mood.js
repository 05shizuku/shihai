/**
 * lib/mood.js —— 心情传染（像真人陪伴第二批之三，G1/G2 之后的第三包）。
 *
 * 桥收到猫猫（allowUsers[0]）的私聊或 @ 群消息时，做一次轻量情绪标记：
 * 正负面各一组关键词，命中就往 dsh-body 的情绪事件口写一行。查证（2026-12-18）：
 * dsh-body 没有 HTTP 情绪口，它的接入面是 mood-events.jsonl 追加一行（README
 * 「外面的世界怎么影响心情」明文；消费链 readMoodEvents / readSproutEvents 已在跑）——
 * 所以「POST 到情绪事件口」落在这一份追加写上，与 remember 执受反射弧同一条链，
 * 身体侧 mood 弹簧自然消化，零新逻辑（本批纪律）。
 *
 * 分寸（纪律三行）：
 *   · 不上 ML：词表 includes()，误判可容忍（mood 弹簧自愈——mood 标量会自己回落）；
 *   · 限幅在发方（remember 执受反射弧的先例）：冷却内不重复标、一天一顶帽——
 *     聊天刷屏不会把心情弹簧打成钟摆，快层的「刚刚」也不会被心情事件刷掉；
 *   · 行不带聊天原文：text 只写命中的那个词（隐私最小——身体侧 praise/sad 的
 *     快层词是固定模板，原文本就不上屏，但账面也不留她的字）。
 *
 * kind 的映射（收方 body.js 的三档语义）：positive → 'praise'（心情+12），
 * negative → 'sad'（心情-8、悲伤+15）。不映射 'insult'——她说「好烦」不是骂桥。
 */

/** 正面组（她说的是好话/心情好） */
export const MOOD_POSITIVE_WORDS = [
  '开心', '高兴', '快乐', '好耶', '幸福', '满足', '哈哈', '哈哈哈', '嘿嘿', '嘻嘻',
  '笑死', '好笑', '喜欢', '谢谢', '抱抱', '么么', '好棒', '棒棒', '厉害', '可爱', '爱你',
]

/** 负面组（她说的是难处/心情差）。单字「累」「烦」易误伤（积累/麻烦），收成语——仍是词表，不上 ML */
export const MOOD_NEGATIVE_WORDS = [
  '难过', '伤心', '难受', '委屈', '想哭', '哭了', '好哭', '不开心', '生气', '郁闷',
  'emo', '孤独', '压力', '焦虑', '失眠', '睡不着', '心累', '好累', '太累', '累死',
  '好烦', '烦死', '心烦', '有点烦', '有点累', '头疼', '不舒服', '生病', '头晕',
]

/**
 * classifyMood(text) → { mood: 'positive'|'negative', word } | null
 * 负面优先：「不开心」含「开心」，先查负面才不会把「不开心」标成正面；
 * 都不中 → null（大部分消息没有情绪信号，不标）。
 */
export function classifyMood(text) {
  const s = String(text ?? '')
  if (!s) return null
  const neg = MOOD_NEGATIVE_WORDS.find((w) => s.includes(w))
  if (neg) return { mood: 'negative', word: neg }
  const pos = MOOD_POSITIVE_WORDS.find((w) => s.includes(w))
  if (pos) return { mood: 'positive', word: pos }
  return null
}

/** mood-events.jsonl 的一行（形状照 body README：{kind, text, from}，at 顺手带上） */
export function makeMoodRow(kind, word, now = Date.now()) {
  return {
    at: Number(now) || Date.now(),
    kind: kind === 'negative' ? 'sad' : 'praise',
    text: String(word ?? ''),
    from: 'dsh-qq-bridge',
  }
}

/**
 * 这一刻该不该标（发方限幅的纯逻辑）。state 是调用方持有的小账：
 *   { lastAt, day, dayCount }
 * 规矩：
 *   · 冷却：距上次标记不到 moodCooldownMinutes → 不标（同段对话的情绪算同一段）；
 *   · 日帽：本地日换天重置计数；今天已标 moodDailyCap 次 → 不标（弹簧不吃撑）。
 * 返回 { ok: true } | { ok: false, why }
 */
export function shouldMarkMood(state, now = Date.now(), cfg = {}) {
  // 显式 0 分钟冷却合法（只靠日帽限幅）；坏值/负数回落默认 20。帽 0 不收（0 当坏值回落 8）。
  const rawCd = Number(cfg.moodCooldownMinutes)
  const cooldownMin = Number.isFinite(rawCd) && rawCd >= 0 ? Math.floor(rawCd) : 20
  const rawCap = Number(cfg.moodDailyCap)
  const cap = Number.isFinite(rawCap) && rawCap > 0 ? Math.floor(rawCap) : 8
  const lastAt = Number(state?.lastAt) || 0
  if (lastAt > 0 && Number(now) - lastAt < cooldownMin * 60_000) {
    return { ok: false, why: '冷却里（刚标过一次，同段情绪算同一段）' }
  }
  const d = new Date(Number(now))
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const dayCount = state?.day === day ? Number(state.dayCount) || 0 : 0
  if (dayCount >= cap) {
    return { ok: false, why: `今天已标 ${dayCount} 次（帽 ${cap}）——弹簧不吃撑` }
  }
  return { ok: true, day, dayCount }
}

/**
 * 决定 + 记账一体：命中 → 返回 { row }，state 就地推进；不命中 → { row: null }。
 * （state 由调用方持有：桥的 apply 闭包里一个小对象；重启清零——冷却/日帽是软限幅，丢了不伤账。）
 */
export function applyMoodMark(state, text, now = Date.now(), cfg = {}) {
  const hit = classifyMood(text)
  if (!hit) return { row: null }
  const gate = shouldMarkMood(state, now, cfg)
  if (!gate.ok) return { row: null, why: gate.why }
  const d = new Date(Number(now))
  state.lastAt = Number(now) || Date.now()
  state.day = gate.day
  state.dayCount = gate.dayCount + 1
  return { row: makeMoodRow(hit.mood, hit.word, now), mood: hit.mood }
}
