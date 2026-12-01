/**
 * v2-events.mjs —— 身体 v2 V2-3 · 情绪耦合接线（事件流桥接层）（身体 v2 V2-3 批，2026-12-01 落盘）
 * 落盘标记：与 test/v2-events.test.mjs 配对（API=resolveV2Switch/readSproutEvents/sproutRowToEvent/mergeEventsByTime）。
 *
 * 本批（V2-3）只落桥接层与开关，**不接线**：dsh-body/index.js 的 v1 tick 主路径零触碰
 * （v1 照跑；设计稿 §11 V2-3 行 + §9.1 适配层形状）。接线代码全部就位但 default off——
 * 开关 cfg.v2.enabled 默认 false，翻牌在部署日（配好即用、零行为变化的上线姿势，C0-11 生产闸）。
 *
 * 部署日接线形状（备妥、本批不执行）：
 *   import { mergeV2Cfg } from './body-v2.mjs'          // V2-2 兼容层
 *   import { resolveV2Switch, readSproutEvents, mergeEventsByTime } from './v2-events.mjs'
 *   import { tick } from './body-v2.mjs'
 *   if (!resolveV2Switch(rawCfg)) {
 *     // v1 全路径照跑（C0-11：一键回 v1，出问题先关闸再修，不回滚代码）
 *   } else {
 *     const cfg = mergeV2Cfg(rawCfg)
 *     const got = readSproutEvents(moodFile, st.v2MoodCursor, { nowMs, levelGate: cfg.shocks.tense.levelGate })
 *     st.v2MoodCursor = got.cursor                       // 字节游标随 state 落盘 → 断点续读
 *     const events = mergeEventsByTime([got.events, localEvents])  // sprout 流 + 本地现算事件按时序合并
 *     const r = tick(st, { nowMs, events, cfg, tzOffsetMinutes, daySeed })
 *     // got.reset/got.blocked 由调用方落旗（R1C-03 校准旗家族语义，见下）
 *   }
 *
 * ── 字节游标纪律（mood-events.jsonl 的增量读；remember 侧 fast.cursor 同款，core/protocol/io.js
 *    readJsonLinesFrom + core/protocol/book.js pullFast 的语义逐条对位，独立实现——各包不互 import）──
 *   · mood-events.jsonl 是 append-only 只增文件（remember sproutToBody 追加行），用字节偏移只读新行；
 *   · 半行（还没写完的尾巴）留在原地等下次，绝不把没写完的一行当数据（撕裂行 pending 标出）；
 *   · 文件被截断/重写（size < offset）→ 从头重读并标 reset=true（R1A-03 同款：reset 拍游标照落新尾）；
 *   · 文件不在 = 合法空（游标原地）；文件在但读不动（stat/open/read 炸）= blocked=true（R1C-03：
 *     blocked ≠ 空——调用方挂校准旗，绝不允许无脑拨 0，否则恢复后几周情绪一次性重放）；
 *   · 坏行（JSON.parse 失败）跳过不算崩，字节照吃、游标照进（与全量路同口径）；
 *   · BOM 只在文件头剥（R1A-12 同款）。
 *
 * ── 归一化（行 → 核事件；§9.3 归一形状 + V2-1 核的 tick 事件面）──
 *   mood-events.jsonl 行（remember sproutToBody 写的染色笔记）：
 *     { at, kind:'sprout', text, detail:{ seedId, dominant, level }, source:'dsh-remember' }
 *   → 核事件：{ t:'sprout', atMs, dominant, level }
 *     （核按 ev.t 认事件（V2-1 核归一形状）；atMs 从行 at 换轴带来——核不读它，
 *      供时序合并 mergeEventsByTime 与重放四元组（§8.5）追溯。at 兼容 ms 数与 ISO 串两形。）
 *   v1 兼容面直通：kind ∈ {praise, insult, sad} 的外部手写行 → { t:kind }（§5.2 事件源表
 *   「praise/insult/sad（外部手写行，v1 兼容保留）」；行常不带 at，atMs 缺省不造）。
 *   comment / 未知 kind：游标照进不发——v1 的 classify 文本分类不进 v2 桥（桥只认 kind 明示行）。
 *
 * ── Q7 拍板落地：强度门槛的第一道闸在适配器 ──
 *   设计稿 §10.1 Q7：「sprout tense 需 level ≥0.6 才进 anger……不是所有紧张都变成火气」。
 *   双层防：第一道闸在本适配器——dominant ∈ {tense, restless} 且 level < 0.6 的行**整行过滤**
 *   （不发事件：既不进 anger 也不折 mood——低强度紧张在 DSH 侧通路里完全不入账）；
 *   第二道闸是核内 cfg.shocks.tense.levelGate（V2-1 已落，level≥0.6 才 twoStage anger）——
 *   兜底所有绕过本适配器直接喂核的路径（壳侧适配层、直调核的测试/脚本）。
 *   适配器闸值可用 opts.levelGate 覆盖（部署日从 cfg.shocks.tense.levelGate 传入，单一事实源）。
 *
 * ── 幻影防（R1C-17 同族）──
 *   dominant 不在七情绪枚举、或 level 缺失/≤0 的行不发事件（一个标量都不动）——
 *   与 v1 applyMoodEvent「level=0 三标量不动、lastMoodEvent 不置位」同族纪律。
 *
 * 隐私：样值全合成、随仓公开，无真昵称/QQ 形号码/聊天原文（share-check 七查口径）。
 */

import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs'
import { SPROUT_MOOD, clamp } from './body-v2.mjs'

// ────────────────────────── 接线开关（cfg.v2.enabled，默认 false——本批不翻牌） ──────────────────────────

export const V2_SWITCH_DEFAULT = false

/**
 * resolveV2Switch(cfgRaw) → boolean：读接线开关，缺省/坏形一律 false（本批默认 off，部署日才翻牌）。
 * 两种入参形状都认（读法等价）：
 *   ① 原始 config 形：读 cfg.v2.enabled（§9.4——cfg.v2 子对象是唯一的 v2 过程参数通道）；
 *   ② mergeV2Cfg 出口形：cfg.v2.* 已平到顶层（出口无 v2 子对象）→ 读顶层 enabled
 *      （v1 config 无 enabled 键，不歧义；K-1 消化面不产它）。
 * 只有 === true 才翻牌（'yes'/1 等真值不算——开关是布尔拍板，不是真值戏法）。
 */
export function resolveV2Switch(cfgRaw) {
  if (!cfgRaw || typeof cfgRaw !== 'object' || Array.isArray(cfgRaw)) return false
  const v2 = cfgRaw.v2 && typeof cfgRaw.v2 === 'object' && !Array.isArray(cfgRaw.v2) ? cfgRaw.v2 : null
  if (v2) return v2.enabled === true
  return cfgRaw.enabled === true
}

// ────────────────────────── Q7 强度门槛（适配器侧第一道闸） ──────────────────────────

export const SPROUT_LEVEL_GATE = 0.6 // Q7 拍板：sprout tense/restless 需 level≥0.6 才进 anger
export const ANGER_AXIS_DOMINANTS = ['tense', 'restless'] // §6 行五的分向轴面

const KNOWN_DOMINANT = new Set(Object.keys(SPROUT_MOOD)) // 七情绪枚举（core/emotion.js L19–27 同面）

// ────────────────────────── 行 → 核事件（归一化） ──────────────────────────

/** 时刻换轴：ms 数直收；ISO 串 Date.parse；认不出 → undefined（不造时刻、不谎报） */
function msOf(at) {
  if (typeof at === 'number') return Number.isFinite(at) && at > 0 ? at : undefined
  if (typeof at === 'string' && at.trim()) {
    const t = Date.parse(at)
    return Number.isFinite(t) ? t : undefined
  }
  return undefined
}

/**
 * sproutRowToEvent(row) —— 单行归一（测试友好；readSproutEvents 逐行调用）。
 * 返回 null = 该行不发事件（comment/未知 kind、幻影行、Q7 低强度紧张行——游标照进）。
 */
export function sproutRowToEvent(row, opts = {}) {
  if (!row || typeof row !== 'object') return null
  const kind = String(row.kind ?? '')
  const atMs = msOf(row.at)
  if (kind === 'sprout') {
    const detail = row.detail && typeof row.detail === 'object' ? row.detail : null
    const dominant = String(detail?.dominant ?? '')
    const level = clamp(Number(detail?.level) || 0, 0, 1)
    // 幻影防（R1C-17 同族）：dominant 不认识 / level 缺失或 ≤0 的行不发事件
    if (!KNOWN_DOMINANT.has(dominant) || !(level > 0)) return null
    // Q7 第一道闸：tense/restless 且 level < 0.6 整行过滤（核 levelGate 兜底第二道）
    const gate = Number.isFinite(Number(opts.levelGate)) ? Number(opts.levelGate) : SPROUT_LEVEL_GATE
    if (ANGER_AXIS_DOMINANTS.includes(dominant) && level < gate) return null
    return { t: 'sprout', atMs, dominant, level }
  }
  if (kind === 'praise' || kind === 'insult' || kind === 'sad') {
    // v1 兼容面直通（§5.2：外部手写行；行常不带 at → atMs 缺省不造）
    return atMs === undefined ? { t: kind } : { t: kind, atMs }
  }
  return null // comment（v1 classify 文本分类不进 v2 桥）/ 未知 kind：不发事件
}

// ────────────────────────── 字节游标增量读（fast.cursor 同款纪律） ──────────────────────────

/** 游标归一：{offset, copied, at}；坏形/负数兜 0（游标文件坏 = 从头重读，宁重放不丢行） */
function normCursor(state) {
  const s = state && typeof state === 'object' ? state : {}
  const offset = Math.max(0, Math.floor(Number(s.offset) || 0))
  const copied = Math.max(0, Math.floor(Number(s.copied) || 0))
  const at = Number.isFinite(Number(s.at)) ? Number(s.at) : 0
  return { offset, copied, at }
}

/**
 * readSproutEvents(moodFile, cursorState, opts?) —— 字节游标读 mood-events.jsonl 的增量行并归一化。
 *
 * 返回：
 *   events  核事件数组（文件序；sprout 经 Q7 闸与幻影防，praise/insult/sad 直通）
 *   cursor  { offset, copied, at }——调用方随 state 落盘即断点续读（崩溃重启从盘上继续，不重放旧账）
 *   reset   源被截断/重写（size < offset）→ 本拍从头重读；reset 拍游标照落新尾（R1A-03 同款）
 *   blocked 文件在但读不动（stat/open/read 炸、路径是目录）——调用方挂校准旗，不许无脑拨 0（R1C-03）
 *   exists  文件在不在（false = 合法空，游标原地）
 *   skipped 坏行计数（坏行跳过不算崩）
 *   pending 末尾有撕裂半行（本拍没吃，下拍续读）
 *
 * opts：{ nowMs?（游标 at 戳，时刻一律入参——本模块自身零 Date.now）, levelGate?（Q7 闸值覆盖） }
 */
export function readSproutEvents(moodFile, cursorState, opts = {}) {
  const cur = normCursor(cursorState)
  const nowMs = Number(opts.nowMs)
  const stampAt = Number.isFinite(nowMs) ? nowMs : 0

  let stat = null
  try {
    stat = statSync(moodFile)
  } catch {
    stat = null
  }
  if (!stat) {
    const blocked = (() => {
      try {
        return existsSync(moodFile)
      } catch {
        return false
      }
    })()
    // 文件不在 = 合法空（游标原地）；在但 stat 都动不了 = blocked（R1C-03：挂旗，不许拨 0）
    return { events: [], cursor: cur, reset: false, blocked, exists: false, skipped: 0, pending: false }
  }
  if (!stat.isFile()) {
    // 目录形等非文件路径：读不动 = blocked（游标原地）
    return { events: [], cursor: cur, reset: false, blocked: true, exists: true, skipped: 0, pending: false }
  }

  let offset = cur.offset
  let reset = false
  if (offset > stat.size) {
    // 截断/换文件（R1A-03 同款）：从头重读，reset 标出
    offset = 0
    reset = true
  }
  if (stat.size <= offset) {
    return { events: [], cursor: { ...cur, at: stampAt }, reset, blocked: false, exists: true, skipped: 0, pending: false }
  }

  let text = null
  try {
    const fd = openSync(moodFile, 'r')
    try {
      const len = stat.size - offset
      const buf = Buffer.alloc(len)
      const n = readSync(fd, buf, 0, len, offset)
      text = buf.toString('utf8', 0, n)
      // 撕裂判定要按字节：UTF-8 多字节行里找最后一个换行字节（0x0a），字符串下标 ≠ 字节偏移
      let lastNl = -1
      for (let i = n - 1; i >= 0; i--) {
        if (buf[i] === 0x0a) {
          lastNl = i
          break
        }
      }
      if (lastNl < 0) {
        // 没有完整行（整段都是没写完的尾巴）：一拍都不吃，游标原地等下次
        return { events: [], cursor: { ...cur, at: stampAt }, reset, blocked: false, exists: true, skipped: 0, pending: true }
      }
      let bodyText = buf.toString('utf8', 0, lastNl)
      if (offset === 0 && bodyText.charCodeAt(0) === 0xfeff) bodyText = bodyText.slice(1) // BOM 只在文件头（R1A-12 同款）
      const events = []
      let skipped = 0
      let lines = 0
      for (const line of bodyText.split('\n')) {
        if (!line.trim()) continue
        lines++
        let row = null
        try {
          row = JSON.parse(line)
        } catch {
          skipped++ // 坏行跳过不算崩，字节照吃、游标照进（与全量路同口径）
          continue
        }
        const ev = sproutRowToEvent(row, opts)
        if (ev) events.push(ev)
      }
      const next = offset + lastNl + 1 // 只进到最后一个换行字节之后（半行留在原地等下次）
      const cursor = { offset: next, copied: cur.copied + lines, at: stampAt }
      return {
        events,
        cursor,
        reset,
        blocked: false,
        exists: true,
        skipped,
        pending: lastNl < n - 1,
      }
    } finally {
      closeSync(fd)
    }
  } catch {
    // 打开/读失败：文件在但读不动 = blocked，游标原地（不越位，不丢行）
    return { events: [], cursor: cur, reset, blocked: true, exists: true, skipped: 0, pending: false }
  }
}

// ────────────────────────── 多路事件时序合并（部署日拼接用） ──────────────────────────

/**
 * mergeEventsByTime(streams) —— sprout 流与本地现算事件（meal/topup/missed/silence/activity）按时序合并。
 * 稳定排序：atMs 升序，同刻按「先给的流在前、流内原序在后」；无 atMs/atMs 非数的事件（本地现算形）
 * 排在本拍末尾——核的消费序=数组序（§8.2），事件序进重放四元组（§8.5），部署日用本函数定序即重放自洽。
 * 纯函数：不改入参数组。
 */
export function mergeEventsByTime(streams) {
  const list = Array.isArray(streams) ? streams : [streams]
  const tagged = []
  for (let s = 0; s < list.length; s++) {
    const stream = Array.isArray(list[s]) ? list[s] : []
    for (let w = 0; w < stream.length; w++) {
      const ev = stream[w]
      const a = ev && typeof ev === 'object' ? ev.atMs : undefined
      const at = Number.isFinite(Number(a)) ? Number(a) : Infinity
      tagged.push({ ev, at, s, w })
    }
  }
  tagged.sort((x, y) => x.at - y.at || x.s - y.s || x.w - y.w)
  return tagged.map((x) => x.ev)
}
