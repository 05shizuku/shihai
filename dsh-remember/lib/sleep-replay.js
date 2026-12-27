/**
 * lib/sleep-replay.js —— 睡眠重放（生命内核六期：「夜间重读旧账」＋九期 2.0：重读重染色）。
 *
 * 六期最小版：**只重读、只记一笔被想起，不改任何判断。**
 *   · 什么时候：夜间窗口（默认本地 02:00–05:00，可配），每个本地夜最多一次；
 *   · 重读哪些：够老（默认 7 天前）、还活着、有想法的 fact/decision/lesson/open/person，
 *     原分量 ≥ 0.25，未 private/faded/superseded/transformed/unverified/封存；
 *   · 怎么抽：按原 weight 加权、不放回地抽 5–8 条（minItems..maxItems，rng 可注入）；
 *   · 记到哪：走现有「被想起」同一扇门 noteEcho（source='sleep'、query='夜里重读旧账'），
 *     只记回声、不碰节点正文/分量/状态，不改 memory.json 协议；
 *   · 轻量日志：一晚一行追加到 <dataDir>/sleep-replay.jsonl（可由调用方关掉，不传 dataDir 就不写）；
 *     调度状态 { night, at } 由调用方落 <dataDir>/sleep-replay.json（同 wander.json 先例）。
 *
 * 九期 2.0（默认关，sleepReplayRecolorEnabled）：
 *   · 重读完 → 用「此刻的心境」（调用方注入情绪流的 emotionStateRaw；calm/认不出不染）给重读到的那几条
 *     做重染色：复用 recall 同一扇写入点 noteRecolor（echo.jsonl 一行 kind:'recolor'、source:'sleep'），
 *     只把此刻的颜色记在旧账旁边，节点正文/分量/状态一字不动；
 *   · 门槛/上限（别一晚上全染色）：只染今晚抽中的条；原 weight ≥ sleepReplayRecolorMinWeight（默认 0.5）；
 *     一晚最多 sleepReplayRecolorMax 条（默认 2，按 weight 从高到低）；情绪强度 ≥ 0.15；
 *     同一把限流尺 recolorDue（一条 7 天内最多染一次、情绪明显变了才染）与 recall 共用；
 *   · 跨夜小收口：sleep-replay.jsonl 行里追加 recolored/recolors、nights（含今晚共几夜）、
 *     counts（今晚每条跨夜累计被重读次数）、totalReread/totalRecolors、mood（当晚 7 通道快照，读不到 null）；
 *     统计只读旧日志聚合，不新增存储、不改 sleep-replay.json 形状。
 *
 * 十期（设计稿 §十三）：
 *   · 剥离急性刺痛（sleepReplaySoothEnabled 默认开，门槛高）：设计稿 §二·4「情绪比事实淡得更快」——
 *     最后一次被涂成负面（tense/down/restless/lonely）且久没被重提（染色距今 ≥30 天）的旧账，
 *     重读到它时允许一次「淡了」的记账：照 noteRecolor 同一行形状写一行 recolor
 *     （dominant='calm'、level=0.1、note 固定、source='sleep-sooth'），节点正文/分量/状态一字不动；
 *     一条一生只剥一次（recolorAt 索引的 source 认它，重启后从 echo 行读回），一晚最多 1 条。
 *     写入点在 core/protocol/book.js 的 noteSoothRecolor（与 noteRecolor 平行——calm 在染色层是
 *     「认出不染」，在剥色层恰恰是目的地；两把尺不混用）。
 *   · 长大后再读（sleepShareEnabled 默认关）：重读完，把今晚抽中的条里分量最高的一条
 *     （≥0.45）接进 dsh-reach 的分享队列（照七期 wanderShare 同一写法同一格式，落款分开：
 *     text 说「夜里重读」，note 写「夜里重读想起的旧账（r_…）」）；一天最多 1 条、同一 id 不重复、
 *     private/深观层一字不出去；状态记在 sleep-replay.json 的 share 字段（原 {night, at} 只增不改）。
 *
 * 原则不变：机器只给时机与读侧，不替她编内容、不替她改分量；
 * 「重读出新生视角的文章 / 压长红线」仍留给以后——刺痛剥离只记账「淡了」，不替她写释怀。
 */

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { clampWeight, cleanText, cutByCodePoints, hasThought, indexNodes, isSealed, normKind } from '../../core/memory.js'
import { verificationStatusOf } from '../../core/activation.js'
import { noteEcho, noteRecolor, noteSoothRecolor, recolorDue, SOOTH_SOURCE } from '../../core/protocol/book.js'
import { localDayKey } from './anticipate.js'
import { pickWeighted } from './wander.js'

export const SLEEP_REPLAY_FILE = 'sleep-replay.json'
export const SLEEP_REPLAY_LOG_FILE = 'sleep-replay.jsonl'
export const SLEEP_REPLAY_DEFAULT_START_HOUR = 2
export const SLEEP_REPLAY_DEFAULT_END_HOUR = 5
export const SLEEP_REPLAY_DEFAULT_MIN_AGE_DAYS = 7
export const SLEEP_REPLAY_DEFAULT_MIN_ITEMS = 5
export const SLEEP_REPLAY_DEFAULT_MAX_ITEMS = 8
/** 太轻的旧账不拿来重读——跟走神同一条分量线。 */
export const SLEEP_REPLAY_MIN_WEIGHT = 0.25
/** 回声行的 query——读起来一眼知道是夜里重读旧账。 */
export const SLEEP_REPLAY_QUERY = '夜里重读旧账'
/** 九期重染色：默认门槛/上限（保守——别一晚上把旧账染个遍）。 */
export const SLEEP_REPLAY_RECOLOR_MIN_WEIGHT = 0.5
export const SLEEP_REPLAY_RECOLOR_MAX = 2
/** 当下情绪强度至少到这（跟「混着」的 0.15 同线）才染；更淡不涂。 */
export const SLEEP_RECOLOR_MIN_LEVEL = 0.15
/** 十期剥色：负面四类（情绪七类里带刺的那几个；calm/warm/pleased/curious 不算）。 */
export const SLEEP_SOOTH_NEGATIVE = Object.freeze(['tense', 'down', 'restless', 'lonely'])
/** 十期剥色：「久没被重提」的线——最后一次染色距今多少天才算淡够了（默认 30 天，门槛高）。 */
export const SLEEP_SOOTH_DEFAULT_MIN_AGE_DAYS = 30
/** 十期剥色：一晚最多剥几条（默认 1——剥是稀罕事，不是每晚的功课）。 */
export const SLEEP_SOOTH_DEFAULT_MAX = 1
/** 十期新视角：接进 dsh-reach 分享队列（照七期 wanderShare 同款，落款分开）。默认关。 */
export const SLEEP_SHARE_MIN_WEIGHT = 0.45
export const SLEEP_SHARE_DEFAULT_DAILY_CAP = 1
export const SLEEP_SHARE_TEXT_MAX = 80
export const SLEEP_SHARE_STATE_MAX_IDS = 200

/** noteEcho 一行最多带 5 条；5–8 条分两批走同一扇门。 */
const ECHO_CHUNK = 5
const DAY = 24 * 60 * 60 * 1000
const ELIGIBLE_KINDS = new Set(['fact', 'decision', 'lesson', 'open', 'person'])

const clampInt = (v, lo, hi, fallback) => {
  const n = Number(v)
  if (!Number.isFinite(n)) return fallback
  return Math.max(lo, Math.min(hi, Math.round(n)))
}

const clamp01 = (v) => {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return Math.min(0.999999999, Math.max(0, n))
}

/**
 * 当前时刻落在不在夜间窗口里，以及它属于哪一夜。
 * 本地钟按分钟算；窗口跨午夜（endHour < startHour）也认，凌晨那段归前一天的夜。
 * startHour === endHour → 空窗口（不跑），避免误把「0 到 0」当全天。
 */
export function sleepWindowOf(now = Date.now(), cfg = {}) {
  const startHour = clampInt(cfg?.sleepReplayStartHour, 0, 23, SLEEP_REPLAY_DEFAULT_START_HOUR)
  const endHour = clampInt(cfg?.sleepReplayEndHour, 0, 24, SLEEP_REPLAY_DEFAULT_END_HOUR)
  const d = new Date(now)
  const mins = d.getHours() * 60 + d.getMinutes()
  const startMin = startHour * 60
  const endMin = endHour * 60
  if (startMin === endMin) {
    return { startHour, endHour, wrap: false, open: false, inWindow: false, nightKey: localDayKey(now) }
  }
  const wrap = endMin < startMin
  const inWindow = wrap ? mins >= startMin || mins < endMin : mins >= startMin && mins < endMin
  const nightKey = wrap && mins < endMin ? localDayKey(now - DAY) : localDayKey(now)
  return { startHour, endHour, wrap, open: true, inWindow, nightKey }
}

/** 到点没：开关 → 夜间窗口 → 这一夜还没重放过。 */
export function sleepReplayDue(state, now = Date.now(), cfg = {}) {
  if (!cfg || cfg.sleepReplayEnabled !== true) return false
  const win = sleepWindowOf(now, cfg)
  if (!win.open || !win.inWindow) return false
  return String(state?.night ?? '') !== win.nightKey
}

/** 记一拍：这一夜重放过了（一晚一次，不记次数）。 */
export function markSleepReplay(state, now = Date.now(), cfg = {}) {
  return { night: sleepWindowOf(now, cfg).nightKey, at: Number(now) || Date.now() }
}

/** 可重读的旧账：够老、够分量、还活着、有想法。 */
export function sleepCandidates(nodes, now = Date.now(), opts = {}) {
  const minAgeDays = Number.isFinite(Number(opts.minAgeDays))
    ? Math.max(0, Number(opts.minAgeDays))
    : SLEEP_REPLAY_DEFAULT_MIN_AGE_DAYS
  const minWeight = Number.isFinite(Number(opts.minWeight)) ? Math.max(0, Number(opts.minWeight)) : SLEEP_REPLAY_MIN_WEIGHT
  const list = Array.isArray(nodes) ? nodes : []
  const dir = indexNodes(list)
  const floor = now - minAgeDays * DAY
  return list.filter((n) => {
    if (!n || !n.id) return false
    if (!ELIGIBLE_KINDS.has(normKind(n.kind))) return false
    if (!hasThought(n)) return false
    if (n.private || n.faded || n.superseded || n.transformed) return false
    if (verificationStatusOf(n) === 'unverified') return false
    if (isSealed(n, now, dir)) return false
    if (!(Number(n.at) <= floor)) return false
    return clampWeight(n.weight, 0.5) >= minWeight
  })
}

/** 按原 weight 加权、不放回地抽这一晚要重读的几条（5–8 条；池子不够就有几条算几条）。 */
export function pickSleepReplay(nodes, now = Date.now(), opts = {}) {
  const rng = typeof opts.rng === 'function' ? opts.rng : Math.random
  const pool = sleepCandidates(nodes, now, opts)
  if (!pool.length) return []
  const minItems = clampInt(opts.minItems, 1, 20, SLEEP_REPLAY_DEFAULT_MIN_ITEMS)
  const maxItems = Math.max(minItems, clampInt(opts.maxItems, 1, 20, SLEEP_REPLAY_DEFAULT_MAX_ITEMS))
  const want = minItems + Math.floor(clamp01(rng()) * (maxItems - minItems + 1))
  const target = Math.min(pool.length, want)
  const remaining = [...pool]
  const picked = []
  while (picked.length < target && remaining.length) {
    const one = pickWeighted(remaining, rng)
    if (!one) break
    picked.push(one)
    const idx = remaining.findIndex((n) => n.id === one.id)
    if (idx >= 0) remaining.splice(idx, 1)
  }
  return picked
}

/**
 * 九期：从今晚抽中的这几条里挑「该重染色」的（纯函数，不写盘）。
 *   · 此刻心境必须是真颜色：state 有主导、不是 calm、强度 ≥ SLEEP_RECOLOR_MIN_LEVEL（认不出/太淡不染）；
 *   · 只染今晚抽中的条，且原 weight ≥ minWeight（默认 0.5，比六期重读门槛 0.25 更严）；
 *   · 限流跟 recall 同一把尺 recolorDue（7 天内不重复、情绪明显变了才染）；
 *   · 按原 weight 从高到低取前 max 条（同分按 id 稳定排）——一晚最多染这么多，绝不整本上色。
 */
export function sleepRecolorCandidates(picked, opts = {}) {
  const state = opts.state ?? null
  if (!state || state.dominant === 'calm') return []
  if ((Number(state.level) || 0) < SLEEP_RECOLOR_MIN_LEVEL) return []
  const minWeight = Number.isFinite(Number(opts.minWeight))
    ? Math.max(0, Number(opts.minWeight))
    : SLEEP_REPLAY_RECOLOR_MIN_WEIGHT
  const max = clampInt(opts.max, 1, 8, SLEEP_REPLAY_RECOLOR_MAX)
  const now = Number.isFinite(Number(opts.now)) ? Number(opts.now) : Date.now()
  const at = opts.recolorAt && typeof opts.recolorAt.get === 'function' ? opts.recolorAt : new Map()
  const list = Array.isArray(picked) ? picked : []
  return list
    .filter((n) => n && n.id && !n.private)
    .filter((n) => clampWeight(n.weight, 0.5) >= minWeight)
    .filter((n) => recolorDue(at.get(String(n.id)), state, now))
    .sort(
      (a, b) =>
        clampWeight(b.weight, 0.5) - clampWeight(a.weight, 0.5) || String(a.id).localeCompare(String(b.id)),
    )
    .slice(0, max)
}

/**
 * 十期：从今晚抽中的这几条里挑「该剥刺痛」的（纯函数，不写盘）。
 *   · 尺跟染色层相反：只有**最后一次被涂成负面**（tense/down/restless/lonely）的才算带着刺；
 *   · 「久没被重提」：最后一次染色距今 ≥ minAgeDays（默认 30 天，门槛高）——常被提起的旧账
 *     它的颜色一直跟着当下走，轮不到夜里替它淡；
 *   · 一条一生只剥一次：recolorAt 索引里 source='sleep-sooth' 的直接跳过（重启后索引从 echo
 *     行读回，所以这份「只一次」跨重启也成立）；
 *   · 按原 weight 从高到低取前 max 条（默认 1——剥是稀罕事，不是每晚的功课）。
 */
export function sleepSoothCandidates(picked, opts = {}) {
  const now = Number.isFinite(Number(opts.now)) ? Number(opts.now) : Date.now()
  const minAgeDays = Number.isFinite(Number(opts.minAgeDays))
    ? Math.max(0, Number(opts.minAgeDays))
    : SLEEP_SOOTH_DEFAULT_MIN_AGE_DAYS
  const max = clampInt(opts.max, 1, 8, SLEEP_SOOTH_DEFAULT_MAX)
  const at = opts.recolorAt && typeof opts.recolorAt.get === 'function' ? opts.recolorAt : new Map()
  const list = Array.isArray(picked) ? picked : []
  return list
    .filter((n) => n && n.id && !n.private)
    .map((n) => ({ node: n, prev: at.get(String(n.id)) ?? null }))
    .filter(({ prev }) => {
      if (!prev) return false
      if (String(prev.source ?? 'recall') === SOOTH_SOURCE) return false
      if (!SLEEP_SOOTH_NEGATIVE.includes(String(prev.dominant ?? ''))) return false
      return now - (Number(prev.at) || 0) >= minAgeDays * DAY
    })
    .sort(
      (a, b) =>
        clampWeight(b.node.weight, 0.5) - clampWeight(a.node.weight, 0.5) ||
        String(a.node.id).localeCompare(String(b.node.id)),
    )
    .slice(0, max)
    .map((x) => x.node)
}

/** 分享状态（与 wander.share 同形）：{ day, count, ids[] }，缺省当没有。 */
function shareStateOf(state) {
  const s = state && typeof state === 'object' && state.share && typeof state.share === 'object' ? state.share : {}
  return {
    day: String(s.day ?? ''),
    count: Number(s.count) || 0,
    ids: Array.isArray(s.ids) ? s.ids.map((x) => String(x)) : [],
  }
}

/** 十期分享正文：第一人称，落款「夜里重读」，只引旧账原文一小段。 */
export function sleepShareText(node, max = SLEEP_SHARE_TEXT_MAX) {
  return `夜里重读，翻到一条旧账：「${cutByCodePoints(cleanText(node?.text), max)}」——忽然想跟你说一声。`
}

/** 十期分享门槛：返回拦下来的原因（null = 可以分享）。 */
export function sleepShareBlock(node, cfg = {}, state = {}, now = Date.now()) {
  if (!cfg || cfg.sleepReplayShareEnabled !== true) return 'off'
  if (!node || !node.id) return 'no-node'
  if (node.private) return 'private'
  if (!String(cfg.wanderShareSessionId ?? '').trim() || !String(cfg.wanderShareCwd ?? '').trim()) return 'no-target'
  const minWeight = Number.isFinite(Number(cfg.sleepReplayShareMinWeight))
    ? Math.max(0, Number(cfg.sleepReplayShareMinWeight))
    : SLEEP_SHARE_MIN_WEIGHT
  if (clampWeight(node.weight, 0.5) < minWeight) return 'light'
  const sh = shareStateOf(state)
  if (sh.ids.includes(String(node.id))) return 'dup'
  const cap = Math.max(1, Math.floor(Number(cfg.sleepReplayShareDailyCap) || SLEEP_SHARE_DEFAULT_DAILY_CAP))
  if (sh.day === localDayKey(now) && sh.count >= cap) return 'cap'
  return null
}

/**
 * 十期：把「长大后再读」的这一条写进 dsh-reach 分享队列（照七期同一格式，落款分开）：
 *   {"id":"sh_…","at":…,"text":"夜里重读，翻到…","note":"夜里重读想起的旧账（r_…）","sessionId","cwd"}
 * 文件里已有同一 note 标记的旧行也算重复（状态丢了也不重发）。
 * 返回 { ok, why, id?, row?, state }——只有真的写入才推进 share 状态。
 */
export function shareSleepHit({ node, cfg = {}, state = {}, now = Date.now(), queueFile = null } = {}) {
  const blocked = sleepShareBlock(node, cfg, state, now)
  if (blocked) return { ok: false, why: blocked, state }
  if (!queueFile) return { ok: false, why: 'no-queue', state }
  const marker = `夜里重读想起的旧账（${node.id}）`
  try {
    const raw = readFileSync(queueFile, 'utf8')
    for (const line of raw.split(/\r?\n/)) {
      const s = line.trim()
      if (!s) continue
      try {
        if (JSON.parse(s)?.note === marker) return { ok: false, why: 'dup', state }
      } catch {
        /* 坏行跳过 */
      }
    }
  } catch {
    /* 文件还没有过 = 没有旧行 */
  }
  const at = Number(now) || Date.now()
  const row = {
    id: `sh_${Math.random().toString(36).slice(2, 10)}${at.toString(36).slice(-4)}`,
    at,
    text: sleepShareText(node),
    note: marker,
    sessionId: String(cfg.wanderShareSessionId ?? '').trim(),
    cwd: String(cfg.wanderShareCwd ?? '').trim(),
  }
  try {
    mkdirSync(dirname(queueFile), { recursive: true })
    appendFileSync(queueFile, JSON.stringify(row) + '\n', 'utf8')
  } catch {
    return { ok: false, why: 'write-failed', state }
  }
  const sh = shareStateOf(state)
  const day = localDayKey(now)
  const nextShare = {
    day,
    count: sh.day === day ? sh.count + 1 : 1,
    ids: [...sh.ids.filter((x) => x !== String(node.id)), String(node.id)].slice(-SLEEP_SHARE_STATE_MAX_IDS),
  }
  return {
    ok: true,
    why: 'shared',
    id: row.id,
    row,
    state: { ...(state && typeof state === 'object' ? state : {}), share: nextShare },
  }
}

/** 旧日志聚合（跨夜统计的底）：nights 去重、每条累计、累计条次/染色次数；坏行跳过，读不动当没有。 */
function readSleepLogStats(file) {
  const out = { nights: new Set(), counts: new Map(), totalReread: 0, totalRecolors: 0 }
  if (!file) return out
  let raw = ''
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return out
  }
  for (const line of raw.split(/\r?\n/)) {
    const s = line.trim()
    if (!s) continue
    let row
    try {
      row = JSON.parse(s)
    } catch {
      continue
    }
    if (!row || row.kind !== 'sleep-replay') continue
    const night = String(row.night ?? '').trim()
    if (night) out.nights.add(night)
    const ids = Array.isArray(row.ids) ? row.ids : []
    for (const rawId of ids) {
      const id = String(rawId ?? '').trim()
      if (id) out.counts.set(id, (out.counts.get(id) || 0) + 1)
    }
    out.totalReread += Number(row.count) || ids.length
    out.totalRecolors += Number(row.recolored) || (Array.isArray(row.recolors) ? row.recolors.length : 0)
  }
  return out
}

/** 今晚这一行的跨夜统计：旧日志 + 今晚（nights 含今晚；counts 只列今晚重读到的每条）。 */
function sleepStatsForNight(file, { night, ids, recolorCount }) {
  const prev = readSleepLogStats(file)
  if (night) prev.nights.add(String(night))
  const counts = {}
  for (const rawId of ids) {
    const id = String(rawId ?? '').trim()
    if (!id) continue
    const n = (prev.counts.get(id) || 0) + 1
    prev.counts.set(id, n)
    counts[id] = n
  }
  return {
    nights: prev.nights.size,
    counts,
    totalReread: prev.totalReread + ids.length,
    totalRecolors: prev.totalRecolors + Math.max(0, Number(recolorCount) || 0),
  }
}

/**
 * 跑一次睡眠重放（定时拍与命令行共用）。
 *   { book, cfg, now, state, rng, dataDir, force, emotionState, mood }
 * force=true 只给手动入口用：跳过开关/窗口/这一夜的限制，立刻按配置重读一次。
 * emotionState = 此刻情绪流的 state（emotionStateRaw；调用方注入，不传 = 不染）；
 * mood = 此刻 7 通道身体心境快照（readBodyMoodBase；只记进日志，不进 recolor 行）。
 * 返回 { ok, why, picked, rows, recolorRows, log, state }：
 *   ok:true  = 至少记了一行 source='sleep' 的回声；ok:false = off / not-due / empty / deduped。
 * 即使抽不到候选也把 state 推进到这一夜（避免窗口内每分钟空转）；只有 off/not-due 不动 state。
 */
export function runSleepReplay({
  book,
  cfg = {},
  now = Date.now(),
  state = {},
  rng = Math.random,
  dataDir = null,
  force = false,
  emotionState = null,
  mood = null,
  shareQueueFile = null,
} = {}) {
  if (!force && (!cfg || cfg.sleepReplayEnabled !== true)) return { ok: false, why: 'off', state }
  if (!force && !sleepReplayDue(state, now, cfg)) return { ok: false, why: 'not-due', state }
  const next = markSleepReplay(state, now, cfg)
  const picked = pickSleepReplay(book?.nodes ?? [], now, {
    rng,
    minAgeDays: cfg.sleepReplayMinAgeDays,
    minItems: cfg.sleepReplayMinItems,
    maxItems: cfg.sleepReplayMaxItems,
  })
  if (!picked.length) {
    return { ok: false, why: 'empty', picked: [], rows: 0, recolorRows: [], log: null, state: next }
  }
  let wrote = 0
  for (let i = 0; i < picked.length; i += ECHO_CHUNK) {
    const chunk = picked.slice(i, i + ECHO_CHUNK)
    if (noteEcho(book, chunk, SLEEP_REPLAY_QUERY, now, null, false, 'sleep')) wrote += 1
  }
  // 九期重染色：只有真的记下了回声（这一晚确实重读过）才染；单独一个开关，默认关。
  const recolorRows = []
  if (wrote > 0 && cfg.sleepReplayRecolorEnabled === true) {
    const targets = sleepRecolorCandidates(picked, {
      state: emotionState,
      recolorAt: book?.recolorAt,
      now,
      minWeight: cfg.sleepReplayRecolorMinWeight,
      max: cfg.sleepReplayRecolorMax,
    })
    for (const n of targets) {
      const row = noteRecolor(book, n.id, emotionState, now, 'sleep')
      if (row) {
        recolorRows.push({ ref: row.ref, dominant: row.dominant, level: row.level, note: row.note })
      }
    }
  }
  // 十期剥色：只有真的重读过才剥；一条一生一次、一晚最多 sleepReplaySoothMax 条（默认 1）。
  const soothRows = []
  if (wrote > 0 && cfg.sleepReplaySoothEnabled === true) {
    const targets = sleepSoothCandidates(picked, {
      recolorAt: book?.recolorAt,
      now,
      minAgeDays: cfg.sleepReplaySoothMinAgeDays,
      max: cfg.sleepReplaySoothMax,
    })
    for (const n of targets) {
      const prev = book?.recolorAt?.get(String(n.id)) ?? null
      const row = noteSoothRecolor(book, n.id, prev, now)
      if (row) {
        soothRows.push({ ref: row.ref, dominant: row.dominant, level: row.level, note: row.note })
      }
    }
  }
  // 十期新视角（长大后再读）：重读完，把分量最高、值得白天聊的一条递给主动层。默认关。
  let share = { ok: false, why: 'off' }
  let shareState = next
  if (wrote > 0 && cfg.sleepReplayShareEnabled === true) {
    const pick = [...picked]
      .filter((n) => n && n.id && !n.private)
      .sort(
        (a, b) =>
          clampWeight(b.weight, 0.5) - clampWeight(a.weight, 0.5) || String(a.id).localeCompare(String(b.id)),
      )
      .find((n) => clampWeight(n.weight, 0.5) >= (Number(cfg.sleepReplayShareMinWeight) || SLEEP_SHARE_MIN_WEIGHT))
    if (pick) {
      const res = shareSleepHit({ node: pick, cfg, state: next, now, queueFile: shareQueueFile })
      share = { ok: res.ok, why: res.why, id: res.id ?? '' }
      shareState = res.state ?? next
    } else {
      share = { ok: false, why: 'light' }
    }
  }
  const logFile = dataDir ? join(dataDir, SLEEP_REPLAY_LOG_FILE) : null
  const ids = picked.map((n) => n.id)
  const stats = sleepStatsForNight(logFile, { night: next.night, ids, recolorCount: recolorRows.length })
  const row = {
    id: `s_${(Number(now) || Date.now()).toString(36)}`,
    at: now,
    night: next.night,
    kind: 'sleep-replay',
    ids,
    count: picked.length,
    echoRows: wrote,
    recolored: recolorRows.length,
    recolors: recolorRows,
    soothed: soothRows.length,
    sooths: soothRows,
    share: share.ok ? { ok: true, id: share.id ?? '' } : { ok: false, why: share.why ?? 'off' },
    nights: stats.nights,
    counts: stats.counts,
    totalReread: stats.totalReread,
    totalRecolors: stats.totalRecolors,
    mood: mood && typeof mood === 'object' ? mood : null,
  }
  let log = null
  if (dataDir) {
    try {
      mkdirSync(dataDir, { recursive: true })
      appendFileSync(logFile, JSON.stringify(row) + '\n', 'utf8')
      log = row
    } catch {
      /* 日志写不动不影响回声/染色已落盘 */
      log = null
    }
  }
  return {
    ok: wrote > 0,
    why: wrote > 0 ? 'echoed' : 'deduped',
    picked,
    rows: wrote,
    recolorRows,
    soothRows,
    share,
    log,
    state: shareState,
  }
}
