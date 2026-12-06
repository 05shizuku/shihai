/**
 * shell/lib/channel-test.mjs —— 模型通道配置面的测试与健康件（R9 A线续作，docs/模型通道配置面-施工稿.md
 * §0 契约钉 M0-3/M0-5/M0-7 的共享实现；models-admin.mjs 与 web.mjs 两处消费，单实现不复制）。
 *
 *   ① minChannelTest({ ch, credentials, fetchImpl, timeoutMs }) —— M0-3「切换即测试」的最小请求：
 *   （边界注记 M2.5 复审：本件直连模型 API——**不走 budget 熔断闸、不落 usage.jsonl**（维护者手动
 *     触发量小；熔断闸覆盖的是 agent-loop 三处对话调用——见 budget.mjs 头注覆盖边界声明）。）
 *   ① minChannelTest({ ch, credentials, fetchImpl, timeoutMs }) —— M0-3「切换即测试」的最小请求：
 *      max_tokens 8 + 单条 user 消息，双适配器线格式照抄 model-channel.mjs（deepseek-account 走
 *      /v1/messages + x-dsh-auth-token；openai-completions 走 /chat/completions + Bearer）。
 *      只读凭证、只发一个请求——**不走 failover 链、不清凭、不碰熔断**（那是引擎的事，M0-8：
 *      配置面的测试不改变引擎状态）。零值：凭证头/值永不进返回与日志。
 *      可测性闸（记因）：api=deepseek-account 且 baseURL 缺时**不发请求**（调用侧有官方缺省端点，
 *      但测试面只测「配了什么」不做缺省端点猜想——测试环境的夹具通道没有 baseURL，猜缺省 =
 *      打真网，零真值纪律不许）。返回 {skipped:true, truth}。
 *   ② createHealthCache({ ttlMs, now }) —— M0-7 健康徽章的数据源：测试结果缓存 10 分钟有效，
 *      四态 view：ok（●通，附延迟）/ cooldown（◐冷却中——v1.5 M-5 key 池语义进引擎后才出现，
 *      v1 不产这个态，枚举先立）/ down（✗不可用，人话原因）/ untested（○未测——没测过或缓存
 *      过期都回到未测，不冒充健康）。同一壳进程内 server.mjs 建一份传给 mountWeb 与
 *      mountModelsAdmin 共享（换 key 的测试结果立刻反映到仪表盘徽章）。
 *   ③ appendAudit(shellDir, row) —— M0-5「审计一行」：<shellDir>/audit.jsonl 追加一行
 *      {at, action, channel, from, to}——记动作不记值（换 key 的 from/to 是 describe 档位
 *      「配了/缺」，不是值；换 model 的 from/to 是 model id）。写失败返回 false 出真话，
 *      **不炸已生效的操作**（记因：审计是记录面，为它回滚可用配置得不偿失；痕迹补在壳日志）。
 */

import { appendFileSync } from 'node:fs'
import { join } from 'node:path'

const TEST_TIMEOUT_MS = 15_000
const HEALTH_TTL_MS = 10 * 60 * 1000

/** HTTP 状态 → 稳定失败码（model-channel codeFromStatus 同族简化——测试面只需要人话分类）。 */
function codeFromStatus(status) {
  if (status === 401 || status === 403) return 'AUTH'
  if (status === 402) return 'QUOTA'
  if (status === 429) return 'RATE_LIMIT'
  if (status >= 500) return 'SERVER'
  return `HTTP_${status}`
}

/** 应答体里的真话（error.message 截 140——零密钥，头与凭证永不进错误）。 */
function bodyTruth(bodyText) {
  try {
    const j = JSON.parse(String(bodyText ?? ''))
    const m = j?.error?.message ?? j?.message ?? ''
    return String(m).slice(0, 140)
  } catch {
    return String(bodyText ?? '').slice(0, 140)
  }
}

/**
 * 最小连通性测试（M0-3）：max_tokens 8 单条消息。返回
 *   { ok:true, latencyMs, status } —— 通（2xx）
 *   { ok:false, code, status?, truth, latencyMs? } —— 败（人话原因，零值）
 *   { ok:false, skipped:true, truth } —— 没测（不可测形状：缺 baseURL / 凭证缺）
 */
export async function minChannelTest({ ch, credentials, fetchImpl = fetch, timeoutMs = TEST_TIMEOUT_MS } = {}) {
  const name = String(ch?.name ?? '')
  const cred = credentials?.channels?.[ch?.credential]
  if (!cred) {
    return { ok: false, skipped: true, code: 'NO_CRED', truth: `通道 ${name} 凭证缺——先补 key 再测（没发请求）。` }
  }
  const base = String(ch?.baseURL ?? '').replace(/\/+$/, '')
  const isDeepseek = ch?.api === 'deepseek-account'
  if (!base) {
    // 可测性闸（头注记因）：测试面不做缺省端点猜想——deepseek-account 调用侧的官方缺省不是「配的」。
    return { ok: false, skipped: true, code: 'UNTESTABLE', truth: `通道 ${name} 没有可测端点（baseURL 缺）——已保存，验证留给下一轮调用。` }
  }
  const url = isDeepseek ? `${base}${/\/v1$/.test(base) ? '/messages' : '/v1/messages'}` : `${base}/chat/completions`
  const headers = isDeepseek
    ? { 'content-type': 'application/json', 'x-dsh-auth-token': cred.value, 'anthropic-version': '2023-06-01' }
    : { 'content-type': 'application/json', authorization: `Bearer ${cred.value}` } // 头只上行——零回显零日志
  const body = isDeepseek
    ? { model: ch.model, max_tokens: 8, stream: false, messages: [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }] }
    : { model: ch.model, max_tokens: 8, stream: false, messages: [{ role: 'user', content: 'ping' }] }
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  const t0 = Date.now()
  try {
    const res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ac.signal })
    const text = await res.text().catch(() => '')
    const latencyMs = Date.now() - t0
    if (!res.ok) {
      return { ok: false, code: codeFromStatus(res.status), status: res.status, truth: bodyTruth(text) || `HTTP ${res.status}`, latencyMs }
    }
    return { ok: true, latencyMs, status: res.status }
  } catch (err) {
    if (ac.signal.aborted) return { ok: false, code: 'TIMEOUT', truth: `测试超时（${Math.round(timeoutMs / 1000)}s）——网络不可达或端点太慢。` }
    return { ok: false, code: 'TRANSPORT', truth: `测试请求失败：${String(err?.message ?? err).slice(0, 140)}（网络不可达）。` }
  } finally {
    clearTimeout(timer)
  }
}

/** M0-7 健康徽章数据源：测试结果缓存（10 分钟有效；过期回到「○未测」——不冒充健康）。 */
export function createHealthCache({ ttlMs = HEALTH_TTL_MS, now = () => Date.now() } = {}) {
  const map = new Map() // 通道名 → { at, result }
  const isoOf = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null)
  return {
    set(name, result) {
      if (!String(name ?? '').trim()) return
      map.set(String(name), { at: now(), result: result ?? null })
    },
    /** 命中 = {at, result}（10 分钟内）；过期/无记录 = null（调用方决定真发——M0-7 控频闸）。 */
    get(name) {
      const e = map.get(String(name ?? ''))
      return e && now() - e.at < ttlMs ? e : null
    },
    clear(name) {
      map.delete(String(name))
    },
    /** 四态视图（M0-7）：ok / cooldown（v1.5 预留，v1 不产）/ down / untested。 */
    view(ch) {
      const e = map.get(String(ch?.name ?? ''))
      if (!e) return { state: 'untested', at: null }
      if (now() - e.at >= ttlMs) return { state: 'untested', at: null } // 过期 = 回到未测（不冒充）
      const r = e.result
      if (r?.ok === true) return { state: 'ok', at: isoOf(e.at), latencyMs: r.latencyMs ?? null }
      if (r?.skipped) return { state: 'untested', at: isoOf(e.at), reason: String(r.truth ?? '') }
      return { state: 'down', at: isoOf(e.at), code: String(r?.code ?? ''), reason: String(r?.truth ?? '') }
    },
  }
}

/** M0-5 审计一行：<shellDir>/audit.jsonl 追加 {at, ...row}——记动作不记值；写失败返回 false（不炸操作）。 */
export function appendAudit(shellDir, row) {
  try {
    appendFileSync(join(String(shellDir), 'audit.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...row }) + '\n', 'utf8')
    return true
  } catch {
    return false
  }
}
