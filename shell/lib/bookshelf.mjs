/**
 * shell/lib/bookshelf.mjs —— 册架件（R9 D-4）：测试册元数据读写 + 导出 TXT 落盘。
 *
 * 独立成件的记因：web.mjs 有两条源码钉（web.test.mjs：剥注释后「无裸文件写（无
 * writeFileSync/appendFileSync）」+「唯一 atomicWriteJson 调用 = web-token 原子写」）——
 * D0-4 家族「壳不写不该写的文件」的形状不变量。D-4 新立两个合法写面（sessions/books-meta.json
 * 与 sessions/.trash/export/*.txt），照 lib/channel-test.mjs 先例独立成件承载，web.mjs 的
 * 零写调用形状照旧成立。
 *
 * 隐私钉（D-4 四件公共纪律的本件半边）：本件只往 sessions/books-meta.json 与
 * sessions/.trash/export/ 落盘；导出正文只进 trash 目录（运行时数据，不进仓）——
 * 永不进日志、不进审计（审计只有 sid/行数/文件名，归调用方）。
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { atomicWriteJson, readJsonSafe } from '../../dsh-remember/lib/store.js'

/** 测试册标记元数据文件名（相对 <shellDir>/sessions/）。 */
export const BOOKS_META_FILE = 'books-meta.json'

export function booksMetaFile(shellDir) {
  return join(String(shellDir), 'sessions', BOOKS_META_FILE)
}

/** 读面：不是对象形状就当空（残文件不炸列表——L60 家族「不存在/不成形都按空走」的宽读面）。 */
export function readBooksMeta(shellDir) {
  const m = readJsonSafe(booksMetaFile(shellDir), null)
  return m && typeof m === 'object' && !Array.isArray(m) ? m : {}
}

/** 写面：0600 原子写（store.atomicWriteJson 单实现——temp+rename+chmod 都在它家）。 */
export function writeBooksMeta(shellDir, meta) {
  atomicWriteJson(booksMetaFile(shellDir), meta, 0o600)
}

/**
 * 导出 TXT 落盘（purge-test export=true 的逐册落盘半边；单册导出走 HTTP 响应不经这里）。
 * 落点 <shellDir>/sessions/.trash/export/（目录不存在则建）；同名（同日同名册名）加 .1/.2 序号
 * ——不覆盖已落盘的历史。返回文件名（basename；调用方进回执——只有名字，零内容）。
 */
export function writeExportTxt({ shellDir, content, baseName }) {
  const dir = join(String(shellDir), 'sessions', '.trash', 'export')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const base = String(baseName ?? '').trim() || 'export.txt'
  let dest = join(dir, base)
  for (let i = 1; existsSync(dest); i++) dest = join(dir, base.replace(/(\.txt)$/, `.${i}$1`))
  writeFileSync(dest, String(content ?? ''), 'utf8')
  return dest
}
