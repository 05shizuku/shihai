/**
 * lib/workbatch.js —— 工作批次判定（工作收尾例外，2026-12-19 猫猫拍板的主动性修复之一）。
 *
 * 诊断（主动性修复批次）：check-in 的安静门把「他在忙」当成「别打扰」，越忙越沉默——
 * 他在 QQ 桥这边连轴递话两小时，reach 那边的安静门全程拦截，空手回合一次也来不了。
 * 悖论修法：工作批次结束时无视安静门强制来一条打卡。
 *
 * 分工（跨插件，文件握手）：桥只管观测——目标会话连续活跃（递话成功）超过
 * workBatchMinHours 小时、然后安静 workBatchIdleMinutes 分钟（5–10 分钟窗口内抓住，
 * 桥每分钟一拍，5 拍机会）、且没有没人认领的挂起（话都回完了才叫收尾），
 * 判「工作批次结束」→ 往 <DSH_HOME>/.dsh-reach/force-checkin.json 落
 * { at, reason: '工作批次结束' }；reach 下拍看到 30 分钟内的新鲜旗标，
 * 无视安静门强制来一条空手回合，然后删旗标。桥不递话、不猜她要说什么。
 *
 * 4 小时一顶帽：同一批收尾最多提醒一次（防刷）。账全在内存（重启清零——
 * 顶多重启后多提醒一次，无害；设计原话「内存变量即可」）。
 *
 * 纯逻辑，零依赖，方便单测；fs 落盘在 index.js 的接线层。
 */

/** 旗标写入的冷却：4 小时窗口内最多写一次（防刷） */
export const WORKBATCH_FLAG_WRITE_COOLDOWN_MS = 4 * 60 * 60 * 1000
/** 安静窗口上限：最后活动距今超过 idle+5min = 窗过了（宁可不补写，批次结束早已过期） */
export const WORKBATCH_QUIET_WINDOW_MS = 5 * 60 * 1000

/**
 * 三旋钮洗一遍（坏值回落默认档，越界按边界收）：
 *   workBatchDetectEnabled（默认开，显式 false 才关）；
 *   workBatchMinHours（默认 2，0.1–24）；workBatchIdleMinutes（默认 5，1–60）。
 */
export function workBatchCfgOf(cfg = {}) {
  const enabled = cfg?.workBatchDetectEnabled !== false
  const rawH = Number(cfg?.workBatchMinHours)
  const minHours = Number.isFinite(rawH) && rawH > 0 ? Math.min(24, Math.max(0.1, rawH)) : 2
  const rawIdle = Number(cfg?.workBatchIdleMinutes)
  const idleMinutes = Number.isFinite(rawIdle) ? Math.min(60, Math.max(1, Math.floor(rawIdle))) : 5
  return { enabled, minHours, idleMinutes, idleMs: idleMinutes * 60_000 }
}

/**
 * 每次递话成功记一笔（createBridge 的 noteDelivered 调；state 调用方持有，内存即可）。
 * 长间隔（≥ 安静阈值）之后的第一次递话 = 新批次开始；批内递话只推 lastActivityAt。
 * 判定只用批内账：span = lastActivityAt - batchStartedAt。
 */
export function noteWorkBatchDelivery(state, now = Date.now(), cfg = {}) {
  const c = workBatchCfgOf(cfg)
  const t = Number(now) || Date.now()
  const prev = Number(state?.lastActivityAt) || 0
  if (!prev || t - prev >= c.idleMs) state.batchStartedAt = t // 隔了 ≥ idle 才来 = 上一批早断了，开新批
  state.lastActivityAt = t
  return state
}

/**
 * 工作批次结束判定（纯函数）。
 * state：{ batchStartedAt, lastActivityAt, lastFlagWriteAt }（调用方持有的内存账）；
 * unclaimed：还没被任何一轮认领且没过期的挂起数（pending.unclaimedCount）。
 * 全过才 fire：开关开着 → 有活跃账 → 无挂起未认领 → 安静 idle–idle+5 分钟 →
 * 批内连续活跃 ≥ minHours → 4 小时帽外。返回 { fire: true, reason, spanMs, quietMs } 或 { fire: false, why }。
 */
export function workBatchVerdict(state, now = Date.now(), cfg = {}, unclaimed = 0) {
  const c = workBatchCfgOf(cfg)
  const t = Number(now) || Date.now()
  const no = (why) => ({ fire: false, why })
  if (!c.enabled) return no('开关关着（workBatchDetectEnabled=false）')
  const last = Number(state?.lastActivityAt) || 0
  if (!last) return no('还没有递话账（窗口期内没有递话成功过）')
  const hanging = Math.max(0, Math.floor(Number(unclaimed) || 0))
  if (hanging > 0) return no(`还有 ${hanging} 条挂起没人认领（话没回完不叫收尾）`)
  const quiet = t - last
  if (quiet < c.idleMs) return no(`才安静 ${Math.round(quiet / 60000)} 分钟（< ${c.idleMinutes}）`)
  if (quiet > c.idleMs + WORKBATCH_QUIET_WINDOW_MS) return no(`安静 ${Math.round(quiet / 60000)} 分钟，抓取窗（${c.idleMinutes}–${c.idleMinutes + 5} 分钟）已过`)
  const span = last - (Number(state?.batchStartedAt) || last)
  if (span < c.minHours * 3600_000) return no(`批次才 ${(Math.round((span / 3600_000) * 10) / 10).toFixed(1)} 小时（< ${c.minHours}）`)
  const lastWrite = Number(state?.lastFlagWriteAt) || 0
  if (lastWrite && t - lastWrite < WORKBATCH_FLAG_WRITE_COOLDOWN_MS) return no('4 小时帽内（这批收尾已经提醒过一次）')
  return { fire: true, reason: '工作批次结束', spanMs: span, quietMs: quiet }
}

/** force-checkin.json 的一行（reach 侧 parseForceCheckIn 认这个形状） */
export function makeForceCheckinRow(now = Date.now(), reason = '工作批次结束') {
  return { at: Number(now) || Date.now(), reason: String(reason || '工作批次结束') }
}
