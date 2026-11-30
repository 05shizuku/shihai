/**
 * shell/config.mjs —— 壳的配置与凭证（R6 批 A，施工稿 §3.2「配置 + 凭证」行）。
 *
 * 家目录解析：SHIHAI_HOME ?? DSH_HOME ?? ~/.dsh（口径同 service/server.mjs resolveShihaiHome——
 * 「给骨架不给家」，本文件复制该 12 行而不是 import service 壳：壳不背在役服务壳的模块图）。
 * 壳自己的一切数据住 <home>/shihai-shell/（§0.4：壳不当账本的第二个持有者）。
 *
 * 配置 = <home>/shihai-shell/config.json（缺省全量内建，文件可选，键缺省逐项回落）；
 * 凭证 = <home>/shihai-shell/credentials.json（0600，**fail-closed**）：
 *   · 文件不在 / 读不出 / 解析不了 / 配置通道点名的凭证键不在 → 壳拒启，打真话（§0.6：
 *     没有凭证的壳不启动）。测试用夹具写入临时 home。
 *   · describe 语义：错误只说「配没配、哪一层」，永不报值（日志/回执/错误零密钥，§0.6）。
 *   · 识海服务 token 不住这里——直接读 <home>/.dsh-remember/service-token.json
 *     （dsh-remember/index.js tokenFromFile 同款：token 文件本来就 0600，不复制第二份）。
 *
 * 隐私：本文件与一切壳代码不写真值；示例结构见 shell/README 注记（凭证形态写结构不写值）。
 * R6A-001/002 教训（施工稿 §七 8）：每个配置键的消费点在本头注列全——
 *   port → shell/server.mjs 监听；channels[] → model-channel.mjs（api/model/baseURL/credential/
 *   contextWindow/maxTokens 全消费）；compaction.thresholdRatio/keepTail → agent-loop.mjs +
 *   sessions.mjs；toolTimeoutMs/toolReceiptMaxBytes → tools.mjs；syncTimeoutMs → server.mjs +
 *   agent-loop.mjs；breakerMinutes/cooldownMinutes/maxSwitches → model-channel.mjs；
 *   transport/urgeStatePath → 批 C 消费（本批只存不用，生效面=批 C 接线）。
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { atomicWriteJson, readJsonSafe } from '../dsh-remember/lib/store.js'

/** 壳默认端口（壳-施工稿 §3.1 新立约定，档位：约定）。 */
export const SHELL_DEFAULT_PORT = 12742

/** 会话账/凭证/配置/留证的家（§0.4：壳数据分柜住这里，绝不进 .dsh-remember）。 */
export function shellHome(home) {
  return join(home, 'shihai-shell')
}

/** 家目录解析：SHIHAI_HOME ?? DSH_HOME ?? ~/.dsh（口径同 service/server.mjs:92）。 */
export function resolveShihaiHome(env = process.env) {
  const fromShihai = String(env.SHIHAI_HOME ?? '').trim()
  if (fromShihai) return fromShihai
  const fromDsh = String(env.DSH_HOME ?? '').trim()
  if (fromDsh) return fromDsh
  return join(homedir(), '.dsh')
}

/** v1 压缩常数（施工稿 §2.3 #14/§0.10：保尾 20 条=约定档位；水位 0.8=compaction-basic 同族阈值）。 */
export const COMPACTION_DEFAULTS = { thresholdRatio: 0.8, keepTail: 20 }
/** 工具单调用超时（#23：v1 常量 30s，识海工具全是快操作）。 */
export const TOOL_TIMEOUT_MS = 30_000
/** 工具回执超长截断线（#15：v1 常量 16KB，超长全文落 spill/，上下文留指针）。 */
export const TOOL_RECEIPT_MAX_BYTES = 16_384
/** 同步应答制回话上限（§2.1 注：默认 120s，可配）。 */
export const SYNC_TIMEOUT_MS = 120_000
/** failover 常数（dsh-model-failover README 同名键同默认：breaker 5 / cooldown 10 / maxSwitches 8）。 */
export const FAILOVER_DEFAULTS = { breakerMinutes: 5, cooldownMinutes: 10, maxSwitches: 8 }
/** retry 常数（dsh-llm-retry normal mode 照抄：可重试名单 / 最多 5 次 / 500ms→10s / 10% 对称抖动）。 */
export const RETRY_DEFAULTS = {
  retryableCodes: ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'],
  maxRetries: 5,
  initialDelayMs: 500,
  maxDelayMs: 10_000,
  jitterRatio: 0.1,
}

const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback)

/** 通道缺省表：deepseek-account 主力（openai-completions 备份由 config 显式加——凭证键名进 config，值进 credentials）。 */
function defaultChannels() {
  return [
    {
      name: 'deepseek-account',
      api: 'deepseek-account',
      model: 'deepseek-flash',
      credential: 'deepseek-account',
      contextWindow: 1_000_000,
      maxTokens: 256_000,
    },
  ]
}

/** 配置清洗：未知键忽略（真话进 note），数值键钳域；通道结构不合法 → 报错拒启（宁拒启不带病，R6A-001/002 教训）。 */
export function sanitizeConfig(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const notes = []
  const known = ['v', 'port', 'transport', 'urgeStatePath', 'channels', 'compaction', 'toolTimeoutMs', 'toolReceiptMaxBytes', 'syncTimeoutMs', 'breakerMinutes', 'cooldownMinutes', 'maxSwitches']
  const ignored = Object.keys(src).filter((k) => !known.includes(k))
  if (ignored.length) notes.push(`config 未认得的键（忽略）：${ignored.join('、')}`)
  const comp = src.compaction && typeof src.compaction === 'object' ? src.compaction : {}
  const channelsIn = Array.isArray(src.channels) ? src.channels : defaultChannels()
  const channels = []
  for (const ch of channelsIn) {
    const c = ch && typeof ch === 'object' ? ch : {}
    const name = String(c.name ?? '').trim()
    const api = String(c.api ?? '').trim()
    if (!name || (api !== 'deepseek-account' && api !== 'openai-completions')) {
      throw new Error(
        `config 通道不合法（name=${name ? '有' : '缺'}，api=${api || '缺'}，只认 deepseek-account / openai-completions）——配置驱动路径宁拒启不带病（R6A-001/002 教训）。`,
      )
    }
    channels.push({
      name,
      api,
      model: String(c.model ?? '').trim() || (api === 'deepseek-account' ? 'deepseek-flash' : ''),
      baseURL: String(c.baseURL ?? '').trim(),
      credential: String(c.credential ?? '').trim() || name,
      contextWindow: num(c.contextWindow, api === 'deepseek-account' ? 1_000_000 : 128_000),
      maxTokens: num(c.maxTokens, api === 'deepseek-account' ? 256_000 : 8_192),
    })
  }
  if (!channels.length) throw new Error('config 通道表为空——没有模型通道的壳不启动。')
  return {
    v: 1,
    port: Math.max(0, Math.min(65535, num(src.port, SHELL_DEFAULT_PORT))),
    transport: String(src.transport ?? 'dsh').trim() || 'dsh', // 批 C 消费（桥 transport 指向），本批只存
    urgeStatePath: String(src.urgeStatePath ?? '').trim(), // 批 C 消费（urge 灯钩子），本批只存
    channels,
    compaction: {
      thresholdRatio: Math.min(0.99, Math.max(0.1, num(comp.thresholdRatio, COMPACTION_DEFAULTS.thresholdRatio))),
      keepTail: Math.max(2, Math.floor(num(comp.keepTail, COMPACTION_DEFAULTS.keepTail))),
    },
    toolTimeoutMs: Math.max(1000, num(src.toolTimeoutMs, TOOL_TIMEOUT_MS)),
    toolReceiptMaxBytes: Math.max(1024, num(src.toolReceiptMaxBytes, TOOL_RECEIPT_MAX_BYTES)),
    syncTimeoutMs: Math.max(1000, num(src.syncTimeoutMs, SYNC_TIMEOUT_MS)),
    breakerMinutes: Math.max(0, num(src.breakerMinutes, FAILOVER_DEFAULTS.breakerMinutes)),
    cooldownMinutes: Math.max(0, num(src.cooldownMinutes, FAILOVER_DEFAULTS.cooldownMinutes)),
    maxSwitches: Math.max(1, Math.floor(num(src.maxSwitches, FAILOVER_DEFAULTS.maxSwitches))),
    _notes: notes,
  }
}

/**
 * 凭证读取（fail-closed，§0.6）。返回 { file, channels, describe, clear }：
 *   · 任何一层失败 → 抛 CredentialsError，message 只含层位与文件名，零值。
 *   · describe(key) → '配了' | '缺'（describe 语义：报配没配，永不报值——dsh-credentials-local 先例）。
 *   · clear(key)：401 清凭（§0.6/#19）——重写凭证文件去掉该键（原子写 0600），返回是否清了。
 */
export class CredentialsError extends Error {}

export function loadCredentials(shellDir) {
  const file = join(shellDir, 'credentials.json')
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    throw new CredentialsError(
      `凭证读不出（${file}，0600）——没有凭证的壳不启动（§0.6 fail-closed）。` +
        `结构：{"v":1,"channels":{"<凭证键>":{"token":"…"或"apiKey":"…"}}}；凭证手工放入，不进仓。`,
    )
  }
  let parsed
  try {
    parsed = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw) // BOM 剥离（R1A-12 / R1B-03 家族教训收编）
  } catch {
    throw new CredentialsError(`凭证解析不了（${file}）——不是合法 JSON。没有凭证的壳不启动（§0.6）。`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !parsed.channels || typeof parsed.channels !== 'object') {
    throw new CredentialsError(`凭证结构不对（${file}）——缺 channels 对象。没有凭证的壳不启动（§0.6）。`)
  }
  const channels = {}
  for (const [key, val] of Object.entries(parsed.channels)) {
    if (!val || typeof val !== 'object') continue
    const token = typeof val.token === 'string' ? val.token.trim() : ''
    const apiKey = typeof val.apiKey === 'string' ? val.apiKey.trim() : ''
    if (token) channels[key] = { kind: 'token', value: token }
    else if (apiKey) channels[key] = { kind: 'apiKey', value: apiKey }
  }
  return {
    file,
    channels,
    describe: (key) => (channels[key] ? '配了' : '缺'),
    clear(key) {
      if (!channels[key]) return false
      delete channels[key]
      try {
        delete parsed.channels[key]
      } catch { /* parsed.channels 已验过是对象 */ }
      atomicWriteJson(file, parsed, 0o600)
      return true
    },
  }
}

/** 壳启动的配置+凭证一次取齐（server.mjs 启动序第 2/3 步）。通道点名凭证缺 → 拒启打真话。 */
export function loadShellConfig(home) {
  const shellDir = shellHome(home)
  const cfg = sanitizeConfig(readJsonSafe(join(shellDir, 'config.json'), {}))
  const credentials = loadCredentials(shellDir)
  for (const ch of cfg.channels) {
    if (!credentials.channels[ch.credential]) {
      throw new CredentialsError(
        `通道 ${ch.name}（credential=${ch.credential}）的凭证缺——${credentials.file} 里没有这个键。没有凭证的壳不启动（§0.6）。`,
      )
    }
  }
  return { cfg, credentials, shellDir }
}
