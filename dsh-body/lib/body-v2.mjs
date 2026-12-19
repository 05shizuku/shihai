/**
 * body-v2.mjs —— 识海身体模型 v2 · 纯逻辑核（身体 v2 · 批 V2-1，2026-11-30 设计、12-01 落核）
 * 落盘标记：重派实例 R2 收口版 + R1 仲裁补（本文件与 test/body-v2.test.mjs 配对；API=tick/DEFAULTS_V2/traitsForDay）。
 * 仲裁补（身体 v2 V2-1，R1 判官复核后落）：① mergeCfg 深合并（浅合并会整替换二级子对象丢 mu/lo/hi）；
 * ② Q5 拍板 spread 全组 ±15%（resilience 0.2→0.15、sociability 0.3→0.15、moodBase 9→6）；
 * ③ snack 档 mood 1→0（承 v1「只喝到点水」）；④ Q9 莫名/空桶加贴地游走上尾并集（字面带在贴地动力学下永哑，
 * 拍板理由「贴地游走的话永远说不出来身体就哑了」）；⑤ baselineOf 探针导出（C0-4 钉用）。
 *
 * 设计稿：docs/身体模型v2-设计稿.md（§3 五驱力过程定义 / §4 性格层 / §5 mood 耦合 /
 * §6 触发表 / §7 词汇生成器 / §8 种子纪律 / §9 纯逻辑核形状 / §10.1 拍板结果）。
 *
 * 形状（§9.1）：
 *   输入  tick(prevState, { nowMs, events, daySeed?, cfg?, tzOffsetMinutes? })
 *   输出  { state, utterances, shocks }
 *   核内零文件、零路径、零 DSH 概念；import 面为空（C0-8）；随机源禁用（见 R-4 钉）——
 *   时刻与随机全部由（日种子 × 事件序 seq）确定性导出（§8）。
 *
 * 重放权威口径（§8.5）＝四元组：状态快照 + 归一事件流 + 日种子 + 拍距。
 * 同一四元组必得逐位相同输出（R-1 钉）；换日种子必得不同曲线（R-2 钉）。
 *
 * 拍板值落点（§10.1，2026-11-30 Amikar 逐题拍板）：
 *   Q1 σ_h=5.0（一阵一阵）· Q2 慢烧慢回 · Q3 不对称韧性：正事件半存期 4.5h（≥4h+）、
 *   负 2.5h（2-3h）· Q4 长沉默文案「有点想她了」· Q5 ±15% 档（各特征区间照 §4.1）·
 *   Q6 状态句日帽 6 · Q7 全开 + 强度门槛（sprout tense/restless 需 level≥0.6 才进 anger）·
 *   Q8 深夜因子要（23:00–01:00 负向 ×1.2）· Q9 认「莫名」。
 *
 * 事件效果半存期的机制载体（Q3 拍板的实现）：事件对 mood 的冲击不直接注入弹簧位置，
 * 而是进 echoPos / echoNeg 两个带符号记忆库（即时全额上抬 + 指数衰减），弹簧只管
 * moodSpring 的自然游走；显示读数 mood = moodSpring + echoPos − echoNeg。
 * 正库半存期 4.5h、负库 2.5h —— 半存期由此成为可精确断言的解析量（R-5 钉）。
 *
 * hunger 昼夜基线（§3.1）按「三餐锚点 + 漏餐手术」构建：吃过的槽出「峰 + 谷」，
 * 没吃且窗已关的槽不出谷、改出继续爬的锚（后续锚整体 +14 抬升）——漏餐后饿意
 * 越过发慌线（70）的物理来源，也是 R-2 钉「饿峰过 70 时刻跨小时档」的机制保证。
 *
 * 长沉默（Q4）：按 §9.3 归一形状由适配层计时、以 {t:'silence'} 事件喂核；核只认事件
 * 并执行日限 2 次 + 文案「有点想她了」。核不读钟、不自算沉默——C0-12 双喂同核的边界。
 *
 * 本批（V2-1）只落核与测试，不接线：dsh-body/index.js（v1 照跑）、core/、commands/、
 * service/*、dsh-remember/* 零触碰；隐私随仓公开，文本零真昵称/号码/聊天原文。
 *
 * R9 身体观察面板（Amikar 设计，2026-12-01）：state 纯追加 histM/histA/histS 三个观察环——
 * mood（显示读数 = 弹簧+echo 的收口口径）/anger/sadness 的同拍采样，与 histH/histE 同拍点、
 * 同环径（32），给观察面「今日曲线」当数据源。观察是纯读数：push 不在随机消费序上（不调
 * drawU/drawXi、不动 seq），五驱力/词汇/钳位路径零触碰——既有钉（53+17+13）与 30 天观测
 * 数字逐位不变（钉在 test/body-v2.test.mjs R9 观察环①–⑤）。
 *
 * R10B-07（R11-G2，P3 量力件）：advance 内每拍重建的静态基线 PCHIP 换用模块单例
 * （ENERGY/ANGER/SADNESS_BASELINE——与贴地上尾判定、C0-4 探针同一实例）。同锚点表同纯函数，
 * 逐位零语义（R-1 重放钉 + 30 天观测报告逐字节把关）；hunger 基线（三餐锚定+漏餐手术）**维持
 * 每拍重建**记因：其锚点表依赖 nowMin（槽 deadline 的漏餐判定逐分钟变形状），缓存键必须含当拍
 * 分钟——每拍新键缓存无收益，按「deadline 已过集」分桶缓存则有形状漂移风险，不划算，不动。
 */

// ────────────────────────────── 基础工具（纯） ──────────────────────────────

export function clamp(v, lo, hi) {
  const n = Number(v)
  if (!Number.isFinite(n)) return lo
  return n < lo ? lo : n > hi ? hi : n
}

/** 注入文本的硬不变量：零阿拉伯数字（C0-10；承 v1 body.js stripDigits 口径，出口统一洗） */
export function stripDigits(s) {
  return String(s ?? '').replace(/[0-9０-９]/g, '')
}

export function hasDigits(s) {
  return /[0-9０-９]/.test(String(s ?? ''))
}

/** 'HH:MM' → 一天内分钟数；宽松版承 v1 body.js parseHHMM（全角冒号认、分钟一位也收） */
export function parseHHMM(s) {
  const m = /^(\d{1,2})\s*[:：]\s*(\d{1,2})$/.exec(String(s ?? '').trim())
  if (!m) return null
  const h = Number(m[1])
  const mi = Number(m[2])
  if (h > 23 || mi > 59) return null
  return h * 60 + mi
}

export const DAY_MS = 24 * 3600 * 1000
export const HOUR_MS = 60 * 60000
const MIN_MS = 60000

const pad2 = (n) => String(n).padStart(2, '0')

function isLeap(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
}

/** 天序数（1970-01-01 = 0，本地纪元日）→ 公历年月日。纯整数循环，不用宿主时区对象。 */
function civilFromDays(z) {
  let y = 1970
  let d = z
  for (;;) {
    const dy = isLeap(y) ? 366 : 365
    if (d >= dy) {
      d -= dy
      y++
    } else if (d < 0) {
      y--
      d += isLeap(y) ? 366 : 365
    } else break
  }
  const ml = [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  let m = 0
  while (m < 12 && d >= ml[m]) {
    d -= ml[m]
    m++
  }
  return { y, m: m + 1, d: d + 1 }
}

function dayKeyFromDays(days, tzMin) {
  const c = civilFromDays(days)
  return `${c.y}-${pad2(c.m)}-${pad2(c.d)}`
}

/** 本地历法视图（tz 固定偏移，东八区 = 480；不用宿主时区，重放跨机器也逐位） */
export function civilOf(ms, tzMin) {
  const total = Number(ms) + Number(tzMin) * MIN_MS
  const days = Math.floor(total / DAY_MS)
  const msDay = total - days * DAY_MS
  const c = civilFromDays(days)
  return {
    y: c.y,
    mo: c.m,
    d: c.d,
    minuteOfDay: Math.floor(msDay / MIN_MS),
    dayKey: dayKeyFromDays(days, tzMin),
  }
}

export function dayKeyFromMs(ms, tzMin) {
  return civilOf(ms, tzMin).dayKey
}

/** [from, to] 里有多少分钟落在睡眠窗内（窗可跨天；承 v1 sleepMinutesBetween 语义，纯化） */
export function sleepMinutesBetween(fromMs, toMs, startMin, endMin, tzMin) {
  if (!(toMs > fromMs) || startMin == null || endMin == null) return 0
  const len = (((endMin - startMin) % 1440) + 1440) % 1440
  if (len === 0) return 0
  let total = 0
  const d0 = Math.floor((fromMs + tzMin * MIN_MS) / DAY_MS)
  for (let dz = d0 - 1; dz <= d0 + 2; dz++) {
    const dayStartUtc = dz * DAY_MS - tzMin * MIN_MS
    const s = dayStartUtc + startMin * MIN_MS
    const e = s + len * MIN_MS
    total += Math.max(0, Math.min(toMs, e) - Math.max(fromMs, s))
  }
  return total / MIN_MS
}

// ────────────────────────────── 种子与随机（§8） ──────────────────────────────

const FNV_OFFSET = 2166136261 // FNV-1a 偏移基数（仓内 share-check 白名单既有形）
const FNV_PRIME = 16777619 // FNV-1a 质数（同上；与 core/emotion.js、lib/fast.js 同族）

function fnvByte(h, b) {
  h ^= b & 255
  return Math.imul(h, FNV_PRIME) >>> 0
}

function mixUint32(h, v) {
  let x = v >>> 0
  for (let i = 0; i < 4; i++) {
    h = fnvByte(h, x & 255)
    x >>>= 8
  }
  return h >>> 0
}

function utf8Bytes(str) {
  const out = []
  for (const ch of String(str)) {
    const cp = ch.codePointAt(0)
    if (cp < 128) out.push(cp)
    else if (cp < 2048) out.push(192 | (cp >> 6), 128 | (cp & 63))
    else if (cp < 65536) out.push(224 | (cp >> 12), 128 | ((cp >> 6) & 63), 128 | (cp & 63))
    else out.push(240 | (cp >> 18), 128 | ((cp >> 12) & 63), 128 | ((cp >> 6) & 63), 128 | (cp & 63))
  }
  return out
}

/** FNV-1a 32 位，逐部分混合（字符串按 UTF-8 字节，数字按 uint32 四字节）；§8.1/§8.3 同族 */
export function fnv1a32(parts) {
  let h = FNV_OFFSET
  for (const p of parts) {
    if (typeof p === 'string') {
      const bs = utf8Bytes(p)
      for (let i = 0; i < bs.length; i++) h = fnvByte(h, bs[i])
    } else {
      h = mixUint32(h, Number(p) || 0)
    }
  }
  return h >>> 0
}

const TWO32 = Math.pow(2, 32)

/** [0,1) 均匀数：hash 再混一轮 salt，(h+0.5)/2^32 落在开区间（Box–Muller 的 ln 安全） */
function unit(hash, salt) {
  return (mixUint32(hash >>> 0, salt) + 0.5) / TWO32
}

function boxMuller(u1, u2) {
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
}

/** 日种子（§8.1）：FNV1a(dayKey ‖ 'dsh-body-v2' ‖ traitsEpoch) → uint32 */
export function daySeedOf(dayKey, traitsEpoch) {
  return fnv1a32([String(dayKey), 'dsh-body-v2', Number(traitsEpoch) || 0])
}

const DRIVE_ID = { hunger: 1, energy: 2, mood: 3, anger: 4, sadness: 5 }
const FEAT_SALT = { appetite: 11, resilience: 13, sociability: 17, sensitivity: 19, moodBase: 23 }
const SALT_EVENT = 7 // §6 事件冲击量程抽签
const SALT_VOCAB = 9 // §7 选句抽签

// ────────────────────────────── 情绪 7 通道（生命内核一期，2026-12-19） ──────────────────────────────
// 设计稿 knowledge/life-kernel-design.md §三：6 个新通道（0–100 连续值）＋既有 energy = 7 通道。
// 与五驱力并行：不替换 mood/anger/sadness，旧驱力保持原样（兼容层）；通道只做「调色盘」的
// 连续底色，事件给增量、时间向各自基线回落（一阶指数，半存期照设计稿快慢档：去甲最快、
// 多巴胺快、皮质醇/内啡肽中速、血清素慢、催产素很慢）。全程无随机、不消费 seq——
// 既有四元组重放与五驱力逐位不变。注意门控本期只留伏笔：通道值落 state 供将来消费，
// 核内不用它做任何决策。中英文映射与翻译在 lib/emotion-palette.mjs（渲染侧）。
export const EMOTION_CHANNELS = ['dopamine', 'norepinephrine', 'cortisol', 'endorphin', 'serotonin', 'oxytocin']
export const EMOTION_CHANNEL_DEFAULTS = {
  dopamine: 45, // 多巴胺 · 兴致/期待/好奇 · 快变快退 · 半存期 25 分钟
  norepinephrine: 30, // 去甲肾上腺素 · 提神/激动/专注 · 最快 · 半存期 8 分钟
  cortisol: 20, // 皮质醇 · 压力/烦躁/委屈 · 中速 · 半存期 90 分钟
  endorphin: 35, // 内啡肽 · 释怀/舒坦 · 中速 · 半存期 50 分钟
  serotonin: 55, // 血清素 · 情绪底盘/安全/笃定 · 慢 · 半存期 18 小时
  oxytocin: 30, // 催产素 · 亲近/信任/依恋 · 很慢 · 半存期 72 小时
}

/** 通道入读归一：缺字段/坏值兜默认基线，超界 clamp 到 0–100（v1 旧状态无 channels 也走这里） */
function normalizeChannels(raw) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const out = {}
  for (const k of EMOTION_CHANNELS) {
    const v = Number(r[k])
    out[k] = r[k] != null && Number.isFinite(v) ? clamp(v, 0, 100) : EMOTION_CHANNEL_DEFAULTS[k]
  }
  return out
}

// ────────────────────────────── 昼夜基线（PCHIP 单调三次插值） ──────────────────────────────

function pchipTangents(xs, ys) {
  const n = xs.length
  const h = new Array(n - 1)
  const dl = new Array(n - 1)
  for (let i = 0; i < n - 1; i++) {
    h[i] = xs[i + 1] - xs[i]
    dl[i] = (ys[i + 1] - ys[i]) / h[i]
  }
  const m = new Array(n)
  m[0] = dl[0]
  m[n - 1] = dl[n - 2]
  for (let i = 1; i < n - 1; i++) {
    if (dl[i - 1] * dl[i] <= 0) m[i] = 0
    else {
      const w1 = 2 * h[i] + h[i - 1]
      const w2 = h[i] + 2 * h[i - 1]
      m[i] = (w1 + w2) / (w1 / dl[i - 1] + w2 / dl[i])
    }
  }
  return m
}

function pchipEval(xs, ys, m, x) {
  const n = xs.length
  if (x <= xs[0]) return ys[0]
  if (x >= xs[n - 1]) return ys[n - 1]
  let i = 0
  while (i < n - 2 && x > xs[i + 1]) i++
  const h = xs[i + 1] - xs[i]
  const t = (x - xs[i]) / h
  const t2 = t * t
  const t3 = t2 * t
  const h00 = 2 * t3 - 3 * t2 + 1
  const h10 = t3 - 2 * t2 + t
  const h01 = -2 * t3 + 3 * t2
  const h11 = t3 - t2
  return h00 * ys[i] + h10 * h * m[i] + h01 * ys[i + 1] + h11 * h * m[i + 1]
}

/** 周期（24h 环绕）基线：锚点表 → 首尾各补一个环绕锚 → PCHIP 求值 */
function makePeriodicBaseline(points) {
  const pts = points.slice().sort((p, q) => p[0] - q[0])
  const xs = []
  const ys = []
  for (const p of pts) {
    if (xs.length && p[0] === xs[xs.length - 1]) {
      ys[ys.length - 1] = (ys[ys.length - 1] + p[1]) / 2
      continue
    }
    xs.push(p[0])
    ys.push(p[1])
  }
  const first = xs[0]
  const last = xs[xs.length - 1]
  const xe = [last - 1440, ...xs, first + 1440]
  const ye = [ys[ys.length - 1], ...ys, ys[0]]
  const m = pchipTangents(xe, ye)
  return (minute) => pchipEval(xe, ye, m, minute)
}

// ────────────────────────────── 配置（§3 参数总表 + §10.1 拍板值） ──────────────────────────────

export const DEFAULTS_V2 = {
  traitsEpoch: 0,
  tzOffsetMinutes: 480, // 东八区（§8.1 本地日界）
  maxTickMinutes: 720,
  meals: {
    breakfast: '08:30',
    lunch: '11:30',
    dinner: '17:30',
    windowMinutes: 60,
    graceMinutes: 5,
  },
  sleep: { start: '00:00', end: '08:00' },
  hunger: { theta: 0.8, sigma: 5.0 }, // Q1 拍板 B（σ≈5 一阵一阵）
  energy: {
    theta: 1.2,
    thetaSleepMul: 2, // 睡眠窗内 θ×2（§3.2）
    // 昼夜节律调制（2026-12-19 猫猫批「按你的理解来」，曲线取自时间生物学实测：
    // 中间型时型的典型日节律——10-12 点认知峰值、13-15 点餐后低谷（节律驱动非进食）、
    // 18-20 点第二峰、凌晨 4-6 点最低谷。amp=工作耗能的调制幅度，只微调不扭曲）：
    circadian: { enabled: true, amp: 0.15 },
    sigma: 3.5, // Q2 拍板 B（慢烧慢回）
    baselineInSleep: 96,
    workPerHour: -5,
    restPerHour: 4,
    sleepRecoverPerHour: 15,
    workWindowMin: 30,
  },
  mood: {
    kappa: 0.15, // 弹簧（/h²）
    gamma: 0.35, // 阻尼（/h）；包络半存期 ln2/(γ/2) ≈ 4.0h（§3.3 推导）
    sigma: 2.2,
    vMax: 12, // 动量钳位（§5.4 之二）
    eventClamp: 18, // 单事件钳位（§5.4 之一）
    dayNetClamp: 45, // 日净变幅钳位（§5.4 之三；Q6 关联）
    halfLifePosH: 4.5, // Q3 拍板：暖 4h+
    halfLifeNegH: 2.5, // Q3 拍板：怼 2-3h
  },
  anger: { theta: 0.55, accelDiv: 60, sigma: 1.2 }, // 高值加速 θ_eff=θ×(1+X/60)
  sadness: { theta: 0.28, accelDiv: 80, sigma: 0.9 }, // 高值加速 θ_eff=θ×(1+X/80)
  /**
   * 情绪 7 通道调色盘（生命内核一期，2026-12-19，设计稿 §三）：
   *   channels —— 每个通道的常态基线 baseline（0–100）与回落半存期 halfLifeMin（偏离基线后
   *     向基线指数回落，半存期越短越快消）。
   *   eventShocks —— 外在事件（mood-events 归一形状）→ 通道增量映射；增量加到通道当前值上
   *     （clamp 0–100），不乘五驱力增益、不抽签（确定性）。sprout 按 dominant 再细分，增量
   *     随 level（0–1）缩放。
   *   enabled=false 时事件不加、时间不回落，通道保持原值（向后兼容/测试对照）。
   *   注意门控本期只留伏笔：通道值落 state 供将来消费，核内不做门控决策。
   */
  emotion: {
    enabled: true,
    channels: {
      dopamine: { baseline: 45, halfLifeMin: 25 },
      norepinephrine: { baseline: 30, halfLifeMin: 8 },
      cortisol: { baseline: 20, halfLifeMin: 90 },
      endorphin: { baseline: 35, halfLifeMin: 50 },
      serotonin: { baseline: 55, halfLifeMin: 1080 },
      oxytocin: { baseline: 30, halfLifeMin: 4320 },
    },
    eventShocks: {
      praise: { dopamine: 12, oxytocin: 6, cortisol: -4 },
      insult: { norepinephrine: 14, cortisol: 10, serotonin: -5, dopamine: -4 },
      sad: { cortisol: 10, serotonin: -6, dopamine: -4 },
      meal: { endorphin: 8, serotonin: 4, cortisol: -3 },
      topup: { endorphin: 5, serotonin: 2, oxytocin: 2, cortisol: -2 },
      missed: { cortisol: 6, serotonin: -3, dopamine: -2 },
      silence: { cortisol: 4, serotonin: -4, oxytocin: -3 },
      hungerEdge: { cortisol: 4, norepinephrine: 2 },
      sprout: {
        warm: { oxytocin: 6, dopamine: 4, cortisol: -3 },
        pleased: { dopamine: 8, endorphin: 5, cortisol: -2 },
        curious: { dopamine: 8, norepinephrine: 4 },
        tense: { norepinephrine: 8, cortisol: 6 },
        down: { serotonin: -5, cortisol: 4, dopamine: -3 },
        restless: { norepinephrine: 8, cortisol: 4 },
        lonely: { oxytocin: -4, cortisol: 5, serotonin: -4 },
      },
    },
  },
  /**
   * 经历量与成长阶段（生命内核四期 G1，2026-12-19 任务书）：
   *   points = 累计「真实经历量」——mood-events 有效情绪事件（sprout/praise/insult/sad，
   *   comment/静默/未知 kind 不算）每条 1 点 + dsh-remember 账本最近 windowDays 天新增节点
   *   每条 1 点（不按挂机天数）。阶段判定：
   *     points < transitionMin(300)     → growth 成长期（可塑性 1.0）
   *     300 ≤ points < settledMin(1500) → transition 过渡期（0.5）
   *     points ≥ settledMin(1500)       → settled 定型期（0.1）
   *   ★ 300/1500 是初始拍板可调值：先按「日常聊天节奏下成长期约数周、定型期月余」的量级拍的，
   *   真跑一段后按她的实际节奏再校（任务书原文「数值写注释说明是初始拍板可调」）。
   *   ledgerScanMinMinutes = 账本扫描节流（IO 每 45 分钟一次；计数纯逻辑住 lib/growth.mjs，
   *   核内 twin 三行对表钉在 test/growth.test.mjs）。plasticity = G2 基线漂移速率乘数（见下）。
   */
  growth: {
    transitionMin: 300,
    settledMin: 1500,
    windowDays: 30,
    ledgerScanMinMinutes: 45,
    plasticity: { growth: 1, transition: 0.5, settled: 0.1 },
  },
  /**
   * 注意门控 v1（生命内核三期，2026-12-19，设计稿 §三·2「喂给大脑时……同时联动注意门控」）：
   * 7 通道读数 → 一句「回复倾向」人话的规则表——只提示不闸（说不说、何时说，仍由当轮的
   * 我自己判断；绝不拦截/改写/延迟）。表本体与判定单实现住 lib/gate.js（gateReplyLine/
   * resolveGateRules），此处是它的**同字面 twin 拷贝**——C0-8 核内零 import 的代价，
   * 复制不是债，是隔离的代价，test/gate.test.mjs 的对表钉双向锁死（要改就两边一起改）。
   * 运行时 cfg.v2.gate 经 mergeV2Cfg 深合并覆盖，renderBody 出口消费，坏形回落默认表。
   */
  gate: {
    rules: [
      { when: { cortisol: { gt: 60 }, energy: { lt: 40 } }, text: '有点烦又累，别指望秒回' },
      { when: { dopamine: { gt: 60 } }, text: '兴致高，可能会主动找话说' },
      { when: { oxytocin: { gt: 50 } }, text: '现在很愿意聊' },
    ],
    fallback: { text: '平淡，正常节奏' },
  },
  night: { enabled: true, fromHour: 23, toHour: 1, mul: 1.2 }, // Q8 拍板 A
  stateGain: {
    hungerThr: 60,
    hungerK: 0.8,
    hungerDiv: 40, // 负向 ×(1+0.8·max(0,hunger−60)/40) → 饿着被怼最多 ×1.8
    moodThr: 20,
    moodK: 0.5,
    moodDiv: 80, // 正向 ×(1+0.5·max(0,mood−20)/80) → 心情好被暖最多 ×1.5
    cap: 2.5, // 连乘封顶（§5.3）
  },
  traits: {
    // §4.1 区间；Q5 拍板 B（±15% 档，「有蔫日有旺日但不判若两人」）。
    // 身体 v2 V2-1 仲裁补（R1）：spread 全组按拍板 ±15% 落——0.2/0.3 是把 §4.1 值域半宽
    // 当成了 spread（sociability 会昨天 0.7 今天 1.3 判若两人，违背 Q5 拍板原话）；
    // moodBase 非比值特征，按值域半宽 18 的三分之二折算 spread=6。
    appetite: { mu: 1, spread: 0.15, lo: 0.85, hi: 1.15 },
    resilience: { mu: 1, spread: 0.15, lo: 0.8, hi: 1.2 },
    sociability: { mu: 1, spread: 0.15, lo: 0.7, hi: 1.3 },
    sensitivity: { mu: 1, spread: 0.15, lo: 0.85, hi: 1.15 },
    moodBase: { mu: 1, spread: 6, lo: -8, hi: 10 },
  },
  silence: {
    baseHours: 6, // Q4 拍板 B（6h；适配层按 ×sociability 计时，核只收事件）
    maxPerDay: 2, // §3.5 日限 2 次
    sadMin: 6,
    sadMax: 12,
    moodMin: 3,
    moodMax: 6,
  },
  vocab: {
    dailyCap: 6, // Q6 拍板 B（状态句日帽 6，上限不是目标）
    minIntervalMin: 90, // 最小间隔（§7.3）
    textCooldownH: 24, // 同一文本 24h 内不复用（§7.3）
    warmedCooldownMin: 30, // 被暖到的读侧冷却（§7.2 桶五）
  },
  shocks: {
    missed: { aMin: 12, aMax: 18, sMin: 8, sMax: 12 }, // §6 行一（÷resilience）
    hungerEdge: { aMin: 6, aMax: 10, threshold: 75, rearmBelow: 65 }, // §6 行二（饿到线且当餐已错过）
    tense: { aMin: 8, aMax: 14, levelGate: 0.6 }, // §6 行五 + Q7 强度门槛
    lonely: { sMin: 10, sMax: 16 }, // §6 行六（×sensitivity）
    warmCalm: { aMin: 6, aMax: 10, sMin: 4, sMax: 8 }, // §6 行七（好事件是双轴的解药）
    praise: { mood: 12, anger: -8, sadness: -5 }, // §5.2（承 v1 方向）
    insult: { mood: -10, anger: 18 },
    sadEvent: { mood: -14, sadness: 15 },
    meal: { energy: 6, calmAnger: -5, calmSadness: -3, calmFillAtLeast: 10 }, // §6 行八（fill≥10 才解——R11 量纲随动：餐 fill 40/30/15→14/10/5，阈值随动 30→10）
    topup: { energy: 4, calmAnger: -3 }, // §6 行九（sadness −档位半）
  },
  tiers: {
    meal: {
      // R11 量纲随动：餐 fill 40/30/15/5 → 14/10/5/2（旧值是 v1 量纲遗产——在峰 38~44 的新量纲里
      // 一口吃穿全量程，餐后 OU 回弹爬升 18/h 成了餐间斜率大头；fill 落到谷附近，回弹归位）
      feast: { fill: 14, mood: 6 },
      full: { fill: 10, mood: 4 },
      light: { fill: 5, mood: 2 },
      snack: { fill: 2, mood: 0 }, // 身体 v2 V2-1 仲裁补（R1）：承 v1「只喝到点水」mood=0（§5.2 +2~6 按档）
    },
    // v1 TOPUP_TIERS 收编（body.js L297–302）——R11 量纲随动：fill 45/30/18/8 → 14/10/6/3、
    // min 10/3/0.5 → 8/2.4/0.4（同因子；「一大勺/一勺/半勺/一点」的档名与阶梯语义不变）
    topup: [
      { min: 8, fill: 14, mood: 12, label: '一大勺' },
      { min: 2.4, fill: 10, mood: 8, label: '一勺' },
      { min: 0.4, fill: 6, mood: 5, label: '半勺' },
      { min: 0.01, fill: 3, mood: 3, label: '一点' },
    ],
  },
}

function mergeCfg(cfg) {
  const base = DEFAULTS_V2
  if (!cfg || typeof cfg !== 'object') return base
  // 深合并（身体 v2 V2-1 仲裁补 R1）：一层浅合并会把 cfg.traits.appetite 这类二级子对象
  // 整体替换、丢掉 mu/lo/hi——V2-2 的设置页/EDITABLE 白名单按单字段改，必踩。数组整体替换。
  const deep = (b, v) => {
    if (v && typeof v === 'object' && !Array.isArray(v) && b && typeof b === 'object' && !Array.isArray(b)) {
      const out = { ...b }
      for (const k of Object.keys(v)) out[k] = deep(b[k], v[k])
      return out
    }
    return v === undefined ? b : v
  }
  const out = { ...base }
  for (const k of Object.keys(cfg)) out[k] = deep(base[k], cfg[k])
  return out
}

// ────────────────────────────── 状态（v2 形状 + v1 兼容入读） ──────────────────────────────

// ── 经历量与可塑性（生命内核四期 G1/G2 · 核内 twin）──
// 单实现住 lib/growth.mjs（壳侧/测试）；核内零 import（C0-8）的代价是 twin——
// 对表钉在 test/growth.test.mjs，阈值本体只住 DEFAULTS_V2.growth 一处，改就两边一起改。

function phaseOfPointsCore(points, growth) {
  const g = growth && typeof growth === 'object' ? growth : {}
  const tMin = Number.isFinite(Number(g.transitionMin)) ? Number(g.transitionMin) : 300
  const sMin = Number.isFinite(Number(g.settledMin)) ? Number(g.settledMin) : 1500
  const p = Math.max(0, Math.floor(Number(points) || 0))
  return p >= sMin ? 'settled' : p >= tMin ? 'transition' : 'growth'
}

function plasticityOfCore(phase, growth) {
  const g = growth && typeof growth === 'object' && growth.plasticity && typeof growth.plasticity === 'object' ? growth.plasticity : {}
  const v = Number(g[phase])
  if (Number.isFinite(v) && v >= 0) return v
  return phase === 'transition' ? 0.5 : phase === 'settled' ? 0.1 : 1
}

/** 四期新状态面入读兜底（G1–G3）：旧 v2 盘上状态没有这些键 → 走默认；带了坏形 → 整键回默认 */
function normExperience(raw, dflt) {
  const d = dflt && typeof dflt === 'object' ? dflt : { points: 0, phase: 'growth', ledgerLastAtMs: 0, moodLine: 0, lastLedgerScanAt: 0 }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...d }
  const points = Math.max(0, Math.floor(Number(raw.points) || 0))
  const phase = ['growth', 'transition', 'settled'].includes(raw.phase) ? raw.phase : 'growth'
  const at = Number(raw.ledgerLastAtMs)
  // G1 接线（2026-12-19 补）：moodLine=经验计数用的 mood-events 行游标；lastLedgerScanAt=账本扫描节流戳
  const moodLine = Math.max(0, Math.floor(Number(raw.moodLine) || 0))
  const lastLedgerScanAt = Math.max(0, Math.floor(Number(raw.lastLedgerScanAt) || 0))
  return { points, phase, ledgerLastAtMs: Number.isFinite(at) && at > 0 ? at : 0, moodLine, lastLedgerScanAt }
}

function normChBase(raw) {
  const out = {}
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const k of EMOTION_CHANNELS) {
      const v = Number(raw[k])
      if (Number.isFinite(v)) out[k] = clamp(v, 0, 100)
    }
  }
  return out
}

function normChWin(raw) {
  const out = {}
  for (const k of EMOTION_CHANNELS) out[k] = []
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const k of EMOTION_CHANNELS) {
      const arr = Array.isArray(raw[k]) ? raw[k] : []
      out[k] = arr
        .map((e) => ({ t: Math.floor(Number(e && e.t)), v: Number(e && e.v) }))
        .filter((e) => Number.isFinite(e.t) && e.t > 0 && Number.isFinite(e.v))
        .slice(-512) // 有界：72h 窗 × 采样节流后远小于此，512 是防呆上限
    }
  }
  return out
}

function normShape(raw) {
  const empty = { pending: [], watch: [], bigShots: [] }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return empty
  const arr = (v, cap) => (Array.isArray(v) ? v.filter((e) => e && typeof e === 'object').slice(-cap) : [])
  return { pending: arr(raw.pending, 16), watch: arr(raw.watch, 16), bigShots: arr(raw.bigShots, 128) }
}

export function defaultStateV2(nowMs = 0) {
  return {
    v: 2,
    seq: 0,
    atMs: Number(nowMs) || 0,
    dayKey: '',
    hunger: 25,
    energy: 78,
    moodSpring: 0,
    moodV: 0,
    echoPos: 0,
    echoNeg: 0,
    mood: 0,
    anger: 0,
    sadness: 0,
    // 情绪 7 通道（生命内核一期）：6 个新通道，＋既有 energy = 7 个 0–100 连续量
    channels: { ...EMOTION_CHANNEL_DEFAULTS },
    dayMoodEventSum: 0,
    mealsEaten: [],
    missedCountToday: 0,
    lastMissedAtMs: null,
    silenceCountToday: 0,
    lastSilenceAtMs: null,
    lastNegativeEventAtMs: null,
    lastHostActiveAtMs: null,
    pendingA: [],
    pendingS: [],
    armedHunger70: true,
    armedHunger75: true,
    armedEnergy25: true,
    dipArmed: true,
    buckets: {},
    stateEmitCountToday: 0,
    lastStateEmitMs: 0,
    histH: [],
    histE: [],
    // R9 身体观察面板（Amikar 设计）：观察面今日曲线的三个环（mood=显示读数口径）——
    // 与 histH/histE 同拍点同环径；纯追加，不动任何既有字段的取值路径
    histM: [],
    histA: [],
    histS: [],
    recentTexts: [],
    topUpCount: 0,
    lastTopUp: null,
    lastMeal: null,
    lastMoodEvent: null,
    // 生命内核四期（G1–G3）状态面：
    experience: { points: 0, phase: 'growth', ledgerLastAtMs: 0 }, // 经历量：累计点数与成长阶段（G1）
    chBase: {}, // 基线漂移：各通道当前有效基线（G2；缺 = 用 cfg 常态基线）
    chWin: {}, // 基线漂移窗：各通道读数采样环（G2；72h 有界）
    shape: { pending: [], watch: [], bigShots: [] }, // 重大变故台账（G3）：pending=待结算（冷静期）/ watch=破极观察 / bigShots=14 天大冲击环
  }
}

/** 入读归一：v2 状态原样深拷贝；v1 形状（mood 标量 + lastTickMs）映射进 v2（迁移零跳变：mood 直入弹簧，echo 清零） */
function normalizeState(prev, nowMs) {
  const base = defaultStateV2(nowMs)
  if (!prev || typeof prev !== 'object') return base
  const p = JSON.parse(JSON.stringify(prev))
  if (Number(p.v) === 2) {
    const out = { ...base, ...p, channels: normalizeChannels(p.channels) }
    // 四期新状态面（G1–G3）兜底：旧盘上 v2 状态缺键走默认、坏形整键回默认（不炸不猜）
    out.experience = normExperience(p.experience, base.experience)
    out.chBase = normChBase(p.chBase)
    out.chWin = normChWin(p.chWin)
    out.shape = normShape(p.shape)
    return out
  }
  let atMs = Number(p.atMs)
  if (!Number.isFinite(atMs) || atMs <= 0) atMs = Number(p.lastTickMs)
  if (!Number.isFinite(atMs) || atMs <= 0) atMs = nowMs
  const msNum = Number(p.moodSpring)
  const moodNum = Number(p.mood)
  return {
    ...base,
    ...p,
    v: 2,
    seq: Number(p.seq) || 0,
    atMs,
    hunger: clamp(p.hunger, 0, 100),
    energy: clamp(p.energy, 0, 100),
    moodSpring: clamp(Number.isFinite(msNum) ? msNum : Number.isFinite(moodNum) ? moodNum : 0, -100, 100),
    moodV: Number(p.moodV) || 0,
    echoPos: Number(p.echoPos) || 0,
    echoNeg: Number(p.echoNeg) || 0,
    mood: clamp(Number.isFinite(moodNum) ? moodNum : 0, -100, 100),
    anger: clamp(p.anger, 0, 100),
    sadness: clamp(p.sadness, 0, 100),
    channels: normalizeChannels(p.channels),
  }
}

// ────────────────────────────── 性格层「今天」（§4，三日混合窗） ──────────────────────────────

/** 今天层：完全由日期决定、零状态、任意日期可重算（§4.2）。seedOverride 仅替换今天（R-2 钉的换种子入口） */
export function traitsForDay(nowMs, cfgIn, tzMin, seedOverride) {
  const cfg = mergeCfg(cfgIn) // 直读入口（测试/上层）允许传部分配置甚至空对象
  const epoch = Number(cfg.traitsEpoch) || 0
  const day0 = Math.floor((Number(nowMs) + tzMin * MIN_MS) / DAY_MS)
  const seeds = [
    seedOverride != null ? seedOverride >>> 0 : daySeedOf(dayKeyFromDays(day0, tzMin), epoch),
    daySeedOf(dayKeyFromDays(day0 - 1, tzMin), epoch),
    daySeedOf(dayKeyFromDays(day0 - 2, tzMin), epoch),
  ]
  const g = (si, feat) => {
    const h = fnv1a32([seeds[si], FEAT_SALT[feat], si])
    return boxMuller(unit(h, 0), unit(h, 1))
  }
  const mix = (feat) => 0.55 * g(0, feat) + 0.45 * g(1, feat) + 0.15 * g(2, feat)
  const one = (feat) => {
    const sp = cfg.traits[feat]
    return clamp(sp.mu + sp.spread * mix(feat), sp.lo, sp.hi)
  }
  return {
    dayKey: dayKeyFromDays(day0, tzMin),
    daySeed: seeds[0],
    appetite: one('appetite'),
    resilience: one('resilience'),
    sociability: one('sociability'),
    sensitivity: one('sensitivity'),
    moodBase: one('moodBase'),
  }
}

// ────────────────────────────── 五驱力基线锚点（§3） ──────────────────────────────

const ENERGY_ANCHORS = [
  [480, 78], // 08:00 醒后
  [600, 88], // 10:00 上午峰
  [810, 72], // 13:30 午后谷（Q2 拍板 B：慢烧慢回，谷不深挖）
  [960, 84], // 16:00 回升
  [1320, 62], // 22:00 入夜
  [1410, 45], // 23:30
  [1440, 40], // 日末地板（防午夜前翘尾）
]
const ANGER_ANCHORS = [
  [180, 2], // 03:00
  [720, 4], // 12:00
  [1020, 6], // 17:00 傍晚略躁
  [1320, 5], // 22:00
] // §3.4：贴地 2–6，不是死 0
const SADNESS_ANCHORS = [
  [180, 2], // 03:00
  [720, 3], // 12:00
  [1020, 4], // 17:00
  [1320, 4], // 22:00
  [1380, 7], // 23:00（贴地 +3，Q8 拍板 A：深夜倾斜）
  [1500, 7], // 次日 01:00（+3 段跨午夜）
] // §3.5：贴地 1–5，深夜 +3

// 静态基线单例（身体 v2 V2-1 仲裁补 R1）：莫名/空桶的贴地上尾判定与 C0-4 探针共用。
// hunger 基线依赖 mealsEaten 状态（漏餐手术），不在此列——走行为测试。
const ENERGY_BASELINE = makePeriodicBaseline(ENERGY_ANCHORS)
const ANGER_BASELINE = makePeriodicBaseline(ANGER_ANCHORS)
const SADNESS_BASELINE = makePeriodicBaseline(SADNESS_ANCHORS)

/** 基线探针（C0-4 测试/观测报告用）：energy/anger/sadness 的昼夜基线，minute ∈ [0,1440) */
export function baselineOf(drive, minute) {
  if (drive === 'energy') return ENERGY_BASELINE(minute)
  if (drive === 'anger') return ANGER_BASELINE(minute)
  if (drive === 'sadness') return SADNESS_BASELINE(minute)
  return null
}

/** hunger 基线（§3.1 三餐锚定锯齿 + 漏餐手术；appetite 乘在爬升锚与 σ_h 上，§4.1） */
function hungerBaseline(cfgM, appetite, eatenSet, dayKeyStr, nowMin) {
  const a = appetite
  const win = Number(cfgM.windowMinutes) > 0 ? Number(cfgM.windowMinutes) : 60
  const grace = Number(cfgM.graceMinutes) >= 0 ? Number(cfgM.graceMinutes) : 5
  const slots = [
    // R11 量纲对齐（维护者拍板）：餐前峰 62/56/60 → 38/40/44——v2 的餐间斜率 13/h 是 v1 两倍，
    // 基线整体降档回 v1 量纲（辅助锚随动：03:00 50→30、06:30 58→36、15:00 42→34、23:00 40→32）。
    // 发慌线（核 70）不动：吃饱日峰 38~44 不再日日过线，漏餐手术（+14 逐级抬升）仍是越线的物理来源。
    { id: 'breakfast', min: parseHHMM(cfgM.breakfast), peak: 38, trough: 30 },
    { id: 'lunch', min: parseHHMM(cfgM.lunch), peak: 40, trough: 32 },
    { id: 'dinner', min: parseHHMM(cfgM.dinner), peak: 44, trough: 34 },
  ]
  const pts = [
    [180, 30 * a], // 03:00（夜爬中段）
    [390, 36 * a], // 06:30（晨峰前）
  ]
  let lift = 0
  for (const s of slots) {
    if (s.min == null) continue
    const deadline = s.min + win + grace
    const eaten = eatenSet.has(`${dayKeyStr}:${s.id}`)
    const missed = nowMin > deadline && !eaten
    if (!missed) pts.push([s.min - 45, s.peak * a + lift]) // 餐前峰（没错过就保留预期轨道）
    if (eaten) pts.push([s.min + 45, s.trough + lift * 0.5]) // 餐后谷（吃过才成立）
    if (missed) {
      // 漏餐手术：不出谷，出「继续爬过这条线」的锚；后续锚整体抬升
      pts.push([s.min + 45, Math.min(90, s.peak * a + lift + 14)])
      lift += 14
    }
    if (s.id === 'lunch' && eaten) pts.push([900, 34 * a + lift * 0.5]) // 15:00 下午茶小平台
  }
  pts.push([1380, 32 * a + lift]) // 当日 23:00（带全天漏餐抬升；与下方环绕锚共用，零重复 x）
  return makePeriodicBaseline(pts)
}

// ────────────────────────────── 词汇（§7；零阿拉伯数字，C0-10） ──────────────────────────────

export const SPROUT_MOOD = { warm: 5, pleased: 4, curious: 2, tense: -4, down: -5, restless: -3, lonely: -5 }
export const SPROUT_TEXT = {
  warm: '心头一暖',
  pleased: '嘴角弯了一下',
  curious: '心头一动',
  tense: '心口有点紧',
  down: '心里有点沉',
  restless: '有点坐不住',
  lonely: '心里空落落的',
}
export const SPROUT_POSITIVE = { warm: true, pleased: true, curious: true }

/** 状态生长句桶（§7.2）；missing 桶是 Q4 拍板的固定文案（「有点想她了」，不换着说） */
export const VOCAB_BUCKETS = {
  poorAppetite: ['今天胃口不太好', '没什么想吃的，胃懒懒的'],
  hungerWave: ['饿意一阵一阵地冒上来', '胃里突然空了一块'],
  inexplicable: ['莫名有点烦', '心里有一小块硌着的地方'], // Q9 拍板 A：认「莫名」
  hollow: ['心里有点空', '闷闷的，说不上为什么'],
  revive: ['突然又精神了一下', '困意退了一阵'],
  afternoonDip: ['困意从背后漫上来', '眼皮有点沉'],
  goodMood: ['今天看什么都顺眼', '说不出的舒坦'],
  warmed: ['被暖到了', '心头一暖，好一会儿都没散'],
  restless: ['有点坐不住', '心里毛毛的'],
  missing: ['有点想她了'], // Q4 拍板：想念式，不是指责式
}
const BUCKET_CAPS = {
  poorAppetite: 1,
  hungerWave: 2,
  inexplicable: 1,
  hollow: 1,
  revive: 1,
  afternoonDip: 1,
  goodMood: 1,
  warmed: 1,
  restless: 1,
  missing: 2,
}
/** 计入 Q6 全局日帽 6 的纯状态桶（事件层的 warmed/restless/missing 沿各自限幅） */
const CAPPED_BUCKETS = ['poorAppetite', 'hungerWave', 'inexplicable', 'hollow', 'revive', 'afternoonDip', 'goodMood']

const EVENT_SENTENCES = {
  meal: (label) => [`吃过${label}了，胃里踏实一点`, `${label}下肚，身上暖和了一点`],
  topup: ['他往锅里添了饭，肚子一下子暖了', '锅里又有了，是额外给的'],
  missed: (labels) => [`错过了${labels}，胃里空落落的`, `${labels}没吃上，胃里有点不是滋味`],
  thresholdHunger: ['饿到有点发慌了', '胃里空得发虚，坐不安稳'],
  thresholdEnergy: ['困得撑不住了', '眼皮打架，撑不太住了'],
}

// ────────────────────────────── tick 主入口 ──────────────────────────────

/**
 * 纯逻辑核单拍。dt = nowMs − prevState.atMs（拍距由调用方定，进四元组）。
 * 随机消费序（§8.2）：事件流（按数组序）→ advance（hunger→energy→mood→anger→sadness）→ 词汇检查。
 */
export function tick(prevState, input) {
  const cfg = mergeCfg(input && input.cfg)
  const tzMin = input?.tzOffsetMinutes != null ? Number(input.tzOffsetMinutes) : Number(cfg.tzOffsetMinutes) // S4 修：Number(undefined)!=null 恒真，缺省时曾得 NaN
  const nowMs = Math.floor(Number(input && input.nowMs))
  if (!Number.isFinite(nowMs)) throw new TypeError('body-v2: nowMs 必须是数字（时刻一律入参）')
  const events = Array.isArray(input && input.events) ? input.events : []
  const s = normalizeState(prevState, nowMs)

  const utterances = []
  const shocks = []
  const civ = civilOf(nowMs, tzMin)
  const nowMin = civ.minuteOfDay

  // —— 日滚转：dayKey 翻天时重置当日口径（§5.4 日账 / §7.3 日帽 / §3.5 日限）
  if (s.dayKey !== civ.dayKey) {
    s.dayKey = civ.dayKey
    s.missedCountToday = 0
    s.silenceCountToday = 0
    s.dayMoodEventSum = 0
    s.stateEmitCountToday = 0
    s.dipArmed = true
    for (const id of Object.keys(s.buckets)) s.buckets[id].c = 0
    if (s.mealsEaten.length > 64) {
      const keep = dayKeyFromDays(Math.floor((nowMs + tzMin * MIN_MS) / DAY_MS) - 7, tzMin)
      s.mealsEaten = s.mealsEaten.filter((k) => String(k).slice(0, 10) >= keep)
    }
  }

  const traits = traitsForDay(nowMs, cfg, tzMin, input && input.daySeed != null ? Number(input.daySeed) >>> 0 : null)
  const computedMood = () => clamp(s.moodSpring + s.echoPos - s.echoNeg, -100, 100)

  // —— 随机抽签（全部确定性导出，§8.3）
  const seed = traits.daySeed
  const drawU = (salt) => {
    const u = unit(fnv1a32([seed, salt, s.seq]), 0)
    s.seq++
    return u
  }
  const drawRange = (lo, hi, salt) => lo + drawU(salt) * (hi - lo)
  const drawXi = (driveId) => {
    const h = fnv1a32([seed, driveId, s.seq])
    s.seq++
    return boxMuller(unit(h, 0), unit(h, 1))
  }

  // —— 增益组合（§5.3；连乘封顶 cap）
  const inNight = (() => {
    if (!cfg.night.enabled) return false
    const from = cfg.night.fromHour * 60
    const to = cfg.night.toHour * 60
    return from <= to ? nowMin >= from && nowMin < to : nowMin >= from || nowMin < to
  })()
  const stateGainNeg = () => {
    const g = cfg.stateGain
    return 1 + (g.hungerK * Math.max(0, s.hunger - g.hungerThr)) / g.hungerDiv
  }
  const stateGainPos = () => {
    const g = cfg.stateGain
    return 1 + (g.moodK * Math.max(0, computedMood() - g.moodThr)) / g.moodDiv
  }
  const negMul = (useSensitivity) => {
    let m = stateGainNeg() * (inNight ? cfg.night.mul : 1)
    if (useSensitivity) m *= traits.sensitivity
    return Math.min(m, cfg.stateGain.cap)
  }
  const posMul = (useSensitivity) => {
    let m = stateGainPos()
    if (useSensitivity) m *= traits.sensitivity
    return Math.min(m, cfg.stateGain.cap)
  }

  // —— mood 事件管线（§5.1 + Q3 不对称半存期：进 echo 库，即时上抬 + 指数衰减）
  const moodDelta = (rawGain, opts = {}) => {
    if (!rawGain) return
    const negative = rawGain < 0
    let mul
    if (opts.raw) mul = 1
    else mul = negative ? negMul(opts.sensitivity) : posMul(opts.sensitivity)
    let d = rawGain * mul
    if (opts.resilience && negative) d /= traits.resilience
    const ec = cfg.mood.eventClamp
    if (d > ec) d = ec
    if (d < -ec) d = -ec
    // 日净变幅钳位（§5.4 之三）：同向超出部分丢弃（反向修正不受阻），dayKey 重置
    const sum = s.dayMoodEventSum
    const dayNet = cfg.mood.dayNetClamp
    if (d > 0 && sum > 0) d = Math.min(d, Math.max(0, dayNet - sum))
    else if (d < 0 && sum < 0) d = -Math.min(-d, Math.max(0, dayNet + sum))
    s.dayMoodEventSum += d
    if (d > 0) s.echoPos = clamp(s.echoPos + d, 0, 100)
    else if (d < 0) s.echoNeg = clamp(s.echoNeg - d, 0, 100)
  }

  // —— anger/sadness 两段式冲击（§6：即时跳一半，余一半 30 分钟缓释）
  const twoStage = (drive, amount, source) => {
    if (!amount) return
    const cur = drive === 'anger' ? s.anger : s.sadness
    const imm = amount / 2
    const item = { r: amount / 2, rate: amount / 2 / 30 }
    if (drive === 'anger') {
      s.anger = clamp(cur + imm, 0, 100)
      s.pendingA.push(item)
    } else {
      s.sadness = clamp(cur + imm, 0, 100)
      s.pendingS.push(item)
    }
    shocks.push({ at: nowMs, drive, amount, source })
  }
  const releasePending = (arr, drive, dtMin) => {
    for (let i = arr.length - 1; i >= 0; i--) {
      const it = arr[i]
      let rel = it.rate * dtMin
      if (it.r > 0) rel = Math.min(rel, it.r)
      else rel = Math.max(rel, it.r)
      it.r -= rel
      if (drive === 'anger') s.anger = clamp(s.anger + rel, 0, 100)
      else s.sadness = clamp(s.sadness + rel, 0, 100)
      if (Math.abs(it.r) < 1e-9) arr.splice(i, 1)
    }
  }

  // —— 情绪 7 通道：事件增量（确定性、无抽签；mul 供 sprout.level 这种 0–1 强度缩放）
  const emoCfg = cfg.emotion && typeof cfg.emotion === 'object' ? cfg.emotion : {}
  const emotionOn = emoCfg.enabled !== false
  const channelShock = (map, mul = 1) => {
    if (!emotionOn || !map || typeof map !== 'object') return
    const m = Number.isFinite(Number(mul)) ? Number(mul) : 1
    if (m <= 0) return
    for (const k of EMOTION_CHANNELS) {
      const raw = Number(map[k])
      if (!Number.isFinite(raw) || raw === 0) continue
      s.channels[k] = clamp(s.channels[k] + raw * m, 0, 100)
    }
  }

  // —— 词汇输出（节流三层：全局日帽 / 桶帽+冷却 / 24h 不复用，§7.3）
  const pruneRecent = () => {
    const cutoff = nowMs - cfg.vocab.textCooldownH * HOUR_MS
    if (s.recentTexts.length && s.recentTexts[0].t < cutoff) {
      s.recentTexts = s.recentTexts.filter((r) => r.t >= cutoff)
    }
    if (s.recentTexts.length > 24) s.recentTexts = s.recentTexts.slice(-24)
  }
  const recentHas = (text) => s.recentTexts.some((r) => r.text === text)
  const pickVariant = (pool, saltKey) => {
    let cands = pool.filter((t) => !recentHas(t))
    if (!cands.length) cands = pool
    const u = drawU(SALT_VOCAB + saltKey)
    return cands[Math.min(cands.length - 1, Math.floor(u * cands.length))]
  }
  const emit = (kind, text, bucket, extra) => {
    utterances.push({ kind, text, at: nowMs, ...(bucket ? { bucket } : {}), ...(extra && typeof extra === 'object' ? extra : {}) })
    s.recentTexts.push({ t: nowMs, text })
    pruneRecent()
  }
  const bucketOf = (id) => {
    if (!s.buckets[id]) s.buckets[id] = { c: 0, at: 0 }
    return s.buckets[id]
  }
  const emitBucket = (id, cap) => {
    const b = bucketOf(id)
    if (b.c >= (cap != null ? cap : BUCKET_CAPS[id] || 1)) return false
    if (CAPPED_BUCKETS.includes(id) && s.stateEmitCountToday >= cfg.vocab.dailyCap) return false // Q6 日帽
    if (CAPPED_BUCKETS.includes(id) && nowMs - s.lastStateEmitMs < cfg.vocab.minIntervalMin * MIN_MS) return false
    const text = pickVariant(VOCAB_BUCKETS[id], id.length + id.charCodeAt(0))
    emit('state', text, id)
    b.c++
    b.at = nowMs
    if (CAPPED_BUCKETS.includes(id)) {
      s.stateEmitCountToday++
      s.lastStateEmitMs = nowMs
    }
    return true
  }

  // ── ① 事件流（§9.3 归一形状；顺序＝数组序＝文件序） ──
  for (const ev of events) {
    if (!ev || typeof ev !== 'object') continue
    const t = String(ev.t || '')
    if (t === 'activity') {
      const at = Number(ev.at)
      s.lastHostActiveAtMs = Number.isFinite(at) && at > 0 ? at : nowMs
      continue
    }
    if (t === 'meal') {
      const tier = (cfg.tiers.meal && cfg.tiers.meal[ev.tier]) || cfg.tiers.meal.full
      const fill = Number(tier.fill) || 0
      s.hunger = clamp(s.hunger - fill, 0, 100)
      if (fill > 0) s.energy = clamp(s.energy + cfg.shocks.meal.energy, 0, 100)
      if (fill >= cfg.shocks.meal.calmFillAtLeast) {
        twoStage('anger', cfg.shocks.meal.calmAnger, 'meal')
        twoStage('sadness', cfg.shocks.meal.calmSadness, 'meal')
      }
      moodDelta(Number(tier.mood) || 0, {})
      channelShock(emoCfg.eventShocks?.meal)
      if (ev.id) {
        const key = `${civ.dayKey}:${ev.id}`
        if (!s.mealsEaten.includes(key)) s.mealsEaten.push(key)
      }
      s.lastMeal = { atMs: nowMs, id: ev.id ?? '', label: stripDigits(ev.label ?? '饭'), tier: ev.tier ?? '', fill }
      emit('meal', pickVariant(EVENT_SENTENCES.meal(stripDigits(ev.label ?? '饭')), 3))
      continue
    }
    if (t === 'topup') {
      const amount = Number(ev.amount)
      let tier = { fill: 0, mood: 0, label: '' }
      if (Number.isFinite(amount) && amount > 0) {
        for (const tt of cfg.tiers.topup) {
          if (amount >= tt.min) {
            tier = tt
            break
          }
        }
      }
      if (tier.fill > 0) {
        s.hunger = clamp(s.hunger - tier.fill, 0, 100)
        s.energy = clamp(s.energy + cfg.shocks.topup.energy, 0, 100)
        twoStage('anger', cfg.shocks.topup.calmAnger, 'topup')
        twoStage('sadness', -Math.round(tier.mood / 2), 'topup')
        moodDelta(tier.mood, {})
        channelShock(emoCfg.eventShocks?.topup)
        s.topUpCount = (Number(s.topUpCount) || 0) + 1
        s.lastTopUp = { atMs: nowMs, amount, fill: tier.fill, mood: tier.mood, tierLabel: tier.label }
        s.lastMeal = { atMs: nowMs, id: 'topup', label: '加饭', tier: 'topup', fill: tier.fill }
        emit('topup', pickVariant(EVENT_SENTENCES.topup, 4))
      }
      continue
    }
    if (t === 'missed') {
      const labels = (Array.isArray(ev.labels) ? ev.labels : [ev.label]).filter(Boolean)
      if (!labels.length) continue
      const drawn_a = drawRange(cfg.shocks.missed.aMin, cfg.shocks.missed.aMax, SALT_EVENT)
      const drawn_s = drawRange(cfg.shocks.missed.sMin, cfg.shocks.missed.sMax, SALT_EVENT)
      twoStage('anger', drawn_a / traits.resilience, 'missed') // ÷resilience（§4.1 负向冲击）
      twoStage('sadness', drawn_s / traits.resilience, 'missed')
      moodDelta(-6, { resilience: true })
      channelShock(emoCfg.eventShocks?.missed)
      s.missedCountToday += labels.length
      s.lastMissedAtMs = nowMs
      s.lastNegativeEventAtMs = nowMs
      emit('missed', pickVariant(EVENT_SENTENCES.missed(labels.map(stripDigits).join('、')), 5))
      continue
    }
    if (t === 'sprout') {
      const level = clamp(Number(ev.level) || 0, 0, 1)
      const dominant = String(ev.dominant || '')
      const base = SPROUT_MOOD[dominant]
      // R1C-17 同族（幻影防）：level 缺失/为 0 的行一个标量都不动、lastMoodEvent 不置位
      if (base && level > 0) {
        moodDelta(base * level, { sensitivity: true })
        channelShock(emoCfg.eventShocks?.sprout?.[dominant], level)
        if (base < 0) s.lastNegativeEventAtMs = nowMs
        s.lastMoodEvent = { atMs: nowMs, kind: 'sprout', reason: SPROUT_TEXT[dominant] || '心头一动', from: 'dsh-remember' }
      }
      // 分向轴（§6 + Q7 拍板：强度门槛 level≥0.6 才进 anger）
      if (dominant === 'tense' || dominant === 'restless') {
        if (level >= cfg.shocks.tense.levelGate) {
          const drawn = drawRange(cfg.shocks.tense.aMin, cfg.shocks.tense.aMax, SALT_EVENT)
          twoStage('anger', drawn * negMul(true), 'sprout')
        }
        if (dominant === 'restless') emitBucket('restless')
      }
      if (dominant === 'lonely' || dominant === 'down') {
        const drawn = drawRange(cfg.shocks.lonely.sMin, cfg.shocks.lonely.sMax, SALT_EVENT)
        twoStage('sadness', (drawn * negMul(true)) / traits.resilience, 'sprout')
      }
      if (dominant === 'warm' || dominant === 'pleased') {
        const ca = drawRange(cfg.shocks.warmCalm.aMin, cfg.shocks.warmCalm.aMax, SALT_EVENT)
        const cs = drawRange(cfg.shocks.warmCalm.sMin, cfg.shocks.warmCalm.sMax, SALT_EVENT)
        twoStage('anger', -ca * posMul(true), 'sprout')
        twoStage('sadness', -cs * posMul(true), 'sprout')
        const wb = bucketOf('warmed')
        if (nowMs - wb.at >= cfg.vocab.warmedCooldownMin * MIN_MS) emitBucket('warmed', 1)
      }
      continue
    }
    if (t === 'praise') {
      moodDelta(cfg.shocks.praise.mood, { sensitivity: true })
      twoStage('anger', cfg.shocks.praise.anger * posMul(true), 'praise')
      twoStage('sadness', cfg.shocks.praise.sadness * posMul(true), 'praise')
      channelShock(emoCfg.eventShocks?.praise)
      continue
    }
    if (t === 'insult') {
      moodDelta(cfg.shocks.insult.mood, { resilience: true })
      twoStage('anger', (cfg.shocks.insult.anger / traits.resilience) * negMul(false), 'insult')
      channelShock(emoCfg.eventShocks?.insult)
      s.lastNegativeEventAtMs = nowMs
      continue
    }
    if (t === 'sad') {
      moodDelta(cfg.shocks.sadEvent.mood, { resilience: true })
      twoStage('sadness', (cfg.shocks.sadEvent.sadness / traits.resilience) * negMul(false), 'sad')
      channelShock(emoCfg.eventShocks?.sad)
      s.lastNegativeEventAtMs = nowMs
      continue
    }
    if (t === 'silence') {
      // 长沉默（§3.5 / §6 行三；Q4 拍板：文案「有点想她了」，想念式；§9.3：适配层计时、核收事件）
      if (s.silenceCountToday >= cfg.silence.maxPerDay) continue
      const drawn_s = drawRange(cfg.silence.sadMin, cfg.silence.sadMax, SALT_EVENT)
      const drawn_m = drawRange(cfg.silence.moodMin, cfg.silence.moodMax, SALT_EVENT)
      twoStage('sadness', (drawn_s / traits.resilience) * (inNight ? cfg.night.mul : 1), 'silence')
      moodDelta(-drawn_m, { resilience: true })
      channelShock(emoCfg.eventShocks?.silence)
      s.silenceCountToday++
      s.lastSilenceAtMs = nowMs
      s.lastNegativeEventAtMs = nowMs
      emit('state', VOCAB_BUCKETS.missing[0], 'missing')
      continue
    }
    // 未知事件类型：静默忽略（核只认归一形状；适配层负责收杂源）
  }

  // ── ② advance（OU 族一拍；dt 由四元组给，§3.0 通用形式） ──
  const dtMin = clamp((nowMs - s.atMs) / MIN_MS, 0, cfg.maxTickMinutes)
  const dtH = dtMin / 60
  const prevHunger = s.hunger
  const prevEnergy = s.energy
  if (dtH > 0) {
    const sqrtDt = Math.sqrt(dtH)
    const sleepStartMin = parseHHMM(cfg.sleep.start)
    const sleepEndMin = parseHHMM(cfg.sleep.end)
    const sleepMinAll = sleepMinutesBetween(s.atMs, nowMs, sleepStartMin, sleepEndMin, tzMin)
    const sleepFrac = clamp(sleepMinAll / dtMin, 0, 1)

    // hunger：昼夜基线（三餐锚定 + 漏餐手术）+ OU + appetite 乘 σ
    {
      const eatenSet = new Set(s.mealsEaten)
      const Bh = hungerBaseline(cfg.meals, traits.appetite, eatenSet, civ.dayKey, nowMin)
      const xi = drawXi(DRIVE_ID.hunger)
      s.hunger = clamp(
        s.hunger + cfg.hunger.theta * (Bh(nowMin) - s.hunger) * dtH + cfg.hunger.sigma * traits.appetite * sqrtDt * xi,
        0,
        100,
      )
    }

    // energy：活动层叠加 OU（睡眠窗基线 96、θ×2、回血 15/h；醒着按干活/安静分层）
    {
      const xi = drawXi(DRIVE_ID.energy)
      // 昼夜节律因子（2026-12-19，曲线取自时间生物学实测的中间型时型日节律）：
      // 6 点 0.5（醒）→ 8 点 0.8 → 10-12 点 1.0（峰值）→ 14 点 0.7（餐后低谷）
      // → 18 点 0.95（第二峰）→ 22 点 0.7（收尾）→ 0 点 0.5 → 4 点 0.25（最低谷）。
      // 应用：干活耗能 × (2 − 曲线值)——精力旺的时段干活省力，低谷时段干活费劲。
      const circadianEnergy = (nowMin) => {
        const pts = CIRCADIAN_ENERGY_CURVE
        const h = ((nowMin / 60) % 24 + 24) % 24
        for (let k = 0; k < pts.length - 1; k++) {
          if (h >= pts[k][0] && h <= pts[k + 1][0]) {
            const t = (h - pts[k][0]) / (pts[k + 1][0] - pts[k][0] || 1)
            return pts[k][1] + t * (pts[k + 1][1] - pts[k][1])
          }
        }
        return 0.8
      }
      const CIRCADIAN_ENERGY_CURVE = [
        [0, 0.5], [4, 0.25], [6, 0.5], [8, 0.8], [10, 1.0], [12, 0.9],
        [14, 0.7], [16, 0.85], [18, 0.95], [20, 0.9], [22, 0.7], [24, 0.5],
      ]
      const stepEnergy = (part, asleep) => {
        const pDtH = part / 60
        if (pDtH <= 0) return
        const Be = asleep ? cfg.energy.baselineInSleep : ENERGY_BASELINE(nowMin)
        const th = asleep ? cfg.energy.theta * cfg.energy.thetaSleepMul : cfg.energy.theta
        let act = 0
        if (asleep) act = cfg.energy.sleepRecoverPerHour
        else {
          const lastAct = Number(s.lastHostActiveAtMs)
          const working = Number.isFinite(lastAct) && nowMs - lastAct <= cfg.energy.workWindowMin * MIN_MS
          const circ = cfg.energy.circadian?.enabled !== false
            ? Math.max(0.8, Math.min(1.5, 2 - circadianEnergy(nowMin) * (1 + (cfg.energy.circadian?.amp ?? 0.15) * 0.15)))
            : 1
          act = working ? cfg.energy.workPerHour * circ : cfg.energy.restPerHour
        }
        const pSqrt = Math.sqrt(pDtH)
        s.energy = clamp(s.energy + th * (Be - s.energy) * pDtH + act * pDtH + cfg.energy.sigma * pSqrt * xi, 0, 100)
      }
      // 分段序：拍尾在睡眠窗 → 先醒段后睡段；否则先睡段后醒段（确定性）
      const endsAsleep = (() => {
        const len = (((sleepEndMin - sleepStartMin) % 1440) + 1440) % 1440
        if (len === 0) return false
        return ((((nowMin - sleepStartMin) % 1440) + 1440) % 1440) < len
      })()
      if (sleepFrac <= 0) stepEnergy(dtMin, false)
      else if (sleepFrac >= 1) stepEnergy(dtMin, true)
      else if (endsAsleep) {
        stepEnergy(dtMin * (1 - sleepFrac), false)
        stepEnergy(dtMin * sleepFrac, true)
      } else {
        stepEnergy(dtMin * sleepFrac, true)
        stepEnergy(dtMin * (1 - sleepFrac), false)
      }
    }

    // mood：二阶欠阻尼弹簧（§3.3）+ echo 库衰减（Q3 不对称半存期）
    {
      const xi = drawXi(DRIVE_ID.mood)
      const target = traits.moodBase - 0.35 * Math.max(0, s.hunger - 60) - 0.3 * Math.max(0, 30 - s.energy)
      s.moodV += (-cfg.mood.kappa * (s.moodSpring - target) - cfg.mood.gamma * s.moodV) * dtH + cfg.mood.sigma * sqrtDt * xi
      s.moodV = clamp(s.moodV, -cfg.mood.vMax, cfg.mood.vMax)
      s.moodSpring = clamp(s.moodSpring + s.moodV * dtH, -100, 100)
      const lPos = Math.log(2) / cfg.mood.halfLifePosH
      const lNeg = Math.log(2) / cfg.mood.halfLifeNegH
      s.echoPos *= Math.exp(-lPos * dtH)
      s.echoNeg *= Math.exp(-lNeg * dtH)
      if (s.echoPos < 1e-4) s.echoPos = 0
      if (s.echoNeg < 1e-4) s.echoNeg = 0
    }

    // anger：贴地基线 + 高值加速 OU + 缓释（§3.4）
    {
      releasePending(s.pendingA, 'anger', dtMin)
      const Ba = ANGER_BASELINE(nowMin)
      const xi = drawXi(DRIVE_ID.anger)
      const thEff = cfg.anger.theta * (1 + s.anger / cfg.anger.accelDiv)
      s.anger = clamp(s.anger + thEff * (Ba - s.anger) * dtH + cfg.anger.sigma * sqrtDt * xi, 0, 100)
    }

    // sadness：深夜倾斜基线 + 慢衰减高值加速 OU + 缓释（§3.5）
    {
      releasePending(s.pendingS, 'sadness', dtMin)
      const Bs = SADNESS_BASELINE(nowMin)
      const xi = drawXi(DRIVE_ID.sadness)
      const thEff = cfg.sadness.theta * (1 + s.sadness / cfg.sadness.accelDiv)
      s.sadness = clamp(s.sadness + thEff * (Bs - s.sadness) * dtH + cfg.sadness.sigma * sqrtDt * xi, 0, 100)
    }

    // 情绪 7 通道：向各自常态基线一阶指数回落（半存期照配置；无噪声、不碰 seq）
    // G2（生命内核四期，2026-12-19 接线）：生效基线 = 漂移位 chBase[k] 优先、出厂默认兜底；
    // 每拍把通道读数采进 72h 漂移窗（chWin，有界 512）；72h 均值持续偏离出厂基线 >15 →
    // chBase 朝均值方向挪（每拍最多 0.05 × 可塑性，clamp 在出厂 ±20 的护栏内）——
    // 「性格被经历慢慢磨」的机制本体，速率由成长阶段的可塑性调制。
    if (emotionOn) {
      const growthCfg = cfg.growth && typeof cfg.growth === 'object' ? cfg.growth : {}
      const plasticity = plasticityOfCore(s.experience?.phase ?? 'growth', growthCfg)
      for (const k of EMOTION_CHANNELS) {
        const c = emoCfg.channels && typeof emoCfg.channels === 'object' ? emoCfg.channels[k] : null
        const bRaw = Number(c?.baseline)
        const factoryB = Number.isFinite(bRaw) ? clamp(bRaw, 0, 100) : EMOTION_CHANNEL_DEFAULTS[k]
        const chB = Number(s.chBase?.[k])
        const b = Number.isFinite(chB) ? clamp(chB, 0, 100) : factoryB
        const hlRaw = Number(c?.halfLifeMin)
        const hl = Number.isFinite(hlRaw) && hlRaw > 0 ? hlRaw : 60
        const decayed = b + (s.channels[k] - b) * Math.pow(2, -dtMin / hl)
        s.channels[k] = clamp(decayed, 0, 100)
        // G2 采样：读数进漂移窗（push 尾插，512 上限由切片兜住）
        if (!s.chWin || typeof s.chWin !== 'object') s.chWin = {}
        if (!Array.isArray(s.chWin[k])) s.chWin[k] = []
        s.chWin[k].push({ t: Math.floor(nowMs), v: s.channels[k] })
        if (s.chWin[k].length > 512) s.chWin[k] = s.chWin[k].slice(-512)
        // G2 漂移：72h 均值 vs 出厂基线，偏 >15 才动；每拍最多 0.05 × 可塑性。
        // 从尾部倒序累加（新样本权重高、超窗即停——不再全量 filter，长模拟不掉速）
        if (!s.chBase || typeof s.chBase !== 'object') s.chBase = {}
        if (!Number.isFinite(chB)) s.chBase[k] = factoryB
        const hist = s.chWin[k]
        if (hist.length >= 6) {
          const cutoff = nowMs - 72 * 60 * 60 * 1000
          let sum = 0
          let n = 0
          for (let i = hist.length - 1; i >= 0; i--) {
            const e = hist[i]
            if (!e || nowMs - e.t > cutoff) break
            sum += e.v
            n++
          }
          if (n >= 6) {
            const avg = sum / n
            if (Math.abs(avg - factoryB) > 15) {
              const step = 0.05 * plasticity * (avg > factoryB ? 1 : -1)
              const lo = clamp(factoryB - 20, 0, 100)
              const hi = clamp(factoryB + 20, 0, 100)
              s.chBase[k] = clamp(s.chBase[k] + step, lo, hi)
            }
          }
        }
      }
    }

    s.atMs = nowMs

    // 采样环（状态句的「阵」「回光」检测用；有界）
    s.histH.push({ t: nowMs, v: s.hunger })
    if (s.histH.length > 32) s.histH = s.histH.slice(-32)
    s.histE.push({ t: nowMs, v: s.energy })
    if (s.histE.length > 32) s.histE = s.histE.slice(-32)
    // R9 身体观察面板（Amikar 设计）：mood（显示读数 = 弹簧+echo 的收口口径）/anger/sadness
    // 同拍采样——观察面「今日曲线」的数据源。纯读数 push：不进随机消费序（seq 不动），
    // 此刻 anger/sadness 已含两段式缓释的本拍释放，与拍尾收口读数同口径。
    s.histM.push({ t: nowMs, v: computedMood() })
    if (s.histM.length > 32) s.histM = s.histM.slice(-32)
    s.histA.push({ t: nowMs, v: s.anger })
    if (s.histA.length > 32) s.histA = s.histA.slice(-32)
    s.histS.push({ t: nowMs, v: s.sadness })
    if (s.histS.length > 32) s.histS = s.histS.slice(-32)
  }

  // ── ③ 阈值事件句（v1 threshold 骨架 + 滞后回臂） ──
  // what 透传（2026-12-10，plan 2B.1 配套）：v1 的 threshold 行自带 detail.what（index.js 发射处），
  // v2 原先不带 —— remember 侧 deriveStandingBodyStates 认「困」族靠 detail.what==='energy'，
  // 两侧行形状统一（出口 v2-vocab.mjs 透传成 detail）。what 缺省不落键（旧形状零变化）。
  const emitThreshold = (pool, saltKey, what) => emit('threshold', pickVariant(pool, saltKey), null, what ? { what } : undefined)
  if (s.hunger >= 70 && s.armedHunger70) {
    emitThreshold(EVENT_SENTENCES.thresholdHunger, 21, 'hunger')
    s.armedHunger70 = false
  } else if (s.hunger < 60) {
    s.armedHunger70 = true
  }
  if (prevHunger < cfg.shocks.hungerEdge.threshold && s.hunger >= cfg.shocks.hungerEdge.threshold && s.armedHunger75) {
    // §6 行二：饿到线且当餐已错过 → 烦躁归 anger
    if (s.missedCountToday > 0) {
      const drawn = drawRange(cfg.shocks.hungerEdge.aMin, cfg.shocks.hungerEdge.aMax, SALT_EVENT)
      twoStage('anger', drawn / traits.resilience, 'hungerEdge')
      channelShock(emoCfg.eventShocks?.hungerEdge)
      s.armedHunger75 = false
    }
  } else if (s.hunger < cfg.shocks.hungerEdge.rearmBelow) {
    s.armedHunger75 = true
  }
  if (s.energy <= 25 && s.armedEnergy25) {
    emitThreshold(EVENT_SENTENCES.thresholdEnergy, 22, 'energy')
    s.armedEnergy25 = false
  } else if (s.energy > 35) {
    s.armedEnergy25 = true
  }

  // ── ④ 状态生长句（§7.2 桶序固定；Q6 日帽 / 90 分钟间隔在 emitBucket 内） ──
  const histAt = (ring, t) => {
    let best = ring.length ? ring[0].v : null
    for (const r of ring) {
      if (r.t <= t) best = r.v
      else break
    }
    return best
  }
  // 桶一：胃口不振（性格层是原因，词汇是症状，§4.3）
  if (traits.appetite < 0.92 && nowMin >= 600) emitBucket('poorAppetite')
  // 桶二：饿意来阵（20 分钟内上爬 ≥8）
  {
    const was = histAt(s.histH, nowMs - 20 * MIN_MS)
    if (was != null && s.hunger - was >= 8) emitBucket('hungerWave')
  }
  // 桶三：莫名有点烦（§7.2 字面带 [25,45) ∪ 贴地游走上尾；Q9 拍板 A：认「莫名」）。
  // 身体 v2 V2-1 仲裁补（R1）：字面带在 §3.4 贴地动力学（基线 2–6、σ=1.2）下不可达——
  // 事件驱动的 anger 衰减过 25 时必在 2h 归因窗内，桶会永哑。Q9 拍板理由是「贴地游走的
  // 话永远说不出来，身体又哑了」，故并上 anger≥6 且 anger−基线≥2.8（约 2.5σ 上尾）通路；
  // 字面带为其子集。两支都要求近 2h 无负向归因——有归因走事件句，无归因才是「莫名」。
  {
    const noRecentNeg = s.lastNegativeEventAtMs == null || nowMs - s.lastNegativeEventAtMs >= 2 * HOUR_MS
    const band = s.anger >= 25 && s.anger < 45
    const groundTail = s.anger >= 6 && s.anger < 45 && s.anger - ANGER_BASELINE(nowMin) >= 2.8
    if ((band || groundTail) && noRecentNeg) emitBucket('inexplicable')
  }
  // 桶四：心里有点空（字面带 [20,40) ∪ 贴地上尾 ≥2.5，同上）
  {
    const noRecentNeg = s.lastNegativeEventAtMs == null || nowMs - s.lastNegativeEventAtMs >= 2 * HOUR_MS
    const band = s.sadness >= 20 && s.sadness < 40
    const groundTail = s.sadness >= 4 && s.sadness < 40 && s.sadness - SADNESS_BASELINE(nowMin) >= 2.5
    if ((band || groundTail) && noRecentNeg) emitBucket('hollow')
  }
  // 桶七：回光返照（energy 10 分钟内上升 ≥6）
  {
    const was = histAt(s.histE, nowMs - 10 * MIN_MS)
    if (was != null && s.energy - was >= 6) emitBucket('revive')
  }
  // 桶八：午后困谷（13:00–15:00，energy 下穿 75，滞后回臂 78）
  if (nowMin >= 780 && nowMin < 900 && s.energy < 75 && s.dipArmed) {
    if (emitBucket('afternoonDip')) s.dipArmed = false
  } else if (s.energy >= 78) {
    s.dipArmed = true
  }
  // 桶九：状态好（mood ≥25 且今天底色 >2）
  if (computedMood() >= 25 && traits.moodBase > 2) emitBucket('goodMood')

  // —— 收口：显示读数（弹簧 + 记忆库），边界兜底（C0-3）
  s.mood = computedMood()
  s.hunger = clamp(s.hunger, 0, 100)
  s.energy = clamp(s.energy, 0, 100)
  s.anger = clamp(s.anger, 0, 100)
  s.sadness = clamp(s.sadness, 0, 100)
  s.mood = clamp(s.mood, -100, 100)
  s.channels = normalizeChannels(s.channels)

  return { state: s, utterances, shocks }
}

// ════════════════════════ 身体 v2 V2-2 · 配置兼容层（§9.4 / C0-9） ════════════════════════
//
// 目标：现役 v1 config.json（dsh-body/index.js DEFAULTS 形状——meals/tiers 数组、sleep、
// missedGraceMinutes、maxCatchUpHours、tickMs/fastSectionName/denyRoots 等宿主键）**不改一字**
// 喂进 v2 核照常生效。V2-1 的 mergeCfg 是裸深合并：v1 的 meals/tiers 是数组，会把 v2 的
// 同名对象（meals {breakfast…}/tiers {meal:{…}}）整替换掉——三餐锚与饭钱档位全部失明。
// 本层把 v1 键「消化」成 v2 形状（digestV1Cfg），再叠 cfg.v2 子对象覆盖（§9.4：
// 配置基座不换，只加一层过程参数），优先级三层：DEFAULTS_V2 ← v1 键消化 ← cfg.v2.*。
//
// 消化规则（键 → 落点）：
//   meals（数组 [{id,label,at,windowMinutes}]）→ meals.{breakfast,lunch,dinner}（按 id 认槽，
//     at 用 parseHHMM 验合法才收）+ windowMinutes 取三餐最大值（v2 核统一一个窗；取最大
//     最保守——漏餐手术的 deadline 按最宽窗算，不会把还开着窗的餐记成错过）；
//   missedGraceMinutes → meals.graceMinutes（同一把尺：窗关后再等几分钟才算漏）；
//   tiers（数组 [{min,key,label,fill,mood}]）→ tiers.meal.{[key]:{fill,mood}}——**键名照抄
//     v1 key**（full/seven/three/sip）：v2 核按 ev.tier 查表，键是数据不是代码契约，照抄
//     才能让现役事件流里的 v1 tierKey 查到 v1 的 fill/mood（v1 full=40，不是 v2 默认 full=30）；
//   sleep {start,end} → 同形状透传（只收 parseHHMM 合法字段，字符串原样不重写）；
//   maxCatchUpHours（小时）→ maxTickMinutes（分钟）：12h 回看钳语义对位（×60 取整）；
//   其余 v1 宿主键（tickMs/dataDir/fast*/denyRoots/targetRoot/rates/initial/…）v2 核不认识，
//     静默搁置——喂与不喂核输出逐位相同（钉在 test/body-v2-config.test.mjs）。
//     rates/initial 不消化是刻意的：v1 固定斜率参数与 v2 OU 过程参数语义不同构，强映射无依据；
//     v1 状态迁移走 migrateStateV1toV2，不借 initial。
//
// 纯函数：不改入参（digest 全只读；cfg.v2 层对象可能与新配置共享嵌套引用——承 mergeCfg
// 同族行为，调用方要改配置请整体重建，不要 mutate 出口嵌套对象）。

/** v2 覆盖层深合并：与 mergeCfg 内部 deep 同构（对象深并、数组/标量整替换、undefined 跳过），独立定义、V2-1 区块零改动 */
function deepInto(b, v) {
  if (v && typeof v === 'object' && !Array.isArray(v) && b && typeof b === 'object' && !Array.isArray(b)) {
    const out = { ...b }
    for (const k of Object.keys(v)) out[k] = deepInto(b[k], v[k])
    return out
  }
  return v === undefined ? b : v
}

/** v1 键消化：只产 v2 认识的顶层键；认不出的槽/档/字段跳过（走 DEFAULTS_V2 默认），不炸不猜 */
function digestV1Cfg(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  if (Array.isArray(raw.meals)) {
    const meals = {}
    let winMax = 0
    for (const id of ['breakfast', 'lunch', 'dinner']) {
      const m = raw.meals.find((x) => x && typeof x === 'object' && String(x.id) === id)
      if (!m) continue
      const at = String(m.at ?? '').trim()
      if (parseHHMM(at) == null) continue
      meals[id] = at
      const w = Number(m.windowMinutes)
      if (Number.isFinite(w) && w > 0) winMax = Math.max(winMax, w)
    }
    if (meals.breakfast != null || meals.lunch != null || meals.dinner != null) {
      const box = { ...meals }
      if (winMax > 0) box.windowMinutes = winMax
      out.meals = box
    }
  }
  const grace = Number(raw.missedGraceMinutes)
  if (Number.isFinite(grace) && grace >= 0) {
    if (out.meals) out.meals.graceMinutes = grace
    else out.meals = { graceMinutes: grace }
  }
  if (Array.isArray(raw.tiers)) {
    const meal = {}
    for (const t of raw.tiers) {
      if (!t || typeof t !== 'object') continue
      const key = String(t.key ?? '').trim()
      if (!key) continue
      const row = {}
      const fill = Number(t.fill)
      const mood = Number(t.mood)
      if (Number.isFinite(fill)) row.fill = fill
      if (Number.isFinite(mood)) row.mood = mood
      if ('fill' in row || 'mood' in row) meal[key] = row
    }
    if (Object.keys(meal).length) out.tiers = { meal }
  }
  if (raw.sleep && typeof raw.sleep === 'object' && !Array.isArray(raw.sleep)) {
    const sleep = {}
    for (const k of ['start', 'end']) {
      const v = String(raw.sleep[k] ?? '').trim()
      if (parseHHMM(v) != null) sleep[k] = v
    }
    if (sleep.start != null || sleep.end != null) out.sleep = sleep
  }
  const catchUp = Number(raw.maxCatchUpHours)
  if (Number.isFinite(catchUp) && catchUp > 0) out.maxTickMinutes = Math.round(catchUp * 60)
  return out
}

/**
 * mergeV2Cfg(cfgRaw) —— 兼容入口（§9.4）：现役 v1 config 原样喂入，出口是纯 v2 形状。
 *   三层优先级：DEFAULTS_V2 ← v1 键消化（digestV1Cfg）← cfg.v2.* 覆盖（§9.4 cfg.v2 子对象面）。
 *   cfg.v2.* 是唯一的 v2 过程参数通道（v2 形状键不在顶层消化面上）；cfgRaw 为空/非对象 → 纯默认。
 *   本批（V2-2）只落消化与覆盖：标量区间校验是设置页 EDITABLE 白名单的职责（report.js 范式），
 *   核内坏值兜底靠 clamp（C0-3）——坏数字喂进来不炸、五驱力不出界（钉在 config 测试）。
 */
export function mergeV2Cfg(cfgRaw) {
  const raw = cfgRaw && typeof cfgRaw === 'object' && !Array.isArray(cfgRaw) ? cfgRaw : {}
  const v2 = raw.v2 && typeof raw.v2 === 'object' && !Array.isArray(raw.v2) ? raw.v2 : {}
  let out = mergeCfg(digestV1Cfg(raw)) // 第一层：DEFAULTS_V2 ← v1 消化（复用 V2-1 深合并，其 base=DEFAULTS_V2）
  for (const k of Object.keys(v2)) {
    if (v2[k] === undefined) continue
    out[k] = deepInto(out[k], v2[k])
  }
  return out
}

// ════════════════════════ 身体 v2 V2-2 · state v1→v2 迁移（C0-9 后半） ════════════════════════
//
// migrateStateV1toV2(v1State, nowMs, daySeed) —— v1 state.json（body.js defaultState 形状，
// 时刻全是 ISO 字符串）→ 纯 v2 状态形状。字段逐项映射 + 坏值钳位兜底 + **迁移零跳变**：
//
//   零跳变的机制：v1.mood 直入 moodSpring、moodV=0、echoPos=echoNeg=0 → 迁移后显示读数
//   mood = spring + echoPos − echoNeg ≡ v1.mood（逐位）；五大驱力标量原值钳位搬运，弹簧/记忆库
//   从零出发不引入额外偏置——首拍位移只剩 OU 一拍的自然动力学（回归 + σ√dt 噪声），容差内。
//
//   seq 的迁移相位 = daySeed >>> 0：v1 没有随机消费序，迁移给它一个由日种子决定的确定初值——
//   同 (v1State, nowMs, daySeed) 两次迁移逐位相同（重放四元组自洽，§8.5），跨日迁移相位不同。
//
//   阈值句武装（armed）按「读数不在核内回臂带内则不武装」推导：armedHunger70 = hunger<60、
//   armedHunger75 = hunger<65（rearmBelow）、armedEnergy25 = energy>35——精确对齐 v1「越过线
//   那拍才记一句」的语义，迁移拍不会把 v1 时代已经报过的饿/困再喊一遍。
//
//   丢弃面（v1 有、v2 核无、且不归核管的键）：lastSeenBalance（余额是适配层输入）、
//   moodEventsConsumed（mood-events 游标，接线批随适配层走）、missedKeys/lastMissedLabels
//   （v2 漏餐走 missed 事件流带 labels）、mealsToday 之外的宿主信号。迁移输出是纯 v2 形状。
//
//   坏 v1 兜底：整体非对象 → 纯默认；单字段缺失/null/空串/非数字 → 该字段走默认初值
//   （与 DEFAULT_INITIAL 同值；Number(null)=0 的陷阱要挡掉——null 是「缺失」不是「饿瘪」）；
//   超界 → clamp 进域；时刻解析失败 → 该时刻字段置 null（不谎报），atMs 兜迁移时刻。
export function migrateStateV1toV2(v1State, nowMs, daySeed) {
  const base = defaultStateV2(nowMs)
  const nowN = Number(nowMs)
  const nowT = Number.isFinite(nowN) && nowN > 0 ? Math.floor(nowN) : 0
  if (!v1State || typeof v1State !== 'object') return base
  const num = (v, d) => {
    const n = Number(v)
    return Number.isFinite(n) ? n : d
  }
  const msOf = (iso) => {
    if (typeof iso === 'number') return Number.isFinite(iso) && iso > 0 ? Math.floor(iso) : null
    if (typeof iso !== 'string') return null
    const t = Date.parse(iso)
    return Number.isFinite(t) ? t : null
  }
  // 五驱力：有效则钳位搬运，缺失/null/空串/非数字则默认（hunger 25 / energy 78 / mood 0 / anger 0 / sadness 0）
  const drive = (v, d, lo, hi) => (v != null && v !== '' && Number.isFinite(Number(v)) ? clamp(v, lo, hi) : d)
  const hunger = drive(v1State.hunger, base.hunger, 0, 100)
  const energy = drive(v1State.energy, base.energy, 0, 100)
  const mood = drive(v1State.mood, base.mood, -100, 100)
  const anger = drive(v1State.anger, base.anger, 0, 100)
  const sadness = drive(v1State.sadness, base.sadness, 0, 100)
  const atMs = msOf(v1State.lastTick) ?? nowT
  // v1.missed 是「已错过未补的餐名数组」→ v2 missedCountToday（当日错过计数）；老版本存过数字
  const missedRaw = v1State.missed
  const missedCount = Array.isArray(missedRaw)
    ? missedRaw.length
    : Number.isFinite(Number(missedRaw))
      ? clamp(Math.floor(Number(missedRaw)), 0, 3)
      : 0
  // v1 lastMeal {at:ISO,id,label,tier,tierLabel,fill,balance,topUp} → v2 {atMs,id,label,tier,fill}
  const convMeal = (lm) => {
    if (!lm || typeof lm !== 'object') return null
    const at = msOf(lm.at)
    if (at == null) return null // 时刻认不出：整条丢弃（不谎报吃饭时刻）
    return { atMs: at, id: String(lm.id ?? ''), label: stripDigits(lm.label ?? ''), tier: String(lm.tier ?? ''), fill: num(lm.fill, 0) }
  }
  // v1 lastTopUp {at:ISO,amount,fill,mood,tierLabel} → v2 {atMs,amount,fill,mood,tierLabel}
  const convTopUp = (lt) => {
    if (!lt || typeof lt !== 'object') return null
    const at = msOf(lt.at)
    if (at == null) return null
    return { atMs: at, amount: num(lt.amount, 0), fill: num(lt.fill, 0), mood: num(lt.mood, 0), tierLabel: stripDigits(lt.tierLabel ?? '') }
  }
  // lastMoodEvent：时刻换轴（at→atMs），其余账面字段原样保留（渲染/排查用）
  const convMoodEvent = (le) => {
    if (!le || typeof le !== 'object') return null
    const at = msOf(le.at)
    if (at == null) return null
    const rest = { ...le }
    delete rest.at
    return { ...rest, atMs: at }
  }
  const seedN = Number(daySeed)
  return {
    v: 2,
    seq: Number.isFinite(seedN) ? seedN >>> 0 : 0, // 迁移随机相位（日种子派生，同输入逐位同）
    atMs,
    dayKey: '', // 首拍日滚转设置（不预读钟）
    hunger,
    energy,
    moodSpring: mood, // 零跳变核心：v1.mood 直入弹簧
    moodV: 0,
    echoPos: 0,
    echoNeg: 0,
    mood, // 显示读数与弹簧同值（echo 全零），迁移瞬间读数逐位不变
    anger,
    sadness,
    channels: { ...EMOTION_CHANNEL_DEFAULTS }, // 情绪 7 通道：迁移从常态基线起（不虚报 v1 时代没有的底色）
    dayMoodEventSum: 0,
    mealsEaten: Array.isArray(v1State.mealsToday)
      ? v1State.mealsToday.filter((k) => typeof k === 'string' && k).slice(-64)
      : [], // 槽键同形（`${dayKey}:${mealId}`，v1 mealSlotDayKey 与 v2 eatMeal 同构）
    missedCountToday: missedCount,
    lastMissedAtMs: msOf(v1State.lastMissedAt),
    silenceCountToday: 0,
    lastSilenceAtMs: null,
    lastNegativeEventAtMs: null,
    lastHostActiveAtMs: msOf(v1State.lastActiveAt),
    pendingA: [],
    pendingS: [],
    armedHunger70: hunger < 60, // 回臂带推导：在带上/带内不武装（防迁移拍重复报）
    armedHunger75: hunger < 65,
    armedEnergy25: energy > 35,
    dipArmed: true,
    buckets: {}, // 词汇日账清零：状态生长句从迁移日重新起算（初值推导）
    stateEmitCountToday: 0,
    lastStateEmitMs: 0,
    histH: [],
    histE: [],
    histM: [], // R9 身体观察面板（Amikar 设计）：观察曲线环，迁移从零起采
    histA: [],
    histS: [],
    recentTexts: [],
    topUpCount: Math.max(0, Math.floor(num(v1State.topUpCount, 0))),
    lastTopUp: convTopUp(v1State.lastTopUp),
    lastMeal: convMeal(v1State.lastMeal),
    lastMoodEvent: convMoodEvent(v1State.lastMoodEvent),
    // 生命内核四期（G1–G3）状态面：迁移零跳变——与 defaultStateV2 同默认（M-3 钉要求逐字段对齐）
    experience: { points: 0, phase: 'growth', ledgerLastAtMs: 0 },
    chBase: {},
    chWin: {},
    shape: { pending: [], watch: [], bigShots: [] },
  }
}
