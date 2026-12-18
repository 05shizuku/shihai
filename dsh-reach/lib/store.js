/**
 * store.js —— 磁盘上那几件小东西：目录、原子写、日志、路径判断
 *
 * 为什么自己写一份（不复用 dsh-body 的）：两个插件各自独立安装、独立卸载，
 * 互相 import 会让"只装一个"变成"必须装两个"。这几个函数加起来不到一百行。
 */

import {
  appendFileSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

/** DSH 的 home：优先 DSH_HOME，其次 ~/.dsh */
export function resolveDshHome() {
  const env = String(process.env.DSH_HOME ?? '').trim()
  if (env) return resolve(env)
  return join(homedir(), '.dsh')
}

export function ensureDir(dir) {
  try {
    if (dir && !existsSync(dir)) mkdirSync(dir, { recursive: true })
  } catch {
    /* ignore: 目录建不出来，后面的写会自己报 */
  }
}

/**
 * 追加一行 JSONL（懒建目录）。G2 想起你冲动：share-queue.jsonl 的唯一写面——
 * 队列是只增不改的冲动账，收进账与结局都记在 state.json，文件行永不过改。
 * 返回 {ok:true} 或 {ok:false, error}（写失败要出声，不静默丢话）。
 */
export function appendLine(file, line) {
  try {
    ensureDir(dirname(file))
    appendFileSync(file, String(line).endsWith('\n') ? String(line) : String(line) + '\n', 'utf8')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: String(err?.message ?? err).slice(0, 200) }
  }
}

export function readTextSafe(file, fallback = '') {
  try {
    const raw = readFileSync(file, 'utf8')
    // R1（R1C-05）：BOM 剥离（批 D2 家族）—— PS 5.1 存一次带 BOM 的 config.json，
    // 覆盖层整体静默失效（denyRoots 静默消失最重）。剥在 readTextSafe 一处全家读口都吃到。
    return raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
  } catch {
    return fallback
  }
}

export function readJsonSafe(file, fallback = null) {
  const text = readTextSafe(file, '')
  if (!text) return fallback
  try {
    return JSON.parse(text)
  } catch {
    return fallback
  }
}

/** 文件在不在 */
export function fileExists(file) {
  try {
    return existsSync(file)
  } catch {
    return false
  }
}

/**
 * 坏文件留证：改名成 .bad-时间戳.bak，返回留证路径（失败返回空串）。
 * 2026-11-27（跟 dsh-look 同款体检）：文件读不出时先留证再起步，
 * 别让下一次正常写把坏现场盖掉。
 */
export function backupBadFile(file) {
  try {
    if (!file || !existsSync(file)) return ''
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const bak = `${file}.bad-${stamp}.bak`
    renameSync(file, bak)
    return bak
  } catch {
    return ''
  }
}

/** 删掉一个文件；删不掉也不算错（可能正被占着） */
export function removeFileSafe(file) {
  try {
    if (existsSync(file)) rmSync(file, { force: true })
    return true
  } catch {
    return false
  }
}

/**
 * 原子写 JSON：先写 .tmp 再 rename。
 * 权限 0600 —— POSIX 上收紧属主可读写；Windows（NTFS）忽略 POSIX mode，靠目录 ACL（R2（R1C-24，2026-11-29）注）。
 */
export function atomicWriteJson(file, data, mode = 0o600) {
  ensureDir(dirname(file))
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  const fd = openSync(tmp, 'w', mode)
  try {
    writeSync(fd, Buffer.from(JSON.stringify(data, null, 2), 'utf8'))
    try {
      fsyncSync(fd)
    } catch {
      /* 个别文件系统不支持对文件 fsync —— 内容已写，rename 照走（批 D5 对齐 protocol） */
    }
  } finally {
    closeSync(fd)
  }
  try {
    renameSync(tmp, file)
  } catch (err) {
    // R2（R1C-23，2026-11-29）：rename 抛错（Windows 目标被杀软/索引器占用）时 tmp 残留且
    // 幂等重试会换新 tmp 名，旧残骸永留 —— best-effort 清掉再抛，不吞错。
    try {
      rmSync(tmp, { force: true })
    } catch {
      /* 清不掉就算了，下一拍重试 */
    }
    throw err
  }
}

/** 统一成小写、正斜杠、无尾斜杠，用来比较"是不是同一棵树下面" */
export function normPath(p) {
  // R1（R1C-07）：先 resolve 再归一 —— `..`/相对段此前原样存活，isUnder 的前缀比对
  // 可被 `<root>\..\..` 骗过（denyRoots/targetRoot 隔离失效）。dsh-body 同名函数已用
  // resolve（body store.js normPath），本件照抄家族时漏了这一刀。
  let s = String(p ?? '').trim()
  if (!s) return ''
  try {
    s = resolve(s)
  } catch {
    /* 非法路径按原样比对（维持旧行为，不因路径怪而崩） */
  }
  return s
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase()
}

export function isUnder(child, parent) {
  const c = normPath(child)
  const p = normPath(parent)
  if (!c || !p) return false
  return c === p || c.startsWith(`${p}/`)
}

/** 简单的文件日志：超过 512KB 就滚成 .1，不会无限长 */
export function makeFileLogger(file, { maxBytes = 512 * 1024 } = {}) {
  return function log(line) {
    try {
      ensureDir(dirname(file))
      try {
        if (statSync(file).size > maxBytes) renameSync(file, `${file}.1`)
      } catch {
        /* 没有旧文件 / 被占用：无所谓 */
      }
      appendFileSync(file, `${new Date().toISOString()} [dsh-reach] ${line}\n`, 'utf8')
    } catch {
      /* 日志写不进去不能影响主流程 */
    }
  }
}

/** 读文件末尾 n 行（大文件只读尾巴，不整份读进来） */
export function tailLines(file, n = 10, maxBytes = 65536) {
  try {
    const size = statSync(file).size
    const start = Math.max(0, size - maxBytes)
    const len = size - start
    if (len <= 0) return []
    const buf = Buffer.alloc(len)
    const fd = openSync(file, 'r')
    try {
      readSync(fd, buf, 0, len, start)
    } finally {
      closeSync(fd)
    }
    const lines = buf.toString('utf8').split(/\r?\n/)
    if (start > 0) lines.shift()
    return lines.filter((l) => l !== '').slice(-n)
  } catch {
    return []
  }
}

// ---- 单例闸（2026-11-28 审核补，批 D4 家族）：同一家目录同时只许一个实例 tick ----
// reach 一直缺这道闸：HMR/双开时两个实例各自 tick、各自持内存态，state.json 被缓存对象
// 整体覆盖——旧实例会把新实例刚 reach_out 进盘的条目抹掉，唤醒池一天上限翻倍。
// 新实例总是接管；旧实例下一拍读到锁换了主人就让位（与 dsh-body / dsh-remember 同款，
// 各自独立安装不互 import，所以照抄一份）。
export function claimInstance(homeDir) {
  const lockFile = join(homeDir, 'instance.lock')
  const mine = { pid: process.pid, at: Date.now(), id: `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` }
  atomicWriteJson(lockFile, mine)
  return { lockFile, id: mine.id }
}

export function instanceStillOwner(lock) {
  if (!lock || !lock.lockFile) return true
  const cur = readJsonSafe(lock.lockFile, null)
  return Boolean(cur && cur.id === lock.id)
}

/** agent 的 sessionId：宿主的 Agent 接口只声明了 id，实际对象上有 session */
export function agentSessionId(agent) {
  return String(agent?.session?.header?.id ?? agent?.session?.id ?? agent?.id ?? '')
}

/** agent 的 cwd：dsh-body / dsh-fish 都用同一串兜底顺序取 */
export function agentCwd(agent) {
  return String(
    agent?.session?.header?.cwd ?? agent?.header?.cwd ?? agent?.session?.cwd ?? agent?.cwd ?? '',
  )
}
