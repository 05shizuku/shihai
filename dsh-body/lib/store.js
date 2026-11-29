/**
 * store.js —— 落盘相关：状态文件、饭钱账本、外部心情事件、日志
 *
 * 只用 node 内置模块。插件是 link 安装（软链接到 profile 外），
 * 依赖解析找不到 profile 的 node_modules，所以**不能**引第三方包。
 */

import { appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, writeFileSync, writeSync } from 'node:fs'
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
  renameSync(tmp, file)
}

// ---- 单例闸（批 D4，2026-11-25）：同一家目录同时只许一个实例 tick ----
// 双跑会把情绪事件双倍折算、topup 双记、饭点双扣、body-events 双行。
// 新实例总是接管，旧实例在下一拍读到锁换了主人就让位（与 dsh-remember 同款，各自独立安装不互 import）。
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
 * 外部心情事件（别的插件/脚本往 mood-events.jsonl 追加行）：
 *   {"kind":"praise|insult|comment|sad","text":"...","from":"..."}
 * 只读尚未消费过的行，返回新的行下标。
 */
export function readMoodEvents(file, fromIndex = 0) {
  const text = readTextSafe(file)
  if (text == null) {
    // R1（R1C-03）：文件在但读不动（blocked）≠ 文件不在（合法空）—— 游标拨号据此决定
    // 要不要挂校准旗（无脑拨 0 会在恢复后全量重放几周情绪）。
    let blocked = false
    try { blocked = existsSync(file) } catch { blocked = false }
    return { events: [], nextIndex: fromIndex, blocked }
  }
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  const start = Number.isFinite(fromIndex) && fromIndex > 0 ? fromIndex : 0
  const events = []
  for (const line of lines.slice(start)) {
    try {
      const j = JSON.parse(line)
      if (j && typeof j === 'object') events.push(j)
    } catch {
      /* 坏行跳过，不算崩 */
    }
  }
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
