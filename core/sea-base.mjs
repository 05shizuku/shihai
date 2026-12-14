/**
 * core/sea-base.mjs —— 识海基座（sea-unified-design.md §2.1，M1，2026-12-12）。
 *
 * 识海原来是三个独立插件（dsh-body 身体代谢 / dsh-remember 记忆账本 / dsh-reach 主动留话），
 * 各管各的会话目标、注入顺序、隔离规则、配置格式——同一个识海被拆成了三个独立系统。
 * 本文件是它们统一后的基座：三个器官共享统一配置、统一注入装配、统一隔离语义、
 * 统一生命周期（N 盏灯）。
 *
 * 红线（sea-unified-design.md §七，动这里之前再读一遍）：
 *   · 账本只增不改——本基座不提供任何改写账本的路，追加写语义住在 core/protocol/io.js；
 *   · 锚和红线只有猫猫能拍板——本基座的配置里没有锚管理；
 *   · allowRoots/denyRoots/targetRoot 语义不变——三把钥匙的判定顺序逐字复用
 *     dsh-qq-bridge/lib/scope.js 的同源语义（denyRoots 最优先 → allowRoots 白名单 →
 *     targetRoot 兜底 → 未收窄放行），路径底座用 core/protocol/io.js 的收口版
 *     normPath/isUnder（「多实现债」的第一刀收口，2026-11-22 批③），不重新发明；
 *   · 本文件属 core/：只 import node: 内置与 core/protocol/io.js（纯函数件），
 *     不 import 任何插件与宿主胶水——与 core/protocol/io.js 的独立性纪律同款。
 *
 * 零依赖是刻意的（dsh-body/dsh-reach/dsh-remember 同款纪律）：插件用 link: 装在
 * profile 外面，Node 从真实路径往上找不到 profile 里的包。
 */

import { atomicWriteJson, isUnder, normPath, readTextSafe } from './protocol/io.js'

// ---------------------------------------------------------------------------
// 统一配置（sea-config.json）
// ---------------------------------------------------------------------------

/** 配置版本号：schema 变更时递增，迁移脚本按它判断要不要迁移（sea-unified-design.md §2.2）。 */
export const SEA_CONFIG_VERSION = 1

/**
 * 统一注入顺序出厂表（sea-unified-design.md §2.3）：
 * 时间 → 我 → 思量 → 还没定的 → 好奇 → 习惯 → 昨日之流 → 情绪 → 身体 → 留话 → 账本 → 分寸。
 * 这是出厂配置不是法律——sea.injection.order 里同名键的配置值覆盖它。
 */
export const SEA_SECTION_ORDER = {
  time: 1000, // ⏰ 现在：几点（基座出厂段，2026-12-12 猫猫定的）
  self: 1100, // 【我】我是谁/在意/不做/拿主意
  narration: 1200, // 【思量】恒审思量（定案 A）
  unsettled: 1300, // 【还没定的】doubt + open
  curiosity: 1400, // 【好奇】我想知道什么
  habit: 1500, // 【习惯】快通路
  stream: 1600, // 【昨日之流】读侧聚合
  emotion: 1700, // 【情绪】情绪笔记（默认不挂，出厂序先占位）
  body: 1800, // 【身体的此刻】饿/精神/心情
  reach: 1900, // 【留话】主动层留话
  ledger: 2000, // 【我记得的】账本正文
  note: 2001, // 【说话的分寸】分级/缝合/冲突（账本段 + 1）
}

/** 出厂配置。返回深拷贝——调用方改它不该污染出厂表。 */
export function defaultSeaConfig() {
  return {
    sea: {
      version: SEA_CONFIG_VERSION,
      // 会话目标：三器官共用（dsh-body 的 targetSessionIds 现钉在 Amikar 主会话——
      // 那是部署数据不是出厂常量，出厂留空，M6 迁移时从各器官旧配置里搬）。
      sessions: { targetSessionIds: [] },
      // 隔离：三把钥匙的统一住处。出厂全空 = 不收窄（与三个插件现行默认一致）。
      isolation: { allowRoots: [], denyRoots: [], targetRoot: '' },
      injection: { order: { ...SEA_SECTION_ORDER } },
    },
    // 各器官私有配置：出厂只给 enabled 开关；私有键由各器官迁移时自带 schema（M2-M4）。
    organs: {
      body: { enabled: true },
      remember: { enabled: true, auditEnabled: true, evolutionEnabled: true, probeEnabled: true },
      reach: { enabled: true },
    },
  }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

function normOrder(raw, fallback) {
  const n = typeof raw === 'string' && raw.trim() ? Number(raw) : raw
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback
  // 现行段序口径：clamp(x, 1000, 9999)（dsh-remember attachSection 同款）。
  return Math.max(1000, Math.min(9999, Math.round(n)))
}

/**
 * 清洗一份（可能手改坏的）统一配置，类型不对的键回落出厂值——
 * 手改坏 sea-config.json 时别让整段悄悄关掉（runtime-init.mjs sanitizeCfg 同款精神）。
 * 不抛：任何形状的输入都给出一份能用的配置。
 */
export function normalizeSeaConfig(raw, defaults = defaultSeaConfig()) {
  const base = defaults
  const src = isObj(raw) ? raw : {}
  const seaSrc = isObj(src.sea) ? src.sea : {}
  const sessionsSrc = isObj(seaSrc.sessions) ? seaSrc.sessions : {}
  const isoSrc = isObj(seaSrc.isolation) ? seaSrc.isolation : {}
  const orderSrc = isObj(seaSrc.injection) && isObj(seaSrc.injection.order) ? seaSrc.injection.order : {}
  const organsSrc = isObj(src.organs) ? src.organs : {}

  const sessionIds = Array.isArray(sessionsSrc.targetSessionIds)
    ? sessionsSrc.targetSessionIds.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim())
    : base.sea.sessions.targetSessionIds

  const order = {}
  for (const [name, def] of Object.entries(base.sea.injection.order)) {
    order[name] = Object.prototype.hasOwnProperty.call(orderSrc, name) ? normOrder(orderSrc[name], def) : def
  }
  // 统一表之外的手改段名保留原样（有限数字才收）——不静默丢用户配置；
  // 状态面与 M5 注入顺序界面要全量可见，段值没有出厂默认可回落（表里没有它）。
  const extraOrder = {}
  for (const [name, v] of Object.entries(orderSrc)) {
    if (!(name in order)) {
      const n = normOrder(v, NaN)
      if (Number.isFinite(n)) extraOrder[name] = n
    }
  }

  const organs = {}
  for (const [name, def] of Object.entries(base.organs)) {
    const o = isObj(organsSrc[name]) ? organsSrc[name] : {}
    organs[name] = {
      ...def,
      ...o,
      enabled: typeof o.enabled === 'boolean' ? o.enabled : def.enabled !== false,
    }
    // ★ 自愈（2026-12-13 迁移事故）：M6 配置迁移曾把 reach 的 targetRoot 写成
    // "session-[removed]" 占位符（读丢原值时的产物）——organ 拿着它永远找不到目标
    // 会话（真机实锤：reach 每拍都报「范围里没有够安静的会话」，主动性全废）。
    // scrub：任何 organ 的 targetRoot 含 [removed] 占位符 → 视为缺失（回落链接管）。
    if (typeof organs[name].targetRoot === 'string' && /\[removed\]/i.test(organs[name].targetRoot)) {
      organs[name].targetRoot = ''
    }
  }
  // 出厂表之外的器官（新器官先落配置后落代码的窗口期）：结构保住，enabled 缺省 true。
  for (const [name, o] of Object.entries(organsSrc)) {
    if (!(name in organs) && isObj(o)) {
      organs[name] = { ...o, enabled: o.enabled !== false }
    }
  }

  const cfg = {
    sea: {
      version: typeof seaSrc.version === 'number' && Number.isFinite(seaSrc.version) ? seaSrc.version : base.sea.version,
      sessions: { targetSessionIds: sessionIds },
      isolation: {
        targetRoot: typeof isoSrc.targetRoot === 'string' ? isoSrc.targetRoot.trim() : base.sea.isolation.targetRoot,
        allowRoots: Array.isArray(isoSrc.allowRoots)
          ? isoSrc.allowRoots.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim())
          : base.sea.isolation.allowRoots,
        denyRoots: Array.isArray(isoSrc.denyRoots)
          ? isoSrc.denyRoots.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim())
          : base.sea.isolation.denyRoots,
      },
      injection: { order: { ...order, ...extraOrder } },
    },
    organs,
  }
  return cfg
}

/** 配置热读窗口（dsh-remember/lib/runtime-init.mjs REFRESH_MS 同源同值）。 */
export const REFRESH_MS = 2000

/**
 * 读统一配置：BOM 剥离、解析失败沿用上一份好的（粘读——
 * 记事本存一次 BOM 就把 denyRoots 静默放空的病根，ADR-0007 事故家族，堵在读口；
 * 语义同 readJsonSafeSticky，Map 自持一份：io.js 的 lastGoodJson 只喂自己的读口）。
 * 文件不存在 = 全出厂。返回 { cfg, fromDisk }。
 */
const lastGoodSea = new Map()

export function loadSeaConfig(file, { log = () => {}, now = Date.now(), cache = null } = {}) {
  const useCache = cache && typeof cache === 'object'
  if (useCache && cache.value && now - cache.at < REFRESH_MS) {
    return { cfg: cache.value, fromDisk: true }
  }
  const raw = readTextSafe(file, '')
  let parsed = null
  if (raw.trim()) {
    try {
      parsed = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw)
      lastGoodSea.set(file, parsed) // 成功读到的整本记进 lastGood（原子写保证读到的要么旧整本要么新整本，粘住只救瞬时故障）
    } catch (err) {
      log(`sea-config 解析失败（${String(err?.message ?? err).slice(0, 120)}）——沿用上次读到的好的；盘上原文别删，修好后自动接回。`)
      parsed = lastGoodSea.get(file) ?? null
    }
  }
  const cfg = normalizeSeaConfig(parsed)
  if (useCache) {
    cache.at = now
    cache.value = cfg
  }
  return { cfg, fromDisk: parsed != null }
}

/** 写统一配置：原子写（io.js atomicWriteJson，tmp+rename 先 fsync——「写一半断电」兜得住）。 */
export function saveSeaConfig(file, cfg) {
  atomicWriteJson(file, normalizeSeaConfig(cfg))
}

/**
 * 类型判定（与 dsh-remember/lib/config.js 的 scalar 同源同语义：boolean/text/roots/number/enum:）。
 * 独立性纪律不许 core import 插件的 lib，所以这里逐字同源复制一份——要改就两边一起改，
 * characterization 测试盯着行为。
 */
function scalar(kind, value) {
  if (kind === 'boolean') {
    if (value === true || value === false) return { ok: true, value }
    if (value === 'true') return { ok: true, value: true }
    if (value === 'false') return { ok: true, value: false }
    return { ok: false, why: '要 true 或 false' }
  }
  if (kind === 'text') {
    const s = String(value ?? '').trim()
    return { ok: true, value: s.slice(0, 260) }
  }
  if (kind === 'roots') {
    const list = Array.isArray(value) ? value : String(value ?? '').split(/[\n,;，；]+/) // 全角也认（批 D3 同源）
    const out = []
    for (const raw of list) {
      const s = String(raw ?? '').trim()
      if (s) out.push(s.slice(0, 260))
    }
    return { ok: true, value: out.slice(0, 20) }
  }
  if (kind === 'number') {
    const n = Number(value)
    if (!Number.isFinite(n)) return { ok: false, why: '要一个数' }
    return { ok: true, value: n }
  }
  if (typeof kind === 'string' && kind.startsWith('enum:')) {
    const allowed = kind.slice(5).split(',')
    const s = String(value ?? '').trim()
    return allowed.includes(s) ? { ok: true, value: s } : { ok: false, why: `只认：${allowed.join(' / ')}` }
  }
  return { ok: false, why: `不认识的类型 ${kind}` }
}

/**
 * 打补丁（设置页/HTTP 面的写入口）：返回被收下的和被拒的，拒的要带原因——
 * 设置页要把原因显示出来，不能默默吞掉（applyConfigPatch 同款契约）。
 *
 * 键空间：
 *   sea.sessions.targetSessionIds   roots 风格（多行/分隔符字符串或数组）
 *   sea.isolation.targetRoot        text
 *   sea.isolation.allowRoots / denyRoots   roots
 *   sea.injection.order.<段名>       number（1000–9999，现行段序口径）
 *   organs.<器官名>.enabled          boolean
 *   organs.<器官名>.<私有键>         organSchemas[器官名][键] 声明的类型才收（M2-M4 喂 EDITABLE）
 *
 * organSchemas 形如 { remember: { auditEnabled: 'boolean', ... } }。
 * 空 patch = 什么都没改，返回 ok:false（对齐 applyConfigPatch：改不动不算成功）。
 */
export function patchSeaConfig(cfg, patch, { organSchemas = {} } = {}) {
  const accepted = []
  const rejected = []
  const next = normalizeSeaConfig(cfg)
  const entries = isObj(patch) ? Object.entries(patch) : []
  for (const [key, raw] of entries) {
    if (key === 'sea.sessions.targetSessionIds') {
      const got = scalar('roots', raw)
      if (!got.ok) {
        rejected.push({ key, why: got.why })
        continue
      }
      next.sea.sessions.targetSessionIds = got.value
      accepted.push({ key, value: got.value })
      continue
    }
    if (key === 'sea.isolation.targetRoot') {
      const got = scalar('text', raw)
      if (!got.ok) {
        rejected.push({ key, why: got.why })
        continue
      }
      next.sea.isolation.targetRoot = got.value
      accepted.push({ key, value: got.value })
      continue
    }
    if (key === 'sea.isolation.allowRoots' || key === 'sea.isolation.denyRoots') {
      const got = scalar('roots', raw)
      if (!got.ok) {
        rejected.push({ key, why: got.why })
        continue
      }
      next.sea.isolation[key === 'sea.isolation.allowRoots' ? 'allowRoots' : 'denyRoots'] = got.value
      accepted.push({ key, value: got.value })
      continue
    }
    if (key.startsWith('sea.injection.order.')) {
      const name = key.slice('sea.injection.order.'.length)
      const got = scalar('number', raw)
      if (!got.ok) {
        rejected.push({ key, why: got.why })
        continue
      }
      const ordered = normOrder(got.value, NaN)
      if (!Number.isFinite(ordered)) {
        rejected.push({ key, why: '要在 1000–9999 之间' })
        continue
      }
      next.sea.injection.order[name] = ordered
      accepted.push({ key, value: ordered })
      continue
    }
    if (key.startsWith('organs.')) {
      const rest = key.slice('organs.'.length)
      const dot = rest.indexOf('.')
      const organ = dot === -1 ? rest : rest.slice(0, dot)
      const leaf = dot === -1 ? '' : rest.slice(dot + 1)
      if (!organ || !leaf) {
        rejected.push({ key, why: '要 organs.<器官>.<键>' })
        continue
      }
      if (!isObj(next.organs[organ])) next.organs[organ] = {}
      if (leaf === 'enabled') {
        const got = scalar('boolean', raw)
        if (!got.ok) {
          rejected.push({ key, why: got.why })
          continue
        }
        next.organs[organ].enabled = got.value
        accepted.push({ key, value: got.value })
        continue
      }
      const schema = organSchemas[organ]
      const kind = isObj(schema) ? schema[leaf] : undefined
      if (!kind) {
        rejected.push({ key, why: '这个键不让改' })
        continue
      }
      const got = scalar(kind, raw)
      if (!got.ok) {
        rejected.push({ key, why: got.why })
        continue
      }
      next.organs[organ][leaf] = got.value
      accepted.push({ key, value: got.value })
      continue
    }
    rejected.push({ key, why: '这个键不让改' })
  }
  if (!accepted.length) {
    return { ok: false, cfg: next, accepted, rejected }
  }
  return { ok: true, cfg: next, accepted, rejected }
}

// ---------------------------------------------------------------------------
// 注入装配器
// ---------------------------------------------------------------------------

/**
 * 统一注入装配：三个器官的段都登记到这里，一次 attach 按统一顺序挂进 system prompt。
 *
 * 语义逐条对齐 dsh-remember/index.js attachSection 的现行实现（2026-12-12，行为零变化）：
 *   · 段 = { name, order, text }，挂法 = sp.section({ name, order, text: render, interpolate: false })；
 *   · 宿主返回 off（函数或 { dispose }），收集起来统一收口；
 *   · 'already registered' 不当失败（上一次重载留下的注册还没收回，旧进程残影——
 *     不吞掉会害整组都挂不上）；
 *   · 单段渲染抛错只空掉那一段，不炸整回合。
 */
export function createInjection({ log = () => {} } = {}) {
  /** @type {Map<string, {name: string, order: number, render: Function, enabled: boolean, seq: number}>} */
  const sections = new Map()
  let seq = 0

  function add(name, order, render, { enabled = true } = {}) {
    if (typeof name !== 'string' || !name.trim()) throw new TypeError('add：name 必给（非空字符串）')
    // add 是 API 面：越界当场炸（编程错误要现形）；clamp 只属于配置清洗路径（normalizeSeaConfig）。
    // 上限 10000：分寸段的 order = 账本段 + 1（§2.3 note=2001 同语义）——账本段手改到 9999
    // 时分寸段合法地落在 10000（现行 attachSection 的 clamp+1 产物，行为零变化）。
    const n = typeof order === 'string' && String(order).trim() ? Number(order) : order
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 1000 || n > 10000) {
      throw new TypeError(`add：order 要在 1000–10000（收到 ${String(order)}）`)
    }
    if (typeof render !== 'function') throw new TypeError('add：render 必给（返回段文本的函数）')
    // 同名覆盖：最后一次登记的赢（对齐宿主「同段名内容由最后那个实例负责」的口径）。
    sections.set(name, {
      name,
      order: n,
      enabled: enabled !== false,
      seq: seq++,
      render: (...args) => {
        try {
          const text = render(...args)
          return typeof text === 'string' ? text : ''
        } catch (err) {
          log(`段渲染失败（${name}）：${String(err?.message ?? err).slice(0, 200)}——本段空掉，别的段照常`)
          return ''
        }
      },
    })
    return () => remove(name)
  }

  function remove(name) {
    return sections.delete(String(name ?? ''))
  }

  function get(name) {
    const s = sections.get(String(name ?? ''))
    return s ? { name: s.name, order: s.order, enabled: s.enabled } : null
  }

  /** 段清单，按 order 升序（同序按登记先后——挂进 prompt 的顺序要稳定）。 */
  function list() {
    return [...sections.values()]
      .sort((a, b) => a.order - b.order || a.seq - b.seq)
      .map((s) => ({ name: s.name, order: s.order, enabled: s.enabled }))
  }

  function clear() {
    sections.clear()
  }

  /**
   * 把登记的段挂进一条 agent 的 system prompt。sp = agent.ctx.systemPrompt（要 section 方法）。
   * 返回收集到的 off 列表（调用方负责收口）；一个都没挂上返回 []。
   *
   * 调用顺序 = **登记顺序**，不是 order 数值序——现行 attachSection 就是按代码顺序逐段调
   * sp.section 的（挡下钉①盯着这个调用序：emotion 的 order 8710 虽小于 stream 的 8715，
   * 现行调用序却在 stream 之后；M2 行为零变化优先）。order 只是随段传给宿主的元数据，
   * 宿主怎么用是宿主的事。list()/assemble() 才按 order 排（统一表语义，读面用）。
   */
  function attach(sp) {
    if (!sp || typeof sp.section !== 'function') return []
    const offs = []
    const byRegistration = [...sections.values()].sort((a, b) => a.seq - b.seq)
    for (const s of byRegistration) {
      if (!s.enabled) continue
      try {
        const off = sp.section({ name: s.name, order: s.order, text: s.render, interpolate: false })
        if (typeof off === 'function') offs.push(off)
        else if (off && typeof off.dispose === 'function') offs.push(() => off.dispose())
      } catch (err) {
        const why = String(err?.message ?? err).slice(0, 200)
        if (why.includes('already registered')) {
          // 上一次重载留下的注册还没收回（旧进程的残影）。多半是同一个段名，
          // 内容由那个实例负责；这里不当作失败，免得整组都挂不上。
          log(`段名占着（${s.name}）：${why}`)
        } else {
          log(`挂不上去（${s.name}）：${why}`)
        }
      }
    }
    return offs
  }

  /**
   * 不依赖宿主的装配：按统一顺序渲染所有启用段（空段跳过）。
   * 给测试、service 读面（GET /dsh-remember/sea/status）和回放用。
   */
  function assemble(...args) {
    const out = []
    for (const s of list()) {
      if (!s.enabled) continue
      const item = sections.get(s.name)
      const text = item.render(...args)
      if (text) out.push({ name: s.name, order: s.order, text })
    }
    return out
  }

  return { add, remove, get, list, clear, attach, assemble }
}

// ---------------------------------------------------------------------------
// 隔离模型（三把钥匙，语义红线：复用不重新发明）
// ---------------------------------------------------------------------------

/** 路径底座：core/protocol/io.js 收口版 normPath/isUnder（小写、正反斜杠统一、去尾分隔符）。 */
export { isUnder, normPath }

/**
 * 把配置里的根列表洗干净：只留非空字符串，不抛。
 * 与 dsh-qq-bridge/lib/scope.js normalizeRoots 同源同语义（要改就两边一起改）。
 */
export function normalizeRoots(list) {
  if (!Array.isArray(list)) return []
  return list
    .filter((x) => typeof x === 'string')
    .map((x) => x.trim())
    .filter(Boolean)
}

/**
 * 三把钥匙的判定（与 dsh-qq-bridge/lib/scope.js scopeOk 同源同语义，红线 §七）：
 *   ① denyRoots —— 黑名单，命中就拦，优先于一切放行（先隔离、后放行）；
 *   ② allowRoots —— 显式白名单，填了就只放行名单里的（targetRoot 不再兼职）；
 *   ③ targetRoot —— 兜底放行根；留空 = 不按路径收窄。
 */
export function scopeOk(file, gates = {}) {
  const deny = normalizeRoots(gates.denyRoots)
  for (const d of deny) {
    if (isUnder(file, d)) return { ok: false, why: `denyRoots 命中 ${d}` }
  }
  const allow = normalizeRoots(gates.allowRoots)
  if (allow.length) {
    return allow.some((a) => isUnder(file, a))
      ? { ok: true, why: 'allowRoots 放行' }
      : { ok: false, why: '不在 allowRoots 名单里' }
  }
  const target = String(gates.targetRoot ?? '').trim()
  if (target) {
    return isUnder(file, target)
      ? { ok: true, why: 'targetRoot 放行' }
      : { ok: false, why: `不在 targetRoot（${target}）之下` }
  }
  return { ok: true, why: '未收窄' }
}

/** 文档 §2.1 的 API 名：isAllowed(cwd)。就是 scopeOk 的布尔面。 */
export function isAllowed(file, gates) {
  return scopeOk(file, gates).ok
}

/**
 * 写守卫：任何「往识海里写」的口子先过这里（guard——只增不改/追加写/崩溃安全的
 * 隔离前提；追加写与原子写本体住 core/protocol/io.js，这里只管「谁有资格写」）。
 *
 * exemption：豁免路径列表（对齐桥的 config.json 豁免精神——栅栏键自己住的地方
 * 不该把自己锁外面）。命中豁免直接放行（deny 也拦不住豁免，与桥同判）。
 */
export function createGuard(gates = {}, { exemption = [], log = () => {} } = {}) {
  const exempt = normalizeRoots(exemption).map((p) => normPath(p))
  function check(file) {
    const r = scopeOk(file, gates)
    if (r.ok) return r
    const p = normPath(file)
    if (p && exempt.includes(p)) return { ok: true, why: '豁免放行' }
    log(`写守卫拦下：${p}（${r.why}）`)
    return r
  }
  function assert(file) {
    const r = check(file)
    if (!r.ok) {
      const err = new Error(`这条会话不在允许读写的范围里（${r.why}）。`)
      err.code = 'SEA_SCOPE_DENIED'
      throw err
    }
    return r
  }
  return { check, assert }
}

// ---------------------------------------------------------------------------
// 生命周期（N 盏灯）
// ---------------------------------------------------------------------------

/**
 * 器官生命周期：start/stop/health。三盏灯（身体/记忆/主动）在这里点。
 *
 *   register(name, { start?, stop?, enabled? })  登记器官的启停函数（重复登记覆盖）
 *   start(name)                                  起一个：幂等；抛错 → error 灯 + 记原因
 *   stop(name)                                   停一个：幂等；stop 抛错也收（error 灯出声）
 *   health()                                     { ok, organs: { name: { state, since, error } } }
 *                                                state ∈ 'running' | 'stopped' | 'error' | 'disabled'
 *                                                ok = 没有 error 灯（disabled 不算坏灯）
 */
export function createLifecycle({ log = () => {} } = {}) {
  /** @type {Map<string, {start: Function|null, stop: Function|null, enabled: boolean, state: string, since: number, error: string}>} */
  const organs = new Map()

  function register(name, opts = {}) {
    if (typeof name !== 'string' || !name.trim()) throw new TypeError('register：name 必给（非空字符串）')
    const prev = organs.get(name)
    organs.set(name, {
      start: typeof opts.start === 'function' ? opts.start : null,
      stop: typeof opts.stop === 'function' ? opts.stop : null,
      enabled: opts.enabled !== false,
      state: prev ? prev.state : 'stopped',
      since: prev ? prev.since : 0,
      error: '',
    })
  }

  function setEnabled(name, enabled) {
    const o = organs.get(String(name ?? ''))
    if (o) o.enabled = enabled !== false
  }

  async function start(name) {
    const o = organs.get(String(name ?? ''))
    if (!o) return { ok: false, why: `没登记过这个器官：${name}` }
    if (o.state === 'running') return { ok: true, why: '已经在跑' }
    if (!o.enabled) return { ok: false, why: '器官被关了（organs.<名>.enabled=false）' }
    if (o.start) {
      try {
        await o.start()
      } catch (err) {
        o.state = 'error'
        o.error = String(err?.message ?? err).slice(0, 200)
        o.since = 0
        log(`器官起不来（${name}）：${o.error}`)
        return { ok: false, why: o.error }
      }
    }
    o.state = 'running'
    o.error = ''
    o.since = Date.now()
    return { ok: true, why: '起了' }
  }

  async function stop(name) {
    const o = organs.get(String(name ?? ''))
    if (!o) return { ok: false, why: `没登记过这个器官：${name}` }
    if (o.state === 'stopped' || o.state === 'disabled') return { ok: true, why: '本来就没跑' }
    if (o.stop) {
      try {
        await o.stop()
      } catch (err) {
        o.state = 'error'
        o.error = String(err?.message ?? err).slice(0, 200)
        log(`器官停不干净（${name}）：${o.error}`)
        return { ok: false, why: o.error }
      }
    }
    o.state = 'stopped'
    o.since = 0
    return { ok: true, why: '停了' }
  }

  function health() {
    const out = {}
    let ok = true
    for (const [name, o] of organs) {
      out[name] = { state: o.enabled ? o.state : 'disabled', since: o.since, error: o.error }
      if (o.enabled && o.state === 'error') ok = false
    }
    return { ok, organs: out }
  }

  return { register, setEnabled, start, stop, health }
}

// ---------------------------------------------------------------------------
// 基座总装
// ---------------------------------------------------------------------------

/**
 * 一次把四个面都建好。file 缺省时配置面可用但不会读盘（测试/纯内存场景）。
 * 返回 { config, injection, isolation, lifecycle }——四个面也可拆开单用。
 */
export function createSeaBase({ configFile = '', log = () => {}, organSchemas = {} } = {}) {
  const cache = { at: 0, value: null }
  const config = {
    cache,
    load(now = Date.now()) {
      if (!configFile) return { cfg: normalizeSeaConfig(null), fromDisk: false }
      return loadSeaConfig(configFile, { log, now, cache })
    },
    save(cfg) {
      if (!configFile) throw new Error('save：建基座时没给 configFile，没地方落盘')
      saveSeaConfig(configFile, cfg)
      cache.at = 0 // 强制下一拍重读（runtime-init resetCfgCache 同款口径）
      cache.value = null
      return this.load(Date.now())
    },
    patch(patch) {
      const { cfg } = this.load(Date.now())
      const r = patchSeaConfig(cfg, patch, { organSchemas })
      if (r.ok) {
        saveSeaConfig(configFile, r.cfg)
        cache.at = 0
        cache.value = null
        r.effective = this.load(Date.now()).cfg
      }
      return r
    },
    get(now = Date.now()) {
      return this.load(now).cfg
    },
  }
  const injection = createInjection({ log })
  const isolation = {
    gates() {
      return config.get().sea.isolation
    },
    scopeOk: (file, gates) => scopeOk(file, gates ?? isolation.gates()),
    isAllowed: (file, gates) => scopeOk(file, gates ?? isolation.gates()).ok,
    guard(over) {
      return createGuard(over ?? isolation.gates(), { log })
    },
  }
  const lifecycle = createLifecycle({ log })
  return { config, injection, isolation, lifecycle }
}

/**
 * 共享基座（单例）：三个器官是同一 DSH 宿主里的三个插件、同一进程——
 * ESM 模块缓存让它们 import 到同一个 sea-base 模块实例，三盏灯（身体/记忆/主动）
 * 必须点在同一间屋里，health() 才是一次看全 N 盏。首次调用者定参（谁先起谁定家），
 * 后来者只管 register/start。测试用 createSeaBase 建独立实例，不碰这个单例。
 */
let shared = null
export function sharedSeaBase(opts = {}) {
  if (!shared) shared = createSeaBase(opts)
  return shared
}
