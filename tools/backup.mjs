/**
 * tools/backup.mjs —— 识海数据家每日备份（R13-E12，2026-12-15，全量审查路 B·P1「备份
 * 停摆 7 天」的收编：原写侧是 amikar 侧 backup.mjs，器官退役后备份随之停摆——
 * backup-status.json 停 12-08、20.6MB 情绪账 + 主账一周无灾备）。
 *
 * 备什么（数据家 E:\大肥鱼\数据\home 三柜 + 桥现役数据家）：
 *   · .dsh-remember 全量（账本唯一真身：memory.json/lines/echo/emotion/os-rules/游标/锁）
 *   · shihai-shell 全量（会话账/凭据 0600/proactive/tasks）
 *   · .dsh-body 全量（身体状态与事件）
 *   · .dsh-qq-bridge：近 7 天增量（消息册 468MB 全量太重；robocopy /MAXAGE 增量语义=
 *     首跑全量后续只拷新变文件）+ 五个 keyfiles 永远全量（pending/seen/heartbeat/
 *     lastEventAt/config——挂起与活体证据不进增量窗口裁剪）。
 * 状态账：backup-status.json 写回 .dsh-remember（原形状 day/ok/files/bytes/durationMs/
 * error/at——星图账本统计区据此亮「备份 ✓/失败」，字段缺失=没跑过=不显示）。
 * 滚动：backup-<ts> 目录只留最新 --keep 份（缺省 14）。
 *
 * 跑法：node tools/backup.mjs [--dest <备份根>] [--keep <份数>]
 *   缺省备份根 = 数据家同级（E:\大肥鱼\数据\backup-*）；数据家解析同 data-home.mjs 三层。
 * 挂机：Windows 计划任务每日一次（用户级，普通用户态零提权——ANCHOR 红线 0）；
 *   手动随时可跑，同日重跑覆盖同目录（幂等）。
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { dirname } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))

/** 数据家解析（与 service/data-home.mjs 同款三层：env > 部署声明 > 平台缺省——
 *  复制实现避免跨目录 import service/（tools 独立于 service 生命周期）。 */
function resolveDataHomeLite() {
  const raw = String(process.env.SHIHAI_DATA_HOME ?? '').trim()
  if (raw) return resolve(raw)
  const decl = join(here, '..', 'service', 'data-home.json')
  if (existsSync(decl)) {
    try {
      const parsed = JSON.parse(readFileSync(decl, 'utf8'))
      if (parsed?.dataHome) return resolve(parsed.dataHome)
    } catch { /* 声明坏当没写 */ }
  }
  return resolve(join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'ShihaiData'))
}

const argOf = (flag, fallback) => {
  const i = process.argv.indexOf(flag)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

const KEEP = Math.max(1, Number(argOf('--keep', 14)) || 14)
const dataHome = resolveDataHomeLite()
const shihaiHome = join(dataHome, 'home')
const destRoot = resolve(argOf('--dest', dataHome))
  // R13-E17：统一**本地时间**——toISOString 是 UTC（北京 03:00 = UTC 前一天 19:00），
  // 曾把 12-16 03:00 的备份命名成 20261215-030002（日期 UTC/时刻本地混合）。
  const localStamp = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`
  const stamp = localStamp(new Date())
const dest = join(destRoot, `backup-${stamp}`)

const t0 = Date.now()
const steps = []
let ok = true
let error = null

function robocopy(src, dst, extra = []) {
  if (!existsSync(src)) return 1
  // robocopy 退出码 0-7 都算成功（1=有新文件拷贝）；≥8 才是失败。
  // execFileSync 对非零退出 throw——用 err.status 取回 robocopy 的语义码。
  try {
    execFileSync('robocopy', [src, dst, '/E', '/NFL', '/NDL', '/NJH', '/R:1', '/W:1', ...extra], { stdio: 'ignore', shell: false })
    return 0
  } catch (err) {
    const rc = Number(err.status)
    if (rc >= 0 && rc < 8) return rc
    throw new Error(`robocopy 失败 exit=${rc}：${src}`)
  }
}

try {
  mkdirSync(dest, { recursive: true })
  for (const d of ['.dsh-remember', 'shihai-shell', '.dsh-body']) {
    const src = join(shihaiHome, d)
    if (existsSync(src)) {
      const rc = robocopy(src, join(dest, d))
      steps.push(`${d} robocopy exit=${rc}`)
      if (rc >= 8) throw new Error(`${d} robocopy 失败 exit=${rc}`)
    }
  }
  // 桥：现役数据家（缺省 <home>\.dsh\.dsh-qq-bridge，homedir() 派生；env SHIHAI_BRIDGE_HOME 点名）
  const bridgeHome = resolve(process.env.SHIHAI_BRIDGE_HOME || join(homedir(), '.dsh', '.dsh-qq-bridge'))
  if (existsSync(bridgeHome)) {
    const week = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10).replace(/-/g, '')
    const rc = robocopy(bridgeHome, join(dest, '.dsh-qq-bridge'), [`/MAXAGE:${week}`])
    steps.push(`bridge 近7天增量 exit=${rc}`)
    const kf = join(dest, '.dsh-qq-bridge-keyfiles')
    mkdirSync(kf, { recursive: true })
    for (const f of ['pending.json', 'seen.json', 'heartbeat.json', 'lastEventAt.json', 'config.json']) {
      const src = join(bridgeHome, f)
      if (existsSync(src)) writeFileSync(join(kf, f), readFileSync(src))
    }
    steps.push('bridge keyfiles 全量')
  }
} catch (err) {
  ok = false
  error = String(err?.message ?? err).slice(0, 300)
}

// 统计与状态账
let files = 0
let bytes = 0
try {
  for (const f of readdirSync(dest, { recursive: true })) {
    try {
      const st = statSync(join(dest, f))
      if (st.isFile()) { files += 1; bytes += st.size }
    } catch { /* 竞态忽略 */ }
  }
} catch { /* 统计失败不影响备份本体 */ }

const durationMs = Date.now() - t0
const status = {
  day: localStamp(new Date()).slice(0, 8).replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'),
  ok,
  files,
  bytes,
  durationMs,
  error,
  at: new Date().toISOString(),
  dest,
}
try {
  writeFileSync(join(dest, 'BACKUP-MANIFEST.json'), JSON.stringify({ ...status, steps }, null, 2) + '\n', 'utf8')
  const statusFile = join(shihaiHome, '.dsh-remember', 'backup-status.json')
  if (ok) {
    // 状态账写账本家（星图亮灯依据；失败时不覆盖旧状态——旧的「备份 ✓」比谎报好）
    mkdirSync(join(shihaiHome, '.dsh-remember'), { recursive: true })
    writeFileSync(statusFile, JSON.stringify(status, null, 2) + '\n', 'utf8')
  }
} catch (err) {
  if (ok) { ok = false; error = `状态账写失败：${String(err?.message ?? err).slice(0, 200)}` }
}

// 滚动：只留最新 KEEP 份 backup-* 目录（失败不滚——留证优先）
try {
  const olds = readdirSync(destRoot)
    .filter((n) => /^backup-\d{8}-\d{6}/.test(n))
    .sort()
    .reverse()
  for (const old of olds.slice(KEEP)) {
    try { rmSync(join(destRoot, old), { recursive: true, force: true }) } catch { /* 删不动下轮再试 */ }
  }
} catch { /* 滚动失败不影响备份本体 */ }

console.log(`[backup] ${ok ? '完成' : '失败'}：${files} 文件 / ${(bytes / 1048576).toFixed(1)}MB / ${durationMs}ms → ${dest}${error ? `（error: ${error}）` : ''}`)
process.exit(ok ? 0 : 1)
