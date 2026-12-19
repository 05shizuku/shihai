/**
 * growth.mjs —— 经历量计量与成长阶段（生命内核四期 G1，2026-12-19 任务书）
 *
 * 「真实经历量」驱动成长阶段，不按挂机天数：
 *   ① mood-events.jsonl 的有效情绪事件（sprout/praise/insult/sad——comment/静默/未知 kind
 *      已被 v2-events 桥过滤，不计）每条 1 点；
 *   ② dsh-remember 账本最近 windowDays 天新增节点（memory.json 节点 at 时间戳）每条 1 点。
 *   points 累计进 state.experience = { points, phase }，阶段判定：
 *     points < transitionMin(300)       → growth（成长期，可塑性 1.0）
 *     300 ≤ points < settledMin(1500)   → transition（过渡期，0.5）
 *     points ≥ settledMin(1500)         → settled（定型期，0.1）
 *
 * 单实现边界：本模块是壳侧/测试用的纯逻辑正本；body-v2.mjs 核内有一份三行 twin
 * （C0-8 核内零 import 的代价，先例 = gate 规则表 twin），对表钉在 test/growth.test.mjs——
 * 要改阶段阈值就两边一起改（阈值本体只住 DEFAULTS_V2.growth 一处）。
 *
 * 纯函数、无文件、不读钟（时刻一律入参）。
 */

import { DEFAULTS_V2 } from './body-v2.mjs'

/** 阈值本体只住 DEFAULTS_V2.growth 一处（初始拍板可调，注释在彼处） */
export const GROWTH_DEFAULTS = DEFAULTS_V2.growth

const PHASES = ['growth', 'transition', 'settled']

/**
 * phaseOfPoints(points, growth?) → 'growth' | 'transition' | 'settled'
 * 阈值坏形兜默认（与核内 twin 同字面）。
 */
export function phaseOfPoints(points, growth = GROWTH_DEFAULTS) {
  const g = growth && typeof growth === 'object' ? growth : {}
  const tMin = Number.isFinite(Number(g.transitionMin)) ? Number(g.transitionMin) : 300
  const sMin = Number.isFinite(Number(g.settledMin)) ? Number(g.settledMin) : 1500
  const p = Math.max(0, Math.floor(Number(points) || 0))
  return p >= sMin ? 'settled' : p >= tMin ? 'transition' : 'growth'
}

/**
 * plasticityOf(phase, growth?) → number：可塑性系数（baseline 漂移速率乘数）。
 * 成长期 1.0 / 过渡期 0.5 / 定型期 0.1（初始拍板可调，配置在 DEFAULTS_V2.growth.plasticity）。
 * 坏形/未知阶段回 1（宁可当没定型，不假设已锁死）。
 */
export function plasticityOf(phase, growth = GROWTH_DEFAULTS) {
  const g = growth && typeof growth === 'object' && growth.plasticity && typeof growth.plasticity === 'object' ? growth.plasticity : {}
  const v = Number(g[phase])
  if (Number.isFinite(v) && v >= 0) return v
  return phase === 'transition' ? 0.5 : phase === 'settled' ? 0.1 : 1
}

/** 时刻换轴：ms 数直收；ISO 串 Date.parse；认不出 → 0（不造时刻、不谎报） */
function atMsOf(at) {
  if (typeof at === 'number') return Number.isFinite(at) && at > 0 ? at : 0
  if (typeof at === 'string' && at.trim()) {
    const t = Date.parse(at)
    return Number.isFinite(t) ? t : 0
  }
  return 0
}

/**
 * countLedgerNew(nodes, { sinceMs, nowMs, windowDays }) → number
 * dsh-remember 账本节点里「最近 windowDays 天新增」的条数——at ∈ (sinceMs, nowMs]
 * 且 at ≥ nowMs − windowDays 天。sinceMs=0（首扫）→ 30 天窗内的存量全计（真实履历起底）；
 * 之后每扫一次把 sinceMs 推进到扫描时刻，只补新增（经历量只涨不减，旧条淡出窗口不回吐点数）。
 * 坏行（at 认不出）跳过，不炸不编。
 */
export function countLedgerNew(nodes, { sinceMs = 0, nowMs, windowDays = 30 } = {}) {
  const list = Array.isArray(nodes) ? nodes : []
  const now = Number(nowMs)
  if (!Number.isFinite(now) || now <= 0) return 0
  const win = Number.isFinite(Number(windowDays)) && Number(windowDays) > 0 ? Number(windowDays) : 30
  const since = Math.max(0, Number(sinceMs) || 0)
  const floor = now - win * 24 * 3600 * 1000
  let n = 0
  for (const node of list) {
    if (!node || typeof node !== 'object') continue
    const at = atMsOf(node.at)
    if (at <= 0) continue
    if (at > since && at <= now && at >= floor) n++
  }
  return n
}
