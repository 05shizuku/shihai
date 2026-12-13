/**
 * 照片三件套（v0.7.0）：收图落盘、递话时给本地路径（会话那头能 read_image 真看见）、
 * 回话里 [发图:xxx] 拆出来转成 OneBot 图片段。
 *
 * 存图边界（R12 更新，2026-12-13 头注对齐）：私聊发我的、群里 @ 我发我的照存；
 * R12 起**群里未 @ 我的图/文件也落盘预取**（直链 57 分钟 TTL——不预取就永久丢，
 * 本地副本是持久形态，readDoc 优先读；index.js 媒体预取前移批）。仍不主动扒群相册——
 * 只存消息里带直链的。人像要本人点头——这条纪律比功能重要，别拿「存了方便看」当借口。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

/** 回话里的 [发图:xxx] 标记。半角/全角冒号、半角/全角方括号都认
 * （2026-11-07：表情标记被全角冒号坑过一次，照片的顺手一起修）。
 * R11 批 F：竖线分隔也认（[发图|路径]——她实测自发用的形状，模型直觉写法，顺手收编）。 */
export const PHOTO_MARK_RE = /[［\[]\s*发图\s*[:：|｜]\s*([^\]］\r\n]+?)\s*[］\]]/g
/** 单张图上限（字节）—— 8MB，够看图，不够搬视频。 */
export const PHOTO_MAX_BYTES = 8 * 1024 * 1024
/** 一条消息最多存几张。 */
export const PHOTO_MAX_PER_MESSAGE = 4
/** 转 base64 兜底时的上限 —— 再大就别试了，协议端自己会噎。 */
export const PHOTO_MAX_BASE64_BYTES = 12 * 1024 * 1024
/** 单个媒体直链的下载超时（2026-12-10 全量审核补）：挂死的直链原先能把整条
 *  消息的处理永久卡住（seen 已先记 = 该消息被消费却永远不递）。60s 对 50MB
 *  文件足够宽，超时按失败记账（{ok:false, error}），处理照常走完。 */
export const DOWNLOAD_TIMEOUT_MS = 60 * 1000

const EXT_BY_TYPE = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/bmp': '.bmp'
}

/** 回话里的 [发图:xxx] 拆出来，文字里不留痕。 */
export function parsePhotoMarkers(text) {
  const photos = []
  const clean = String(text ?? '').replace(PHOTO_MARK_RE, (_m, src) => {
    const s = String(src ?? '').trim()
    if (s) photos.push(s)
    return ''
  })
  return { text: clean.replace(/[ \t]+$/gm, '').trim(), photos }
}

/** 图段：网络直链用 url，本地路径用 file（OneBot v11 都认）。 */
export function imageSegment(src) {
  const s = String(src ?? '').trim()
  if (!s) return null
  if (/^https?:\/\//i.test(s)) return { type: 'image', data: { url: s } }
  if (/^[a-zA-Z]:[\\/]/.test(s) || s.startsWith('/') || s.startsWith('file://')) {
    return { type: 'image', data: { file: s } }
  }
  return null
}

/** 文字 + 图 → 消息段。 */
export function toSegments(text, photos = []) {
  const segs = []
  const t = String(text ?? '').trim()
  if (t) segs.push({ type: 'text', data: { text: t } })
  for (const src of photos) {
    const seg = imageSegment(src)
    if (seg) segs.push(seg)
  }
  return segs
}

/** 本地图转 base64:// 兜底（有的实现不吃本地路径）。 */
export function inlineBase64Segments(segments, maxBytes = PHOTO_MAX_BASE64_BYTES) {
  return (segments ?? []).map((seg) => {
    if (seg?.type !== 'image') return seg
    const file = seg?.data?.file
    if (!file || /^base64:\/\//i.test(String(file))) return seg
    try {
      const buf = readFileSync(String(file))
      if (buf.length > maxBytes) return seg
      return { type: 'image', data: { file: `base64://${buf.toString('base64')}` } }
    } catch {
      return seg
    }
  })
}

/** 扩展名：先看文件名后缀，再看 content-type，再看链接里的后缀，都没有就当 jpg。
 *  2026-12-10 全量审核修：name 分支原样返回不带点（'pdf'），其他分支带点（'.jpg'）
 *  —— 契约分裂让 safePhotoName 把 'pdf' 当 '.jpg'，downloadFiles 落盘成
 *  xxx.pdf.jpg 双后缀。统一为「永远带点」。 */
export function photoExt(url, contentType = '', fromName = '') {
  const nm = /\.(\w{2,5})$/.exec(String(fromName ?? '').trim())
  if (nm) return '.' + nm[1].toLowerCase()
  const ct = String(contentType).split(';')[0].trim().toLowerCase()
  if (EXT_BY_TYPE[ct]) return EXT_BY_TYPE[ct]
  const m = String(url).match(/\.(jpe?g|png|gif|webp|bmp)(?:$|[?#&])/i)
  if (m) return '.' + m[1].toLowerCase().replace('jpeg', 'jpg')
  return '.jpg'
}

/** 文件名：不许带路径和怪符号。 */
export function safePhotoName(base, ext = '.jpg') {
  const cleaned = String(base ?? '')
    .replace(/[^0-9A-Za-z._-]/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^[._]+/, '')
    .slice(0, 60)
  const stem = cleaned || 'photo'
  const e = ext && ext.startsWith('.') ? ext : '.jpg'
  return stem.toLowerCase().endsWith(e.toLowerCase()) ? stem : stem + e
}

/**
 * 收图域名白名单（2026-11-28 审核补，与发图白名单 filterImageSources 同族）：
 * 协议端下发的图本该来自 QQ 多媒体域——但 OneBot 实现普遍把用户文本里的 CQ 码
 * 解析成段，群友一条 [CQ:image,url=http://127.0.0.1:5099/…] 曾能让桥抓内网响应
 * 落盘、本地路径再递进会话被她看见并复述（SSRF → 内网数据外带）。
 * 名单外只记直链不落盘（mediaLines 本来就带 url，看得见、抓不了）。
 */
const TRUSTED_IMAGE_HOST_RE = /(^|\.)(qq\.com|qq\.com\.cn|qpic\.cn|gtimg\.cn)$/i

export function isTrustedImageHost(url) {
  try {
    const u = new URL(String(url ?? ''))
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    return TRUSTED_IMAGE_HOST_RE.test(u.hostname.toLowerCase())
  } catch {
    return false
  }
}

/**
 * 收图落盘。返回 [{url,path,ok,bytes,error}]，坏链不炸。
 * 只下 http/https 直链；大小超限的记失败，不硬来。
 */
export async function downloadPhotos(images, opts = {}) {
  const {
    dir,
    fetchImpl = globalThis.fetch,
    maxBytes = PHOTO_MAX_BYTES,
    maxCount = PHOTO_MAX_PER_MESSAGE,
    prefix = 'photo',
    timeoutMs = DOWNLOAD_TIMEOUT_MS
  } = opts
  const out = []
  const list = (Array.isArray(images) ? images : []).slice(0, Math.max(0, maxCount))
  if (!list.length || !dir) return out
  try {
    mkdirSync(dir, { recursive: true })
  } catch {
    /* 建不了目录就当存不下 */
  }
  for (let i = 0; i < list.length; i++) {
    const url = String(list[i]?.url ?? '').trim()
    if (!/^https?:\/\//i.test(url)) {
      out.push({ url, ok: false, error: '不是 http 直链' })
      continue
    }
    if (!isTrustedImageHost(url)) {
      out.push({ url, ok: false, error: '非 QQ 多媒体域名（防内网探测），只记直链不落盘' })
      continue
    }
    try {
      // 2026-12-10 全量审核补：下载带硬超时 —— 挂死的直链不许把整条消息卡死
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) })
      if (!res || res.ok === false) {
        out.push({ url, ok: false, error: `HTTP ${res?.status ?? '?'}` })
        continue
      }
      const ct = String(res.headers?.get?.('content-type') ?? '')
      const len = Number(res.headers?.get?.('content-length') ?? 0)
      if (len && len > maxBytes) {
        out.push({ url, ok: false, error: `太大（${len}B）` })
        continue
      }
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > maxBytes) {
        out.push({ url, ok: false, error: `太大（${buf.length}B）` })
        continue
      }
      const name = safePhotoName(`${prefix}-${i + 1}`, photoExt(url, ct))
      const path = join(dir, name)
      writeFileSync(path, buf)
      out.push({ url, path, ok: true, bytes: buf.length, contentType: ct })
    } catch (err) {
      out.push({ url, ok: false, error: String(err?.message ?? err) })
    }
  }
  return out
}

/**
 * R12（直链 57 分钟 TTL，NapCat get_rkey 实测 ttl=3420）：文件预取——收到文件的当下把直链
 * 下载到本地（跟照片同款纪律：本地副本是持久形态，直链只是一次性凭证）。readDoc 优先读
 * 本地副本（files/<mid>-<name>），get_msg 重签路退居兜底（老文档的接收时刻签名已死）。
 * 信任域与图片同族（防内网探测）；文件上限 50MB（文档比图大）。
 */
export async function downloadFiles(files, opts = {}) {
  const {
    dir,
    fetchImpl = globalThis.fetch,
    maxBytes = 50 * 1024 * 1024,
    prefix = 'file',
    timeoutMs = DOWNLOAD_TIMEOUT_MS
  } = opts
  const out = []
  const list = (Array.isArray(files) ? files : []).slice(0, 10)
  if (!list.length || !dir) return out
  try {
    mkdirSync(dir, { recursive: true })
  } catch {
    /* 建不了目录就当存不下 */
  }
  for (const f of list) {
    const url = String(f?.url ?? '').trim()
    const name = String(f?.name ?? '')
    if (!/^https?:\/\//i.test(url)) {
      out.push({ name, ok: false, error: '无直链（群文件上传形态——走 get_msg 兜底路）' })
      continue
    }
    if (!isTrustedImageHost(url)) {
      out.push({ name, ok: false, error: '非 QQ 多媒体域名（防内网探测），不落盘' })
      continue
    }
    try {
      // 2026-12-10 全量审核补：同 downloadPhotos —— 下载带硬超时
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) })
      if (!res || res.ok === false) {
        out.push({ name, ok: false, error: `HTTP ${res?.status ?? '?'}` })
        continue
      }
      const len = Number(res.headers?.get?.('content-length') ?? 0)
      if (len && len > maxBytes) {
        out.push({ name, ok: false, error: `太大（${len}B）` })
        continue
      }
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > maxBytes) {
        out.push({ name, ok: false, error: `太大（${buf.length}B）` })
        continue
      }
      const ext = photoExt(url, String(res.headers?.get?.('content-type') ?? ''), name)
      const safe = safePhotoName(`${prefix}-${name}`, ext)
      const path = join(dir, safe)
      writeFileSync(path, buf)
      out.push({ name, path, localPath: 'files/' + safe, ok: true, bytes: buf.length })
    } catch (err) {
      out.push({ name, ok: false, error: String(err?.message ?? err) })
    }
  }
  return out
}

/** 存下来的图在递话里留一行本地路径（会话那头能 read_image 打开它）。 */
export function photoLines(saved) {
  const lines = []
  for (const p of saved ?? []) {
    if (p?.ok) lines.push(`\n[图片已存] ${p.path}`)
    else if (p) lines.push(`\n[图片没存下] ${p.error ?? '不知道为啥'}`)
  }
  return lines.join('')
}

/** 本地路径是否真落在允许目录里（大小写/分隔符归一 —— Windows 不认错盘）。 */
function underDir(child, dir) {
  try {
    const norm = (p) => resolve(String(p ?? '')).replace(/[\\/]+$/, '')
    const c = norm(child)
    const r = norm(dir)
    const lc = process.platform === 'win32' ? c.toLowerCase() : c
    const lr = process.platform === 'win32' ? r.toLowerCase() : r
    if (!lc || !lr) return false
    return lc === lr || lc.startsWith(lr + sep) || lc.startsWith(lr + '/')
  } catch {
    return false
  }
}

/**
 * 发图白名单（2026-11-15 审查补的）。模型回话里的 [发图:xxx] 是「点什么发什么」，
 * 原来连 C:\ 下的任意文件都肯发、还会 base64 读出来 —— 群里诱导一句就能把
 * 本机文件掏出去。现在本地路径只许发收图（photos/）和表情（stickers/）目录里的；
 * 网络直链放行。返回 { allowed, rejected }，拦下的让调用方记日志说清楚。
 */
export function filterImageSources(images, allowedDirs = []) {
  const allowed = []
  const rejected = []
  for (const src of Array.isArray(images) ? images : []) {
    const s = String(src ?? '').trim()
    if (!s) continue
    if (/^https?:\/\//i.test(s)) {
      allowed.push(s)
      continue
    }
    if (allowedDirs.some((d) => d && underDir(s, d))) allowed.push(s)
    else rejected.push(s)
  }
  return { allowed, rejected }
}

/**
 * R12（媒体保留策略）：媒体目录清扫——时间保留 + 体量上限双闸。
 *  ①时间闸：mtime 早于 retentionDays 天的文件删（retentionDays=0 = 永不清理，逃生门）；
 *  ②体量闸：目录总字节超 maxBytes → 从最老开始删到线下（防大文件堆积）。
 * 取舍：账册里的 [图:photos/…] 占位符文本永远在（上下文不缺字），旧图字节过期即清——
 * 近 45 天的视觉上下文完整保留，更早的优雅退化。
 */
export function sweepMedia(dir, { retentionDays = 45, maxBytes = 500 * 1024 * 1024, now = Date.now() } = {}) {
  const out = { deleted: 0, freedBytes: 0, kept: 0 }
  if (!dir || retentionDays <= 0) return out
  let entries = []
  try {
    entries = readdirSync(dir).map((name) => {
      const p = join(dir, name)
      const st = statSync(p)
      return { name, path: p, mtime: st.mtimeMs, size: st.size }
    })
  } catch {
    return out
  }
  const cutoff = now - retentionDays * 86_400_000
  for (const e of entries) {
    if (e.mtime < cutoff) {
      try {
        rmSync(e.path)
        out.deleted++
        out.freedBytes += e.size
      } catch {
        /* 删不掉（占用/权限）——留到下一轮 */
      }
    }
  }
  let remaining = entries.filter((e) => existsSync(e.path)).sort((a, b) => a.mtime - b.mtime)
  let total = remaining.reduce((s, e) => s + e.size, 0)
  for (const e of remaining) {
    if (total <= maxBytes) break
    try {
      rmSync(e.path)
      total -= e.size
      out.deleted++
      out.freedBytes += e.size
    } catch {
      break
    }
  }
  out.kept = entries.length - out.deleted
  return out
}
