/**
 * shaping.js —— 重大变故与冷静期（生命内核四期 G3，2026-12-19 任务书；设计稿 §四·2「成熟后怎么才会变」）。
 *
 * 定型期平时锁死，只有重大变故才临时撬开「重塑窗口」。窗口的钥匙有三条标准，本模块实现前两条
 * （条件③「现实格局真变了」是语义判断，留给她自己拍板，不上机器）：
 *   ① 瞬时破极且久久散不掉：单次事件把通道打穿极限红区（读数过破极线），超过观察窗（12 小时）
 *      仍未回落到未平线以下 → 触发；
 *   ② 核心柱子被反复撞碎：同一通道在大冲击滚动窗（14 天）内被 ≥3 次大冲击接连推翻 → 触发。
 * 撬开窗口后守两条规矩（设计稿原文）：
 *   · 局部松动，不全盘洗脑：哪块受冲击只松动相关维度（只动触发通道的基线，一步一挪）；
 *   · 冷静期延迟结算：绝不在气头上当场改本性——触发先记台账（shape.pending），冷静期到点且
 *     情绪已回落（读数低于触发时读数的七成）才结算基线松动；未回落就再等一程。
 *
 * 台账（state.shape，字段在 body-v2.mjs defaultStateV2/migrate 备好）：
 *   · bigShots：大冲击滚动环——通道单次冲击（eventShocks 落点，绝对值）≥大冲击线才记，
 *     超 14 天滚动窗的老条目清掉（环有界，normShape 上限 128 兜底）；
 *   · watch：破极观察档案——冲击后通道读数 ≥建档线时建立（peak 记当时读数）；detectBreak
 *     在观察窗满时判定：峰值过破极线且当前读数仍在未平线以上 → 触发条件①并出档；
 *     峰值没过破极线、或已回落 → 解除观察出档（观察是暂挂，不是永久嫌疑）；
 *   · pending：待结算的冷静期——{at, reason, channel, magnitude, atReading, cooldownUntil}，
 *     reason 字面 '①破极12h未平' | '②柱子三撞'（台账标识，任务书原文；注入/日志文案另写零数字版）。
 *
 * 冷静期时长按 magnitude 分档（初始拍板，注释即规格）：12–20 点 → 24h、20–35 → 48h、>35 → 72h。
 *   条件①的 magnitude = 破极峰值 − 通道有效基线（chBase 优先，出厂基线兜底）——G2 基线漂移
 *   把基线抬得越高，同样的破极超量越小，冷静期越短（护栏自洽：基线已漂过的通道不必重罚）。
 *   条件②的 magnitude = 触发窗内该通道大冲击量之和（三撞之和，创伤累计）。
 *
 * 结算的基线松动：chBase[channel] 朝当前读数方向移一步（SETTLE_STEP），clamp 健康护栏带
 * （出厂基线 ±HEALTHY_BAND ∩ [0,100]）——「所有阈值漂移都有健康上下限（生理护栏），
 * 保证千人千面但不会长疯、长坏」（设计稿 §四·1）。
 *
 * 文案零数字硬线：本模块产出的日志文案零阿拉伯数字（钉在 test/shaping.test.mjs）；数字硬线
 * 只住下面的逻辑常量。纯函数、无文件、不读钟（时刻一律入参 nowMs）；import 面只认 body-v2.mjs
 * 的 DEFAULTS_V2（eventShocks 缺省与通道出厂基线从这里取；先例 = growth.mjs import DEFAULTS_V2；
 * body-v2 核内零 import 纪律 C0-8 不受影响——import 的方向是本模块 → 核，核不知道本模块存在）。
 */

import { DEFAULTS_V2 } from './body-v2.mjs'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

// ── 数字硬线（初始拍板可调；只住这一处，测试对表钉死） ──

/** 大冲击记录线（点）：通道单次冲击绝对值达到才算一次「大冲击」记进 bigShots */
export const BIG_SHOT_MIN = 12
/** 破极观察建档线（读数）：冲击后通道读数达到就建 watch 档（比破极线略宽——先观察再定罪） */
export const WATCH_LINE = 85
/** 破极线（读数）：watch 峰值真过这条才算「打穿极限红区」 */
export const BREAK_LINE = 90
/** 久久未平线（读数）：观察窗满时读数仍在这条以上 = 没散掉 */
export const STILL_LINE = 70
/** 观察窗（毫秒）：破极后要等这么久还平不下来，才算「久久散不掉」（条件①的「12 小时」） */
export const BREAK_WINDOW_MS = 12 * HOUR_MS
/** 大冲击滚动窗（毫秒）：条件②数的是这个窗内的撞（「2~4 周内被真实事件连续推翻」取下限 14 天） */
export const BIG_SHOT_WINDOW_MS = 14 * DAY_MS
/** 柱子三撞（次）：窗内大冲击达到这次数触发条件②（设计稿「连续推翻 3~5 次」取下限 3） */
export const TRIPLE_HIT_MIN = 3
/** 基线松动步长（点）：冷静期结算一次挪一步（局部松动，不全盘洗脑） */
export const SETTLE_STEP = 2
/** 健康护栏带（点）：基线漂移离出厂基线最远这么远（生理护栏，不长疯长坏） */
export const HEALTHY_BAND = 20
/** 未回落续期（毫秒）：冷静期到点情绪还没回落 → 再等这么久 */
export const COOLDOWN_EXTEND_MS = 24 * HOUR_MS
/** 回落判据：结算时通道读数低于触发时读数的这个比例才算「已回落」（设计稿「情绪稍微回落」的量化） */
export const SETTLE_FALLBACK_RATIO = 0.7

/** 冷静期时长分档（小时）：magnitude 12–20 → 24、20–35 → 48、>35 → 72（边界含上沿；坏形兜 24） */
export function cooldownHoursOf(magnitude) {
  const m = Number(magnitude)
  if (!Number.isFinite(m)) return 24
  if (m > 35) return 72
  if (m > 20) return 48
  return 24
}

// ── 小工具（纯） ──

const clampCh = (v) => {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return n < 0 ? 0 : n > 100 ? 100 : n
}

/** shape 台账入读兜底：缺键/坏形整面回空台账（不炸不猜，与 body-v2 normShape 同分寸） */
function normShapeLocal(raw) {
  const arr = (v) => (Array.isArray(v) ? v.filter((e) => e && typeof e === 'object') : [])
  const s = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  return { pending: arr(s.pending), watch: arr(s.watch), bigShots: arr(s.bigShots) }
}

/** 通道出厂基线表（DEFAULTS_V2.emotion.channels 的 baseline 投影；坏形给空表） */
export function factoryBaselines(channelsCfg) {
  const src = channelsCfg && typeof channelsCfg === 'object' ? channelsCfg : DEFAULTS_V2.emotion?.channels
  const out = {}
  if (src && typeof src === 'object' && !Array.isArray(src)) {
    for (const [k, v] of Object.entries(src)) {
      const b = Number(v && typeof v === 'object' ? v.baseline : v)
      if (Number.isFinite(b)) out[k] = clampCh(b)
    }
  }
  return out
}

/** 通道有效基线：state.chBase 漂移值优先，出厂基线兜底，都缺 → 中性半程 */
export function baselineOf(state, channel, channelsCfg) {
  const cb = state?.chBase
  if (cb && typeof cb === 'object' && !Array.isArray(cb)) {
    const v = Number(cb[channel])
    if (Number.isFinite(v)) return clampCh(v)
  }
  const fb = factoryBaselines(channelsCfg)[channel]
  return Number.isFinite(fb) ? fb : 50
}

/** 健康护栏带：出厂基线 ±HEALTHY_BAND，再 ∩ [0,100] */
export function healthyRangeOf(channel, channelsCfg) {
  const b = factoryBaselines(channelsCfg)[channel]
  const base = Number.isFinite(b) ? b : 50
  return [Math.max(0, base - HEALTHY_BAND), Math.min(100, base + HEALTHY_BAND)]
}

/** eventShocks 映射：入参给了就用（cfg 深合并覆盖面），缺省落 DEFAULTS_V2（坏形回空表 = 永不触发） */
function resolveShocksMap(shocksMap) {
  if (shocksMap && typeof shocksMap === 'object' && !Array.isArray(shocksMap)) return shocksMap
  const d = DEFAULTS_V2.emotion?.eventShocks
  return d && typeof d === 'object' && !Array.isArray(d) ? d : {}
}

/** 事件的冲击落点：sprout 按 dominant 细分并乘 level（对齐核内 channelShock 的 mul 语义） */
function shockDefFor(shocks, event) {
  const t = String(event.t || '')
  if (t === 'sprout') {
    const level = Number(event.level)
    const mul = Number.isFinite(level) ? Math.min(Math.max(level, 0), 1) : 0
    const def = shocks.sprout?.[String(event.dominant || '')]
    return def && typeof def === 'object' ? { def, mul } : null
  }
  const def = shocks[t]
  return def && typeof def === 'object' ? { def, mul: 1 } : null
}

// ── observeShocks：情绪事件过一遍，冲击落点记账（条件②的账 + 破极观察档案） ──

/**
 * observeShocks(state, event, nowMs, shocksMap?) → { state, bigShotCount, watchAdded, triggered }
 *
 * 调用时机：情绪事件喂核之后（拍后 state.channels 已含全部冲击增量——「冲击后读数」取拍后
 * 快照；同拍多条事件时读数互相含对方的增量，拍距五分钟量级下误差可接受，注释即规格）。
 *
 * 返回新 state（浅拷贝 + shape 新面）；watchAdded 是本事件新建观察档的通道数组（接线打日志用）；
 * 触发条件②时 triggered 带上通道与 magnitude 供接线打日志；触发即消费：该通道窗内 bigShots
 * 条目清空（账已转成 pending，不清会重复触发）。
 */
export function observeShocks(state, event, nowMs, shocksMap) {
  if (!state || typeof state !== 'object' || !event || typeof event !== 'object') {
    return { state, bigShotCount: 0, watchAdded: [], triggered: [] }
  }
  const shocks = resolveShocksMap(shocksMap)
  const shape = normShapeLocal(state.shape)
  const now = Number(nowMs)
  const hit = shockDefFor(shocks, event)
  let bigShotCount = 0
  const watchAdded = []
  const triggered = []
  if (hit && Number.isFinite(now) && now > 0) {
    const touched = new Map() // channel → 本事件冲击量（绝对值）
    for (const [ch, raw] of Object.entries(hit.def)) {
      const scaled = Number(raw) * hit.mul
      if (!Number.isFinite(scaled) || scaled === 0) continue
      touched.set(ch, Math.abs(scaled))
    }
    if (touched.size) {
      // 大冲击滚动环：先清窗（超 14 天的条目出环），再记账
      const windowFloor = now - BIG_SHOT_WINDOW_MS
      shape.bigShots = shape.bigShots.filter((b) => Number(b.atMs) >= windowFloor)
      const pendingByChannel = new Map()
      for (const p of shape.pending) {
        if (p.reason === '②柱子三撞') pendingByChannel.set(String(p.channel || ''), true)
      }
      for (const [ch, amount] of touched) {
        if (amount >= BIG_SHOT_MIN) {
          shape.bigShots.push({ atMs: now, channel: ch, magnitude: Math.round(amount * 100) / 100, t: String(event.t || '') })
          bigShotCount += 1
        }
        // 破极观察建档：冲击后读数（拍后快照）过建档线 → 建档/续档（peak 取大、atMs 取新）
        const reading = clampCh(state.channels?.[ch])
        if (reading >= WATCH_LINE) {
          const existing = shape.watch.find((w) => String(w.channel || '') === ch)
          if (existing) {
            existing.peak = Math.max(Number(existing.peak) || 0, reading)
            existing.atMs = Math.max(Number(existing.atMs) || 0, now)
          } else {
            shape.watch.push({ channel: ch, atMs: now, peak: reading })
            watchAdded.push(ch)
          }
        }
      }
      // 条件②：同一通道窗内大冲击 ≥三撞 → 触发（触发即消费该通道的环，账转 pending）
      const byChannel = new Map()
      for (const b of shape.bigShots) {
        const ch = String(b.channel || '')
        if (!byChannel.has(ch)) byChannel.set(ch, [])
        byChannel.get(ch).push(b)
      }
      for (const [ch, list] of byChannel) {
        if (list.length < TRIPLE_HIT_MIN || pendingByChannel.has(ch)) continue
        const magnitude = Math.round(list.reduce((sum, b) => sum + (Number(b.magnitude) || 0), 0) * 100) / 100
        const reading = clampCh(state.channels?.[ch])
        const until = now + cooldownHoursOf(magnitude) * HOUR_MS
        shape.pending.push({ at: now, reason: '②柱子三撞', channel: ch, magnitude, atReading: reading, cooldownUntil: until })
        triggered.push({ channel: ch, magnitude, reason: '②柱子三撞' })
        shape.bigShots = shape.bigShots.filter((b) => String(b.channel || '') !== ch)
      }
    }
  }
  return { state: { ...state, shape }, bigShotCount, watchAdded, triggered }
}

// ── detectBreak：破极观察窗满判定（条件①） ──

/**
 * detectBreak(state, nowMs) → { state, triggered }
 * 扫 watch：建档满观察窗（12 小时）的条目——峰值过破极线且当前读数仍在未平线以上 → 触发条件①
 * （进 pending，冷静期按「峰值 − 有效基线」的超量分档）；峰值没过破极线、或已回落 → 解除观察。
 * 判定过的条目一律出档（观察不是永久嫌疑）。
 */
export function detectBreak(state, nowMs) {
  if (!state || typeof state !== 'object') return { state, triggered: [] }
  const shape = normShapeLocal(state.shape)
  const now = Number(nowMs)
  const triggered = []
  if (!Number.isFinite(now) || now <= 0) return { state, triggered }
  const keep = []
  for (const w of shape.watch) {
    const ch = String(w.channel || '')
    const at = Number(w.atMs)
    if (!(Number.isFinite(at) && at > 0) || now - at < BREAK_WINDOW_MS) {
      keep.push(w)
      continue
    }
    const peak = Number(w.peak)
    const reading = clampCh(state.channels?.[ch])
    if (Number.isFinite(peak) && peak > BREAK_LINE && reading > STILL_LINE) {
      const magnitude = Math.round(Math.max(0, peak - baselineOf(state, ch)) * 100) / 100
      const until = now + cooldownHoursOf(magnitude) * HOUR_MS
      shape.pending.push({ at: now, reason: '①破极12h未平', channel: ch, magnitude, atReading: reading, cooldownUntil: until })
      triggered.push({ channel: ch, magnitude, reason: '①破极12h未平' })
    }
    // 判定过即出档（触发 → pending 接手；未破极/已回落 → 解除观察）
  }
  shape.watch = keep
  return { state: { ...state, shape }, triggered }
}

// ── 冷静期结算：pending 到点，回落了才动基线 ──

/**
 * settlePending(state, nowMs, channelsCfg?) → { state, settled, extended }
 * 扫 pending：没到 cooldownUntil 的留着；到点的——通道读数已回落（< 触发时读数 × 回落比例）
 * → 基线松动（chBase[channel] 朝当前读数方向移一步，clamp 健康护栏带）并移除台账；
 * 未回落 → 续期一程（cooldownUntil 顺延 COOLDOWN_EXTEND_MS），绝不在气头上改本性。
 */
export function settlePending(state, nowMs, channelsCfg) {
  if (!state || typeof state !== 'object') return { state, settled: [], extended: [] }
  const shape = normShapeLocal(state.shape)
  const now = Number(nowMs)
  const settled = []
  const extended = []
  if (!Number.isFinite(now) || now <= 0) return { state, settled, extended }
  const keep = []
  const chBaseOut = state.chBase && typeof state.chBase === 'object' && !Array.isArray(state.chBase) ? { ...state.chBase } : {}
  for (const p of shape.pending) {
    const until = Number(p.cooldownUntil)
    const ch = String(p.channel || '')
    if (!Number.isFinite(until) || now < until || !ch) {
      keep.push(p)
      continue
    }
    const reading = clampCh(state.channels?.[ch])
    const atReading = Number(p.atReading)
    const calmed = Number.isFinite(atReading) && atReading > 0 ? reading < atReading * SETTLE_FALLBACK_RATIO : true
    if (calmed) {
      const base = baselineOf({ chBase: chBaseOut }, ch, channelsCfg)
      const [lo, hi] = healthyRangeOf(ch, channelsCfg)
      const dir = reading > base ? 1 : reading < base ? -1 : 0
      const next = Math.min(Math.max(base + dir * SETTLE_STEP, lo), hi)
      if (dir !== 0) chBaseOut[ch] = Math.round(next * 100) / 100
      settled.push({ channel: ch, from: base, to: dir !== 0 ? Math.round(next * 100) / 100 : base, moved: dir !== 0 })
    } else {
      extended.push({ channel: ch })
      keep.push({ ...p, cooldownUntil: now + COOLDOWN_EXTEND_MS })
    }
  }
  shape.pending = keep
  return { state: { ...state, shape, chBase: chBaseOut }, settled, extended }
}

// ── settleCheck：心跳的单一入口（观察判定 + 冷静期结算，日志文案零阿拉伯数字） ──

/**
 * settleCheck(state, nowMs, channelsCfg?) → { state, logs, breakTriggered, settled, extended }
 * 心跳挂这一个：先判破极观察（条件①），再结算冷静期。logs 是给人读的零数字文案
 * （「重大变故：…进冷静期」「冷静期结算：…基线松动」「冷静期未平：…再等一程」）；
 * 条件②的触发日志在 observeShocks 的接线处打（triggered 随返回值带出）。
 */
export function settleCheck(state, nowMs, channelsCfg) {
  const broken = detectBreak(state, nowMs)
  const done = settlePending(broken.state, nowMs, channelsCfg)
  const logs = []
  for (const tr of broken.triggered) logs.push(`重大变故：${tr.channel} 破极久久未平，进冷静期`)
  for (const s of done.settled) logs.push(s.moved ? `冷静期结算：${s.channel} 基线松动` : `冷静期结算：${s.channel} 基线已在护栏边上，这回不动`)
  for (const e of done.extended) logs.push(`冷静期未平：${e.channel} 再等一程`)
  return { state: done.state, logs, breakTriggered: broken.triggered, settled: done.settled, extended: done.extended }
}
