/**
 * lib/docx.mjs —— docx 正文提取（R11 批 F：维护者「给她加个查看 docx 文件的功能」）。
 *
 * 零依赖实现（D0-1 铁律：不新增包）：docx = ZIP 容器 + word/document.xml（WordprocessingML）。
 * node 的 zlib.unzipSync 是单流 zlib/gzip 解码器，**不是** ZIP 归档解包器（踩过：真 docx 直接
 * 「incorrect header check」）——所以这里手写 ZIP 中央目录解析：EOCD → 中央目录条目 → 本地头
 * → 数据 → inflateRawSync（方法 8）/原样（方法 0）。node 内置 zlib/fs 全覆盖，零第三方包。
 *
 * 边界：只读正文文本（<w:p> 段落换行、<w:t> 抽字、<w:tab> 制表）；图片/样式/批注不取；
 * 加密文档解不出就真话说解不出。
 */

import { inflateRawSync } from 'node:zlib'

/** 手写 ZIP 条目读取：返回 { <条目名>: Buffer }。只解常规 deflate/stored，够 docx 用。 */
export function zipEntries(buf) {
  if (buf[0] !== 0x50 || buf[1] !== 0x4b) throw new Error('不是 ZIP 容器（PK 魔数不在）——可能是加密文档、下载失败或直链返回了网页')
  // EOCD：从尾部往前扫 PK\x05\x06（ZIP 注释可能跟在后面，扫描窗 64KB+22）
  let eocd = -1
  const scanFrom = Math.max(0, buf.length - 66000)
  for (let i = buf.length - 22; i >= scanFrom; i--) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('ZIP 尾目录（EOCD）找不到——文件截断或不是标准 ZIP')
  const count = buf.readUInt16LE(eocd + 10)
  let ptr = buf.readUInt32LE(eocd + 16)
  const entries = {}
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(ptr) !== 0x02014b50) break // 中央目录条目魔数
    const method = buf.readUInt16LE(ptr + 10)
    const compSize = buf.readUInt32LE(ptr + 20)
    const nameLen = buf.readUInt16LE(ptr + 28)
    const extraLen = buf.readUInt16LE(ptr + 30)
    const commentLen = buf.readUInt16LE(ptr + 32)
    const localOff = buf.readUInt32LE(ptr + 42)
    const name = buf.toString('utf8', ptr + 46, ptr + 46 + nameLen)
    // 本地头：PK\x03\x04，名字/额外字段长度可能与中央目录不同，按本地头自己的算
    const lNameLen = buf.readUInt16LE(localOff + 26)
    const lExtraLen = buf.readUInt16LE(localOff + 28)
    const dataOff = localOff + 30 + lNameLen + lExtraLen
    const data = buf.subarray(dataOff, dataOff + compSize)
    try {
      entries[name] = method === 0 ? Buffer.from(data) : inflateRawSync(data)
    } catch {
      /* 解不开的条目跳过（坏了别拖累整包） */
    }
    ptr += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

/** 从 docx 字节里抽正文文本。解不出抛错（调用方给真话）。 */
export function extractDocxText(buf) {
  if (!buf || buf.length < 4) throw new Error('docx 字节为空')
  const entries = zipEntries(buf)
  const doc = entries['word/document.xml']
  if (!doc) {
    const names = Object.keys(entries).filter((k) => k.endsWith('.xml')).slice(0, 6).join('、')
    throw new Error(`docx 里没有 word/document.xml（见到的 xml：${names || '无'}）——可能不是 Word 文档`)
  }
  return xmlToText(doc.toString('utf8'))
}

/** WordprocessingML → 纯文本：<w:p> 段落换行，<w:t> 抽字，<w:tab> 补制表。 */
function xmlToText(xml) {
  let out = ''
  const paras = xml.split(/<\/w:p>/)
  for (const p of paras) {
    let line = ''
    const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>/g
    let m
    while ((m = re.exec(p))) {
      if (m[0].startsWith('<w:tab')) line += '\t'
      else line += m[1]
    }
    if (line.trim()) out += line + '\n'
  }
  return out
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
