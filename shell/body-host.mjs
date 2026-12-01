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

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tick as coreTick, mergeV2Cfg, migrateStateV1toV2, daySeedOf, dayKeyFromMs } from '../dsh-body/lib/body-v2.mjs'
import { readBalance, readMoodEvents, readJsonSafe, atomicWriteJson } from '../dsh-body/lib/store.js'
import { detectTopUp } from '../dsh-body/lib/body.js'
import { appendEvent, makeEvent } from '../dsh-body/lib/fast.js'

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
    const dominant = String(row?.detail?.dominant ?? '')
    const level = Number(row?.detail?.level)
    if (!dominant || !Number.isFinite(level) || level <= 0) return null // 幻影防（R1C-17 同族口径：level 缺失/为 0 的行不喂，核内同闸）
    return { t: 'sprout', dominant, level: Math.min(1, Math.max(0, level)) }
  }
  if (kind === 'praise' || kind === 'insult' || kind === 'sad') return { t: kind }
  return null // 其余 kind 丢弃（核只认归一形状；未知事件核内静默忽略——双重安全）
}

/** 侧账读入（游标 + 校准旗；文件不在 = 合法首拍，L60 判据）。 */
function readSidecar(bodyHome) {
  const raw = readJsonSafe(join(bodyHome, HOST_SIDECAR), null)
  return {
    moodEventsConsumed: Number(raw?.moodEventsConsumed) || 0,
    moodCursorNeedsCalibration: raw?.moodCursorNeedsCalibration === true,
    lastTickAtMs: Number(raw?.lastTickAtMs) || 0,
  }
}

/**
 * 一拍托管：读 + 迁移 + 归一 + 核 tick + 写回。nowMs 必传（时刻一律入参——核与钉都是确定性口径）。
 * 返回 { ran, state, utterances, events, daySeed, note }；身体家缺 state.json = 首拍（迁移走默认态）。
 */
export async function tickOnce({ bodyHome, moodEventsPath = '', cfgPath = '', nowMs, log = () => {} } = {}) {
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
  if (balance == null) {
    log('body-host：余额读面——余额账读不出（balance=null 如实；星图显示「不知道」，不拿旧值冒充现值）。')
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
  atomicWriteJson(sidecarPath, { v: 1, moodEventsConsumed: cursor, moodCursorNeedsCalibration: sidecar.moodCursorNeedsCalibration === true, lastTickAtMs: t, note: 'shihai-shell 身体托管侧账（游标随适配层走，设计稿 §9 迁移丢弃面注记）' })
  if (written) log(`body-host：快层词汇 ${written} 条落 ${eventsOut}；五驱力已写回 state.json（本拍消费 ${rows.length} 行 mood-events）。`)
  return { ran: true, state, utterances: utterances ?? [], events: tickEvents, daySeed, consumed: rows.length, seeded: firstHostedTick } // events 含 R9 topup（本拍喂核的完整归一事件流）
}

/**
 * startBodyHost({ bodyHome, moodEventsPath, cfgPath, log, now, intervalMs, alive })
 * → { tickOnce, start, stop, describe }。alive 谓词为假时自停（壳锁不在手不留悬空拍，urge-hook 同款）。
 */
export function startBodyHost({ bodyHome, moodEventsPath = '', cfgPath = '', log = () => {}, now = () => Date.now(), intervalMs = BODY_TICK_MS, alive = null } = {}) {
  let timer = null
  let running = false

  async function tick() {
    if (typeof alive === 'function' && !alive()) {
      stop()
      return { ran: false, why: '壳锁已不在手——身体托管自停。' }
    }
    return tickOnce({ bodyHome, moodEventsPath, cfgPath, nowMs: now(), log })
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
    return { bodyHome, moodEventsPath: moodEventsPath || join(String(bodyHome ?? ''), 'mood-events.jsonl'), ticking: Boolean(timer), cursor: side.moodEventsConsumed, calibrationFlag: side.moodCursorNeedsCalibration }
  }

  return { tick, start, stop, describe }
}
