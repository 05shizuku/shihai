// R14-S1 双写测试（2026-12-17）：SQLite 影像账的开关/持久/字节对齐/损坏自愈/
// 版本门/对账器抓漂移。判官口径：主账（JSONL/JSON）一个字节不许被镜像影响——
// 镜像失败、镜像损坏、镜像版本更新，主账路径全部照旧。
//
// 结构纪律：所有影子账句柄 track() 登记，finally 先关再删目录——断言失败
// 不能被 Windows 文件锁的 EPERM 盖住真凶（第一批测试钉抓到的测试基建病）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { DatabaseSync } from 'node:sqlite'
import { SQLITE_SCHEMA_VERSION, openSqliteStore, streamNameOfFile } from '../../core/store-sqlite.mjs'
import { createBook, loadBook, saveNodes } from '../../core/protocol/book.js'
import { appendJsonLine } from '../../core/protocol/io.js'
import { reconcileSqlite } from '../../core/protocol/reconcile-sqlite.mjs'
import { makeNode } from '../../core/memory.js'

/** 与 store-sqlite 内部同口径（md5(JSON.stringify(x))）。 */
function md5Of(text) {
  return createHash('md5').update(text, 'utf8').digest('hex')
}

function quietLog() {
  const lines = []
  return { lines, log: (line) => lines.push(String(line)) }
}

/** 临时目录 + 句柄登记：finally 里先关再删目录；删不掉就重试几拍——
 *  open 失败的 DatabaseSync 句柄要等 GC 才释放（Windows 文件锁），
 *  清理失败不许盖住真断言（R14-S1 测试基建钉）。 */
function withTmp(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'shihai-sqlite-'))
  const handles = []
  const track = (handle) => { handles.push(handle); return handle }
  try {
    return fn(dir, track)
  } finally {
    for (const handle of handles.reverse()) {
      try { handle?.close?.() } catch { /* 尽力关 */ }
    }
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        rmSync(dir, { recursive: true, force: true })
        break
      } catch (err) {
        if (attempt === 4) console.warn(`[store-sqlite.test] 临时目录留给系统收（${err.code}）：${dir}`)
        else {
          const spin = Date.now() + 250
          while (Date.now() < spin) { /* 给 GC 一拍 */ }
        }
      }
    }
  }
}

test('引擎：开库建 schema v1，meta 记版本，reopen 数据还在', () => withTmp((dir, track) => {
  const { log } = quietLog()
  const store = track(openSqliteStore(dir, { log }))
  assert.ok(store)
  assert.equal(store.meta('schema_version'), String(SQLITE_SCHEMA_VERSION))
  assert.ok(store.appendStream(join(dir, 'echo.jsonl'), { id: 'e1', at: 1000, kind: 'echo' }))
  store.close()

  const reopened = track(openSqliteStore(dir, { log }))
  assert.ok(reopened)
  const rows = reopened.streamRows(join(dir, 'echo.jsonl'))
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, 'e1')
  assert.equal(rows[0].at, 1000)
  assert.equal(rows[0].type, 'echo')
  assert.equal(rows[0].payload, JSON.stringify({ id: 'e1', at: 1000, kind: 'echo' }))
}))

test('流名：基名去 .jsonl（mood-events 照样成流）', () => {
  assert.equal(streamNameOfFile('/x/lines.jsonl'), 'lines')
  assert.equal(streamNameOfFile('/x/mood-events.jsonl'), 'mood-events')
})

test('镜像失败不碰主账：append 照写、saveNodes 照返回 true', () => withTmp((dir) => {
  const { log } = quietLog()
  const badMirror = {
    appendStream() { throw new Error('影子账炸了') },
    saveMemories() { throw new Error('影子账炸了') },
  }
  const book = createBook({ dataDir: dir, log, dshHome: dir, mirror: badMirror })
  loadBook(book)
  const node = makeNode({ id: 'n_bad', text: '镜像炸了我也要记上', kind: 'fact' }, Date.now())
  assert.ok(node)
  book.nodes.push(node)
  assert.equal(saveNodes(book), true, '镜像炸了主账照写')
  assert.ok(readFileSync(book.files.memory, 'utf8').includes('n_bad'))
  assert.doesNotThrow(() => appendJsonLine(book.files.echo, { id: 'e9', at: 1 }, badMirror), '镜像炸了 append 也不许抛')
}))

test('双写：saveNodes 后影子账与 memory.json 逐节点对上', () => withTmp((dir, track) => {
  const { log } = quietLog()
  const mirror = track(openSqliteStore(dir, { log }))
  const book = createBook({ dataDir: dir, log, dshHome: dir, mirror })
  loadBook(book)
  const a = makeNode({ id: 'n_a', text: '第一颗', kind: 'fact', weight: 0.8 }, Date.now())
  const b = makeNode({ id: 'n_b', text: '第二颗', kind: 'self', slot: 'belief' }, Date.now() + 1)
  book.nodes.push(a, b)
  assert.equal(saveNodes(book), true)
  const rows = mirror.memoryRows()
  assert.equal(rows.length, 2)
  const rowA = rows.find((r) => r.id === 'n_a')
  assert.equal(rowA.md5, md5Of(JSON.stringify(a)))
  assert.equal(JSON.parse(rowA.body).text, '第一颗')
  assert.equal(rowA.kind, 'fact')
}))

test('双写：流追加一行进影子账，payload 与 JSONL 行字节一致', () => withTmp((dir, track) => {
  const { log } = quietLog()
  const mirror = track(openSqliteStore(dir, { log }))
  const book = createBook({ dataDir: dir, log, dshHome: dir, mirror })
  loadBook(book)
  const row = { id: 'e_echo1', at: 1234, kind: 'recall', refs: ['n_a'] }
  appendJsonLine(book.files.echo, row, mirror)
  const raw = readFileSync(book.files.echo, 'utf8').trim()
  const rows = mirror.streamRows(book.files.echo)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].payload, raw, '影子 payload 与文件行字节一致（对账的锚）')
  assert.equal(rows[0].stream, 'echo')
}))

test('损坏自愈：库写坏 → 备份残骸原地重建，主账无感', () => withTmp((dir, track) => {
  const { log } = quietLog()
  const store = track(openSqliteStore(dir, { log }))
  store.appendStream(join(dir, 'lines.jsonl'), { id: 'm1', at: 1 })
  store.close()
  writeFileSync(join(dir, 'memory.sqlite'), Buffer.from('这不是一个数据库文件，是半截事故现场'))
  const { lines, log: log2 } = quietLog()
  const reopened = track(openSqliteStore(dir, { log: log2 }))
  assert.ok(reopened, '写坏后应当原地重建开得起来')
  assert.ok(lines.some((x) => x.includes('原地重建')), `日志要点名重建：${JSON.stringify(lines)}`)
  assert.equal(reopened.streamRows(join(dir, 'lines.jsonl')).length, 0, '重建后是空影子账（真源在 JSONL）')
}))

test('版本门：盘上 schema 比本构建新 → 返回 null 放弃镜像', () => withTmp((dir, track) => {
  const { log } = quietLog()
  const store = track(openSqliteStore(dir, { log }))
  store.close()
  const db = new DatabaseSync(join(dir, 'memory.sqlite'))
  db.prepare("UPDATE meta SET value = '99' WHERE key = 'schema_version'").run()
  db.close()
  const { lines, log: log2 } = quietLog()
  const again = openSqliteStore(dir, { log: log2 })
  assert.equal(again, null, '老代码不许写新库')
  assert.ok(lines.some((x) => x.includes('双写禁用')))
}))

test('对账器：双写同步后零差异', () => withTmp((dir, track) => {
  const { log } = quietLog()
  const mirror = track(openSqliteStore(dir, { log }))
  const book = createBook({ dataDir: dir, log, dshHome: dir, mirror })
  loadBook(book)
  const node = makeNode({ id: 'n_ok', text: '对得上', kind: 'fact' }, Date.now())
  book.nodes.push(node)
  assert.equal(saveNodes(book), true)
  appendJsonLine(book.files.lines, { id: 'm_1', at: 10, text: '原话一行' }, mirror)
  appendJsonLine(book.files.emotion, { id: 'emo_1', at: 11, kind: 'praise' }, mirror)
  const report = reconcileSqlite({
    streamFiles: [book.files.lines, book.files.emotion],
    memoryFile: book.files.memory,
    store: mirror,
  })
  assert.equal(report.ok, true, JSON.stringify(report, null, 2))
}))

test('对账器：抓得住「文件比影子账多一行」（双写漏拍铁证）', () => withTmp((dir, track) => {
  const { log } = quietLog()
  const mirror = track(openSqliteStore(dir, { log }))
  const book = createBook({ dataDir: dir, log, dshHome: dir, mirror })
  loadBook(book)
  appendJsonLine(book.files.lines, { id: 'm_1', at: 10 }, mirror)
  // 绕过镜像补一行（模拟双写漏拍/镜像当机窗口）
  appendFileSync(book.files.lines, `${JSON.stringify({ id: 'm_2', at: 20 })}\n`, 'utf8')
  const report = reconcileSqlite({ streamFiles: [book.files.lines], memoryFile: book.files.memory, store: mirror })
  assert.equal(report.ok, false)
  assert.deepEqual(report.streams[0].missingInDb, [2])
  assert.equal(report.streams[0].jsonlCount, 2)
  assert.equal(report.streams[0].dbCount, 1)
}))

test('对账器：抓得住节点被绕过镜像直改（md5 变了）', () => withTmp((dir, track) => {
  const { log } = quietLog()
  const mirror = track(openSqliteStore(dir, { log }))
  const book = createBook({ dataDir: dir, log, dshHome: dir, mirror })
  loadBook(book)
  const node = makeNode({ id: 'n_x', text: '原话', kind: 'fact' }, Date.now())
  book.nodes.push(node)
  assert.equal(saveNodes(book), true)
  // 绕过 saveNodes 直改 memory.json（模拟外部直写/半截迁移）
  const disk = JSON.parse(readFileSync(book.files.memory, 'utf8'))
  disk.nodes[0].text = '被人偷偷改过'
  writeFileSync(book.files.memory, JSON.stringify(disk, null, 2))
  const report = reconcileSqlite({ streamFiles: [], memoryFile: book.files.memory, store: mirror })
  assert.equal(report.ok, false)
  assert.deepEqual(report.memories.mismatched, ['n_x'])
}))

test('对账器：裁旧容差——影子账比文件长（快层裁旧后）不算差', () => withTmp((dir, track) => {
  const { log } = quietLog()
  const mirror = track(openSqliteStore(dir, { log }))
  const book = createBook({ dataDir: dir, log, dshHome: dir, mirror })
  loadBook(book)
  for (let i = 1; i <= 5; i++) book.appendStream(book.files.fast, { id: `f_${i}`, at: i })
  // 模拟快层裁旧：文件只剩尾 2 行（影子账里 5 行都还在——历史不算差）
  const keep = readFileSync(book.files.fast, 'utf8').split('\n').filter(Boolean).slice(-2)
  writeFileSync(book.files.fast, `${keep.join('\n')}\n`, 'utf8')
  const report = reconcileSqlite({ streamFiles: [book.files.fast], memoryFile: book.files.memory, store: mirror })
  assert.equal(report.ok, true, JSON.stringify(report.streams, null, 2))
  assert.equal(report.streams[0].jsonlCount, 2)
  assert.equal(report.streams[0].dbCount, 5)
}))

test('历史回填：中途开启镜像——存量账先回填，再双写，对账零差异', () => withTmp((dir, track) => {
  const { log } = quietLog()
  // 第一阶段：没开镜像的账本，先攒下历史（节点 + 原话流）
  const book = createBook({ dataDir: dir, log, dshHome: dir })
  loadBook(book)
  const old1 = makeNode({ id: 'n_old1', text: '开镜像前的老账一', kind: 'fact' }, Date.now())
  const old2 = makeNode({ id: 'n_old2', text: '开镜像前的老账二', kind: 'fact' }, Date.now() + 1)
  book.nodes.push(old1, old2)
  assert.equal(saveNodes(book), true)
  appendJsonLine(book.files.lines, { id: 'm_old1', at: 10, text: '老原话' })
  appendJsonLine(book.files.lines, { id: 'm_old2', at: 20, text: '老原话二' })

  // 第二阶段：开镜像 → 回填 → 新写入走收口
  const mirror = track(openSqliteStore(dir, { log }))
  assert.equal(mirror.seedStream(book.files.lines), true, '首轮回填发生')
  mirror.saveMemories(book.nodes)
  book.mirror = mirror
  const fresh = makeNode({ id: 'n_new', text: '开镜像后的新账', kind: 'fact' }, Date.now() + 2)
  book.nodes.push(fresh)
  assert.equal(saveNodes(book), true)
  book.appendStream(book.files.lines, { id: 'm_new1', at: 30, text: '新原话' })

  // 回填幂等：再 seed 一次不许重播
  assert.equal(mirror.seedStream(book.files.lines), false, '存量已回填，跳过')
  assert.equal(mirror.streamRows(book.files.lines).length, 3, '两老一新，没有双份')

  const report = reconcileSqlite({
    streamFiles: [book.files.lines, book.files.emotion],
    memoryFile: book.files.memory,
    store: mirror,
  })
  assert.equal(report.ok, true, JSON.stringify(report, null, 2))
  assert.equal(report.memories.dbCount, 3)
}))

test('收口：book.appendStream 不带镜像时主账照写（向后兼容）', () => withTmp((dir) => {
  const { log } = quietLog()
  const book = createBook({ dataDir: dir, log, dshHome: dir })
  loadBook(book)
  book.appendStream(book.files.echo, { id: 'e_none', at: 1 })
  assert.ok(readFileSync(book.files.echo, 'utf8').includes('e_none'), '无镜像主账照写')
}))
