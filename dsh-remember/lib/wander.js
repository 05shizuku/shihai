/**
 * lib/wander.js —— DMN 走神（生命内核五期：「空闲时在记忆图谱上随机漫步」）。
 *
 * 非常相关、非常理性：就是允许撞上不相关的东西。
 *   · 起点：账本里「够老、够分量、还活着」的记忆种子（fact/decision/lesson/open/person），按 weight 加权抽一个；
 *   · 走：沿记忆图的边（refs 新→旧 + 反向引用 旧→新）随机走 hops 步（默认 1；无路可走就停在原地）；
 *   · 记：撞到的那条走现有「被想起」同一扇门 noteEcho（source='wander'，query='走神时想起'），
 *     只记回声、不碰节点正文/分量。回声会让它下次更容易浮上来——这就是走神拿回来的旧回忆。
 *
 * 调度：wanderEnabled 默认 false。开了以后按 wanderEveryMinutes 自成一拍、按本地日封顶
 * wanderDailyCap；状态 { lastAt, day, count } 落 <dataDir>/wander.json（由调用方读写）。
 * 七期：撞到的这一条满足门槛时，再按 dsh-reach §1.5 的格式 append 一行到它的分享队列
 * （<DSH_HOME>/.dsh-reach/share-queue.jsonl，只增不改）——只挑一份、有分量门槛、日上限默认 1、
 * 同一 id 不重复、private/深观层绝不出去、目标会话/目录必须显式给；默认关（wanderShareEnabled=false）。
 * 分享只是回声之外的旁路，写不成不影响回声与 wander.json 记拍。
 *
 * 本模块全是纯逻辑 + noteEcho 一处写 + 分享队列一处 append；scheduler 的拍子在 index.js / service 壳里。
 */

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { clampWeight, cleanText, cutByCodePoints, hasThought, indexNodes, isSealed, normKind } from '../../core/memory.js'
import { verificationStatusOf } from '../../core/activation.js'
import { noteEcho } from '../../core/protocol/book.js'
import { buildBacklinks } from './chain.js'
import { localDayKey } from './anticipate.js'

export const WANDER_FILE = 'wander.json'
export const WANDER_DEFAULT_EVERY_MINUTES = 180
export const WANDER_DEFAULT_MIN_AGE_HOURS = 48
export const WANDER_DEFAULT_DAILY_CAP = 4
export const WANDER_DEFAULT_HOPS = 1
/** 起点种子的原分量下限：太轻的/没掂量过的不拿来走神。 */
export const WANDER_MIN_WEIGHT = 0.25
/** 回声行的 query——不为解析，读起来一眼知道是走神撞到的。 */
export const WANDER_QUERY = '走神时想起'
/** 七期：走神想起的旧账接进主动层分享队列。默认关（跨插件出声，由人拍板）。 */
export const WANDER_SHARE_MIN_WEIGHT = 0.45
export const WANDER_SHARE_DEFAULT_DAILY_CAP = 1
export const WANDER_SHARE_TEXT_MAX = 80
export const WANDER_SHARE_STATE_MAX_IDS = 200

const HOUR = 3_600_000
const ELIGIBLE_KINDS = new Set(['fact', 'decision', 'lesson', 'open', 'person'])

/** 可走神的候选：够老、够分量、还活着、有想法。 */
export function wanderCandidates(nodes, now = Date.now(), opts = {}) {
  const minAgeHours = Number.isFinite(Number(opts.minAgeHours))
    ? Math.max(0, Number(opts.minAgeHours))
    : WANDER_DEFAULT_MIN_AGE_HOURS
  const minWeight = Number.isFinite(Number(opts.minWeight)) ? Math.max(0, Number(opts.minWeight)) : WANDER_MIN_WEIGHT
  const list = Array.isArray(nodes) ? nodes : []
  const dir = indexNodes(list)
  const floor = now - minAgeHours * HOUR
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

/** 按 weight 加权随机抽一个（rng 可注入，测试用）；空列表 → null。 */
export function pickWeighted(list, rng = Math.random) {
  const arr = Array.isArray(list) ? list : []
  if (!arr.length) return null
  const weights = arr.map((n) => Math.max(0.01, clampWeight(n?.weight, 0.5)))
  const total = weights.reduce((a, b) => a + b, 0)
  let r = Number(rng())
  if (!Number.isFinite(r)) r = 0
  r = Math.min(0.999999999, Math.max(0, r))
  let acc = 0
  for (let i = 0; i < arr.length; i += 1) {
    acc += weights[i]
    if (r * total < acc) return arr[i]
  }
  return arr[arr.length - 1]
}

/**
 * 走一次：从候选里抽起点，沿 refs + 反向引用随机走 hops 步。
 * 返回 { start, hit, path, hops } 或 null（没有候选）。
 * 图只经过候选集合内的节点——封存的/private/没想法的条不会把你带进去。
 */
export function walkWander(nodes, now = Date.now(), opts = {}) {
  const rng = typeof opts.rng === 'function' ? opts.rng : Math.random
  const hops = Math.max(0, Math.min(5, Math.floor(Number.isFinite(Number(opts.hops)) ? Number(opts.hops) : WANDER_DEFAULT_HOPS)))
  const pool = wanderCandidates(nodes, now, opts)
  if (!pool.length) return null
  const eligible = new Set(pool.map((n) => n.id))
  const byId = new Map(pool.map((n) => [n.id, n]))
  const back = buildBacklinks(Array.isArray(nodes) ? nodes : [])
  const start = pickWeighted(pool, rng)
  const path = [start]
  const seen = new Set([start.id])
  let cur = start
  for (let h = 0; h < hops; h += 1) {
    const nextIds = [...(Array.isArray(cur.refs) ? cur.refs : []), ...(back.get(cur.id) ?? [])]
    const neighbors = []
    for (const raw of nextIds) {
      const id = String(raw ?? '').trim()
      if (!id || seen.has(id) || !eligible.has(id)) continue
      const n = byId.get(id)
      if (n) neighbors.push(n)
    }
    if (!neighbors.length) break
    const next = pickWeighted(neighbors, rng)
    seen.add(next.id)
    path.push(next)
    cur = next
  }
  return { start, hit: cur, path, hops: path.length - 1 }
}

/** 到点没：开关 → 间隔 → 本地日上限（纯函数，state 由调用方读写）。 */
export function wanderDue(state, now = Date.now(), cfg = {}) {
  if (!cfg || cfg.wanderEnabled !== true) return false
  const everyMin = Math.max(30, Number(cfg.wanderEveryMinutes) || WANDER_DEFAULT_EVERY_MINUTES)
  const last = Number(state?.lastAt) || 0
  if (now - last < everyMin * 60_000) return false
  const cap = Math.max(1, Number(cfg.wanderDailyCap) || WANDER_DEFAULT_DAILY_CAP)
  const day = localDayKey(now)
  const count = state?.day === day ? Number(state.count) || 0 : 0
  return count < cap
}

/** 记一拍：本地日翻篇就清零重计（保留 share 等旁路字段，不因记拍丢掉去重账）。 */
export function markWander(state, now = Date.now()) {
  const day = localDayKey(now)
  const count = state?.day === day ? (Number(state.count) || 0) + 1 : 1
  return { ...(state && typeof state === 'object' ? state : {}), lastAt: now, day, count }
}

/**
 * 七期：走神撞到的旧账 → dsh-reach 的分享队列（share-queue.jsonl）。
 * 只挑这一份（walk.hit）、有分量门槛、每日上限很低（默认 1 条）、同一 id 不重复；
 * 排队前过 private 闸（深观层绝不出去）；目标会话 sessionId/cwd 必须显式给（不猜、不乱投）。
 */
export function resolveWanderShareQueueFile(cfg = {}, dshHome = '') {
  const raw = String(cfg?.wanderShareQueueFile ?? '').trim()
  if (raw) return isAbsolute(raw) ? raw : join(dshHome || '.', raw)
  return join(dshHome || '.', '.dsh-reach', 'share-queue.jsonl')
}

function shareStateOf(state) {
  const s = state && typeof state === 'object' && state.share && typeof state.share === 'object' ? state.share : {}
  return {
    day: String(s.day ?? ''),
    count: Number(s.count) || 0,
    ids: Array.isArray(s.ids) ? s.ids.map((x) => String(x)) : [],
  }
}

/** 分享正文：第一人称，只引旧账原文一小段（不复制整条）。 */
export function wanderShareText(node, max = WANDER_SHARE_TEXT_MAX) {
  return `我刚刚走神，想起一条旧账：「${cutByCodePoints(cleanText(node?.text), max)}」——忽然想跟你说一声。`
}

/** 分享门槛：返回拦下来的原因（null = 可以分享）。 */
export function wanderShareBlock(node, cfg = {}, state = {}, now = Date.now()) {
  if (!cfg || cfg.wanderShareEnabled !== true) return 'off'
  if (!node || !node.id) return 'no-node'
  if (node.private) return 'private'
  if (!String(cfg.wanderShareSessionId ?? '').trim() || !String(cfg.wanderShareCwd ?? '').trim()) return 'no-target'
  const minWeight = Number.isFinite(Number(cfg.wanderShareMinWeight))
    ? Math.max(0, Number(cfg.wanderShareMinWeight))
    : WANDER_SHARE_MIN_WEIGHT
  if (clampWeight(node.weight, 0.5) < minWeight) return 'light'
  const sh = shareStateOf(state)
  if (sh.ids.includes(String(node.id))) return 'dup'
  const cap = Math.max(1, Math.floor(Number(cfg.wanderShareDailyCap) || WANDER_SHARE_DEFAULT_DAILY_CAP))
  const day = localDayKey(now)
  if (sh.day === day && sh.count >= cap) return 'cap'
  return null
}

/**
 * 写一行分享队列（只增不改的 dsh-reach 冲动账，格式照 README §1.5）：
 *   {"id":"sh_…","at":…,"text":"…","note":"…","sessionId":"…","cwd":"…"}
 * 文件里已有同一 id 的旧行也算重复（状态丢了也不会重发）。
 * 返回 { ok, why, id?, row?, state }——只有真的写入才推进 share 状态。
 */
export function shareWanderHit({ node, cfg = {}, state = {}, now = Date.now(), queueFile = null } = {}) {
  const blocked = wanderShareBlock(node, cfg, state, now)
  if (blocked) return { ok: false, why: blocked, state }
  if (!queueFile) return { ok: false, why: 'no-queue', state }
  const marker = `走神时想起的旧账（${node.id}）`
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
    text: wanderShareText(node),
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
    ids: [...sh.ids.filter((x) => x !== String(node.id)), String(node.id)].slice(-WANDER_SHARE_STATE_MAX_IDS),
  }
  return {
    ok: true,
    why: 'shared',
    id: row.id,
    row,
    state: { ...(state && typeof state === 'object' ? state : {}), share: nextShare },
  }
}

/**
 * 跑一次走神（定时拍与命令行共用）。
 *   { book, cfg, now, state, rng }
 * 返回 { ok, why, node?, walk?, state }：
 *   ok:true  = 记了一笔回声；ok:false = off / not-due / empty / deduped（附原因）。
 * 即使没抽到候选也把 state 往前推一拍（避免每拍都空转）；只有 not-due/off 才不动 state。
 */
export function runWander({ book, cfg = {}, now = Date.now(), state = {}, rng = Math.random, shareQueueFile = null } = {}) {
  if (!cfg || cfg.wanderEnabled !== true) return { ok: false, why: 'off', state }
  if (!wanderDue(state, now, cfg)) return { ok: false, why: 'not-due', state }
  let next = markWander(state, now)
  const walk = walkWander(book?.nodes ?? [], now, {
    rng,
    hops: cfg.wanderHops ?? WANDER_DEFAULT_HOPS,
    minAgeHours: cfg.wanderMinAgeHours ?? WANDER_DEFAULT_MIN_AGE_HOURS,
  })
  if (!walk) return { ok: false, why: 'empty', state: next }
  const wrote = noteEcho(book, [walk.hit], WANDER_QUERY, now, null, false, 'wander')
  let shared = null
  if (cfg.wanderShareEnabled === true) {
    const sh = shareWanderHit({ node: walk.hit, cfg, state: next, now, queueFile: shareQueueFile })
    shared = { ok: sh.ok, why: sh.why, id: sh.id ?? null }
    if (sh.ok) next = sh.state
  }
  return {
    ok: wrote === true,
    why: wrote ? 'echoed' : 'deduped',
    node: walk.hit,
    walk,
    shared,
    state: next,
  }
}

/** 回声/回执里用的一句话（短，不带敏感正文以外的装饰）：走神想起：「…」 */
export function wanderLine(node, max = 40) {
  return `走神想起：「${cutByCodePoints(cleanText(node?.text), max)}」`
}
