/**
 * shell/models-admin.mjs —— 模型管理路由（R8 壳模型管理，范围 B：维护者原话「跟 DSH 一样，可以有个
 * 界面专门配置模型，可以直接索引配置的 api 有哪些模型，上下文什么的，然后可以自己选择哪个 api 为主模型」）。
 *
 * 路由（鉴权全部 web-token 同款——authed 由 web.mjs mountWeb 暴露，单实现不复制闸）：
 *   GET  /web/channels          通道列表：name/api/model/baseURL/上下文窗口/凭证来源
 *                               （dsh-refs:名 | 本地）/凭证状态 describe/★主力标记——零值。
 *   POST /web/channels/primary  {name} 设主力：重排 config.channels（name 提到首位）→ 写回
 *                               config.json（atomicWriteJson）→ **原地热生效**（见下）。
 *   POST /web/channels/models   {name} 代理索引：壳用该通道凭证 GET <baseURL>/models（OpenAI 兼容；
 *                               deepseek-account 走自己的 /v1/models + x-dsh-auth-token），返回模型 id
 *                               列表。脱敏：响应/日志零 key；失败真话（该 API 不支持索引/网络不可达）。
 *   POST /web/channels          {channel} 加/改通道：校验照 config.mjs 规则（name/api/model/baseURL/
 *                               credentialRef）→ 写 config.json → 原地热生效。凭证两种给法：
 *                               credentialRef（DSH refs 同源）或 apiKey（写本地 credentials.json）。
 *
 * 热生效结论（实测钉死，不是猜的）：
 *   createChannel 捕获的是 **cfg.channels 数组引用**（model-channel.mjs:326 `const channels = cfg.channels`），
 *   且候选序每次调用现读（candidateOrder，:356/:414 call() 时执行）。所以本模块只对同一数组**原地
 *   变异**（重排 = length=0 + push；加通道 = push；改通道 = Object.assign 同对象），下一次模型调用
 *   即用新序/新形状——不重建通道、不重启壳（重建会丢熔断/冷却状态）。写盘次序照 credentials.set()
 *   先例：**盘上成功才动内存**（内存与盘一致 = 不撒谎的热生效）；盘写失败如实 500，内存不动。
 *
 * config 写回形状：{ ...盘上原文, channels: 现通道表 }——raw 的其它键（companionName 等）原样保留
 * （sanitizeConfig 只清洗 channels，不吞别人的键）；通道行按 sanitize 形状全字段显式，
 * credentialRef 非空才带（空不带 = 旧消费点零感知）。
 *
 * 隐私（零值纪律，§0.6 家族）：
 *   · GET /web/channels 不回显任何 key；凭证只报 source（refs 键名/「本地」）与 describe（配了/缺）。
 *   · POST /web/channels 的 apiKey 只上行，响应/日志只有键名与 describe；错误只报长度档位。
 *   · POST /web/channels/models 的 Authorization/x-dsh-auth-token 头永不进日志/响应；失败真话只带
 *     HTTP 状态与应答 error.message 截 140。
 *   · yaml（.credentials.yaml）只读永不写——本模块无任何指向它的写路径；对 credentialRef 通道的
 *     密钥写面由 web.mjs 409 拦截（判官钉）。
 *
 * R9 模型通道配置面（A线增量，docs/模型通道配置面-施工稿.md §2.1/§2.2/§2.3/§2.5——列表升级仪表盘，
 * 回答三个问题：它在链里排第几 / 它现在活着吗（延迟）/ 它今天吃了多少（余额·消耗））：
 *   · GET /web/channels 行升级仪表盘数据：+alias（人话层，§2.3）/latency（最后一次调用的
 *     latencyMs——usage.jsonl 尾读；model-channel.call 归一返回每次都带 latencyMs，落账在
 *     usage.jsonl，这里读观测账而不是碰引擎）/usage（今日调用数与令牌——§2.5 今日消耗，
 *     usage.jsonl 按通道过滤）。观察面零值不破（key 仍零回显；令牌数与余额是消费数据可显示）。
 *   · POST /web/channels/balance（M-6，deepseek 卡专属）：只对接 deepseek 官方余额端点
 *     GET https://api.deepseek.com/user/balance（用该通道凭证 Bearer 上行，头零回显零日志）。
 *     「deepseek 卡」按平台判别（isDeepseekPlatformCard）：deepseek-account 适配器，或 baseURL
 *     指向官方 api.deepseek.com 的 openai-completions 通道（真机在役形状）；nvidia 等其余源
 *     没有此端点 → 真话 ok:false，卡片显示「—」。
 *   · alias 人话层（§2.3）：config.json 通道行 +alias 字段，写面唯一 = POST /web/channels 显式
 *     alias（改即覆盖 / 空串即清，≤64 字）。盘上单一事实：sanitizeConfig（config.mjs）不认得
 *     alias，重启后内存通道对象不带它——mount 时从盘播种 aliasByName，每次写盘按它回注序列化
 *     （设主力/改 model 的写回都不洗 alias，重启存活）；引擎与 model-channel 不读（显示层字段，
 *     链上无语义，零消费面扩散）。
 *   · 大 key 同源（§2.2 v1 口径，对齐复核）：credentialRef 通道面板标「同源：.credentials.yaml」
 *     + DSH 侧轮换指路；本地通道标「本地」——服务端 sourceOf 既有语义零改（dsh-refs:名|本地|缺）。
 *
 * R9 A线续作（2026-12-02，第三实例接力补完——以盘上现态为基础，前两实例产出零推翻）：
 *   · M0-3 切换即测试（测试先行，shell/lib/channel-test.mjs minChannelTest 单实现）：换 model、
 *     设主力**先发最小请求（max_tokens 8）验证再落盘**——败则不保存（原值未动），响应 ok:false +
 *     test 真话；比「保存后回滚」少一个坏配置驻留窗口（写与在途请求并发安全 M0-4 的实质）。加通道
 *     保存后测一次，结果进响应（不回滚——先占位再修是合法工作流，卡片徽章如实显 ✗/○）。
 *   · M0-7 健康徽章：GET /web/channels 行 +health（四态 ok/cooldown/down/untested——cooldown 是
 *     v1.5 M-5 key 池语义进引擎后才出现的枚举位，v1 不产）+ POST /web/channels/test（[测试] 按钮，
 *     结果进共享 healthCache，10 分钟有效，过期回「○未测」不冒充健康）。缓存实例由 server.mjs
 *     建一份传 mountWeb + mountModelsAdmin 共享（换 key 的测试结果立刻反映到仪表盘徽章）。
 *   · M0-5 审计一行：<shellDir>/audit.jsonl 追加 {at, action, channel, from, to}——记动作不记值。
 *     动作集：primary（from/to=旧主/新主的人话名）/ model（from/to=model id）/ key（from/to=describe
 *     档位「配了/缺」，不是值，web.mjs 落）/ channel.add / alias（from/to=人话名）。审计写失败出
 *     真话不炸已生效操作（记因：记录面为它回滚可用配置得不偿失——channel-test.mjs appendAudit 头注）。
 *   · §2.4 #3 最近使用置顶三：通道行 +recentModels（服务端维护，改 model 成功才 push，去重置顶
 *     ≤3；请求体不开写面——display 层字段与 alias 同族：盘上单一事实经 recentByName 播种 + 写盘
 *     回注，重启存活，引擎不读）。
 *   · §5 待拍板栏位处置（记因）：Q-M2（429 短冷却时长）**已落**——拍 B（Retry-After 优先缺省 90s），
 *     落点 model-channel.mjs restChannel（M-4）。Q-M1（key 取用策略默认 round-robin）/Q-M3（池空
 *     判定=A 全冷却即通道失败）**报备不落**：两栏位是 M-5（v1.5）key 池进引擎的参数，v1 无消费面
 *     （keys 数组不存在——「能落则落」的前提是落点存在）；M0-8 明文 v1 批不改引擎、M-5 单独批动刀
 *     前备份源码。默认值与记因已按 Amikar 建议钉在施工稿 §5，M-5 批动刀时照抄即可。
 */

import { join } from 'node:path'
import { existsSync, closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs' // R1 修：existsSync 曾漏 import——usageTotals 增量聚合 ReferenceError 被吞，恒零
import { atomicWriteJson, readJsonSafe } from '../dsh-remember/lib/store.js'
import { minChannelTest, createHealthCache, appendAudit } from './lib/channel-test.mjs' // R9 A线续作：M0-3/M0-5/M0-7 单实现

const APIS = ['openai-completions', 'deepseek-account']
const NAME_SHAPE = /^[A-Za-z0-9_-]{1,64}$/
/** 凭证写面/表单的请求体上限（字段短；超出即拒，不读进内存里泡着——web.mjs readBody 同款口径）。 */
const BODY_MAX = 8192
/** 模型索引的单次超时（快操作；真话：超时=网络不可达或 API 太慢）。 */
const MODELS_TIMEOUT_MS = 15_000
/** apiKey 长度上限（web.mjs CRED_KEY_MAX 同档：真 key 远短于此，超长一律当坏形状拒）。 */
const KEY_MAX = 512

/* ---------------- R9 模型通道配置面：增量常数 ---------------- */
/** usage.jsonl 尾读窗口（观测面够用；不整读不整账——账会一直长，仪表盘只看最近的调用）。 */
const USAGE_TAIL_BYTES = 131_072
/** 余额单次超时（快操作；真话：超时=网络不可达或端点太慢）。 */
const BALANCE_TIMEOUT_MS = 10_000
/** alias 人话名长度上限（显示层短名——§2.3「alias 只是人话层」）。 */
const ALIAS_MAX = 64
/** M-6：deepseek 官方余额端点（只对接这一个；其余通道没有余额面，卡片显「—」）。 */
const DEEPSEEK_BALANCE_URL = 'https://api.deepseek.com/user/balance'
/** §2.4 #3 最近使用置顶上限（改 model 成功才 push——服务端维护，请求体不开写面）。 */
const RECENT_MAX = 3

/**
 * M-6「deepseek 卡」判别：deepseek-account 适配器，或 baseURL 指向官方 api.deepseek.com 的
 * openai-completions 通道（真机在役形状：deepseek 卡走官方 /v1 + 本地 key）。平台判别而非
 * 适配器判别——端点是官方的，卡就认；nvidia 等其余源没有余额端点 → 真话「—」。
 */
function isDeepseekPlatformCard(ch) {
  if (String(ch?.api ?? '') === 'deepseek-account') return true
  try {
    return new URL(String(ch?.baseURL ?? '')).host === 'api.deepseek.com'
  } catch {
    return false
  }
}

function sendJson(res, code, obj) {
  try {
    res.statusCode = code
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify(obj ?? null))
  } catch {
    /* 连接断了就算了 */
  }
}

/**
 * 读请求体（与 web.mjs readBody 同形状——壳内模块各自闭合、复制不 import 的仓内先例，
 * web.mjs 头注原文口径；超上限返回 ''，调用方按坏请求拒）。
 */
function readBody(req, maxBytes = BODY_MAX) {
  return new Promise((resolvePromise) => {
    const chunks = []
    let size = 0
    let done = false
    const finish = (v) => {
      if (done) return
      done = true
      resolvePromise(v)
    }
    req.on?.('data', (c) => {
      size += c.length
      if (size > maxBytes) {
        finish('')
        try {
          req.destroy?.()
        } catch { /* ignore */ }
        return
      }
      chunks.push(c)
    })
    req.on?.('end', () => finish(Buffer.concat(chunks).toString('utf8')))
    req.on?.('error', () => finish(''))
  })
}

// MA1：usage 累计增量聚合（热路径只读新增段；重启首拉全量一次）
let usageAgg = { offset: 0, calls: 0, tokIn: 0, tokOut: 0, lastLat: null, initialized: false }

const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback)

/**
 * 通道行的对外投影（零值：没有 key 字段；source/status 是名字与配没配，不是值）。
 * R9 模型通道配置面：+alias（人话层，显示优先于凭证键名）/latency（最后一次调用的延迟——
 * usage.jsonl 尾读，没调用过 = null）/usage（今日调用数与令牌——§2.5 今日消耗，消费数据可显示）。
 * R9 A线续作：+health（M0-7 四态徽章数据：ok/cooldown/down/untested，healthCache.view）/recentModels
 * （§2.4 #3 最近使用置顶三——下拉的数据源，引擎不读）。
 */
function channelRow(ch, credentials, idx, obs = null, aliasOf = (c) => String(c?.alias ?? '').trim(), recentOf = () => [], healthView = null) {
  return {
    name: String(ch.name ?? ''),
    alias: aliasOf(ch),
    api: String(ch.api ?? ''),
    model: String(ch.model ?? ''),
    baseURL: String(ch.baseURL ?? ''),
    contextWindow: ch.contextWindow ?? 0,
    maxTokens: ch.maxTokens ?? 0,
    credential: String(ch.credential ?? ''),
    credentialRef: String(ch.credentialRef ?? ''),
    // R11 批 F：keyPool 投影（备选凭证名数组——轮换折叠的备选池管理数据源；写盘/读回同形）
    keyPool: Array.isArray(ch.keyPool) ? ch.keyPool.map(String) : [],
    source: credentials.sourceOf(ch.credential), // 'dsh-refs:<NAME>' | '本地' | '缺'
    status: credentials.describe(ch.credential), // '配了' | '缺'
    isPrimary: idx === 0, // ★主力 = 显式链链首（model-channel candidateOrder 的主路由）
    // R9 仪表盘观测（usageObservation 的扁平条目）：latency = { lastLatencyMs, lastCallAt } | null；
    // usage = { todayCalls, todayTokens }（§2.5 今日消耗——令牌数是消费数据，可显示）。
    latency: obs ? { lastLatencyMs: obs.lastLatencyMs ?? null, lastCallAt: obs.lastCallAt ?? null } : null,
    usage: obs ? { todayCalls: obs.todayCalls ?? 0, todayTokens: obs.todayTokens ?? 0 } : { todayCalls: 0, todayTokens: 0 },
    // R9 A线续作（M0-7/§2.4 #3）：健康四态 + 最近使用（「配了」是静态事实——健康只认测试结果）。
    health: healthView ?? { state: 'untested', at: null },
    recentModels: recentOf(ch),
  }
}

/** 单通道输入校验（照 config.mjs 规则；返回 { ok, channel?, error? }——不合法真话 400）。 */
function sanitizeChannelInput(input, existing) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const name = String(src.name ?? '').trim()
  if (!name) return { error: 'name 缺（通道名必给）' }
  if (!NAME_SHAPE.test(name)) return { error: 'name 不合法（只认 [A-Za-z0-9_-]，≤64）' }
  const api = String(src.api ?? (existing ? existing.api : '')).trim()
  if (!APIS.includes(api)) {
    return { error: `api 不合法（只认 ${APIS.join(' / ')}${existing ? `；改既有通道可省 = 沿用 ${existing.api}` : ''}）` }
  }
  const model = String(src.model ?? (existing ? existing.model : '')).trim()
  if (!model) return { error: 'model 缺（openai-completions 必给；模型 id 例：z-ai/glm-5.3-flash）' }
  const baseURL = String(src.baseURL ?? (existing ? existing.baseURL : '')).trim()
  if (!baseURL && api === 'openai-completions') {
    return { error: 'baseURL 缺（openai-completions 必配——调用侧真话：缺 baseURL 必败）' }
  }
  const credentialRefRaw = src.credentialRef
  if (credentialRefRaw !== undefined && credentialRefRaw !== null && (typeof credentialRefRaw !== 'string' || !String(credentialRefRaw).trim())) {
    return { error: 'credentialRef 不合法（给了就必须是非空 refs 名）' }
  }
  // 改既有通道未点名 credentialRef → 沿用旧值（页面「点选换 model」只带 {name, model} 两键——
  // 改形状绝不许洗掉凭证形状，钉：models-admin.test 改通道钉「改 model 不动凭证形状」）；
  // 显式给了（含空串/非字符串）按给的验——空 = 写坏，真话 400，不静默去 ref。
  const credentialRef = credentialRefRaw !== undefined && credentialRefRaw !== null
    ? String(credentialRefRaw).trim()
    : String(existing?.credentialRef ?? '')
  const credential = String(src.credential ?? (existing ? existing.credential : '')).trim() || credentialRef || name
  const contextWindow = Math.max(1024, Math.min(10_000_000, num(src.contextWindow, existing ? existing.contextWindow : 128_000)))
  const maxTokens = Math.max(256, Math.min(1_000_000, num(src.maxTokens, existing ? existing.maxTokens : 8_192)))
  // R9 模型通道配置面 §2.3：alias 人话层（显示字段）。显式给（含空串=清空）按给的；不给沿旧值
  //（existing 由调用方并入盘上别名——重启后内存对象不带 alias，盘上单一事实见 mount 播种注）。
  const aliasRaw = src.alias
  if (aliasRaw !== undefined && aliasRaw !== null && typeof aliasRaw !== 'string') {
    return { error: 'alias 不合法（要字符串——显示层人话名，≤64 字）' }
  }
  const alias = aliasRaw !== undefined && aliasRaw !== null ? String(aliasRaw).trim() : String(existing?.alias ?? '').trim()
  if (alias.length > ALIAS_MAX) return { error: `alias 超长（${alias.length} > ${ALIAS_MAX}）——显示层短名，收着点。` }
  // R9 A线续作 §2.4 #3：recentModels 是服务端维护的显示层字段（改 model 成功才 push）——请求体
  // 一律不开写面（给了也忽略），改形状时照旧值沿用（「改形状不洗显示层」同族）。
  const recentModels = Array.isArray(existing?.recentModels) ? existing.recentModels.map(String).filter(Boolean).slice(0, RECENT_MAX) : []
  // R11 批 F（维护者「备用 api：当前 key 报错自动切备选 1，再挂切备选 2」）：keyPool = 备选凭证名
  // 数组（credentials.json 里各自落一把 key）——显式给（数组）按给的验；不给沿旧值。删 = 显式给空数组。
  const keyPoolRaw = src.keyPool
  let keyPool
  if (keyPoolRaw === undefined || keyPoolRaw === null) {
    keyPool = Array.isArray(existing?.keyPool) ? existing.keyPool.map(String).filter(Boolean) : []
  } else if (!Array.isArray(keyPoolRaw)) {
    return { error: 'keyPool 不合法（给了就必须是字符串数组——备选凭证名，如 ["nvidia-2","nvidia-3"]）' }
  } else {
    keyPool = keyPoolRaw.map((k) => String(k).trim()).filter(Boolean)
    if (keyPool.includes(name) || keyPool.includes(credential)) {
      return { error: 'keyPool 里不许放本通道自己的主凭证名（它会重复尝试同一把）' }
    }
  }
  return {
    channel: {
      name,
      api,
      model,
      baseURL,
      credential,
      ...(credentialRef ? { credentialRef } : {}),
      ...(alias ? { alias } : {}),
      ...(recentModels.length ? { recentModels } : {}),
      ...(keyPool.length ? { keyPool } : {}),
      contextWindow,
      maxTokens,
    },
  }
}

/**
 * 盘上通道表序列化形状（sanitize 全字段显式；credentialRef/alias/recentModels 非空才带——旧消费点零感知）。
 * R9 模型通道配置面：alias 按调用方的 resolveAlias 回注（map 来自盘上播种——重启后内存对象不带
 * alias，主力重排/改 model 的写回也照注，盘上别名不洗）。R9 A线续作：recentModels 同族回注。
 */
function channelsForDisk(channels, aliasOf = (c) => String(c?.alias ?? '').trim(), recentOf = () => []) {
  return channels.map((ch) => ({
    name: ch.name,
    ...(aliasOf(ch) ? { alias: aliasOf(ch) } : {}),
    api: ch.api,
    model: ch.model,
    baseURL: ch.baseURL ?? '',
    credential: ch.credential,
    ...(ch.credentialRef ? { credentialRef: ch.credentialRef } : {}),
    ...(Array.isArray(ch.keyPool) && ch.keyPool.length ? { keyPool: ch.keyPool } : {}),
    ...(Array.isArray(recentOf(ch)) && recentOf(ch).length ? { recentModels: recentOf(ch).slice(0, RECENT_MAX) } : {}),
    contextWindow: ch.contextWindow,
    maxTokens: ch.maxTokens,
  }))
}

/** 写回 config.json：{ ...盘上原文, channels }——raw 其它键（companionName 等）原样保留。 */
function writeConfig(configPath, nextChannels) {
  const raw = readJsonSafe(configPath, {})
  const next = { ...raw, channels: nextChannels }
  if (!next.v) next.v = 1
  atomicWriteJson(configPath, next, 0o600)
  return next
}

/** 原地重排 cfg.channels（保持同一数组引用——createChannel 捕获的引用不换，热生效的根）。 */
function reorderInPlace(arr, ordered) {
  arr.length = 0
  for (const ch of ordered) arr.push(ch)
}

/**
 * mountModelsAdmin({ shellDir, cfg, credentials, configPath, log, authed, fetchImpl, healthCache }) → { handle }。
 *   · cfg.channels 必须是 createChannel 捕获的**同一数组引用**（server.mjs 只传一份）——原地变异即热生效。
 *   · authed(req)：web.mjs mountWeb 暴露的同一条闸（web-token，cookie/X-Shihai-Token）。
 *   · healthCache（R9 A线续作）：M0-7 测试结果缓存——server.mjs 建一份与 mountWeb 共享（换 key 的
 *     测试结果立刻反映到仪表盘徽章）；直挂不传 = 自建（测试隔离）。
 *   · handle 返回 true = 本模块已应答；false = 不是模型管理的路（调用方继续走后续路由 / 404）。
 */
export function mountModelsAdmin({ shellDir, cfg, credentials, configPath, log = () => {}, authed = () => false, fetchImpl = fetch, healthCache = createHealthCache({}) } = {}) {
  const faceReady = () => Boolean(cfg && credentials && Array.isArray(cfg.channels) && typeof credentials.sourceOf === 'function' && typeof credentials.describe === 'function')
  if (faceReady()) {
    log(`模型管理挂载（R8 壳模型管理 / R9 模型通道配置面）：GET /web/channels（仪表盘行：alias/延迟/今日消耗/健康四态/最近使用）+ POST /web/channels/primary|models|channels|balance|test（M-6 余额 · M0-3 切换即测试）——通道 ${cfg.channels.length} 条，写回 ${configPath}；热生效=cfg.channels 原地变异——零重启。`)
  }

  /* ---------------- R9 alias 人话层（§2.3）：盘上单一事实 + 内存镜像 ----------------
   * config.json 通道行 alias 字段的写面唯一在本模块（POST /web/channels 显式 alias：改即覆盖 /
   * 空串即清）。sanitizeConfig 不认得 alias（重启后内存通道对象不带它）——mount 时从盘播种
   * aliasByName，每次写盘成功后按序列化行重建 map（map 恒等于盘）。resolveAlias 的次序：
   * 内存对象自带 alias（本会话刚写过的）优先，否则回落 map（盘上事实）。 */
  const aliasByName = new Map()
  const recentByName = new Map() // R9 A线续作 §2.4 #3：最近使用置顶三（盘上单一事实，同 alias 模式）
  {
    const seedRaw = faceReady() ? readJsonSafe(configPath, {}) : {}
    for (const c of Array.isArray(seedRaw?.channels) ? seedRaw.channels : []) {
      const nm = String(c?.name ?? '').trim()
      const al = String(c?.alias ?? '').trim()
      if (nm && al) aliasByName.set(nm, al)
      const rc = Array.isArray(c?.recentModels) ? c.recentModels.map(String).filter(Boolean).slice(0, RECENT_MAX) : []
      if (nm && rc.length) recentByName.set(nm, rc)
    }
  }
  const resolveAlias = (ch) => String(ch?.alias ?? '').trim() || aliasByName.get(String(ch?.name ?? '')) || ''
  const resolveRecent = (ch) => {
    const own = Array.isArray(ch?.recentModels) ? ch.recentModels.map(String).filter(Boolean) : []
    return own.length ? own.slice(0, RECENT_MAX) : (recentByName.get(String(ch?.name ?? '')) ?? [])
  }
  /** 写盘成功后把 map 对齐到盘（map 恒等于盘上显示层集合——清空/覆盖在这里落定）。 */
  function syncAliasFromDiskRows(rows) {
    aliasByName.clear()
    recentByName.clear()
    for (const r of rows) {
      if (r && r.alias) aliasByName.set(String(r.name), String(r.alias))
      if (r && Array.isArray(r.recentModels) && r.recentModels.length) recentByName.set(String(r.name), r.recentModels.slice(0, RECENT_MAX))
    }
  }

  /* ---------------- R9 仪表盘观测（§2.1 延迟 / §2.5 今日消耗）：usage.jsonl 尾读 ----------------
   * 每行形状 {at, sid, channel, model, estTok, water, usageIn, usageOut, latencyMs, note}
   * （sessions.mjs appendUsage）。尾窗 128KB（账会一直长，仪表盘只看最近）；半行丢弃（宁可少
   * 一行不要半行）；坏行跳过（显示面只认好行）。没调用过 = 空 map（页面显「还没调用」）。 */
  function usageObservation() {
    const out = new Map()
    const file = join(shellDir, 'usage.jsonl')
    let start = 0
    let raw = ''
    try {
      const st = statSync(file)
      start = Math.max(0, st.size - USAGE_TAIL_BYTES)
      const fd = openSync(file, 'r')
      try {
        const buf = Buffer.alloc(st.size - start)
        readSync(fd, buf, 0, buf.length, start)
        raw = buf.toString('utf8')
      } finally {
        closeSync(fd)
      }
    } catch {
      return out // 文件不在/读不出 = 还没调用过（不假装有数，也不报错——观测面安静）
    }
    const lines = raw.split('\n')
    if (start > 0 && lines.length) lines.shift() // 尾窗首行可能是半行——丢
    const dayStart = new Date()
    dayStart.setHours(0, 0, 0, 0)
    for (const line of lines) {
      const t = line.trim()
      if (!t) continue
      let r
      try {
        r = JSON.parse(t)
      } catch {
        continue // 坏行不计（账不撒谎——显示面不编数）
      }
      const ch = String(r?.channel ?? '')
      if (!ch) continue
      let e = out.get(ch)
      if (!e) {
        e = { lastLatencyMs: null, lastCallAt: null, todayCalls: 0, todayTokens: 0 }
        out.set(ch, e)
      }
      const at = Number(r?.at) || 0
      const lm = Number(r?.latencyMs)
      if (at >= (e.lastCallAt ?? 0)) {
        e.lastCallAt = at
        e.lastLatencyMs = Number.isFinite(lm) ? lm : null
      }
      if (at >= dayStart.getTime()) {
        e.todayCalls += 1
        e.todayTokens += (Number(r?.usageIn) || 0) + (Number(r?.usageOut) || 0)
      }
    }
    return out
  }

  /** 模型索引代理：该通道凭证 GET <baseURL>/models（OpenAI 兼容）；deepseek-account 走自己的形。 */
  async function listModels(ch) {
    const cred = credentials.channels[ch.credential]
    if (!cred) {
      return { ok: false, error: `通道 ${ch.name} 凭证缺（describe：缺）——索引要凭证（零值，不补值）。` }
    }
    const base = String(ch.baseURL ?? '').replace(/\/+$/, '')
    if (!base) return { ok: false, error: '通道缺 baseURL——该 API 无法索引（真话）。' }
    const isDeepseek = ch.api === 'deepseek-account'
    const url = isDeepseek ? `${base}${/\/v1$/.test(base) ? '/models' : '/v1/models'}` : `${base}/models`
    const headers = isDeepseek
      ? { 'x-dsh-auth-token': cred.value, 'anthropic-version': '2023-06-01' }
      : { authorization: `Bearer ${cred.value}` } // 头只上行——永不进日志/响应（零值）
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), MODELS_TIMEOUT_MS)
    try {
      const res = await fetchImpl(url, { method: 'GET', headers, signal: ac.signal })
      const text = await res.text().catch(() => '')
      if (!res.ok) {
        let m = ''
        try {
          m = String(JSON.parse(text)?.error?.message ?? '').slice(0, 140)
        } catch {
          m = String(text ?? '').slice(0, 140)
        }
        return { ok: false, error: `索引失败（HTTP ${res.status}）${m ? `：${m}` : ''}（真话；凭证零泄漏）。` }
      }
      let j
      try {
        j = JSON.parse(text)
      } catch {
        return { ok: false, error: '索引应答不是 JSON——该 API 可能不支持模型索引（真话）。' }
      }
      const arr = Array.isArray(j?.data) ? j.data : Array.isArray(j?.models) ? j.models : null
      if (!arr) {
        return { ok: false, error: '索引应答形状认不出（期待 OpenAI 兼容 data[] 列表）——该 API 可能不支持模型索引（真话）。' }
      }
      const models = [...new Set(arr.map((m) => String(m?.id ?? m?.name ?? '')).filter(Boolean))]
      return { ok: true, models, count: models.length }
    } catch (err) {
      if (ac.signal.aborted) return { ok: false, error: `索引超时（${MODELS_TIMEOUT_MS / 1000}s）——网络不可达或 API 太慢（真话）。` }
      return { ok: false, error: `索引请求失败：${String(err?.message ?? err).slice(0, 140)}（网络不可达——真话）。` }
    } finally {
      clearTimeout(timer)
    }
  }

  async function handle(req, res, { path, method }) {
    // ---- 鉴权闸（web-token 同款；fail-closed）----
    if (!['/web/channels', '/web/channels/primary', '/web/channels/models', '/web/channels/balance', '/web/channels/test', '/web/channels/delete'].includes(path)) return false
    if (!faceReady()) {
      sendJson(res, 503, { ok: false, error: '模型管理未接线（cfg/credentials 不在）——面板暂停，壳其余照役（fail closed）' })
      return true
    }
    if (!authed(req)) {
      if (method !== 'GET') log('模型管理：未带令牌的写入请求被拒（401）——零值（不记请求体）。')
      sendJson(res, 401, { ok: false, error: '令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 shihai_shell_token）' })
      return true
    }

    // ---- GET /web/channels：通道仪表盘行（describe/source/主力/alias/延迟/今日消耗/健康四态/最近使用——零值）----
    if (method === 'GET' && path === '/web/channels') {
      const obs = usageObservation()
      sendJson(res, 200, {
        v: 1,
        ok: true,
        at: new Date().toISOString(),
        hot: true, // 原地变异即热生效——页面文案的唯一事实源（照 /web/credentials 先例）
        restartRequired: false,
        // R11 批 F（维护者「ds 跳转充值页按钮」）：deepseek 官方入口由服务端下发——页面零硬编码
        // URL（零硬编码 URL 钉：URL 不住页面，服务给什么页面渲染什么）
        dsLinks: { topup: 'https://platform.deepseek.com/topup', login: 'https://platform.deepseek.com/login' },
        // R11 批 F（维护者「跟dsh一样做数据信息」）：累计用量汇总（状态条数据源）
        usageTotals: (() => {
          // MA1（评审 MEDIUM）：曾每请求整读 usage.jsonl（append-only 无限增长，热路径线性涨+事件循环停顿）。
          // 改增量聚合：内存记 {offset,calls,tokIn,tokOut,lastLat}，只读新增段；文件缩小（清账）自动全量重算。
          try {
            const f = join(shellDir, 'usage.jsonl')
            if (!usageAgg.initialized) { usageAgg.initialized = true }
            const size = existsSync(f) ? statSync(f).size : 0
            if (size < usageAgg.offset) { usageAgg = { offset: 0, calls: 0, tokIn: 0, tokOut: 0, lastLat: null, initialized: true } }
            if (size > usageAgg.offset) {
              const fd = openSync(f, 'r')
              const buf = Buffer.alloc(size - usageAgg.offset)
              readSync(fd, buf, 0, buf.length, usageAgg.offset)
              closeSync(fd)
              let text = buf.toString('utf8')
              if (usageAgg.offset > 0) text = text.slice(text.indexOf('\n') + 1) // 首段可能是半行（offset 落行中）——丢弃
              for (const l of text.split('\n')) {
                if (!l.trim()) continue
                try {
                  const u = JSON.parse(l)
                  usageAgg.calls++
                  usageAgg.tokIn += Number(u.usageIn ?? 0)
                  usageAgg.tokOut += Number(u.usageOut ?? 0)
                  if (Number(u.latencyMs) > 0) usageAgg.lastLat = Number(u.latencyMs)
                } catch { /* 坏行跳过 */ }
              }
              usageAgg.offset = size
            }
            return { calls: usageAgg.calls, tokIn: usageAgg.tokIn, tokOut: usageAgg.tokOut, lastLat: usageAgg.lastLat }
          } catch { return { calls: 0, tokIn: 0, tokOut: 0, lastLat: null } }
        })(),
        primary: cfg.channels[0]?.name ?? '',
        channels: cfg.channels.map((ch, i) =>
          channelRow(ch, credentials, i, obs.get(String(ch.name ?? '')) ?? null, resolveAlias, resolveRecent, healthCache.view(ch)),
        ),
      })
      return true
    }

    // ---- POST /web/channels/test：M0-7 健康测试（[测试] 按钮；结果进共享 healthCache，10 分钟有效）----
    if (method === 'POST' && path === '/web/channels/test') {
      const raw = await readBody(req)
      let body = null
      try {
        body = raw ? JSON.parse(raw) : null
      } catch {
        body = null
      }
      const name = String(body?.name ?? '').trim()
      if (!name) {
        sendJson(res, 400, { ok: false, error: 'name 缺（要 JSON 对象：{name}）' })
        return true
      }
      const ch = cfg.channels.find((c) => c.name === name)
      if (!ch) {
        sendJson(res, 404, { ok: false, error: `通道不在配置里（现有：${cfg.channels.map((c) => c.name).join('、') || '空'}）` })
        return true
      }
      // M0-7 控频：10 分钟内的手动测试直接回缓存（不重发上游——缓存过期/无记录才真发；M0-3 的
      // 保存前自动测试不吃缓存，每次真发，见 primary/model 分支）。
      // R11 批 F：keyPoolIndex 可选——指定测哪把 key（备选管理：每把备选一个[测]钮；缺省 = 主 key）。
      const poolIdxRaw = Number(body?.keyPoolIndex)
      let testCh = ch
      let testLabel = ''
      if (Number.isInteger(poolIdxRaw) && poolIdxRaw >= 0) {
        const pool = Array.isArray(ch.keyPool) ? ch.keyPool : []
        const credName = pool[poolIdxRaw]
        if (!credName || !credentials.channels[credName]) {
          sendJson(res, 400, { ok: false, error: `keyPool[${poolIdxRaw}] 不在（这把备选的凭证不在 credentials.json——先加再测）。` })
          return true
        }
        testCh = { ...ch, credential: credName }
        testLabel = `（备选${poolIdxRaw + 1}：${credName}）`
      }
      const cached = Number.isInteger(poolIdxRaw) ? null : healthCache.get(ch.name)
      const r = cached ? cached.result : await minChannelTest({ ch: testCh, credentials, fetchImpl })
      if (!cached) healthCache.set(ch.name, r) // 测试结果进缓存（徽章 = 测试结果缓存，10 分钟有效）
      log(`模型管理（R9 通道配置面）：通道 ${name}${testLabel} 健康测试${cached ? '（缓存）' : ''}${r.skipped ? '跳过' : r.ok ? '通过' : '失败'}（${r.code ?? ''} 零值真话）。`)
      sendJson(res, 200, {
        v: 1,
        ok: r.ok === true,
        at: new Date().toISOString(),
        name,
        ...(cached ? { cached: true, testedAt: new Date(cached.at).toISOString() } : {}),
        ...(r.ok ? { latencyMs: r.latencyMs, status: r.status } : {}),
        ...(!r.ok ? { code: r.code ?? '', truth: r.truth ?? '' } : {}),
        ...(r.skipped ? { skipped: true } : {}),
        health: healthCache.view(ch),
      })
      return true
    }

    // ---- POST /web/channels/primary：设主力（重排 → 写盘成功才动内存 → 原地热生效）----
    if (method === 'POST' && path === '/web/channels/primary') {
      const raw = await readBody(req)
      let body = null
      try {
        body = raw ? JSON.parse(raw) : null
      } catch {
        body = null
      }
      const name = String(body?.name ?? '').trim()
      if (!name) {
        sendJson(res, 400, { ok: false, error: 'name 缺（要 JSON 对象：{name}）' })
        return true
      }
      const idx = cfg.channels.findIndex((c) => c.name === name)
      if (idx < 0) {
        sendJson(res, 404, { ok: false, error: `通道不在配置里（现有：${cfg.channels.map((c) => c.name).join('、') || '空'}）` })
        return true
      }
      if (idx === 0) {
        sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), primary: name, hot: true, restartRequired: false, note: '已是主力（链首），无变化。' })
        return true
      }
      const picked = cfg.channels[idx]
      // R9 A线续作 M0-3（测试先行）：设主力前先对该通道发最小请求——败则不切（链序未动，零回滚窗口）。
      const pre = await minChannelTest({ ch: picked, credentials, fetchImpl })
      if (!pre.ok) {
        healthCache.set(picked.name, pre)
        log(`模型管理：设主力被测试拦下（通道 ${name} ${pre.code ?? ''}——真话零值），链序未动。`)
        sendJson(res, 200, {
          v: 1,
          ok: false,
          at: new Date().toISOString(),
          name,
          test: { ok: false, code: pre.code ?? '', truth: pre.truth ?? '', ...(pre.skipped ? { skipped: true } : {}) },
          error: `主力没切：通道 ${name} 测试没过（${pre.truth ?? pre.code ?? '原因不明'}）——链序未动，原主力继续在役。`,
        })
        return true
      }
      healthCache.set(picked.name, pre)
      const oldPrimary = cfg.channels[0]
      const ordered = [picked, ...cfg.channels.filter((c) => c.name !== name)]
      const diskRows = channelsForDisk(ordered, resolveAlias, resolveRecent) // 序列化先行（alias/recent 回注——重排不洗显示层）
      try {
        writeConfig(configPath, diskRows) // 盘上成功才动内存（credentials.set() 先例）
      } catch (err) {
        log(`模型管理：主力写回失败（${String(err?.message ?? err).slice(0, 120)}）——内存未动（不撒谎的热生效）。`)
        sendJson(res, 500, { ok: false, error: `config 写回失败（${String(err?.code ?? '盘面错误')}），主力未切——详情在壳日志。` })
        return true
      }
      syncAliasFromDiskRows(diskRows) // R9：map 对齐到盘（重排后显示层集合不变——恒等校验由测试钉）
      reorderInPlace(cfg.channels, ordered) // 同一数组引用原地重排——下一轮 candidateOrder 即新主
      // R9 A线续作 M0-5：审计一行（设主力——from/to 是人话名，不是值）。
      if (!appendAudit(shellDir, { action: 'primary', channel: name, from: resolveAlias(oldPrimary) || oldPrimary?.name || '', to: resolveAlias(picked) || picked?.name || '' })) {
        log('模型管理：审计行写失败（primary）——操作已生效，痕迹补在日志（appendAudit 记因）。')
      }
      log(`模型管理：主力切到 ${name}（config 写回 + 原地重排热生效；链：${cfg.channels.map((c) => c.name).join('、')}）。`)
      sendJson(res, 200, {
        v: 1,
        ok: true,
        at: new Date().toISOString(),
        primary: name,
        hot: true,
        restartRequired: false,
        test: { ok: true, latencyMs: pre.latencyMs },
        note: `已设为主力（热生效，测试通过 ${pre.latencyMs}ms）——下一轮模型调用即从新主力出发；冷却中的备选到点回新主。`,
      })
      return true
    }

    // ---- POST /web/channels/models：代理索引该 API 的模型列表（零值；失败真话）----
    if (method === 'POST' && path === '/web/channels/models') {
      const raw = await readBody(req)
      let body = null
      try {
        body = raw ? JSON.parse(raw) : null
      } catch {
        body = null
      }
      const name = String(body?.name ?? '').trim()
      if (!name) {
        sendJson(res, 400, { ok: false, error: 'name 缺（要 JSON 对象：{name}）' })
        return true
      }
      const ch = cfg.channels.find((c) => c.name === name)
      if (!ch) {
        sendJson(res, 404, { ok: false, error: `通道不在配置里（现有：${cfg.channels.map((c) => c.name).join('、') || '空'}）` })
        return true
      }
      const r = await listModels(ch)
      if (!r.ok) {
        log(`模型管理：通道 ${name} 模型索引失败（零值真话：${r.error.slice(0, 120)}）。`)
        sendJson(res, 200, { v: 1, ok: false, at: new Date().toISOString(), name, error: r.error })
        return true
      }
      log(`模型管理：通道 ${name} 模型索引成功（${r.count} 条——id 列表零值）。`)
      sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), name, models: r.models, count: r.count })
      return true
    }

    // ---- POST /web/channels：加/改通道（校验 → 凭证先落 → config 写回 → 原地热生效）----
    if (method === 'POST' && path === '/web/channels') {
      const raw = await readBody(req)
      let body = null
      try {
        body = raw ? JSON.parse(raw) : null
      } catch {
        body = null
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        sendJson(res, 400, { ok: false, error: '要 JSON 对象：{channel:{name, api, model, baseURL, credentialRef?/apiKey?, contextWindow?, maxTokens?}}' })
        return true
      }
      const input = body.channel
      const existingName = String(input?.name ?? '').trim()
      // 批 UX（维护者「内部标识无法调整」）：编辑态支持改名——renameFrom 定位旧通道，新名查重防撞；
      // 原位替换保住主力位次；旧名健康缓存随旧键自然过期。
      const renameFrom = String(body?.renameFrom ?? '').trim()
      const lookupName = renameFrom || existingName
      if (renameFrom && renameFrom !== existingName && cfg.channels.some((c) => c.name === existingName)) {
        sendJson(res, 400, { ok: false, error: `新标识 ${existingName} 已被另一通道占用——换一个。` })
        return true
      }
      const existing = lookupName ? cfg.channels.find((c) => c.name === lookupName) : null
      // R9 alias 人话层：改既有通道未显式给 alias → 沿旧值（内存对象带本会话写的；重启后回落盘上
      // map——「改 model 不动凭证形状」同族：改形状绝不许洗掉显示层）。显式给（含空串）按给的验。
      // R9 A线续作：recentModels 同族合并（盘上单一事实——重启后内存对象不带，map 回注）。
      const priorAlias = String(existing?.alias ?? '').trim() || aliasByName.get(existingName) || ''
      const priorRecent = Array.isArray(existing?.recentModels) && existing.recentModels.length ? existing.recentModels : (recentByName.get(existingName) ?? [])
      const checked = sanitizeChannelInput(input, existing ? { ...existing, alias: priorAlias, ...(priorRecent.length ? { recentModels: priorRecent } : {}) } : null)
      if (checked.error) {
        sendJson(res, 400, { ok: false, error: checked.error })
        return true
      }
      const ch = checked.channel
      // R9 A线续作 M0-3（测试先行）：改既有通道显式换 model → 先对该通道发最小请求——败则不保存
      //（盘与内存零动，原 model 继续在役；比「保存后回滚」少一个坏配置驻留窗口，M0-4 实质）。
      const modelChanged = Boolean(existing) && input.model !== undefined && ch.model !== String(existing.model ?? '')
      let preTest = null
      if (modelChanged) {
        preTest = await minChannelTest({ ch, credentials, fetchImpl })
        if (!preTest.ok) {
          healthCache.set(ch.name, preTest)
          log(`模型管理：换 model 被测试拦下（通道 ${ch.name} ${preTest.code ?? ''}——真话零值），未保存。`)
          sendJson(res, 200, {
            v: 1,
            ok: false,
            at: new Date().toISOString(),
            name: ch.name,
            test: { ok: false, code: preTest.code ?? '', truth: preTest.truth ?? '', ...(preTest.skipped ? { skipped: true } : {}) },
            error: `model 没换：新 model「${ch.model}」测试没过（${preTest.truth ?? preTest.code ?? '原因不明'}）——未保存，原 model「${existing.model}」继续在役。`,
          })
          return true
        }
        healthCache.set(ch.name, preTest)
        // §2.4 #3：最近使用置顶三（改 model 成功才 push，去重置顶；服务端维护，引擎不读）。
        ch.recentModels = [ch.model, ...(Array.isArray(ch.recentModels) ? ch.recentModels : []).filter((id) => id !== ch.model)].slice(0, RECENT_MAX)
      }
      // R9 alias 人话层：显式 alias 在校验通过后落 map（改即覆盖 / 空串即清）——序列化
      //（resolveAlias 回注）与响应行都以它为准；清空先除名，旧别名不再被 map 复活。
      let aliasChanged = ''
      if (input && typeof input === 'object' && !Array.isArray(input) && input.alias !== undefined && input.alias !== null) {
        const al = String(input.alias).trim()
        aliasChanged = al
        if (al) aliasByName.set(ch.name, al)
        else aliasByName.delete(ch.name)
      }
      // 凭证来源三态：credentialRef（yaml 同源）/ apiKey（写本地）/ 都缺（改既有通道可沿用旧来源）
      const apiKey = typeof input?.apiKey === 'string' ? input.apiKey.trim() : ''
      if (apiKey && apiKey.length > KEY_MAX) {
        sendJson(res, 400, { ok: false, error: `apiKey 超长（${apiKey.length} > ${KEY_MAX}）——不当形状拒（零值：不摘录）。` })
        return true
      }
      if (!ch.credentialRef && !apiKey && !existing) {
        sendJson(res, 400, { ok: false, error: '新通道必须有凭证来源：credentialRef（DSH refs 同源）或 apiKey（写本地 credentials.json）二选一。' })
        return true
      }
      if (apiKey && ch.credentialRef && ch.credential === ch.credentialRef) {
        // ref 通道不收本地 key 落在 ref 名下：会造出「被 yaml 遮蔽的影子键」——真话让维护者二选一
        sendJson(res, 400, { ok: false, error: 'credentialRef 与 apiKey 二选一（ref 优先级更高，本地 key 会被遮蔽——要么走 refs 同源，要么去掉 credentialRef 走本地）。' })
        return true
      }
      // ① 凭证先落（apiKey 模式）：写 credentials.json 成功才动 config——引用了不存在的凭证键的
      //    config 落盘 = 重启时 fail-closed 拒启，绝不这么写。
      if (apiKey) {
        try {
          credentials.set(ch.credential, apiKey)
        } catch (err) {
          sendJson(res, 500, { ok: false, error: `凭证写入失败（${String(err?.code ?? '盘面错误')}；credentials.json 未动 config）——详情在壳日志。` })
          return true
        }
      }
      // ② config 写回（副本序列化）——盘上成功才动内存。
      const nextList = existing
        ? cfg.channels.map((c) => (c === existing ? ch : c))
        : [...cfg.channels, ch]
      const diskRows = channelsForDisk(nextList, resolveAlias, resolveRecent) // 序列化先行（alias/recent 回注/清空落定）
      try {
        writeConfig(configPath, diskRows)
      } catch (err) {
        log(`模型管理：通道 ${ch.name} config 写回失败（${String(err?.message ?? err).slice(0, 120)}）——${apiKey ? '凭证已存（闲置键无害），' : ''}内存未动。`)
        sendJson(res, 500, { ok: false, error: `config 写回失败（${String(err?.code ?? '盘面错误')}），通道未生效——详情在壳日志。` })
        return true
      }
      syncAliasFromDiskRows(diskRows) // R9：map 对齐到盘（显式空串=清空，在这里除名；覆盖在这里落定）
      // ③ 原地变异（同一数组引用）：改 = 同位替换对象；加 = push。
      if (existing) {
        const i = cfg.channels.indexOf(existing)
        if (i >= 0) cfg.channels[i] = ch
      } else {
        cfg.channels.push(ch)
      }
      // R9 A线续作 M0-5：审计一行（换 model / 加通道 / 改 alias——记动作不记值）。
      if (modelChanged && !appendAudit(shellDir, { action: 'model', channel: ch.name, from: String(existing.model ?? ''), to: ch.model })) {
        log('模型管理：审计行写失败（model）——操作已生效，痕迹补在日志。')
      }
      if (!existing && !appendAudit(shellDir, { action: 'channel.add', channel: ch.name, from: '', to: ch.model })) {
        log('模型管理：审计行写失败（channel.add）——操作已生效，痕迹补在日志。')
      }
      if (aliasChanged && aliasChanged !== priorAlias && !appendAudit(shellDir, { action: 'alias', channel: ch.name, from: priorAlias, to: aliasChanged })) {
        log('模型管理：审计行写失败（alias）——操作已生效，痕迹补在日志。')
      }
      // R9 A线续作 M0-3（加通道）：保存后测一次，结果如实进响应（不回滚——先占位再修是合法工作流，
      // 卡片徽章据 healthCache 如实显 ✗/○；「保存了但不知道对不对」由回执里的测试结果消灭）。
      let postTest = null
      if (!existing) {
        postTest = await minChannelTest({ ch, credentials, fetchImpl })
        healthCache.set(ch.name, postTest)
      }
      log(`模型管理：通道 ${ch.name} 已${existing ? '更新' : '加入'}（api=${ch.api}/model=${ch.model}${ch.credentialRef ? `/credentialRef=${ch.credentialRef}` : '/本地凭证'}；热生效——原地${existing ? '替换' : '追加'}，下一轮调用即见）。`)
      sendJson(res, 200, {
        v: 1,
        ok: true,
        at: new Date().toISOString(),
        channel: channelRow(ch, credentials, cfg.channels.indexOf(ch), null, resolveAlias, resolveRecent, healthCache.view(ch)),
        hot: true,
        restartRequired: false,
        ...(modelChanged ? { test: { ok: true, latencyMs: preTest.latencyMs } } : {}),
        ...(postTest
          ? {
              test: { ok: postTest.ok === true, ...(postTest.ok ? { latencyMs: postTest.latencyMs } : { code: postTest.code ?? '', truth: postTest.truth ?? '' }), ...(postTest.skipped ? { skipped: true } : {}) },
              health: healthCache.view(ch),
            }
          : {}),
        note: `通道已${existing ? '更新' : '加入'}（热生效）——下一轮模型调用即按新形状走。${postTest ? (postTest.ok ? `最小请求测试通过（${postTest.latencyMs}ms）。` : postTest.skipped ? `最小请求测试没做成：${postTest.truth ?? ''}` : `注意：最小请求测试失败（${postTest.truth ?? postTest.code ?? ''}）——通道已保留，徽章如实亮 ✗。`) : ''}`,
      })
      return true
    }

    // ---- POST /web/channels/delete：删通道（R11 批 F：维护者「模型怎么只有加入没有删除」）----
    // 热生效（config 副本写回成功才动内存，与 add 同族）；最后一条不删（删了就没模型可用）；链首删除主力让位。
    if (method === 'POST' && path === '/web/channels/delete') {
      const raw = await readBody(req)
      let body = null
      try { body = raw ? JSON.parse(raw) : null } catch { body = null }
      const name = String(body?.name ?? '').trim()
      if (!name) { sendJson(res, 400, { ok: false, error: '要 JSON：{name}——删哪条说清楚。' }); return true }
      const idx = cfg.channels.findIndex((c) => String(c.name ?? '') === name)
      if (idx < 0) { sendJson(res, 404, { ok: false, error: `通道不在配置里（现有：${cfg.channels.map((c) => c.name).join('、') || '（无）'}）` }); return true }
      if (cfg.channels.length <= 1) { sendJson(res, 400, { ok: false, error: '最后一条通道不许删——删了就没有模型可用（先加新的再删旧的）。' }); return true }
      const wasPrimary = idx === 0
      const victim = cfg.channels[idx]
      const nextList = cfg.channels.filter((c) => c !== victim)
      const diskRows = channelsForDisk(nextList, resolveAlias, resolveRecent)
      try {
        writeConfig(configPath, diskRows)
      } catch (err) {
        log(`模型管理：通道 ${name} 删除的 config 写回失败（${String(err?.message ?? err).slice(0, 120)}）——未删。`)
        sendJson(res, 500, { ok: false, error: `config 写回失败（${String(err?.code ?? '盘面错误')}），通道未删——详情在壳日志。` })
        return true
      }
      syncAliasFromDiskRows(diskRows)
      cfg.channels.splice(idx, 1)
      if (!appendAudit(shellDir, { action: 'channel.delete', channel: name, from: String(victim.model ?? ''), to: '' })) log('模型管理：审计行写失败（channel.delete）——删除已生效，痕迹补在日志。')
      log(`模型管理：通道 ${name} 已删除${wasPrimary ? `（原链首——主力让位「${cfg.channels[0]?.name ?? '（空）'}」）` : ''}。`)
      sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), deleted: name, wasPrimary, note: `通道「${name}」已删除（热生效）。${wasPrimary ? `它原是链首——主力让位「${cfg.channels[0]?.name ?? '（空）'}」。` : ''}` })
      return true
    }

    // ---- POST /web/channels/balance：M-6 余额（deepseek 卡专属；只对接 deepseek 官方端点）----
    if (method === 'POST' && path === '/web/channels/balance') {
      const raw = await readBody(req)
      let body = null
      try {
        body = raw ? JSON.parse(raw) : null
      } catch {
        body = null
      }
      const name = String(body?.name ?? '').trim()
      if (!name) {
        sendJson(res, 400, { ok: false, error: 'name 缺（要 JSON 对象：{name}）' })
        return true
      }
      const ch = cfg.channels.find((c) => c.name === name)
      if (!ch) {
        sendJson(res, 404, { ok: false, error: `通道不在配置里（现有：${cfg.channels.map((c) => c.name).join('、') || '空'}）` })
        return true
      }
      if (!isDeepseekPlatformCard(ch)) {
        // 非 deepseek 平台通道（nvidia 等）没有余额端点——不做注定失败的请求，真话让卡片显「—」。
        sendJson(res, 200, {
          v: 1,
          ok: false,
          at: new Date().toISOString(),
          name,
          unsupported: true,
          error: '该通道没有余额端点（M-6 只对接 deepseek 官方 /user/balance）——卡片显示「—」。',
        })
        return true
      }
      const cred = credentials.channels[ch.credential]
      if (!cred) {
        sendJson(res, 200, { v: 1, ok: false, at: new Date().toISOString(), name, error: `通道 ${name} 凭证缺（describe：缺）——余额查询要凭证（零值，不补值）。` })
        return true
      }
      const ac = new AbortController()
      const timer = setTimeout(() => ac.abort(), BALANCE_TIMEOUT_MS)
      try {
        const upRes = await fetchImpl(DEEPSEEK_BALANCE_URL, {
          method: 'GET',
          headers: { authorization: `Bearer ${cred.value}` }, // 头只上行——永不进日志/响应（零值）
          signal: ac.signal,
        })
        const text = await upRes.text().catch(() => '')
        if (!upRes.ok) {
          let m = ''
          try {
            m = String(JSON.parse(text)?.error?.message ?? '').slice(0, 140)
          } catch {
            m = String(text ?? '').slice(0, 140)
          }
          log(`模型管理（R9 通道配置面）：通道 ${name} 余额查询失败（HTTP ${upRes.status}）——零值真话。`)
          sendJson(res, 200, { v: 1, ok: false, at: new Date().toISOString(), name, error: `余额查询失败（HTTP ${upRes.status}）${m ? `：${m}` : ''}（真话；凭证零泄漏）。` })
          return true
        }
        let j
        try {
          j = JSON.parse(text)
        } catch {
          sendJson(res, 200, { v: 1, ok: false, at: new Date().toISOString(), name, error: '余额应答不是 JSON——端点应答认不出（真话）。' })
          return true
        }
        const info = Array.isArray(j?.balance_infos) ? j.balance_infos[0] : null
        if (!info || info.total_balance == null) {
          sendJson(res, 200, { v: 1, ok: false, at: new Date().toISOString(), name, error: '余额应答形状认不出（期待 balance_infos[].total_balance）——真话。' })
          return true
        }
        // 余额值是消费数据（可显示，不是密钥）；凭证头/值零回显零日志。
        log(`模型管理（R9 通道配置面）：通道 ${name} 余额查询成功（M-6 deepseek 官方端点）——零值。`)
        sendJson(res, 200, {
          v: 1,
          ok: true,
          at: new Date().toISOString(),
          name,
          available: j.is_available === true,
          currency: String(info.currency ?? ''),
          totalBalance: String(info.total_balance ?? ''),
          grantedBalance: String(info.granted_balance ?? ''),
          toppedUpBalance: String(info.topped_up_balance ?? ''),
          source: 'deepseek /user/balance',
        })
        return true
      } catch (err) {
        if (ac.signal.aborted) {
          sendJson(res, 200, { v: 1, ok: false, at: new Date().toISOString(), name, error: `余额查询超时（${BALANCE_TIMEOUT_MS / 1000}s）——网络不可达或端点太慢（真话）。` })
        } else {
          sendJson(res, 200, { v: 1, ok: false, at: new Date().toISOString(), name, error: `余额查询失败：${String(err?.message ?? err).slice(0, 140)}（网络不可达——真话）。` })
        }
        return true
      } finally {
        clearTimeout(timer)
      }
    }

    return false
  }

  return { handle }
}
