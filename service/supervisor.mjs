/**
 * supervisor.mjs —— 识海全家监督器（R11，维护者「把所有识海的服务都做到 run-service.cmd」+ 13:28 停摆事故的根治）。
 *
 * 职责：按序拉起识海的两个在役进程（①识海服务 12741 → ②壳 12742 含身体托管），并在任一
 * 自己拉起的子进程退出后自动重启（退避升级）；启动时发现某 child 的健康检查已通过 = 已有
 * 实例在役——**不双开**，转入接管监视（它死了我就拉起自己的）。
 *
 * 为什么存在：2026-12-02 13:28 壳+服务静默双消失（会话内 start 启动 → 宿主作业 KILL_ON_CLOSE
 * 连坐，OVERNIGHT.md 已记的坑），身体托管离线 5h16m，维护者的加饭落在无人检测的窗口
 * （审计总账 R11 生产事件）。amikar-watchdog 只管她六器官——识海侧此前无自愈。
 *
 * 红线与边界：
 *   · 本件是**进程监督**，不碰账本、不碰任何数据文件（读 service-token 只为 health 探活）；
 *   · 桥（QQ）在 DSH 宿主里，不由本件管；SnowLuma 是第三方；
 *   · 修法级别：这是批 F 部署日「WMI 逃逸+计划任务」落地前的过渡自愈层——正式切换日照
 *     docs/部署日彩排报告.md 的仪式走，本件继续当日常看门狗。
 *
 * 用法：run-service.cmd（本目录）→ node supervisor.mjs。停全家 = 停监督进程（子进程随停）。
 */

import { spawn } from 'node:child_process'
import { openSync, readFileSync, existsSync, appendFileSync } from 'node:fs'
import { atomicWriteJson, claimInstance } from '../dsh-remember/lib/store.js'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveDataHome, ensureDataHome, dataHomeFreeBytes } from './data-home.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const dshHome = join(homedir(), '.dsh')

/** M-B-3 tasklist CSV 的 WorkingSet 解析（纯函数，单测直钉——复审 F1：千分位逗号曾致整值失配）。
 *  真实输出形状："node.exe","90360","Console","1","66,060 K" → 66,060 K = 67,645,440 字节。 */
export function parseTasklistK(out) {
  try {
    const m = String(out ?? '').match(/"([\d,]+)\s*K"/) // 千分位逗号并入捕获（[\d,]+），后置去逗号
    if (!m) return null
    const k = parseInt(m[1].replace(/[^\d]/g, ''), 10)
    return Number.isFinite(k) && k > 0 ? k * 1024 : null
  } catch { return null }
}

/**
 * createSupervisor({ children, log, now, restartDelayMs, fastExitMs, fastRestartLimit,
 *                    escalatedDelayMs, monitorPollMs, healthWaitMs })
 *   children：[{ name, healthy: async () => boolean, spawn: () => ChildProcess }]——数组序即启动序，
 *             后一个 child 的拉起会等前一个健康通过（或 healthWaitMs 超时，真话照说）。
 *   语义：
 *     · 启动时 health 已通过 = 已有实例在役 → **不双开**，转入接管监视（连续两拍不健康 →
 *       拉起自己的子进程顶上——原进程死透后端口空出，自己的子进程接得住）；
 *     · 自己拉起的子进程退出 → 退避后重启（连续快退 fastRestartLimit 次 → 退避升级，防崩溃循环刷屏）；
 *     · stop() = 停全家（owned 子进程逐个杀；adopted 的外部进程不碰——不是我的孩子）。
 */
export function createSupervisor({
  children,
  log = () => {},
  now = () => Date.now(),
  restartDelayMs = 5_000,
  fastExitMs = 10_000,
  fastRestartLimit = 3,
  escalatedDelayMs = 60_000,
  monitorPollMs = 15_000,
  healthWaitMs = 30_000,
  // M-B-2 重启风暴熔断（任务书 §3.1.4）：短窗连续闪退达限 → 停止自动重启 + 高优告警，跨窗试探恢复
  stormWindowMs = 300_000,
  stormLimit = 3,
  stormResumeMs = 300_000,
  // M-B-3 RSS 阈值平滑重启（任务书 §3.1.4）：超阈值且连续上升 → 按 PID 精确杀走既有重启管道
  rssPollMs = 60_000,
  rssMaxBytes = 1_500_000_000,
  rssRiseStreak = 2,
} = {}) {
  if (!Array.isArray(children) || children.length === 0) {
    throw new Error('监督器：children 缺失或为空——没有可看护的进程。')
  }
  const st = new Map() // name -> { spec, child, startedAt, fastRestarts, crashTimes, storm, rssLast, rssStreak, mode }
  const monitors = new Set() // 所有挂起的定时器句柄（stop 清）
  let stopping = false
  let started = false

  function spawnChild(spec) {
    if (stopping) return
    log(`监督器：拉起 ${spec.name}…`)
    let child
    try {
      child = spec.spawn()
    } catch (err) {
      log(`监督器：${spec.name} 拉起失败（真话）：${String(err?.message ?? err).slice(0, 160)}——退避后重试。`)
      scheduleRestart(spec)
      return
    }
    const startedAt = now()
    const prev = st.get(spec.name) ?? {}
    st.set(spec.name, {
      spec, child, startedAt, mode: 'owned',
      fastRestarts: prev.fastRestarts ?? 0,
      crashTimes: prev.crashTimes ?? [], // M-B-2：窗口计数跨重启延续（曾在此丢失 → fr 永远=1，风暴永不触发）
      storm: prev.storm ?? null,
      rssLast: prev.rssLast ?? 0, rssStreak: prev.rssStreak ?? 0,
    })
    // S1（services 评审 MEDIUM）：spawn 异步失败（ENOENT/管道错）走 error 事件——无监听器=uncaught 杀监督器自身（自愈层自爆）
    child.on('error', (err) => {
      const r = st.get(spec.name)
      if (stopping || !r || r.child !== child) return
      log(`监督器：${spec.name} spawn error（真话）：${String(err?.message ?? err).slice(0, 160)}——按快退记账走重启管道。`)
      child.emit('exit', 1) // 2026-12-08 修（sub-73 高1）：先 emit（r.child 仍=旧 child，守卫通过→重启管道全跑）再置 null——次序反了曾让守卫短路
      st.set(spec.name, { ...r, child: null }) // 复用 exit 管道（风暴记账/退避/熔断全继承——同步抛错路径绕过熔断的缺口一并堵上）
    })
    child.on('exit', (code) => {
      const r = st.get(spec.name)
      if (stopping || !r || r.child !== child) return // 停机中/被新实例顶掉：不重复处理
      const life = now() - startedAt
      const fast = life < fastExitMs
      // M-B-2 风暴窗记账（只记快退；窗外快退不计——窗口滚动）
      const wins = fast ? (r.crashTimes ?? []).filter((t0) => now() - t0 < stormWindowMs) : []
      if (fast) wins.push(now())
      const fr = fast ? wins.length : 0
      // M-B-2 风暴熔断（语义分层）：升级退避档内**仍**连续快退 stormLimit 次 = 升级也救不了 → 停。
      // （风暴与升级退避分层：快退 1..fastRestartLimit-1 正常重启；fastRestartLimit 起升级退避仍重试；
      //   升级档内再闪退 stormLimit 次 → 停止自动重启 + 高优告警 + 挂跨窗试探恢复。）
      const escalatedStrikes = fr >= fastRestartLimit ? fr - fastRestartLimit + 1 : 0
      if (fast && escalatedStrikes >= stormLimit) {
        log(`监督器：⚠⚠ ${spec.name} 重启风暴熔断（升级退避档内仍连续快退 ${escalatedStrikes} 次，累计 ${fr} 次）——停止自动重启，转高优告警（family-status.json 已标注）；${Math.round(stormResumeMs / 1000)}s 后跨窗试探恢复。维护者请查子进程日志定位死因。`)
        st.set(spec.name, { ...r, child: null, fastRestarts: fr, crashTimes: wins, storm: { since: now(), count: fr } })
        const t = setTimeout(() => {
          monitors.delete(t)
          if (stopping) return
          const r2 = st.get(spec.name)
          if (!r2 || !r2.storm) return // 已被人工干预/新实例顶掉
          log(`监督器：${spec.name} 风暴窗已过（${Math.round(stormResumeMs / 1000)}s）——跨窗试探恢复重启。`)
          st.set(spec.name, { ...r2, storm: null, crashTimes: [], fastRestarts: 0 })
          spawnChild(spec)
        }, stormResumeMs)
        monitors.add(t)
        return
      }
      const delay = fr >= fastRestartLimit ? escalatedDelayMs : restartDelayMs
      log(`监督器：${spec.name} 退出（code=${code}，存活 ${Math.round(life / 1000)}s，连续快退 ${fr}）——${Math.round(delay / 1000)}s 后重启${fr >= fastRestartLimit ? '（升级退避）' : ''}。`)
      st.set(spec.name, { ...r, child: null, fastRestarts: fr, crashTimes: wins })
      const t = setTimeout(() => {
        monitors.delete(t)
        if (!stopping) spawnChild(spec)
      }, delay)
      monitors.add(t)
    })
  }

  function scheduleRestart(spec) {
    const t = setTimeout(() => {
      monitors.delete(t)
      if (!stopping) spawnChild(spec)
    }, restartDelayMs)
    monitors.add(t)
  }

  /** 接管监视（adopted）：轮询健康；连续两拍不通过 = 原进程死透 → 拉起自己的子进程顶上。 */
  function monitorAdopted(spec) {
    let downs = 0
    const poll = async () => {
      if (stopping) return
      const r = st.get(spec.name)
      if (!r || r.mode !== 'adopted') return // 已经被自己的子进程顶成 owned：监视位退役
      let ok = false
      try { ok = await spec.healthy() } catch { ok = false }
      downs = ok ? 0 : downs + 1
      if (downs >= 2) {
        log(`监督器：${spec.name} 健康连续 ${downs} 拍不通过——原进程不在了？接管（拉起自己的子进程）。`)
        spawnChild(spec)
        return
      }
      const t = setTimeout(poll, monitorPollMs)
      monitors.add(t)
    }
    const t = setTimeout(poll, monitorPollMs)
    monitors.add(t)
  }

  function waitHealthy(spec, timeoutMs) {
    return new Promise((resolve) => {
      const t0 = now()
      const poll = async () => {
        if (stopping) return resolve(false)
        let ok = false
        try { ok = await spec.healthy() } catch { ok = false }
        if (ok) return resolve(true)
        if (now() - t0 >= timeoutMs) return resolve(false)
        const t = setTimeout(poll, 1000)
        monitors.add(t)
      }
      poll()
    })
  }

  async function start() {
    if (started) return
    started = true
    for (let i = 0; i < children.length; i++) {
      const spec = children[i]
      let ok = false
      try { ok = await spec.healthy() } catch { ok = false }
      if (ok) {
        st.set(spec.name, { spec, child: null, fastRestarts: 0, mode: 'adopted' })
        log(`监督器：${spec.name} 已在役（健康通过）——不双开，转入接管监视（它死了我就拉起自己的）。`)
        monitorAdopted(spec)
        continue
      }
      if (i > 0) {
        const prev = children[i - 1]
        log(`监督器：等 ${prev.name} 健康（最多 ${Math.round(healthWaitMs / 1000)}s）再拉 ${spec.name}…`)
        const healthy = await waitHealthy(prev, healthWaitMs)
        log(healthy ? `监督器：${prev.name} 健康通过——拉起 ${spec.name}。` : `监督器：${prev.name} ${Math.round(healthWaitMs / 1000)}s 未健康——仍拉起 ${spec.name}（真话：前一面可能病着，它自己的重试与真话面接管）。`)
      }
      spawnChild(spec)
    }
    startRssWatch() // M-B-3：内存阈值巡检与进程监督同起
  }

  function stop() {
    stopping = true
    for (const t of monitors) clearTimeout(t)
    monitors.clear()
    for (const [name, r] of st) {
      if (r.child) {
        log(`监督器：停 ${name}（pid ${r.child.pid}）。`)
        try { r.child.kill() } catch { /* 已死就算了 */ }
      }
    }
  }

  /** M-B-3 RSS 巡检（进程层自愈·内存阈值）：周期采 owned child RSS，超阈值且连续上升 →
   *  按 PID 精确杀（child.kill()——零按进程名，红线合规），exit 走既有重启管道（寿命长 fr=0 不入风暴）。
   *  RSS 采集：spec.rssBytes 可选注入口（测试/自定义）；缺省 Windows tasklist CSV 解析（采不到真话跳过）。 */
  function startRssWatch() {
    const readRss = async (r) => {
      if (typeof r.spec.rssBytes === 'function') {
        try { return await r.spec.rssBytes() } catch { return null }
      }
      if (!r.child?.pid || r.child.exitCode != null) return null
      if (process.platform !== 'win32') return null
      return new Promise((resolve) => {
        let p
        try { p = spawn('tasklist', ['/FI', `PID eq ${r.child.pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true }) } catch { return resolve(null) }
        let out = ''
        p.stdout?.on('data', (d) => { out += String(d) })
        p.on('exit', () => resolve(parseTasklistK(out)))
        p.on('error', () => resolve(null))
      })
    }
    const tick = async () => {
      if (stopping) return
      try {
        for (const [name, r] of st) {
          if (r.mode !== 'owned' || !r.child) continue
          const pidAtRead = r.child.pid
          const bytes = await readRss(r)
          if (!bytes || bytes <= 0) continue
          // 复审 F2：await 期间 child 可能已快退/重启——set 前重取现场（用当前条目回写，只动 rss 两字段，
          // 不回滚 crashTimes/fastRestarts/storm）；杀决策也核对 PID（防误杀新实例）。
          const cur = st.get(name) ?? r
          if (!cur.child || cur.child.pid !== pidAtRead) continue
          const rising = (cur.rssLast ?? 0) > 0 && bytes > cur.rssLast
          const streak = rising ? (cur.rssStreak ?? 0) + 1 : 0
          st.set(name, { ...cur, rssLast: bytes, rssStreak: streak })
          if (bytes > rssMaxBytes && streak >= rssRiseStreak) {
            log(`监督器：⚠ ${name} RSS ${Math.round(bytes / 1024 / 1024)}MB 超阈值（${Math.round(rssMaxBytes / 1024 / 1024)}MB）且连续 ${streak} 拍上升——安全重启（按 PID ${pidAtRead} 精确杀，走重启管道，零僵尸）。`)
            try { cur.child.kill() } catch { /* 已死就算了 */ }
          } else if (bytes > rssMaxBytes) {
            log(`监督器：${name} RSS ${Math.round(bytes / 1024 / 1024)}MB 超阈值（上升 ${streak}/${rssRiseStreak} 拍）——观察中。`)
          }
        }
      } catch { /* 巡检单拍失败不打扰（下一拍再来） */ }
      const t = setTimeout(tick, rssPollMs)
      monitors.add(t)
    }
    const t = setTimeout(tick, rssPollMs)
    monitors.add(t)
  }

  function status() {
    const out = []
    for (const [name, r] of st) {
      // R11：adopted（接管监视）没有子进程句柄——alive=null（健康由轮询说了算，不算死）
      const alive = r.mode === 'adopted' ? null : Boolean(r.child && r.child.exitCode == null && r.child.killed !== true)
      out.push({
        name, mode: r.mode, alive, pid: r.child?.pid ?? null, fastRestarts: r.fastRestarts ?? 0,
        storm: r.storm ?? null, // M-B-2 风暴标注（family-status.json 透传 → /web/family 高优告警面）
        rssMB: r.rssLast ? Math.round(r.rssLast / 1024 / 1024) : null, // M-B-3 最近一次 RSS
      })
    }
    return out
  }

  return { start, stop, status }
}

/** 直跑入口（node supervisor.mjs）：构建生产两 child（识海服务 + 壳含身体托管）并起监督。 */
const argv1 = process.argv[1] ? import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop()) && process.argv[1].toLowerCase().endsWith('supervisor.mjs') : false
if (argv1 || process.argv[1]?.toLowerCase().endsWith('supervisor.mjs')) {
  const shellDir = join(here, '..', 'shell')
  // R11 批 F：数据家（维护者「数据别堆系统盘，放 E:\大肥鱼\数据」）。全家四件套的家从它级联：
  // 账本/册子/身体/桥全落数据盘，C 盘 .dsh 只留 DSH 自己的。迁移纪律：**拷贝后切换**（旧家
  // 原样留作回滚——环境变量改回去 + 重启即回旧家，数据零丢失）。
  // R13-E5（2026-12-13，工程审查包 A9）：解析移入 data-home.mjs 单源——三层（env 显式 >
  // service/data-home.json 部署声明 > 平台通用缺省）；本机拍板住在声明文件里，代码不再持
  // 部署机字面量（换机改声明或设 env，不改代码）。就位校验 fail-fast：不可写 = 停止启动，
  // 不偷偷回退到另一个家（两份分叉记忆比启动失败更糟）。
  const dataHome = resolveDataHome({ env: process.env, configDir: here })
  const ready = ensureDataHome(dataHome)
  {
    const bootLog = (m) => { try { console.log(m) } catch { /* 控制台不在场就算 */ } }
    if (!ready.ok) {
      bootLog(`[supervisor] 数据家就位失败：${ready.why}`)
      process.exit(1)
    }
    const free = dataHomeFreeBytes(dataHome)
    bootLog(`[supervisor] 数据家：${dataHome}${free !== null ? `（剩余 ${Math.round(free / 1024 / 1024 / 1024 * 10) / 10} GB）` : ''}`)
  }
  const shihaiHome = join(dataHome, 'home')
  const bodyHome = join(shihaiHome, '.dsh-body')
  const bridgeHome = join(shihaiHome, '.dsh-qq-bridge')
    // R11 批 F 修复（二轮审计 P1·路径接线）：token 路径从 dataHome 派生（与子进程的
  // SHIHAI_HOME 同源单源）——原硬编码 C 盘 legacy 布局，靠旧文件恰好同 token 掩蔽
  // （二轮审计实测：两文件都在且 token 一致=掩蔽成立；token 轮换即失效）。
  const tokenFile = join(shihaiHome, '.dsh-remember', 'service-token.json')
  const svcOut = openSync(join(here, 'service-stdout.log'), 'a')
  const svcErr = openSync(join(here, 'service-stderr.log'), 'a')
  const shellOut = openSync(join(shellDir, 'shell-out.log'), 'a')
  // R11：日志双写——控制台实时可见（维护者「黑框框里什么都没有，不知道服务有没有起来」）
  // + supervisor-stdout.log 留档（post-mortem 用）。文件写不动就只走控制台，不挡监督。
  const supLog = join(here, 'supervisor-stdout.log')
  const log = (m) => {
    const line = `[${new Date().toISOString()}] ${m}`
    console.log(line)
    try { appendFileSync(supLog, line + '\n') } catch { /* 控制台在场就行 */ }
  }
  log(`数据家：${dataHome}（账本/册子/身体/桥全在数据盘；C 盘 .dsh 只留 DSH 自己的）`)
  // 2026-12-07 修（双监督器事故）：旧实例风暴停摆后不退出，每 5 分钟 spawn 重复子进程（撞端口即死）+ 每 30s 用假心跳覆盖真话——
  // 家族灯红了一整夜。单例闸：锁被活进程占着 = 已有监督器在役，本实例安静退出（exit 0）。
  let supLock = null
  try {
    supLock = claimInstance(dataHome, { takeover: false })
    log(`监督器：单例锁已认领（${supLock.lockFile}）——双开防护生效。`)
  } catch (err) {
    log(`监督器：已有监督器在役（${String(err?.message ?? err).slice(0, 140)}）——本实例退出（双开防护）。`)
    process.exit(0)
  }
  // R11：30 秒心跳——状态行（控制台+日志双写）+ family-status.json（/web/family 面板数据源：
  // 控制台 ^C/关窗杀不死数据，状态在浏览器永远看得到——02:22 控制台 ^C 团灭事件的教训）
  const famStatus = join(dataHome, 'family-status.json')
  const hb = setInterval(() => {
    try {
      const parts = sup.status().map((s) => (s.mode === 'adopted' ? `${s.name} 接管监视` : `${s.name} ${s.alive ? '✓' : '✗'}`))
      log(`监督器心跳：${parts.join(' · ')}`)
      atomicWriteJson(famStatus, {
        v: 1, at: new Date().toISOString(), dataHome,
        children: sup.status(),
        note: '识海家族心跳（监督器每 30s 写；/web/family 面板数据源）',
      })
    } catch { /* 心跳失败不打扰 */ }
  }, 30_000)
  hb.unref?.()
  const svcEnv = { ...process.env, DSH_HOME: '', SHIHAI_HOME: shihaiHome } // 服务家 = 数据家（账本随迁）
  // 壳 child：家 = 数据家（册子/photos/looks/spill 随迁）+ v2 身体托管 + QQ 桥托管（三点名全在数据家）
  const shellEnv = { ...process.env, SHIHAI_HOME: shihaiHome, SHIHAI_BODY_HOME: bodyHome, SHIHAI_BRIDGE_HOME: bridgeHome , SHIHAI_GIT_PATH: String(process.env.SHIHAI_GIT_PATH ?? '').trim() }
  const children = [
    {
      name: '识海服务(12741)',
      healthy: async () => {
        try {
          if (!existsSync(tokenFile)) return false
          const token = JSON.parse(readFileSync(tokenFile, 'utf8')).token
          const res = await fetch('http://127.0.0.1:12741/health', { headers: { 'X-Shihai-Token': token }, signal: AbortSignal.timeout(3000) })
          return (await res.json()).ok === true
        } catch { return false }
      },
      // R11：detached 挂防——子进程脱离监督器控制台（独立进程组）：控制台 Ctrl+C/关窗只杀监督器
      // 不连坐子进程（02:22 实爆：控制台 ^C 全家团灭——两 child 同收 STATUS_CONTROL_C_EXIT 阵亡）
      spawn: () => spawn(process.execPath, ['server.mjs'], { cwd: here, env: svcEnv, stdio: ['ignore', svcOut, svcErr], detached: true }),
    },
    {
      name: '壳(12742+身体托管)',
      healthy: async () => {
        try {
          const res = await fetch('http://127.0.0.1:12742/health', { signal: AbortSignal.timeout(3000) })
          return (await res.json()).ok === true
        } catch { return false }
      },
      spawn: () => spawn(process.execPath, ['server.mjs'], { cwd: shellDir, env: shellEnv, stdio: ['ignore', shellOut, shellOut], detached: true }),
    },
  ]
  const sup = createSupervisor({ children, log })
  process.on('SIGINT', () => { log('监督器：SIGINT——停全家。'); sup.stop(); setTimeout(() => process.exit(0), 800) })
  process.on('SIGTERM', () => { log('监督器：SIGTERM——停全家。'); sup.stop(); setTimeout(() => process.exit(0), 800) })
  log(`监督器起：识海服务(12741) + 壳(12742+身体托管) 两 child 在册，退出自动重启（快退退避）——账本永远只在 12741，壳零触碰（§0.4）。`)
  sup.start()
}
