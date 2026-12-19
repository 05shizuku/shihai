/**
 * lib/principles.js —— 第一原则库（生命内核四期 G4「骨气/第一原则」，设计稿 §四·3）。
 *
 * 原则不住账本（账本条会淡、会竞争位置——骨气不参加竞争，也不随时间淡）：
 * 独立单文件 <dataDir>/principles.json，形状：
 *   { principles: [{ id, text, sourceRefs: [], createdAt, active }] }
 * 懒创建：文件不存在 = 出厂空（0 条——「出厂是空的，我们一条都不替她写」），读侧不建文件、
 * 写侧落第一条时才建。
 *
 * 规矩（设计稿原文）：
 *   · 全由她自己定、自己改：remember kind=principle 落库，不走主人审批；
 *   · 每条背后都挂着真实经历：sourceRefs 必须是账本上真实存在的节点 id（「骨气必须长在真事上」）；
 *   · 数量极克制：active 原则至多 3 条（一个人真正刻进骨头里的原则也就 1~3 条）；
 *     满了要先放下一条（retire 只翻 active 旗——放下的原则还在库里，翻得到，不删）；
 *   · 生效时真管用：active 原则进注入段（dsh-remember:principles），权重高于普通情绪
 *     和讨好——recall 翻到与原则冲突的记忆时行尾标记（只标记不拦截，冲突由她自己看）。
 *
 * 分寸：
 *   · 纯函数只此一份（commands/remember.mjs 写侧与 commands/status.mjs 渲染侧共用，
 *     先例 = anticipate 的写读各一口共用本模块函数）；文件缓存与 wrapUntrusted 出口住 status.mjs。
 *   · 本模块绝不抛：读不动回空库（宁可空一拍，不炸渲染）；写失败返回 false 由调用方出声。
 */

import { renameSync, writeFileSync } from 'node:fs'
import { readJsonSafe } from '../../core/protocol/io.js'

/** 原则库文件名（住 dsh-remember 的 dataDir——路径从运行态解析，不写死绝对路径） */
export const PRINCIPLES_FILE = 'principles.json'

/** active 原则上限（初始拍板=设计稿口径 1~3 条取上沿；满了先 retire 一条再立新的） */
export const PRINCIPLE_LIMIT = 3

/** 归一一条原则：坏形 → null（解析不了的行跳过，不编） */
export function normPrincipleRow(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const id = String(raw.id ?? '').trim()
  const text = String(raw.text ?? '').trim()
  if (!id || !text) return null
  const refs = Array.isArray(raw.sourceRefs) ? raw.sourceRefs.map((r) => String(r ?? '').trim()).filter(Boolean) : []
  const createdAt = Number(raw.createdAt)
  return {
    id,
    text,
    sourceRefs: [...new Set(refs)],
    createdAt: Number.isFinite(createdAt) && createdAt > 0 ? createdAt : 0,
    active: raw.active !== false,
  }
}

/** 读原则库（懒创建的读侧：文件不在/读坏 = 空库；坏行剔除） */
export function readPrinciples(file) {
  const raw = readJsonSafe(file, null)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
  const list = Array.isArray(raw.principles) ? raw.principles : []
  return list.map(normPrincipleRow).filter(Boolean)
}

/** 写原则库（tmp + rename 原子换；写一半断电不坏整库）。成功 true。 */
export function writePrinciples(file, list) {
  const rows = (Array.isArray(list) ? list : []).map(normPrincipleRow).filter(Boolean)
  const tmp = `${file}.tmp`
  try {
    writeFileSync(tmp, `${JSON.stringify({ principles: rows }, null, 2)}\n`, 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

/** active 原则（现行——retire 掉的不在其中，但还在库里） */
export function activePrinciples(list) {
  return (Array.isArray(list) ? list : []).filter((p) => p && p.active)
}

/** 新原则 id（同拍多条由调用方带序号区分） */
export function newPrincipleId(t, seq = 0) {
  const s = Number.isFinite(Number(seq)) && Number(seq) > 0 ? `_${Number(seq)}` : ''
  return `p_${Number(t).toString(36)}${s}`
}
