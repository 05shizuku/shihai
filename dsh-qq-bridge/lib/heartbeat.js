/**
 * 心跳（v0.8.3）——「我还活着」的活体证据。
 *
 * 桥平时只在有消息时才写日志，安静的时候没法判断它是活着还是死了。
 * 所以每分钟往 <homeDir>/heartbeat.json 写一次：时间戳 + 版本 + 活了多久 + 队列里几条。
 * 谁都可以读它：selfcheck.mjs 会读、看门狗常驻也可以读（将来「我哑了替我喊一声」就靠它）。
 *
 * 纯逻辑，零依赖，方便单测。
 */

import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'

/** 多久写一次 */
export const HEARTBEAT_INTERVAL_MS = 60 * 1000
/** 超过这么久没写，就当它哑了（默认 3 分钟 = 三次没写） */
export const HEARTBEAT_STALE_MS = 3 * 60 * 1000

/** 攒一条心跳内容（数字都收成有限数，坏值给 0 / null）。
 *  silentMs —— 多久没收到任何 WS 消息了（null = 未知）；lastEventAt —— 最后一条 WS 事件的时刻。
 *  （2026-11-15 补的：原来心跳只说「进程活着」，半开连接哑掉时看门狗分不清
 *  「没事干」和「哑了」—— 现在把 WS 活性和静默时长一起记进去。） */
export function heartbeatInfo({ version = '', startedAt = 0, now = Date.now(), pending = 0, primedWaiting = 0, ws = null, silentMs = null, lastEventAt = 0 } = {}) {
  const t = Number(now)
  const s = Number(startedAt)
  return {
    at: Number.isFinite(t) ? t : 0,
    iso: new Date(Number.isFinite(t) ? t : 0).toISOString(),
    version: String(version ?? ''),
    uptimeMs: Number.isFinite(t) && Number.isFinite(s) ? Math.max(0, t - s) : 0,
    pending: Math.max(0, Math.floor(Number(pending) || 0)),
    /** [v0.11.1] 已认下我们的递话、却还没被任何一轮领走的挂起数——
     *  这个数一直 > 0 就是有话被静默吞了（2026-12-09/10 连丢四条的哨兵）。 */
    primedWaiting: Math.max(0, Math.floor(Number(primedWaiting) || 0)),
    ws: ws === null || ws === undefined ? null : Boolean(ws),
    silentMs: silentMs == null ? null : Math.max(0, Math.floor(Number(silentMs) || 0)),
    lastEventAt: Math.max(0, Math.floor(Number(lastEventAt) || 0)),
  }
}

/**
 * 挂起滞留看门狗（v0.12.3，根因报告 report-settlement-gap.md 建议①）：
 * 「已认下我们的递话（primedAt 有值）却还没被任何一轮领走」的挂起滞留超过
 * thresholdMs = 宿主那边回合链断了（模型切换/事件断流），回话注定静默丢 ——
 * 2026-12-11 晚实锤：挂起滞留 9 小时、桥零感知零告警。心跳每分钟调一次，
 * 把「静默丢」变成「看得见的丢」。
 * 纯函数：items 给 pending.json 的 items（或 PendingReplies.entries()），
 * 判定口径与 heartbeatInfo 的 primedWaiting / PendingReplies.primedWaitingCount 一致
 *（turn === null 且 primedAt 有限数）。
 */
export function stallAlertInfo({ items = [], now = Date.now(), thresholdMs = 30 * 60 * 1000 } = {}) {
  const list = Array.isArray(items) ? items : []
  // R13-E9（2026-12-15 现场实证）：群流知悉件（meta.groupFlow）不进「回话滞留」告警口径——
  // 群流是「看见不等于要回应」的输入件，没有「要回的话」可丢；滞留的代价是知悉缺失，
  // 不是回话静默丢。实锤：一条群流挂起滞留 20 小时、ERROR 每分钟刷屏（bridge.log 轮转
  // 被挤占），而它连 v0.13.0 侧门-only 下都无可结算的输出。回话滞留告警只看真回话件。
  const primed = list.filter((it) => it && it.turn === null && Number.isFinite(it.primedAt) && it.meta?.groupFlow !== true)
  let oldest = Infinity
  for (const it of primed) {
    if (it.primedAt < oldest) oldest = it.primedAt
  }
  const at = Number(now)
  const stalledMs = Number.isFinite(oldest) ? Math.max(0, (Number.isFinite(at) ? at : Date.now()) - oldest) : 0
  const win = Math.max(1, Math.floor(Number(thresholdMs) || 30 * 60 * 1000))
  return {
    /** 滞留挂起条数（= primedWaiting，群流知悉件不计） */
    count: primed.length,
    /** 最老一条的 primedAt（无滞留 = null） */
    oldestAt: Number.isFinite(oldest) ? oldest : null,
    stalledMs,
    minutes: Math.floor(stalledMs / 60000),
    shouldAlert: primed.length > 0 && stalledMs > win,
  }
}

/** 原子写：先写 .tmp 再改名，读到一半的坏文件不会出现 */
export function writeHeartbeat(file, info) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp` // tmp 带 pid+时刻（批 D5）：双实例窗口不再互踩
  const fd = openSync(tmp, 'w')
  try {
    writeSync(fd, Buffer.from(`${JSON.stringify(info)}\n`, 'utf8'))
    try {
      fsyncSync(fd)
    } catch {
      /* 个别文件系统不支持对文件 fsync —— 内容已写，rename 照走（批 D5 对齐 protocol） */
    }
  } finally {
    closeSync(fd)
  }
  renameSync(tmp, file)
  return info
}

/** 读一条心跳；读不出 / 坏 JSON → null */
export function readHeartbeat(file) {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8'))
    // 数组也是 object，但心跳必须是一条记录 —— 数组当坏文件
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null
  } catch {
    return null
  }
}

/** 心跳多旧（毫秒）；没有 / 坏 → Infinity */
export function heartbeatAgeMs(file, now = Date.now()) {
  const hb = readHeartbeat(file)
  if (!hb || !Number.isFinite(hb.at)) return Infinity
  return Math.max(0, Number(now) - Number(hb.at))
}

/** 一句判断：还活着吗（alive / ageMs / why），给人看的 why 用中文 */
export function heartbeatVerdict(file, { now = Date.now(), staleMs = HEARTBEAT_STALE_MS } = {}) {
  const ageMs = heartbeatAgeMs(file, now)
  if (ageMs === Infinity) return { alive: false, ageMs: Infinity, why: '没有心跳（桥从来没写过，或者文件坏了）' }
  if (ageMs <= staleMs) return { alive: true, ageMs, why: `心跳新鲜（${Math.round(ageMs / 1000)} 秒前）` }
  return { alive: false, ageMs, why: `心跳停了：最后一下在 ${Math.round(ageMs / 1000)} 秒前` }
}
