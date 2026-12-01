/**
 * shell/web.mjs —— Web 聊天页路由挂载（R6 壳批 D，施工稿 §3.2「Web 聊天页」行 / §五批 D）。
 *
 * 职责（批 D 三件的服务侧两件）：
 *   · 页面托管：GET / 与 /web 托管 shell/web/index.html（单文件原生 JS 零依赖零构建）。
 *     鉴权形状照识海服务 /ui 先例（service/server.mjs 同款）：?token= 验签 → 派发会话 cookie
 *     → 出页面；无 token / 错 token → 401 真话页。token 文件 = <shellDir>/web-token.json
 *     （0600；首启生成、重启复用、删掉即轮换——service-token.json 同款语义）。
 *   · 册尾回放：GET /web/session 读会话账尾部（**每次直接读盘**——刷新不失史钉的根：
 *     盘上是唯一事实，重启/别处追写的行照样回放；坏行计数如实返回，不假装没看见）。
 *
 * 鉴权细节（照先例 + 一处刻意不同）：
 *   · cookie 名 = `shihai_shell_token`，**与服务侧 `shihai_token` 刻意不同名**——cookie 不隔离
 *     端口（RFC 6265），同主机 12741/12742 同名 cookie 会互相踩（谁后派发谁顶掉谁）。
 *   · 数据面认 X-Shihai-Token 头或本壳 cookie；页面认 URL token（与服务 /ui 同形）。
 *     鉴权组件（web-token）建不出 → 503 fail-closed（页面与数据面都拒，壳其余路由照役——
 *     QQ 回话不陪葬；服务侧同族语义：鉴权组件不可用 → 503 拒绝服务）。
 *   · tokenMatches = service/server.mjs 同款常数时间比较（复制不 import——壳不背服务模块图，
 *     config.mjs 家目录解析同款先例）。
 *
 * 显示面纪律（核对结论，§0.8 / P0② 契约 6 / philosophy）：
 *   · 聊天页是**她的对话面**（同伴在页上说话，她在账上应话）；包裹（trust 护甲）是模型上下文
 *     出口的护甲（§0.8：包裹在回执 note 里原样进上下文），受众是模型不是同伴——设置页/星图
 *     「同伴仪表盘不包裹」的既定边界延到聊天页：**对话流渲染 user/assistant 原文（包裹本就
 *     不在她的话里），工具行只显示动作与结果状态、不展开回执 note（包裹不进同伴显示面）**。
 *   · 页面不包裹、不剥任何文本（壳内不写第二套包裹/剥标签文案——§0.8 红线；本模块只投影
 *     字段集，不改一字）。system 行（打断收尾/折叠摘要/没回上的真话）逐字回放——真话面。
 *
 * 配置键消费点清单（R6A-001/002 纪律：键落地当天列全）：
 *   · companionName → 本文件（读 <shellDir>/config.json 原文；页面显示同伴名的唯一消费点，
 *     壳核心不消费——sanitizeConfig 不认它属预期，describe 语义只报有/缺）。缺省空 = 页面
 *     回落通用称呼「同伴」。无真昵称进仓（隐私随仓公开，配置驱动）。
 *
 * 路由增量（批 A/C 件的追加挂载位在 server.mjs，本文件承载全部新逻辑）：
 *   GET /            页面托管（?token= 验签 + cookie 派发）
 *   GET /web         同上（§3.2 路由表「静态 /（聊天页）」行 + /web 别名）
 *   GET /web/session 册尾回放（?sid= 可选、?tail= 可选；cookie 或 X-Shihai-Token 头）
 *   GET /web/credentials  模型密钥状态（R8 壳批 D 延伸）：每通道一行 describe（配了/缺）——**零值**，
 *                         响应里没有任何 key 字段（页面据此渲染「模型密钥」折叠面板）
 *   POST /web/credentials 模型密钥保存（同上增量）：{channel, apiKey} → 校验 → credentials.set()
 *                         → 重读现文件→merge→atomicWriteJson(0600) + 内存热生效（见下「热生效」）
 *
 * 热生效（R8 壳批 D 延伸的核对结论，不是猜的）：
 *   model-channel.mjs:370 `attemptWithRetry` **每次调用都现取** `credentials.channels[ch.credential]`，
 *   snapshot() 同族；凭证对象由 createChannel 闭包持有同一引用、壳生命周期内不换对象。所以
 *   credentials.set() 落盘后同步更新内存里的 channels[k]，**下一次模型调用即用新值**——不需要重建
 *   通道、不需要重启壳。页面文案因此是「已保存（热生效）」；响应里的 hot/restartRequired 两字段是
 *   页面文案的唯一事实源（服务端哪天换成需要重建通道的形态，页面跟着改一个字即可，不撒谎）。
 *   分支说明（为何不选另一种）：401 清凭（credentials.clear）已经把「内存与盘同改」立成先例，
 *   set() 沿同一形状最小；重建 channel 会丢熔断/冷却状态（breakerUntil、active），代价更大。
 *
 * 隐私纪律（本增量新增的三条，与 §0.6 同族）：
 *   · 页面不回显：GET 只出 describe（配了/缺）+ 通道名/凭证键名（都是 config 里的键名，不是值）；
 *     页面把输入框一律 password 型、autocomplete=off，保存成功即清空 DOM 里的值。
 *   · 日志零值：只记「通道 X 已更新（describe：配了）」；长度/形状校验的报错只报长度档位，不带值。
 *   · 写面校验：channel 必须在 config.channels 点名的凭证集内（不认识的键不写——不替人凭空造凭证）；
 *     apiKey 必须是非空字符串且 ≤ CRED_KEY_MAX（512）。
 *
 * 星图入口：/web/session 响应带 starUrl（<serviceUrl>/ui?token=<服务token>——/ui?token= 先例
 * 原样；服务 token 只在已过本壳闸的 loopback 页面上流转，服务不在/无 token 时回落裸 /ui，
 * 由服务侧 401 页面告诉来访者带 token）。模型凭证零泄漏不受影响（那才是 §0.6 的对象）。
 *
 * R8 壳模型管理增量（credentialRef 机制的范围 B 配套，落点 shell/models-admin.mjs 承载新路由）：
 *   · mountWeb 返回值追加 authed（纯增量，不破坏旧形状）——models-admin 复用**同一条** web-token
 *     闸（单实现纪律：鉴权组件不复制第二份）。
 *   · credentialRows 行追加 credentialRef 字段（形状，不是值）——页面与 /web/channels 据此标「凭证来源」。
 *   · POST /web/credentials 对 credentialRef 通道 → **409**：yaml（.credentials.yaml）只读永不写，
 *     ref 优先级下本地 key 会被遮蔽；换 key = DSH 侧轮换（壳下一拍即用，mtime 热跟）——真话拒绝，
 *     不假装存上了。
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { atomicWriteJson, readJsonSafe } from '../dsh-remember/lib/store.js'
import { sidFor } from './sessions.mjs'

/** 聊天页的场（§0.3 受众显式传参；§五批 D 钉「受众显式」）：同伴白名单场——页上说话的是同伴。 */
export const WEB_SCENE = 'private:companion'

const COOKIE_NAME = 'shihai_shell_token'
const TOKEN_FILE = 'web-token.json'
const DEFAULT_TAIL = 200
const MAX_TAIL = 500
const TITLE_MAX = 24
/** 模型密钥写入的长度上限（R8 壳批 D 延伸）：512 字符——真 key 远短于此，超长一律当坏形状拒。 */
const CRED_KEY_MAX = 512
/** 凭证写面的请求体上限（两个短字段；超出即拒，不读进内存里泡着）。 */
const CRED_BODY_MAX = 4096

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

function sendHtml(res, code, html, extraHeaders = {}) {
  try {
    res.statusCode = code
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v)
    res.end(html)
  } catch {
    /* 连接断了就算了 */
  }
}

/** 常数时间 token 比较（service/server.mjs tokenMatches 同款复制——壳不背服务模块图）。 */
function tokenMatches(presented, token) {
  if (typeof presented !== 'string' || !presented || typeof token !== 'string' || !token) return false
  const a = Buffer.from(presented)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

function cookieValue(cookieHeader, name) {
  for (const part of String(cookieHeader ?? '').split(';')) {
    const idx = part.indexOf('=')
    if (idx > 0 && part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim())
  }
  return ''
}

/**
 * 读请求体（凭证写面自用；server.mjs 的 readBody 只服务批 A 的两条路——本模块自带一份，
 * 同 tokenMatches 复制不 import 的理由：壳内模块各自闭合，不背调用方的私有件）。
 * 超上限 → 返回 ''（调用方按坏请求拒；不把超长体读进内存）。
 */
function readBody(req, maxBytes = CRED_BODY_MAX) {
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

/**
 * web-token（页面会话凭据）：首启生成 <shellDir>/web-token.json（0600），之后读回；删掉即轮换。
 * 建不出/读不出 → 返回 null（鉴权组件不可用 → 页面与数据面 503 fail-closed，壳其余照役）。
 */
function loadWebToken(shellDir, log) {
  const file = join(shellDir, TOKEN_FILE)
  const existing = readJsonSafe(file, null)
  if (existing && typeof existing.token === 'string' && existing.token.trim()) return { token: existing.token, file, created: false }
  try {
    const token = randomBytes(32).toString('hex')
    atomicWriteJson(file, { token, createdAt: new Date().toISOString() }, 0o600)
    log(`Web 聊天页 token 已生成：${file}（0600；重启复用，删掉即轮换）。`)
    return { token, file, created: true }
  } catch (err) {
    log(`Web 聊天页 token 建不出（${file}）：${String(err?.message ?? err).slice(0, 120)}——页面面 503 fail-closed（壳其余照役）。`)
    return null
  }
}

/** 会话账直读（每次读盘——刷新不失史的根；坏行计数如实返回，不隔离不改账：显示面只读）。 */
function readBookFile(file) {
  if (!existsSync(file)) return { rows: [], bad: 0 }
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return { rows: [], bad: -1 } // -1 = 读不出（〇-B L60 家族：显示面如实打「读不出」，不假装空册）
  }
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1) // BOM 剥离（R1A-12 / R1B-03 家族教训收编）
  const rows = []
  let bad = 0
  for (const line of raw.split('\n')) {
    const t = line.trim()
    if (!t) continue
    try {
      const row = JSON.parse(t)
      if (row && typeof row === 'object') rows.push(row)
      else bad++
    } catch {
      bad++
    }
  }
  return { rows, bad }
}

/** 显示面投影（只挑字段不改一字；回执 note / args 不进同伴显示面——见头注显示面纪律）。 */
function projectRow(r) {
  if (r.kind === 'user') return { at: r.at, kind: 'user', text: String(r.text ?? ''), from: String(r.event?.from ?? '') }
  if (r.kind === 'assistant') return { at: r.at, kind: 'assistant', text: String(r.text ?? '') }
  if (r.kind === 'tool') {
    const receipt = r.receipt && typeof r.receipt === 'object' ? r.receipt : {}
    return { at: r.at, kind: 'tool', name: String(r.name ?? ''), ok: receipt.ok === true, code: String(receipt.code ?? '') }
  }
  if (r.kind === 'system') return { at: r.at, kind: 'system', sub: String(r.sub ?? ''), text: String(r.text ?? ''), summary: String(r.summary ?? '') }
  return null
}

/** 册名 = 首句截断（§2.1 #5：壳聊天面用首句截断当册名——标题是 GUI 装饰，省一次模型调用）。 */
function bookTitle(rows) {
  for (const r of rows) {
    if (r.kind === 'user') {
      const firstLine = String(r.text ?? '').split('\n')[0].trim()
      return firstLine.slice(0, TITLE_MAX)
    }
  }
  return ''
}

const NOTOKEN_PAGE =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<title>识海 · 壳</title><p>需要令牌：在 URL 后带 <code>?token=…</code>（token 文件在 shihai-shell/web-token.json）。' +
  '本壳 loopback-only，令牌不出本机。</p>'
const AUTHDOWN_PAGE =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<title>识海 · 壳</title><p>鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）——壳其余路由照役。</p>'

/**
 * mountWeb({ shellDir, serviceToken, serviceUrl, cfg, credentials, log }) → { handle(req, res, { url, path, method }) }。
 * handle 返回 true = 本路由已应答；false = 不是批 D 的路（调用方继续走批 A 面 / 404）。
 *   · cfg / credentials（R8 壳批 D 延伸增量）：模型密钥区的两个只读来源——cfg.channels 给「哪些凭证键
 *     被点名」，credentials.describe() 给「配了/缺」、credentials.set() 落保存。缺这两个 → 密钥面
 *     503 fail-closed（页面其余部分照役），不猜、不凭空造通道。
 */
export function mountWeb({ shellDir, serviceToken = '', serviceUrl = 'http://127.0.0.1:12741', cfg = null, credentials = null, log = () => {} } = {}) {
  const indexFile = join(dirname(fileURLToPath(import.meta.url)), 'web', 'index.html')
  const webToken = loadWebToken(shellDir, log)
  if (webToken) log(`Web 聊天页挂载：GET / 与 /web（token 文件 ${webToken.file}${webToken.created ? '，新生成' : '，复用'}）+ GET /web/session（册尾回放）+ GET/POST /web/credentials（模型密钥区：${credentials && cfg ? '接线' : '未接线（503 fail-closed）'}）——companionName=${readJsonSafe(join(shellDir, 'config.json'), {})?.companionName ? '有' : '缺'}（describe 语义，零值）。`)

  const defaultSid = () => sidFor({ channel: 'web', scene: WEB_SCENE })

  /** 密钥面可用？（cfg + credentials.set 都在）；不可用 = 503 fail-closed，页面其余照役。 */
  const credFaceReady = () => Boolean(cfg && credentials && typeof credentials.set === 'function' && typeof credentials.describe === 'function')

  /**
   * 通道行（describe 语义，零值）：凭证键集**只来自 config.channels 的 credential 字段**——
   * 页上能写的键就是壳真正会用的键，不替人凭空造凭证；同键多通道只出一行（去重）。
   */
  function credentialRows() {
    const rows = []
    const seen = new Set()
    for (const ch of cfg?.channels ?? []) {
      const key = String(ch?.credential ?? '').trim() || String(ch?.name ?? '').trim()
      if (!key || seen.has(key)) continue
      seen.add(key)
      rows.push({
        credential: key,
        channel: String(ch?.name ?? ''),
        api: String(ch?.api ?? ''),
        model: String(ch?.model ?? ''),
        credentialRef: String(ch?.credentialRef ?? ''), // R8 壳模型管理：形状，不是值（ref 通道写面 409 的判据）
        status: credentials.describe(key), // '配了' | '缺'——describe 语义，永不报值
        kind: credentials.channels?.[key]?.kind ?? '', // 'apiKey' | 'token' | ''（形状，不是值）
      })
    }
    return rows
  }

  /** 数据面闸（照服务先例：X-Shihai-Token 头或派发的会话 cookie；URL token 只是页面入口的形状）。 */
  function authed(req) {
    if (!webToken) return false
    const header = req.headers?.['x-shihai-token']
    const presented = (typeof header === 'string' && header) || cookieValue(req.headers?.cookie, COOKIE_NAME) || ''
    return tokenMatches(presented, webToken.token)
  }

  async function handle(req, res, { url, path, method }) {
    // ---- 页面托管（照 service /ui 先例：URL token 验签 → 派发 cookie → 出页面）----
    if (method === 'GET' && (path === '/' || path === '/web')) {
      if (!webToken) {
        sendHtml(res, 503, AUTHDOWN_PAGE)
        return true
      }
      const qToken = url.searchParams.get('token')
      const pageOk = typeof qToken === 'string' && qToken.length > 0 && tokenMatches(qToken, webToken.token)
      if (!pageOk) {
        sendHtml(res, 401, NOTOKEN_PAGE)
        return true
      }
      let html
      try {
        html = readFileSync(indexFile, 'utf8')
      } catch (err) {
        sendHtml(res, 500, `<!doctype html><meta charset="utf-8"><p>页面读不出（${indexFile.slice(-40)}）：${String(err?.code ?? err?.message ?? err)}</p>`)
        return true
      }
      // 验签后派发会话 cookie——页面的同源 fetch 不带 token 头，靠 cookie 过 /web/session 的闸
      //（cookie 名与服务刻意不同名：cookie 不隔离端口，同名会互相踩——见头注）。
      sendHtml(res, 200, html, {
        'set-cookie': `${COOKIE_NAME}=${encodeURIComponent(webToken.token)}; Path=/; HttpOnly; SameSite=Strict`,
      })
      return true
    }

    // ---- 册尾回放（cookie 或 X-Shihai-Token 头；fail-closed）----
    if (method === 'GET' && path === '/web/session') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      const sid = String(url.searchParams.get('sid') ?? '').trim() || defaultSid()
      if (!/^[A-Za-z0-9._-]+$/.test(sid)) {
        sendJson(res, 400, { ok: false, error: 'sid 不合法（只认 [A-Za-z0-9._-]）' })
        return true
      }
      const tailRaw = Number(url.searchParams.get('tail') ?? DEFAULT_TAIL)
      const tail = Math.max(1, Math.min(MAX_TAIL, Number.isFinite(tailRaw) ? Math.floor(tailRaw) : DEFAULT_TAIL))
      const { rows, bad } = readBookFile(join(shellDir, 'sessions', `${sid}.jsonl`))
      const companionName = String(readJsonSafe(join(shellDir, 'config.json'), {})?.companionName ?? '').trim()
      const projected = rows.map(projectRow).filter(Boolean)
      sendJson(res, 200, {
        v: 1,
        ok: bad === -1 ? false : true,
        at: new Date().toISOString(),
        sid,
        scene: WEB_SCENE,
        title: bookTitle(rows),
        total: rows.length,
        bad,
        companionName,
        starUrl: serviceToken ? `${String(serviceUrl).replace(/\/+$/, '')}/ui?token=${encodeURIComponent(serviceToken)}` : `${String(serviceUrl).replace(/\/+$/, '')}/ui`,
        unreadable: bad === -1,
        rows: projected.slice(Math.max(0, projected.length - tail)),
      })
      return true
    }

    // ---- 模型密钥状态（R8 壳批 D 延伸：describe 语义、零值——响应里没有 key 字段）----
    if (method === 'GET' && path === '/web/credentials') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      if (!credFaceReady()) {
        sendJson(res, 503, { ok: false, error: '凭证面未接线（cfg/credentials 不在）——密钥区暂停，页面其余照役（fail closed）' })
        return true
      }
      sendJson(res, 200, {
        v: 1,
        ok: true,
        at: new Date().toISOString(),
        // 热生效的**唯一事实源**：页面文案照这两个字段说，不自己编（见头注「热生效」）。
        hot: true,
        restartRequired: false,
        maxKeyLength: CRED_KEY_MAX,
        channels: credentialRows(),
      })
      return true
    }

    // ---- 模型密钥保存（R8 壳批 D 延伸：写 credentials.json + 内存热生效；日志零值）----
    if (method === 'POST' && path === '/web/credentials') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        // 写面被无凭试探也要留痕（零值：只记被拒，不记来的什么）
        log('模型密钥：未带令牌的写入请求被拒（401）——零值（不记请求体）。')
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      if (!credFaceReady()) {
        sendJson(res, 503, { ok: false, error: '凭证面未接线（cfg/credentials 不在）——密钥区暂停（fail closed）' })
        return true
      }
      const raw = await readBody(req)
      let body = null
      try {
        body = raw ? JSON.parse(raw) : null
      } catch {
        body = null
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        sendJson(res, 400, { ok: false, error: '要 JSON 对象：{channel, apiKey}' })
        return true
      }
      const channel = typeof body.channel === 'string' ? body.channel.trim() : ''
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : ''
      const allowed = credentialRows().map((r) => r.credential)
      if (!channel) {
        sendJson(res, 400, { ok: false, error: 'channel 缺（通道的凭证键名）' })
        return true
      }
      if (!allowed.includes(channel)) {
        // 不认识的键不写：不替人凭空造凭证（键名不是秘密，回显键集不违零值）
        sendJson(res, 400, { ok: false, error: `通道不在 config.channels 的凭证集内（只认：${allowed.join('、') || '空'}）` })
        return true
      }
      // R8 壳模型管理：credentialRef 通道的写面 409——yaml（.credentials.yaml）只读永不写；
      // ref 优先级下往 ref 名写本地 key 会被遮蔽（假配了）。真话：换 key 走 DSH 侧轮换（壳 mtime
      // 热跟下一拍即用）；要本地覆盖 = 改 config 给独立 credential 键名（不走 ref 名）。
      const refCh = (cfg?.channels ?? []).find(
        (c) => c?.credentialRef && (String(c?.credential ?? '').trim() || String(c?.name ?? '').trim()) === channel,
      )
      if (refCh) {
        log(`模型密钥：通道 ${refCh.name} 的写入被拒（409）——凭证走 DSH refs（credentialRef=${refCh.credentialRef}），yaml 只读永不写（零值）。`)
        sendJson(res, 409, {
          ok: false,
          error: `通道 ${refCh.name} 的凭证走 DSH refs（credentialRef=${refCh.credentialRef}）——.credentials.yaml 只读永不写。换 key 请在 DSH 侧轮换（壳下一拍即用）；要本地覆盖请改 config 给独立 credential 键名。`,
        })
        return true
      }
      if (!apiKey) {
        sendJson(res, 400, { ok: false, error: 'apiKey 为空——空值等于没配，不写（要清凭请走 401 清凭路径）' })
        return true
      }
      if (apiKey.length > CRED_KEY_MAX) {
        // 零值：只报长度档位，不摘录、不回显
        sendJson(res, 400, { ok: false, error: `apiKey 超长（${apiKey.length} > ${CRED_KEY_MAX}）——不当形状拒。` })
        return true
      }
      try {
        credentials.set(channel, apiKey)
      } catch (err) {
        // 写盘失败 → 内存没动（config.mjs set() 的次序保证）：如实报没存上，不假装热生效
        log(`模型密钥：通道 ${channel} 写入失败（${String(err?.message ?? err).slice(0, 120)}）——describe：${credentials.describe(channel)}（零值）。`)
        sendJson(res, 500, { ok: false, error: `没存上：${String(err?.message ?? err).slice(0, 200)}`, channel, status: credentials.describe(channel), hot: false })
        return true
      }
      // 日志零值：只记键名与 describe 结果
      log(`模型密钥：通道 ${channel} 已更新（describe：${credentials.describe(channel)}）——零值（不落值；热生效：通道每次调用现取凭证）。`)
      sendJson(res, 200, {
        v: 1,
        ok: true,
        at: new Date().toISOString(),
        channel,
        status: credentials.describe(channel),
        hot: true,
        restartRequired: false,
        note: '已保存（热生效）——写盘 merge（0600）+ 内存同步，下一次模型调用即用新值。',
      })
      return true
    }

    return false
  }

  // R8 壳模型管理：authed 暴露（纯增量）——models-admin 复用同一条 web-token 闸（单实现）。
  return { handle, webTokenFile: webToken?.file ?? null, authed }
}
