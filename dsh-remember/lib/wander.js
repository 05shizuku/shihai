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
 * 本模块全是纯逻辑 + 一处 noteEcho 写；scheduler 的拍子在 index.js / service 壳里。
 */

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

/** 记一拍：本地日翻篇就清零重计。 */
export function markWander(state, now = Date.now()) {
  const day = localDayKey(now)
  const count = state?.day === day ? (Number(state.count) || 0) + 1 : 1
  return { lastAt: now, day, count }
}

/**
 * 跑一次走神（定时拍与命令行共用）。
 *   { book, cfg, now, state, rng }
 * 返回 { ok, why, node?, walk?, state }：
 *   ok:true  = 记了一笔回声；ok:false = off / not-due / empty / deduped（附原因）。
 * 即使没抽到候选也把 state 往前推一拍（避免每拍都空转）；只有 not-due/off 才不动 state。
 */
export function runWander({ book, cfg = {}, now = Date.now(), state = {}, rng = Math.random } = {}) {
  if (!cfg || cfg.wanderEnabled !== true) return { ok: false, why: 'off', state }
  if (!wanderDue(state, now, cfg)) return { ok: false, why: 'not-due', state }
  const next = markWander(state, now)
  const walk = walkWander(book?.nodes ?? [], now, {
    rng,
    hops: cfg.wanderHops ?? WANDER_DEFAULT_HOPS,
    minAgeHours: cfg.wanderMinAgeHours ?? WANDER_DEFAULT_MIN_AGE_HOURS,
  })
  if (!walk) return { ok: false, why: 'empty', state: next }
  const wrote = noteEcho(book, [walk.hit], WANDER_QUERY, now, null, false, 'wander')
  return { ok: wrote === true, why: wrote ? 'echoed' : 'deduped', node: walk.hit, walk, state: next }
}

/** 回声/回执里用的一句话（短，不带敏感正文以外的装饰）：走神想起：「…」 */
export function wanderLine(node, max = 40) {
  return `走神想起：「${cutByCodePoints(cleanText(node?.text), max)}」`
}
