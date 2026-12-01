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
 *
 * 星图入口：/web/session 响应带 starUrl（<serviceUrl>/ui?token=<服务token>——/ui?token= 先例
 * 原样；服务 token 只在已过本壳闸的 loopback 页面上流转，服务不在/无 token 时回落裸 /ui，
 * 由服务侧 401 页面告诉来访者带 token）。模型凭证零泄漏不受影响（那才是 §0.6 的对象）。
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
 * mountWeb({ shellDir, serviceToken, serviceUrl, log }) → { handle(req, res, { url, path, method }) }。
 * handle 返回 true = 本路由已应答；false = 不是批 D 的路（调用方继续走批 A 面 / 404）。
 */
export function mountWeb({ shellDir, serviceToken = '', serviceUrl = 'http://127.0.0.1:12741', log = () => {} } = {}) {
  const indexFile = join(dirname(fileURLToPath(import.meta.url)), 'web', 'index.html')
  const webToken = loadWebToken(shellDir, log)
  if (webToken) log(`Web 聊天页挂载：GET / 与 /web（token 文件 ${webToken.file}${webToken.created ? '，新生成' : '，复用'}）+ GET /web/session（册尾回放）——companionName=${readJsonSafe(join(shellDir, 'config.json'), {})?.companionName ? '有' : '缺'}（describe 语义，零值）。`)

  const defaultSid = () => sidFor({ channel: 'web', scene: WEB_SCENE })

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

    return false
  }

  return { handle, webTokenFile: webToken?.file ?? null }
}
