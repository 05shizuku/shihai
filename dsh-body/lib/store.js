/**
 * store.js —— 落盘相关：状态文件、饭钱账本、外部心情事件、日志
 *
 * 只用 node 内置模块。插件是 link 安装（软链接到 profile 外），
 * 依赖解析找不到 profile 的 node_modules，所以**不能**引第三方包。
 */

import { appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'

export function resolveDshHome() {
  const env = process.env.DSH_HOME
  if (env && String(env).trim()) return String(env).trim()
  return join(homedir(), '.dsh')
}

export function readTextSafe(file) {
  try {
    if (!file || !existsSync(file)) return null
    const raw = readFileSync(file, 'utf8')
    // R1（R1C-05）：BOM 剥离（批 D2 家族）—— PS 5.1 存一次带 BOM 的 config.json，
    // 覆盖层整体静默失效（denyRoots 静默消失最重）。剥在 readTextSafe 一处，全家读口都吃到。
    return raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
  } catch {
    return null
  }
}

export function readJsonSafe(file, fallback = null) {
  const text = readTextSafe(file)
  if (text == null) return fallback
  try {
    const j = JSON.parse(text)
    return j == null ? fallback : j
  } catch {
    return fallback
  }
}

/**
 * 原子写：tmp + rename，先 fsync 再换名（跟 dsh-remember 同步修的）。
 * tmp 名带 pid —— 双实例（热重载窗口）不再互踩对方的临时文件。
 */
export function atomicWriteJson(file, data) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp` // tmp 带时刻（批 D5）：与 protocol 同款唯一性
  const fd = openSync(tmp, 'w')
  try {
    writeSync(fd, Buffer.from(JSON.stringify(data, null, 2), 'utf8'))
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

// ---- 单例闸（批 D4，2026-11-25）：同一家目录同时只许一个实例 tick ----
// 双跑会把情绪事件双倍折算、topup 双记、饭点双扣、body-events 双行。
// 新实例总是接管，旧实例在下一拍读到锁换了主人就让位（与 dsh-remember 同款，各自独立安装不互 import）。
//
// R3 批 B（G-2 §0.7）：claimInstance 扩 { takeover } 选项——默认 true 保 D4 行为逐位不变；
// takeover:false = 服务非接管式 claim（12741 服务壳专用）：先读既有锁，锁在且持锁进程活着
// → 抛 InstanceLockedError 拒绝启动（绝不偷锁）；pid 已死 = 陈旧锁，接管写入并在返回值标
// stale（防陈旧锁永久堵门——对规格的合理补全，报告记因）。instanceStillOwner 语义不动。
// 双源纪律：本函数族与 dsh-remember/lib/store.js 逐字同源双拷，扩参两边一起改。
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

/**
 * 状态文件读取；坏文件不让插件崩，退回默认值。
 *
 * 2026-11-27（跟 dsh-look 同款体检）：以前「文件存在但读不出」会静默退回默认值——
 * 身体数值悄悄重置，谁也不知情。现在照 dsh-remember 批 D1 的三道护栏：
 * 文件存在但读不出 → 亮灯（onProblem 回调）+ 留证（坏文件改名 .bad-时间戳）+ 默认起步。
 * 文件不存在 = 合法首次启动，不响。
 */
export function loadState(file, nowMs, makeDefault, onProblem = null) {
  // 先分清「读不到」（IO/锁：EBUSY、杀软锁——readJsonSafe 的 catch 把它和真坏吞成
  // 同一个 null）与「读出来但认不出」（真坏）。坏文件改名这条路挂在所有读路径上时，
  // 一次瞬时读失败就会把好文件改名、身体清零（2026-11-28 审核拆分）：只有真坏才动文件。
  let raw = null
  let broken = false
  const present = Boolean(file) && existsSync(file)
  if (present) {
    let text = null
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      text = null
    }
    if (text != null) {
      // R14-S1 审查轮（P2#5）：BOM 剥离——R1C-05「全家读口都吃到」纪律；
      // 记事本存一次带 BOM 的 state.json 会被判「真坏」→ 留证改名 + 五驱力清零。
      if (text.length > 0 && text.charCodeAt(0) === 0xfeff) text = text.slice(1)
      try {
        raw = JSON.parse(text)
        if (raw == null) raw = null
      } catch {
        broken = true
        raw = null
      }
    }
  }
  if (raw && Array.isArray(raw)) {
    // R1（R1C-01）：数组形态也是「账认不出来」—— typeof === 'object' 会放它穿过坏分支，
    // 静默返回「默认值+数字键」混合对象且 mood 游标不拨（几周情绪全量重放）。
    // README 鼓励手改 state.json，手滑存成数组是现实触发面；归入坏分支走留证+亮灯。
    broken = true
    raw = null
  }
  if (!raw || typeof raw !== 'object') {
    const empty = makeDefault(nowMs)
    if (present) {
      let kept = ''
      if (broken) {
        try {
          const stamp = new Date().toISOString().replace(/[:.]/g, '-')
          const bak = `${file}.bad-${stamp}.bak`
          renameSync(file, bak)
          kept = bak
        } catch {
          kept = ''
        }
      }
      try {
        // state 一并递出去（2026-11-28 审核补）：恢复默认时游标要由调用方拨到现有行数，
        // 不然 mood-events.jsonl 全量重放（几周的夸/骂一次性折进刚初始化的心情）。
        if (typeof onProblem === 'function') onProblem({ file, kept, broken, state: empty })
      } catch {
        /* 回调炸了不挡启动 */
      }
    }
    return empty
  }
  return { ...makeDefault(nowMs), ...raw }
}

/** 饭钱：读宿主自己的用量账本里的 lastBalance（元） */
export function readBalance(balanceFile, dshHome) {
  const file = balanceFile || join(dshHome, '.dshw-usage.json')
  const j = readJsonSafe(file, null)
  const b = Number(j?.lastBalance)
  return Number.isFinite(b) ? b : null
}

/**
 * 加饭（充值）金额的第二信号：宿主记账本里「按观测分开记的余额上升累计」（credits）。
 *
 * 背景（2026-12-25，账本 r_1bnsdea102v77）：余额是动态的——充值和 token 消耗同时跑，
 * 用 lastBalance 首尾净差反推充值，会把「充值 + 同段消耗」记小甚至抵成 0。宿主账本
 * （.dshw-usage.json 的 accounting.books）把每次观测的涨/落分开累计（creditUnits/debitUnits），
 * 这里只取上升面：两拍之间每个（账本, 日）的 credits 增量之和 = 观测到的到账额，不再被
 * 同段消耗相抵。仍不是平台回执——同一观测间隔内同时发生的充值+消耗还是净额。
 *
 * 返回 { `${scope}|${day}`: 累计到账(元) }（只留今天+昨天，键不会因剪枝回跳）；读不到/无记账 → null。
 */
export function readCreditSnapshot(balanceFile, dshHome, nowMs = Date.now()) {
  const file = balanceFile || join(dshHome, '.dshw-usage.json')
  const j = readJsonSafe(file, null)
  const books = j?.accounting?.books
  if (!books || typeof books !== 'object') return null
  const t = Number(nowMs)
  if (!Number.isFinite(t)) return null
  const bj = new Date(t + 8 * 3600000) // 宿主账本的 day 按北京时间记
  const today = bj.toISOString().slice(0, 10)
  const yesterday = new Date(bj.getTime() - 86400000).toISOString().slice(0, 10)
  const out = {}
  for (const [scope, book] of Object.entries(books)) {
    const days = book?.days
    if (!days || typeof days !== 'object') continue
    for (const [day, row] of Object.entries(days)) {
      if (day !== today && day !== yesterday) continue
      const units = Number(row?.creditUnits)
      if (!Number.isFinite(units) || units <= 0) continue
      out[`${scope}|${day}`] = Math.round(units) / 1e8 // creditUnits 是 1e-8 元
    }
  }
  return out
}

/**
 * 外部心情事件（别的插件/脚本往 mood-events.jsonl 追加行）：
 *   {"kind":"praise|insult|comment|sad","text":"...","from":"..."}
 * 只读尚未消费过的行，返回新的行下标。
 *
 * R2（R1C-06，2026-11-29）：尺寸游标尾读 —— mood-events.jsonl 是 append-only 只增文件，
 * 以前每拍全文件读入+全量切分，IO/CPU 随时间单调退化（外部脚本直灌一年即 MB 级/拍）。
 * 现在模块级 Map 记 {size, lineCount, endsClean}：
 *   · size 没变且游标已在行尾 → 直接空增量（最常见路径，不碰盘）；
 *   · 变大且上次读在整行边界 → 只读新增字节段整行切；
 *   · 变小（截断/重写）→ 全量重读并重置游标缓存；
 *   · 上次读停在半行（撕裂写）/ fromIndex 落在缓存行数之前（校准/探针路）→ 全量重读，行号口径不漂。
 * 返回契约 {events, nextIndex, blocked} 语义零变化（R1C-03 的校准旗依赖它）：
 * nextIndex 恒等于「文件当前非空行总数」，moodEventsConsumed 仍是行号口径；
 * blocked 仍是「文件在但读不动」。进程内 IO 优化，重启后全量重读一次可接受。
 */
const moodCursorCache = new Map() // file -> { size, lineCount, endsClean }

export function readMoodEvents(file, fromIndex = 0) {
  let stat = null
  try { stat = statSync(file) } catch { stat = null }
  if (!stat) {
    // R1（R1C-03）：文件在但读不动（blocked）≠ 文件不在（合法空）—— 游标拨号据此决定
    // 要不要挂校准旗（无脑拨 0 会在恢复后全量重放几周情绪）。
    let blocked = false
    try { blocked = existsSync(file) } catch { blocked = false }
    moodCursorCache.delete(file)
    return { events: [], nextIndex: fromIndex, blocked }
  }
  const start = Number.isFinite(fromIndex) && fromIndex > 0 ? fromIndex : 0
  const cached = moodCursorCache.get(file)

  // 快路：尺寸没变 + 上次停在整行边界 + 游标不落后于缓存行数。空增量，nextIndex 仍报真实行数。
  if (cached && cached.endsClean && stat.size === cached.size && start >= cached.lineCount) {
    return { events: [], nextIndex: cached.lineCount, blocked: false }
  }

  // 增量路：变大 + 上次读在整行边界（\n 是单字节，边界必然在字符中间之外）+ 非从零起读。
  if (
    cached && cached.endsClean && cached.size > 0 &&
    stat.size > cached.size && start >= cached.lineCount
  ) {
    let segment = null
    try {
      const fd = openSync(file, 'r')
      try {
        const len = stat.size - cached.size
        const buf = Buffer.alloc(len)
        const n = readSync(fd, buf, 0, len, cached.size)
        segment = buf.toString('utf8', 0, n)
      } finally {
        closeSync(fd)
      }
    } catch {
      segment = null // 读不动：落回 blocked 判定（与全量路同口径）
    }
    if (segment != null) {
      // R14-S1 审查轮（P2#3）：撕裂半行不消费——增量路只吃到**最后一个换行字节**，
      // 半行留在盘上等写完整后的下一拍（对齐 v2-events.mjs 的 0x0a 断句纪律；
      // 旧法把半行吃进游标，该行写完整后全量路 lines.slice(start) 已跳过它
      // → praise/insult/sprout 永久丢）。
      const lastNl = segment.lastIndexOf('\n')
      if (lastNl === -1) {
        return { events: [], nextIndex: cached.lineCount, blocked: false }
      }
      const consumedText = segment.slice(0, lastNl + 1)
      const pieces = consumedText.split(/\r?\n/).filter((l) => l.trim())
      const events = []
      const offsetInSeg = start - cached.lineCount // 游标领先缓存时（手改 state），跳过段内已消费的行
      pieces.forEach((line, i) => {
        if (i < offsetInSeg) return
        try {
          const j = JSON.parse(line)
          if (j && typeof j === 'object') events.push(j)
        } catch {
          /* 坏行跳过，不算崩（与全量路同口径） */
        }
      })
      moodCursorCache.set(file, {
        size: cached.size + Buffer.byteLength(consumedText, 'utf8'),
        lineCount: cached.lineCount + pieces.length,
        endsClean: true,
      })
      return { events, nextIndex: cached.lineCount + pieces.length, blocked: false }
    }
  }

  // 全量路：冷启动 / 截断变小 / 撕裂半行 / 游标落后（校准旗、load 探针）。
  const text = readTextSafe(file)
  if (text == null) {
    let blocked = false
    try { blocked = existsSync(file) } catch { blocked = false }
    return { events: [], nextIndex: fromIndex, blocked }
  }
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  const events = []
  for (const line of lines.slice(start)) {
    try {
      const j = JSON.parse(line)
      if (j && typeof j === 'object') events.push(j)
    } catch {
      /* 坏行跳过，不算崩 */
    }
  }
  moodCursorCache.set(file, { size: stat.size, lineCount: lines.length, endsClean: text.endsWith('\n') })
  return { events, nextIndex: lines.length, blocked: false }
}

export function loadOverrides(stateDir) {
  const j = readJsonSafe(join(stateDir, 'config.json'), null)
  return j && typeof j === 'object' ? j : {}
}

export function normPath(p) {
  let out = resolve(String(p ?? '')).replace(/[\\/]+$/, '')
  if (process.platform === 'win32') out = out.toLowerCase()
  return out
}

/** child 是否在 root 之下（含相等） */
export function isUnder(child, root) {
  if (!child || !root) return false
  const c = normPath(child)
  const r = normPath(root)
  if (!c || !r) return false
  return c === r || c.startsWith(r + sep) || c.startsWith(r + '/')
}

/** 把外部事件写在 schema 里的字段抄出来，方便日志 */
export function describeEvent(ev) {
  return `${String(ev?.kind ?? 'event')}:${String(ev?.text ?? '').slice(0, 40)}`
}

/** 简易文件日志；超过 512KB 直接重开，不让它长成怪物 */
export function makeFileLogger(file, sizeLimit = 512 * 1024) {
  return (line) => {
    try {
      mkdirSync(dirname(file), { recursive: true })
      if (existsSync(file) && statSync(file).size > sizeLimit) writeFileSync(file, '', 'utf8')
      appendFileSync(file, `${new Date().toISOString()} ${line}\n`, 'utf8')
    } catch {
      /* 写不进去就算了，日志不能反过来把插件拖死 */
    }
  }
}
