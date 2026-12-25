/**
 * dsh-body —— 给她一副身体（host 插件，纯 JS，零依赖）
 *
 * 用户 m00362 说的机制，逐条落在这里：
 *   ① 一日三餐按点吃，吃没吃饱看饭钱（余额）：钱多减得多，钱少减得少；
 *   ② 饥饿值随时间一直涨；
 *   ③ 精力随时间掉，睡觉开始回 —— 所以熬夜的人（和她）自然会困；
 *   ④ 心情跟记忆插件联动：被骂/挨饿往下掉，被夸往上升，掉的时候分方向
 *      （insult → anger，难过的话 → sadness）。
 *
 * 三条自己给自己立的规矩：
 *   · **只注入感觉，不注入数字**（渲染文本里连一个阿拉伯数字都没有）；
 *   · **状态绝不阻断她写字**：不碰 growth_commit / her_diary / her_leave，
 *     也不注册任何 guard，只是往 system prompt 里多一段（隔离走目录判断：
 *     denyRoots 命中的会话连段都看不见，见 isTarget / deniedRoots）；
 *   · **不写进别人家**：状态文件放自己的目录，目标会话要么按 cwd 认，
 *     要么按 dsh-fish 的 home.json 里那条 sessionId 认。
 *
 * 零依赖是刻意的：本插件用 `link:` 方式装在 profile 外面，
 * Node 从真实路径往上找 node_modules 找不到 profile 里的包（dsh-fish 同样零依赖）。
 *
 * 配置是热的：`<dataDir>/config.json` 每次心跳/每次挂载前都会重读（2 秒节流），
 * 改完不用重装、不用重启 —— 除了 tickMs 和 dataDir（这两个是 apply 时定下的）。
 */

import { rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  advance,
  applyMoodEvent,
  applyTopUp,
  clamp,
  defaultState,
  detectTopUp,
  detectTopUpFromCredits,
  eatMeal,
  mealDue,
  minutesOfDay,
  parseHHMM,
  renderBody,
  tierOf,
} from './lib/body.js'
import { applyConfigPatch, tailLines } from './lib/report.js'
import { appendEvent, countEvents, makeEvent, readEvents, renderFastSection } from './lib/fast.js'
import { resolveGateRules } from './lib/gate.js' // 注意门控 v1：规则表清洗（坏形回落默认表，生命内核三期）
import {
  dayKeyFromMs,
  daySeedOf,
  mergeV2Cfg,
  migrateStateV1toV2,
  tick as tickV2Core,
} from './lib/body-v2.mjs'
import { mergeEventsByTime, readSproutEvents, resolveV2Switch } from './lib/v2-events.mjs'
import { planLocalEvents } from './lib/v2-wiring.mjs'
import { rowsFromUtterances } from './lib/v2-vocab.mjs'
import { observeShocks, settleCheck } from './lib/shaping.js' // 重大变故与冷静期（生命内核四期 G3：纯逻辑住 lib/shaping.js，壳只接线）
import { countLedgerNew, phaseOfPoints } from './lib/growth.mjs' // 经历量计量与成长阶段（生命内核四期 G1：纯逻辑住 lib/growth.mjs，壳只接线；2026-12-23 修路径：文件是 .mjs 不是 .js）
import {
  collectActivityRows,
  learnRhythm,
  localDateKey,
  readActivityLog,
  sleepState,
  writeActivityLog,
} from './lib/rhythm.js'
import {
  atomicWriteJson,
  claimInstance,
  instanceStillOwner,
  isUnder,
  loadOverrides,
  loadState,
  makeFileLogger,
  readBalance,
  readCreditSnapshot,
  readJsonSafe,
  readMoodEvents,
  resolveDshHome,
} from './lib/store.js'
// 识海统一化 M3（sea-unified-design.md §2.1）：注入装配、隔离判定底座、统一配置与生命周期灯
// 收编到基座——身体/记忆/主动共用同一套语义（判定单实现，不再各持一份同源拷贝）。
import { createInjection, loadSeaConfig, scopeOk as seaScopeOk, sharedSeaBase } from '../core/sea-base.mjs'

export const name = 'dsh-body'

/**
 * 硬依赖：注入要走 systemPrompt；装载器会等它就绪再 apply。
 * webServer / connection 是设置页那半边要的（数据接口 + 信任栅栏），
 * 宿主没有的话插件照样跑，只是设置页会显示"连不上"。
 */
export const inject = ['systemPrompt', 'webServer', 'connection']

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG = readJsonSafe(join(HERE, 'package.json'), {})
const VERSION = String(PKG?.version ?? '0.0.0')

// 识海统一化（M3，sea-unified-design.md §2.2）：统一配置住 DSH 家根——识海全局三器官共用，
// 不在身体自己的数据目录里。文件不存在 = 统一配置未启用，行为与 M2 之前逐字同。
const SEA_CONFIG_FILE = join(resolveDshHome(), 'sea-config.json')

/** 配置重新读取的最小间隔（毫秒）—— 改 config.json 后最多 2 秒生效 */
const REFRESH_MS = 2000

export const DEFAULTS = {
  /** 器官总开关（M3 统一化：organs.body.enabled 的映射键；缺省 true = 行为零变化）。
   *  false = 身体整个不挂（onCreated 直接不进），lifecycle 灯显示 disabled。 */
  enabled: true,
  /** 心跳间隔（毫秒）。5 分钟足够，一天也才 288 次。**只在 apply 时读一次** */
  tickMs: 300000,
  /** 状态目录；留空 = <DSH_HOME>/.dsh-body。**只在 apply 时读一次** */
  dataDir: '',
  /** 状态文件；留空 = <dataDir>/state.json */
  stateFile: '',
  /** 外部心情事件（jsonl）；留空 = <dataDir>/mood-events.jsonl */
  moodFile: '',
  /** 宿主用量账本；留空 = <DSH_HOME>/.dshw-usage.json */
  balanceFile: '',
  /** 她的家（dsh-fish 的 root）；留空 = env DSH_FISH_HOME / ~/.dsh-fish-location.json / ~/.dsh-fish */
  fishHome: '',
  /** 给所有会话都挂身体（默认否：只给她） */
  applyToAll: false,
  /** 目标 cwd 根；留空时自动用 fishHome */
  targetRoot: '',
  /** 目标 sessionId；留空时自动读 <fishHome>/home.json 的 sessionId */
  targetSessionIds: [],
  /**
   * 隔离工作区（对齐 dsh-remember）：
   * allowRoots —— 显式白名单，填了就按名单来（targetRoot 不再兼职放行）；留空 = 跟 targetRoot 一样宽。
   * denyRoots —— 黑名单，优先于一切放行（applyToAll 也拦）：先隔离、后放行。
   */
  allowRoots: [],
  denyRoots: [],
  /** 挂在 system prompt 里的段名与顺序（dsh-fish 的身份段是 8500–8700，这里排在后面） */
  sectionName: 'dsh-body',
  sectionOrder: 8800,
  /** 插件关了很久再启动时，最多补算多少小时，免得一口气算到饿死 */
  maxCatchUpHours: 12,
  /** 饭点窗口关了之后再等几分钟才认定"这顿没吃上"（默认 5，够容心跳间隔和时钟偏差） */
  missedGraceMinutes: 5,
  /** 经历量账本源（生命内核四期 G1）：指向 dsh-remember 的 memory.json 才启用账本半边计数；
   *  留空 = 只数 mood-events 的有效情绪事件（起底 + 增量），账本半边关闭 */
  ledgerFile: '',
  /** 饭钱涨了（他充值/添饭）就当场记一顿加饭，不等饭点 */
  topUpEnabled: true,
  /** 行为提示阈值（WP1）：身体数值越过线就在注入段尾加一句「怎么做」的提示；缺省关不掉——
   *  想关某条把阈值推到够不着的极端（如 moodBelow: -101）。热配置，改了下拍生效。 */
  behaviorHints: { moodBelow: 0, hungerAbove: 60, energyBelow: 30 },
  /** 把每次真的被宿主取走的那段身体文字写进日志（排查注入用） */
  debug: false,
  /** 睡眠窗（睡着回精力、饥饿涨得慢）；跨天写 23:00 → 08:00 */
  sleep: { start: '23:00', end: '08:00' },
  /**
   * 自适应作息（2026-12-19 猫猫拍板）：静态窗适配不了动态作息（有时 7 点起有时 9 点还没起），
   * 从实际行为（mood/body 事件 + 宿主渲染信号）学动态醒/睡窗——activity-log.jsonl 每天一行
   * 首末活跃，最近 learnDays 天、样本 ≥ minSamples 才学，醒点=首次活跃均值、
   * 睡点=末次活跃均值+30 分钟，各带 ±varianceHours 浮动带；注入段的状态行按置信度渐变说
   * 「可能刚醒/可能在收尾」，不咬死硬性判定。纯判定在 lib/rhythm.js。
   * enabled=false（或样本不够）完全回退静态行为（向后兼容）。热配置，改了下拍生效。
   */
  sleepAdaptive: { enabled: true, learnDays: 7, varianceHours: 1.5, minSamples: 3 },
  rates: {},
  initial: {},
  /** 一日三餐 */
  meals: [
    { id: 'breakfast', label: '早饭', at: '08:30', windowMinutes: 90 },
    { id: 'lunch', label: '中饭', at: '12:30', windowMinutes: 90 },
    { id: 'dinner', label: '晚饭', at: '18:30', windowMinutes: 120 },
  ],
  /**
   * 饭钱档位（按 min 从大到小）。
   * fill 是这一顿减掉的饥饿，对着"一天涨多少"来配：
   * 醒着 15 小时 ×6 + 睡着 9 小时 ×2 ≈ 一天涨 108。
   * 三顿都吃饱（40×3=120）能盖住它 —— 钱够就不会真饿着；
   * 七分饱（30×3=90）盖不住 —— 钱不够就会一天天越来越饿。
   */
  tiers: [
    { min: 5, key: 'full', label: '吃饱', fill: 40, mood: 6 },
    { min: 2, key: 'seven', label: '七分饱', fill: 30, mood: 4 },
    { min: 0.5, key: 'three', label: '三分饱', fill: 15, mood: 2 },
    { min: 0.0000001, key: 'sip', label: '只喝到点水', fill: 5, mood: 0 },
  ],
  /**
   * 快层：秒级发生的事（吃了一顿 / 错过一顿 / 他添了饭 / 心情事件 / 身上到线）
   * 写成 append-only 的事件流，一行一件。中层（dsh-remember）会来读它。
   * 留空 = <dataDir>/body-events.jsonl
   */
  eventsFile: '',
  /** 要不要把秒级的事写进事件流 */
  eventsEnabled: true,
  /** 开头挂不挂【刚刚】那一段 */
  fastEnabled: true,
  /** 【刚刚】段的名字（别跟身体段撞） */
  fastSectionName: 'dsh-body:fast',
  /** 【刚刚】段的顺序：账本段 8720 之后、身体段 8800 之前 */
  fastSectionOrder: 8750,
  /** 【刚刚】只留多久以内的事（分钟；0 = 不限新鲜度） */
  fastTtlMinutes: 120,
  /** 【刚刚】最多几行 */
  fastMaxLines: 5,
  /** 【刚刚】整段最多多少字 */
  fastMaxChars: 300,
}

function mergeConfig(base, ...layers) {
  const out = { ...base }
  for (const layer of layers) {
    if (!layer || typeof layer !== 'object') continue
    for (const [k, v] of Object.entries(layer)) {
      if (v === undefined) continue
      if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
        out[k] = { ...out[k], ...v }
      } else {
        out[k] = v
      }
    }
  }
  return out
}

function sessionIdOf(agent) {
  return String(agent?.session?.header?.id ?? agent?.session?.id ?? '')
}

function cwdOf(agent) {
  return String(agent?.session?.header?.cwd ?? agent?.header?.cwd ?? agent?.session?.cwd ?? '')
}

/** 她的家：env → 指针文件 → 默认 ~/.dsh-fish */
export function resolveFishHome(configured) {
  if (configured) return configured
  const env = process.env.DSH_FISH_HOME
  if (env && String(env).trim()) return String(env).trim()
  const home = process.env.USERPROFILE || process.env.HOME || process.env.HOMEPATH || ''
  const ptr = readJsonSafe(join(home, '.dsh-fish-location.json'), null)
  if (ptr?.root) return String(ptr.root)
  return join(home, '.dsh-fish')
}

export function apply(ctx, baseConfig = {}) {
  // dataDir / tickMs 是 apply 时定下的，config.json 改不动它们（先有目录，才谈得上读配置）
  const dataDir = baseConfig.dataDir || join(resolveDshHome(), '.dsh-body')
  const tickMs = Number(baseConfig.tickMs) > 0 ? Number(baseConfig.tickMs) : DEFAULTS.tickMs
  const dshHome = resolveDshHome()

  const fileLog = makeFileLogger(join(dataDir, 'dsh-body.log'))
  const log = (line) => {
    const text = `[dsh-body] ${line}`
    try {
      ctx.logger?.info?.(text)
    } catch {
      /* 宿主 logger 不一定有 */
    }
    fileLog(text)
  }

  // ---- 配置：热的（改 config.json，最多 2 秒生效，不用重启） ----
  let cfgCache = null
  let cfgAt = 0
  let targetCache = null
  let targetAt = 0

  /** 统一配置的合并层（M3）：sea-config.json 存在即接管 isolation 三把钥匙、sessions 会话目标
   *  （三器官共用同一份 targetSessionIds——统一化的核心收益）与 organs.body 私有键。
   *  **部署显式开（baseConfig.seaConfig === true）**：sea-config 住 ~/.dsh（测试与生产共享家目录），
   *  缺省不读（缺省零变化；挡下钉/BOM 回归教训——测试 harness 的配置注入会被生产全局配置翻转）。
   *  baseConfig 显式给过且非空的键也不越权（部署真相优先）。
   *  热读窗口与 config.json 的互不干扰；坏盘粘读 + log 由 sea-base 的 loadSeaConfig 负责。
   *  未启用 = 这层不存在（行为与 M2 之前逐字同）。 */
  const seaCache = { at: 0, value: null }
  function seaOverrides(now = Date.now()) {
    if (!(baseConfig && typeof baseConfig === 'object' && baseConfig.seaConfig === true)) return null
    const { cfg, fromDisk } = loadSeaConfig(SEA_CONFIG_FILE, { log, now, cache: seaCache })
    if (!fromDisk) return null
    const organ = cfg.organs?.body && typeof cfg.organs.body === 'object' ? cfg.organs.body : {}
    const bc = baseConfig && typeof baseConfig === 'object' ? baseConfig : {}
    const bcHas = (k) => {
      const v = bc[k]
      return Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && String(v).trim() !== ''
    }
    const out = {}
    if (!bcHas('allowRoots') && cfg.sea.isolation.allowRoots.length) out.allowRoots = cfg.sea.isolation.allowRoots
    if (!bcHas('denyRoots') && cfg.sea.isolation.denyRoots.length) out.denyRoots = cfg.sea.isolation.denyRoots
    if (!bcHas('targetRoot') && cfg.sea.isolation.targetRoot) out.targetRoot = cfg.sea.isolation.targetRoot
    const ids = cfg.sea.sessions.targetSessionIds
    if (ids.length && !bcHas('targetSessionIds')) out.targetSessionIds = ids // 空表不覆盖（兜底 fishHome 语义保留）
    for (const [k, v] of Object.entries(organ)) {
      if (k === 'enabled') {
        out.enabled = v !== false // 身体没有旧的总开关键——统一配置 enabled 是它的第一次现身，恒生效
        continue
      }
      if (k in DEFAULTS && !bcHas(k)) out[k] = v
    }
    return out
  }

  function getCfg(force = false) {
    const now = Date.now()
    if (force || !cfgCache || now - cfgAt > REFRESH_MS) {
      const sea = seaOverrides(now)
      cfgCache = mergeConfig(DEFAULTS, baseConfig, loadOverrides(dataDir), sea ?? {})
      cfgAt = now
    }
    return cfgCache
  }

  function getTargets(force = false) {
    const now = Date.now()
    if (force || !targetCache || now - targetAt > REFRESH_MS) {
      const cfg = getCfg()
      const fishHome = resolveFishHome(cfg.fishHome)
      let root = cfg.targetRoot
      const ids = [...(Array.isArray(cfg.targetSessionIds) ? cfg.targetSessionIds : [])].map(String)
      if (!root && ids.length === 0) {
        root = fishHome
        const homeJson = readJsonSafe(join(fishHome, 'home.json'), null)
        if (homeJson?.sessionId) ids.push(String(homeJson.sessionId))
      }
      targetCache = { root, ids, bare: new Set(ids.map((s) => s.replace(/^session-/, ''))) }
      targetAt = now
    }
    return targetCache
  }

  function isTarget(agent) {
    if (deniedRoots(agent)) return false
    if (getCfg().applyToAll) return true
    const t = getTargets()
    const sid = sessionIdOf(agent)
    if (sid && (t.ids.includes(sid) || t.bare.has(sid.replace(/^session-/, '')))) return true
    const cwd = cwdOf(agent)
    if (!cwd) return false
    const allow = Array.isArray(getCfg().allowRoots) ? getCfg().allowRoots.filter(Boolean) : []
    const roots = allow.length ? allow : t.root ? [t.root] : []
    if (!roots.length) return false // 没收窄目标 = 不是她的（身体只挂给她；与 sea-base「未收窄放行」不同义）
    // M3 收编：allow/target 层的判定底座统一走基座（allow 白名单优先、target 兜底——同源同语义）。
    return seaScopeOk(cwd, { allowRoots: allow, targetRoot: t.root }).ok
  }

  /** 黑名单：命中就隔离，cwd 拿不到时宁可不挂（先隔离、后放行）。 */
  function deniedRoots(agent) {
    const roots = getCfg().denyRoots
    if (!Array.isArray(roots) || !roots.length) return false
    const cwd = cwdOf(agent)
    if (!cwd) return true
    // M3 收编：deny 层的判定底座统一走基座（isUnder 收口版路径归一——大小写/正反斜杠都认）。
    return !seaScopeOk(cwd, { denyRoots: roots }).ok
  }

  function paths() {
    const cfg = getCfg()
    return {
      cfg,
      stateFile: cfg.stateFile || join(dataDir, 'state.json'),
      moodFile: cfg.moodFile || join(dataDir, 'mood-events.jsonl'),
      eventsFile: cfg.eventsFile || join(dataDir, 'body-events.jsonl'),
      statusFile: join(dataDir, 'status.json'),
      activityFile: join(dataDir, 'activity-log.jsonl'),
    }
  }

  /**
   * 自适应作息配置归一（坏形/越界兜默认；learnDays 上限 14——activity-log 只留 14 天）。
   * `"sleepAdaptive": false`（布尔）也认 = 关；缺对象键时 enabled 缺省开（DEFAULTS 同拍）。
   */
  function adaptiveCfg(cfg) {
    const raw = cfg?.sleepAdaptive
    const a = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
    const int = (v, def, lo, hi) => {
      const n = Math.floor(Number(v))
      return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def
    }
    const num = (v, def, lo, hi) => {
      const n = Number(v)
      return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def
    }
    return {
      enabled: raw === false ? false : a.enabled !== false,
      learnDays: int(a.learnDays, 7, 1, 14),
      varianceHours: num(a.varianceHours, 1.5, 0.5, 6),
      minSamples: int(a.minSamples, 3, 1, 14),
    }
  }

  {
    const t = getTargets(true)
    log(`启动：状态 ${join(dataDir, 'state.json')}；只挂给她 → root=${t.root || '(未配置)'} ids=${t.ids.join(',') || '(无)'}（applyToAll=${getCfg().applyToAll}）`)
  }

  // M3：把「身体」这盏灯点在共享基座上（sharedSeaBase 模块级单例——三盏灯同屋，M2 记忆已点，
  // M4 主动随后；health() 一次看全，M5 的 sea/status 读它）。尽力而为：灯没点上不拦身体。
  try {
    const sea = sharedSeaBase({ configFile: SEA_CONFIG_FILE, log })
    sea.lifecycle.register('body', { enabled: getCfg().enabled !== false })
    void sea.lifecycle.start('body')
  } catch {
    /* 基座没点上也别拦身体 */
  }

  // 单例闸（批 D4）：新实例总是接管 instance.lock；旧实例的下一拍 tick 读到锁换了主人
  // 就让位——只打一行日志就回家，不再吃饭、不再折情绪、不再写 body-events。
  const instanceLock = claimInstance(dataDir)
  let instanceYieldLogged = false
  function instanceYielded() {
    const mine = instanceStillOwner(instanceLock)
    if (!mine && !instanceYieldLogged) {
      instanceYieldLogged = true
      log('单例闸：身体已由新实例接管，本实例的 tick 让位（不再吃饭、不再折情绪）。')
    }
    return !mine
  }

  function load(stateFile) {
    return loadState(stateFile, Date.now(), (t) => defaultState(t, getCfg().initial), ({ file, kept, broken, state: empty }) => {
      // 2026-11-27：坏状态不静默（跟 dsh-look 同款体检）——留证 + 亮灯，身体从默认起步。
      // 2026-11-28 审核拆分：读不动（占用/锁）≠ 读出来认不出——只有后者才改名留证。
      log(
        `身体状态读不出能认的数（${file}${broken ? '，账认不出来' : '，读的时候被占用/读不动'}）；` +
          `${kept ? '坏文件已留证：' + kept : broken ? '留证失败（文件没动，下一拍再试）' : '文件没动'}；本次按默认值起步`,
      )
      // 游标不许跟着归零（2026-11-28 审核补）：状态重置时 mood-events.jsonl 会全量重放——
      // 几周的夸/骂一次性折进刚初始化的心情，再灌一批「刚刚」快层行。
      // 恢复默认 = 「从现在起算」：游标拨到现有行数，历史行不再重折。
      try {
        const { moodFile: mf } = paths()
        if (mf) {
          const probe = readMoodEvents(mf, 0)
          // R1（R1C-03）：mood 文件此刻读不动（blocked）≠ 空文件 —— 直接拨 0 会在磁盘
          // 恢复后全量重放几周情绪。读不动时挂校准旗，下一拍可读先数行再消费，历史不重放。
          empty.moodEventsConsumed = probe.nextIndex
          empty.moodCursorNeedsCalibration = probe.blocked === true
          if (probe.blocked) {
            log('mood-events.jsonl 此刻读不动——游标先随默认值并挂校准旗，待可读后校准（不全量重放）')
          }
        }
      } catch {
        /* 数不出行数就按 0 起（重放回旧病），但不挡启动 */
      }
    })
  }

  // ---- 渲染（宿主每次组装提示词时取） ----
  let renderCount = 0
  let lastRenderAt = 0
  let renderError = ''
  // 活动信号：宿主来取身体段 = 她这会儿在干活。tick 时折进 state.lastActiveAt，
  // 半小时没人来就算「歇着」，精力小步回血（2026-11-12 精力重做）
  let lastActiveStamp = 0

  // 自适应作息（2026-12-19 猫猫拍板）：当天的渲染信号按日累计（最早/最晚一笔），
  // tick 时并进 activity-log——这是「她在干活」的第一手行为证据。只活在内存里，
  // 重启归零（盘上还有 mood/body 两份事件流兜底，少一天的首笔不致命）。
  const renderActivityByDay = new Map()
  function noteRenderActivity(now) {
    const key = localDateKey(now)
    if (!key) return
    const acc = renderActivityByDay.get(key)
    if (!acc) {
      renderActivityByDay.set(key, { first: now, last: now })
      // Map 别无界长：只留最近两天（跨午夜还醒着的那段按事件自身的日期分组，各归各的天）
      if (renderActivityByDay.size > 4) {
        const keys = [...renderActivityByDay.keys()].sort()
        while (renderActivityByDay.size > 2) renderActivityByDay.delete(keys.shift())
      }
    } else {
      if (now < acc.first) acc.first = now
      if (now > acc.last) acc.last = now
    }
  }

  /**
   * 注入段的作息状态行（渐变文案）：自适应开着且学到了节奏才有话，其余时候 ''（不添乱）。
   * 学不动/读不动一律静默——这只是多一句少一句的事，绝不挡渲染。
   */
  function sleepNoteFor(cfg, now) {
    const ac = adaptiveCfg(cfg)
    if (!ac.enabled) return ''
    try {
      const { activityFile } = paths()
      const rhythm = learnRhythm(readActivityLog(activityFile), ac)
      if (!rhythm) return ''
      return sleepState(minutesOfDay(new Date(now)), rhythm).line
    } catch {
      return ''
    }
  }

  /**
   * 作息采集（每拍一次，跑在 tick 之后）：mood/body 两份事件流 + 渲染信号 →
   * activity-log.jsonl 每天一行 {date, firstActive, lastActive}，滚动留 14 天。
   * 账没变就不写盘；任何一步炸了由 runTick 的 try/catch 兜着，不拖心跳。
   */
  function recordActivity(st, now) {
    const cfg = getCfg()
    if (!adaptiveCfg(cfg).enabled) return
    const { activityFile, moodFile, eventsFile } = paths()
    const existing = readActivityLog(activityFile)
    // 渲染信号：内存账（进程内当天最早/最晚）+ state.lastActiveAt 兜底（重启后至少最新一笔不丢）
    let renderFirst = 0
    let renderLast = 0
    const acc = renderActivityByDay.get(localDateKey(now))
    if (acc) {
      renderFirst = acc.first
      renderLast = acc.last
    }
    const stAct = Date.parse(st?.lastActiveAt ?? '')
    if (Number.isFinite(stAct) && stAct > 0 && localDateKey(stAct) === localDateKey(now)) {
      if (!renderFirst || stAct < renderFirst) renderFirst = stAct
      if (stAct > renderLast) renderLast = stAct
    }
    const rows = collectActivityRows(
      existing,
      {
        moodEvents: readEvents(moodFile),
        bodyEvents: readEvents(eventsFile),
        renderFirstMs: renderFirst,
        renderLastMs: renderLast,
      },
      { nowMs: now, keepDays: 14 },
    )
    if (JSON.stringify(rows) === JSON.stringify(existing)) return
    if (writeActivityLog(activityFile, rows)) {
      const today = rows[rows.length - 1]
      log(`作息账：${rows.length} 天${today && today.date === localDateKey(now) ? `（今天 ${today.firstActive}–${today.lastActive}）` : ''}`)
    } else {
      log('作息账写不进去（activity-log.jsonl），下一拍再试')
    }
  }

  // 设置页要看的运行状态（只活在内存里，重启归零）
  const startedAt = Date.now()
  let lastTickAt = 0
  let nextTickAt = startedAt + tickMs
  let lastTickError = ''
  /** sessionId → { sessionId, cwd, attachedAt } */
  const attachedSessions = new Map()
  const anonAttachKeys = new WeakMap() // R2（R1C-26）/ R3A-008 补声明：anon 键按 agent 记，dispose 按原键回收（漏声明曾让每次挂载抛 ReferenceError 被谎报成「挂载失败」）

  /** 门控规则表（生命内核三期·注意门控 v1）：cfg.v2.gate 深合并覆盖 DEFAULTS_V2.gate——
   *  resolveGateRules 兜坏形（坏配置回落默认表，渲染绝不因为配置炸掉）；mergeV2Cfg 抛错
   *  也一样兜住。v1 闸关着时状态无 channels，gate 行自然不占行（不用在这里分叉）。 */
  function gateRulesFor(cfgRaw) {
    try {
      return resolveGateRules(mergeV2Cfg(cfgRaw)?.gate)
    } catch {
      return undefined
    }
  }

  function currentBodyText(agent) {
    const cfg = getCfg()
    const { stateFile } = paths()
    try {
      const now = Date.now()
      noteRenderActivity(now) // 她这会儿在干活——自适应作息的第一手行为证据
      const text = renderBody(load(stateFile), now, cfg.behaviorHints, sleepNoteFor(cfg, now), gateRulesFor(cfg))
      renderCount += 1
      lastRenderAt = now
      lastActiveStamp = now
      renderError = ''
      if (cfg.debug && (renderCount <= 5 || renderCount % 20 === 0)) {
        log(`渲染身体段 #${renderCount}（session=${sessionIdOf(agent) || '?'}）\n${text}`)
      }
      // 宿主把 {{name}} 当提示词变量校验，双花括号会让组装报错
      return text.replace(/\{\{/g, '｛｛').replace(/\}\}/g, '｝｝')
    } catch (err) {
      renderError = String(err?.message ?? err)
      log(`渲染身体段失败：${renderError}`)
      return ''
    }
  }

  /**
   * 【刚刚】那一段：最近发生的事，用话写，不写数字。
   * 一条都没有就返回空字符串（宿主不会显示空段）。
   */
  function currentFastText(agent) {
    const cfg = getCfg()
    if (cfg.fastEnabled === false) return ''
    try {
      const { eventsFile } = paths()
      const now = Date.now()
      const text = renderFastSection(readEvents(eventsFile), {
        now,
        ttlMinutes: cfg.fastTtlMinutes,
        maxLines: cfg.fastMaxLines,
        maxChars: cfg.fastMaxChars,
      })
      if (cfg.debug && text) {
        log(`渲染【刚刚】段（session=${sessionIdOf(agent) || '?'}）\n${text}`)
      }
      return text.replace(/\{\{/g, '｛｛').replace(/\}\}/g, '｝｝')
    } catch (err) {
      log(`渲染【刚刚】段失败：${String(err?.message ?? err)}`)
      return ''
    }
  }

  /** 记一条快层事件（eventsEnabled 关掉就什么都不写）。同一件事只该被调用一次。 */
  function noteEvent(cfg, kind, text, at, detail) {
    if (cfg.eventsEnabled === false) return
    const ev = makeEvent(kind, text, at, detail)
    if (!ev) return
    const { eventsFile } = paths()
    if (!appendEvent(eventsFile, ev)) {
      log(`快层事件写不进去：${kind}`)
      return
    }
    log(`快层：${kind} · ${ev.text}`)
  }

  // ---- 心跳：吃、涨、回、凉 ----
  function tick() {
    if (instanceYielded()) return
    const now = Date.now()
    const { cfg, stateFile, moodFile, statusFile } = paths()
    let st = load(stateFile)

    // ── 身体 v2 部署日（设计稿 §11 部署日接线批；v2-events.mjs「备妥」形状的执行面）──
    // 开关 cfg.v2.enabled（resolveV2Switch 单一事实源）：开着走 v2 核（五驱力/性格层
    // 逐日漂移/事件记忆库/状态生长句），关着 v1 全路径照跑（C0-11 生产闸：一键回 v1，
    // 出问题先关闸再修，不回滚代码）。
    if (resolveV2Switch(cfg)) {
      st = tickV2Path(cfg, st, now, { stateFile, moodFile, statusFile })
      return st
    }

    // 快层：先记下这一轮之前的样子，做完再看哪些事真的发生了（同一件事只记一次）
    const msOf = (v) => {
      const n = Number(v)
      if (Number.isFinite(n) && n > 0) return n
      const t = Date.parse(v)
      return Number.isFinite(t) ? t : 0
    }
    const missedCount = (v) => (Array.isArray(v) ? v.length : Number(v) || 0)
    const was = {
      mealAt: msOf(st.lastMeal?.at),
      topUpAt: msOf(st.lastTopUp?.at),
      missed: missedCount(st.missed),
      hunger: Number(st.hunger) || 0,
      energy: Number(st.energy) || 0,
    }

    if (st.moodCursorNeedsCalibration) {
      // R1（R1C-03）：上拍读不动挂的校准旗 —— 可读后先数清行数再消费，历史不重放
      const full = readMoodEvents(moodFile, 0)
      if (!full.blocked) {
        st.moodEventsConsumed = full.nextIndex
        st.moodCursorNeedsCalibration = false
        log(`mood 游标校准：拨到现有 ${full.nextIndex} 行（历史不重放）`)
      }
    }
    const { events, nextIndex } = readMoodEvents(moodFile, st.moodEventsConsumed)
    for (const ev of events) {
      // 幻影 mood 修复（批 D9）：判「这一行真的动了状态」要看三个标量，不能看 lastMoodEvent——
      // 未知 kind 不清它，陈旧旧值恒真，每条不认识的行都会写一条幻影「心里动了一下」快层事件。
      const beforeMood = { anger: st.anger, sadness: st.sadness, mood: st.mood }
      st = applyMoodEvent(st, ev, now)
      if (st.anger !== beforeMood.anger || st.sadness !== beforeMood.sadness || st.mood !== beforeMood.mood) {
        log(`心情事件 ${String(ev?.kind ?? '')}：anger ${beforeMood.anger.toFixed(1)} → ${st.anger.toFixed(1)}`)
        const kind = String(ev?.kind ?? '')
        const words =
          kind === 'sprout'
            ? String(ev?.text ?? '心头一动').replace(/[0-9０-９]/g, '') // 外部文本只滤数字（出口统一洗，2026-11-28 补；R1C-10 勘正注释）
            : kind === 'praise'
              ? '有人夸了一句，心里亮了一下'
              : kind === 'insult'
                ? '有人骂了一句，心里堵着'
                : kind === 'sad'
                  ? '看到一句让人心里发沉的话，闷了一会儿'
                  : '心里动了一下'
        noteEvent(cfg, 'mood', words, msOf(st.lastMoodEvent?.at) || now, { kind })
      }
    }
    st.moodEventsConsumed = nextIndex

    // 饭钱：既是"这顿吃几分饱"的依据，也是"他刚添了饭"的信号
    const balance = readBalance(cfg.balanceFile, dshHome)
    const balNum = Number(balance)
    // 宿主账本的「观测到的到账累计」快照（2026-12-25）：有它时加饭按 credits 增量算，
    // 不再用余额净差——充值和消耗同时跑时净差会把充值记小甚至抵成 0（账本 r_1bnsdea102v77）。
    const topUpCredits = readCreditSnapshot(cfg.balanceFile, dshHome, now)

    // 加饭：饭钱涨了就是往锅里添了 —— 不等饭点，当场吃。
    // 第一次看到饭钱只记基准不触发；读不到就保持上次的基准，别把"没读到"当成"添了"。
    if (cfg.topUpEnabled) {
      const gain = topUpCredits
        ? detectTopUpFromCredits(st.lastTopUpCredits, topUpCredits)
        : detectTopUp(st.lastSeenBalance, balance)
      if (gain > 0) {
        const before = st.hunger
        st = applyTopUp(st, gain, now)
        log(
          `加饭：饭钱 +¥${gain.toFixed(2)}，饥饿 ${before.toFixed(1)} → ${st.hunger.toFixed(1)}、心情 ${st.mood.toFixed(1)}（${st.lastTopUp?.tierLabel ?? ''}）`,
        )
        if (msOf(st.lastTopUp?.at) > was.topUpAt) {
          noteEvent(cfg, 'topup', '他往锅里添了饭，肚子一下子暖了', msOf(st.lastTopUp.at), {
            tier: st.lastTopUp?.tierLabel ?? '',
          })
        }
      }
    }
    if (Number.isFinite(balNum)) st.lastSeenBalance = balNum
    if (topUpCredits) st.lastTopUpCredits = topUpCredits

    // grace 显式配 0 也算数（`Number(x) || 5` 会把 0 吞成 5，2026-11-16 修）
    const graceRaw = Number(cfg.missedGraceMinutes)
    const graceMinutes = Number.isFinite(graceRaw) ? graceRaw : 5
    const meal = mealDue(new Date(now), cfg.meals, st, null, graceMinutes)
    if (meal) {
      const tier = tierOf(balance, cfg.tiers)
      st = eatMeal(st, meal, tier, now, graceMinutes)
      log(`${meal.label}：余额=${balance == null ? '读不到' : balance} → ${tier.label}（饥饿 ${st.hunger.toFixed(1)}）`)
      if (msOf(st.lastMeal?.at) > was.mealAt && String(st.lastMeal?.id) !== 'topup') {
        noteEvent(cfg, 'meal', `吃过${meal.label}了，胃里踏实一点`, msOf(st.lastMeal.at), {
          meal: String(meal.id),
          tier: String(tier.key),
        })
      }
    }

    // 干活的章：宿主来取过身体段，就记一笔「这会儿在动」——安静与否由 advance 判
    if (lastActiveStamp > 0) {
      const prevActiveMs = Date.parse(st.lastActiveAt ?? '') || 0
      if (lastActiveStamp > prevActiveMs) st.lastActiveAt = new Date(lastActiveStamp).toISOString()
    }
    st = advance(st, now, {
      rates: cfg.rates,
      meals: cfg.meals,
      maxCatchUpHours: cfg.maxCatchUpHours,
      missedGraceMinutes: cfg.missedGraceMinutes,
      sleepStartMin: parseHHMM(cfg.sleep?.start),
      sleepEndMin: parseHHMM(cfg.sleep?.end),
    })
    st.hunger = clamp(st.hunger, 0, 100)

    // 错过一顿：advance 认出来的（freshMissed），一顿一行
    if (missedCount(st.missed) > was.missed) {
      const labels = Array.isArray(st.lastMissedLabels) ? st.lastMissedLabels.filter(Boolean) : []
      const words = labels.length
        ? `错过了${labels.join('、')}，胃里空落落的`
        : '错过了一顿，胃里空落落的'
      noteEvent(cfg, 'missed', words, msOf(st.lastMissedAt) || now, { missed: labels })
    }
    // 身上到线：刚越过线的那一次才记（饿过头 / 困到撑不住）
    if (was.hunger <= 70 && st.hunger > 70) {
      noteEvent(cfg, 'threshold', '饿到有点发慌了', now, { what: 'hunger' })
    }
    if (was.energy >= 25 && st.energy < 25) {
      noteEvent(cfg, 'threshold', '困得撑不住了', now, { what: 'energy' })
    }

    atomicWriteJson(stateFile, st)
    // 给人看的读数（不进提示词，只是方便你自己查）
    writeStatusFile(cfg, statusFile, st, now)
    return st
  }

  /**
   * 身体 v2 单拍（部署日接线批）：核统一结算五驱力，壳只管 IO 与本地事件发射。
   * 形状逐条对齐 v2-events.mjs 头注释的「部署日接线形状（备妥）」——本函数就是它的执行面。
   * 任何一步炸了都往 lastTickError 走（runTick 兜着），绝不阻断她写字。
   */
  function tickV2Path(cfg, st, now, files) {
    const { stateFile, moodFile, statusFile } = files
    const tzMin = -new Date(now).getTimezoneOffset()

    // ① 形状：现役 v1 state → v2（一次性迁移，读数零跳变——M-2 钉；v:2 标记位判形状）
    if (Number(st?.v) !== 2) {
      const daySeed = daySeedOf(dayKeyFromMs(now, tzMin) || '', 0)
      st = migrateStateV1toV2(st, now, daySeed)
      log('身体 v2：状态已从 v1 迁移（五驱力换轴，读数零跳变）')
    }

    // ② v1 行游标保鲜：v2 期间用字节游标读 sprout 流，v1 的行游标同步推进到最新——
    //    关闸回 v1 时 v1 游标就是新鲜位（v2 期间积累的行不重放，幻影情绪防）。
    //    blocked 时不动游标（v1 自己的校准旗逻辑接管）。
    const v1Cursor = readMoodEvents(moodFile, Number(st.moodEventsConsumed) || 0)
    if (!v1Cursor.blocked) st.moodEventsConsumed = v1Cursor.nextIndex

    // ③ sprout 流：remember 染色笔记的字节游标增量读（R1C-03/R1A-03 纪律在 v2-events.mjs）
    const cfg2 = mergeV2Cfg(cfg)
    const got = readSproutEvents(moodFile, st.v2MoodCursor, {
      nowMs: now,
      levelGate: cfg2.shocks?.tense?.levelGate,
    })
    st.v2MoodCursor = got.cursor
    if (got.blocked) log('身体 v2：mood 流读不动，挂校准旗（不重放历史，恢复后从新尾续读）')
    if (got.reset) log('身体 v2：mood 流被截断/重写，本拍从头重读')

    // ④ 本地事件（壳侧现算：活动/加饭/三餐/错过）与 sprout 流按时序合并喂核
    const balance = readBalance(cfg.balanceFile, dshHome)
    const topUpCredits = readCreditSnapshot(cfg.balanceFile, dshHome, now)
    const plan = planLocalEvents(st, {
      nowMs: now,
      balance,
      topUpCredits,
      topUpEnabled: cfg.topUpEnabled !== false,
      meals: cfg.meals,
      tiers: cfg.tiers,
      missedGraceMinutes: cfg.missedGraceMinutes,
      tzOffsetMinutes: tzMin,
      hostActiveAtMs: lastActiveStamp > 0 ? lastActiveStamp : 0,
    })
    st = { ...st, ...plan.patch }
    for (const line of plan.logs) log(line)

    // ⑤ 核单拍：状态全部由核结算（壳不碰驱动轴）
    const mergedEvents = mergeEventsByTime([got.events, plan.events])
    const r = tickV2Core(st, {
      nowMs: now,
      events: mergedEvents,
      cfg: cfg2,
      tzOffsetMinutes: tzMin,
    })
    st = r.state

    // ⑤.5 生命内核四期 G3：重大变故观察与冷静期结算（设计稿 §四·2；纯逻辑住 lib/shaping.js）
    // 情绪事件逐条过 observeShocks（大冲击环/破极观察档案/条件②柱子三撞），心跳挂 settleCheck
    // （条件①破极判定 + 冷静期结算）。触发即记账不动本性——结算要等冷静期到点且情绪回落。
    // 炸了不拖心跳（与作息采集同分寸），任何一步失败只记一行。
    try {
      if (cfg2.emotion?.enabled !== false) {
        for (const ev of mergedEvents) {
          const obs = observeShocks(st, ev, now, cfg2.emotion?.eventShocks)
          st = obs.state
          for (const ch of obs.watchAdded) log(`破极观察：${ch} 这一撞打得很深，先记着看它散不散得开`)
          for (const tr of obs.triggered) log(`重大变故：${tr.channel} 的柱子被反复撞碎，进冷静期`)
        }
        const sc = settleCheck(st, now, cfg2.emotion?.channels)
        st = sc.state
        for (const line of sc.logs) log(line)
      }
    } catch (err) {
      log(`重大变故观察出错（不拖心跳）：${String(err?.message ?? err).slice(0, 160)}`)
    }

    // ⑤.6 生命内核四期 G1：经历量计量（设计稿 §四·1「按真实经历量算，不按挂机天数」）
    // 两路：①mood-events 增量的有效情绪事件（sprout/praise/insult/sad，与 v2 桥同口径）每条 1 点，
    // 行游标存 experience.moodLine（起底：首拍全量计入=真实履历起底）；②账本最近 30 天新增（45 分钟
    // 节流，cfg.ledgerFile 指向 memory.json 才启用）。阶段判定与阈值在 DEFAULTS_V2.growth。
    // 炸了不拖心跳（与 G3 同分寸）。
    try {
      const exp = st.experience && typeof st.experience === 'object'
        ? { ...st.experience, moodLine: Math.max(0, Math.floor(Number(st.experience.moodLine) || 0)), lastLedgerScanAt: Math.max(0, Math.floor(Number(st.experience.lastLedgerScanAt) || 0)) }
        : { points: 0, phase: 'growth', ledgerLastAtMs: 0, moodLine: 0, lastLedgerScanAt: 0 }
      const VALID = new Set(['sprout', 'praise', 'insult', 'sad'])
      const read = readMoodEvents(moodFile, exp.moodLine)
      if (!read.blocked) {
        let inc = 0
        for (const ev of read.events ?? []) if (VALID.has(String(ev?.kind ?? ''))) inc++
        exp.points += inc
        exp.moodLine = read.nextIndex
      }
      const scanMin = Number(cfg2.growth?.ledgerScanMinMinutes) > 0 ? Number(cfg2.growth.ledgerScanMinMinutes) : 45
      if (cfg.ledgerFile && now - exp.lastLedgerScanAt >= scanMin * 60 * 1000) {
        const mem = readJsonSafe(cfg.ledgerFile, null)
        const nodes = mem && Array.isArray(mem.nodes) ? mem.nodes : []
        exp.points += countLedgerNew(nodes, { sinceMs: exp.lastLedgerScanAt, nowMs: now, windowDays: cfg2.growth?.windowDays })
        exp.lastLedgerScanAt = now
      }
      const beforePhase = exp.phase
      exp.phase = phaseOfPoints(exp.points, cfg2.growth)
      st.experience = exp
      if (beforePhase !== exp.phase) log(`成长阶段：${beforePhase} → ${exp.phase}（经历量 ${exp.points} 点）`)
    } catch (err) {
      log(`经历量计量出错（不拖心跳）：${String(err?.message ?? err).slice(0, 160)}`)
    }

    // ⑥ 状态生长句/事件句 → body-events.jsonl（append-only；v1 fast.js 原样，
    //    kind='state' 不扩 v1 FAST_KINDS——remember 侧未知 kind→'other' 不折情绪，C0-5）
    //    R14-S1 审查轮（P2#2）：补上 v1 noteEvent 同款闸——eventsEnabled 关掉就一行不写。
    const { eventsFile } = paths()
    for (const row of rowsFromUtterances(r.utterances)) {
      if (cfg.eventsEnabled === false) break
      if (!appendEvent(eventsFile, row)) log(`快层事件写不进去：${row.kind}`)
      else log(`快层：${row.kind} · ${row.text}`)
    }

    atomicWriteJson(stateFile, st)
    writeStatusFile(cfg, statusFile, st, now, balance)
    return st
  }

  /** 给人看的读数（不进提示词，只是方便你自己查）——v1/v2 两路共用（v2 state 字段兼容面在案） */
  function writeStatusFile(cfg, statusFile, st, now, balanceHint) {
    atomicWriteJson(statusFile, {
      updatedAt: new Date(now).toISOString(),
      hunger: round(st?.hunger),
      energy: round(st?.energy),
      mood: round(st?.mood),
      anger: round(st?.anger),
      sadness: round(st?.sadness),
      lastMeal: st?.lastMeal,
      missed: st?.missed,
      lastMoodEvent: st?.lastMoodEvent,
      lastTopUp: st?.lastTopUp,
      lastSeenBalance: st?.lastSeenBalance,
      balance: balanceHint != null ? balanceHint : readBalance(cfg.balanceFile, dshHome),
      targets: (() => {
        const t = getTargets()
        return { applyToAll: getCfg().applyToAll, root: t.root, ids: t.ids }
      })(),
    })
  }

  function round(v) {
    return Math.round((Number(v) || 0) * 10) / 10
  }

  /** 心跳包一层：记下这次准不准、下次什么时候（设置页要显示） */
  function runTick() {
    const began = Date.now()
    let st = null
    try {
      st = tick()
      lastTickAt = began
      lastTickError = ''
    } catch (err) {
      lastTickError = String(err?.message ?? err)
      log(`心跳出错：${lastTickError}`)
    }
    // 作息采集挂在心跳之后（自适应作息，2026-12-19 拍板）：炸了不拖心跳
    try {
      recordActivity(st, Date.now())
    } catch (err) {
      log(`作息采集出错：${String(err?.message ?? err)}`)
    }
    nextTickAt = Date.now() + tickMs
  }

  ctx.effect(() => {
    // R11 批 F：tick 让位门——身体托管在壳侧（config tickOwner=shell）时宿主不起拍（双写防：
    // 两处 tick 各写各的 state 会双身分歧——壳 tick E 盘真身、宿主 tick C 盘幻影）。宿主保留
    // 状态面/设置页/渲染（renderBody 照旧，注入照旧），tick 单一事实源在壳。
    // 回滚：删 config 的 tickOwner 键（或改非 shell）即恢复宿主 tick。
    if (String(getCfg().tickOwner ?? '').trim() === 'shell') {
      log('身体 tick 让位：壳侧托管在役（config tickOwner=shell）——本宿主只保留状态面/设置页，不起拍。')
      return
    }
    const timer = setInterval(runTick, tickMs)
    timer.unref?.()
    runTick()
    return () => clearInterval(timer)
  }, 'dsh-body: tick')

  // ---- 注入（每个会话开始跑第一步之前挂上） ----
  const attached = new WeakMap()

  const onCreated = ({ agent } = {}) => {
    try {
      if (!agent || attached.has(agent)) return
      const cfg = getCfg(true)
      if (cfg.enabled === false) return // M3：统一配置 organs.body.enabled=false = 身体整个不挂
      const denied = deniedRoots(agent)
      const hit = !denied && isTarget(agent)
      log(`会话开始：session=${sessionIdOf(agent) || '?'} cwd=${cwdOf(agent) || '?'} → ${denied ? '被隔离（denyRoots）' : hit ? '是她的' : '不是她的，跳过'}`)
      if (!hit) return

      const sp = agent?.ctx?.systemPrompt
      if (!sp || typeof sp.section !== 'function') {
        log('宿主的 agent.ctx 上没有 systemPrompt.section，身体段没挂上')
        return
      }
      // M3 收编：两段直挂收编到基座装配器（调用序=登记序与现行一致；already-registered
      // 残影从容错——现行直挂没这层，重载窗口炸过的话从此不炸；off 收集形状不变）
      const seaInjection = createInjection({ log })
      seaInjection.add(cfg.sectionName, cfg.sectionOrder, () => currentBodyText(agent))
      // 第二段：【刚刚】—— 秒级发生的事，别只闪一下
      if (cfg.fastEnabled !== false) {
        seaInjection.add(cfg.fastSectionName || 'dsh-body:fast', cfg.fastSectionOrder ?? 8750, () => currentFastText(agent))
      }
      const offs = seaInjection.attach(sp)
      // R3A-008 二次修复（2026-12-19 smoke 钉出来的）：dispose 必须是有名变量——
      // M3 收编时改成匿名函数塞 WeakMap，L911 的 effect?.(() => dispose) 引用不到名字，
      // ReferenceError 被下方 try/catch 静默吞掉，effect 没注册上（挂了但没注册）。
      const dispose = () => {
        for (const off of offs) {
          try {
            off()
          } catch {
            /* 已经拆了 */
          }
        }
      }
      attached.set(agent, dispose)
      const attachKey = sessionIdOf(agent) || `anon-${attachedSessions.size + 1}` // R2（R1C-26）：anon 键随 agent 记入 WeakMap，dispose 按原键回收
      attachedSessions.set(attachKey, {
        sessionId: sessionIdOf(agent) || '(无 id)',
        cwd: cwdOf(agent) || '',
        attachedAt: new Date().toISOString(),
      })
      anonAttachKeys.set(agent, attachKey)
      try {
        agent.ctx.effect?.(() => dispose) // effect 契约：注册函数被执行→返回清理函数；dispose 现在是有名变量（R3A-008 二次修复）
      } catch {
        /* 没 effect 就靠 agent 作用域回收 */
      }
      log(`身体段已挂进 system prompt（session=${sessionIdOf(agent) || '?'}）`)
    } catch (err) {
      log(`挂载失败：${err?.message ?? err}`)
    }
  }

  const offCreated = ctx.on?.('agent/created', onCreated)
  const offDisposed = ctx.on?.('agent/disposed', ({ agent } = {}) => {
    if (!agent) return
    attached.delete(agent)
    const sid = sessionIdOf(agent)
    if (sid) attachedSessions.delete(sid)
    else {
      const k = anonAttachKeys.get(agent) // R2（R1C-26）：anon 键按原键回收，不再永久泄漏（含 cwd 的一行）
      if (k) attachedSessions.delete(k)
      anonAttachKeys.delete(agent)
    }
  })
  if (typeof offCreated !== 'function') log('ctx.on 不可用，身体段不会自动挂载')

  // ---- 设置页那半边的数据接口（同源 JSON；信任栅栏跟 dsh-fish 一个写法） ----
  registerRoutes()

  function safeGet(key) {
    try {
      return ctx.get?.(key) ?? null
    } catch {
      return null
    }
  }

  function send(res, code, obj) {
    if (res.writableEnded) return
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(obj, null, 2))
  }

  /** 读请求体：收 Buffer 再一次性解码，汉字不会被 chunk 切断成替换符 */
  function readBody(req, maxBytes = 1_000_000) {
    return new Promise((resolve, reject) => {
      const chunks = []
      let size = 0
      req.on('data', (c) => {
        const b = Buffer.isBuffer(c) ? c : Buffer.from(c)
        size += b.length
        if (size > maxBytes) {
          req.destroy()
          // R14-S1 审查轮（P3→修）：超限回 413（Payload Too Large），不再混进 500
          const err = new Error('body too large')
          err.statusCode = 413
          reject(err)
          return
        }
        chunks.push(b)
      })
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      req.on('error', reject)
    })
  }

  function guarded(handler) {
    return async (req, res) => {
      const conn = safeGet('connection')
      // fail-closed（2026-11-17 复核统一口径，对齐 dsh-remember）：服务不在、方法缺失、
      // 检查抛错 —— 一律 503/403。以前 requestRejection 不是函数时会静默放行。
      if (!conn || typeof conn.requestRejection !== 'function') {
        return send(res, 503, { ok: false, error: 'connection 服务还没就绪（fail closed）' })
      }
      try {
        const rejection = conn.requestRejection(req)
        if (rejection) return send(res, rejection.status ?? 403, { ok: false, error: rejection.message ?? 'forbidden' })
      } catch {
        return send(res, 503, { ok: false, error: '信任检查失败' })
      }
      try {
        await handler(req, res)
      } catch (err) {
        send(res, err?.statusCode ?? 500, { ok: false, error: String(err?.message ?? err) })
      }
    }
  }

  /** 今天还没到的那顿饭（设置页显示"下一顿"用） */
  function nextMealOf(meals, nowMs) {
    const cur = minutesOfDay(new Date(nowMs))
    const rest = (Array.isArray(meals) ? meals : [])
      .map((m) => ({ meal: m, min: parseHHMM(m.at) }))
      .filter((x) => x.min != null && x.min >= cur)
      .sort((a, b) => a.min - b.min)
    if (!rest.length) return null
    const m = rest[0].meal
    return { id: m.id, label: m.label, at: m.at }
  }

  /** 设置页读的那一份：插件的运行状态 + 身体读数 + 生效配置 + 日志尾巴 */
  /**
   * 现在有哪些工作区、各自在不在隔离名单里 —— 设置页按工作区勾选要用。
   * 对齐 dsh-remember 的 listWorkspaces：优先 workspaceRegistry 服务，
   * 拿不到就读 <DSH_HOME>/storages/workspace.json（key 是有损编码，认真实的 path）。
   */
  function listWorkspaces() {
    const cfg = getCfg()
    const deny = Array.isArray(cfg.denyRoots) ? cfg.denyRoots : []
    let rows = []
    try {
      const reg = safeGet('workspaceRegistry')
      const list = reg && typeof reg.list === 'function' ? reg.list() : null
      if (Array.isArray(list)) {
        rows = list.map((w) => ({
          id: String(w?.id ?? ''),
          path: String(w?.path ?? ''),
          title: String(w?.title ?? ''),
          sessions: Array.isArray(w?.sessionIds) ? w.sessionIds.length : 0,
        }))
      }
    } catch {
      /* 服务拿不到就走文件 */
    }
    if (!rows.length) {
      const file = readJsonSafe(join(dshHome, 'storages', 'workspace.json'), null)
      const table = file?.tables?.workspaces
      if (table && typeof table === 'object') {
        rows = Object.entries(table).map(([id, w]) => ({
          id,
          path: String(w?.path ?? ''),
          title: String(w?.title ?? ''),
          sessions: Array.isArray(w?.sessionIds) ? w.sessionIds.length : 0,
        }))
      }
    }
    return rows
      .filter((r) => r.path)
      .map((r) => ({
        ...r,
        isolated: deny.some((d) => isUnder(r.path, d) || isUnder(d, r.path)),
      }))
  }

  function buildStatus() {
    const now = Date.now()
    const { cfg, stateFile, moodFile, eventsFile, statusFile } = paths()
    const st = load(stateFile)
    const tg = getTargets()
    const balance = readBalance(cfg.balanceFile, dshHome)
    const tier = tierOf(balance, cfg.tiers)
    let bodyText = ''
    try {
      bodyText = renderBody(st, now, cfg.behaviorHints, sleepNoteFor(cfg, now), gateRulesFor(cfg)) // 面板预览与注入同文（设置页只看不记活动）
    } catch (err) {
      bodyText = `（渲染失败：${err?.message ?? err}）`
    }
    const logFile = join(dataDir, 'dsh-body.log')
    return {
      ok: true,
      now: new Date(now).toISOString(),
      plugin: {
        name,
        version: VERSION,
        startedAt: new Date(startedAt).toISOString(),
        uptimeMs: now - startedAt,
        dataDir,
        dshHome,
      },
      heartbeat: {
        tickMs,
        // R11 判据同步（维护者「lastTick 语义 bug」）：v2 记时 = state.atMs（dayKey 辅）——
        // tick 在壳侧托管拓扑下跑时，本宿主的内存 lastTickAt 是死的，面板曾据此误报「没在跳」。
        // lastAt/ageMs 改读**共享 state 的 atMs**（谁 tick 谁写，唯一事实源）；宿主自己的 tick
        // 遥测挪到 hostTickAt（陈旧不算病，只是「本宿主没在 tick」的如实记）。
        lastAt: (() => {
          const at = Number(st?.atMs) || Date.parse(st?.lastTick ?? '') || 0
          return at ? new Date(at).toISOString() : null
        })(),
        ageMs: (() => {
          const at = Number(st?.atMs) || Date.parse(st?.lastTick ?? '') || 0
          return at ? now - at : null
        })(),
        hostTickAt: lastTickAt ? new Date(lastTickAt).toISOString() : null,
        nextAt: nextTickAt ? new Date(nextTickAt).toISOString() : null,
        lastError: lastTickError || null,
      },
      injection: {
        renderCount,
        lastRenderAt: lastRenderAt ? new Date(lastRenderAt).toISOString() : null,
        sessions: [...attachedSessions.values()],
        lastError: renderError || null,
        targetRoot: tg.root || '',
        targetIds: tg.ids,
        applyToAll: Boolean(cfg.applyToAll),
        allowRoots: Array.isArray(cfg.allowRoots) ? cfg.allowRoots : [],
        denyRoots: Array.isArray(cfg.denyRoots) ? cfg.denyRoots : [],
      },
      readings: {
        hunger: round(st.hunger),
        energy: round(st.energy),
        mood: round(st.mood),
        anger: round(st.anger),
        sadness: round(st.sadness),
        balance,
        tier: { key: tier.key, label: tier.label, fill: tier.fill },
      },
      bodyText,
      meals: {
        list: cfg.meals,
        lastMeal: st.lastMeal ?? null,
        missed: st.missed ?? [],
        next: nextMealOf(cfg.meals, now),
      },
      topUp: {
        enabled: Boolean(cfg.topUpEnabled),
        last: st.lastTopUp ?? null,
        count: Number(st.topUpCount) || 0,
        lastSeenBalance: Number.isFinite(Number(st.lastSeenBalance)) ? Number(st.lastSeenBalance) : null,
      },
      fast: {
        enabled: cfg.fastEnabled !== false,
        eventsEnabled: cfg.eventsEnabled !== false,
        eventsFile,
        events: countEvents(eventsFile),
        sectionName: cfg.fastSectionName || 'dsh-body:fast',
        sectionOrder: Number(cfg.fastSectionOrder ?? 8750),
        ttlMinutes: Number(cfg.fastTtlMinutes ?? 120),
        maxLines: Number(cfg.fastMaxLines ?? 5),
        maxChars: Number(cfg.fastMaxChars ?? 300),
        text: currentFastText(null),
      },
      // R9 身体观察面板数据节（v2 开着才吐）：星图 HUD 的 v2 区（今日曲线/身体的话/喂食/
      // 机制三灯/诊断）等的就是这一节——识海壳 body-host 停用后这份数据面断供，
      // ui.html 的 v2 区一直空着（2026-12-10 星图 HUD 改进批：字段与 body-v2.mjs state
      // 一一直映，R9 合同形状原样，不做二次加工）。
      v2: Number(st?.v) === 2
        ? {
          v: st.v,
          seq: st.seq,
          atMs: st.atMs,
          dayKey: st.dayKey,
          histH: st.histH,
          histE: st.histE,
          histM: st.histM,
          histA: st.histA,
          histS: st.histS,
          moodV: st.moodV,
          echoPos: st.echoPos,
          echoNeg: st.echoNeg,
          pendingA: st.pendingA,
          pendingS: st.pendingS,
          dayMoodEventSum: st.dayMoodEventSum,
          recentTexts: st.recentTexts,
          stateEmitCountToday: st.stateEmitCountToday,
          mealsEaten: st.mealsEaten,
          missed: { countToday: st.missedCountToday ?? 0, lastAtMs: st.lastMissedAtMs ?? null },
          topUp: { last: st.lastTopUp, count: st.topUpCount ?? 0 },
          lastMeal: st.lastMeal ?? null,
        }
        : null,
      config: { effective: cfg, v2: mergeV2Cfg(cfg), overrides: loadOverrides(dataDir) },
      targets: { applyToAll: Boolean(cfg.applyToAll), root: tg.root || '', ids: tg.ids },
      workspaces: listWorkspaces(),
      paths: {
        dataDir,
        configFile: join(dataDir, 'config.json'),
        stateFile,
        statusFile,
        moodFile,
        eventsFile,
        balanceFile: cfg.balanceFile || join(dshHome, '.dshw-usage.json'),
        logFile,
      },
      logs: tailLines(logFile, 10),
    }
  }

  function registerRoutes() {
    const webServer = safeGet('webServer')
    if (!webServer || typeof webServer.register !== 'function') {
      log('宿主没有 webServer.register，设置页的数据接口没挂上（插件本身照常跑）')
      return
    }

    const routes = [
      ['/status', async (req, res) => {
        if (req.method !== 'GET') return send(res, 405, { ok: false, error: '只接受 GET' })
        return send(res, 200, buildStatus())
      }],

      ['/config', async (req, res) => {
        if (req.method === 'GET') {
          return send(res, 200, { ok: true, effective: getCfg(true), overrides: loadOverrides(dataDir) })
        }
        if (req.method !== 'POST') return send(res, 405, { ok: false, error: '只接受 GET / POST' })
        const text = await readBody(req)
        let patch = {}
        try {
          patch = JSON.parse(text || '{}')
        } catch {
          const err = new Error('正文不是 JSON')
          err.statusCode = 400
          throw err
        }
        const result = applyConfigPatch({ overrides: loadOverrides(dataDir), effective: getCfg(true), patch })
        if (result.ok) {
          atomicWriteJson(join(dataDir, 'config.json'), result.overrides)
          getCfg(true) // 改完立刻重读，不用等那 2 秒
          log(`设置页改了配置：${result.accepted.join('、')}`)
        }
        return send(res, result.ok ? 200 : 400, {
          ok: result.ok,
          accepted: result.accepted,
          rejected: result.rejected,
          effective: getCfg(true),
          overrides: result.overrides,
        })
      }],

      ['/selftest', async (req, res) => {
        if (req.method !== 'POST') return send(res, 405, { ok: false, error: '只接受 POST' })
        // 设置页「测一下」：心跳新鲜度 + 数据目录写探针（写完就删，不落垃圾）
        const t0 = Date.now()
        try {
          const st = buildStatus()
          const hb = st.heartbeat ?? {}
          const tick = Number(hb.tickMs) || 300000
          const hbOk = hb.lastError == null && hb.ageMs != null && hb.ageMs <= tick * 2
          const { stateFile } = paths()
          const probe = `${stateFile}.selftest-probe.json`
          let probeWritten = false
          try {
            atomicWriteJson(probe, { at: t0, probe: true })
            probeWritten = readJsonSafe(probe, null)?.at === t0
          } finally {
            try { rmSync(probe, { force: true }) } catch { /* 删不掉不算失败，别留锁 */ }
          }
          const mins = Math.round((hb.ageMs ?? 0) / 60000)
          return send(res, 200, {
            ok: hbOk && probeWritten,
            ms: Date.now() - t0,
            heartbeat: { ok: hbOk, tickMs: tick, ageMs: hb.ageMs ?? null, lastError: hb.lastError ?? null },
            dataDir,
            note: hbOk && probeWritten
              ? `心跳正常（上一拍 ${mins} 分钟前），数据目录写得进。`
              : !hbOk
                ? '心跳不太对（超了两拍没落，或上次心跳报错）——看健康卡的红字。'
                : '心跳正常，但数据目录写不进——查一下磁盘权限或杀软。',
          })
        } catch (err) {
          return send(res, 200, { ok: false, ms: Date.now() - t0, note: `自检没过：${String(err?.message ?? err).slice(0, 200)}` })
        }
      }],
    ]

    ctx.effect(() => {
      const disposers = []
      for (const [path, handler] of routes) {
        try {
          const d = webServer.register({ kind: 'prefix', path: `/dsh-body${path}`, handler: guarded(handler) })
          if (typeof d === 'function') disposers.push(d)
          else if (d && typeof d.dispose === 'function') disposers.push(() => d.dispose())
        } catch (err) {
          log(`路由注册失败 ${path}：${err?.message ?? err}`)
        }
      }
      if (disposers.length) log(`设置页数据接口已挂上：/dsh-body/status、/dsh-body/config、/dsh-body/selftest（${disposers.length} 条）`)
      else log('设置页数据接口一条都没挂上')
      return () => {
        for (const d of disposers) {
          try {
            d()
          } catch {
            /* ignore */
          }
        }
      }
    }, 'dsh-body: routes')
  }

  return () => {
    try {
      offCreated?.()
    } catch {
      /* ignore */
    }
    try {
      offDisposed?.()
    } catch {
      /* ignore */
    }
  }
}
