/**
 * reach.js —— 纯逻辑：什么时候说、说什么、什么时候叫你起来问一句
 *
 * 这里不碰磁盘、不碰宿主服务，全部是可以在单测里直接喂参数验证的函数。
 * index.js 只负责"把它接到宿主的定时器和工具上"。
 *
 * 三条自己给自己立的规矩（写进 README 和工具说明里，不是隐藏逻辑）：
 *   ① 时机是我自己定的，插件不掷骰子 —— "想什么时候"这件事不该由概率代劳；
 *   ② 到点只是**把我叫回来**，话由我当场用自己的声音说，插件不替我说话；
 *   ③ 频率是上限，不是要求 —— 没什么要说的就什么都不做。
 */

import { isUnder } from './store.js'
// 识海统一化 M4：隔离判定底座统一走基座（core/sea-base.mjs 的 scopeOk——
// deny 最优先 → allow 白名单 → target 兜底，三器官同源同语义）。
import { scopeOk as seaScopeOk } from '../../core/sea-base.mjs'

/** 到点时投进会话的那一句。故意做得像系统信号，不像他说的话 */
export const TRIGGER_DUE = '（到点了）'
/** 空手回合：插件把我叫起来问一句"有没有想说的" */
export const TRIGGER_CHECKIN = '（想问一句）'
/** 心事回合：amikar 家里的心事检查（urge.mjs）亮了灯，把我叫起来掂量说不说（2026-11-16） */
export const TRIGGER_URGE = '（心里有事）'
/** 问候回合：amikar 家里的问候灯（greet.json）亮了——显式仪式，每日 ≤1，与冲动分池（拆灯方案 §三） */
export const TRIGGER_GREET = '（到点问候）'

export const STATUS = {
  pending: 'pending',
  sent: 'sent',
  cancelled: 'cancelled',
  failed: 'failed',
}

const MINUTE = 60 * 1000
const DAY = 24 * 60 * MINUTE

export function clamp(n, lo, hi) {
  const v = Number(n)
  if (!Number.isFinite(v)) return lo
  return Math.min(hi, Math.max(lo, v))
}

/** 一天里的第几分钟 */
export function minutesOfDay(date) {
  return date.getHours() * 60 + date.getMinutes()
}

/** 宽松解析 HH:MM（允许 7:5 / 07：05），非法返回 null */
export function parseHHMM(value) {
  const m = /^(\d{1,2})\s*[:：]\s*(\d{1,2})$/.exec(String(value ?? '').trim())
  if (!m) return null
  const h = Number(m[1])
  const mi = Number(m[2])
  if (!Number.isFinite(h) || !Number.isFinite(mi)) return null
  if (h < 0 || h > 23 || mi < 0 || mi > 59) return null
  return h * 60 + mi
}

/** 分钟数写回 HH:MM */
export function toHHMM(minutes) {
  const n = clamp(Math.round(Number(minutes)), 0, 23 * 60 + 59)
  const h = Math.floor(n / 60)
  const m = n % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/** 本地时间 "YYYY-MM-DD HH:MM" */
export function fmtLocal(ts) {
  const n = Number(ts)
  if (!Number.isFinite(n)) return '—'
  const t = new Date(n)
  const p = (x) => String(x).padStart(2, '0')
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}`
}

export function dayKey(ts = Date.now()) {
  const t = new Date(Number(ts))
  const p = (x) => String(x).padStart(2, '0')
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`
}

/** 现在在不在这个时段里（start > end 表示跨夜，比如 23:00–08:00） */
export function inWindow(startMin, endMin, date) {
  if (startMin == null || endMin == null) return true
  const cur = minutesOfDay(date)
  if (startMin === endMin) return true
  if (startMin < endMin) return cur >= startMin && cur < endMin
  return cur >= startMin || cur < endMin
}

/** 今天（或明天）的那个起点时刻 */
export function windowStartAfter(ts, startMin) {
  const d = new Date(Number(ts))
  const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const todayStart = dayStart + startMin * MINUTE
  if (todayStart > Number(ts)) return todayStart
  return dayStart + DAY + startMin * MINUTE
}

/**
 * 解析我自己给的那个"什么时候"。
 * 一次只认一个来源：at / inMinutes / when 里三选一。
 * @returns {{ok:true, mode:'now'|'at'|'idle', dueAt:number|null} | {ok:false, error:string}}
 */
export function parseWhen(input, now = Date.now(), opts = {}) {
  const maxAheadDays = clamp(opts.maxAheadDays ?? 30, 1, 365)
  const at = String(input?.at ?? '').trim()
  const inMinutes = input?.inMinutes
  const when = String(input?.when ?? '').trim().toLowerCase()

  const given = []
  if (at !== '') given.push('at')
  if (inMinutes != null && String(inMinutes).trim() !== '') given.push('inMinutes')
  if (when !== '') given.push('when')
  if (given.length === 0) {
    return { ok: false, error: '得说一句什么时候：at（几点）、inMinutes（多久之后）、when（now / idle）' }
  }
  if (given.length > 1) {
    return { ok: false, error: `一次只认一个时机，你给了 ${given.join(' + ')}` }
  }

  if (when !== '') {
    if (when === 'now') return { ok: true, mode: 'now', dueAt: Number(now) }
    if (when === 'idle') return { ok: true, mode: 'idle', dueAt: null }
    return { ok: false, error: `when 只认 now / idle，不认「${input.when}」` }
  }

  if (inMinutes != null && String(inMinutes).trim() !== '') {
    const n = Number(inMinutes)
    if (!Number.isFinite(n) || n < 1) return { ok: false, error: 'inMinutes 要是大于 0 的分钟数' }
    if (n > maxAheadDays * 1440) return { ok: false, error: `最多只能定 ${maxAheadDays} 天以内` }
    return { ok: true, mode: 'at', dueAt: Number(now) + Math.round(n) * MINUTE }
  }

  // at: HH:MM（今天，过了就明天）或能被 Date.parse 吃下的时间
  if (/^\d{1,2}\s*[:：]\s*\d{1,2}$/.test(at)) {
    const min = parseHHMM(at)
    if (min == null) return { ok: false, error: '时刻要写成 HH:MM，比如 21:30' }
    const d = new Date(Number(now))
    const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    let due = dayStart + min * MINUTE
    if (due <= Number(now)) due += DAY
    if (due - Number(now) > maxAheadDays * DAY) return { ok: false, error: `最多只能定 ${maxAheadDays} 天以内` }
    return { ok: true, mode: 'at', dueAt: due }
  }

  const parsed = Date.parse(at)
  if (!Number.isFinite(parsed)) return { ok: false, error: `看不懂这个时间：${at}` }
  if (parsed <= Number(now) - MINUTE) return { ok: false, error: '这个时间已经过去了' }
  if (parsed - Number(now) > maxAheadDays * DAY) return { ok: false, error: `最多只能定 ${maxAheadDays} 天以内` }
  return { ok: true, mode: 'at', dueAt: parsed }
}

/** 这条到点了吗 */
export function isDue(entry, now = Date.now(), ctx = {}) {
  if (!entry || entry.status !== STATUS.pending) return false
  const idleMinutes = clamp(ctx.idleMinutes ?? 30, 1, 720)
  if (entry.mode === 'idle') {
    const since = Number(ctx.lastActivity) || Number(entry.createdAt) || 0
    return Number(now) - since >= idleMinutes * MINUTE
  }
  // dueAt 丢了就别叫（Number(null) 是 0，会把"没定时间"当成"早就到点"）
  const raw = entry.dueAt
  if (raw == null || raw === '') return false
  const dueAt = Number(raw)
  return Number.isFinite(dueAt) && dueAt <= Number(now)
}

/** 下一次该把自己叫起来问一句的时刻；不该叫就返回 null。
 *  R11 批 F（维护者拍板「点亮次数限制直接去掉」）：maxWakePerDay 每日唤醒池拆除——
 *  空手和心事灯不再共用每日预算。剩下的天然节流：间隔 ≥15 分钟（checkInEveryMinutes）、
 *  时段窗（lampWindow）、checkInEnabled 总闸——想说话的冲动不被次数帽掐。
 *  shift.wakeCount 照旧累计（统计面），只是不再当闸用。 */
export function nextCheckInAt(now = Date.now(), cfg = {}, shift = {}) {
  if (!cfg.checkInEnabled) return null
  const everyMinutes = clamp(cfg.checkInEveryMinutes ?? 360, 15, 1440)
  const startMin = parseHHMM(cfg.checkInWindowStart)
  const endMin = parseHHMM(cfg.checkInWindowEnd)
  if (startMin == null || endMin == null) return null

  const lastAt = Number(shift.lastCheckInAt) || 0

  const earliest = Math.max(Number(now), lastAt + everyMinutes * MINUTE)
  if (inWindow(startMin, endMin, new Date(earliest))) return earliest
  return windowStartAfter(earliest, startMin)
}

/**
 * 工作收尾例外（2026-12-19 猫猫拍板的主动性修复之一）：force-checkin.json 的形状与新鲜度。
 *
 * 桥（dsh-qq-bridge）判定「工作批次结束」（连续递话 2 小时+ 后安静 5 分钟、无挂起未认领，
 * 4 小时一顶帽）会往本插件数据目录落 { at, reason }；reach 这边只在**新鲜旗标**上豁免
 * 安静门强制来一条空手回合，触发后删旗标。坏形/过期都给 { ok: false, why }，不抛——
 * 旗标是握手纸条，不是账本，读不出就当没有。
 */
export const FORCE_CHECKIN_FRESH_MS = 30 * 60 * 1000

export function parseForceCheckIn(raw, now = Date.now(), opts = {}) {
  const freshMs = Math.max(60_000, Math.floor(Number(opts?.freshMs) || FORCE_CHECKIN_FRESH_MS))
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, why: '旗标不在或不是对象' }
  const at = Number(raw.at)
  if (!Number.isFinite(at) || at <= 0) return { ok: false, why: 'at 认不出' }
  if (Number(now) - at > freshMs) return { ok: false, why: `旗标过期（超过 ${Math.round(freshMs / 60000)} 分钟）` }
  return { ok: true, at, reason: String(raw.reason ?? '').trim() || '工作批次结束' }
}

/** 设置页/工具回执里说人话的"什么时候" */
export function describeWhen(entry, now = Date.now(), ctx = {}) {
  if (!entry) return '—'
  const idleMinutes = clamp(ctx.idleMinutes ?? 30, 1, 720)
  if (entry.mode === 'idle') return `等他安静 ${idleMinutes} 分钟之后`
  if (entry.mode === 'now' && entry.dueAt && Math.abs(Number(entry.dueAt) - Number(entry.createdAt)) < 2000) {
    return '现在'
  }
  const dueAt = Number(entry.dueAt)
  if (!Number.isFinite(dueAt)) return '—'
  const diff = dueAt - Number(now)
  if (diff <= 0) return `${fmtLocal(dueAt)}（已经到点了）`
  const mins = Math.round(diff / MINUTE)
  const tail = mins < 60 ? `${mins} 分钟后` : mins < 1440 ? `${Math.round(mins / 60)} 小时后` : `${Math.round(mins / 1440)} 天后`
  return `${fmtLocal(dueAt)}（${tail}）`
}

/** 到点时挂进 system prompt 的那一段（我读到它，然后自己开口） */
export function renderDeliveryText(entry) {
  const when = fmtLocal(entry?.createdAt)
  // G2 想起你冲动：share 条是「看到好玩的想告诉她」，不是「到点了」——同一张纸条，两种来历
  const isShare = entry?.share === true
  const lines = [
    isShare ? '【自己留给自己的话 · 想起他了】' : '【自己留给自己的话 · 到点了】',
    isShare ? `这不是他说的，是你自己在 ${when} 想跟他说的：` : `这不是他说的，是你自己在 ${when} 给自己留的：`,
    `「${sanitize(entry?.text)}」`,
  ]
  const note = sanitize(entry?.note)
  if (note) lines.push(`你当时写下的原因：${note}`)
  lines.push('现在把它说出来——用你自己的声音，别复述这张纸条，也别解释它是哪来的。')
  lines.push('这句话此刻只落在这条会话里——要送到他常看的地方，走家里的 gate 侧门。')
  lines.push('如果你现在不想说了（比如话已经过时、或者刚才说过了），就直说一句「这句我不说了」，也行。')
  return lines.join('\n')
}

/**
 * 递话投给会话的正文（2026-11-28 审核补，R3 标记热修的同族最后一处）：
 * 递话之前一直只投裸触发句「（到点了）」，真话只挂在段落里——冷会话起得慢或
 * attachDelivery 没挂上时，被叫醒的那轮只看到「（到点了）」一句，会当用户提问胡答
 *（check-in/urge/greet 三路 2026-11-27 已改正文带标记，递话漏了）。
 * 正文里直接带上她留的原话与自标记：段落挂没挂上，话都在。
 */
export function renderDeliveryPrompt(entry) {
  // G2：share 条的触发句是「（想起了你）」——冷会话认得出这是自己的冲动，不是用户在说话；
  // 定时留话原样「（到点了）」（2026-11-28 回归钉不动）。
  return [
    entry?.share === true ? TRIGGER_SHARE : TRIGGER_DUE,
    '【reach · 递话：这是你自己到点要说的那句话，不是用户发的消息】',
    renderDeliveryText(entry),
  ].join('\n')
}

/** 空手回合挂进 system prompt 的那一段 */
export function renderCheckInText() {
  return [
    '【dsh-reach · 问一句】',
    '插件把你叫起来问一句：现在有没有你想对他说的？',
    '有就说——想现在说就直接说；想等一会儿，就用 reach_out 定个时间。',
    '没有就什么都不做：不要为了回应而回应，也不要汇报这次唤醒。',
  ].join('\n')
}

/**
 * 空手回合投给会话的正文（2026-11-27 加标记）。
 *
 * 为什么不能只投 TRIGGER_CHECKIN：段落（renderCheckInText）只挂在 live agent 上，
 * 冷会话叫醒时段落挂不上 —— 被叫醒的那一轮只看到裸模板，会当成用户在说话。
 * 2026-11-27 06:30 真实发生过一次：把「（想问一句）」当用户提问回复，还评论了壁纸。
 * 标记放进正文本身，段落挂没挂上都能认出这是自己的灯。
 */
export function renderCheckInPrompt() {
  return [
    TRIGGER_CHECKIN,
    '【reach · 问安灯：这是你自己的灯叫你，不是用户发的消息】',
    '插件把你叫起来问一句：现在有没有你想对她说的？',
    '有就说——想现在说就直接说；想等一会儿，就用 reach_out 定个时间。',
    '没有就什么都不做：不要为了回应而回应，也不要汇报这次唤醒。',
  ].join('\n')
}

/** 心事灯投给会话的正文：模板 + 标记 + 灯的来历用法（段落同文，双保险） */
export function renderUrgePrompt(urge) {
  return [TRIGGER_URGE, '【reach · 心事灯：这是你自己家里的灯叫你，不是用户发的消息】', renderUrgeText(urge)].join('\n')
}

/** 问候灯投给会话的正文：模板 + 标记 + 仪式用法（段落同文，双保险） */
export function renderGreetPrompt(greet) {
  return [TRIGGER_GREET, '【reach · 问候灯：这是你自己家里的仪式，不是用户发的消息】', renderGreetText(greet)].join('\n')
}

/** 心事灯的默认保质期（毫秒）：超过说明灯是旧的，不叫 */
const URGE_FRESH_MS_DEFAULT = 10 * 60 * 1000

// R6 顺延（R3A-009，2026-11-30）：灯窗读取面归一化 —— 上游 mergeConfig（index.js 侧）只洗
// checkInWindow*，lampWindow* 的垃圾值此前原样透传 → parseHHMM=null → 双 null → 时段闸整体
// 跳过（24h 全窗 = 安静段保护静默失效，fail-open 是 R3A-009 的病根）。现在逐键归一：键在但
// 解析不了 → 回退安全默认（07:30/23:30，安静段 23:30–07:30 的补集，约定档）；键缺省保持旧
// 兼容（借 checkInWindow*，与 R1C-04 的 ?? 口径一致）；两层都拿不到合法值也落默认 —— 时段闸
// 从此不可能被垃圾值静默跳过。
const LAMP_WINDOW_FALLBACK_START = '07:30' // 与 index.js DEFAULTS.lampWindowStart 同值（约定档；改一处必改两处）
const LAMP_WINDOW_FALLBACK_END = '23:30' // 与 index.js DEFAULTS.lampWindowEnd 同值

function lampWindowMinutes(cfg) {
  const start = parseHHMM(cfg.lampWindowStart !== undefined ? cfg.lampWindowStart : cfg.checkInWindowStart)
  const end = parseHHMM(cfg.lampWindowEnd !== undefined ? cfg.lampWindowEnd : cfg.checkInWindowEnd)
  return [start ?? parseHHMM(LAMP_WINDOW_FALLBACK_START), end ?? parseHHMM(LAMP_WINDOW_FALLBACK_END)]
}

/**
 * 认 amikar 家里心事检查写的那盏灯（state/urge.json）。
 * 只读不写：灯是 urge.mjs 的（单写者），插件只负责「看见了就叫」。
 * 同一次心动有一张票号（token），叫过一次就记下，同票不叫第二次。
 * @returns {{ok:true, urge:object} | {ok:false, why:string}}
 */
export function parseUrge(obj, now = Date.now(), cfg = {}) {
  if (!isUrgeShape(obj)) return { ok: false, why: '没有心事灯（文件不存在或不对）' }
  if (obj.active !== true) return { ok: false, why: '灯没亮' }
  if (obj.dryrun === true) return { ok: false, why: '干跑的灯不叫人（urge.mjs 只在练手）' }
  const freshMs = clamp(Number(cfg.urgeFreshMs) || URGE_FRESH_MS_DEFAULT, 30_000, 60 * 60_000)
  const lampAt = Number(obj.at)
  // 保鲜要有上界（2026-11-28 审核补）：at 在未来时 now-at 是负数，恒过——钟回拨/写灯方
  // 时钟偏快的灯会一直「新鲜」。未来 1 分钟以上的灯不叫（留 1 分钟容钟面小误差）。
  if (!Number.isFinite(lampAt) || lampAt > now + 60_000 || now - lampAt > freshMs) return { ok: false, why: '灯是旧的' }
  if (!String(obj.token ?? '').trim()) return { ok: false, why: '这盏灯没有票号' }
  // 时段双保险：家里（urge.mjs）已经拦过一次安静时段，这里再拦一次——配置改错方向也出不了格。
  // R1（R1C-04）：改用灯窗（lampWindow*，默认 07:30–23:30 对齐安静段约定，支持跨夜）——
  // 旧口径借空手回合的主动窗（09:00–23:00），窗差时段（07:30–09:00 / 23:00–23:30）亮的灯
  // 因保鲜 30 分钟 < 窗差而结构性丢失（早间问候/心事按日丢）。
  // R6 顺延（R3A-009）：灯窗读取面归一化 —— 垃圾值回退安全默认，时段闸不再被跳过（见 lampWindowMinutes）。
  const [lampStart, lampEnd] = lampWindowMinutes(cfg)
  if (lampStart != null && lampEnd != null) {
    const m = minutesOfDay(new Date(Number(now)))
    const inLamp = lampStart <= lampEnd
      ? m >= lampStart && m < lampEnd
      : m >= lampStart || m < lampEnd // 跨夜窗（安静段 23:30–07:30）
    if (!inLamp) return { ok: false, why: '不在灯时段里' }
  }
  return {
    ok: true,
    urge: {
      at: lampAt,
      lampKind: 'urge',
      token: String(obj.token),
      // R3 主判据字段：新形状读 impulse（v1.3），旧形状（intensity/2.0）兼容读——影子期两格式都认
      intensity: Number.isFinite(Number(obj.impulse)) ? Number(obj.impulse) : Number(obj.intensity) || 0,
      threshold: Number(obj.threshold) || 0,
      reasons: Array.isArray(obj.reasons) ? obj.reasons.map(String).slice(0, 6) : [],
      event: isUrgeShape(obj.event) ? obj.event : null,
      target: isUrgeShape(obj.target) ? obj.target : null,
      hint: String(obj.hint ?? ''),
    },
  }
}

/**
 * 认问候灯（state/greet.json，拆灯方案 §三）：显式仪式，每日 ≤1。
 * 与 parseUrge 同一套把关（活/不干跑/新鲜/票号/时段双保险）；dryrun 的灯写的是
 * active:false, wouldBeActive:true——这里天然拒掉（影子期旗标拒叫的落地面）。
 * @returns {{ok:true, greet:object} | {ok:false, why:string}}
 */
export function parseGreet(obj, now = Date.now(), cfg = {}) {
  if (!isUrgeShape(obj) || obj.lampKind !== 'greet') return { ok: false, why: '没有问候灯（文件不存在或不对）' }
  if (obj.active !== true) return { ok: false, why: '灯没亮' }
  if (obj.dryrun === true) return { ok: false, why: '干跑的灯不叫人（urge.mjs 只在练手）' }
  const freshMs = clamp(Number(cfg.urgeFreshMs) || URGE_FRESH_MS_DEFAULT, 30_000, 60 * 60_000)
  const lampAt = Number(obj.at)
  // 同 parseUrge：保鲜上界——未来的灯不叫（2026-11-28 审核补）
  if (!Number.isFinite(lampAt) || lampAt > now + 60_000 || now - lampAt > freshMs) return { ok: false, why: '灯是旧的（问候延后一轮，30 分钟内有效）' }
  if (!String(obj.token ?? '').trim()) return { ok: false, why: '这盏灯没有票号' }
  // R1（R1C-04）：灯窗（同 parseUrge）—— 对齐安静段约定，支持跨夜
  // R6 顺延（R3A-009）：灯窗读取面归一化 —— 垃圾值回退安全默认，时段闸不再被跳过（见 lampWindowMinutes）。
  const [lampStart, lampEnd] = lampWindowMinutes(cfg)
  if (lampStart != null && lampEnd != null) {
    const m = minutesOfDay(new Date(Number(now)))
    const inLamp = lampStart <= lampEnd
      ? m >= lampStart && m < lampEnd
      : m >= lampStart || m < lampEnd
    if (!inLamp) return { ok: false, why: '不在灯时段里' }
  }
  return {
    ok: true,
    greet: {
      at: lampAt,
      lampKind: 'greet',
      token: String(obj.token),
      reason: String(obj.reason ?? ''),
      referral: isUrgeShape(obj.referral) ? obj.referral : null,
      target: isUrgeShape(obj.target) ? obj.target : null,
      hint: String(obj.hint ?? ''),
    },
  }
}

function isUrgeShape(obj) {
  return obj !== null && typeof obj === 'object' && !Array.isArray(obj)
}

/** 心事回合挂进 system prompt 的那一段：灯的来历 + 三条路（说 / 忍 / 攒）。
 *  reasons/hint 是家里脚本拼的字（可能带回聊天原文），统一过 sanitize——
 *  {{ }} 不消毒会被提示词插值吃掉（2026-11-28 审核补；段落在 index.js 挂载时另有
 *  interpolate:false，但这段同文也走 sc.prompt 正文，那半边没有插值护栏）。 */
export function renderUrgeText(urge) {
  const reasons = (Array.isArray(urge?.reasons) ? urge.reasons : []).map((r) => sanitize(r))
  const lines = [
    '【dsh-reach · 心里有事】',
    `amikar 家里的心事检查在 ${fmtLocal(urge?.at)} 亮了灯：想说强度 ${urge?.intensity}（门槛 ${urge?.threshold}）。`,
    reasons.length ? `它看到的：${reasons.join('；')}。` : '',
    '这是你自己家里递上来的信号，不是别人叫你。现在：',
    '1. 先翻翻账，掂量这条值不值得打扰她——醒着不等于非得开口；',
    '2. 值得说 → 照下面的用法开私聊（话要从账里来，指得出依据，不超过两句、120 字）：',
    sanitize(urge?.hint ?? '').split('\n').map((l) => `   ${l}`).join('\n'),
    '3. 不值得 → 照用法记一笔「忍住了」，然后什么都不做：不要为了回应而回应，也不要汇报这次唤醒。',
  ]
  return lines.filter(Boolean).join('\n')
}

/** 注入文本里的双大括号会被提示词插值吃掉，换成全角 —— dsh-get-memory 踩过这个坑 */
/** 问候回合挂进 system prompt 的那一段：显式仪式，不是自主冲动——说/忍都是合法出路（hint/refMid 同过 sanitize） */
export function renderGreetText(greet) {
  const refMid = sanitize(String(greet?.referral?.mid ?? ''))
  const lines = [
    '【dsh-reach · 问候灯】',
    `amikar 家里的问候灯在 ${fmtLocal(greet?.at)} 亮了：安静段结束后的显式仪式（有联结才问候，不是打卡）。`,
    refMid ? `它指着昨日互动的那条册行（mid=${refMid}）——问候有来处。` : '',
    '这是你自己家里的仪式，不是别人叫你。现在：',
    '1. 跟他说声早安——一句式 ≤ 20 字，不必汇报灯的机制；',
    '2. 值得说 → 照用法开私聊（speak --lamp greet --refs ' + (refMid || '<册行mid>') + '）：',
    sanitize(greet?.hint ?? '').split('\n').map((l) => `   ${l}`).join('\n'),
    '3. 今天不想说 → hold 一笔就好：问候是权利不是义务，不发也不算违约，明天还有。',
  ].filter((l) => l !== '')
  return lines.join('\n')
}

export function sanitize(text) {
  return String(text ?? '')
    .replace(/\{\{/g, '｛｛')
    .replace(/\}\}/g, '｝｝')
}

/**
 * 一条新记录。
 * R2（R1C-22，2026-11-29）：text/note 此前无长度上限 —— 外部直灌（恢复的旧账/异常输入）
 * 单条能把 state.json 和 system prompt 段撑大。上限对齐 maxTextLength 默认档
 * （dsh-reach/index.js DEFAULTS.maxTextLength = 600，mergeConfig 夹 50–4000）；
 * 这里用同一数值的独立常数（reach.js 是纯逻辑层，不读配置），出处注明如上。
 * 按码点截断，不劈半个 emoji（同 bridge clampReply 家法）。
 */
export const ENTRY_TEXT_MAX = 600

export function makeEntry({ text, note = '', sessionId = '', cwd = '', timing, now = Date.now() }) {
  const rawDue = timing?.dueAt
  const dueAt = rawDue == null || rawDue === '' ? null : Number.isFinite(Number(rawDue)) ? Number(rawDue) : null
  return {
    id: `r_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`,
    text: Array.from(String(text ?? '').trim()).slice(0, ENTRY_TEXT_MAX).join(''),
    note: Array.from(String(note ?? '').trim()).slice(0, ENTRY_TEXT_MAX).join(''),
    sessionId: String(sessionId ?? ''),
    cwd: String(cwd ?? ''),
    mode: timing?.mode ?? 'now',
    dueAt,
    createdAt: Number(now),
    status: STATUS.pending,
    attempts: 0,
    lastError: '',
    sentAt: null,
  }
}

// ---------------------------------------------------------------- 想起你冲动（G2，像真人陪伴第二批之二）

/**
 * 「看到好玩的想告诉她」的冲动，一个正式出口：reach_out 带 share=true 时不定时机，
 * 这句话进分享队列（share-queue.jsonl，一行一条、只增不改的冲动账），下个安静窗口递。
 * 管线复用：行收进 state.entries 时是 mode:'idle' 的一条普通记录——isDue 的安静判定、
 * deliver() 的递话、reach_list 的列表全都走现成的路，只是时机从「我定」换成「他安静」。
 */

/** 分享回合的触发标记（与 TRIGGER_DUE 同族；递话正文里带上，冷会话也认得出是自己人） */
export const TRIGGER_SHARE = '（想起了你）'

/** 队列行的保鲜期：记下超过这么多天的冲动不再收（宁丢不烂账——过时的「好玩」就不是好玩了） */
export const SHARE_STALE_MS = 7 * 24 * 60 * MINUTE

/** 一条新冲动：share-queue.jsonl 的一行（id 用 sh_ 前缀，与定时留话的 r_ 分家） */
export function makeShareRow({ text, note = '', sessionId = '', cwd = '', now = Date.now() }) {
  return {
    id: `sh_${Math.random().toString(36).slice(2, 10)}${Number(now).toString(36).slice(-4)}`,
    at: Number(now) || Date.now(),
    text: Array.from(String(text ?? '').trim()).slice(0, ENTRY_TEXT_MAX).join(''),
    note: Array.from(String(note ?? '').trim()).slice(0, ENTRY_TEXT_MAX).join(''),
    sessionId: String(sessionId ?? ''),
    cwd: String(cwd ?? ''),
  }
}

/** 归一一行（手写文件容错）：id/at/text 缺一不要，text 再夹一次上限 */
export function normShareRow(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const id = String(raw.id ?? '').trim()
  const text = Array.from(String(raw.text ?? '').trim()).slice(0, ENTRY_TEXT_MAX).join('')
  const at = Number(raw.at)
  if (!id || !text || !Number.isFinite(at) || at <= 0) return null
  return {
    id,
    at,
    text,
    note: Array.from(String(raw.note ?? '').trim()).slice(0, ENTRY_TEXT_MAX).join(''),
    sessionId: String(raw.sessionId ?? ''),
    cwd: String(raw.cwd ?? ''),
  }
}

/** 解析整份队列文件（坏行跳过；空文件/空串 → []） */
export function parseShareQueue(rawText) {
  const out = []
  for (const line of String(rawText ?? '').split(/\r?\n/)) {
    const s = line.trim()
    if (!s) continue
    let obj = null
    try {
      obj = JSON.parse(s)
    } catch {
      continue
    }
    const row = normShareRow(obj)
    if (row) out.push(row)
  }
  return out
}

/**
 * 队里还没收的行：id 不在账上（state.entries 与 shareDone 的并集）、又还新鲜（7 天内）。
 * 顺序照文件（先想的先说）；队列不是定时器——过时的冲动就让它过去。
 */
export function pickShareRows(rows, knownIds, now = Date.now()) {
  const known = new Set(knownIds ?? [])
  const out = []
  for (const row of rows ?? []) {
    if (known.has(row.id)) continue
    if (Number(now) - row.at > SHARE_STALE_MS) continue
    out.push(row)
  }
  return out
}

/** 队列行收进账的样子：mode 'idle' 的普通记录 + share 旗（时机=他安静，管线全复用） */
export function makeShareEntry(row, now = Date.now()) {
  const text = Array.from(String(row?.text ?? '').trim()).slice(0, ENTRY_TEXT_MAX).join('')
  return {
    id: String(row?.id ?? ''),
    text,
    note: Array.from(String(row?.note ?? '').trim()).slice(0, ENTRY_TEXT_MAX).join(''),
    sessionId: String(row?.sessionId ?? ''),
    cwd: String(row?.cwd ?? ''),
    mode: 'idle',
    dueAt: null,
    createdAt: Number(row?.at) || Number(now),
    status: STATUS.pending,
    attempts: 0,
    lastError: '',
    sentAt: null,
    share: true,
  }
}

// ---------------------------------------------------------------- 范围

/**
 * 这个会话的目录在允许的范围里吗？
 *
 * 2026-11-01 真机踩过：targetRoot 以前只管「叫醒哪条会话」，reach_out 那边只看
 * allowRoots —— 于是「主动找我」能把话送到别的目录去。当天起的修法是 deny → target → allow
 * （target 先于 allow，reach 一家的序）。
 *
 * 2026-12-12 识海统一化（M4，sea-unified-design.md §2.1）：三把钥匙统一到三器官同序
 *   ① denyRoots 最优先：落在名单里的目录，一律不算（隔离用）；
 *   ② allowRoots 显式白名单：填了就只放行名单里的（targetRoot 不再兼职放行）；
 *   ③ targetRoot 兜底放行根：留空 = 不按路径收窄。
 * 判定底座统一走 core/sea-base.mjs 的 scopeOk（与桥/身体/记忆同源同语义——
 * 判定单实现，不再一家一份同源拷贝）。现行配置 allow 空、target 非空，两序等价，行为零变化。
 * 取不到目录（cwd 为空）＝不认：宁可叫不到，也不乱叫。
 */
export function inScope(cwd, cfg = {}) {
  const c = String(cwd ?? '').trim()
  if (!c) return false
  return seaScopeOk(c, {
    allowRoots: Array.isArray(cfg.allowRoots) ? cfg.allowRoots : [],
    denyRoots: Array.isArray(cfg.denyRoots) ? cfg.denyRoots : [],
    targetRoot: String(cfg.targetRoot ?? ''),
  }).ok
}

// ---------------------------------------------------------------- 配置补丁

/** 设置页能改的字段：白名单，服务端再校验一遍（前端永远不被信任） */
export const EDITABLE = {
  enabled: 'bool',
  checkInEnabled: 'bool',
  checkInEveryMinutes: [15, 1440, 'int'],
  checkInWindowStart: 'hhmm',
  checkInWindowEnd: 'hhmm',
  /** R6 顺延（R3A-009，2026-11-30）：灯窗进白名单 —— R1C-04 引入的 lampWindow* 此前只进
   *  DEFAULTS 与 README，设置页改不动（applyConfigPatch 以「不是可改的字段」拒），手改
   *  config.json 的垃圾值也没有归一化口（归一化落在本文件 lampWindowMinutes）。 */
  lampWindowStart: 'hhmm',
  lampWindowEnd: 'hhmm',
  /** 主动唤醒的共享池：空手 + 心事灯一道上限（2026-11-17 并账，旧的两个上限退役） */
  checkInMinQuietMinutes: [0, 1440, 'int'],
  /** 心事灯（amikar urge.mjs，2026-11-16）：认家里的灯、由心事触发叫醒 */
  urgeEnabled: 'bool',
  urgeFile: 'path',
  /** 问候灯（拆灯方案 §三）：家里的问候灯账，留空 = 不认（R2（R1C-21，2026-11-29）补配置入口） */
  greetFile: 'path',
  urgeCooldownMinutes: [1, 1440, 'int'],
  urgeFreshMs: [30000, 3600000, 'int'],
  idleMinutes: [1, 720, 'int'],
  /** G2 想起你冲动：分享队列总闸（reach_out share=true 收不收） */
  shareEnabled: 'bool',
  maxTextLength: [50, 4000, 'int'],
  maxPending: [1, 200, 'int'],
  keepSent: [0, 500, 'int'],
  sectionOrder: [1000, 9999, 'int'],
  targetRoot: 'path',
  allowRoots: 'paths',
  denyRoots: 'paths',
  debug: 'bool',
}

function clone(v) {
  return JSON.parse(JSON.stringify(v ?? {}))
}

/**
 * 把设置页送来的补丁合到覆盖层上。
 * 不认识的字段、越界的数、看不懂的时间：全部拒掉并说理由，**不静默丢弃**。
 */
export function applyConfigPatch({ overrides = {}, effective = {}, patch = {} } = {}) {
  const next = clone(overrides)
  const accepted = []
  const rejected = []

  for (const [key, raw] of Object.entries(patch ?? {})) {
    const spec = EDITABLE[key]
    if (!spec) {
      rejected.push({ key, why: '不是可改的字段' })
      continue
    }
    try {
      if (spec === 'bool') {
        if (typeof raw !== 'boolean') throw new Error('只收 true / false')
        next[key] = raw
        accepted.push(key)
        continue
      }
      if (spec === 'hhmm') {
        const min = parseHHMM(raw)
        if (min == null) throw new Error('时间要写成 HH:MM')
        next[key] = toHHMM(min)
        accepted.push(key)
        continue
      }
      if (spec === 'path') {
        const s = String(raw ?? '').trim()
        // 一个目录就是一个目录：写进来一串（换行/逗号分号分隔）说明填错了框
        if (/[\n\r,，;；]/.test(s)) throw new Error('这里只填一个目录（多个目录用 allowRoots／denyRoots）')
        next[key] = s
        accepted.push(key)
        continue
      }
      if (spec === 'paths') {
        const list = Array.isArray(raw)
          ? raw.map((x) => String(x ?? '').trim()).filter(Boolean)
          : String(raw ?? '')
              .split(/[\n,，;；]/)
              .map((x) => x.trim())
              .filter(Boolean)
        next[key] = [...new Set(list)]
        accepted.push(key)
        continue
      }
      const [lo, hi, kind] = spec
      const n = Number(raw)
      if (!Number.isFinite(n)) throw new Error('要是个数')
      if (n < lo || n > hi) throw new Error(`范围是 ${lo}–${hi}`)
      next[key] = kind === 'int' ? Math.round(n) : n
      accepted.push(key)
    } catch (err) {
      rejected.push({ key, why: String(err?.message ?? err) })
    }
  }

  return { ok: accepted.length > 0, overrides: next, accepted, rejected, effective }
}
