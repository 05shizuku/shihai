/**
 * 文件与路径。零依赖，只用 node 内置。
 *
 * 这里的取舍：账本要经得起「写一半断电」。节点表用 .tmp + rename 原子换；
 * 原话层是 append-only，一行一条，坏了也只坏一行。
 */

import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { appendFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, normalize, resolve, sep } from 'node:path'

export function resolveDshHome() {
  const fromEnv = String(process.env.DSH_HOME ?? '').trim()
  if (fromEnv) return fromEnv
  return join(homedir(), '.dsh')
}

export function ensureDir(dir) {
  try {
    mkdirSync(dir, { recursive: true })
  } catch {
    /* 已经有了或者建不了，后面的写入会自己报错 */
  }
}

export function readTextSafe(file, fallback = '') {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return fallback
  }
}

export function readJsonSafe(file, fallback = null) {
  try {
    const raw = readFileSync(file, 'utf8')
    // BOM 剥离（批 D2）：记事本存一次带 BOM 的配置，JSON.parse 就炸——隔离名单静默放空的病根
    const value = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw)
    return value ?? fallback
  } catch {
    return fallback
  }
}

/**
 * 读坏了沿用上一份好的 —— 段构建宁可旧一拍，不能空一轮。
 *
 * 2026-11-12 晚：自我段（【我】【还没定的】【我记得的】）瞬时断供连续四回现行，
 * 形状全是「读账本的段消失、读快层的段照常」，一两轮后原样回来。
 * 病根＝memory.json 读的瞬间撞上镜像/拷贝（sync 每分钟一轮），readJsonSafe
 * 返回 null → 节点表空 → 段空 → billion-context 锚相似度跌破 0.7 整个换锚。
 * 这层兜底：读成功就记进 lastGood，读失败/读出 null 就还上一份好的。
 * 原子写（tmp+rename）保证读到的要么是旧整本要么是新整本，粘住只救瞬时故障。
 */
const lastGoodJson = new Map()

export function readJsonSafeSticky(file, fallback = null) {
  try {
    const raw = readFileSync(file, 'utf8')
    // BOM 剥离（批 D2）：记事本存一次带 BOM 的配置，JSON.parse 就炸——隔离名单静默放空的病根
    const value = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw)
    if (value != null) {
      lastGoodJson.set(file, value)
      return value
    }
    return lastGoodJson.get(file) ?? fallback
  } catch {
    return lastGoodJson.get(file) ?? fallback
  }
}

/**
 * 原子写：tmp + rename，**先 fsync 再 rename**。
 * 「写一半断电」要真兜得住，得保证数据落盘之后才换名 —— 不 fsync 的话，
 * rename 成功了、内容还躺在页缓存里，掉电就是空文件（2026-11-15 审查修的）。
 * fsync 失败就吞掉继续（个别文件系统不支持对文件 fsync）—— tmp 留着、
 * 原文件没动，下一次写重来；真掉电兜不住的场景换文件系统才兜得住。
 */
export function atomicWriteJson(file, data, mode = 0o600) {
  ensureDir(dirname(file))
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  const body = `${JSON.stringify(data, null, 2)}\n`
  const fd = openSync(tmp, 'w', mode)
  try {
    writeSync(fd, Buffer.from(body, 'utf8'))
    try {
      fsyncSync(fd)
    } catch {
      /* 个别文件系统不支持对文件 fsync —— 内容已写，rename 照走 */
    }
  } finally {
    closeSync(fd)
  }
  try {
    renameSync(tmp, file)
  } catch (err) {
    try { rmSync(tmp, { force: true }) } catch { /* 尽力清残骸 */ } // R2（R1C-23 同族）：rename 失败不留 tmp 残骸
    throw err
  }
}

/**
 * 只数行数，不解析 —— 设置页轮询只为报个计数，别为它把整本账 JSON.parse 一遍。
 * 坏行也占一行（跟 readJsonLines 的输入一致，只是少了容错差）。
 */
export function countLines(file) {
  try {
    const raw = readFileSync(file, 'utf8')
    let n = 0
    for (let i = 0; i < raw.length; i += 1) {
      if (raw.charCodeAt(i) === 10) n += 1
    }
    return raw.length && !raw.endsWith('\n') ? n + 1 : n
  } catch {
    return 0
  }
}

/** 原话层：一行一条 JSON，只加不改 */
export function appendJsonLine(file, value, mirror) {
  ensureDir(dirname(file))
  appendFileSync(file, `${JSON.stringify(value)}\n`, { encoding: 'utf8', mode: 0o600 })
  // R14-S1 双写：影子账跟着记一行（读仍是 JSONL；镜像失败不碍主账，差额对账器抓）。
  if (mirror) {
    try {
      mirror.appendStream(file, value)
    } catch {
      /* 镜像内部已兜底记日志；这里再兜一层，绝不往上抛砸了主账路径 */
    }
  }
}

/**
 * 副本的裁旧：只留文件里最新的 maxLines 行（按文件顺序，尾部是新的）。
 * 超过就整本重写（tmp + rename），没超过一行都不动。返回留下的行数；-1 = 没动/不该动。
 * 用在快层抄本这种「可再生的副本」上 —— 原话层和 echo 档永远只增，不走这里。
 */
export function keepTailLines(file, maxLines) {
  try {
    const n = Number(maxLines)
    if (!Number.isFinite(n) || n <= 0) return -1
    if (!exists(file)) return -1
    const raw = readTextSafe(file, '')
    if (!raw) return -1
    const lines = raw.split('\n').filter((l) => l.trim())
    if (lines.length <= n) return lines.length
    const kept = lines.slice(-n)
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmp, `${kept.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 })
    try {
      renameSync(tmp, file)
    } catch (err) {
      try { rmSync(tmp, { force: true }) } catch { /* 尽力清残骸 */ } // R2（R1C-23 同族）：rename 失败不留 tmp 残骸
      throw err
    }
    return kept.length
  } catch {
    return -1
  }
}

/** 读一行一条 JSON 的文件；坏行跳过，不因为一行坏了丢整本 */
export function readJsonLines(file, maxLines = 0) {
  let text = readTextSafe(file, '')
  if (!text) return []
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1) // BOM 剥离（R1A-12，批 D2 家族）：jsonl 首行带 BOM 会整行解析失败被当坏行静默丢
  let lines = text.split('\n').filter(Boolean)
  if (maxLines > 0) lines = lines.slice(-maxLines)
  const out = []
  for (const line of lines) {
    try {
      out.push(JSON.parse(line))
    } catch {
      /* 坏行跳过 */
    }
  }
  return out
}

/**
 * 从某个字节偏移往后读「一行一条 JSON」的文件 —— 只取新追加的行。
 *
 * 为什么用偏移不用行号：文件是 append-only 的，偏移能保证只读新行，
 * 不用每次把整个文件读一遍。半行（还没写完的尾巴）留在原地等下次，
 * 绝不把没写完的一行当成一条数据。
 *
 * 文件被截断或换过（size < offset）就从头重读，并把 reset 标出来。
 */
export function readJsonLinesFrom(file, fromOffset = 0) {
  let size = 0
  try {
    size = statSync(file).size
  } catch {
    return { rows: [], next: 0, reset: false, exists: false }
  }
  let offset = Math.max(0, Number(fromOffset) || 0)
  let reset = false
  if (offset > size) {
    offset = 0
    reset = true
  }
  if (size <= offset) return { rows: [], next: offset, reset, exists: true }
  let buf = null
  try {
    const len = size - offset
    buf = Buffer.alloc(len)
    const fd = openSync(file, 'r')
    try {
      readSync(fd, buf, 0, len, offset)
    } finally {
      closeSync(fd)
    }
  } catch {
    return { rows: [], next: offset, reset, exists: true }
  }
  // 找最后一个换行字节：换行之前的是完整行，换行之后是还没写完的尾巴
  let lastNl = -1
  for (let i = buf.length - 1; i >= 0; i -= 1) {
    if (buf[i] === 0x0a) {
      lastNl = i
      break
    }
  }
  const complete = lastNl >= 0 ? buf.subarray(0, lastNl) : Buffer.alloc(0)
  let text = complete.toString('utf8')
  if (offset === 0 && text.charCodeAt(0) === 0xfeff) text = text.slice(1) // BOM 剥离（R1A-12）：BOM 只在文件头，offset>0 不可能有
  const rows = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      rows.push(JSON.parse(line))
    } catch {
      /* 坏行跳过 */
    }
  }
  const next = lastNl >= 0 ? offset + lastNl + 1 : offset
  return { rows, next, reset, exists: true, pending: lastNl < buf.length - 1 }
}

/** 文件大小（字节）。 */
export function fileSize(file) {
  try {
    return statSync(file).size
  } catch {
    return 0
  }
}

// ---- 单例闸（批 D4，2026-11-25）：同一家目录同时只许一个实例干活 ----
// HMR 窗口/误双开时，新实例总是接管（「新代码赢」），旧实例在下一拍读到锁换了主人就停手。
// 防：节点表互覆丢账、双心跳同事件双叫醒、工具双写。文件就是公告牌，id 对不上 = 让位。
//
// R3 批 B（G-2 §0.7）：claimInstance 扩 { takeover } 选项——默认 true 保 D4 行为逐位不变；
// takeover:false = 服务非接管式 claim（12741 服务壳专用）：先读既有锁，锁在且持锁进程活着
// → 抛 InstanceLockedError 拒绝启动（绝不偷锁）；pid 已死 = 陈旧锁，接管写入并在返回值标
// stale（防陈旧锁永久堵门——对规格的合理补全，报告记因）。instanceStillOwner 语义不动。
export class InstanceLockedError extends Error {
  constructor(message, info) {
    super(message)
    this.name = 'InstanceLockedError'
    this.info = info ?? null
  }
}

/** pid 探测：ESRCH = 没这进程（已死）；EPERM = 在但没权限发信号（算活着）。 */
function instancePidAlive(pid) {
  const p = Number(pid)
  if (!Number.isFinite(p) || p <= 0) return false
  try {
    process.kill(p, 0)
    return true
  } catch (err) {
    return err?.code !== 'ESRCH'
  }
}

export function claimInstance(homeDir, opts = {}) {
  const takeover = !(opts && typeof opts === 'object' && opts.takeover === false)
  const lockFile = join(homeDir, 'instance.lock')
  let stale = false
  if (!takeover) {
    const existing = readJsonSafe(lockFile, null)
    const pid = Number(existing?.pid)
    if (Number.isFinite(pid) && pid > 0) {
      if (instancePidAlive(pid)) {
        throw new InstanceLockedError(
          `单例闸：账本锁已有人占着（pid ${pid}，锁文件 ${lockFile}）——本次以非接管方式启动，拒绝偷锁（G-2 §0.7：inline 与 service 不许同 dataDir 同跑）。`,
          { lockFile, pid, id: String(existing.id ?? '') },
        )
      }
      stale = true // 持锁进程已死：陈旧锁，下面照常接管写入
    }
  }
  const mine = { pid: process.pid, at: Date.now(), id: `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` }
  atomicWriteJson(lockFile, mine)
  return stale ? { lockFile, id: mine.id, stale: true } : { lockFile, id: mine.id }
}

export function instanceStillOwner(lock) {
  if (!lock || !lock.lockFile) return true
  const cur = readJsonSafe(lock.lockFile, null)
  return Boolean(cur && cur.id === lock.id)
}

export function normPath(p) {
  const s = String(p ?? '').trim()
  if (!s) return ''
  return normalize(resolve(s)).replace(/[\\/]+$/, '').toLowerCase()
}

export function isUnder(child, parent) {
  const c = normPath(child)
  const p = normPath(parent)
  if (!c || !p) return false
  return c === p || c.startsWith(p.endsWith(sep) ? p : p + sep)
}

/** 日志：超过 maxBytes 就滚成 .1，不无限长 */
export function makeFileLogger(file, { maxBytes = 512 * 1024, prefix = 'dsh-remember' } = {}) {
  try {
    if (fileSize(file) > maxBytes) {
      const rolled = `${file}.1`
      try {
        renameSync(file, rolled)
      } catch {
        /* 滚不动就算了 */
      }
    }
  } catch {
    /* ignore */
  }
  return (line) => {
    try {
      ensureDir(dirname(file))
      appendFileSync(file, `${new Date().toISOString()} [${prefix}] ${String(line)}\n`, 'utf8')
    } catch {
      /* 日志写不进去不该让插件崩 */
    }
  }
}

export function tailLines(file, n = 10, maxBytes = 65536) {
  try {
    const size = statSync(file).size
    if (size <= 0) return []
    const start = Math.max(0, size - maxBytes)
    const len = size - start
    const buf = Buffer.alloc(len)
    const fd = openSync(file, 'r')
    try {
      readSync(fd, buf, 0, len, start)
    } finally {
      closeSync(fd)
    }
    const text = buf.toString('utf8')
    const lines = text.split('\n').filter(Boolean)
    return lines.slice(-n)
  } catch {
    return []
  }
}

export function exists(file) {
  try {
    return existsSync(file)
  } catch {
    return false
  }
}

/** 宿主里 agent 的会话 id / cwd —— 字段名随版本挪过，四路都试 */
export function agentSessionId(agent) {
  return String(agent?.session?.header?.id ?? agent?.session?.id ?? agent?.id ?? '').trim()
}

export function agentCwd(agent) {
  return String(
    agent?.session?.header?.cwd ?? agent?.header?.cwd ?? agent?.session?.cwd ?? agent?.cwd ?? '',
  ).trim()
}
