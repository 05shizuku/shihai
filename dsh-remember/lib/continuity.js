/**
 * continuity.js —— 接续卡（生命内核三期 A，「不断片的时间连续感」）
 *
 * 设计稿：Plugin/knowledge/life-kernel-design.md §二·5「接续卡」。
 * 每隔一段时间（continuityWriteMinutes，缺省 30 分钟）和每次停机（teardown）前，
 * 写一张极轻的卡到 <dataDir>/continuity.json：
 *
 *   { at, doing, owed, moodBase, onMind, lastSeen }
 *
 *   · doing    最近一小时在干嘛——从意图层最近事件提炼一句（0 件 → ''，不编）；
 *   · owed     欠谁几句——dsh-reach 的 state.json 里 status=pending 的条（可查则带，
 *              查不到/没装 → 空数组，不报错不编）；
 *   · moodBase 心情底色——dsh-body 的 channelSnapshot 读数（读不到 → null）；
 *   · onMind   脑子里挂念的 1~2 件——账本里 status=open 的记忆条按分量取前 2，
 *              每条只留 id + 一句话；
 *   · lastSeen 停机前那次写的时刻（周期卡 = at 同值）。
 *
 * 注入（dsh-remember:continuity，order 紧跟预告段）：只有 5 分钟内的新卡才进回合——
 * 陈旧信息不刷存在感，宁可疑空段不可报旧账。空字段不占行，全空 = 空段。
 *
 * 文件 IO 只在本模块底部三个薄函数（readCard/writeCard/读两个邻居的 state），
 * 其余全是纯函数：buildCard/renderContinuitySection/distillDoing/pickOnMind/
 * channelSnapshotOf 都可以在单测里直接喂参数。
 */

import { join } from 'node:path'
import { cleanText, cutByCodePoints, indexNodes, isSealed } from '../../core/memory.js'
import { atomicWriteJson, readJsonSafe } from './store.js'

/** 卡文件名（落在账本同一个 dataDir 里） */
export const CONTINUITY_FILE = 'continuity.json'
/** 注入新鲜窗：只有这么新以内的卡才进回合（防陈旧信息刷存在感） */
export const CONTINUITY_FRESH_MS = 5 * 60_000
/** doing 的回看窗：最近一小时 */
export const DOING_WINDOW_MS = 60 * 60_000
/** onMind 最多带几条（设计稿：1~2 件） */
export const ONMIND_MAX = 2
/** onMind 每条一句话的上限（码点截断） */
export const ONMIND_TEXT_CHARS = 30
/** owed 最多带几条（极轻的卡，列多了就不是卡了） */
export const OWED_MAX = 5
/** owed 每条话头截短（码点） */
export const OWED_TEXT_CHARS = 24

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/** ms → 'HH:MM'（本机墙钟；坏值给 ''） */
export function hhmmOf(ms) {
  const n = Number(ms)
  if (!Number.isFinite(n) || n <= 0) return ''
  const d = new Date(n)
  const p = (x) => String(x).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

/**
 * 最近一小时在干嘛：从意图层事件提炼一句。
 * 0 件 → ''；1 件 → 「最新那句」；多件 → 「最新那句」等 N 件事。
 * 文本来自桥递进来的消息（外部字），出口统一码点截断，别处再 wrapUntrusted。
 */
export function distillDoing(events, now = Date.now(), opts = {}) {
  const windowMs = Number(opts.windowMs) > 0 ? Number(opts.windowMs) : DOING_WINDOW_MS
  const chars = Number(opts.chars) > 0 ? Number(opts.chars) : 24
  const list = (Array.isArray(events) ? events : [])
    .filter((e) => e && Number(e.at) > 0 && cleanText(e.text))
    .filter((e) => now - Number(e.at) >= 0 && now - Number(e.at) <= windowMs)
    .sort((a, b) => Number(a.at) - Number(b.at))
  if (!list.length) return ''
  const latest = cleanText(list[list.length - 1].text)
  const head = cutByCodePoints(latest, chars)
  if (list.length === 1) return `「${head}」`
  return `「${head}」等 ${list.length} 件事`
}

/**
 * 脑子里挂念的事：账本里 status=open（埋下的子弹还没完）的条，按分量取前 2。
 * 只认「还活着」的条：被顶下的（superseded）、被按住的（sealed）、深观层的（private）不上卡。
 * 每条只留 id + 一句话（码点截断）——卡是极轻的，不是账本本身。
 */
export function pickOnMind(nodes, now = Date.now(), opts = {}) {
  const max = Number(opts.max) > 0 ? Number(opts.max) : ONMIND_MAX
  const chars = Number(opts.chars) > 0 ? Number(opts.chars) : ONMIND_TEXT_CHARS
  const dir = indexNodes(nodes)
  const list = (Array.isArray(nodes) ? nodes : [])
    .filter((n) => n && n.status === 'open')
    .filter((n) => !n.superseded && !n.private && !isSealed(n, now, dir))
    .sort((a, b) => (Number(b.weight) || 0) - (Number(a.weight) || 0) || (Number(b.at) || 0) - (Number(a.at) || 0))
    .slice(0, max)
  return list.map((n) => ({ id: String(n.id ?? ''), text: cutByCodePoints(cleanText(n.text), chars) }))
}

/**
 * 心情底色的读数：dsh-body 的 channelSnapshot 同形窄拷（六通道 + energy，0–100 钳位，
 * 坏值/缺值兜常态基线，energy 兜 60；state 没有 channels → null——v1 旧状态不凭空造底色）。
 * 为什么拷一份不 import：dsh-body 是另一个包（link: 零依赖纪律），跨包 import 会在
 * 独立部署的 profile 里断；窄拷只拷「读数的形状」，语义变化由 dsh-body 侧测试守住。
 */
export const MOOD_BASELINES = {
  dopamine: 45,
  norepinephrine: 30,
  cortisol: 20,
  endorphin: 35,
  serotonin: 55,
  oxytocin: 30,
}
const MOOD_CHANNELS = Object.keys(MOOD_BASELINES)

const clamp100 = (v, d) => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : d
}

export function channelSnapshotOf(state) {
  if (!isObj(state) || !isObj(state.channels)) return null
  const out = {}
  for (const k of MOOD_CHANNELS) out[k] = clamp100(state.channels[k], MOOD_BASELINES[k])
  out.energy = clamp100(state.energy, 60)
  return out
}

/**
 * 欠谁几句：dsh-reach 的 state.json（<DSH_HOME>/.dsh-reach/state.json）里
 * status=pending 的条。可查则带，查不到（没装/路径变了/坏了）→ 空数组，不报错不编。
 */
export function owedFromReachState(raw) {
  const entries = isObj(raw) && Array.isArray(raw.entries) ? raw.entries : []
  const out = []
  for (const e of entries) {
    if (!e || e.status !== 'pending') continue
    out.push({
      to: cleanText(e.sessionId, 60),
      text: cutByCodePoints(cleanText(e.text), OWED_TEXT_CHARS),
    })
    if (out.length >= OWED_MAX) break
  }
  return out
}

/**
 * 拼一张接续卡。全部数据由调用方注入（纯函数，不碰盘）：
 *   intentEvents = intentAllEvents(now)（意图层归一化事件）
 *   nodes        = book.nodes（账本节点）
 *   moodBase     = readBodyMoodBase() 的结果（null = 读不到）
 *   owed         = readOwed() 的结果（[] = 查不到）
 * lastSeen：周期卡不传 = at 同值；停机前那张传真实停机时刻。
 */
export function buildCard({ now, intentEvents = [], nodes = [], moodBase = null, owed = [], lastSeen = null } = {}) {
  const t = Number(now) > 0 ? Number(now) : Date.now()
  const seen = Number(lastSeen) > 0 ? Number(lastSeen) : t
  return {
    at: t,
    doing: distillDoing(intentEvents, t),
    owed: Array.isArray(owed) ? owed : [],
    moodBase: isObj(moodBase) ? moodBase : null,
    onMind: pickOnMind(nodes, t),
    lastSeen: seen,
  }
}

/**
 * 卡 → 注入段文本（极轻两三行，不带段名头——挂在预告段后面，接得越自然越好）：
 *   接续：上次 14:30 在 群里聊记忆架构
 *   挂念：xxx、yyy
 * 只有 5 分钟内的新卡才出字；空字段不占行；全空（或卡不在）→ ''（空段）。
 */
export function renderContinuitySection(card, now = Date.now()) {
  if (!isObj(card)) return ''
  const at = Number(card.at) || 0
  const age = Number(now) - at
  if (!(age >= 0 && age <= CONTINUITY_FRESH_MS)) return '' // 过了新鲜窗：宁可空段不报旧账
  const doing = cleanText(card.doing, 60)
  const minds = Array.isArray(card.onMind)
    ? card.onMind.map((m) => cleanText(m?.text, 60)).filter(Boolean)
    : []
  const lines = []
  if (doing) lines.push(`接续：上次 ${hhmmOf(at) || '不久前'} 在 ${doing}`)
  if (minds.length) lines.push(`挂念：${minds.join('、')}`)
  return lines.join('\n')
}

/* ---------------- 薄 IO（写卡 / 读卡 / 读两个邻居的 state） ---------------- */

/** 写卡（原子覆盖：tmp + rename，读侧永远只见完整的卡） */
export function writeCard(file, card) {
  return atomicWriteJson(file, card)
}

/** 读卡（文件还没建/坏了 → null，调用方当空段处理） */
export function readCard(file) {
  return readJsonSafe(file, null)
}

/**
 * 心情底色读不到的两种原因都处理掉：身体没装（目录不在）→ null；
 * 身体 config.json 里自定义了 stateFile → 跟着走（同 fastSourcePath 的找法）。
 */
export function readBodyMoodBase({ bodyHome, stateFile: stateFileOverride = '' } = {}) {
  const home = String(bodyHome ?? '').trim()
  if (!home) return null
  let file = String(stateFileOverride ?? '').trim()
  if (!file) {
    const bodyCfg = readJsonSafe(join(home, 'config.json'), null)
    const custom = isObj(bodyCfg) ? String(bodyCfg.stateFile ?? '').trim() : ''
    file = custom || join(home, 'state.json')
  }
  return channelSnapshotOf(readJsonSafe(file, null))
}

/** 欠账读面：reach 的 state.json（路径由调用方给——inline/service 各自认家），读不到 → [] */
export function readOwed({ reachStateFile } = {}) {
  const file = String(reachStateFile ?? '').trim()
  if (!file) return []
  return owedFromReachState(readJsonSafe(file, null))
}
