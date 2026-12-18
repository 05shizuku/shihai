// 对账器（R14-S1，2026-12-17）——影子账与主账的差额审计。
//
// 设计稿 §五 S1 的验收器：「双写 72h 对账零差异」。本模块给不出「零差异」的结论，
// 它只给差额清单——ok=false 时每一行差异都点名（哪个流、第几行、谁多谁少谁变了）。
//
// 对账口径：
//   · 流（*.jsonl）：JSONL 是真源。逐行 md5（原始行文本）对影子账同行 md5。
//     快/意图层会裁旧（keepTailLines），所以按**尾对齐**比：文件第 i 行对影子账第
//     (dbCount - fileCount + i) 行；影子账里更老的行是历史，不算差。
//     文件比影子账长 = 有行没进影子账（missingInDb）——这是双写漏拍的铁证。
//   · 节点表（memory.json）：saveNodes 是整表对齐，理论上逐 id 一致；
//     按 id 对集合 + 逐条 md5（JSON.stringify(node)），多/少/变都点名。

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openSqliteStore } from '../store-sqlite.mjs'

function md5(text) {
  return createHash('md5').update(text, 'utf8').digest('hex')
}

/** 原始行（与 readJsonLines 同样的 BOM 剥离口径；坏行也是行——对账比的是字节）。 */
function rawLines(file) {
  let text = ''
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  if (!text) return []
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  return text.split('\n').filter((line) => line !== '')
}

/** memory.json 的节点：缺文件 = 空账（不算病）；解析失败返回 null——那本身就是对账要报的事。 */
function memoryNodes(file) {
  let raw = ''
  try {
    raw = readFileSync(file, 'utf8')
  } catch (err) {
    if (err?.code === 'ENOENT') return []
    return null
  }
  try {
    const parsed = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw)
    return Array.isArray(parsed?.nodes) ? parsed.nodes : []
  } catch {
    return null
  }
}

/**
 * 对一次账：流逐行 md5（尾对齐）+ 节点表逐 id md5。
 * @param {{ streamFiles: string[], memoryFile: string, store: object }} input
 * @returns {{ ok: boolean, streams: object[], memories: object }}
 */
export function reconcileSqlite({ streamFiles = [], memoryFile, store }) {
  const streams = []
  for (const file of streamFiles) {
    const lines = rawLines(file)
    const rows = store.streamRows(file)
    // 对齐口径：影子账长（快/意图裁旧）→ 尾对齐（文件第 i 行 = 影子账第 dbCount-fileCount+i 行，
    // 影子账头部多出的是历史不算差）；文件长（双写漏拍）→ 头对齐（文件尾部多出的行进 missingInDb）。
    const overlap = Math.min(rows.length, lines.length)
    const offset = rows.length >= lines.length ? rows.length - lines.length : 0
    const missingInDb = []
    const mismatched = []
    for (let i = 0; i < lines.length; i++) {
      const dbIdx = i + offset
      if (i >= overlap || dbIdx < 0 || dbIdx >= rows.length) {
        missingInDb.push(i + 1)
        continue
      }
      if (rows[dbIdx].md5 !== md5(lines[i])) mismatched.push(i + 1)
    }
    streams.push({
      file,
      stream: rows.length > 0 ? rows[0].stream : undefined,
      jsonlCount: lines.length,
      dbCount: rows.length,
      missingInDb,
      mismatched,
    })
  }

  const nodes = memoryNodes(memoryFile)
  const rows = store.memoryRows()
  const byId = new Map(rows.map((row) => [row.id, row]))
  const missingInDb = []
  const mismatched = []
  if (nodes === null) {
    mismatched.push('(memory.json 解析失败)')
  } else {
    for (const node of nodes) {
      const id = String(node?.id ?? '')
      const row = byId.get(id)
      if (row === undefined) {
        missingInDb.push(id)
        continue
      }
      if (row.md5 !== md5(JSON.stringify(node))) mismatched.push(id)
    }
  }
  const fileIds = new Set((nodes ?? []).map((node) => String(node?.id ?? '')))
  const extraInDb = rows.map((row) => row.id).filter((id) => !fileIds.has(id))

  const memories = {
    jsonlCount: nodes === null ? -1 : nodes.length,
    dbCount: rows.length,
    missingInDb,
    mismatched,
    extraInDb,
  }
  const ok = streams.every((s) => s.missingInDb.length === 0 && s.mismatched.length === 0)
    && memories.missingInDb.length === 0
    && memories.mismatched.length === 0
    && memories.extraInDb.length === 0
  return { ok, checkedAt: Date.now(), streams, memories }
}

/** CLI：node core/protocol/reconcile-sqlite.mjs <dataDir> [额外流文件...] —— 差额非零 exit 1。
 *  默认只对账六条镜像流（lines/emotion/echo/vikarma/fast/intent）——dataDir 里还有
 *  不在镜像范围的 jsonl（os-compile.log.jsonl 等断言账），扫全目录会冤枉它们。 */
export function main(argv = process.argv.slice(2)) {
  const dataDir = argv[0]
  if (!dataDir) {
    console.error('用法：node core/protocol/reconcile-sqlite.mjs <dataDir> [额外流文件...]')
    return 2
  }
  const log = (line) => console.error(`[reconcile] ${line}`)
  const store = openSqliteStore(dataDir, { log })
  if (store === null) {
    console.error('影子账打不开（镜像未启用或版本更新）——没有可对的东西')
    return 2
  }
  try {
    const streamFiles = ['lines', 'emotion', 'echo', 'vikarma', 'fast', 'intent']
      .map((name) => join(dataDir, `${name}.jsonl`))
    for (const extra of argv.slice(1)) streamFiles.push(extra)
    const report = reconcileSqlite({ streamFiles, memoryFile: join(dataDir, 'memory.json'), store })
    console.log(JSON.stringify(report, null, 2))
    return report.ok ? 0 : 1
  } finally {
    store.close()
  }
}

if (process.argv[1] && process.argv[1].endsWith('reconcile-sqlite.mjs')) {
  process.exitCode = main()
}
