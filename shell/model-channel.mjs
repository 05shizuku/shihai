/**
 * shell/model-channel.mjs —— 模型通道（R6 批 A，施工稿 §3.2「模型通道」行 / §2.4 #18-22）。
 *
 * 双适配器（seam 泛化放弃——两适配器是全部分需求）：
 *   ① deepseek-account：Messages 协议（POST {baseURL}/v1/messages，内容块形状；
 *      `x-dsh-auth-token` 头无 Bearer——dsh-llm-deepseek README「账号凭据」原口径；
 *      baseURL 缺省 https://api.deepseek.com/anthropic，严格 /v1 段复用规则照抄）；
 *   ② openai-completions：POST {baseURL}/chat/completions + `Authorization: Bearer`（pi-ai 同款）。
 * 非流式（stream:false）——v1 图不进载荷（#16），422 流内兜底顺延（#22 记因）；SSE 应答也能解析
 * （兼容强制流式的网关，delta 拼装成同形结果）。
 *
 * retry 照抄 dsh-llm-retry normal mode：可重试码名单 EMPTY_RESPONSE/RATE_LIMIT/SERVER/TIMEOUT/
 * TRANSPORT，最多 5 次，退避 500ms→10s 带 10% 对称抖动；Retry-After 有效且 ≤maxDelay 用它，
 * 超上限 normal 语义 = 交给下游（failover 决定）。AUTH/QUOTA/INVALID_REQUEST 不重试直接交 failover。
 *
 * failover 收编 dsh-model-failover 确定性三件（README 行为细节）：
 *   ① 显式链 = config.channels 顺序（同一条不重复用）；② 跨回合熔断：切失败歇 breakerMinutes
 *   （providerRetryAfterMs 扩延，封顶 +30min）；全都歇着赌一把挑链首；③ 冷却回主：切走后
 *   cooldownMinutes 内一直用备选，到点自动回主；切到上限放弃时松开备选（active 清空，下回合从主路由出发）。
 * ignoreCodes（永不切换）：ABORTED / CONTEXT_WINDOW_EXCEEDED / INVALID_REQUEST / IMAGE_OFFLOAD_REQUIRED。
 *
 * 401 → 清凭 → outage 旗标（§0.6 / #19 / 十四⑥ 旗标位）：AUTH 时对该通道凭证调 clear()
 * （credentials.json 0600 重写去键）+ onOutage 回调置旗；链上还有活通道就接着走（她的回话优先），
 * 全死则抛 ChannelError(code='AUTH')，文案固定真话位（批 E 换文案）。
 * describe 语义：错误只带 code + HTTP 状态 + 应答里的 error.message 截 140 字——零密钥（§0.6）。
 *
 * R6 壳批 E 追记（断供钉，十四⑥）：全链失败（401/网络断/熔断全歇——非 IGNORE 族的
 * 最后失败）→ raiseOutage 置位 + onOutage 回调（server 落 outage.json 旗标，判定与行动分离）。
 * R8 复审四修（R8E-02）：「链上无活通道」的 ChannelError message 回归纯诊断语义（码+truth+断供
 * 成立说明）——固定真话字面与施工记号不再嵌入 message（它会被截 200 记账/进显示面，单轮三现）；
 * 字面只走 payload 与规则应答行（OUTAGE_FIXED_TEXT 文案单源仍在本文件，responder / agent-loop
 * 引用落；本文件内不再消费，导出保留勿删——payload 面在用）。outageActive() 供观测与演练钉。
 */

import { RETRY_DEFAULTS } from './config.mjs'
import { parseDsmlToolCalls, stripDsml } from './lib/dsml.mjs'

const REQUEST_TIMEOUT_MS = 120_000 // R8 实测：GLM 推理型模型对长 prompt（七段+OS+工具纪律）可超 60s——与 syncTimeoutMs 120s 对齐，避免「同步等得及、通道先掐」的错位（2026-12-01 壳首跑实测 60.1s 恰撞旧值）
const IGNORE_CODES = new Set(['ABORTED', 'CONTEXT_WINDOW_EXCEEDED', 'INVALID_REQUEST', 'IMAGE_OFFLOAD_REQUIRED'])
const BREAKER_EXTEND_CAP_MS = 30 * 60_000
/**
 * R9 A线 M-4（施工稿 §2.2 v1 / 契约钉 M0-6）：key 级限流（429→RATE_LIMIT / 402→QUOTA）走**专用短冷却**，
 * 与通道级熔断 breakerMinutes 彻底分开——限流不触发熔断（429 是「身份忙」不是「通道死」，五把 key
 * 的链位不该因一把被限流就歇 5 分钟）。时长 = §5 Q-M2 拍板 **B：尊重 Retry-After 头（缺省 90s）**——
 * 上游给的等待时间是最诚实的；封顶 30min 与 breaker extend cap 同族（防上游给疯值）。
 * 短冷却只管 key 级限流；真故障（5xx/超时/网络）仍走 breakerMinutes（§4 风险 6 的文档口径）。
 */
const RATE_LIMIT_COOLDOWN_MS = 90_000
const RATE_LIMIT_COOLDOWN_CAP_MS = 30 * 60_000

/**
 * 断供固定真话（R6 壳批 E 字面化——十四⑥①「固定真话」：不假装在、不静默、不拿旧话顶新问）。
 * 文案单源在本文件；responder / agent-loop 引用；改文案 = 改这里 + 同步 drill 钉（她的拍板落处）。
 */
export const OUTAGE_FIXED_TEXT = '服务暂时够不着。你这句我记下了，等恢复了补告你。'

export class ChannelError extends Error {
  constructor(message, code, info = {}) {
    super(message)
    this.name = 'ChannelError'
    this.code = code
    this.info = info
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/* ---------------- 应答归一 ---------------- */

/** Messages content 块 → {text, toolCalls}。 */
function fromMessagesContent(content) {
  const out = { text: '', toolCalls: [] }
  for (const b of Array.isArray(content) ? content : []) {
    if (b?.type === 'text' && typeof b.text === 'string') out.text += b.text
    else if (b?.type === 'tool_use') out.toolCalls.push({ id: String(b.id ?? ''), name: String(b.name ?? ''), args: b.input && typeof b.input === 'object' ? b.input : {} })
  }
  return out
}

/** SSE data: 行 → 事件数组（兼容强制流式的应答）。 */
function parseSse(text) {
  const events = []
  for (const line of String(text ?? '').split('\n')) {
    const t = line.trim()
    if (t.startsWith('data:')) {
      const payload = t.slice(5).trim()
      if (payload && payload !== '[DONE]') {
        try {
          events.push(JSON.parse(payload))
        } catch { /* 坏帧跳过——归一化层不假装没看见，但也不断在半个帧上 */ }
      }
    }
  }
  return events
}

/** 归一失败码（Messages 侧非 2xx → 稳定 code，README「失败与恢复」同族）。 */
function codeFromStatus(status, bodyText) {
  if (status === 401 || status === 403) return 'AUTH'
  if (status === 402) return 'QUOTA'
  if (status === 429) return 'RATE_LIMIT'
  if (status >= 500) return 'SERVER'
  if (status === 400 && /context|length|token/i.test(String(bodyText ?? '').slice(0, 400))) return 'CONTEXT_WINDOW_EXCEEDED'
  if (status === 400) return 'INVALID_REQUEST'
  return `HTTP_${status}`
}

/** 应答体里的真话（error.message 截 140；零密钥——头与凭证永不进错误）。 */
function bodyTruth(bodyText) {
  try {
    const j = JSON.parse(String(bodyText ?? ''))
    const m = j?.error?.message ?? j?.message ?? ''
    return String(m).slice(0, 140)
  } catch {
    return String(bodyText ?? '').slice(0, 140)
  }
}

/* ---------------- 适配器 ---------------- */

/**
 * deepseek-account（Messages 协议）。cred = {kind:'token', value}。
 * 返回 {ok, text, toolCalls, usage:{input,output}, stopReason} 或 {ok:false, code, truth, retryAfterMs?}。
 */
async function callMessages({ ch, cred, system, history, tools, signal, fetchImpl }) {
  let base = String(ch.baseURL ?? '').trim() || 'https://api.deepseek.com/anthropic'
  base = base.replace(/\/+$/, '')
  const path = /\/v1$/.test(base) ? '/messages' : '/v1/messages' // 末尾严格匹配的 /v1 段直接复用（README 原口径）
  const messages = history.map(rowToMessagesWire)
  const body = {
    model: ch.model,
    max_tokens: ch.maxTokens,
    stream: false,
    system: system || undefined,
    tools: tools.length ? tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) : undefined,
    messages,
  }
  let res
  try {
    res = await fetchImpl(`${base}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-dsh-auth-token': cred.value,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
      signal,
    })
  } catch (err) {
    if (signal?.aborted) return { ok: false, code: 'TIMEOUT', truth: '模型响应超时——H1 修：曾误标 ABORTED（重试/切key/切通道对超时全失效）' }
      // 2026-12-08 修（sub-71 A1）：上层取消 ≠ 超时——返回 ABORTED（IGNORE_CODES 成员，不切通道不烧 key）
      if (input?.signal?.aborted) return { ok: false, code: 'ABORTED', truth: '上层取消了这次调用（不是超时）——不切通道不烧 key。' }
    return { ok: false, code: signal?.aborted ? 'TIMEOUT' : 'TRANSPORT', truth: String(err?.message ?? err).slice(0, 140) }
  }
  const text = await res.text().catch(() => '')
  if (!res.ok) {
    return { ok: false, code: codeFromStatus(res.status, text), status: res.status, truth: bodyTruth(text), retryAfterMs: retryAfterOf(res) }
  }
  const ct = String(res.headers?.get?.('content-type') ?? '')
  if (ct.includes('text/event-stream')) {
    const { text: t2, toolCalls, usage } = sseMessagesToResult(parseSse(text))
    if (!t2 && !toolCalls.length) return { ok: false, code: 'EMPTY_RESPONSE', status: res.status, truth: '流式应答没有内容块' }
    return { ok: true, ...{ text: t2, toolCalls }, usage, stopReason: 'end_turn' }
  }
  let json
  try {
    json = JSON.parse(text)
  } catch {
    return { ok: false, code: 'EMPTY_RESPONSE', status: res.status, truth: '应答不是 JSON' }
  }
  const { text: t3, toolCalls } = fromMessagesContent(json?.content)
  if (!t3 && !toolCalls.length) return { ok: false, code: 'EMPTY_RESPONSE', status: res.status, truth: '应答没有内容块' }
  return {
    ok: true,
    text: t3,
    toolCalls,
    usage: { input: Number(json?.usage?.input_tokens) || 0, output: Number(json?.usage?.output_tokens) || 0 },
    stopReason: String(json?.stop_reason ?? ''),
  }
}

function rowToMessagesWire(row) {
  // R11 批 F：图片入上下文——user 行带 image:{media_type,base64} → Messages 图像块（Anthropic 形状）
  if (row.role === 'user') {
    const content = [{ type: 'text', text: String(row.content ?? '') }]
    if (row.image && row.image.base64) {
      content.push({ type: 'image', source: { type: 'base64', media_type: String(row.image.media_type ?? 'image/jpeg'), data: String(row.image.base64) } })
    }
    return { role: 'user', content }
  }
  if (row.role === 'assistant') {
    const content = []
    if (row.content) content.push({ type: 'text', text: String(row.content) })
    for (const tc of row.toolCalls ?? []) content.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.args })
    return { role: 'assistant', content }
  }
  if (row.role === 'tool_result') {
    const inner = [{ type: 'text', text: String(row.content ?? '') }]
    // R11 批 F：工具回执带图（look 截屏）→ tool_result 内容块加 image（Anthropic 形状）
    if (row.image && row.image.base64) {
      inner.push({ type: 'image', source: { type: 'base64', media_type: String(row.image.media_type ?? 'image/jpeg'), data: String(row.image.base64) } })
    }
    return { role: 'user', content: [{ type: 'tool_result', tool_use_id: row.toolCallId, content: inner }] }
  }
  return { role: 'user', content: [{ type: 'text', text: JSON.stringify(row) }] }
}

function sseMessagesToResult(events) {
  let text = ''
  const toolCalls = []
  const usage = { input: 0, output: 0 }
  const jsonBuf = new Map()
  for (const ev of events) {
    if (ev?.type === 'content_block_delta') {
      const d = ev.delta ?? {}
      if (d.type === 'text_delta' && typeof d.text === 'string') text += d.text
      else if (d.type === 'input_json_delta' && typeof d.partial_json === 'string') {
        const i = Number(ev.index ?? 0)
        jsonBuf.set(i, (jsonBuf.get(i) ?? '') + d.partial_json)
      }
    } else if (ev?.type === 'content_block_start' && ev.content_block?.type === 'tool_use') {
      toolCalls[Number(ev.index ?? toolCalls.length)] = { id: String(ev.content_block.id ?? ''), name: String(ev.content_block.name ?? ''), args: {} }
    } else if (ev?.type === 'message_delta' && ev.usage) {
      usage.output = Number(ev.usage.output_tokens) || usage.output
    } else if (ev?.type === 'message_start' && ev.message?.usage) {
      usage.input = Number(ev.message.usage.input_tokens) || usage.input
    }
  }
  for (const [i, s] of jsonBuf) {
    try {
      if (toolCalls[i]) toolCalls[i].args = JSON.parse(s || '{}')
    } catch {
      if (toolCalls[i]) toolCalls[i].args = {}
    }
  }
  return { text, toolCalls: toolCalls.filter(Boolean), usage }
}

/**
 * openai-completions（pi-ai 同款）。cred = {kind:'apiKey', value}。baseURL 必配。
 */
async function callOpenAi({ ch, cred, system, history, tools, signal, fetchImpl }) {
  const base = String(ch.baseURL ?? '').replace(/\/+$/, '')
  if (!base) return { ok: false, code: 'INVALID_REQUEST', truth: '通道缺 baseURL（openai-completions 必配）' }
  const messages = []
  if (system) messages.push({ role: 'system', content: system })
  for (const row of history) {
    // R11 批 F：图片入上下文——user 行带 image → OpenAI 视觉形状（data URL 的 image_url）
    if (row.role === 'user') {
      if (row.image && row.image.base64) {
        messages.push({
          role: 'user',
          content: [
            { type: 'text', text: String(row.content ?? '') },
            { type: 'image_url', image_url: { url: `data:${String(row.image.media_type ?? 'image/jpeg')};base64,${String(row.image.base64)}` } },
          ],
        })
      } else {
        messages.push({ role: 'user', content: String(row.content ?? '') })
      }
    }
    else if (row.role === 'assistant') {
      const m = { role: 'assistant', content: row.content ? String(row.content) : null }
      if (row.toolCalls?.length) {
        m.tool_calls = row.toolCalls.map((tc) => ({ id: tc.id, type: 'function', function: { name: tc.name, arguments: JSON.stringify(tc.args ?? {}) } }))
      }
      // R11 批 F（思考模式契约）：reasoning_content 原样回传——GLM/deepseek 思考模式多轮硬要求，
      // 缺失 = INVALID_REQUEST「must be passed back to the API」（她实测：上轮成功本轮炸）
      if (row.reasoning_content) m.reasoning_content = String(row.reasoning_content)
      messages.push(m)
    } else if (row.role === 'tool_result' || row.role === 'tool') { // 兼容 subloop 历史两种写法（旧 'tool' 落兜底变 user 的 bug 已修）
      messages.push({ role: 'tool', tool_call_id: row.toolCallId, content: String(row.content ?? '') })
      // R11 批 F：工具回执带图（look 截屏）→ OpenAI 的 tool 消息只收文本——图跟一条合成 user 图消息
      if (row.image && row.image.base64) {
        messages.push({ role: 'user', content: [{ type: 'image_url', image_url: { url: `data:${String(row.image.media_type ?? 'image/jpeg')};base64,${String(row.image.base64)}` } }] })
      }
    } else {
      messages.push({ role: 'user', content: JSON.stringify(row) })
    }
  }
  const body = {
    model: ch.model,
    max_tokens: ch.maxTokens,
    stream: false,
    messages,
    ...(tools.length ? { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })), tool_choice: 'auto' } : {}),
  }
  let res
  try {
    res = await fetchImpl(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cred.value}` },
      body: JSON.stringify(body),
      signal,
    })
  } catch (err) {
    if (signal?.aborted) return { ok: false, code: 'TIMEOUT', truth: '模型响应超时——H1 修：曾误标 ABORTED（重试/切key/切通道对超时全失效）' }
    return { ok: false, code: 'TRANSPORT', truth: String(err?.message ?? err).slice(0, 140) }
  }
  const text = await res.text().catch(() => '')
  if (!res.ok) {
    return { ok: false, code: codeFromStatus(res.status, text), status: res.status, truth: bodyTruth(text), retryAfterMs: retryAfterOf(res) }
  }
  const ct = String(res.headers?.get?.('content-type') ?? '')
  if (ct.includes('text/event-stream')) {
    let content = ''
    let reasoning = ''
    const toolCalls = []
    const usage = { input: 0, output: 0 }
    for (const ev of parseSse(text)) {
      const d = ev?.choices?.[0]?.delta
      if (typeof d?.content === 'string') content += d.content
      // R11 批 F（思考模式契约）：reasoning_content 提取——多轮时必须原样传回（GLM/deepseek 思考模式
      // 的 API 硬要求：缺失 = INVALID_REQUEST「must be passed back」）
      if (typeof d?.reasoning_content === 'string') reasoning += d.reasoning_content
      for (const tc of d?.tool_calls ?? []) {
        const i = Number(tc.index ?? 0)
        toolCalls[i] = toolCalls[i] ?? { id: '', name: '', args: '' }
        if (tc.id) toolCalls[i].id = tc.id
        if (tc.function?.name) toolCalls[i].name = tc.function.name
        if (typeof tc.function?.arguments === 'string') toolCalls[i].args += tc.function.arguments
      }
      if (ev?.usage) {
        usage.input = Number(ev.usage.prompt_tokens) || usage.input
        usage.output = Number(ev.usage.completion_tokens) || usage.output
      }
    }
    const norm = toolCalls.filter(Boolean).map((tc) => ({ id: tc.id, name: tc.name, args: safeJson(tc.args) }))
    if (!content && !norm.length) return { ok: false, code: 'EMPTY_RESPONSE', status: res.status, truth: '流式应答没有内容' }
    return { ok: true, text: content, toolCalls: norm, usage, stopReason: 'end_turn', ...(reasoning ? { reasoning } : {}) }
  }
  let json
  try {
    json = JSON.parse(text)
  } catch {
    return { ok: false, code: 'EMPTY_RESPONSE', status: res.status, truth: '应答不是 JSON' }
  }
  const msg = json?.choices?.[0]?.message
  let content = typeof msg?.content === 'string' ? msg.content : ''
  const reasoning = typeof msg?.reasoning_content === 'string' ? msg.reasoning_content : ''
  let toolCalls = (msg?.tool_calls ?? []).map((tc) => ({ id: String(tc.id ?? ''), name: String(tc.function?.name ?? ''), args: safeJson(tc.function?.arguments) }))
  // R11 批 F（GLM 工具格式兜底）：flash 模型偶发把工具调用写成 <|DSML|> 私有标记文本而不是
  // tool_calls 字段（她实测多次：act/look 意图漏成正文）——检测到就解析成真工具调用执行。
  // R11 批 F 二修（08:35 实测）：解析成败与剥离解耦——只要正文有 DSML 痕迹就剥（退化形态
  // 解析不出也不能漏进同伴可见文本：终道防线在 stripDsml 内）。
  const dsml = parseDsmlToolCalls(content)
  if (dsml?.length) {
    toolCalls = [...toolCalls, ...dsml]
  }
  if (content.includes('DSML')) {
    content = stripDsml(content)
  }
  if (!content && !toolCalls.length) return { ok: false, code: 'EMPTY_RESPONSE', status: res.status, truth: '应答没有内容' }
  return {
    ok: true,
    text: content,
    toolCalls,
    ...(reasoning ? { reasoning } : {}),
    usage: { input: Number(json?.usage?.prompt_tokens) || 0, output: Number(json?.usage?.completion_tokens) || 0 },
    stopReason: String(json?.choices?.[0]?.finish_reason ?? ''),
  }
}

function safeJson(s) {
  try {
    const v = JSON.parse(String(s ?? '') || '{}')
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {} // Messages 同款兜底：非法 JSON 工具参数发 {}，保留调用 id 与工具名（README 模型面口径）
  }
}

function retryAfterOf(res) {
  const ra = Number(res.headers?.get?.('retry-after'))
  if (Number.isFinite(ra) && ra > 0) return Math.round(ra * 1000)
  return undefined
}

/* ---------------- 通道（retry + failover + 清凭 + outage） ---------------- */

/**
 * createChannel({ cfg, credentials, log, onOutage, onRecover, fetchImpl, now })。
 *   · cfg.channels：显式链（顺序用，不重复用）；cfg.breakerMinutes/cooldownMinutes/maxSwitches。
 *   · onOutage(code, note) / onRecover()：outage 旗标回调（server 侧落 <shellDir>/outage.json）。
 * 返回 { call({system, history, tools}), snapshot() }。call 归一返回 {text, toolCalls, usage, channel, model}。
 */
export function createChannel({ cfg, credentials, log = () => {}, onOutage = null, onRecover = null, fetchImpl = fetch, now = () => Date.now(), sleepImpl = sleep } = {}) {
  const channels = cfg.channels
  const breakerUntil = new Map()
  const shortCooldownUntil = new Map() // M-4：429/402 key 级限流专用短冷却（与 breakerMinutes 分离）
  let active = null // { name, until } —— 冷却回主的备选驻留
  let outageOn = false

  /** 断供置位（R6 壳批 E）：全链失败才立竿——AUTH 已在逐通道处置里置过，这里幂等。 */
  function raiseOutage(code, note) {
    if (outageOn) return
    outageOn = true
    try {
      onOutage?.(code, note)
    } catch { /* 旗标回调出错不挡失败上抛 */ }
  }

  const primary = () => channels[0]

  function adapterOf(ch) {
    return ch.api === 'deepseek-account' ? callMessages : callOpenAi
  }

  /**
   * 失败记档（M-4 改形：入参从 retryAfterMs 升为 failure 对象——短冷却要认失败码）：
   *   · RATE_LIMIT / QUOTA（429/402）→ key 级专用短冷却（Retry-After 优先，缺省 90s，cap 30min）——
   *     **不进 breakerUntil**（限流不触发熔断，M0-6）。
   *   · 其余失败码（SERVER/TIMEOUT/TRANSPORT/AUTH/EMPTY_RESPONSE/HTTP_*…）→ 原通道级熔断
   *     breakerMinutes（+Retry-After 扩延封顶 30min）——真故障语义零改动（零回归）。
   */
  function restChannel(ch, failure) {
    const code = String(failure?.code ?? '')
    if (code === 'RATE_LIMIT' || code === 'QUOTA') {
      const ra = Math.min(Number(failure?.retryAfterMs) || 0, RATE_LIMIT_COOLDOWN_CAP_MS)
      shortCooldownUntil.set(ch.name, now() + (ra > 0 ? ra : RATE_LIMIT_COOLDOWN_MS))
      return
    }
    const base = Math.max(0, cfg.breakerMinutes) * 60_000
    const extend = Math.min(Number(failure?.retryAfterMs) || 0, BREAKER_EXTEND_CAP_MS)
    const until = now() + (base > 0 ? base + extend : extend)
    if (base > 0 || extend > 0) breakerUntil.set(ch.name, until)
  }

  /** 休息中 = 通道级熔断在身 或 key 级短冷却在身（候选序两样都躲——休息的通道不当候选）。 */
  const resting = (ch) => (breakerUntil.get(ch.name) ?? 0) > now() || (shortCooldownUntil.get(ch.name) ?? 0) > now()

  /** 候选序：冷却内的备选优先，其余按显式链顺序；全歇着 → 赌链首（README 原口径）。 */
  function candidateOrder() {
    const order = []
    if (active && now() < active.until) {
      const ac = channels.find((c) => c.name === active.name)
      if (ac) order.push(ac)
    }
    for (const ch of channels) if (!order.includes(ch)) order.push(ch)
    const live = order.filter((c) => !resting(c))
    if (live.length) return live
    return [order[0]] // 全都歇着——赌一把链首（端点可能自己好了）
  }

  /** 同模型重试（normal mode 照抄 dsh-llm-retry）。cred = 本把 key。返回 {ok:true,result} 或 {ok:false,failure}。 */
  async function attemptWithKey(ch, cred, input, deadlineMs = 0) {
    const adapter = adapterOf(ch)
    for (let attempt = 0; attempt <= RETRY_DEFAULTS.maxRetries; attempt++) {
      const ac = new AbortController()
            // deadlineMs（墙钟）：单次尝试上限 = min(120s, 距墙钟剩余)——长重试链不再无限越过子循环墙钟
      const remainMs = deadlineMs > 0 ? deadlineMs - Date.now() : REQUEST_TIMEOUT_MS
      const timeoutMs = Math.max(2_000, Math.min(REQUEST_TIMEOUT_MS, remainMs))
      const timer = setTimeout(() => ac.abort(), timeoutMs)
      let res
      try {
        res = await adapter({ ch, cred, ...input, signal: ac.signal, fetchImpl })
      } finally {
        clearTimeout(timer)
      }
      if (res.ok) return { ok: true, result: res }
      const failure = { code: res.code, status: res.status, truth: res.truth ?? '', retryAfterMs: res.retryAfterMs }
      const retryable = RETRY_DEFAULTS.retryableCodes.includes(failure.code)
      if (!retryable || attempt === RETRY_DEFAULTS.maxRetries) return { ok: false, failure }
      // 退避：Retry-After 有效且 ≤maxDelay 用它；否则 500ms→10s 带 10% 对称抖动（llm-retry localDelay 同构）。
      let delay
      if (failure.retryAfterMs !== undefined && failure.retryAfterMs > 0 && failure.retryAfterMs <= RETRY_DEFAULTS.maxDelayMs) {
        delay = failure.retryAfterMs
      } else {
        const exponent = Math.min(attempt, 1024)
        const exponential = Math.min(RETRY_DEFAULTS.initialDelayMs * 2 ** exponent, RETRY_DEFAULTS.maxDelayMs)
        const jitter = 1 - RETRY_DEFAULTS.jitterRatio + 2 * RETRY_DEFAULTS.jitterRatio * Math.random()
        delay = Math.min(exponential * jitter, RETRY_DEFAULTS.maxDelayMs)
      }
      log(`模型重试（${ch.name}/${ch.model}）：${failure.code}${failure.status ? ` HTTP ${failure.status}` : ''}，第 ${attempt + 1} 次，等 ${Math.round(delay)}ms——真话：${failure.truth}`)
      await sleepImpl(delay)
    }
    return { ok: false, failure: { code: 'EMPTY_RESPONSE', truth: '重试循环意外退出' } }
  }

  /* ---------------- R11 批 F（维护者「备用 api：当前 key 报错自动切备选 1，再挂切备选 2」）----------------
   * 通道可带 keyPool（备选凭证名数组，config.json 落盘）——key 级故障切换：这把挂了换同通道下一把
   *（同 api 同模型，切了接着跑她的回话），池尽才走既有通道级 failover。粘性起点：上次成功的把位
   * 记在 keyCursor（内存，重启归位）——死 key 不再每次垫背。 */
  const keyCursor = new Map() // channel → 上次成功的 key 位

  /** 同模型重试 + key 池切换。返回 {ok:true,result} 或 {ok:false,failure}。
   *  R11 批 F 三修（22:56 实测 + 维护者点破「key 也不可能故障，200 都回来了」）：
   *  key 池只对 key 级故障轮换（AUTH/QUOTA/RATE_LIMIT——换把 key 真有用的）；
   *  端点/模型级故障（EMPTY_RESPONSE/SERVER/TIMEOUT/TRANSPORT——200 都回来了，
   *  认证通过，key 是好的）**立即跳出池循环**走通道级 failover——换端点才是对症药，
   *  对着病端点烧完 6 把好 key 只会把游标推歪。 */
  // R13-E2（2026-12-13，工程审查包 A4）：EMPTY_RESPONSE 移出 key 级集合——本函数头注与
  // :488 注释都明说它是端点/模型级故障（200 都回来了，key 无责），留在集合里会让空响应
  // 烧完整 key 池。同通道瞬时抖动由 RETRY_CODES 的重试兜，池级轮换只留 AUTH/QUOTA/RATE_LIMIT。
  const KEY_LEVEL_CODES = new Set(['AUTH', 'QUOTA', 'RATE_LIMIT'])
  async function attemptWithRetry(ch, input, deadlineMs = 0) {
    const pool = [ch.credential, ...(Array.isArray(ch.keyPool) ? ch.keyPool.filter((k) => typeof k === 'string' && k) : [])]
    const start = Math.min(keyCursor.get(ch.name) || 0, pool.length - 1)
    let lastFailure = null
    let lastCredentialRef = null // R13-E2（A5）：实际失败的 key 引用——清凭清它，不清通道主凭据
    const authFailedRefs = new Set() // R13-E2（A5）：本池内所有 AUTH 失败的引用——401 的全清，QUOTA/RATE_LIMIT 的不清
    for (let off = 0; off < pool.length; off++) {
      const ki = (start + off) % pool.length
      const cred = credentials.channels[pool[ki]]
      if (!cred) {
        lastFailure = { code: 'AUTH', truth: `通道 ${ch.name} 第 ${ki + 1} 把 key（${pool[ki]}）不在 credentials——跳过。` }
        lastCredentialRef = pool[ki]
        authFailedRefs.add(pool[ki])
        continue
      }
      const r = await attemptWithKey(ch, cred, input, deadlineMs)
      if (r.ok) {
        keyCursor.set(ch.name, ki)
        return r
      }
      lastFailure = r.failure
      lastCredentialRef = pool[ki]
      if (String(r.failure?.code ?? '') === 'AUTH') authFailedRefs.add(pool[ki])
      if (!KEY_LEVEL_CODES.has(String(r.failure?.code ?? ''))) {
        log(`key 池跳过（${ch.name}）：${r.failure?.code} 是端点/模型级故障（key 无责，HTTP 200 都回来了）——不烧好 key，直接通道级 failover`)
        break
      }
      if (off < pool.length - 1) log(`key 切换（${ch.name}）：第 ${ki + 1} 把失败（${r.failure.code}）——切同通道下一把（共 ${pool.length} 把）`)
    }
    if (lastFailure && KEY_LEVEL_CODES.has(String(lastFailure.code ?? ''))) keyCursor.delete(ch.name)
    return {
      ok: false,
      failure: lastFailure ?? { code: 'AUTH', truth: `通道 ${ch.name} 的凭证缺（清凭后未补）——describe：缺。` },
      // R13-E2（A5）：失败对象携带实际失败的凭据引用与作用域——上层清凭清它们（本池亲历
      // 401 的每一把），多 key 池不再清错对象；RATE_LIMIT/QUOTA 的 key 不在清凭之列。
      credentialRef: lastCredentialRef,
      authFailedRefs: [...authFailedRefs],
      scope: lastFailure && KEY_LEVEL_CODES.has(String(lastFailure.code ?? '')) ? 'credential' : 'endpoint',
    }
  }

  /**
   * 一轮模型调用（retry→failover）。input = { system, history, tools }。
   * 归一返回 { text, toolCalls, usage, channel, model, latencyMs }。
   * 失败抛 ChannelError（code/truth 零密钥）。
   */
  async function call(input) {
    const t0 = now()
    let switched = 0
    let lastFailure = null
    const tried = new Set()
    // R11 册级模型：input.prefer（册绑定的通道名）→ 提到候选序最前；该通道挂了照走全局链
    // failover。册偏好调用**不更新全局 failover 记忆**（active 不动——某本书的选择不该把
    // 全局链首拽走）；breaker/短冷却照旧全局生效（死通道对所有人都算死）。
    const preferName = String(input?.prefer ?? '').trim()
    const preferCh = preferName ? channels.find((c) => c.name === preferName) : null
    const preferLive = Boolean(preferCh && !resting(preferCh))
    let order = candidateOrder()
    if (preferLive) order = [preferCh, ...order.filter((c) => c !== preferCh)]
    for (const ch of order) {
      while (true) {
        if (tried.has(ch.name)) break
        tried.add(ch.name)
        const r = await attemptWithRetry(ch, input, Number(input?.deadlineMs) || 0)
        if (r.ok) {
          if (outageOn) {
            // R13-E2（A7）：恢复回调成功后才清内存旗——若反过来「先清旗再回调」，回调落盘失败时内存与
            // 磁盘状态分叉（进程重启后断供旗还立着）。失败保留旗标，下一次成功调用继续补偿。
            try {
              onRecover?.()
              outageOn = false
              log('模型通道恢复：恢复状态已落盘。')
            } catch (err) {
              log(`模型通道恢复回调失败（回话不受影响，旗标保留待下次补偿）：${String(err?.message ?? err).slice(0, 160)}`)
            }
          }
          if (preferLive) {
            // 册偏好调用：不动全局 failover 记忆（这本书的选择不是全链的意见）
          } else if (ch.name !== primary().name) {
            active = { name: ch.name, until: now() + Math.max(0, cfg.cooldownMinutes) * 60_000 }
            log(`failover：本轮起用备选 ${ch.name}（冷却 ${cfg.cooldownMinutes} 分钟，到点自动回主）`)
          } else {
            active = null
          }
          return {
            text: r.result.text,
            toolCalls: r.result.toolCalls,
            ...(r.result.reasoning ? { reasoning: r.result.reasoning } : {}),
            usage: r.result.usage,
            stopReason: r.result.stopReason,
            channel: ch.name,
            model: ch.model,
            latencyMs: now() - t0,
          }
        }
        lastFailure = r.failure
        if (IGNORE_CODES.has(r.failure.code)) {
          // H2 修：自伤型失败（请求太大/形状病）换模型救不了——不记熔断不切，原样上抛（此前 restChannel 先执行，健康通道被上 5 分钟熔断）
          throw new ChannelError(`模型调用失败（${r.failure.code}）：${r.failure.truth}`, r.failure.code, { channel: ch.name })
        }
        restChannel(ch, r.failure)
        // 401 → 清凭 → outage 旗标（§0.6 / #19）：AUTH 且凭证还在时清一次，真话出声。
        // R13-E2（A5）：清的是**本池亲历 AUTH 失败的每一把**（r.authFailedRefs，key 池第 N 把也准）
        // ——旧实现固定清 ch.credential，多 key 池场景会清错对象（好 key 被清、坏 key 留任）。
        // 触发看「池里是否发生过 AUTH」（最终失败码可能是 RATE_LIMIT，但 c1 的 401 是事实）；
        // RATE_LIMIT/QUOTA 本身不在清凭之列（额度/限流换 key 或等窗口，凭据没坏）。
        const failedRefs = (Array.isArray(r.authFailedRefs) && r.authFailedRefs.length ? r.authFailedRefs : (r.failure.code === 'AUTH' ? [r.credentialRef ?? ch.credential] : [])).filter(Boolean)
        if (failedRefs.length && ch.api === 'deepseek-account') {
          for (const ref of failedRefs) {
            if (credentials.clear(ref)) log(`通道 ${ch.name} HTTP 401：凭据 ${ref} 已清（credentials.json 去键，0600）——describe：缺。`)
          }
          if (r.failure.code === 'AUTH') {
            outageOn = true
            try {
              onOutage?.('AUTH', `通道 ${ch.name} 凭证失效（401）——清凭完成，等补凭证。`)
            } catch { /* 旗标回调出错不挡清凭 */ }
          }
        } else if (failedRefs.length) {
          for (const ref of failedRefs) {
            if (credentials.clear(ref)) log(`通道 ${ch.name} HTTP 401/403：凭据 ${ref} 已清——describe：缺。`)
          }
        }
        switched++
        if (switched > cfg.maxSwitches) {
          active = null // 切到上限放弃：松开备选，下回合从主路由重新出发（README 原口径）
          log(`failover：切到上限（${cfg.maxSwitches}）放弃——备选松开，下回合从主路由重新出发`)
          raiseOutage(r.failure.code, `链上全失败（切到上限 ${cfg.maxSwitches}，最后失败 ${r.failure.code}）——断供成立，等探活恢复（R6 壳批 E）。`)
          throw new ChannelError(`模型调用失败（failover 上限）：最后失败 ${r.failure.code}：${r.failure.truth}`, r.failure.code, { channel: ch.name })
        }
        log(`failover：${ch.name} 失败（${r.failure.code}${r.failure.status ? `，HTTP ${r.failure.status}` : ''}），切下一条`)
        break // 换下一个候选
      }
    }
    // R6 壳批 E：全链失败 → 断供置位（旗标由 server 落盘）。
    // R8 复审四修（R8E-02）：message 纯诊断语义（码+truth+「断供成立，壳走规则应答，恢复后补告」）——
    // 固定真话字面与「R6 壳批 E」施工记号不进 message（message 会被 loop 截 200 记 system/note 行、
    // 再经 /hook/qq 与 Web 响应扩散；字面单轮三现，超 200 还截半）。字面只走两处正身：
    // payload（OUTAGE_FIXED_TEXT）与规则应答 assistant 行（responder 落，channel:'rule-responder'）。
    raiseOutage(lastFailure?.code ?? 'UNKNOWN', `链上无活通道（最后失败 ${lastFailure?.code ?? 'UNKNOWN'}）——断供成立，等探活恢复。`)
    throw new ChannelError(
      `模型调用失败（链上无活通道）：最后失败 ${lastFailure?.code ?? 'UNKNOWN'}：${lastFailure?.truth ?? ''}——断供成立，壳走规则应答，恢复后补告。`,
      lastFailure?.code ?? 'UNKNOWN',
      {},
    )
  }

  /** /status 观测面：describe 语义（配没配、歇没歇）——零值。M-4 增量：key 短冷却单独亮（观察面）。 */
  function snapshot() {
    return channels.map((ch) => ({
      name: ch.name,
      api: ch.api,
      model: ch.model,
      credential: ch.credential,
      hasCredential: Boolean(credentials.channels[ch.credential]),
      breakerResting: (breakerUntil.get(ch.name) ?? 0) > now(),
      breakerLeftMs: Math.max(0, (breakerUntil.get(ch.name) ?? 0) - now()),
      keyCooldownResting: (shortCooldownUntil.get(ch.name) ?? 0) > now(), // M-4：429/402 短冷却（限流，非熔断）
      keyCooldownLeftMs: Math.max(0, (shortCooldownUntil.get(ch.name) ?? 0) - now()),
      isActiveBackup: Boolean(active && active.name === ch.name && now() < active.until),
    }))
  }

  return { call, snapshot, outageActive: () => outageOn }
}
