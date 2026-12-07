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
 *   credentials.json 写面（R8 壳批 D 延伸增量）→ credentials.set() ← shell/web.mjs POST /web/credentials
 *   （页上填 key 保存；写盘 merge + 内存热生效，见 set() 头注；TODO-DEPLOY-ACL：Windows ACL 收紧留部署日）。
 *   credentialRef（R8 壳模型管理增量）→ 本文件 sanitizeConfig 通道清洗（校验非空字符串）+
 *   loadShellConfig（fail-closed 校验走「yaml refs → 本地」优先级）+ shell/lib/dsh-credentials.mjs
 *   （yaml 只读解析器 + 动态凭证对象）+ shell/models-admin.mjs（/web/channels 面的来源列与写回）。
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { atomicWriteJson, readJsonSafe } from '../dsh-remember/lib/store.js'
import { createDshRefsReader, createDynamicCredentials } from './lib/dsh-credentials.mjs' // R8 壳模型管理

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
export const TOOL_RECEIPT_MAX_BYTES = 32_768 // 2026-12-07 修：16KB 曾让一次 readFile 只见半文件（sub-48「读到 43%」帮凶）——32KB + spill 兜底
/** 同步应答制回话上限（§2.1 注：默认 120s，可配）。 */
export const SYNC_TIMEOUT_MS = 120_000
/** failover 常数（dsh-model-failover README 同名键同默认：breaker 5 / cooldown 10 / maxSwitches 8）。 */
export const FAILOVER_DEFAULTS = { breakerMinutes: 5, cooldownMinutes: 10, maxSwitches: 8 }
export const BUDGET_DEFAULTS = { enabled: true, dailyEnabled: false, dailyTokenLimit: 25_000_000, warnPct: 80, maxTurnTokens: 2_000_000 } // M2.5 双维熔断闸（CNY 维度预留）+ M-B-1 单轮闸（双定义由 equality 钉锁同值；400k=量测修正——她单轮实测 144k，80k 拍脑袋缺省曾误伤日常）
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
  const known = ['v', 'port', 'transport', 'urgeStatePath', 'lampWindowStart', 'lampWindowEnd', 'channels', 'compaction', 'images', 'actEnabled', 'toolTimeoutMs', 'toolReceiptMaxBytes', 'syncTimeoutMs', 'breakerMinutes', 'cooldownMinutes', 'maxSwitches', 'proactive', 'budget']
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
    // R8 壳模型管理：credentialRef = DSH refs 键名（.credentials.yaml refs 节）。
    // 校验：给了这个键就必须是非空字符串（空串/非字符串 = 配置写坏，宁拒启不带病——同族口径）。
    const hasRefKey = c.credentialRef !== undefined && c.credentialRef !== null
    const credentialRef = String(c.credentialRef ?? '').trim()
    if (hasRefKey && (!credentialRef || typeof c.credentialRef !== 'string')) {
      throw new Error(
        `config 通道 ${name} 的 credentialRef 不合法（给了就必须是非空 refs 名）——配置驱动路径宁拒启不带病（R6A-001/002 教训）。`,
      )
    }
    channels.push({
      name,
      api,
      model: String(c.model ?? '').trim() || (api === 'deepseek-account' ? 'deepseek-flash' : ''),
      baseURL: String(c.baseURL ?? '').trim(),
      // credential 缺省回落：显式 credential → credentialRef（ref 名即凭证键名——动态凭证按它对上
      // yaml refs）→ name。无 ref 通道形状与旧版逐字节同（零回归）。
      credential: String(c.credential ?? '').trim() || credentialRef || name,
      ...(credentialRef ? { credentialRef } : {}),
      // R11 批 F（key 池）：备选凭证名数组随盘加载（channelRow 投影 + model-channel 的 key 级
      // 故障切换都吃它——白名单漏了它 = 盘上有、内存无、投影空的三层断链最后一环）。
      ...(Array.isArray(c.keyPool) && c.keyPool.length ? { keyPool: c.keyPool.map(String).filter(Boolean) } : {}),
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
    // R11：灯窗透传（parseUrge 时段双保险的配置口——web /web/urge 与 urge-hook 消费；垃圾值由
    // reach.js lampWindowMinutes 回退安全默认，这里原样透传不做时刻校验）
    lampWindowStart: String(src.lampWindowStart ?? '').trim(),
    lampWindowEnd: String(src.lampWindowEnd ?? '').trim(),
    channels,
    compaction: {
      thresholdRatio: Math.min(0.99, Math.max(0.1, num(comp.thresholdRatio, COMPACTION_DEFAULTS.thresholdRatio))),
      keepTail: Math.max(2, Math.floor(num(comp.keepTail, COMPACTION_DEFAULTS.keepTail))),
    },
    // R11 批 F：图片入上下文（维护者拍板「一两张可以」）——上下文最多携带的图片张数（1~4，缺省 2；
    // 预算按 1100 tok/张计入水位）。图源：QQ 桥 photos + 壳 photos（[图:…] 占位解析，server 接线）。
    images: { maxInContext: Math.max(1, Math.min(4, Math.floor(num(src.images && typeof src.images === 'object' ? src.images.maxInContext : 2, 2)))) },
    // M2.5 双维熔断闸（吸收《DSH可执行任务书》§3.1.1）：单日全局 token 硬上限（usage.jsonl
    // 当日 usageIn+usageOut 求和为真源）；80% 预警一次、100% 硬熔断锁新调用，跨日自动解锁。
    // CNY 维度缺价格表——配置位预留（dailyBudgetCny）不造假闸。enabled 缺省开（安全带本位）。
    budget: (() => {
      const b = src.budget && typeof src.budget === 'object' && !Array.isArray(src.budget) ? src.budget : {}
      return {
        enabled: b.enabled !== false,
        // M-B 单日总闸开关（维护者 2026-12-06 拍板：缺省不启用——她与群友的真实协作量大，等量测数据再定阈值）
        dailyEnabled: b.dailyEnabled === true,
        dailyTokenLimit: Math.max(100_000, Math.floor(num(b.dailyTokenLimit, BUDGET_DEFAULTS.dailyTokenLimit))),
        dailyBudgetCny: Math.max(0, num(b.dailyBudgetCny, 0)), // v1 预留：价格表落地前不参与判定
        warnPct: Math.min(100, Math.max(1, Math.floor(num(b.warnPct, BUDGET_DEFAULTS.warnPct)))),
        // M-B-1 单轮硬闸（任务书单任务维度）：20k 下限 / 5M 上限；缺省 2M=维护者拍板（群友图纸/长文档场景——纯防失控不防工作）
        maxTurnTokens: Math.min(5_000_000, Math.max(20_000, Math.floor(num(b.maxTurnTokens, BUDGET_DEFAULTS.maxTurnTokens)))),
      }
    })(),
    // R11 批 F 二批：act 工具总闸（她的手——鼠标键盘；缺省开，维护者点名的能力；false=她只能看不能动）
    actEnabled: src.actEnabled !== false,
    toolTimeoutMs: Math.max(1000, num(src.toolTimeoutMs, TOOL_TIMEOUT_MS)),
    toolReceiptMaxBytes: Math.max(1024, num(src.toolReceiptMaxBytes, TOOL_RECEIPT_MAX_BYTES)),
    syncTimeoutMs: Math.max(1000, num(src.syncTimeoutMs, SYNC_TIMEOUT_MS)),
    breakerMinutes: Math.max(0, num(src.breakerMinutes, FAILOVER_DEFAULTS.breakerMinutes)),
    cooldownMinutes: Math.max(0, num(src.cooldownMinutes, FAILOVER_DEFAULTS.cooldownMinutes)),
    maxSwitches: Math.max(1, Math.floor(num(src.maxSwitches, FAILOVER_DEFAULTS.maxSwitches))),
    // R12 批 B（主动性重构·阶段 B 观察模式）：proactive 配置——缺省全关（缺配置=关闭，坏值=安全
    // 回落，设计书 §13）。deliveryEnabled 阶段 B **写死 false**（delivery 模块不存在——任何配置都
    // 开不出来，评审约束 B 的配置面形状）；groupEnabled 默认关（§7 群聊主动默认关闭）。
    proactive: (() => {
      const pro = src.proactive && typeof src.proactive === 'object' && !Array.isArray(src.proactive) ? src.proactive : {}
      const win = pro.allowedWindow && typeof pro.allowedWindow === 'object' ? pro.allowedWindow : {}
      return {
        enabled: pro.enabled === true, // 缺省 false——不点名就不构造
        mode: pro.mode === 'limited' ? 'limited' : 'observe', // 非 limited 一律 observe（未知值安全回落）
        deliveryEnabled: false, // 阶段 B 写死（零外发硬验收的配置面形状）
        groupEnabled: false, // 群主动默认关
        allowedWindow: { start: String(win.start ?? '07:30').trim() || '07:30', end: String(win.end ?? '23:30').trim() || '23:30' },
        dailySendLimit: Math.max(1, Math.floor(num(pro.dailySendLimit, 1))),
        minIntervalHours: Math.max(1, Math.floor(num(pro.minIntervalHours, 12))),
        maxPendingPerTarget: Math.max(1, Math.floor(num(pro.maxPendingPerTarget, 3))),
        requireConcreteReason: pro.requireConcreteReason !== false,
        pauseOnLiveConversation: pro.pauseOnLiveConversation !== false,
        scanIntervalMs: Math.max(60_000, Math.floor(num(pro.scanIntervalMs, 600_000))),
        observeWindowMinutes: Math.max(5, Math.floor(num(pro.observeWindowMinutes, 240))),
      }
    })(),
    _notes: notes,
  }
}

/**
 * 凭证读取（fail-closed，§0.6）。返回 { file, channels, describe, clear, set }：
 *   · 任何一层失败 → 抛 CredentialsError，message 只含层位与文件名，零值。
 *   · describe(key) → '配了' | '缺'（describe 语义：报配没配，永不报值——dsh-credentials-local 先例）。
 *   · clear(key)：401 清凭（§0.6/#19）——重写凭证文件去掉该键（原子写 0600），返回是否清了。
 *   · set(key, value)：R8 壳批 D 延伸——Web 页「模型密钥」区的落点（配置键消费点：
 *     shell/web.mjs POST /web/credentials）。见方法头注。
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
    /**
     * 凭证写入（R8 壳批 D 延伸：维护者点名的「配置 key 的地方」——页上填 key 保存，不用手改
     * credentials.json）。口径：
     *   · **重读现文件 → merge → atomicWriteJson(0600)**：别处追写的键（别的壳实例/手工改）不被本进程
     *     启动时的旧快照覆盖（clear() 同族风险，这里正面避免）。
     *   · **写盘成功后才动内存**；内存账（channels + parsed）与盘对齐——已加载的通道对象不必重建：
     *     model-channel.mjs:370 每次调用都现取 `credentials.channels[ch.credential]`，所以内存更新
     *     即**热生效**（下一步模型调用用新值，不用重启壳、不用重建 channel）。盘写失败则抛、内存不动
     *     （内存与盘不一致 = 假热生效，宁失败不撒谎）。
     *   · 同键整条替换为 {apiKey}：读取侧 token 优先（见上），两个字段并存会让旧 token 复活。
     *   · 隐私：只回键名；错误文案零值（长度档位由调用方钳域，值永不进日志/回执）。
     *   · Windows 权限：atomicWriteJson 用 mode 0600 打开临时文件再 rename —— POSIX 位在 Windows 上只
     *     决定只读位，真正管用是 ACL，而 ACL 随 <shellDir> 继承：**不放松**（不新增 principal、不放宽
     *     既有 ACE），与 clear() / web-token.json 写盘同一条既有口径。收紧到单账户
     *     （icacls /inheritance:r /grant:r）留部署日——见 TODO-DEPLOY-ACL。
     */
    set(key, value) {
      const k = String(key ?? '').trim()
      const v = typeof value === 'string' ? value.trim() : ''
      if (!k) throw new CredentialsError('凭证键为空——不写（通道名必给）。')
      if (!v) throw new CredentialsError('凭证值为空——空值等于没配，不写（不假装配了）。')
      let next = { v: 1, channels: {} }
      try {
        const rawNow = readFileSync(file, 'utf8')
        const parsedNow = JSON.parse(rawNow.charCodeAt(0) === 0xfeff ? rawNow.slice(1) : rawNow) // BOM 剥离同读取侧
        if (parsedNow && typeof parsedNow === 'object' && !Array.isArray(parsedNow)) {
          next = parsedNow
          if (!next.channels || typeof next.channels !== 'object' || Array.isArray(next.channels)) next.channels = {}
        }
      } catch { /* 盘上此刻读不出/不在：以本次写入重建结构（壳启动时已验过文件在，这里是补写路径） */ }
      next.channels[k] = { apiKey: v }
      if (!next.v) next.v = 1
      atomicWriteJson(file, next, 0o600)
      // 内存账对齐（clear() 后续写盘用的是 parsed 快照——不换掉它会把别处追写的键写丢）
      channels[k] = { kind: 'apiKey', value: v }
      parsed.v = next.v
      parsed.channels = next.channels
      return { key: k, kind: 'apiKey' }
    },
  }
}

/**
 * 壳启动的配置+凭证一次取齐（server.mjs 启动序第 2/3 步）。通道点名凭证缺 → 拒启打真话。
 * R8 壳模型管理：解析优先级 credentialRef（yaml refs）→ credentials.json 本地条目 → 缺 fail-closed；
 * 唯一放行形态 = 无 ref 且 credential 缺省回落 name 的 openai-completions 通道（「还没配 key」合法，
 * 页面工作流不停半途；deepseek 命根与 ref 点名照旧拒启）——见循环内注释。
 * 返回的 credentials 是**动态凭证对象**（shell/lib/dsh-credentials.mjs）——model-channel:370 的
 * 现取语义不变（形状同旧 loadCredentials 返回），值按优先级现算；refs 一并返回（观测面/测试用）。
 */
export function loadShellConfig(home) {
  const shellDir = shellHome(home)
  const cfg = sanitizeConfig(readJsonSafe(join(shellDir, 'config.json'), {}))
  const local = loadCredentials(shellDir)
  const refsPath = join(home, '.credentials.yaml')
  const refs = createDshRefsReader({ path: refsPath })
  for (const ch of cfg.channels) {
    if (ch.credentialRef && refs.get(ch.credentialRef)) continue // 第 1 优先级：yaml refs 配了
    if (local.channels[ch.credential]) continue // 第 2 优先级：本地条目在（ref 缺时的兜底/纯本地通道）
    // 「还没配 key」的合法形态放行（R8 壳模型管理口径，钉：dsh-credentials.test ⑦）：无 ref 且
    // credential 缺省回落 name 的 openai-completions 通道——页面工作流（加通道 → 页上后补 key /
    // 401 清凭后重启）不停在半途；运行面由 describe「缺」真话 + model-channel:372 调用 AUTH
    // fail-closed 管住，不假装配了。其余点名形态 = 配置点名了不存在的凭证键 → 宁拒启不带病
    //（§0.6；config.test / e2e 验收钉原样）：credentialRef 指名两源皆缺（dsh-credentials ⑥）；
    // deepseek-account 命根通道键缺（无 baseURL 兜底、token 只住 credentials.json——e2e 拒启钉）；
    // openai 通道显式 credential ≠ name 而键缺（手写 config 点错键名，同 G1 族）。
    if (ch.api !== 'deepseek-account' && !ch.credentialRef && ch.credential === ch.name) continue
    const via = ch.credentialRef
      ? `yaml refs（${refsPath}）的 ${ch.credentialRef} 缺${refs.lastError ? `（读不出：${refs.lastError}）` : ''}，且`
      : ''
    throw new CredentialsError(
      `通道 ${ch.name}（credential=${ch.credential}${ch.credentialRef ? `，credentialRef=${ch.credentialRef}` : ''}）的凭证缺——${via}${local.file} 里也没有这个键。没有凭证的壳不启动（§0.6）。`,
    )
  }
  const credentials = createDynamicCredentials({ local, refs, channels: cfg.channels })
  return { cfg, credentials, refs, local, shellDir }
}


