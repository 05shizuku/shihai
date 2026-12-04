/**
 * shell/body-host.mjs —— 身体托管适配（R6 壳批 C，#37 甲案第一步；施工稿 §2.8 #37 / §2.6 #32 拍板注 /
 * 身体 v2 设计稿 §9 纯逻辑核与薄适配、§11 V2-5、§12 风险 4「核先立，适配后挂」）。
 *
 * 壳 tick 喂身体 v2 核（dsh-body/lib/body-v2.mjs 的 tick 是纯函数）：
 *   读 <bodyHome>/state.json（v1 形状 → migrateStateV1toV2 迁移；v2 形状原样）→
 *   读 <moodEventsPath> 新行（dsh-body/lib/store.js readMoodEvents 尺寸游标复用——单实现）→
 *   归一事件流 → 核 tick → 写回 state.json（原子）+ 快层词汇行 body-events.jsonl（账照长，#37 甲案）
 *   + 游标侧账 <bodyHome>/shell-host.json（游标随适配层走——migrateStateV1toV2 有意不收游标，
 *   设计稿 §9 迁移丢弃面注记）。
 *
 * 本批（壳批 C）落代码 + 测试，**不切生产**：生产身体 v1 照跑（dsh-body/index.js 零触碰）；
 * 服务器侧挂载位默认休眠（SHIHAI_BODY_HOME 环境变量显式点名身体家才起拍——双写生产 state.json
 * = 事故，结构上挡住）；切换 = 部署日（v1 tick 收薄 + 壳侧接上，V2-5 双喂接线一并收口）。
 *
 * 双喂同核（C0-12，甲案验收钉）：本文件的适配层只做 IO 与归一，不做任何数值/文案加工——
 * 同输入四元组（状态快照 + 归一事件流 + 日种子 + 拍距）下，壳侧 tickOnce 与核直调 tick
 * 逐位同（钉测试：test/body-host.test.mjs 双喂一致钉）。核不认识调用方是谁。
 *
 * 事件流适配（V2-3 未收口 → 本批自带最小适配器，合并时归一）：
 *   mood-events.jsonl 行 {at, kind, text, detail:{dominant, level}} →
 *     kind='sprout'  → { t:'sprout', dominant, level }   （核 §5.2/§5.3/§6 消费；设计稿 §9.3 写
 *                        {t:'emotion'} 是稿面名，V2-1 落核实形为 'sprout'——合并时以核为准归一）
 *     kind='praise'|'insult'|'sad' → { t:<kind> }        （v1 兼容保留的三种外部手写行，核直读）
 *     其余 kind → 丢弃（核只认归一形状；未知事件核内本来就静默忽略——core L913 同语义）
 *   R9 余额加饭接线（2026-12-01，V2-2 迁移丢弃面的适配层接线口——body-v2.mjs migrateStateV1toV2
 *   头注记档「lastSeenBalance（余额是适配层输入）」由此接住）：余额读面 + 加饭检测本批补上——
 *   每拍读余额账（v1 readBalance 同源单实现 store.js；balanceFile 缺省 join(dshHome,'.dshw-usage.json')，
 *   dshHome=dirname(bodyHome)——v1 index.js L194 同派生；读不出 = balance null 如实，星图显示
 *   「不知道」，不拿旧值冒充现值——维护者实测「星图 4.23 旧值、实际 9 块多」的病根即 v2 接管后
 *   没人更新 state.lastSeenBalance）→ 对比上拍基准（v1 detectTopUp 同源 body.js：只认涨、无基准
 *   不算、基准是零也认）→ 涨了发 {t:'topup', amount:涨额} 喂核（v1 TOPUP_TIERS 已收编进核——
 *   档位/mood 正冲/hunger 补/「他往锅里添了饭」词汇全在核内走）→ state.lastSeenBalance 如实落账
 *   （核 normalizeState 对 v2 状态 {...base,...p} 跨拍保留；/dsh-body/status v2.balance+v2.topUp
 *   透传 state——服务侧零改动星图自动跟上）。金额不进日志（隐私纪律；测试全 TEST_ 夹具值）。
 *   三餐/漏餐/长沉默/宿主活跃事件仍不喂（V2-3/V2-5 后续接线面，设计稿 §9.3 全表届时归一）。
 *   → R9 三餐喂核（2026-12-02）已收口三餐与漏餐两面，见下段；
 *   → R11-G2（2026-12-02，V2-3 残量）收口最后两面：宿主活跃 + 长沉默，见再下段——§9.3 全表至此
 *     在壳侧喂齐（design 稿 §9.3 表六行里壳侧可喂的五行全通；余额基准更新是状态字段非事件）。
 *
 * R11-G2 宿主活跃 + 长沉默喂核（2026-12-02，V2-3 残量；缺口 #11 收尾）：
 *   核侧实证（body-v2.mjs）：activity 分支 :800-804（收 {t:'activity', at} 只记 lastHostActiveAtMs，
 *   它是 energy 干活/安静分层的唯一依据——:962-964「30 分钟内来取过段 −5/h，否则 +4/h」）；silence
 *   分支 :911-923（收 {t:'silence'}，日限 cfg.silence.maxPerDay=2、sadness +6~12 ÷resilience×深夜、
 *   mood −3~6、文案「有点想她了」）。核零改动——缺的只是喂（R9 同病根）。
 *   ① 宿主活跃信号（适配层裁量，记档）：真实信号取**壳会话册的最近 mtime**（<shellDir>/sessions/*.jsonl，
 *      shellDir 与身体家同父——config.mjs shellHome 家目录解析的同族布局，本层零对 shell/server 的
 *      改动、只 readdir+stat 只读观测）。会话册是壳与宿主全部对话的唯一落账面：mtime 前进 = 宿主
 *      （或她的主动话）刚动过册。代理口径的诚实注记：她自己的主动发言也会动册——本层把它一并算
 *      「对话活跃」，energy 分层语义是「有人在来往上」而非纯宿主敲键，稿面 §3.2「宿主 30 分钟内
 *      来取过段」在零耦合约束下的最贴近读法。sessionsDir 可参传（测试用），缺省按上述布局派生。
 *   ② 活跃防重喂：侧账 activitySeenMs 记「已见过的最大 mtime」——mtime 比它新才喂一次
 *      {t:'activity', at: mtime}（同一拍多册同动 = 一次活跃一个事件，取最大 mtime）；首见只记基准
 *      不喂（topup 接管同款防误判——没有「比上次新」的对照谈不上「新活跃」）。
 *   ③ 长沉默（§3.5/§6 行三/§9.3「安静计时到点」）：阈值 = cfg.silence.baseHours（Q4 拍板 B 6h）×
 *      今天 sociability（traitsForDay 与核同种子同拍同值——§4.1「阈值×sociability」在适配层计时）。
 *      锚 = max(核状态 lastHostActiveAtMs, 本拍观测到的册 mtime)——证据链以新者为真（§6 行三的
 *      lastActiveAt 口径；核字段为空且无册证据时不判，真话纪律：没有证据不硬造事件）。
 *      baseHours ≤ 0 = 关长沉默（Q4 档 C 的配置层对应物）。
 *   ④ 沉默防重喂：侧账 silenceFedAnchorMs 记「已喂过的锚」——同一段沉默（同一锚）只喂一次
 *      {t:'silence'}；新活跃（锚前移）后重新计时。核内日限 2 次仍是最终闸（适配层每段一次比日限
 *      更严，两道闸取严者；稿面「一天最多 2 次」在核内原样成立）。
 *   ⑤ 崩溃窗（同 R10B-04 家族口径）：silenceFedAnchorMs 住 sidecar（state 之后的第二笔原子写），
 *      两写之间断电则该段沉默可能重喂一次（核日限兜住冲击上限；宁重不丢）。
 *
 * R9 三餐喂核（2026-12-02，维护者实报「吃饭没减饥饿」的收口）：
 *   病根：本适配层只喂 sprout/topup 两类事件，**三餐 meal 事件从来没人喂核**——核的 meal 分支
 *   （body-v2.mjs:805-822：减 hunger + 写 mealsEaten + 饥饿基线出餐后谷 + 出词汇）永不执行，
 *   hunger 只剩「涨」的一侧（OU 向漏餐抬升的基线回归）→ 生产 state.hunger 79.2 只涨不降、
 *   mealsEaten 停在 2026-12-01:dinner。核零改，缺的是喂。
 *   接线（照 topup 同款「读面 → 判定 → 归一事件」模式，本层仍零数值加工）：
 *   ① 到点吃：v1 纯函数链 mealDue（body.js:243-259，窗口内 + 该槽没吃）判定出餐 →
 *      tierOf（body.js:230-241，余额 → 档位，v1 同一把尺；config 没带 tiers 时按 v1 DEFAULTS 兜底）
 *      → 档位键映射到核认识的档位（mealTierKeyOf：现役 tiers 有同名键就用同名键——核按自己的参数表
 *      取份量（现役 config 带了 fill 时 digestV1Cfg 已把 v1 的 fill 收进 cfg.tiers.meal，配置真值不丢）；
 *      没有同名键才按 fill 最近邻落位（v1 seven 30 → 核 full 30、three 15 → light 15、sip 5 → snack 5、
 *      「不知道」20 → light）——「哪个档」由 v1 的余额判定，「扣多少」由核的参数表定，核是数值的单一作者）
 *      → 喂 {t:'meal', tier, id, label, fill}（核减 hunger + energy 回 + 解火气/委屈 + 写
 *      `${civ.dayKey}:${id}` 进 mealsEaten + 出「吃过X了」词汇——饥饿基线随之出餐后谷）。
 *   ② 漏餐：v1 missedEntries（body.js:129-156，2026-12-02 开导出面）认出「窗口关了、那槽没吃」→
 *      每槽只喂一次（侧账 missedFedKeys 记键，同键不重喂）→ 喂 {t:'missed', labels:[...], ids:[...]}
 *      （核的 missed 分支 :847-860：抽 anger/sadness 冲击 ÷resilience + mood −6 + 出漏餐词汇）。
 *   ③ 防重复：到点吃的判据 = 核的账键 `${civ.dayKey}:${id}`（核写进 mealsEaten 就是这把键，
 *      喂过即命中，同餐同 id 只喂一次）；漏餐判据 = 侧账 missedFedKeys（按日回剪，留最近 64 键）。
 *      R10B-04 记档：missedFedKeys 住 sidecar，是 state 之后的第二笔原子写——两写之间崩溃则该槽
 *      漏餐重喂一次（冲击双记；宁重不丢，与游标家族「宁重放不丢行」同口径），头注自此记此成员在崩溃窗内。
 *      跨午夜窗口（宵夜类）口径注记：v1 用「槽日」记键、核用当日 dayKey 记键，本层以**核的键**为准
 *      （核是 mealsEaten 的唯一写者，防重复必须跟它对齐）；现役 config 三餐都不跨午夜，无差。
 *   ④ 余额读不出（null）：tierOf 给「不知道」档（fill 20）→ 最近邻映射到核的 light（15）——
 *      「读不出」不等于「没钱」，照吃不假（v1 tierOf 同口径：Number(null)=0 陷阱已挡）。
 *   零触碰：核（body-v2.mjs）/ v1 index.js / 真账一字不动；state.json 仍只经本壳正常写。
 *
 * R9 接管首拍钳位修复（2026-12-01，维护者+Amikar 联合异常实录 19:29–19:33 的收口）：
 *   ① 接管首拍拨尾失败（probe.blocked）= 本拍零事件（旧代码漏置 blocked，拨尾静默失效后仍从
 *      cursor=0 增量读——读得动的窗口里整文件积压重放进首拍）；
 *   ② moodEventsConsumed 随拍回写共享 state.json（迁移拍=v1 自带账位；此后=在役续读位）——
 *      堵「v1 在 v2 接管后重启 → 共享 state 无游标 → v1 全量重放」的事故类（12-01 生产实录，
 *      106 行积压灌进 v1 顶出 88，观察面误读为 v2 单拍摆幅 78）。核（body-v2.mjs）零改动：
 *      三重钳位本就盖住首拍路径（生产法证：v2 全天 dayMoodEventSum=0、echo 全零、零事件消费），
 *      事故机制在壳侧游标账，不在核内。钉：test/body-host-firstbeat.test.mjs（配对新文件）。
 *
 * 崩溃窗（诚实记档，v1 同款窗口）：词汇行先落、状态与游标后落——中间断电，下一拍重跑同一
 * 四元组（确定性，状态不跳），快层词汇可能重复一行（v1 noteEvent→save 同窗口族）；对账以
 * state.json 为准。
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tick as coreTick, mergeV2Cfg, migrateStateV1toV2, daySeedOf, dayKeyFromMs, traitsForDay } from '../dsh-body/lib/body-v2.mjs'
import { readBalance, readMoodEvents, readJsonSafe, atomicWriteJson } from '../dsh-body/lib/store.js'
import { detectTopUp, mealDue, mealSlotDayKey, missedEntries, tierOf, parseHHMM } from '../dsh-body/lib/body.js'
import { appendEvent, makeEvent } from '../dsh-body/lib/fast.js'
import { sproutRowToEvent } from '../dsh-body/lib/v2-events.mjs' // R10B-03：Q7 闸单实现——壳侧归一走 DSH 侧同一路（双喂等价钉在 body-host.test）

/** 壳侧 tick 拍距：60 秒（R9 维护者实测「上一拍 59 分钟前」的体感=拍距太长像掉线；v1 tickMs 同款 1 分钟）。
 *  v2 核每拍都是纯函数推进，60s 拍只是更密的采样，随机过程语义不变（dt 入参）。 */
export const BODY_TICK_MS = 60_000
/** 侧账文件名（游标 + 宿主元数据；住身体家，与 state.json 分柜）。 */
const HOST_SIDECAR = 'shell-host.json'

/** mood-events 行 → 核归一事件（§9.3 最小适配器；映射口径见头注）。 */
export function normalizeMoodEvent(row) {
  if (!row || typeof row !== 'object') return null
  const kind = String(row.kind ?? '')
  if (kind === 'sprout') {
    // R10B-03（P2，Q7 双闸等价）：归一整段委托 DSH 侧 sproutRowToEvent 单一实现——
    // 已知 dominant 白名单 + level>0 幻影防 + tense/restless level<0.6 整行过滤（Q7 第一道闸），
    // 壳路与 DSH 路对同一行必同判（此前壳侧无闸，tense@0.3 照折 mood −1.2，双喂不等价）。
    const ev = sproutRowToEvent(row)
    return ev ? { t: 'sprout', dominant: ev.dominant, level: ev.level } : null
  }
  if (kind === 'praise' || kind === 'insult' || kind === 'sad') return { t: kind }
  return null // 其余 kind 丢弃（核只认归一形状；未知事件核内静默忽略——双重安全）
}

/** 侧账读入（游标 + 校准旗 + 漏餐账；文件不在 = 合法首拍，L60 判据）。 */
function readSidecar(bodyHome) {
  const raw = readJsonSafe(join(bodyHome, HOST_SIDECAR), null)
  return {
    moodEventsConsumed: Number(raw?.moodEventsConsumed) || 0,
    moodCursorNeedsCalibration: raw?.moodCursorNeedsCalibration === true,
    lastTickAtMs: Number(raw?.lastTickAtMs) || 0,
    // R9 三餐喂核：漏餐已喂账（槽位键 `${slotDay}:${id}`——同键不重喂，按日回剪）
    missedFedKeys: Array.isArray(raw?.missedFedKeys) ? raw.missedFedKeys.filter((k) => typeof k === 'string' && k) : [],
    // R10A-10：余额「读不出」状态位（同态只报一声；恢复由写回段重置）
    balanceReadUnknown: raw?.balanceReadUnknown === true,
    // R11-G2（V2-3 残量）：宿主活跃防重喂账（已见过的最大会话册 mtime，0=首见未记）+
    // 长沉默防重喂账（已喂过的沉默锚 lastHostActiveAtMs，0=没喂过）
    activitySeenMs: Number(raw?.activitySeenMs) || 0,
    silenceFedAnchorMs: Number(raw?.silenceFedAnchorMs) || 0,
  }
}

// ─────────────────────────── R11-G2：宿主活跃/长沉默 观测面（只读，零耦合） ───────────────────────────

/** 会话册目录缺省派生：身体家与壳家同父（生产 <home>/.dsh-body 与 <home>/shihai-shell 同族布局）。 */
function defaultSessionsDir(bodyHome) {
  return join(dirname(bodyHome), 'shihai-shell', 'sessions')
}

/**
 * 壳会话册的最近活动（R11-G2）：sessions/*.jsonl 的最大 mtime（只读观测）。
 * 目录不在 = 壳还没开过会话册 = 没有活动证据（返回 null，不硬造）；单册 stat 失败跳过（尽力观测）。
 */
export function sessionsLastActivityMs(sessionsDir) {
  const dir = String(sessionsDir ?? '').trim()
  if (!dir) return null
  let names = []
  try {
    names = readdirSync(dir)
  } catch {
    return null
  }
  let newest = 0
  for (const name of names) {
    if (!String(name).endsWith('.jsonl')) continue
    try {
      const m = statSync(join(dir, name)).mtimeMs
      if (m > newest) newest = m
    } catch {
      // 单册读不动就跳过——其余册照算（观测是尽力而为，不因一册卡住整拍）
    }
  }
  return newest > 0 ? newest : null
}

// ─────────────────────────── R9 三餐喂核：饭点/档位 判定面（v1 纯函数之上的一层薄选择） ───────────────────────────

/** 餐名（v1 三餐槽 id 集合；核的 hunger 基线也按这三个 id 认槽——body-v2.mjs:552-555）。 */
const MEAL_IDS = ['breakfast', 'lunch', 'dinner']
/** 餐名默认标签（v1 DEFAULTS.meals 同源；config.json 里带了 label 就用配置的）。 */
const MEAL_LABELS = { breakfast: '早饭', lunch: '中饭', dinner: '晚饭' }

/**
 * v1 默认饭钱档位（dsh-body/index.js DEFAULTS.tiers 同源）。
 * 只在现役 config.json **没带 tiers** 时兜底——不然 tierOf 认不出档位（余额有限也落 none/0 档，
 * 等于「有钱也吃不上」）；带了 tiers 就一律走配置（配置是唯一真值，C0-9）。
 */
const DEFAULT_MEAL_TIERS = [
  { min: 5, key: 'full', label: '吃饱', fill: 40, mood: 6 },
  { min: 2, key: 'seven', label: '七分饱', fill: 30, mood: 4 },
  { min: 0.5, key: 'three', label: '三分饱', fill: 15, mood: 2 },
  { min: 0.0000001, key: 'sip', label: '只喝到点水', fill: 5, mood: 0 },
]

/**
 * 饭点表（喂 v1 mealDue / missedEntries 的形状 [{id,label,at,windowMinutes}]）。
 * 优先用现役 config 的 meals 数组（v1 同源：逐餐窗口 + 中文名 + 顺序都在），
 * 配置缺 meals 时退回 v2 的 meals 对象（{breakfast:'08:30', …, windowMinutes}——时间同一份真值）。
 */
export function mealPlanOf(rawCfg, cfg) {
  const rows = Array.isArray(rawCfg?.meals) ? rawCfg.meals : []
  const v2Meals = cfg?.meals && typeof cfg.meals === 'object' ? cfg.meals : {}
  const v2Win = Number(v2Meals.windowMinutes) > 0 ? Number(v2Meals.windowMinutes) : 60
  const plan = []
  for (const id of MEAL_IDS) {
    const row = rows.find((m) => m && typeof m === 'object' && String(m.id) === id)
    const atRaw = row ? String(row.at ?? '') : String(v2Meals[id] ?? '')
    if (parseHHMM(atRaw) == null) continue // 坏时刻跳过（v1 mealDue 内同款 continue）
    const win = Number(row?.windowMinutes) > 0 ? Number(row.windowMinutes) : v2Win
    const label = String(row?.label ?? '').trim() || MEAL_LABELS[id]
    plan.push({ id, label, at: atRaw, windowMinutes: win })
  }
  return plan
}

/** 漏餐宽限（v1 missedGraceMinutes 同源；显式配 0 也算数——`Number(x) || 5` 会把 0 吞成 5）。 */
export function mealGraceOf(rawCfg, cfg) {
  const raw = Number(rawCfg?.missedGraceMinutes)
  if (Number.isFinite(raw) && raw >= 0) return raw
  const fromV2 = Number(cfg?.meals?.graceMinutes)
  return Number.isFinite(fromV2) && fromV2 >= 0 ? fromV2 : 5
}

/**
 * v1 档位 → 核认识的档位键。两种口径，先后有序：
 *   ① 同名键：现役 config 的 tiers 键（full/seven/three/sip…）经 digestV1Cfg 原样进了
 *      cfg.tiers.meal——同名就直接用（配置真值，fill 也是配置的）；
 *   ② 最近邻 fill：配置没带 tiers（纯默认）时，v1 默认档位与核默认表按份量对齐
 *      （v1 full 40 ↔ 核 feast 40、seven 30 ↔ full 30、three 15 ↔ light 15、sip 5 ↔ snack 5），
 *      「不知道」档（fill 20）落 light——读不出余额不等于没钱，照吃不假。
 */
export function mealTierKeyOf(mealTiers, v1Tier) {
  const table = mealTiers && typeof mealTiers === 'object' ? mealTiers : {}
  const keys = Object.keys(table)
  const key = String(v1Tier?.key ?? '')
  if (key && Object.prototype.hasOwnProperty.call(table, key)) return key
  if (!keys.length) return 'full'
  const fill = Number(v1Tier?.fill) || 0
  let best = keys[0]
  let bestD = Infinity
  for (const k of keys) {
    const d = Math.abs((Number(table[k]?.fill) || 0) - fill)
    if (d < bestD) {
      bestD = d
      best = k
    }
  }
  return best
}

/**
 * 一拍托管：读 + 迁移 + 归一 + 核 tick + 写回。nowMs 必传（时刻一律入参——核与钉都是确定性口径）。
 * 返回 { ran, state, utterances, events, daySeed, note }；身体家缺 state.json = 首拍（迁移走默认态）。
 */
export async function tickOnce({ bodyHome, moodEventsPath = '', cfgPath = '', sessionsDir = '', nowMs, log = () => {} } = {}) {
  const t = Math.floor(Number(nowMs))
  if (!Number.isFinite(t) || t <= 0) throw new TypeError('body-host：nowMs 必须是正数毫秒（时刻一律入参，确定性口径 §8.5）。')
  const home = String(bodyHome ?? '').trim()
  if (!home) throw new Error('body-host：bodyHome 缺——托管钟不认路不乱跑（生产 .dsh-body 由 v1 在役，本批不切）。')
  const moodFile = String(moodEventsPath ?? '').trim() || join(home, 'mood-events.jsonl')
  const cfgFile = String(cfgPath ?? '').trim() || join(home, 'config.json')
  const stateFile = join(home, 'state.json')

  // ---- 读配置（现役 config.json 不改一字照跑，C0-9；缺文件 = 纯默认）----
  let rawCfg = null
  if (existsSync(cfgFile)) {
    try {
      rawCfg = JSON.parse(readFileSync(cfgFile, 'utf8'))
    } catch (err) {
      log(`body-host：config.json 读不出（${String(err?.message ?? err).slice(0, 120)}）——本拍按纯默认参数走（真话记档）。`)
      rawCfg = null
    }
  }
  const cfg = mergeV2Cfg(rawCfg && typeof rawCfg === 'object' ? rawCfg : null)

  // ---- 日种子（§8.1 四元组的第三元；迁移与 tick 同一颗——同拍逐位的根）----
  const tzMin = cfg.tzOffsetMinutes
  const daySeed = daySeedOf(dayKeyFromMs(t, tzMin), cfg.traitsEpoch) >>> 0

  // ---- 读状态（v1 → 迁移；v2 原样；缺文件 → 迁移默认态）----
  let prevState
  // R9 接管首拍钳位修复（2026-12-01）：v1 自带的 mood-events 续读位。migrateStateV1toV2 有意丢弃
  // 游标（设计稿 §9 迁移丢弃面——游标随适配层走侧账），但 state.json 是 v1 仍在读的共享账：
  // v1 在 v2 接管后再被拉起，读到被剥掉游标的 state → 游标兜 0 → mood-events 全量重放进 v1。
  // 12-01 生产实录（19:29:58，一天内 v1 两次重启）：迁移后壳写回纯 v2 形状 state（游标剥掉）→
  // v1 重启读它 → 106 行积压 sprout 一次灌进 v1，mood 被顶到 88 又写回混合形状 state——
  // 观察面「88→9.6 单拍摆幅 78」的读数假象即此。这里先接住 v1 的账位，写回处随拍落回共享 state。
  let v1Cursor = null
  if (existsSync(stateFile)) {
    let raw = null
    try {
      raw = JSON.parse(readFileSync(stateFile, 'utf8'))
    } catch (err) {
      throw new Error(`body-host：state.json 在但读不出（${String(err?.message ?? err).slice(0, 120)}）——文件在但读不出是事故（〇-B L60），托管拍拒绝盲跑。`)
    }
    if (raw && Number(raw.v) === 2) {
      prevState = raw
    } else {
      if (raw && typeof raw === 'object') {
        const c = Number(raw.moodEventsConsumed)
        if (Number.isFinite(c) && c > 0) v1Cursor = Math.floor(c)
      }
      prevState = migrateStateV1toV2(raw, t, daySeed)
      log('body-host：state.json 是 v1 形状——migrateStateV1toV2 迁移（读数零跳变口径，C0-9）。')
    }
  } else {
    prevState = migrateStateV1toV2(null, t, daySeed)
    log('body-host：state.json 不在——按合法首次启动起默认态（L60 判据）。')
  }

  // ---- mood-events 新行（尺寸游标复用 readMoodEvents 单实现；校准旗语义承 v1 index.js L423–431）----
  const sidecarPath = join(home, HOST_SIDECAR)
  const sidecar = readSidecar(home)
  const firstHostedTick = !existsSync(sidecarPath)
  let cursor = sidecar.moodEventsConsumed
  let rows = []
  let blocked = false
  if (firstHostedTick) {
    // 接管首拍：游标拨到现有行尾，历史不重放（v1 index.js 空状态起账同款口径 L307–310——
    // 壳接管前 v1 消费过的 sprout 不许再进壳侧 echo 库，否则接管拍情绪被历史重放顶一遍）。
    const probe = readMoodEvents(moodFile, 0)
    if (probe.blocked) {
      sidecar.moodCursorNeedsCalibration = true
      // R9 接管首拍钳位修复（2026-12-01）：拨尾没拨成 = 本拍绝不消费——此处必须把 blocked 置真。
      // 旧代码漏置：落进下方 `if (!blocked)` 会拿 cursor=0（侧账不在 → 兜 0）再读一次，探针读不动、
      // 同拍增量读得动的窗口里（v1 还活着写文件的竞态形状，12-01 生产实录形状）= mood-events 整文件
      // 从 0 重放进接管首拍。拨尾失败就零事件走动力学，旗已挂、下拍校准（校准路同款语义）。
      blocked = true
      log('body-host：接管首拍 mood-events 读不动（挂校准旗）——真话记档。')
    } else {
      cursor = probe.nextIndex
      log(`body-host：接管首拍——mood 游标拨到现有 ${probe.nextIndex} 行（历史不重放；v1 消费过的账不重进）。`)
    }
  } else if (sidecar.moodCursorNeedsCalibration) {
    // 上拍读不动挂的旗：可读后先数清行数再消费，历史不重放（v1 同款）。
    const full = readMoodEvents(moodFile, 0)
    if (!full.blocked) {
      cursor = full.nextIndex
      sidecar.moodCursorNeedsCalibration = false
      log(`body-host：mood 游标校准——拨到现有 ${full.nextIndex} 行（历史不重放）。`)
    } else {
      blocked = true
    }
  }
  if (!blocked) {
    const inc = readMoodEvents(moodFile, cursor)
    if (inc.blocked) {
      // R1C-03 同款：读不动 ≠ 文件不在——挂旗，本拍不消费（历史不重放，恢复后校准）。
      sidecar.moodCursorNeedsCalibration = true
      log('body-host：mood-events 读不动（挂校准旗）——本拍零事件照走动力学（真话记档）。')
    } else {
      rows = inc.events ?? []
      cursor = inc.nextIndex
    }
  }
  const events = rows.map(normalizeMoodEvent).filter(Boolean)

  // ---- R9 余额加饭接线（V2-2 迁移丢弃面的适配层接线口；语义见头注）----
  // 读面：v1 readBalance 同源单实现（store.js；读不出 = null 如实）。金额不进日志（隐私纪律）。
  // balanceFile / topUpEnabled 从现役 config 原样取（rawCfg）——mergeV2Cfg 出口是纯 v2 形状
  // （digestV1Cfg 白名单消化，v1 遗留键有意不透传），这两个是 v1 cfg 语义的适配层输入，不属 v2 过程参数。
  const rawCfgObj = rawCfg && typeof rawCfg === 'object' ? rawCfg : {}
  const dshHome = dirname(home)
  const balance = readBalance(rawCfgObj.balanceFile, dshHome)
  if (balance == null && !sidecar.balanceReadUnknown) {
    // R10A-10（P3）：60 秒拍下「读不出」每拍一行 ≈ 1440 行/天灌水——同态只报一声，
    // 恢复（读出值）由写回段把旗重置，再断再报一声。状态位住 sidecar（跨重启持久）。
    log('body-host：余额读面——余额账读不出（balance=null 如实；星图显示「不知道」，不拿旧值冒充现值；此态只报一次，恢复自动重置）。')
  }
  // 加饭检测：v1 detectTopUp 同源（body.js——只认涨、无基准不算、基准是零也认，2026-11-15 审查口径）。
  // 基准 = prevState.lastSeenBalance（上拍落盘值；migrate 有意丢弃 → 接管首拍第一次看到只记基准不触发，
  // 与 v1 接管同款防误判）。topUpEnabled 缺省开（v1 DEFAULTS 同款），显式 false 才关。
  let tickEvents = events
  if (rawCfgObj.topUpEnabled !== false) {
    const gain = detectTopUp(prevState.lastSeenBalance, balance)
    if (gain > 0) {
      tickEvents = [...events, { t: 'topup', amount: gain }]
      log('body-host：加饭检测——余额较上拍涨了，topup 事件已喂核（mood 正冲 + hunger 补；金额不进日志）。')
    }
  }

  // ---- R9 三餐喂核（2026-12-02）：到点吃 / 漏餐 → 归一事件喂核（语义见头注）----
  // 判据全走 v1 纯函数（mealDue / tierOf / missedEntries / mealSlotDayKey），本层只做「喂哪个事件」的选择。
  const meals = mealPlanOf(rawCfgObj, cfg)
  const graceMin = mealGraceOf(rawCfgObj, cfg)
  const eaten = Array.isArray(prevState?.mealsEaten) ? prevState.mealsEaten : []
  const civDay = dayKeyFromMs(t, tzMin) // 核内 civ.dayKey 同源（同一 dayKeyFromMs/同一 tz）——防重复以它的账键为准
  const nowDate = new Date(t)
  const mealEvents = []
  if (meals.length) {
    const v1Tier = tierOf(balance, Array.isArray(rawCfgObj.tiers) && rawCfgObj.tiers.length ? rawCfgObj.tiers : DEFAULT_MEAL_TIERS)
    const tierKey = mealTierKeyOf(cfg?.tiers?.meal, v1Tier)
    const fedSet = new Set(sidecar.missedFedKeys) // R10B-01：挪到 due 判定前——none 档的漏餐语义与本账共用防重键
    const due = mealDue(nowDate, meals, { mealsToday: eaten }, tzMin) // R11 批 F：三餐判定走身体配置时区（不再依赖宿主系统钟）
    if (due && !eaten.includes(`${civDay}:${due.id}`) && !eaten.includes(`${mealSlotDayKey(nowDate, due, graceMin, tzMin)}:${due.id}`)) {
      if (v1Tier.key === 'none') {
        // R10B-01/R10A-01（P1）：余额恰为 0 = v1「没吃上」档（fill 0 / mood −12 /「桌上什么也没有」）。
        // 此前最近邻映射把 none（fill 0）喂成 snack（fill 5）——核减饥饿 + 记吃饭账 + 出「吃过X了」
        // 假词汇，还把该槽的漏餐判定关掉。修法：none 不喂 meal，改喂 missed（真话：没吃上就是没吃上），
        // 同槽同键进 missedFedKeys 防重——窗口关后 missedEntries 的同键漏餐被 fedSet 去重，不双记。
        // unknown（读不出余额）≠ 没钱，仍走档位映射照吃（v1 tierOf 同口径）。
        const slotKey = `${mealSlotDayKey(nowDate, due, graceMin, tzMin)}:${due.id}`
        if (!fedSet.has(slotKey)) {
          mealEvents.push({ t: 'missed', labels: [due.label], ids: [due.id] })
          sidecar.missedFedKeys.push(slotKey)
          log(`body-host：三餐检测——${due.label}到点但余额为 0（没吃上），按漏餐语义喂核（不记吃饭账、不出「吃过X」词汇）。`)
        }
      } else {
        const fill = Number(cfg?.tiers?.meal?.[tierKey]?.fill) || 0
        mealEvents.push({ t: 'meal', tier: tierKey, id: due.id, label: due.label, fill })
        log(`body-host：三餐检测——${due.label}到点且这槽没吃（余额档 ${v1Tier?.key ?? '?'}/${tierKey}），meal 事件已喂核（核内减 hunger + 记账 + 出词汇）。`)
      }
    }
    // 漏餐：窗口关了、那槽没吃（v1 missedEntries 同源：槽位键 `${slotDay}:${id}`，不存在的槽不吃）
    const fresh = missedEntries(nowDate, meals, { mealsToday: eaten }, graceMin, tzMin).filter(
      (m) => !fedSet.has(m.key) && !eaten.includes(m.key) && !eaten.includes(`${civDay}:${m.id}`),
    )
    if (fresh.length) {
      mealEvents.push({ t: 'missed', labels: fresh.map((m) => m.label), ids: fresh.map((m) => m.id) })
      for (const m of fresh) sidecar.missedFedKeys.push(m.key)
      log(`body-host：漏餐检测——${fresh.map((m) => m.label).join('、')}窗口已过且没吃，missed 事件已喂核（anger/sadness 冲击走 v2 路径；同槽不再重喂）。`)
    }
    // 侧账回剪：留最近两日内的槽位键（跨午夜窗的昨日槽也算在内），最多 64 键
    const keepFrom = dayKeyFromMs(t - 2 * 86_400_000, tzMin)
    sidecar.missedFedKeys = sidecar.missedFedKeys.filter((k) => String(k).slice(0, 10) >= keepFrom).slice(-64)
  }
  if (mealEvents.length) tickEvents = [...tickEvents, ...mealEvents]

  // ---- R11-G2 宿主活跃/长沉默喂核（V2-3 残量，2026-12-02；信号口径与防重喂语义见头注）----
  // 追加在既有事件流尾（activity 不抽签、silence 的抽签排在既有事件之后）——既有事件的随机消费
  // 序零位移（§8.2 顺序＝数组序；重放四元组对新拍仍是「同输入必同输出」）。
  const sessDir = String(sessionsDir ?? '').trim() || defaultSessionsDir(home)
  const lastBookMs = sessionsLastActivityMs(sessDir)
  const hostEvents = []
  if (lastBookMs != null) {
    const bookMs = Math.round(lastBookMs)
    if (!sidecar.activitySeenMs) {
      sidecar.activitySeenMs = bookMs // 首见只记基准不喂（topup 接管同款——没有对照谈不上「新活跃」）
    } else if (bookMs > sidecar.activitySeenMs) {
      sidecar.activitySeenMs = bookMs
      hostEvents.push({ t: 'activity', at: bookMs })
      log('body-host：宿主活跃——会话册 mtime 前进，activity 事件已喂核（energy 干活/安静分层走核内 30 分钟窗）。')
    }
  }
  if (cfg.silence.baseHours > 0) {
    const traits = traitsForDay(t, cfg, tzMin, daySeed) // 与核同种子同拍 → sociability 逐位同（§4.1）
    const thMs = cfg.silence.baseHours * traits.sociability * 3_600_000
    const coreAnchor = Number(prevState?.lastHostActiveAtMs)
    const anchor = Math.max(Number.isFinite(coreAnchor) && coreAnchor > 0 ? coreAnchor : 0, sidecar.activitySeenMs || 0)
    if (anchor > 0 && t - anchor >= thMs && sidecar.silenceFedAnchorMs !== anchor) {
      hostEvents.push({ t: 'silence' })
      sidecar.silenceFedAnchorMs = anchor
      log('body-host：长沉默——安静计时到点（阈值×今天社交电量），silence 事件已喂核（日限 2 次 + 「有点想她了」在核内）。')
    }
  }
  if (hostEvents.length) tickEvents = [...tickEvents, ...hostEvents]

  // ---- 核 tick（同输入必同输出——C0-12；本层零数值加工）----
  const { state, utterances } = coreTick(prevState, { nowMs: t, events: tickEvents, daySeed, cfg, tzOffsetMinutes: tzMin })
  state.lastSeenBalance = balance // R9 余额读面落账：本拍读出什么落什么（读不出=null 如实）——星图 v2.balance 透传自此活

  // ---- 写回：词汇行先落（账照长）、状态原子写、游标侧账收尾（崩溃窗见头注）----
  let written = 0
  const eventsOut = join(home, 'body-events.jsonl')
  for (const u of utterances ?? []) {
    const ev = makeEvent(String(u.kind ?? ''), String(u.text ?? ''), Number(u.at) || t, u.bucket ? { bucket: u.bucket } : undefined)
    if (ev && appendEvent(eventsOut, ev)) written++
  }
  // R9 接管首拍钳位修复（2026-12-01）：moodEventsConsumed 随拍回写共享 state.json（v1 兼容字段）。
  // 口径（「接管不重放历史」对两台引擎同时成立）：
  //   · 迁移拍 = v1 自带账位（v1 没吃完的行仍是 v1 的——「v1 期间的事件是 v1 模型该消化的」；
  //     v1 缺账位才退本拍游标）；壳自己的侧账照旧独立拨尾，v2 侧历史不重放语义零变化；
  //   · 此后每拍 = 在役续读位 max(盘上现值, 本拍游标)——盘上账线被 v1 并发推进时以 v1 为准，
  //     绝不把账线拨回去（拨回去 = v1 再拉起重放）；
  //   · 只落盘、不进返回值：返回 state 保持核出口逐位原样（C0-12 双喂钉比对面零变化）。
  //   生产注记：现役 state.json 已带 moodEventsConsumed=107（v1 混合写回的遗产，normalizeState
  //   逐拍透传）——本修复把这条生命线从「事故遗产」变成「每拍显式回写」，fresh 迁移不再裸奔。
  const sharedCursor = v1Cursor != null ? v1Cursor : Math.max(Math.floor(Number(prevState?.moodEventsConsumed) || 0), cursor)
  atomicWriteJson(stateFile, { ...state, moodEventsConsumed: sharedCursor })
  atomicWriteJson(sidecarPath, { v: 1, moodEventsConsumed: cursor, moodCursorNeedsCalibration: sidecar.moodCursorNeedsCalibration === true, lastTickAtMs: t, missedFedKeys: sidecar.missedFedKeys ?? [], balanceReadUnknown: balance == null, activitySeenMs: sidecar.activitySeenMs ?? 0, silenceFedAnchorMs: sidecar.silenceFedAnchorMs ?? 0, note: 'shihai-shell 身体托管侧账（游标随适配层走，设计稿 §9 迁移丢弃面注记；missedFedKeys=R9 三餐喂核的漏餐已喂账；balanceReadUnknown=R10A-10 余额读不出一次报状态位；activitySeenMs/silenceFedAnchorMs=R11-G2 宿主活跃与长沉默的防重喂账——同一次活跃/同一段沉默只喂一次）' })
  if (written) log(`body-host：快层词汇 ${written} 条落 ${eventsOut}；五驱力已写回 state.json（本拍消费 ${rows.length} 行 mood-events）。`)
  return { ran: true, state, utterances: utterances ?? [], events: tickEvents, daySeed, consumed: rows.length, seeded: firstHostedTick } // events 含 R9 topup（本拍喂核的完整归一事件流）
}

/**
 * startBodyHost({ bodyHome, moodEventsPath, cfgPath, log, now, intervalMs, alive })
 * → { tickOnce, start, stop, describe }。alive 谓词为假时自停（壳锁不在手不留悬空拍，urge-hook 同款）。
 */
export function startBodyHost({ bodyHome, moodEventsPath = '', cfgPath = '', sessionsDir = '', log = () => {}, now = () => Date.now(), intervalMs = BODY_TICK_MS, alive = null } = {}) {
  let timer = null
  let running = false

  async function tick() {
    if (typeof alive === 'function' && !alive()) {
      stop()
      return { ran: false, why: '壳锁已不在手——身体托管自停。' }
    }
    return tickOnce({ bodyHome, moodEventsPath, cfgPath, sessionsDir, nowMs: now(), log })
  }

  function tickGuarded() {
    if (running) return
    running = true
    tick()
      .catch((err) => log(`body-host tick 异常（真话）：${String(err?.stack ?? err?.message ?? err).slice(0, 200)}`))
      .finally(() => {
        running = false
      })
  }

  function start({ immediate = false } = {}) {
    if (timer) return stop
    const ms = Math.max(1000, Number(intervalMs) || BODY_TICK_MS)
    timer = setInterval(tickGuarded, ms)
    if (typeof timer.unref === 'function') timer.unref()
    if (immediate) tickGuarded()
    log(`身体托管起拍（${Math.round(ms / 1000)}s/拍，身体家=${bodyHome}）——壳 tick 喂 v2 核（#37 甲案）。`)
    return stop
  }

  function stop() {
    if (timer) {
      clearInterval(timer)
      timer = null
      log('身体托管停拍。')
    }
  }

  function describe() {
    const side = readSidecar(String(bodyHome ?? '').trim() || '')
    return { bodyHome, moodEventsPath: moodEventsPath || join(String(bodyHome ?? ''), 'mood-events.jsonl'), ticking: Boolean(timer), cursor: side.moodEventsConsumed, calibrationFlag: side.moodCursorNeedsCalibration, missedFed: (side.missedFedKeys ?? []).length, balanceReadUnknown: side.balanceReadUnknown === true, activitySeenMs: side.activitySeenMs, silenceFedAnchorMs: side.silenceFedAnchorMs }
  }

  return { tick, start, stop, describe }
}
