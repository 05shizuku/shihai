/**
 * service/server.mjs —— 识海 G-2 批 B：服务壳（12741 独立运作，脱离 DSH 的字面起点）。
 *
 * 职责（施工稿 §批 B + §0 契约十条）：
 *   · home 解析（SHIHAI_HOME ?? DSH_HOME ?? ~/.dsh）→ createBook（core/protocol/book.js）
 *     → loadBook / loadFastIndex / loadIntentIndex / loadEchoIndex / loadVikarmaIndex /
 *     loadFeelTracker / loadEmotionIndex → 六个 commands 工厂（照 dsh-remember/index.js
 *     inline 的组装方式喂同样的依赖，minus DSH 专属概念）→ http server 绑 127.0.0.1:12741。
 *   · token 鉴权 fail-closed（§0.3）：首启动生成 <dataDir>/service-token.json（0600），
 *     之后读回；X-Shihai-Token 全路由校验，缺失/错误 → 401，鉴权组件不可用 → 503。
 *     没有 token 的服务不启动。
 *   · 单实例非接管式 claim（§0.7）：claimInstance(dataDir, { takeover: false })——
 *     锁有人占着 → 拒绝启动并打真话，绝不偷锁；EADDRINUSE 同理给真话。
 *   · 路由（全部过鉴权）：GET /health（三项自检 §0.4）· GET /status（buildStatus 全内存
 *     口径，深观层过滤经 commands 层自动继承 §0.10）· POST /remember /narrate /transform
 *     /vikarma /forget · GET /recall · GET /sections?audience=（§0.2；R6 批 B 起 &os=1&topic=
 *     可选增量——响应多一个 os 键，缺省不带参数响应字节级零变化，壳-施工稿 §4.2）· GET /events?since=
 *     （lines/echo/vikarma 读侧字节游标增量，事件对象带 v:1 §0.1）· GET/POST /os/rules
 *     （R9 D-3 第一步：OS 规则全量行读 + 面板追记一条——append-only fsync 同款，id 自动顺延，
 *     source 服务端写死 'web-panel'，kind/scene/topic 口径照 os.mjs 编译器六枚举）。
 *   · 性能纪律（ADR-0006）：/status 全内存读面（fast/intent 吃 fastRaw/intentRaw 内存镜像，
 *     R1A-05 同款纪律）；/events 尾读增量（readJsonLinesFrom 字节偏移）；循环内禁读全量文件。
 *
 * 与 inline 的边界（§0.7 部署口径，详见 service/README.md）：
 *   · 不许与 inline 插件同 dataDir 同跑；服务化 = 宿主插件改 mode:'service'（批 C）或宿主不装插件。
 *   · 唤醒编排放宿主/amikar 侧（施工稿批 C 归属），服务不叫醒：/status 的 wake 块打真话 enabled:false。
 *
 * 复用与收口纪律：初始化组装（配置清洗 loadOverridesLogged/getCfg、loadFastIndex/loadIntentIndex、
 * fastRaw/intentRaw 镜像读面）R4 批 C 起统一住 dsh-remember/lib/runtime-init.mjs（单实现，
 * inline 的 index.js 与本壳同调——批 B 的「同源双拷 twin」随收口删除）。行形状语义
 * （fastRaw=源裸行、intentRaw=归一化事件，R3A-001）在共享模块头注里钉死。
 *
 * R3 批 B（G-2 施工稿 §批 B）；R4 批 C twin 收口（G-2 施工稿 §批 C）。
 */

import http from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, rmSync, statSync, writeSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { EDITABLE } from '../dsh-remember/lib/config.js'
import {
  InstanceLockedError,
  atomicWriteJson,
  claimInstance,
  instanceStillOwner,
  makeFileLogger,
  readJsonSafe,
  resolveDshHome,
} from '../dsh-remember/lib/store.js'
import { createEmotionCommands } from '../dsh-remember/commands/emotion.mjs'
import { createLedgerCommands } from '../dsh-remember/commands/ledger.mjs'
import { createRecallCommands } from '../dsh-remember/commands/recall.mjs'
import { createWriteCommands } from '../dsh-remember/commands/write.mjs'
import { createRememberCommands } from '../dsh-remember/commands/remember.mjs'
import { createStatusCommands } from '../dsh-remember/commands/status.mjs'
// R6 批 B：OS 编译器（壳-施工稿 §4.2——规则是数据，编译器住服务侧，接口唯一 §0.2/L133）
import { createOsCompiler, OS_KINDS } from '../dsh-remember/commands/os.mjs'
// 批③起账本协议本体与 Book 工厂住 core/protocol（服务持有的就是同一个 Book）。
import {
  createBook,
  loadBook,
  loadEchoIndex,
  loadEmotionIndex,
  loadFeelTracker,
  loadVikarmaIndex,
} from '../core/protocol/book.js'
import { readJsonLinesFrom } from '../core/protocol/io.js'
// R4 批 C：配置清洗 + 快/意图层启动读 + 镜像读面统一调 dsh-remember/lib/runtime-init.mjs
// （单实现；DEFAULTS 仍住插件入口 index.js，经参数喂进共享模块——本壳对 index.js 只 import 不复制）。
import { DEFAULTS } from '../dsh-remember/index.js'
import { createRuntimeInit } from '../dsh-remember/lib/runtime-init.mjs'
// 接续卡（生命内核三期 A）：拼卡/写卡单实现住 lib/continuity.js——服务壳的拍子与 inline 同调一份。
import { buildCard, CONTINUITY_FILE, readBodyMoodBase, readOwed, writeCard } from '../dsh-remember/lib/continuity.js'
// 五期 · DMN 走神：walk/记回声单实现住 lib/wander.js（服务壳的拍子与 inline 同调一份）。
import { WANDER_FILE, resolveWanderShareQueueFile, runWander } from '../dsh-remember/lib/wander.js'
// 六期 · 睡眠重放：夜间窗口重读旧账单实现住 lib/sleep-replay.js（服务壳的拍子与 inline 同调一份）。
import { SLEEP_REPLAY_FILE, runSleepReplay } from '../dsh-remember/lib/sleep-replay.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG = readJsonSafe(join(HERE, '..', 'dsh-remember', 'package.json'), {})
const VERSION = String(PKG?.version ?? '0.0.0')

/** 服务默认端口（env SHIHAI_SERVICE_PORT 可换）；只绑 loopback——本机服务也不裸奔（§0.3）。 */
export const SERVICE_DEFAULT_PORT = 12741
/** /health 游标新鲜窗（规格补全）：源比游标新超过 10 分钟 = 抄写停了。心跳 1 分钟一拍，10 倍余量。 */
const CURSOR_FRESH_WINDOW_MS = 10 * 60 * 1000

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/** OS 规则 scene 元素白名单（os.mjs sceneHit 认的全集：*（恒选）/ solo / private(:*) / group:* / group:<id>）。 */
const OS_SCENE_RE = /^(?:\*|solo|private|private:\*|group:\*|group:.+)$/

function clamp(n, lo, hi) {
  const v = Number(n)
  if (!Number.isFinite(v)) return lo
  return Math.max(lo, Math.min(hi, v))
}

/**
 * 一行一账，append + fsync（shell/sessions.mjs appendLine 同款形状——断电保护，坏也只坏一行；
 * 本地实现，service 不 import shell）。fsync 个别文件系统不支持时吞掉照收（atomicWriteJson 同取舍）。
 */
function appendJsonLineFsync(file, value) {
  const fd = openSync(file, 'a', 0o600)
  try {
    writeSync(fd, Buffer.from(`${JSON.stringify(value)}\n`, 'utf8'))
    try {
      fsyncSync(fd)
    } catch {
      /* 个别文件系统不支持对文件 fsync——内容已写 */
    }
  } finally {
    closeSync(fd)
  }
}

/**
 * 家目录解析：SHIHAI_HOME ?? DSH_HOME ?? ~/.dsh。
 * 口径同 tools/exam（run.mjs:31 / dynamic.mjs:22）——「给骨架不给家」（审核清单查 5）；
 * 审计 R1-bridge #6 指出四个插件运行体只认 DSH_HOME，服务壳按施工稿全链认。
 */
export function resolveShihaiHome(env = process.env) {
  const fromShihai = String(env.SHIHAI_HOME ?? '').trim()
  if (fromShihai) return fromShihai
  const fromDsh = String(env.DSH_HOME ?? '').trim()
  if (fromDsh) return fromDsh
  return join(homedir(), '.dsh')
}

/* ---------------------------------------------------------------- token（§0.3） */

/**
 * 首启动生成 <dataDir>/service-token.json（0600：{token, createdAt}），之后读回。
 * 读不出且建不了 = 鉴权组件不可用 → 抛错拒启（没有 token 的服务不启动）。
 */
function loadOrCreateToken(tokenFile, log) {
  const existing = readJsonSafe(tokenFile, null)
  if (existing && typeof existing.token === 'string' && existing.token.trim()) {
    return { token: existing.token, created: false }
  }
  const token = randomBytes(32).toString('hex')
  atomicWriteJson(tokenFile, { token, createdAt: new Date().toISOString() }, 0o600)
  log(`服务 token 已生成：${tokenFile}（0600；重启复用，删掉即轮换）`)
  return { token, created: true }
}

/** 常量时间比较：等长才比，长度不同直接false（不泄漏长度差）。 */
function tokenMatches(presented, token) {
  if (typeof presented !== 'string' || !presented || typeof token !== 'string' || !token) return false
  const a = Buffer.from(presented)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

/* ---------------------------------------------------------------- 组装与路由 */

/**
 * 起服务。返回 { port, host, close, token, tokenFile, home, dataDir }。
 * opts：{ home?, port?, host?, echo? }——home 缺省走 resolveShihaiHome()；port 0 = 随机口（测试用）。
 * 失败真话：锁被占 → InstanceLockedError；端口被占 → EADDRINUSE 原样上抛；token 建不出 → 抛错。
 */
export async function startServer(opts = {}) {
  const home = String(opts.home ?? '').trim() || resolveShihaiHome()
  const dataDir = join(home, '.dsh-remember')
  const baseLog = makeFileLogger(join(dataDir, 'service.log'), { prefix: 'shihai-service' })
  const log = opts.echo
    ? (line) => {
        baseLog(line)
        try { console.log(`[shihai-service] ${line}`) } catch { /* 控制台不在就算了 */ }
      }
    : baseLog

  // token 先于一切（§0.3：没有 token 的服务不启动；读不出又建不出 → 拒启）
  const tokenFile = join(dataDir, 'service-token.json')
  let auth
  try {
    auth = loadOrCreateToken(tokenFile, log)
  } catch (err) {
    throw new Error(`服务 token 建不出（${tokenFile}）：${String(err?.message ?? err)}——没有 token 的服务不启动。`)
  }
  const authOk = Boolean(auth?.token)

  // 单实例非接管式 claim（§0.7）：锁有人占着 → InstanceLockedError，绝不偷锁
  const lock = claimInstance(dataDir, { takeover: false })
  if (lock.stale) log(`单例闸：发现陈旧锁（持锁进程已死），按陈旧锁接管：${lock.lockFile}`)

  // R6A-002：bodyDir 配置驱动（与 inline 同源语义——bodyDir 配置优先，相对按 home 解析，缺省 .dsh-body；
  // 早读 config.json（createRuntimeInit 的 getCfg 同一份文件），在役 service 形态下 bodyDir 不再静默无效）
  const earlyBodyDir = String(readJsonSafe(join(dataDir, 'config.json'), {})?.bodyDir ?? '').trim()
  const bodyHome = earlyBodyDir ? (isAbsolute(earlyBodyDir) ? earlyBodyDir : join(home, earlyBodyDir)) : join(home, '.dsh-body')
  // Book：账本协议的显式状态（与 inline 同一个 createBook、同一组注入）
  const book = createBook({
    dataDir,
    log,
    dshHome: home,
    bodyHome,
    rememberTag: 'dsh-remember',
    bodySourceTag: 'dsh-body',
  })

  // R4 批 C（G-2 施工稿 §批 C twin 收口）：配置清洗（loadOverridesLogged/getCfg/sanitizeCfg）+
  // 快/意图层启动读（loadFastIndex/loadIntentIndex）+ 镜像读面（fastAllEvents/intentAllEvents）
  // 统一调 dsh-remember/lib/runtime-init.mjs（单实现，inline 的 index.js 同调这一份）。
  // 行形状语义（fastRaw=源裸行、intentRaw=归一化事件，R3A-001）由共享模块原样保真——
  // 本壳不再复刻组装循环。/status 全内存口径（ADR-0006）照旧：读面吃 fastRaw/intentRaw 内存镜像，
  // commands/emotion.mjs 的整读版仍是 R1D-05 在账旧债（inline 同欠，服务面没背进新家）。
  const runtime = createRuntimeInit({ defaults: DEFAULTS, book, log })
  const { getCfg, loadFastIndex, loadIntentIndex, fastAllEvents, intentAllEvents } = runtime

  // ---------------- 账本启动读（照 inline 顺序：loadBook → 快层 → 意图 → 回声/违熏/执受/情绪） ----------------

  loadBook(book)
  loadFastIndex(Date.now())
  loadIntentIndex(Date.now())
  loadEchoIndex(book, Date.now())
  loadVikarmaIndex(book)
  loadFeelTracker(book) // 执受阻尼的账回读（批 C6-N7）
  loadEmotionIndex(book) // 情绪流常驻索引（批 D7）

  /* ---------------- 命令层组装（照 index.js inline 的注入面，minus DSH 专属概念） ---------------- */

  // R11 批 F 修复：createEmotionCommands 必须注入镜像读面（fastAllEvents/intentAllEvents）——
  // 不注入时闭包落到自带默认实现（intent 全量重归一 = /status 4 秒的根因），pulls 的运行时覆盖
  // 到不了 pullEmotion 的闭包。镜像版带逐位归一缓存（runtime-init R11 批 F 修复）。
  const emotion = createEmotionCommands({ book, log, cfg: getCfg, resolveDshHome: () => home, fastAllEvents, intentAllEvents })
  // 服务读面拉取族：读侧换内存镜像版（R1A-05），其余方法原样透传
  const pulls = { ...emotion, fastAllEvents, intentAllEvents }
  const ledger = createLedgerCommands({ book, log, cfg: getCfg, pulls, emo: emotion })

  // §0.2（ADR-0005 口径）：受众判定与召回过滤同一个函数——currentAudience/audienceVisible
  // 都住命令层与 core，这里只给「这一轮谁在听」一个显式覆盖入口（定案 G §一：会话概念由适配器
  // 显式传参）。/sections?audience= 与 /recall?audience= 在请求窗口内覆盖，过滤本体不动。
  let audienceOverride = null
  const ledgerAud = {
    ...ledger,
    currentAudience: (t = Date.now()) => (audienceOverride ?? ledger.currentAudience(t)),
  }

  const recallCommands = createRecallCommands({ book, log, cfg: getCfg, pulls, ledger: ledgerAud, emo: emotion })
  const writeCommands = createWriteCommands({ book, log, cfg: getCfg, ledger: ledgerAud })
  const rememberCommands = createRememberCommands({ book, log, cfg: getCfg, ledger: ledgerAud, emo: emotion })

  // 开机先把两边欠的账抄进来（inline 同款「只抄不叫」；pull* 自带 cfg 闸门）——放命令层组装之后，
  // 首拍拉取走 emotion 实例（单实现）
  try {
    emotion.pullFast(Date.now())
  } catch {
    /* 抄不动就算了，第一拍还会再试 */
  }
  try {
    emotion.pullIntent(Date.now())
  } catch {
    /* 同上 */
  }

  const identity = { name: 'dsh-remember-service', version: VERSION, dataDir }
  const statusCommands = createStatusCommands({
    book, log, cfg: getCfg, pulls, ledger: ledgerAud, emo: emotion,
    identity,
    editable: Object.keys(EDITABLE),
    env: {
      // 服务没有宿主工作区注册表——真话：空表（inline 的宿主面板概念不进服务）
      listWorkspaces: () => [],
      // 唤醒编排放宿主/amikar 侧（施工稿批 C 归属；G-2 不碰叫醒）——wake 块打真话
      wakeSnapshot: () => ({
        enabled: false,
        sessionId: '',
        cooldownMinutes: clamp(getCfg().wakeCooldownMinutes, 0, 720),
        kinds: [],
        beats: 0,
        lastWakeAt: null,
        lastText: '',
        note: '唤醒编排不在服务（批 C 归属：宿主/amikar 侧；§0.7）',
      }),
    },
  })

  /** 在覆盖窗口内跑一段同步渲染（事件循环单线程 + 窗口内无 await = 并发安全）。 */
  function withAudience(aud, fn) {
    audienceOverride = aud
    try {
      return fn()
    } finally {
      audienceOverride = null
    }
  }

  // R6 批 B：OS 编译器（§4.2 单实现住命令层；规则住 <dataDir>/os-rules.jsonl，OS 层数据住服务
  // dataDir §4.1；种子源 = 仓内 docs/os-rules-初稿.jsonl——dataDir 无此文件则从种子落户，
  // append-only 从此开始；编译零模型调用 L132，时刻入参）。构造即落户，种子读不出 = 真话不挡服务。
  const osCompiler = createOsCompiler({
    rulesPath: join(dataDir, 'os-rules.jsonl'),
    seedPath: [
      join(HERE, '..', 'docs', 'os-rules-初稿.jsonl'),
      join(HERE, '..', 'docs', 'os-rules-#U521d#U7a3f.jsonl'), // 兼容分享包对非 ASCII 文件名的转义保存
    ].find((candidate) => existsSync(candidate)) ?? join(HERE, '..', 'docs', 'os-rules-初稿.jsonl'),
    log,
  })

  /** audience 参数：solo / private / group:<id>；空 = 不覆盖（按账本现算）。 */
  function parseAudience(raw) {
    const a = String(raw ?? '').trim()
    if (!a) return { ok: true, value: null }
    if (a === 'solo' || a === 'private') return { ok: true, value: a }
    if (/^group:.+$/.test(a)) return { ok: true, value: a }
    return { ok: false, error: `audience 只认 solo / private / group:<id>，收到：${a.slice(0, 40)}` }
  }

  /* ---------------- /health 三项自检（§0.4：出事先说，不是永远绿） ---------------- */

  function statSafe(file) {
    try {
      return statSync(file)
    } catch {
      return null
    }
  }

  /** 游标新鲜：源有新货而游标 WINDOW 内没动 = 抄写停了；静夜（源也没动）不误报。 */
  function cursorFresh(layer, cursorFile, sources, c) {
    const disabled = !c.enabled || (layer === 'fast' ? c.fastEnabled === false : c.intentEnabled === false)
    if (disabled) return { ok: true, note: '层已关（配置）', cursorMtimeMs: null, sourceMtimeMs: null, lagMs: null }
    let srcM = 0
    let srcHasContent = false
    for (const s of Array.isArray(sources) ? sources : []) {
      const st = statSafe(s)
      if (st && st.size > 0) {
        srcHasContent = true
        srcM = Math.max(srcM, st.mtimeMs)
      }
    }
    const cur = statSafe(cursorFile)
    if (!cur) {
      return srcHasContent
        ? { ok: false, note: '源有内容而游标还没落——首拍抄写没跑起来？', cursorMtimeMs: null, sourceMtimeMs: Math.round(srcM), lagMs: null }
        : { ok: true, note: '还没有源内容（游标未建，不算病）', cursorMtimeMs: null, sourceMtimeMs: null, lagMs: null }
    }
    if (!srcHasContent) {
      return { ok: true, note: '源暂时没有内容', cursorMtimeMs: Math.round(cur.mtimeMs), sourceMtimeMs: null, lagMs: null }
    }
    const lag = Math.round(srcM - cur.mtimeMs)
    const ok = lag <= CURSOR_FRESH_WINDOW_MS
    return {
      ok,
      note: ok ? '新鲜' : `源比游标新 ${lag}ms（超过窗口 ${CURSOR_FRESH_WINDOW_MS}ms）——抄写停了？`,
      cursorMtimeMs: Math.round(cur.mtimeMs),
      sourceMtimeMs: Math.round(srcM),
      lagMs: lag,
    }
  }

  function health() {
    const t = Date.now()
    const c = getCfg()
    // ① 进程在：能答这个请求本身就是证据
    const processCheck = { ok: true, pid: process.pid, uptimeMs: t - book.meta.startedAt }
    // ② 账本可写：探针文件写→读回→删（同 inline /selftest 的口径）
    const probe = join(dataDir, `.health-probe-${process.pid}.json`)
    const t0 = Date.now()
    let ledgerCheck
    try {
      atomicWriteJson(probe, { at: t0, probe: true })
      const readBack = readJsonSafe(probe, null)
      const written = readBack?.at === t0
      try { rmSync(probe, { force: true }) } catch { /* 删不掉不算失败，别留锁 */ }
      ledgerCheck = written
        ? { ok: true, ms: Date.now() - t0, probe: probe }
        : { ok: false, ms: Date.now() - t0, error: '探针写进去了但读不回', probe }
    } catch (err) {
      ledgerCheck = { ok: false, ms: Date.now() - t0, error: String(err?.message ?? err).slice(0, 200), probe }
    }
    // ③ 游标新鲜：fast/intent 游标 mtime 对源 mtime 的落后量在窗口内
    const cursorCheck = {
      fast: cursorFresh('fast', book.files.fastCursor, [emotion.fastSourcePath(c)], c),
      intent: cursorFresh('intent', book.files.intentCursor, emotion.intentSourcePaths(c), c),
    }
    const ok = processCheck.ok && ledgerCheck.ok && cursorCheck.fast.ok && cursorCheck.intent.ok
    return { ok, at: new Date(t).toISOString(), checks: { process: processCheck, ledgerWritable: ledgerCheck, cursor: cursorCheck } }
  }

  /* ---------------- /events：lines/echo/vikarma 读侧字节游标增量（事件对象带 v:1，§0.1） ---------------- */

  function encodeSince(o) {
    return Buffer.from(JSON.stringify({ lines: o.lines, echo: o.echo, vikarma: o.vikarma }), 'utf8').toString('base64url')
  }

  function parseSince(raw) {
    const zeros = { lines: 0, echo: 0, vikarma: 0 }
    if (raw === null || raw === undefined || String(raw).trim() === '') return { ...zeros }
    try {
      const obj = JSON.parse(Buffer.from(String(raw), 'base64url').toString('utf8'))
      const num = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : 0)
      return { lines: num(obj?.lines), echo: num(obj?.echo), vikarma: num(obj?.vikarma) }
    } catch {
      return { ...zeros } // 游标认不出 = 从头重放（真话：reset 由调用方按 next 重立基线）
    }
  }

  /**
   * 深观层服务面纪律（§0.10 的外延）：/events 是出向面——private 留痕行的原文不出去
   * （正文打码「（深观）」，游标照走；同 recall 情绪流 noteEmotion 的打码先例）；
   * deep recall 的 echo 行 query 可能是深观原文，且 text 会把 query 拼进去
   * （「被想起：『…』→ ids」）→ query 与 text 一并打码（§0.9 origins.lastQuery 同款）。
   * 行本身照流（at/id/refs 照旧），对账不受影响。
   */
  function maskEventRow(row) {
    if (!row || typeof row !== 'object') return row
    if (row.private === true) return { ...row, text: '（深观）' }
    if (row.kind === 'echo' && row.deep === true) return { ...row, text: '（深观）', query: '' }
    return row
  }

  function events(sinceRaw) {
    const cur = parseSince(sinceRaw)
    const files = [
      ['lines', book.files.lines, cur.lines],
      ['echo', book.files.echo, cur.echo],
      ['vikarma', book.files.vikarma, cur.vikarma],
    ]
    const out = []
    const nextOffsets = {}
    const reset = []
    for (const [name, file, offset] of files) {
      const got = readJsonLinesFrom(file, offset) // 字节游标尾读：只读新追加的字节（ADR-0006 尾读纪律）
      if (got.reset) reset.push(name)
      for (const row of got.rows) {
        out.push({ v: 1, src: name, at: Number(row?.at) || 0, row: maskEventRow(row) })
      }
      nextOffsets[name] = got.next
    }
    out.sort((a, b) => (a.at - b.at) || (a.src < b.src ? -1 : a.src > b.src ? 1 : 0))
    return { v: 1, ok: true, count: out.length, events: out, next: encodeSince(nextOffsets), ...(reset.length ? { reset } : {}) }
  }

  /* ---------------- HTTP 面 ---------------- */

  function send(res, code, obj) {
    try {
      res.statusCode = code
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.setHeader('cache-control', 'no-store')
      res.end(JSON.stringify(obj ?? null))
    } catch {
      /* 连接断了就算了 */
    }
  }

  function readBody(req, maxBytes = 65536) {
    return new Promise((resolvePromise) => {
      const chunks = []
      let size = 0
      let done = false
      const finish = (value) => {
        if (done) return
        done = true
        resolvePromise(value)
      }
      req.on?.('data', (c) => {
        size += c.length
        if (size > maxBytes) {
          finish('')
          try {
            req.destroy?.()
          } catch {
            /* ignore */
          }
          return
        }
        chunks.push(c)
      })
      req.on?.('end', () => finish(Buffer.concat(chunks).toString('utf8')))
      req.on?.('error', () => finish(''))
    })
  }

  const GET_PATHS = new Set(['/health', '/status', '/recall', '/sections', '/events', '/memory_list', '/emotion_state'])
  const POST_PATHS = new Set(['/remember', '/narrate', '/transform', '/vikarma', '/forget', '/emotion_tune'])

  let yieldLogged = false

  // R6：身体状态只读面（/dsh-body/status 的服务侧翻译）——身体器官本体在 DSH 侧 tick，
  // 但状态落盘在 <bodyHome>/state.json；服务只读它 + 文件心跳（tick 落盘时刻），让星图 HUD
  // 的身体条在换跑道后继续亮（只读别家写自己家，与快层读 body-events 同纪律）。
  //
  // R9 身体观察面板（Amikar 设计）：readings/heartbeat 形状不动（旧 UI 字节级兼容），新观察面
  // 全挂 v2 键——v2 全字段从 state.json 直接透传（服务零计算：不在服务侧派生任何新语义量，
  // 死水/包络/悬置判定都在 UI 观察面做）；今日曲线：histH/histE 随 state 透传，mood/anger/
  // sadness 若 state 已长出 histM/histA/histS（R9 核）则透传之，否则用服务内存滚动环从每次
  // 读到的 state 标量采样兜底（同拍去重按 atMs，跨 dayKey 清环，零新 IO——不碰 body-events，
  // 不读第二份文件）。余额真话：v2 状态不记余额（适配层输入），lastSeenBalance 是 v1 遗留——
  // 在就透传，不在就 null，不造数。
  const bodySamples = { dayKey: '', atMs: 0, histM: [], histA: [], histS: [] }
  const BODY_SAMPLE_MAX = 96 // 96 拍 × 5 分钟 ≈ 8 小时观察窗（核环 32 拍 ≈ 2.7h 的服务侧加长兜底）
  function bodySampleFallback(st, now) {
    const dayKey = String(st.dayKey ?? '')
    const at = Number(st.atMs) || now
    if (dayKey !== bodySamples.dayKey) {
      bodySamples.dayKey = dayKey
      bodySamples.histM = []
      bodySamples.histA = []
      bodySamples.histS = []
      bodySamples.atMs = 0
    }
    if (at === bodySamples.atMs) return // 同一拍重复请求不重复采样
    bodySamples.atMs = at
    const push = (arr, v) => {
      const n = Number(v)
      arr.push({ t: at, v: Number.isFinite(n) ? Math.round(n * 100) / 100 : 0 })
      if (arr.length > BODY_SAMPLE_MAX) arr.splice(0, arr.length - BODY_SAMPLE_MAX)
    }
    push(bodySamples.histM, st.mood)
    push(bodySamples.histA, st.anger)
    push(bodySamples.histS, st.sadness)
  }

  function buildBodyStatus() {
    const stateFile = join(bodyHome, 'state.json')
    const st = readJsonSafe(stateFile, null)
    if (!st || typeof st !== 'object') return null
    let mtimeMs = null
    try {
      mtimeMs = statSync(stateFile).mtimeMs
    } catch {
      mtimeMs = null
    }
    const now = Date.now()
    const round1 = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 10) / 10 : null)
    // R9：观察曲线——state 自带环（R9 核）优先；没有（老 state 还没跑到新核）走内存派生环
    bodySampleFallback(st, now)
    const series = (fromState, fallback) => {
      const a = Array.isArray(fromState) ? fromState : []
      return a.length ? a : fallback
    }
    const arr = (v) => (Array.isArray(v) ? v : [])
    const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
    const numOr = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d)
    return {
      ok: true,
      mode: 'service-readonly',
      now: new Date(now).toISOString(),
      readings: {
        hunger: round1(st.hunger),
        energy: round1(st.energy),
        mood: round1(st.mood),
        anger: round1(st.anger),
        sadness: round1(st.sadness),
      },
      heartbeat: {
        lastAt: mtimeMs ? new Date(mtimeMs).toISOString() : null,
        ageMs: mtimeMs ? now - mtimeMs : null,
        note: '文件心跳（身体 tick 落盘时刻）——身体器官本体在 DSH 侧',
      },
      // R9 身体观察面板（Amikar 设计）：v2 全字段透传（state.json 直读，服务零计算/零新 IO）
      v2: {
        v: numOr(st.v, null),
        seq: numOr(st.seq, 0),
        dayKey: String(st.dayKey ?? ''),
        atMs: numOr(st.atMs, null),
        moodSpring: numOr(st.moodSpring, 0),
        moodV: numOr(st.moodV, 0),
        echoPos: numOr(st.echoPos, 0),
        echoNeg: numOr(st.echoNeg, 0),
        dayMoodEventSum: numOr(st.dayMoodEventSum, 0),
        stateEmitCountToday: numOr(st.stateEmitCountToday, 0),
        lastStateEmitMs: numOr(st.lastStateEmitMs, 0),
        silenceCountToday: numOr(st.silenceCountToday, 0),
        pendingA: arr(st.pendingA),
        pendingS: arr(st.pendingS),
        buckets: obj(st.buckets),
        recentTexts: arr(st.recentTexts),
        mealsEaten: arr(st.mealsEaten),
        histH: arr(st.histH),
        histE: arr(st.histE),
        histM: series(st.histM, bodySamples.histM),
        histA: series(st.histA, bodySamples.histA),
        histS: series(st.histS, bodySamples.histS),
        topUp: { count: numOr(st.topUpCount, 0), last: st.lastTopUp ?? null },
        missed: { countToday: numOr(st.missedCountToday, 0), lastAtMs: st.lastMissedAtMs ?? null },
        lastMeal: st.lastMeal ?? null,
        balance: st.lastSeenBalance != null ? st.lastSeenBalance : null, // v2 不记余额（适配层输入）——v1 遗留在就带，不在就 null
      },
    }
  }

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const path = url.pathname.replace(/\/+$/, '') || '/'
    const method = String(req.method ?? 'GET').toUpperCase()
    // R6：最小只读状态页（GET / 与 /ui）——token 走 URL 参数（loopback-only 服务的本地查看面；
    // 其余路由照旧走 X-Shihai-Token 头，fail-closed 不变）。页面由服务托管：service/web/status.html。
    if (method === 'GET' && (path === '/' || path === '/ui')) {
      const qToken = url.searchParams.get('token')
      const pageOk = authOk && typeof qToken === 'string' && qToken.length > 0 && tokenMatches(qToken, auth.token)
      if (!pageOk) {
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end('<!doctype html><meta charset="utf-8"><title>识海</title><p>需要令牌：在 URL 后带 <code>?token=…</code>（token 文件在 &lt;dataDir&gt;/service-token.json）。本服务 loopback-only，令牌不出本机。</p>')
        return
      }
      // R6：验签后派发会话 cookie——ui.html 的同源 fetch 不带 token 头，靠 cookie 过后续路由的闸
      res.setHeader('set-cookie', `shihai_token=${encodeURIComponent(auth.token)}; Path=/; HttpOnly; SameSite=Strict`)
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(readFileSync(path === '/ui' ? join(HERE, '..', 'dsh-remember', 'ui.html') : join(HERE, 'web', 'status.html'), 'utf8'))
      return
    }
    // R6：星图 HUD 的服务面驻留数据源——ui.html 的三个 fetch 的 service 侧翻译。
    // 鉴权 = X-Shihai-Token 头或 /ui 派发的会话 cookie（浏览器页面的 fetch 自动带）。
    if (path === '/dsh-remember/status' || path === '/dsh-body/status' || path === '/dsh-qq-bridge/status' || path === '/dsh-remember/selftest' || path === '/dsh-remember/config') {
      if (!authOk) {
        send(res, 503, { ok: false, error: '鉴权组件不可用（fail closed）' })
        return
      }
function decodeSafe(s) { try { return decodeURIComponent(s) } catch { return String(s ?? '') } } // S9 修：畸形 % 序列曾 500（外层兜住但不真话）

      let cookieToken = ''
      for (const part of String(req.headers.cookie ?? '').split(';')) {
        const idx = part.indexOf('=')
        if (idx > 0 && part.slice(0, idx).trim() === 'shihai_token') cookieToken = decodeSafe(part.slice(idx + 1).trim())
      }
      const presented = req.headers['x-shihai-token'] ?? (cookieToken || undefined)
      if (Array.isArray(presented) || !tokenMatches(presented, auth.token)) {
        send(res, 401, { ok: false, error: '令牌缺失或不正确（先开 /ui?token=… 拿会话）' })
        return
      }
      if (path === '/dsh-remember/status') {
        send(res, 200, statusCommands.buildStatus())
        return
      }
      if (path === '/dsh-remember/selftest') {
        send(res, 200, { ok: health().ok, ms: 0, note: '服务侧 /health 三项即自检（进程/账本可写/游标新鲜）', dataDir: '识海服务侧' })
        return
      }
      if (path === '/dsh-body/status') {
        // R6：身体条的服务只读面——state.json 读得出就亮，读不出保持真话 503
        const bs = buildBodyStatus()
        if (bs) send(res, 200, bs)
        else send(res, 503, { ok: false, error: `身体状态文件读不出（身体器官在 DSH 侧，state 文件不在 ${bodyHome}\\state.json）` })
        return
      }
      // /dsh-qq-bridge/status：桥的器官在 DSH 侧（换跑道过渡期）——真话 503，HUD 的灯如实显示。
      send(res, 503, { ok: false, error: '该器官在 DSH 侧（换跑道过渡期，此数据面未上服务）' })
      return
    }
    try {
      // 鉴权 fail-closed（§0.3）：全路由先过 token；鉴权组件本身不可用 → 503 拒绝服务
      if (!authOk) {
        send(res, 503, { ok: false, error: '鉴权组件不可用（token 读不出），拒绝服务（fail closed）' })
        return
      }
      const presented = req.headers['x-shihai-token']
      if (Array.isArray(presented) || !tokenMatches(presented, auth.token)) {
        send(res, 401, { ok: false, error: 'X-Shihai-Token 缺失或不正确' })
        return
      }
      // 单例闸：锁被 inline 接管 = 服务让位（D4 语义在服务面的翻译；§0.7 不许同 dataDir 同跑）
      if (!instanceStillOwner(lock)) {
        if (!yieldLogged) {
          yieldLogged = true
          log('单例闸：账本锁已被别的实例接管——服务让位，拒绝服务（§0.7：inline 与 service 不许同 dataDir 同跑）。')
        }
        send(res, 503, { ok: false, error: '单例闸：账本已由别的实例接管，本服务让位（§0.7 不许同 dataDir 同跑）。' })
        return
      }

      // R9 D-3 第一步：OS 规则读写路由（§4.1 规则住 <dataDir>/os-rules.jsonl——路径与读法照
      // os.mjs 编译器同源：osCompiler.rulesPath / readRules()，种子落户/坏行容错/mtime 热检全继承）。
      // GET = 全量行回执（append-only 账本行原样返回，含被顶替的旧行与休眠行；bad = 坏行真话）；
      // POST = 追记一条（校验照 os.test schema 口径：kind ∈ OS_KINDS 六枚举、scene 非空数组、
      // topic 字符串数组可空、rule 非空 ≤500 字、enabled 缺省 true；id 自动 os_NNNN 顺延 =
      // 现有最大 N+1；at=now；source 服务端写死 'web-panel'——客户端带 source 一律 400）。
      // 写盘 = appendJsonLineFsync（一行一账）；GET/POST 双方法路由不走 GET_PATHS/POST_PATHS
      // 集合（那两个集合互斥，双方法路由在这里自带方法闸）。
      if (path === '/os/rules') {
        if (method === 'GET') {
          const got = osCompiler.readRules()
          if (got.error) {
            send(res, 500, { ok: false, error: got.error })
            return
          }
          // R11 批 F（维护者「启用停用在同一条，不是又生成个新的」）：面板吃**物化视图**——
          // 同 id 后行顶前行（账本 append-only 原样，显示按现行态收敛）；原始行数照报 raw。
          const latestById = new Map()
          for (const r of got.rules) {
            if (r && r.id) latestById.set(String(r.id), r)
          }
          send(res, 200, { v: 1, ok: true, rules: [...latestById.values()], raw: got.rules.length, bad: got.bad })
          return
        }
        if (method === 'POST') {
          const raw = await readBody(req)
          let body = {}
          try {
            body = raw ? JSON.parse(raw) : {}
          } catch {
            send(res, 400, { ok: false, error: '发过来的不是 JSON' })
            return
          }
          if (!isObj(body)) body = {}
          if (body.source !== undefined) {
            send(res, 400, { ok: false, error: "source 不收——出处服务端写死 'web-panel'，这个字段别带。" })
            return
          }
          // R10A-12/C-05（面板能力缺口）：带 id = 同 id 顶行（append-only 的停用/启用通道）——
          // 只收 {id, enabled}，其余字段从现行行照抄（后行顶前行，现行行是唯一真值）；改内容 =
          // 停用旧条后另记新条。不带 id = 新增（原有形状，id 自动顺延）——两种形态不混，混了 400。
          if (body.id !== undefined) {
            const ruleId = typeof body.id === 'string' ? body.id.trim() : ''
            if (!/^os_\d{4}$/.test(ruleId)) {
              send(res, 400, { ok: false, error: `id 形状只认 os_NNNN（收到：${JSON.stringify(body.id ?? null).slice(0, 60)}）` })
              return
            }
            if (body.kind !== undefined || body.scene !== undefined || body.topic !== undefined || body.rule !== undefined) {
              send(res, 400, { ok: false, error: '带 id 的顶行只收 {id, enabled}——改内容请停用旧条后另记新条（append-only 不改写）。' })
              return
            }
            if (typeof body.enabled !== 'boolean') {
              send(res, 400, { ok: false, error: '顶行的 enabled 必填（布尔）——停用/启用要说清楚。' })
              return
            }
            const present = osCompiler.readRules()
            if (present.error) {
              send(res, 500, { ok: false, error: `规则文件读不出，拒写（不带病追加）：${present.error}` })
              return
            }
            let latest = null
            for (const r of present.rules) {
              if (String(r?.id ?? '') === ruleId) latest = r // 后行顶前行：取最后一行
            }
            if (!latest) {
              send(res, 400, { ok: false, error: `没有这条 id（现行规则里没有 ${ruleId}）——顶行只对在账的规则。` })
              return
            }
            const row = { id: ruleId, at: Date.now(), source: 'web-panel', kind: latest.kind, scene: latest.scene, topic: latest.topic, rule: latest.rule, enabled: body.enabled }
            try {
              appendJsonLineFsync(osCompiler.rulesPath, row)
            } catch (err) {
              log(`OS 规则顶行失败 ${ruleId}：${String(err?.stack ?? err?.message ?? err).slice(0, 300)}`)
              send(res, 500, { ok: false, error: `OS 规则顶行失败（${String(err?.code ?? '盘面错误')}）——详情在服务日志。` })
              return
            }
            log(`OS 规则顶行：${ruleId} → enabled=${body.enabled}（append-only 同 id 顶行，内容照抄现行行）`)
            send(res, 200, { v: 1, ok: true, id: ruleId, superseded: true })
            return
          }
          const kind = typeof body.kind === 'string' ? body.kind.trim() : ''
          if (!OS_KINDS.includes(kind)) {
            send(res, 400, {
              ok: false,
              error: `kind 只认六枚举之一：${OS_KINDS.join(' / ')}（收到：${JSON.stringify(body.kind ?? null).slice(0, 60)}）`,
            })
            return
          }
          if (!Array.isArray(body.scene) || body.scene.length === 0) {
            send(res, 400, { ok: false, error: 'scene 得是非空数组（元素 * / solo / private / private:* / group:* / group:<id>，* = 恒选）' })
            return
          }
          const scene = body.scene.map((s) => (typeof s === 'string' ? s.trim() : ''))
          const badScene = scene.find((s) => !s || !OS_SCENE_RE.test(s))
          if (badScene !== undefined) {
            send(res, 400, {
              ok: false,
              error: `scene 元素只认 * / solo / private / private:* / group:* / group:<id>（收到：${JSON.stringify(badScene).slice(0, 60)}）`,
            })
            return
          }
          let topic = []
          if (body.topic !== undefined && body.topic !== null) {
            if (!Array.isArray(body.topic)) {
              send(res, 400, { ok: false, error: 'topic 得是字符串数组（可空/缺省 = 恒选）' })
              return
            }
            topic = body.topic.map((s) => (typeof s === 'string' ? s.trim() : ''))
            if (topic.some((s) => !s)) {
              send(res, 400, { ok: false, error: 'topic 元素得是非空字符串' })
              return
            }
          }
          const rule = typeof body.rule === 'string' ? body.rule.trim() : ''
          if (!rule) {
            send(res, 400, { ok: false, error: 'rule 正文必填（非空字符串，≤500 字）' })
            return
          }
          if (rule.length > 500) {
            send(res, 400, { ok: false, error: `rule 太长：${rule.length} 字，上限 500 字` })
            return
          }
          let enabled = true
          if (body.enabled !== undefined && body.enabled !== null) {
            if (typeof body.enabled !== 'boolean') {
              send(res, 400, { ok: false, error: 'enabled 得是布尔（缺省 true）' })
              return
            }
            enabled = body.enabled
          }
          // id 顺延：读现有全量行取最大 os_NNNN + 1（读不出事故口径 = 拒写，不带病追加）
          const present = osCompiler.readRules()
          if (present.error) {
            send(res, 500, { ok: false, error: `规则文件读不出，拒写（不带病追加）：${present.error}` })
            return
          }
          // R11 批 F（维护者「意思重复的显示已有不添加；已有停用态的直接启用那一条」）：新增前查重——
          // 归一化文字（去全部空白）与现行规则（同 id 物化后）逐条比对：
          //   · 现行启用的同文 → 不添加，如实回执 {exists:true, id}（意思重复显示已有）
          //   · 现行停用的同文 → 直接顶行启用那一条（append-only 同 id 顶行，内容照抄）
          const normRule = (s) => String(s ?? '').replace(/\s+/g, '')
          const ruleKey = normRule(rule)
          const latestById = new Map()
          for (const r of present.rules) {
            if (r && r.id) latestById.set(String(r.id), r)
          }
          let dup = null
          for (const [dupId, r] of latestById) {
            if (normRule(r.rule) === ruleKey) { dup = r; break }
          }
          if (dup) {
            if (dup.enabled) {
              send(res, 200, { v: 1, ok: true, exists: true, id: dup.id, note: `已有同样文字的规则（${dup.id}，现行启用中）——未添加新条。` })
            } else {
              const row = { id: dup.id, at: Date.now(), source: 'web-panel', kind: dup.kind, scene: dup.scene, topic: dup.topic, rule: dup.rule, enabled: true }
              try {
                appendJsonLineFsync(osCompiler.rulesPath, row)
              } catch (err) {
                log(`OS 规则查重启用失败 ${dup.id}：${String(err?.stack ?? err?.message ?? err).slice(0, 300)}`)
                send(res, 500, { ok: false, error: `查重启用失败（${String(err?.code ?? '盘面错误')}）——详情在服务日志。` })
                return
              }
              log(`OS 规则查重启用：${dup.id}（同文停用规则直接启用——append-only 同 id 顶行）`)
              send(res, 200, { v: 1, ok: true, id: dup.id, reactivated: true, note: '已有同样文字的停用规则——已直接启用。' })
            }
            return
          }
          let maxN = 0
          for (const r of present.rules) {
            const m = /^os_(\d{4})$/.exec(String(r?.id ?? ''))
            if (m) {
              const n = Number(m[1])
              if (n > maxN) maxN = n
            }
          }
          if (maxN >= 9999) {
            send(res, 500, { ok: false, error: 'os_ 号段用尽（四位 9999 封顶）——先扩位，这条拒写。' })
            return
          }
          const id = `os_${String(maxN + 1).padStart(4, '0')}`
          const row = { id, at: Date.now(), source: 'web-panel', kind, scene, topic, rule, enabled }
          try {
            appendJsonLineFsync(osCompiler.rulesPath, row)
          } catch (err) {
            log(`OS 规则追记失败 ${id}：${String(err?.stack ?? err?.message ?? err).slice(0, 300)}`)
            // R10A-06（P3）：客户端回执只给 err.code + 人话（err.message 带 ENOENT 全路径形状），全量在上行日志
            send(res, 500, { ok: false, error: `OS 规则追记失败（${String(err?.code ?? '盘面错误')}）——详情在服务日志。` })
            return
          }
          log(`OS 规则追记：${id}（kind=${kind}，scene=${scene.join('|')}，source=web-panel）`)
          send(res, 200, { v: 1, ok: true, id })
          return
        }
        send(res, 405, { ok: false, error: '/os/rules 只收 GET / POST' })
        return
      }
      if (!GET_PATHS.has(path) && !POST_PATHS.has(path)) {
        send(res, 404, { ok: false, error: `没有这条路：${path.slice(0, 80)}` })
        return
      }
      const wantPost = POST_PATHS.has(path)
      if (wantPost && method !== 'POST') {
        send(res, 405, { ok: false, error: '只收 POST' })
        return
      }
      if (!wantPost && method !== 'GET') {
        send(res, 405, { ok: false, error: '只收 GET' })
        return
      }

      if (path === '/health') {
        send(res, 200, health())
        return
      }
      if (path === '/status') {
        // 全内存口径（ADR-0006）：buildStatus 内部带增量拉取（快层/意图/情绪），逐字段同 inline
        const statusPayload = statusCommands.buildStatus()
        // R11 批 F（灾备施工稿 D-c）：备份状态注入——amikar 侧 backup.mjs 写 backup-status.json
        // （账本家内一个 namespaced 小文件，账本零触碰）；星图账本统计区据此亮「备份 ✓/失败」。
        // 失败要响（不静默）；字段缺失 = 还没跑过备份 = 不显示（不发明）。
        try {
          statusPayload.backup = JSON.parse(readFileSync(join(dataDir, 'backup-status.json'), 'utf8'))
        } catch { statusPayload.backup = null }
        send(res, 200, statusPayload)
        return
      }
      if (path === '/events') {
        send(res, 200, events(url.searchParams.get('since')))
        return
      }
      if (path === '/recall') {
        const q = url.searchParams
        const args = {}
        if (q.has('q')) args.query = q.get('q')
        if (q.has('limit')) args.limit = Number(q.get('limit'))
        if (q.has('kind')) args.kind = q.get('kind')
        if (q.has('full')) args.full = q.get('full') === 'true' || q.get('full') === '1'
        if (q.has('deep')) args.deep = q.get('deep') === 'true' || q.get('deep') === '1'
        if (q.has('include_sealed')) args.include_sealed = q.get('include_sealed') === 'true' || q.get('include_sealed') === '1'
        if (q.has('group')) args.group = q.get('group')
        const aud = parseAudience(q.get('audience'))
        if (!aud.ok) {
          send(res, 400, { ok: false, error: aud.error })
          return
        }
        // 回执 = recallCommands.recall 原样（resurrect 条件字段透传，§0.1/批 A 红线），加 v:1 信封
        const receipt = withAudience(aud.value, () =>
          recallCommands.recall(args, { cwd: String(q.get('cwd') ?? ''), sessionId: String(q.get('sessionId') ?? '') }),
        )
        send(res, 200, { v: 1, ...receipt })
        return
      }
      if (path === '/sections') {
        const q = url.searchParams
        const aud = parseAudience(q.get('audience'))
        if (!aud.ok) {
          send(res, 400, { ok: false, error: aud.error })
          return
        }
        const t = Date.now()
        // 七段 + 主池段（决策本体在 commands/status.mjs，与注入区同源；受众过滤在窗口内生效）
        const sections = withAudience(aud.value, () => ({
          main: statusCommands.currentSection(t, null),
          self: statusCommands.currentSelfSection(t),
          unsettled: statusCommands.currentUnsettledSection(t),
          curiosity: statusCommands.currentCuriositySection(t),
          knowledge: statusCommands.currentKnowledgeSection(t),
          habit: statusCommands.currentHabitSection(t),
          stream: statusCommands.currentStreamSection(t),
          narration: statusCommands.currentNarrationSection(t),
          emotion: statusCommands.currentEmotionSection(t),
          person: statusCommands.currentPersonSection(t),
          // 预告段（像真人陪伴改造之四，G1）：她的日子事前预判式关心——决策本体在 commands/status.mjs
          anticipate: statusCommands.currentAnticipateSection(t),
          // 接续卡段（生命内核三期 A）：上次何时在干嘛、挂念什么——决策本体在 commands/status.mjs
          continuity: statusCommands.currentContinuitySection(t),
          // 第一原则段（生命内核四期 G4 骨气）：她给自己立的规矩跟着进回合——决策本体在 commands/status.mjs
          principles: statusCommands.currentPrinciplesSection(t),
          // 五期：执念（还挂着的旧事，读侧派生）与憧憬（wishes.jsonl）——决策本体在 commands/status.mjs
          obsession: statusCommands.currentObsessionSection(t),
          wishes: statusCommands.currentWishesSection(t),
        }))
        const usedAud = aud.value ?? ledgerAud.currentAudience(t)
        // R6 批 B：os=1 增量（§0.2 请求驱动的可选查询参数，非字段私扩，v:1 信封不动）。
        // 缺省不带 os=1 → 不进这分支，响应对象与批 A 同一字面量（字节级零变化——批 A 的壳只读 os 键）。
        // topic=：csv 关键词标签（§4.2 步骤 4——壳的 contains 提取在前，这里只做交集）。
        let osOut = null
        if (q.get('os') === '1' || q.get('os') === 'true') {
          const topics = String(q.get('topic') ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
          osOut = osCompiler.compileOsSection(usedAud, topics, t)
        }
        send(
          res,
          200,
          osOut
            ? { v: 1, ok: true, audience: usedAud, at: new Date(t).toISOString(), sections, os: osOut }
            : { v: 1, ok: true, audience: usedAud, at: new Date(t).toISOString(), sections },
        )
        return
      }
      // 批 C（R4 批 C）：九工具完整双模式的服务面补全——memory_list / emotion_state / emotion_tune
      // 三路由（施工稿批 B 路由表没有、README「九工具的完整双模式在批 C」的兑现）。回执 = 命令层
      // 原样 + v:1 信封（§0.1）；受众按账本现算（§0.2），深观层过滤经命令层自动继承（§0.10）。
      if (path === '/memory_list') {
        const q = url.searchParams
        const receipt = ledgerAud.memoryList({}, { cwd: String(q.get('cwd') ?? ''), sessionId: String(q.get('sessionId') ?? '') })
        send(res, 200, { v: 1, ...receipt })
        return
      }
      if (path === '/emotion_state') {
        const q = url.searchParams
        const args = {}
        if (q.has('limit')) args.limit = Number(q.get('limit'))
        send(res, 200, { v: 1, ...emotion.emotionState(args) })
        return
      }

      // POST 五件：回执 = 命令层原样 + v:1 信封（§0.1 任务对象）；enabled/scope 检查照 inline 壳
      const raw = await readBody(req)
      let body = {}
      try {
        body = raw ? JSON.parse(raw) : {}
      } catch {
        send(res, 400, { ok: false, error: '发过来的不是 JSON' })
        return
      }
      if (!isObj(body)) body = {}
      const { cwd, sessionId, ...args } = body
      const ctx = { cwd: String(cwd ?? ''), sessionId: String(sessionId ?? '') }
      let receipt
      if (path === '/remember') {
        if (!getCfg().enabled) receipt = { ok: false, id: '', note: '账本现在是关着的（设置 → 记得）。' }
        else receipt = await rememberCommands.remember(args, ctx)
      } else if (path === '/forget') {
        if (!getCfg().enabled) receipt = { ok: false, id: '', note: '账本现在是关着的。' }
        else receipt = writeCommands.forget(args, ctx)
      } else if (path === '/narrate') {
        if (!getCfg().enabled) receipt = { ok: false, id: '', note: '账本现在是关着的。' }
        else receipt = writeCommands.narrate(args, ctx)
      } else if (path === '/transform') {
        if (!getCfg().enabled) receipt = { ok: false, id: '', note: '账本现在是关着的。' }
        else receipt = writeCommands.transform(args, ctx)
      } else if (path === '/vikarma') {
        if (!getCfg().enabled) receipt = { ok: false, id: '', note: '账本现在是关着的。' }
        else receipt = emotion.vikarma(args, ctx)
      } else if (path === '/emotion_tune') {
        // 与 inline 同：emotion_tune 壳不做 enabled 前置——命令层自持同款回执（设置 → 记得 那句）
        receipt = emotion.emotionTune(args)
      }
      send(res, 200, { v: 1, ...receipt })
    } catch (err) {
      log(`请求处理异常 ${method} ${path}：${String(err?.stack ?? err?.message ?? err).slice(0, 400)}`)
      try {
        send(res, 500, { ok: false, error: String(err?.message ?? err).slice(0, 300) })
      } catch {
        /* 连接已断 */
      }
    }
  }

  const port = Number(opts.port ?? process.env.SHIHAI_SERVICE_PORT ?? SERVICE_DEFAULT_PORT)
  const host = String(opts.host ?? '127.0.0.1')
  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      log(`请求分发异常：${String(err?.stack ?? err?.message ?? err).slice(0, 400)}`)
      try {
        send(res, 500, { ok: false, error: String(err?.message ?? err).slice(0, 300) })
      } catch {
        /* 连接已断 */
      }
    })
  })
  await new Promise((resolveListen, rejectListen) => {
    const onError = (err) => rejectListen(err) // EADDRINUSE 等原样上抛——真话（§0.7）
    server.once('error', onError)
    server.listen(Number.isFinite(port) && port > 0 ? port : 0, host, () => {
      server.off?.('error', onError)
      resolveListen()
    })
  })
  const actualPort = server.address()?.port ?? port
  log(
    `服务起 v${VERSION}：http://${host}:${actualPort}（home=${home}，dataDir=${dataDir}，token=${tokenFile}${auth.created ? '，新生成' : '，复用'}）——` +
      `单实例锁 ${lock.lockFile}（非接管式 claim${lock.stale ? '，接管了陈旧锁' : ''}）`,
  )

  /* ---------------- 心跳：情绪拍的最小复刻（inline emotion beat 同款；跑一晚账照长的引擎） ---------------- */

  let stopped = false
  let beatTimer = null
  let lastCardAt = 0 // 接续卡（生命内核三期 A）上一次写卡时刻；0 = 本轮还没写过

  /** 拼一张接续卡写盘（单实现住 lib/continuity.js；inline index.js 的同名拍同源同调）。
   *  写成返回 true，调用方记账拍点；关档/坏账返回 false（不拖累心跳里别的器官）。 */
  function buildAndWriteContinuityCard(t, { lastSeen = null } = {}) {
    const cc = getCfg()
    if (!cc.enabled || cc.continuityEnabled === false) return false
    try {
      writeCard(
        join(dataDir, CONTINUITY_FILE),
        buildCard({
          now: t,
          lastSeen,
          intentEvents: intentAllEvents(t),
          nodes: book.nodes,
          moodBase: readBodyMoodBase({ bodyHome }),
          owed: readOwed({ reachStateFile: join(home, '.dsh-reach', 'state.json') }),
        }),
      )
      return true
    } catch (err) {
      log(`接续卡写卡失败：${String(err?.message ?? err).slice(0, 160)}`)
      return false
    }
  }

  const beat = () => {
    if (stopped) return
    const c = getCfg()
    const waitMs = Math.max(1, Number(c.emotionTickMinutes) || 1) * 60_000
    beatTimer = setTimeout(() => {
      if (stopped) return
      // 让位闸（R1A-02 同族）：锁易主就不再抄副本/认情绪
      if (instanceStillOwner(lock)) {
        const now = Date.now()
        const cc = getCfg()
        if (cc.enabled && cc.emotionEnabled !== false) {
          try {
            emotion.pullFast(now)
            emotion.pullIntent(now)
            emotion.pullEmotion(now)
          } catch (err) {
            log(`心跳出错：${String(err?.message ?? err).slice(0, 200)}`)
          }
        }
        // 接续卡（生命内核三期 A）：到点写一张轻卡（continuityWriteMinutes 拍，inline 同款）；
        // 停机前 close 再补一张带 lastSeen 的——「上次」的来源。
        if (cc.enabled && cc.continuityEnabled !== false && now - lastCardAt >= Math.max(1, Number(cc.continuityWriteMinutes) || 30) * 60_000) {
          if (buildAndWriteContinuityCard(now)) lastCardAt = now
        }
        // 五期 · DMN 走神（默认关）：lib/wander.js 自己判间隔/日帽；撞到就在记忆图上记一笔 echo。
        if (cc.enabled && cc.wanderEnabled === true) {
          try {
            const wobbleFile = join(dataDir, WANDER_FILE)
            const st = readJsonSafe(wobbleFile, {})
            const got = runWander({
              book,
              cfg: cc,
              now,
              state: st,
              shareQueueFile: resolveWanderShareQueueFile(cc, resolveDshHome()),
            })
            if (got && got.state && got.state !== st) atomicWriteJson(wobbleFile, got.state)
            if (got?.ok) log(`走神：想起 ${got.node?.id ?? '?'}（${got.why}）`)
            if (got?.shared?.ok) log(`走神：把 ${got.node?.id ?? '?'} 接进分享队列 ${got.shared.id ?? '?'}`)
          } catch (err) {
            log(`走神拍出错：${String(err?.message ?? err).slice(0, 200)}`)
          }
        }
        // 六期 · 睡眠重放（默认关）：lib/sleep-replay.js 自己判夜间窗口/一晚一次；到点就重读旧账记 source='sleep' 的 echo。
        if (cc.enabled && cc.sleepReplayEnabled === true) {
          try {
            const sleepFile = join(dataDir, SLEEP_REPLAY_FILE)
            const st = readJsonSafe(sleepFile, {})
            let emotionState = null
            try {
              emotionState = emotion.emotionStateRaw(now) // 九期：此刻心境（读不到就不染，不挡重读）
            } catch {
              emotionState = null
            }
            let mood = null
            try {
              mood = readBodyMoodBase({ bodyHome }) // 7 通道快照（只记日志，读不到 null）
            } catch {
              mood = null
            }
            const got = runSleepReplay({
              book,
              cfg: cc,
              now,
              state: st,
              dataDir,
              emotionState,
              mood,
              shareQueueFile: resolveWanderShareQueueFile(cc, resolveDshHome()),
            })
            if (got && got.state && got.state !== st) atomicWriteJson(sleepFile, got.state)
            if (got?.ok) log(`睡眠重放：夜里重读 ${got.picked?.length ?? 0} 条（echo ${got.rows} 行，重染色 ${got.recolorRows?.length ?? 0} 条，剥刺痛 ${got.soothRows?.length ?? 0} 条${got.share?.ok ? '，分享 1 条' : ''}）`)
          } catch (err) {
            log(`睡眠重放拍出错：${String(err?.message ?? err).slice(0, 200)}`)
          }
        }
      }
      beat()
    }, waitMs)
    if (typeof beatTimer?.unref === 'function') beatTimer.unref()
  }
  beat()

  async function close() {
    stopped = true
    try {
      if (beatTimer) clearTimeout(beatTimer)
    } catch {
      /* ignore */
    }
    try {
      server.closeIdleConnections?.()
    } catch {
      /* 老版本 Node 没有就不理 */
    }
    await new Promise((resolveClose) => {
      try {
        server.close(() => resolveClose())
      } catch {
        resolveClose()
      }
    })
    // 停机前补写接续卡（生命内核三期 A）：lastSeen=此刻。锁还 own 的时候写——让位了就不动账。
    try {
      if (instanceStillOwner(lock)) buildAndWriteContinuityCard(Date.now(), { lastSeen: Date.now() })
    } catch {
      /* ignore */
    }
    // 干净停机：锁还是自己的就摘掉（公告牌清位——非接管式 claim 的对称动作，防自己的残锁堵下一扇门；
    // 锁被别人接管了就不动它）
    try {
      if (instanceStillOwner(lock)) {
        rmSync(lock.lockFile, { force: true })
        log(`服务停：锁已摘（${lock.lockFile}）`)
      } else {
        log('服务停：锁已易主，不动它')
      }
    } catch (err) {
      log(`服务停：摘锁失败（${String(err?.message ?? err).slice(0, 120)}）`)
    }
  }

  return { port: actualPort, host, close, token: auth.token, tokenFile, home, dataDir, log }
}

/* ---------------------------------------------------------------- main（直接运行时） */

async function main() {
  const svc = await startServer({ echo: true })
  const stop = async () => {
    try {
      await svc.close()
    } finally {
      process.exit(0)
    }
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  console.log(`[shihai-service] listening on http://${svc.host}:${svc.port}（token 文件：${svc.tokenFile}）`)
}

const thisFile = (() => {
  try {
    return fileURLToPath(import.meta.url)
  } catch {
    return ''
  }
})()
const invoked = process.argv[1] ? resolve(process.argv[1]) : ''
const sameFile = (a, b) => (process.platform === 'win32' ? String(a).toLowerCase() === String(b).toLowerCase() : a === b)
if (thisFile && invoked && sameFile(thisFile, invoked)) {
  main().catch((err) => {
    console.error(`[shihai-service] 启动失败：${String(err?.message ?? err)}`)
    process.exit(1)
  })
}
