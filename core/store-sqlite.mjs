// SQLite 镜像引擎（R14-S1，2026-12-17）——零依赖，只用 node:sqlite。
//
// 设计稿：docs/R14-骨架升级设计稿.md §三/§四。双写期的定位要念清楚：
//   · JSONL/JSON 仍是真源，读面一行不切（S2 才切）；
//   · 本库是**影子账**——镜像写失败绝不许碰主账（调用方 catch，本模块内部也兜），
//     漏写的差额由对账器（reconcile-sqlite.mjs）抓出来；
//   · 崩溃语义照抄账本家族：库打不开/版本更新 → 备份后原地重建或放弃镜像，
//     「镜像坏了」永远不等于「账本坏了」。
//
// schema v1（设计稿 §四 + 施工微调，微调记录在 docs/R14-骨架升级设计稿.md §四·施工注记）：
//   · events 加 stream 列（哪个流：lines/emotion/echo/vikarma/fast/intent/mood-events）
//   · events.id 不加 UNIQUE（JSONL 允许跨流行同 id，唯一性由各流语义层保证）
//   · events/memories 各加 md5 列（对账器逐行比对的锚，md5(JSON.stringify(x))）

import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs'
import { basename, join } from 'node:path'

export const SQLITE_SCHEMA_VERSION = 1

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  stream TEXT NOT NULL,
  id TEXT,
  type TEXT,
  at INTEGER NOT NULL,
  payload TEXT NOT NULL,
  md5 TEXT NOT NULL,
  correlation_id TEXT
);
CREATE INDEX IF NOT EXISTS events_stream_seq ON events(stream, seq);
CREATE INDEX IF NOT EXISTS events_id ON events(id) WHERE id IS NOT NULL;
CREATE TABLE IF NOT EXISTS intents (
  id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  title TEXT NOT NULL,
  next_step TEXT,
  status TEXT NOT NULL,
  depends_on TEXT,
  last_receipt TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  generation INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  weight REAL NOT NULL,
  at INTEGER NOT NULL, last_at INTEGER,
  audience TEXT, slot TEXT, context TEXT,
  source TEXT, verification_status TEXT,
  private INTEGER NOT NULL DEFAULT 0,
  sealed INTEGER NOT NULL DEFAULT 0,
  superseded INTEGER NOT NULL DEFAULT 0,
  transformed INTEGER NOT NULL DEFAULT 0,
  anchor INTEGER NOT NULL DEFAULT 0,
  anchor_why TEXT,
  mood TEXT,
  refs TEXT, tags TEXT,
  body TEXT NOT NULL,
  md5 TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL, actor TEXT NOT NULL,
  action TEXT NOT NULL, detail TEXT
);
`

function md5(text) {
  return createHash('md5').update(text, 'utf8').digest('hex')
}

/** 流名 = 文件基名去 .jsonl（lines/emotion/echo/vikarma/fast/intent/mood-events）。 */
export function streamNameOfFile(file) {
  return basename(String(file)).replace(/\.jsonl$/i, '')
}

function int01(v) {
  return v ? 1 : 0
}

/**
 * 打开（或原地重建）一个数据目录的 SQLite 影像库。
 * 返回镜像 store；打不开/版本更新时返回 null（镜像禁用，主账照旧）。
 * @param {string} dataDir - 账本数据目录（memory.sqlite 落这里）
 * @param {{ log?: Function }} opts
 */
export function openSqliteStore(dataDir, { log = () => {} } = {}) {
  try {
    mkdirSync(dataDir, { recursive: true })
  } catch {
    /* 建不了就让下面的 open 自己报 */
  }
  const file = join(dataDir, 'memory.sqlite')

  const open = () => {
    const db = new DatabaseSync(file)
    try {
      db.exec('PRAGMA journal_mode = WAL')
      db.exec('PRAGMA synchronous = NORMAL')
      db.exec(SCHEMA_SQL)
      return db
    } catch (err) {
      // 半开句柄必须自己收掉：Windows 上它顶住 rename，重建路径会整条瘸掉
      // （R14-S1 损坏自愈测试钉抓的）。
      try { db.close() } catch { /* 尽力关 */ }
      throw err
    }
  }

  let db
  try {
    db = open()
  } catch (err) {
    // 库打不开（损坏/半截写）：备份残骸，原地重建——镜像可再生，真源在 JSONL。
    // 残 WAL/-shm 也要一起挪走：新库配旧 WAL 照样打不开（R14-S1 测试钉抓的）。
    const stamp = `${process.pid}.${Date.now()}`
    const bak = `${file}.corrupt-${stamp}.bak`
    try {
      if (existsSync(file)) copyFileSync(file, bak)
      if (existsSync(`${file}-wal`)) copyFileSync(`${file}-wal`, `${bak}-wal`)
      if (existsSync(`${file}-shm`)) copyFileSync(`${file}-shm`, `${bak}-shm`)
      try { renameSync(file, `${file}.retired-${stamp}`) } catch { /* rename 不动就硬重建 */ }
      try { if (existsSync(`${file}-wal`)) renameSync(`${file}-wal`, `${file}-wal.retired-${stamp}`) } catch { /* 尽力挪 */ }
      try { if (existsSync(`${file}-shm`)) renameSync(`${file}-shm`, `${file}-shm.retired-${stamp}`) } catch { /* 尽力挪 */ }
      db = open()
      log(`SQLite 镜像库打不开（${String(err?.message ?? err).slice(0, 120)}）——残骸备份 ${basename(bak)}，已原地重建`)
    } catch (err2) {
      log(`SQLite 镜像放弃（重建也失败：${String(err2?.message ?? err2).slice(0, 120)}）——双写禁用，主账照旧`)
      try { db?.close() } catch { /* 尽力关 */ }
      return null
    }
  }

  // 版本门：盘上库比本构建新 → 不镜像（老代码写新库会写坏协议）。
  try {
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get('schema_version')
    const onDisk = row === undefined ? SQLITE_SCHEMA_VERSION : Number(row.value)
    if (!Number.isFinite(onDisk) || onDisk > SQLITE_SCHEMA_VERSION) {
      log(`SQLite 镜像库 schema 版本更新（盘上 ${row?.value ?? '?'} > 本构建 ${SQLITE_SCHEMA_VERSION}）——双写禁用，主账照旧`)
      db.close()
      return null
    }
    db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run('schema_version', String(SQLITE_SCHEMA_VERSION))
  } catch (err) {
    log(`SQLite 镜像 meta 初始化失败（${String(err?.message ?? err).slice(0, 120)}）——双写禁用，主账照旧`)
    try { db.close() } catch { /* 尽力关 */ }
    return null
  }

  const stmtAppend = db.prepare(
    'INSERT INTO events(stream, id, type, at, payload, md5, correlation_id) VALUES(?, ?, ?, ?, ?, ?, ?)',
  )
  const stmtSaveMemory = db.prepare(`
    INSERT INTO memories(id, kind, text, weight, at, last_at, audience, slot, context,
      source, verification_status, private, sealed, superseded, transformed, anchor, anchor_why,
      mood, refs, tags, body, md5)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      kind=excluded.kind, text=excluded.text, weight=excluded.weight, at=excluded.at,
      last_at=excluded.last_at, audience=excluded.audience, slot=excluded.slot,
      context=excluded.context, source=excluded.source,
      verification_status=excluded.verification_status, private=excluded.private,
      sealed=excluded.sealed, superseded=excluded.superseded, transformed=excluded.transformed,
      anchor=excluded.anchor, anchor_why=excluded.anchor_why, mood=excluded.mood,
      refs=excluded.refs, tags=excluded.tags, body=excluded.body, md5=excluded.md5
  `)
  const stmtAudit = db.prepare('INSERT INTO audit(at, actor, action, detail) VALUES(?, ?, ?, ?)')

  /** 镜像内部兜底：写失败记日志返回 false，绝不往上抛砸了主账路径。
   *  fn 的返回值要透传（seedStream 的 false = 幂等跳过，不许被吞——R14-S1 钉）。 */
  const guarded = (fn, what) => {
    try {
      return fn() ?? true
    } catch (err) {
      log(`SQLite 镜像 ${what} 失败（${String(err?.message ?? err).slice(0, 120)}）——本条没进影子账，对账器会抓`)
      return false
    }
  }

  const store = {
    /** 影子账文件路径（对账器/工具要用）。 */
    file,

    /**
     * 追加一条流事件（与 appendJsonLine 同参同刻调用）。payload 存
     * JSON.stringify(value)——与 JSONL 行字节一致，对账才比得上。
     */
    appendStream(file, value) {
      return guarded(() => {
        const payload = JSON.stringify(value)
        const v = value && typeof value === 'object' ? value : {}
        stmtAppend.run(
          streamNameOfFile(file),
          typeof v.id === 'string' && v.id ? v.id : null,
          typeof v.type === 'string' && v.type ? v.type : (typeof v.kind === 'string' && v.kind ? v.kind : null),
          Number.isFinite(v.at) ? v.at : Date.now(),
          payload,
          md5(payload),
          typeof v.correlationId === 'string' && v.correlationId ? v.correlationId : null,
        )
      }, 'appendStream')
    },

    /**
     * 节点表镜像（saveNodes 同刻调用）：单事务整表对齐——
     * 先删差量再 upsert，库内永远等于最后一次成功落盘的 memory.json。
     */
    saveMemories(nodes) {
      return guarded(() => {
        const list = Array.isArray(nodes) ? nodes : []
        db.exec('BEGIN IMMEDIATE')
        try {
          db.exec('DELETE FROM memories')
          for (const node of list) {
            const body = JSON.stringify(node ?? {})
            stmtSaveMemory.run(
              String(node?.id ?? ''),
              String(node?.kind ?? ''),
              String(node?.text ?? ''),
              Number(node?.weight ?? 0),
              Number(node?.at ?? 0),
              node?.lastAt === undefined || node?.lastAt === null ? null : Number(node.lastAt),
              node?.audience ?? null,
              node?.slot ?? null,
              node?.context ?? null,
              node?.source ?? null,
              node?.verificationStatus ?? null,
              int01(node?.private),
              int01(node?.sealed),
              int01(node?.superseded),
              int01(node?.transformed),
              int01(node?.anchor),
              node?.anchorWhy ?? null,
              node?.moodAt === undefined || node?.moodAt === null ? null : JSON.stringify(node.moodAt),
              Array.isArray(node?.refs) ? JSON.stringify(node.refs) : (node?.refs ?? null),
              Array.isArray(node?.tags) ? JSON.stringify(node.tags) : (node?.tags ?? null),
              body,
              md5(body),
            )
          }
          db.exec('COMMIT')
        } catch (err) {
          try { db.exec('ROLLBACK') } catch { /* 尽力回滚 */ }
          throw err
        }
      }, 'saveMemories')
    },

    /** 审计一行。 */
    appendAudit({ actor, action, detail } = {}) {
      return guarded(() => {
        stmtAudit.run(Date.now(), String(actor ?? ''), String(action ?? ''), detail === undefined ? null : String(detail))
      }, 'appendAudit')
    },

    /**
     * 历史回填（R14-S1·审查补）：中途开启镜像时，盘上流已有存量——
     * 该流影子表为空才回填（重启/重复调用幂等跳过）；文件不存在 = 空流。
     * 行 payload 存**原始行文本**（字节与 JSONL 一致，对账才比得上）。
     */
    seedStream(file) {
      return guarded(() => {
        const stream = streamNameOfFile(file)
        const existing = db.prepare('SELECT COUNT(*) AS c FROM events WHERE stream = ?').get(stream).c
        if (existing > 0) return false
        let text = ''
        try {
          text = readFileSync(file, 'utf8')
        } catch {
          return false
        }
        if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
        for (const line of text.split('\n')) {
          if (line === '') continue
          let v = {}
          try { v = JSON.parse(line) } catch { /* 坏行也入影子账——对账比的是字节 */ }
          stmtAppend.run(
            stream,
            typeof v.id === 'string' && v.id ? v.id : null,
            typeof v.type === 'string' && v.type ? v.type : (typeof v.kind === 'string' && v.kind ? v.kind : null),
            Number.isFinite(v.at) ? v.at : 0,
            line,
            md5(line),
            null,
          )
        }
        return true
      }, 'seedStream')
    },

    /** 读一个流的全部镜像行（seq 序）——对账器/测试用。 */
    streamRows(file) {
      return db.prepare('SELECT * FROM events WHERE stream = ? ORDER BY seq').all(streamNameOfFile(file))
    },

    /** 读节点表全部镜像行（id 序）——对账器/测试用。 */
    memoryRows() {
      return db.prepare('SELECT * FROM memories ORDER BY id').all()
    },

    /** meta 读（测试用）。 */
    meta(key) {
      const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(String(key))
      return row === undefined ? undefined : row.value
    },

    close() {
      try { db.close() } catch { /* 尽力关 */ }
    },
  }
  return store
}
