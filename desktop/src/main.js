/**
 * main.js —— 识海桌面版主进程（Electron）。
 *
 * 职责（产品形状）：
 *   1. 单实例：二次点图标 = 唤起已有窗口，不双开；
 *   2. 服务家族自拉起：壳(12742) 不健康 → detached 隐藏拉起 service/supervisor.mjs
 *      （监督器自己管 12741+12742 的自愈——桌面壳不越权当第二个监督器）；
 *   3. token 零存储：每次从数据家凭据文件现读（shihai-shell/web-token.json、
 *      .dsh-remember/service-token.json），token 轮换桌面壳零感知、零改配置；
 *   4. 托盘常驻：打开识海 / 星图 / 重启服务家族 / 打开数据与日志目录 / 开机自启 / 退出；
 *      关窗 = 隐藏到托盘（服务家族照役，识海随时回来）；「退出」只退桌面壳，不动服务家族；
 *   5. 窗口边界记忆 + 启动页（splash）：服务醒来前给真人看得懂的进度与失败真话。
 *
 * 红线与边界：
 *   · 本件只做「窗 + 托盘 + 拉起监督器」，不碰账本、不碰任何数据文件（读 token 文件只为进页面）；
 *   · 不存 token、不写服务目录、不改 shell/service 任何行为；
 *   · 星图/页面里的新窗口：loopback(12741/12742) 开桌面窗，外链交系统浏览器。
 */

const { app, BrowserWindow, Tray, Menu, ipcMain, shell, nativeImage } = require('electron')
const { spawn, execSync } = require('node:child_process')
const { readFileSync, writeFileSync, existsSync, appendFileSync, mkdirSync } = require('node:fs')
const path = require('node:path')

const APP_ID = 'fun.shihai.desktop'
const APP_NAME = '识海'
const DEFAULT_NODE_FALLBACK = 'E:\\nodejs\\node.exe'

// ---------- 设置（%APPDATA%\ShihaiDesktop\settings.json；零密钥：本件不存任何 token） ----------
function defaultSettings() {
  return {
    repoRoot: 'E:\\大肥鱼\\shihai',
    dataHome: 'E:\\大肥鱼\\数据',
    shellPort: 12742,
    servicePort: 12741,
    nodeExe: '', // 空 = PATH 上的 node，回退 E:\nodejs\node.exe
    openAtLogin: false,
    windowBounds: null,
  }
}

let settings = defaultSettings()

function settingsFile() {
  return path.join(app.getPath('userData'), 'settings.json')
}

function readSettings() {
  const merged = defaultSettings()
  try {
    const raw = JSON.parse(readFileSync(settingsFile(), 'utf8'))
    for (const k of Object.keys(merged)) {
      if (raw && typeof raw[k] === typeof merged[k]) merged[k] = raw[k]
    }
  } catch { /* 首启没有设置文件：全默认，真话见日志 */ }
  settings = merged
}

function writeSettings() {
  try {
    mkdirSync(app.getPath('userData'), { recursive: true })
    writeFileSync(settingsFile(), JSON.stringify(settings, null, 2))
  } catch { /* 写不进就不写，不挡运行 */ }
}

// ---------- 路径派生（与 service/supervisor.mjs 同源单源：dataHome → home → 各凭据） ----------
const shihaiHome = () => path.join(settings.dataHome, 'home')
const serviceDir = () => path.join(settings.repoRoot, 'service')
const shellTokenFile = () => path.join(shihaiHome(), 'shihai-shell', 'web-token.json')
const serviceTokenFile = () => path.join(shihaiHome(), '.dsh-remember', 'service-token.json')

// ---------- 日志（userData\shihai-desktop.log；append-only，写不动就只走控制台） ----------
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`
  try { appendFileSync(path.join(app.getPath('userData'), 'shihai-desktop.log'), line + '\n') } catch { /* 静默 */ }
}

// ---------- token 现读（零存储；读不到返回空串——页面自己会说 401 真话） ----------
function readToken(file) {
  try {
    const t = JSON.parse(readFileSync(file, 'utf8')).token
    return (typeof t === 'string' && t) ? t : ''
  } catch { return '' }
}

function shellUrl() {
  const t = readToken(shellTokenFile())
  return `http://127.0.0.1:${settings.shellPort}/web${t ? `?token=${encodeURIComponent(t)}` : ''}`
}

function starUrl() {
  const t = readToken(serviceTokenFile())
  return `http://127.0.0.1:${settings.servicePort}/ui${t ? `?token=${encodeURIComponent(t)}` : ''}`
}

// ---------- 健康探针（壳 /health 无凭；服务 /health 要 token，探壳即够——壳起=家族链路到位） ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function shellHealthy() {
  try {
    const res = await fetch(`http://127.0.0.1:${settings.shellPort}/health`, { signal: AbortSignal.timeout(2500) })
    return (await res.json()).ok === true
  } catch { return false }
}

function resolveNode() {
  if (settings.nodeExe && existsSync(settings.nodeExe)) return settings.nodeExe
  if (existsSync(DEFAULT_NODE_FALLBACK)) return DEFAULT_NODE_FALLBACK
  return 'node'
}

let supervisorPid = null

/**
 * ensureFamily：壳健康就直说（不双开）；否则拉起监督器并等壳健康。
 * 返回 { ok, started, error }；onStatus 每拍回人话（splash 显示用）。
 */
let familyBootInFlight = null // D1（评审 MEDIUM）：boot-retry 连点曾并行多循环→监督器双开——in-flight 复用
async function ensureFamily({ timeoutMs = 120000, onStatus = () => {} } = {}) {
  if (familyBootInFlight) return familyBootInFlight
  familyBootInFlight = ensureFamilyInner({ timeoutMs, onStatus }).finally(() => { familyBootInFlight = null })
  return familyBootInFlight
}

async function ensureFamilyInner({ timeoutMs = 120000, onStatus = () => {} } = {}) {
  if (await shellHealthy()) return { ok: true, started: false }
  if (!existsSync(serviceDir())) {
    return { ok: false, error: `识海源码目录不在：${serviceDir()}——在 ${settingsFile()} 里改 repoRoot / dataHome。` }
  }
  onStatus('服务不在——拉起监督器…')
  try {
    // R13-E12（复审 P3-2 修正）：「设置是否等于缺省」的判据改为**声明文件值**——
    // 部署字面量不再进代码（A9 单源闭环的另一半）：settings.dataHome 与
    // service/data-home.json 的 dataHome 不同才下传 env；相同（或声明缺失）时 defer
    // 到声明文件，部署换家只改声明一处。
    let declaredHome = null
    try {
      declaredHome = JSON.parse(readFileSync(join(serviceDir(), 'data-home.json'), 'utf8'))?.dataHome ?? null
    } catch { /* 声明不在 = 无基准，settings 有值即传 */ }
    const child = spawn(resolveNode(), ['supervisor.mjs'], {
      cwd: serviceDir(), detached: true, stdio: 'ignore', windowsHide: true,
      env: {
        ...process.env,
        ...(settings.dataHome && settings.dataHome !== declaredHome ? { SHIHAI_DATA_HOME: settings.dataHome } : {}),
      },
    })
    child.unref()
    supervisorPid = child.pid
    log(`监督器已拉起（pid ${child.pid}，node=${resolveNode()}，cwd=${serviceDir()}）`)
  } catch (err) {
    return { ok: false, error: `监督器拉不起来（真话）：${String(err?.message ?? err)}` }
  }
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    onStatus(`等待识海醒来… ${Math.round((Date.now() - t0) / 1000)}s`)
    if (await shellHealthy()) return { ok: true, started: true }
    await sleep(1000)
  }
  return { ok: false, error: `${Math.round(timeoutMs / 1000)}s 内壳(${settings.shellPort})未健康——查 ${serviceDir()}\\shell-out.log 与 supervisor-stdout.log` }
}

/** killFamily：停监督器 + 按端口兜底找在役进程，整树强杀（「重启服务家族」与收尾用）。 */
function killFamily() {
  const pids = new Set()
  if (supervisorPid) pids.add(supervisorPid)
  for (const port of [settings.servicePort, settings.shellPort]) {
    try {
      const out = execSync(`netstat -ano -p tcp | findstr ":${port} .*LISTENING"`, { encoding: 'utf8' })
      for (const m of String(out).matchAll(/\s(\d+)\s*$/gm)) pids.add(Number(m[1]))
    } catch { /* 没在役就跳过 */ }
  }
  for (const pid of pids) {
    try { execSync(`taskkill /PID ${pid} /T /F`, { encoding: 'utf8' }) } catch { /* 已死就算了 */ }
  }
  log(`服务家族已停（pids=${[...pids].join(',') || '无'}）。`)
  supervisorPid = null
}

// ---------- 窗口 ----------
let splashWin = null
let win = null
let quitting = false
let startHidden = false
let reloadTries = 0

function iconPath() { return path.join(__dirname, '..', 'build', 'icon.ico') }
function iconPngPath() { return path.join(__dirname, '..', 'build', 'icon.png') }

function sendBoot(msg, kind) {
  try { splashWin?.webContents.send('boot', msg, kind ?? '') } catch { /* splash 不在就不送 */ }
}

function showSplash() {
  if (splashWin) { splashWin.show(); return }
  splashWin = new BrowserWindow({
    width: 440, height: 380, frame: false, resizable: false, minimizable: false, maximizable: false,
    backgroundColor: '#0b0d12', icon: iconPath(), show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  })
  splashWin.once('ready-to-show', () => splashWin.show())
  splashWin.on('closed', () => { splashWin = null })
  splashWin.loadFile(path.join(__dirname, 'splash.html'))
}

/* task-10（Amikar 2026-12-07）：醒来第三拍——两窗接力不再硬切。
   旧 boot 在主窗 ready 之前就 destroy splash，中间有零点几秒「两窗都不在」的桌面裸奔；
   现在主窗淡入、splash 随后淡出（opacity 步进，Windows DWM 有效）。回滚 = main.js.bak。 */
function fadeWindow(w, { from = 1, to = 1, ms = 300, onDone = null } = {}) {
  try { w.setOpacity(from) } catch { /* 不支持就不淡 */ }
  const steps = Math.max(1, Math.round(ms / 16))
  let i = 0
  const t = setInterval(() => {
    i++
    try { if (!w.isDestroyed()) w.setOpacity(from + (to - from) * (i / steps)) } catch { /* 窗没了就停 */ }
    if (i >= steps) {
      clearInterval(t)
      try { if (!w.isDestroyed()) w.setOpacity(to >= 1 ? 1 : 0) } catch { }
      if (onDone) onDone()
    }
  }, 16)
}

function dismissSplash() {
  if (!splashWin || splashWin.isDestroyed()) { splashWin = null; return }
  const w = splashWin
  fadeWindow(w, { from: 1, to: 0, ms: 220, onDone: () => {
    try { w.destroy() } catch { /* 已不在 */ }
    if (splashWin === w) splashWin = null
  } })
}

function isLoopbackUrl(u) {
  try { const h = new URL(u).hostname; return h === '127.0.0.1' || h === 'localhost' } catch { return false }
}

function createMainWindow() {
  if (win && !win.isDestroyed()) { win.show(); win.focus(); return win }
  const b = (settings.windowBounds && settings.windowBounds.width) ? settings.windowBounds : { width: 1400, height: 900 }
  win = new BrowserWindow({
    ...b,
    minWidth: 980, minHeight: 640,
    title: APP_NAME,
    backgroundColor: '#0b0d12',
    icon: iconPath(),
    show: false,
    autoHideMenuBar: true,
    // v1.1 DSH 同款窗口骨架：隐藏系统标题栏，原生窗口控件 overlay 叠在页面自绘的
    // 顶栏（#top 52px，shell 页 in-desktop 模式整条 drag）右端；透明 overlay 底让
    // 页面自己的深色底透出来。浏览器态页面零改动。
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#00000000',
      symbolColor: '#9aa4b2',
      height: 52,
    },
    hasShadow: true,
    roundedCorners: true,
    thickFrame: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  win.setMenuBarVisibility(false)
  // task-10（Amikar 2026-12-07）：ready-to-show = 第三拍起点——主窗淡入，splash 120ms 后
  // 淡出接力（不再是 boot 里同步 destroy 的硬切）。startHidden（开机自启）无窗可观，
  // splash 照旧收掉（原版行为，别回归）。splash 不在时 dismissSplash 幂等。
  win.once('ready-to-show', () => {
    if (startHidden) { dismissSplash(); return }
    fadeWindow(win, { from: 0, to: 1, ms: 320 })  // 内部第一步 setOpacity(0)
    win.show()
    try { win.setOpacity(0) } catch { } // 双保险：Windows 上 show 前设的 opacity 可能被忽略，闪一帧全亮就压回来
    setTimeout(dismissSplash, 120)
  })
  reloadTries = 0
  win.loadURL(shellUrl())
  win.webContents.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || !win || win.webContents.getURL() === '') return
    if (reloadTries++ < 3) {
      log(`主窗加载失败（code=${code} ${desc}）——3s 后带新 token 重试（第 ${reloadTries} 次）。`)
      setTimeout(() => { try { win?.loadURL(shellUrl()) } catch { /* 窗已不在 */ } }, 3000)
    } else {
      log('主窗连续加载失败——回启动页给真话。')
      showSplash()
      sendBoot(`页面打不开（code=${code}）：服务可能在役但页面挂了——点「重试」再试一次。`, 'err')
    }
  })
  // 新窗口裁决：星图/loopback → 桌面窗；外链 → 系统浏览器；一律不弹默认新 BrowserWindow
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isLoopbackUrl(url)) {
      openDesktopWindow(starLikeUrl(url))
    } else {
      shell.openExternal(url).catch(() => {})
    }
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (!isLoopbackUrl(url)) { e.preventDefault(); shell.openExternal(url).catch(() => {}) }
  })
  win.on('close', (e) => {
    if (!quitting) { e.preventDefault(); saveBounds(); win.hide(); log('主窗隐藏到托盘（服务家族照役）。') }
  })
  win.on('closed', () => { win = null })
  return win
}

/** starLikeUrl：loopback 新窗地址——服务 /ui 裸地址补 token，其余原样。 */
function starLikeUrl(url) {
  try {
    const u = new URL(url)
    if (u.pathname.startsWith('/ui') && !u.searchParams.get('token')) {
      const t = readToken(serviceTokenFile())
      if (t) u.searchParams.set('token', t)
    }
    return u.toString()
  } catch { return url }
}

function openDesktopWindow(url, title = '识海 · 星图') {
  const w = new BrowserWindow({
    width: 1500, height: 950, title, backgroundColor: '#0b0d12', icon: iconPath(),
    autoHideMenuBar: true, show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  })
  w.setMenuBarVisibility(false)
  w.once('ready-to-show', () => w.show())
  w.loadURL(url)
  return w
}

function showMain() {
  if (win && !win.isDestroyed()) { win.show(); win.focus(); return }
  createMainWindow()
}

function saveBounds() {
  if (!win || win.isDestroyed()) return
  settings.windowBounds = { ...win.getBounds(), maximized: win.isMaximized() }
  writeSettings()
}

// ---------- 托盘 ----------
let tray = null

function createTray() {
  const img = nativeImage.createFromPath(iconPngPath())
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img.resize({ width: 16, height: 16 }))
  tray.setToolTip(`${APP_NAME} · Amikar`)
  const menu = Menu.buildFromTemplate([
    { label: '打开识海', click: () => showMain() },
    { label: '打开星图', click: () => openDesktopWindow(starUrl()) },
    { type: 'separator' },
    { label: '重启服务家族', click: async () => { sendBoot('正在重启服务家族…'); await restartFamily() } },
    { label: '打开数据目录', click: () => shell.openPath(shihaiHome()) },
    { label: '打开日志目录', click: () => shell.openPath(serviceDir()) },
    { type: 'separator' },
    {
      label: '开机自启',
      type: 'checkbox',
      checked: Boolean(app.getLoginItemSettings().openAtLogin),
      enabled: app.isPackaged,
      click: (item) => {
        app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--hidden'] })
        settings.openAtLogin = item.checked
        writeSettings()
        log(`开机自启 → ${item.checked ? '开' : '关'}。`)
      },
    },
    { type: 'separator' },
    { label: '退出（服务家族照役）', click: () => app.quit() },
  ])
  tray.setContextMenu(menu)
  tray.on('double-click', () => showMain())
}

async function restartFamily() {
  killFamily()
  familyBootInFlight = null // R2 修（评审 REGRESSION）：kill 后清 boot 守卫——撞 boot 进行中时曾把已死的 in-flight 还给重启→家族停摆至 120s
  const r = await ensureFamily({
    timeoutMs: 120000,
    onStatus: (m) => sendBoot(m),
  })
  if (r.ok) {
    log('服务家族重启完成——主窗带新 token 重载。')
    dismissSplash()
    if (win && !win.isDestroyed()) win.loadURL(shellUrl())
    else createMainWindow()
  } else {
    showSplash()
    sendBoot(r.error, 'err')
    log(`服务家族重启失败（真话）：${r.error}`)
  }
  return r.ok
}

// ---------- 启动流程 ----------
async function boot() {
  showSplash()
  sendBoot('检查识海服务…')
  const r = await ensureFamily({ timeoutMs: 120000, onStatus: (m) => sendBoot(m) })
  if (!r.ok) {
    sendBoot(r.error, 'err')
    log(`启动失败（真话）：${r.error}`)
    return
  }
  sendBoot(r.started ? '识海已醒来——打开主界面…' : '识海已在役——打开主界面…', 'ok')
  // task-10（Amikar 2026-12-07）：这里不再 closeSplash——splash 的退场由主窗
  // ready-to-show 接管（先淡入主窗，120ms 后 splash 淡出），两窗接力无裸奔空档。
  createMainWindow()
}

// ---------- IPC（preload 面向 splash 与将来页内集成；面窄、全显式） ----------
function registerIpc() {
  ipcMain.handle('get-status', () => ({
    version: app.getVersion(),
    dataHome: settings.dataHome,
    repoRoot: settings.repoRoot,
    shellPort: settings.shellPort,
    servicePort: settings.servicePort,
  }))
  ipcMain.handle('boot-retry', () => boot())
  ipcMain.handle('open-star', () => openDesktopWindow(starUrl()))
  ipcMain.handle('restart-family', () => restartFamily())
  ipcMain.handle('open-path', (_e, which) => {
    if (which === 'data') shell.openPath(shihaiHome())
    else shell.openPath(serviceDir())
  })
  ipcMain.handle('quit', () => app.quit())
}

// ---------- 生命周期 ----------
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => showMain())

  app.whenReady().then(async () => {
    app.setAppUserModelId(APP_ID)
    startHidden = process.argv.includes('--hidden')
    readSettings()
    mkdirSync(app.getPath('userData'), { recursive: true })
    log(`识海桌面版 v${app.getVersion()} 起（packaged=${app.isPackaged}，hidden=${startHidden}，dataHome=${settings.dataHome}）。`)
    Menu.setApplicationMenu(null)
    registerIpc()
    try { createTray() } catch (err) { log(`托盘起不来（真话）：${String(err?.message ?? err)}——主窗照常。`) }
    await boot()
  })

  // 托盘常驻：窗口全关不退出；「退出」走 before-quit
  app.on('window-all-closed', () => { /* 常驻 */ })
  app.on('before-quit', () => {
    quitting = true
    saveBounds()
  })
}
