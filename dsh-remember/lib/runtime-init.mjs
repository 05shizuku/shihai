/**
 * lib/runtime-init.mjs —— 运行时初始化的共享模块（G-2 批 C twin 收口，R4 批 C）。
 *
 * 这里有且只有一件事：把「配置清洗 + 账本启动读 + 内存镜像读面」收成**单实现**，
 * 两个调用方（index.js 的 inline 组装面、service/server.mjs 的服务壳）都改调它——
 * 批 B 在 server.mjs 里做的「同源双拷 twin」（源锚 index.js 的 sanitizeCfg/ENUM_CFG/
 * loadOverridesLogged/getCfg/loadFastIndex/loadIntentIndex/fastAllEvents/intentAllEvents，
 * 见 server.mjs 批 B 头注）随本批归位删除。
 *
 * 边界（铁律）：
 *   · 本模块属适配层，可 import core 与 lib/store.js，**不可 import index.js**（index.js 改为调它；
 *     DEFAULTS 由调用方经参数喂进来——默认值表住在插件入口，这里只做清洗与组装）；
 *   · 行为零变化：每个函数体都是 index.js 闭包的逐字搬运，仅把 DEFAULTS / baseConfig /
 *     配置文件路径收成参数；
 *   · 行形状语义原样保真（R3A-001 教训）：**fastRaw 存源裸行**（fast 副本文件行＝身体事件
 *     裸行，读取面 normFastEvent 现场归一）；**intentRaw 存归一化事件**（intent 副本文件行＝
 *     intentEventFromMessage 的归一化产物，读取面 normIntentEvent 再归一不变形——桥消息
 *     裸行进这里会得 kind=other/强度 0，情绪流整段饿死）。两种形状别搞混；
 *   · 账本格式零变化：本模块只读副本文件、只填内存索引与镜像，不写任何账本行。
 */

import { readJsonLines, readJsonSafeSticky, readTextSafe } from './store.js'
import { normFastEvent, pushFastIndex } from '../../core/fast.js'
import { normIntentEvent, pushIntentIndex } from '../../core/intent.js'
// 识海统一化 M2（sea-unified-design.md §2.2）：统一配置（sea-config.json）的读与清洗
// 单实现住 core/sea-base.mjs——这里只做「存在即接管」的合并，不复制判定逻辑。
import { loadSeaConfig } from '../../core/sea-base.mjs'

/** 配置热读窗口（逐字同源 index.js REFRESH_MS）。 */
export const REFRESH_MS = 2000

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

function clamp(n, lo, hi) {
  const v = Number(n)
  if (!Number.isFinite(v)) return lo
  return Math.max(lo, Math.min(hi, v))
}

/**
 * 手改坏 config.json 时别让整段悄悄关掉。
 * 数字键拿到非数字（"abc"、null、对象）就回落到默认，数字字符串收成数字；
 * 布尔键拿到非布尔就回落到默认；数组键拿到非数组就回落到默认。
 * 设置页写入那条路本来就会拒坏值，这里管的是手改文件那条路。
 */
/** 枚举键：手改 config.json 写了白名单外的值要回落默认（设置页那条路在 lib/config.js 拦） */
const ENUM_CFG = {
  recallAudience: ['off', 'soft', 'hard'],
}

function sanitizeCfg(merged, defaults) {
  const out = { ...merged }
  for (const [key, def] of Object.entries(defaults)) {
    const v = out[key]
    if (typeof def === 'number') {
      const n = typeof v === 'string' && v.trim() ? Number(v) : v
      out[key] = typeof n === 'number' && Number.isFinite(n) ? n : def
    } else if (typeof def === 'boolean') {
      out[key] = typeof v === 'boolean' ? v : def
    } else if (Array.isArray(def)) {
      out[key] = Array.isArray(v) ? v : def
    } else if (typeof def === 'string') {
      const allowed = ENUM_CFG[key]
      out[key] = typeof v === 'string' && (!allowed || allowed.includes(v)) ? v : def
    }
  }
  return out
}

/**
 * 组装一份运行时初始化面（inline 与 service 共用；R4 批 C twin 收口）。
 *
 * @param {object}  opts
 * @param {object}  opts.defaults   必给：默认值表（index.js 的 DEFAULTS——默认值住插件入口，
 *                                   这里只清洗不持有）。
 * @param {object?} opts.book        Book 实例——快/意图层的启动读与镜像读面要它；
 *                                   只用配置面（service 模式的插件壳）时可以不给。
 * @param {string}  opts.configFile config.json 的路径；缺省取 book.files.config（同一处）。
 * @param {string}  opts.seaConfigFile 统一配置 sea-config.json 的路径（M2，可选）。
 *                                   **缺省空 = 不读统一配置，行为与 M1 之前逐字同**（455 测试全走这条路）；
 *                                   显式传了且文件存在 = 统一配置接管它声明的面：isolation 三把钥匙
 *                                   （allowRoots/denyRoots/targetRoot——三器官共用的单一事实来源）
 *                                   与 organs.<器官> 的私有键（优先于 config.json overrides，
 *                                   新家存在即接管，M6 迁移后 config.json 退役）。
 * @param {string}  opts.organName  本运行时是哪个器官（organs.<名> 的键名；缺省 'remember'——
 *                                   本模块是 dsh-remember 的 lib；M3/M4 迁移时传自己的名字）。
 * @param {function} opts.log       日志（配置解析失败要出声，不静默）。
 * @param {object}  opts.baseConfig 宿主 apply 期定值（inline 传插件的 baseConfig；
 *                                   service 壳不传 = 只吃 DEFAULTS + config.json overrides，
 *                                   与批 B 现状逐字同）。
 */
export function createRuntimeInit({ defaults, book = null, configFile = '', seaConfigFile = '', organName = 'remember', log = () => {}, baseConfig = {} } = {}) {
  if (!defaults || typeof defaults !== 'object') {
    throw new Error('createRuntimeInit：defaults 必给（DEFAULTS 住插件入口，这里只清洗不持有）')
  }
  const file = String(configFile || '').trim() || (book ? book.files.config : '')
  if (!file) throw new Error('createRuntimeInit：book 或 configFile 必给其一——配置文件的路径是账本家的锚')

  let cfgCache = { at: 0, value: null }
  /** 配置读带防御（批 D2）：BOM 剥离、解析失败亮日志并沿用上次读到的好的——
   *  记事本存一次 BOM 就把 denyRoots 静默放空的病根堵上（ADR-0007 事故家族；
   *  readJsonSafeSticky 是 11-12 自我段断供事故的现成药，这次喂到配置头上）。 */
  function loadOverridesLogged() {
    const raw = readTextSafe(file, '')
    if (!raw.trim()) return {}
    try {
      const value = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw)
      return isObj(value) ? value : {}
    } catch (err) {
      log(`配置 config.json 解析失败（${String(err?.message ?? err).slice(0, 120)}）——沿用上次读到的好的；盘上原文别删，修好后自动接回。`)
      const sticky = readJsonSafeSticky(file, {})
      return isObj(sticky) ? sticky : {}
    }
  }

  /** 统一配置的合并层（M2）：seaConfigFile 存在即接管 isolation 三把钥匙、sessions 会话目标
   *  （三器官共用，器官默认表认识 targetSessionIds 才收）与器官私有键。
   *  **接管有边界（2026-12-12 挡下钉回归教训）**：baseConfig（部署真相——宿主 apply 期定值）
   *  显式给过且非空的键，统一配置不越权——测试 harness 的隔离键全走 baseConfig 注入，
   *  生产 sea-config 一落盘就会翻转测试环境的范围判定（sea-config 真实存在于 ~/.dsh，
   *  测试与生产共享家目录）；生产 patch 未给 isolation 键（cordis.patch.yml 已核），接管照常。
   *  独立热读窗口（REFRESH_MS 同源 2s）与 config.json 的互不干扰；坏盘粘读 + log 由 sea-base 的
   *  loadSeaConfig 负责（ADR-0007 同款病根堵在读口）。没传 seaConfigFile = 这层不存在。 */
  const seaCache = { at: 0, value: null }
  function seaOverrides(now = Date.now(), force = false) {
    if (!seaConfigFile) return null
    // force（设置页写后/测试显式拍）绕过统一配置自己的热读窗口，直读盘
    const { cfg, fromDisk } = loadSeaConfig(seaConfigFile, { log, now, cache: force ? null : seaCache })
    if (!fromDisk) return null // 文件不存在 = 统一配置未启用，行为与 M1 之前逐字同
    const organ = isObj(cfg.organs?.[organName]) ? cfg.organs[organName] : {}
    const bc = isObj(baseConfig) ? baseConfig : {}
    const bcHas = (k) => {
      const v = bc[k]
      return Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && String(v).trim() !== ''
    }
    const out = {}
    // isolation：三把钥匙是三器官共用的——统一配置是单一事实来源；baseConfig 显式给过的不越权
    if (!bcHas('allowRoots') && cfg.sea.isolation.allowRoots.length) out.allowRoots = cfg.sea.isolation.allowRoots
    if (!bcHas('denyRoots') && cfg.sea.isolation.denyRoots.length) out.denyRoots = cfg.sea.isolation.denyRoots
    if (!bcHas('targetRoot') && cfg.sea.isolation.targetRoot) out.targetRoot = cfg.sea.isolation.targetRoot
    // sessions：会话目标三器官共用一份（§2.2）；器官默认表不认识这个键就不硬塞（sanitizeCfg 会留表外键）
    const ids = cfg.sea.sessions.targetSessionIds
    if (ids.length && 'targetSessionIds' in defaults && !bcHas('targetSessionIds')) out.targetSessionIds = ids
    // 器官私有键：只收默认值表里认识的键（不认识的留给 M6 迁移检查），enabled 缺省不覆盖
    for (const [k, v] of Object.entries(organ)) {
      if (k === 'enabled') {
        if (v === false) out.enabled = false // 关闸从严：统一配置说关就关
        continue
      }
      if (k in defaults && !bcHas(k)) out[k] = v
    }
    return out
  }

  function getCfg(force = false) {
    const now = Date.now()
    if (!force && cfgCache.value && now - cfgCache.at < REFRESH_MS) return cfgCache.value
    const overrides = loadOverridesLogged()
    const sea = seaOverrides(now, force)
    const merged = sanitizeCfg({ ...defaults, ...(isObj(baseConfig) ? baseConfig : {}), ...(isObj(overrides) ? overrides : {}), ...(isObj(sea) ? sea : {}) }, defaults)
    if (book) merged.dataDir = book.dataDir // apply 期定值：config.json 改不动（与旧闭包 merged.dataDir = dataDir 同义）
    cfgCache = { at: now, value: merged }
    return merged
  }

  /** 设置页 POST /config 之后把缓存放掉（下一拍强制重读；与旧闭包 cfgCache 置空同义）。 */
  function resetCfgCache() {
    cfgCache = { at: 0, value: null }
  }

  /** 启动时把快层副本读进来：填索引 + 内存镜像（源 index.js loadFastIndex）。
   *  R3A-001 行形状纪律：fastRaw 存**源裸行**（fast 副本文件行＝身体事件裸行），
   *  读取面 normFastEvent 现场归一——裸行与文件行同构，逐位一致。 */
  function loadFastIndex(now = Date.now()) {
    if (!book) throw new Error('loadFastIndex：createRuntimeInit 没给 book——快层启动读需要账本实例')
    book.fastIndex = []
    book.fastAllIds.clear()
    book.fastRaw = [] // R2（R1A-05）：镜像随启动整读重建
    const cap = clamp(getCfg().fastMaxEvents, 0, 5000)
    for (const raw of readJsonLines(book.files.fast)) {
      const ev = normFastEvent(raw, { now, defaultSource: 'dsh-body' }) // 副本行缺 source 的旧行按身体算（批 D11，wire 常量住适配层）
      if (!ev) continue
      book.fastAllIds.add(ev.id)
      book.fastRaw.push(raw)
      book.fastIndex = pushFastIndex(book.fastIndex, ev, cap)
    }
  }

  /** 启动时把意图层副本读进来：先收墓碑再建索引（源 index.js loadIntentIndex）。
   *  R3A-001 行形状纪律：intentRaw 存**归一化事件**（intent 副本文件行＝
   *  intentEventFromMessage 的归一化产物，与文件行同构）——桥消息裸行进镜像
   *  会让 normIntentEvent 再归一变形（kind=other/强度 0），情绪流对新拉事件饿到重启。 */
  function loadIntentIndex(now = Date.now()) {
    if (!book) throw new Error('loadIntentIndex：createRuntimeInit 没给 book——意图层启动读需要账本实例')
    book.intentIndex = []
    book.intentAllIds.clear()
    book.intentTombstoned.clear()
    book.intentRaw = [] // R2（R1A-05）：镜像随启动整读重建（存全部归一得过的裸行，墓碑在读取面过滤）
    const cap = clamp(getCfg().intentMaxEvents, 0, 5000)
    const all = readJsonLines(book.files.intent)
    // 第一遍先收墓碑：撤回行在原行后面落盘，先收齐再建索引才盖得住
    for (const raw of all) {
      const ev = normIntentEvent(raw, { now })
      if (!ev) continue
      book.intentRaw.push(raw)
      const tk = book.intentTombKey(ev.mid)
      if (tk) book.intentTombstoned.add(tk)
    }
    for (const raw of all) {
      const ev = normIntentEvent(raw, { now })
      if (!ev) continue
      book.intentAllIds.add(ev.id)
      // 被撤回的原话不进索引 —— 只留「撤回过」那行事实
      if (ev.mid && book.intentTombstoned.has(ev.mid)) continue
      book.intentIndex = pushIntentIndex(book.intentIndex, ev, cap)
    }
  }

  /** 副本里全部的快层事件——吃内存镜像 fastRaw（源 index.js fastAllEvents 镜像版；R1A-05 纪律：
   *  读面不每拍整读副本文件。commands/emotion.mjs 的整读版是 R1D-05 在账旧债，inline 同欠）。 */
  function fastAllEvents(now = Date.now()) {
    if (!book) throw new Error('fastAllEvents：createRuntimeInit 没给 book——镜像读面需要账本实例')
    const out = []
    for (const raw of book.fastRaw) {
      const ev = normFastEvent(raw, { now, defaultSource: 'dsh-body' })
      if (ev) out.push(ev)
    }
    return out
  }

  /** 副本里全部的意图事件——吃内存镜像 intentRaw，被撤回的原话在这里盖住（源 index.js intentAllEvents 镜像版）。
   *  R11 批 F 修复：normIntentEvent **逐行重归一**是 /status 4 秒的根因（hub 每 5 秒拉一次 =
   *  服务单线程永远在算这个——星图慢/身体面板掉线 flap 的总根）。镜像行 append-only 不可变、
   *  normIntentEvent 是 raw 的纯函数（now 参数实测未被引用）→ 归一结果按位缓存（同位对齐数组，
   *  新行追加时才归一新位）；tombstone 判定照旧每 call 现算（撤回面会变）。 */
  // 2026-12-07 修（services 评审 HIGH）：按位数组在 book.intentRaw 裁旧（slice(-copyCap)）后整体错位——
  // 意图读面从此永久返回被裁旧事件、新事件永不进情绪流/recall。改 WeakMap<rawRow, ev|null>：
  // 键随行对象，裁掉的行连同缓存一起被 GC，新行天然未命中。
  let intentEvCache = new WeakMap() // 【缺这行曾致 intentEvCache is not defined——12741 情绪流/status 全抛，08:53 服务重启即此故】
  function intentAllEvents(now = Date.now()) {
    if (!book) throw new Error('intentAllEvents：createRuntimeInit 没给 book——镜像读面需要账本实例')
    const t0 = performance.now()
    let misses = 0
    const out = []
    const raws = book.intentRaw
    for (let i = 0; i < raws.length; i++) {
      const raw = raws[i]
      let ev = (raw && typeof raw === 'object') ? intentEvCache.get(raw) : undefined
      if (ev === undefined) {
        misses += 1
        ev = normIntentEvent(raw, { now })
        if (raw && typeof raw === 'object') intentEvCache.set(raw, ev ?? null)
      }
      if (!ev) continue
      if (ev.mid && book.intentTombstoned.has(ev.mid)) continue
      out.push(ev)
    }
    const ms = performance.now() - t0
    if (ms > 200) book.log(`intentAllEvents 慢：${ms.toFixed(0)}ms rows=${raws.length} 归一 ${misses} 次（R11 批 F 诊断）`)
    return out
  }

  return { getCfg, loadOverridesLogged, resetCfgCache, loadFastIndex, loadIntentIndex, fastAllEvents, intentAllEvents }
}
