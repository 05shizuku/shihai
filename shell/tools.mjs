/**
 * shell/tools.mjs —— 工具面（R6 批 A，施工稿 §3.2「工具面」行 / §0.7 契约 7-8 / §2.5 #23-24）。
 *
 * 壳工具层 = 12741 客户端：九工具 schema 逐字住在 tools-specs.mjs（程序化抽取副本 + 机械对拍钉）；
 * execute 转译照 dsh-remember/index.js svcExecutes 同款（service 模式的 HTTP 转译先例）：
 *   · 回执剥 v:1 信封不剥包裹（§0.8：包裹在回执 note 里，原样进上下文——壳不写第二套包裹/剥标签）；
 *   · HTTP 层错误应答（401/503/404/500，{ok:false,error} 无 note）改走 fallback 形状装 note 真话
 *     （R4A-001 同款）；传不到服务 = transportError 真话（不假装成功）。
 *   · enabled 前置不做本地闸：壳没有账本配置的双份（单一事实源）——关账回执由服务侧给
 *     （server.mjs 同文案「账本现在是关着的…」，逐字继承）；scopeOk 不进壳（壳无工作区概念，
 *     §2.2 #13；范围外的挡下在壳 = 工具名不在九件里 → REJECTS 族逐字同文案，见下）。
 *   · recall 按 §0.3 显式传 audience（受众判定与召回过滤同源——壳每一轮带 scene）。
 *
 * 挡下同文案（P0② 契约 8 继承）：OUT_OF_SCOPE_NOTE + REJECTS 形状表逐字自 index.js 注册壳
 * （:805-838）复制；模型点了九件之外的工具名 → 兜底形状 + 同文案 + 拒绝日志出声。
 * 被挡调用不进会话账内容段（说明书 L124：被挡轮次不挂内容段——tool 行照记，note 即全文）。
 *
 * 超时与截断（#23/#15）：单调用 toolTimeoutMs（默认 30s）；回执超 toolReceiptMaxBytes（默认
 * 16KB）→ 截断 + 全文落 spill/<hash>.txt + note 留指针（形状合规——id/note 字段保留）。
 */

import { toolSpecs, toJsonSchema } from './tools-specs.mjs'

/* ---------------- 挡下同文案（index.js:805-838 逐字副本；钉在 test/tools.test.mjs） ---------------- */

const OUT_OF_SCOPE_NOTE = '这条会话不在允许读写账本的目录里（设置里的 targetRoot／allowRoots）。'
const REJECTS = {
  memory_list: () => ({ ok: false, summary: '', items: [], note: OUT_OF_SCOPE_NOTE }),
  emotion_state: () => ({
    ok: false,
    dominant: '',
    label: '',
    level: 0,
    levels: {},
    coefficients: {},
    items: [],
    note: OUT_OF_SCOPE_NOTE,
  }),
  emotion_tune: () => ({ ok: false, id: '', emotion: '', from: 0, to: 0, note: OUT_OF_SCOPE_NOTE }),
  vikarma: () => ({ ok: false, id: '', note: OUT_OF_SCOPE_NOTE }),
  narrate: () => ({ ok: false, id: '', note: OUT_OF_SCOPE_NOTE }),
  transform: () => ({ ok: false, id: '', note: OUT_OF_SCOPE_NOTE }),
}
/** 兜底形状（index.js:835 同款）：REJECTS 表外的工具名（含九件之外的一切）都走这里。 */
const rejectFallback = () => ({ ok: false, id: '', items: [], note: OUT_OF_SCOPE_NOTE })

/* ---------------- HTTP 面（index.js svcJson 逐字同构：真话不假装成功） ---------------- */

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/** HTTP 面（X-Shihai-Token）。返回 { status, json } 或 { transportError }（真话）。 */
async function svcJson(serviceUrl, token, path, { method = 'GET', query, body, signal } = {}) {
  const url = new URL(String(serviceUrl).replace(/\/+$/, '') + path)
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v))
  }
  try {
    const res = await fetch(url, {
      method,
      headers: {
        'x-shihai-token': token,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    })
    let json = null
    try {
      json = await res.json()
    } catch {
      json = null
    }
    return { status: res.status, json }
  } catch (err) {
    return { transportError: String(err?.message ?? err).slice(0, 160) }
  }
}

/* ---------------- 回执渲染（index.js receiptOf 逐字同构：适配层只剥信封不决策；§0.1） ---------------- */

const SVC_FALLBACKS = {
  memory_list: () => ({ ok: false, summary: '', items: [], note: '' }),
  emotion_state: () => ({
    ok: false,
    dominant: '',
    label: '',
    level: 0,
    levels: {},
    coefficients: {},
    items: [],
    note: '',
  }),
  emotion_tune: () => ({ ok: false, id: '', emotion: '', from: 0, to: 0, note: '' }),
  recall: () => ({ ok: false, items: [], note: '' }),
}
function receiptOf(key, got) {
  const fallback = SVC_FALLBACKS[key] ?? (() => ({ ok: false, id: '', note: '' }))
  if (got && got.transportError) return { ...fallback(), note: `识海服务连不上：${got.transportError}` }
  if (got && got.json && isObj(got.json)) {
    const receipt = { ...got.json }
    delete receipt.v // HTTP 信封留给服务面；工具回执与 inline 逐字同形（§0.1）
    // R4A-001：HTTP 层错误应答（401 坏 token/503 让位/404/500，形状 {ok:false,error} 且无 note）
    // 不是命令层回执——剥 v 后缺 note 等必填字段。改走 fallback 形状，把服务的真话装进 note；
    // 命令层自己的 ok:false+note 原样过。
    if (receipt.ok === false && typeof receipt.error === 'string' && !('note' in receipt)) {
      return { ...fallback(), note: `识海服务拒了这一手（HTTP ${got.status ?? '?'}）：${receipt.error.slice(0, 140)}` }
    }
    return receipt
  }
  return { ...fallback(), note: `识海服务应答认不出（HTTP ${got?.status ?? '?'}）` }
}

/* ---------------- 工具面工厂 ---------------- */

/**
 * createTools({ serviceUrl, token, spill, toolTimeoutMs, toolReceiptMaxBytes, log })。
 *   · serviceUrl/token：识海服务（12741 面）的地址与 token（token 从 <home>/.dsh-remember/
 *     service-token.json 读得——由调用方传入，壳不复制凭证）。
 *   · spill(text) → 指针名（sessions.mjs 的 spill 留证）。
 * 返回 { listTools(), runTool(name, args, ctx) }。listTools 给模型的 schema 面
 * （name/description/parameters——编译后 JSON schema，逐字同源）；runTool 执行 + 截断。
 */
export function createTools({ serviceUrl, token, spill = null, toolTimeoutMs = 30_000, toolReceiptMaxBytes = 16_384, log = () => {} } = {}) {
  if (!serviceUrl || !token) throw new Error('tools：serviceUrl / token 缺——壳工具面只当 12741 客户端（§0.4）。')
  const executes = {
    async remember(args, ctx) {
      const got = await svcJson(serviceUrl, token, '/remember', {
        method: 'POST',
        body: { cwd: '', sessionId: ctx?.sessionId ?? '', ...args },
      })
      return receiptOf('remember', got)
    },
    async recall(args, ctx) {
      // §0.3：受众显式传参——壳每一轮带 scene，recall 的过滤同源吃这个 audience。
      const query = {
        q: args?.query,
        limit: args?.limit,
        kind: args?.kind,
        group: args?.group,
        full: args?.full === undefined ? undefined : args?.full ? 'true' : 'false',
        deep: args?.deep === undefined ? undefined : args?.deep ? 'true' : 'false',
        include_sealed: args?.include_sealed === undefined ? undefined : args?.include_sealed ? 'true' : 'false',
        audience: ctx?.audience ?? undefined,
      }
      const got = await svcJson(serviceUrl, token, '/recall', { query })
      return receiptOf('recall', got)
    },
    async forget(args, ctx) {
      const got = await svcJson(serviceUrl, token, '/forget', {
        method: 'POST',
        body: { cwd: '', sessionId: ctx?.sessionId ?? '', ...args },
      })
      return receiptOf('forget', got)
    },
    async memory_list(args, ctx) {
      const got = await svcJson(serviceUrl, token, '/memory_list', { query: {} })
      return receiptOf('memory_list', got)
    },
    async emotion_state(args) {
      const got = await svcJson(serviceUrl, token, '/emotion_state', { query: { limit: args?.limit } })
      return receiptOf('emotion_state', got)
    },
    async emotion_tune(args) {
      const got = await svcJson(serviceUrl, token, '/emotion_tune', { method: 'POST', body: { ...args } })
      return receiptOf('emotion_tune', got)
    },
    async vikarma(args, ctx) {
      const got = await svcJson(serviceUrl, token, '/vikarma', {
        method: 'POST',
        body: { cwd: '', sessionId: ctx?.sessionId ?? '', ...args },
      })
      return receiptOf('vikarma', got)
    },
    async narrate(args, ctx) {
      const got = await svcJson(serviceUrl, token, '/narrate', {
        method: 'POST',
        body: { cwd: '', sessionId: ctx?.sessionId ?? '', ...args },
      })
      return receiptOf('narrate', got)
    },
    async transform(args, ctx) {
      const got = await svcJson(serviceUrl, token, '/transform', {
        method: 'POST',
        body: { cwd: '', sessionId: ctx?.sessionId ?? '', ...args },
      })
      return receiptOf('transform', got)
    },
  }

  const specs = toolSpecs(executes)
  const byName = new Map(specs.map((s) => [s.name, s]))

  /** 给模型面的九件 schema（name/description/parameters/output；execute 不出去）。 */
  function listTools() {
    return specs.map((s) => ({ name: s.name, description: s.description, parameters: s.parameters, output: s.output?.schema ?? s.output }))
  }

  /** 回执超长截断（#15）：全文落 spill，上下文留指针；形状合规（id/note 保留）。 */
  function clampReceipt(name, receipt) {
    try {
      const body = JSON.stringify(receipt)
      if (body.length <= toolReceiptMaxBytes) return receipt
      const pointer = spill ? spill(body) : ''
      const cut = body.slice(0, toolReceiptMaxBytes)
      const shaped = { ...receipt }
      if (typeof shaped.note === 'string') shaped.note = `${shaped.note}（回执超长已截断，全文留证 ${pointer || '（spill 不可用）'}）`
      else shaped.note = `回执超长已截断，全文留证 ${pointer || '（spill 不可用）'}`
      shaped.truncated = true
      shaped._raw_head = cut
      log(`工具 ${name} 回执超长（${body.length}B > ${toolReceiptMaxBytes}B）：截断留证 ${pointer}`)
      return shaped
    } catch {
      return receipt
    }
  }

  /**
   * 执行一个工具调用。九件之外的名字 → REJECTS 兜底 + 拒绝日志出声（挡下同文案，§0.7 契约 7）。
   * 超时 → fallback 形状 + 真话 note（不挂起整轮）。
   */
  async function runTool(name, args, ctx = {}) {
    const spec = byName.get(String(name ?? ''))
    if (!spec) {
      log(`拒绝了一次范围外的调用：${String(name).slice(0, 40)}（壳工具面只有识海九件——§0.7 契约 7）`)
      return rejectFallback()
    }
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), Math.max(1000, toolTimeoutMs))
    try {
      const receipt = await spec.execute(args ?? {}, ctx)
      return clampReceipt(spec.name, receipt)
    } catch (err) {
      const fallback = SVC_FALLBACKS[spec.name] ?? (() => ({ ok: false, id: '', note: '' }))
      const aborted = ac.signal.aborted
      return { ...fallback(), note: `${aborted ? `工具调用超时（${toolTimeoutMs}ms）` : '工具执行出错'}：${String(err?.message ?? err).slice(0, 140)}` }
    } finally {
      clearTimeout(timer)
    }
  }

  return { listTools, runTool, names: () => specs.map((s) => s.name), OUT_OF_SCOPE_NOTE }
}

export { OUT_OF_SCOPE_NOTE, REJECTS, rejectFallback, toJsonSchema }
