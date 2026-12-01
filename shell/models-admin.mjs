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
 *     GET https://api.deepseek.com/user/balance（用该通道凭证 Bearer 上行，头零回显零日志）——
 *     OpenAI 兼容通道（nvidia 等）没有此端点 → 真话 ok:false，卡片显示「—」。
 *   · alias 人话层（§2.3）：config.json 通道行 +alias 字段，写面唯一 = POST /web/channels 显式
 *     alias（改即覆盖 / 空串即清，≤64 字）。盘上单一事实：sanitizeConfig（config.mjs）不认得
 *     alias，重启后内存通道对象不带它——mount 时从盘播种 aliasByName，每次写盘按它回注序列化
 *     （设主力/改 model 的写回都不洗 alias，重启存活）；引擎与 model-channel 不读（显示层字段，
 *     链上无语义，零消费面扩散）。
 *   · 大 key 同源（§2.2 v1 口径，对齐复核）：credentialRef 通道面板标「同源：.credentials.yaml」
 *     + DSH 侧轮换指路；本地通道标「本地」——服务端 sourceOf 既有语义零改（dsh-refs:名|本地|缺）。
 */

import { join } from 'node:path'
import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { atomicWriteJson, readJsonSafe } from '../dsh-remember/lib/store.js'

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
/** M-6：deepseek 官方余额端点（只对接这一个；OpenAI 兼容通道没有余额面，卡片显「—」）。 */
const DEEPSEEK_BALANCE_URL = 'https://api.deepseek.com/user/balance'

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

const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback)

/** 通道行的对外投影（零值：没有 key 字段；source/status 是名字与配没配，不是值）。 */
function channelRow(ch, credentials, idx) {
  return {
    name: String(ch.name ?? ''),
    api: String(ch.api ?? ''),
    model: String(ch.model ?? ''),
    baseURL: String(ch.baseURL ?? ''),
    contextWindow: ch.contextWindow ?? 0,
    maxTokens: ch.maxTokens ?? 0,
    credential: String(ch.credential ?? ''),
    credentialRef: String(ch.credentialRef ?? ''),
    source: credentials.sourceOf(ch.credential), // 'dsh-refs:<NAME>' | '本地' | '缺'
    status: credentials.describe(ch.credential), // '配了' | '缺'
    isPrimary: idx === 0, // ★主力 = 显式链链首（model-channel candidateOrder 的主路由）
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
  return {
    channel: {
      name,
      api,
      model,
      baseURL,
      credential,
      ...(credentialRef ? { credentialRef } : {}),
      contextWindow,
      maxTokens,
    },
  }
}

/** 盘上通道表序列化形状（sanitize 全字段显式；credentialRef 非空才带——旧消费点零感知）。 */
function channelsForDisk(channels) {
  return channels.map((ch) => ({
    name: ch.name,
    api: ch.api,
    model: ch.model,
    baseURL: ch.baseURL ?? '',
    credential: ch.credential,
    ...(ch.credentialRef ? { credentialRef: ch.credentialRef } : {}),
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
 * mountModelsAdmin({ shellDir, cfg, credentials, configPath, log, authed, fetchImpl }) → { handle }。
 *   · cfg.channels 必须是 createChannel 捕获的**同一数组引用**（server.mjs 只传一份）——原地变异即热生效。
 *   · authed(req)：web.mjs mountWeb 暴露的同一条闸（web-token，cookie/X-Shihai-Token）。
 *   · handle 返回 true = 本模块已应答；false = 不是模型管理的路（调用方继续走后续路由 / 404）。
 */
export function mountModelsAdmin({ shellDir, cfg, credentials, configPath, log = () => {}, authed = () => false, fetchImpl = fetch } = {}) {
  const faceReady = () => Boolean(cfg && credentials && Array.isArray(cfg.channels) && typeof credentials.sourceOf === 'function' && typeof credentials.describe === 'function')
  if (faceReady()) {
    log(`模型管理挂载（R8 壳模型管理）：GET /web/channels + POST /web/channels/primary|models|channels（通道 ${cfg.channels.length} 条，写回 ${configPath}；热生效=cfg.channels 原地变异——零重启）。`)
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
    if (!['/web/channels', '/web/channels/primary', '/web/channels/models'].includes(path)) return false
    if (!faceReady()) {
      sendJson(res, 503, { ok: false, error: '模型管理未接线（cfg/credentials 不在）——面板暂停，壳其余照役（fail closed）' })
      return true
    }
    if (!authed(req)) {
      if (method !== 'GET') log('模型管理：未带令牌的写入请求被拒（401）——零值（不记请求体）。')
      sendJson(res, 401, { ok: false, error: '令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 shihai_shell_token）' })
      return true
    }

    // ---- GET /web/channels：通道列表（describe/source/主力标记——零值）----
    if (method === 'GET' && path === '/web/channels') {
      sendJson(res, 200, {
        v: 1,
        ok: true,
        at: new Date().toISOString(),
        hot: true, // 原地变异即热生效——页面文案的唯一事实源（照 /web/credentials 先例）
        restartRequired: false,
        primary: cfg.channels[0]?.name ?? '',
        channels: cfg.channels.map((ch, i) => channelRow(ch, credentials, i)),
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
      const ordered = [picked, ...cfg.channels.filter((c) => c.name !== name)]
      try {
        writeConfig(configPath, channelsForDisk(ordered)) // 盘上成功才动内存（credentials.set() 先例）
      } catch (err) {
        log(`模型管理：主力写回失败（${String(err?.message ?? err).slice(0, 120)}）——内存未动（不撒谎的热生效）。`)
        sendJson(res, 500, { ok: false, error: `config 写回失败，主力未切：${String(err?.message ?? err).slice(0, 200)}` })
        return true
      }
      reorderInPlace(cfg.channels, ordered) // 同一数组引用原地重排——下一轮 candidateOrder 即新主
      log(`模型管理：主力切到 ${name}（config 写回 + 原地重排热生效；链：${cfg.channels.map((c) => c.name).join('、')}）。`)
      sendJson(res, 200, {
        v: 1,
        ok: true,
        at: new Date().toISOString(),
        primary: name,
        hot: true,
        restartRequired: false,
        note: '已设为主力（热生效）——下一轮模型调用即从新主力出发；冷却中的备选到点回新主。',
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
      const existing = existingName ? cfg.channels.find((c) => c.name === existingName) : null
      const checked = sanitizeChannelInput(input, existing)
      if (checked.error) {
        sendJson(res, 400, { ok: false, error: checked.error })
        return true
      }
      const ch = checked.channel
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
          sendJson(res, 500, { ok: false, error: `凭证写入失败（credentials.json 未动 config）：${String(err?.message ?? err).slice(0, 200)}` })
          return true
        }
      }
      // ② config 写回（副本序列化）——盘上成功才动内存。
      const nextList = existing
        ? cfg.channels.map((c) => (c === existing ? ch : c))
        : [...cfg.channels, ch]
      try {
        writeConfig(configPath, channelsForDisk(nextList))
      } catch (err) {
        log(`模型管理：通道 ${ch.name} config 写回失败（${String(err?.message ?? err).slice(0, 120)}）——${apiKey ? '凭证已存（闲置键无害），' : ''}内存未动。`)
        sendJson(res, 500, { ok: false, error: `config 写回失败，通道未生效：${String(err?.message ?? err).slice(0, 200)}` })
        return true
      }
      // ③ 原地变异（同一数组引用）：改 = 同位替换对象；加 = push。
      if (existing) {
        const i = cfg.channels.indexOf(existing)
        if (i >= 0) cfg.channels[i] = ch
      } else {
        cfg.channels.push(ch)
      }
      log(`模型管理：通道 ${ch.name} 已${existing ? '更新' : '加入'}（api=${ch.api}/model=${ch.model}${ch.credentialRef ? `/credentialRef=${ch.credentialRef}` : '/本地凭证'}；热生效——原地${existing ? '替换' : '追加'}，下一轮调用即见）。`)
      sendJson(res, 200, {
        v: 1,
        ok: true,
        at: new Date().toISOString(),
        channel: channelRow(ch, credentials, cfg.channels.indexOf(ch)),
        hot: true,
        restartRequired: false,
        note: `通道已${existing ? '更新' : '加入'}（热生效）——下一轮模型调用即按新形状走。`,
      })
      return true
    }

    return false
  }

  return { handle }
}
