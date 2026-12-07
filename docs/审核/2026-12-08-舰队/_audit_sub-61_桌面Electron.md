## 结论

审核对象：`desktop/src/main.js`（18112 B / 15457 字符，已全文通读，分 0–12000、12000–15457 两段）与 `desktop/src/preload.js`（1099 B / 931 字符，全文读完）。只用 readFile/fileInfo/grepFiles，未修改任何文件。

整体判断：窗口/生命周期骨架基本可信（单实例锁位置正确、关窗拦截有 `quitting` 逃生阀、splash 复用竞态已按 task-10 修、IPC 是显式白名单无通配通道）。但发现 **1 个高等级功能性缺陷（「重试」实际上不重载页面）**、4 个中等级问题、若干低等级与未决事项。

---

### 高

**H1. `boot-retry` 链路的重试是空操作：主窗已存在时 `createMainWindow()` 直接早退，不重新 `loadURL`，用户点「重试」永远回不到页面**
- 证据 A：`desktop/src/main.js:229` `function createMainWindow() {`，其后第 2 行（未逐行核验，约 230）为 `if (win && !win.isDestroyed()) { win.show(); win.focus(); return win }` —— 早退分支不加载 URL，而 `reloadTries = 0` 与 `win.loadURL(shellUrl())` 都在早退之后（`main.js:269` `reloadTries = 0`、`main.js:270` `win.loadURL(shellUrl())`）。
- 证据 B：重试入口 `desktop/src/main.js:414` `ipcMain.handle('boot-retry', () => boot())`；`preload.js` `retry: () => ipcRenderer.invoke('boot-retry')`。
- 证据 C：`boot()`（`main.js:390`）成功后只调 `createMainWindow()`，没有任何显式重载。
- 证据 D（反证作者知道该问题）：重启路径显式处理了同类情形 —— `main.js:379` `if (win && !win.isDestroyed()) win.loadURL(shellUrl())`。
- 后果链：三次 `did-fail-load` → `showSplash()` + `sendBoot(...)`（`main.js:273`–`278` 区）→ 用户点「重试」→ `boot()` → 服务已起但要靠 `createMainWindow()` 唤醒，而窗口未销毁 → 早退 → 页面仍是失败态；同时 `reloadTries` 未复位（见 M2），下一次失败直接落回 splash，形成用户可见的死循环。

---

### 中

**M1. `second-instance` 无条件 `showMain()`，会在首启 `ensureFamily` 尚未完成时抢先建主窗，把用户丢给未就绪服务**
- 证据：`main.js:429` `app.on('second-instance', () => showMain())`；`main.js:325` `function showMain() {` → `createMainWindow()`；`boot()` 内部 `await ensureFamily(...)` 之后才建窗（`main.js:390` 起，`createMainWindow()` 在 await 之后）。
- 后果：二次点图标发生在服务醒来前 → 主窗 `loadURL` 打空 → `did-fail-load` 消耗重试次数 → 与 H1 叠加成错误页。建议把 `second-instance` 改成「首启未就绪则只前置 splash/发 boot 状态」。

**M2. `reloadTries` 只在建窗时归零，成功加载后不复位；计数器会在整个会话里累积**
- 证据：`main.js:165` `let reloadTries = 0`（模块级）；`main.js:269` `reloadTries = 0`（只在 `createMainWindow` 内）；`main.js:273` `if (reloadTries++ < 3)`；全文未见 `did-finish-load`/成功回调里的复位。
- 后果：长时间常驻托盘（关窗=隐藏，窗口对象不销毁）后，三次零散瞬时失败即可耗尽预算，此后任何一次真实失败都直接跳 splash 而不重试。

**M3. `boot()` / `restartFamily()` 无重入互斥，可被页面或托盘并发触发，`killFamily()` 与 `ensureFamily()` 会互相踩**
- 证据：`main.js:390` `async function boot() {` 与 `main.js:414`/`main.js:416` 两个 handle 均无 in-flight 标志；托盘菜单 `main.js` 中 `{ label: '重启服务家族', click: async () => { sendBoot('正在重启服务家族…'); await restartFamily() } }`（`restartFamily` 定义于 `main.js:378` 区，行号未逐行核验）。
- 后果：并发时 `killFamily()`（`main.js` 中 `taskkill /PID ... /T /F`，见 `main.js:154`）可能杀掉 `boot()` 正在等待的 supervisor，两边状态互相覆盖；页面侧可重复点「重试」放大。

**M4. 托盘创建失败的降级不完整：关窗仍被拦成 `hide()`，进程变成无窗口、无托盘、无退出入口的常驻体**
- 证据：`main.js:294` `win.on('close', (e) => { if (!quitting) { e.preventDefault(); saveBounds(); win.hide(); … } })`；`main.js:444` `app.on('window-all-closed', () => { /* 常驻 */ })`；`whenReady` 内 `try { createTray() } catch (err) { log(...——主窗照常。) }`（`createTray` 定义于 `main.js:339`，catch 块行号未逐行核验）。
- 后果：托盘起不来时没有任何「唤回窗口/退出」的 UI 通路；服务家族是 detached 拉起（`main.js:125`–`128` `spawn(... detached: true ...)`、`child.unref()`），会继续在役。建议 catch 分支里关掉 close 拦截兜底。

**M5. `killFamily()` 用宽松正则从 `netstat` 抓 LISTENING PID 后 `/T /F` 强杀，存在误杀无关进程的面**
- 证据：`main.js:21` `const { spawn, execSync } = require('node:child_process')`；`main.js:149` `const out = execSync(\`netstat -ano -p tcp | findstr ":${port} .*LISTENING"\`, …)`；`main.js:154` `execSync(\`taskkill /PID ${pid} /T /F\`)`。
- 缓解事实（需记录，避免夸大）：`readSettings()` 有类型门 —— `if (raw && typeof raw[k] === typeof merged[k]) merged[k] = raw[k]`（`main.js` 中 `readSettings`，行号未逐行核验），因此 `shellPort/servicePort` 只能是 number，命令注入面被挡住；风险主要是 findstr 宽松匹配（本地/远端地址列都可能命中）导致杀错 PID，而非注入。

---

### 低

**L1. `did-fail-load` 未排除 `ERR_ABORTED(-3)`，且用 `getURL() === ''` 作守卫，重定向/被中断的加载可能白耗重试次数**
- 证据：`main.js:271` `win.webContents.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {`；`main.js:272` `if (!isMainFrame || !win || win.webContents.getURL() === '') return`；`main.js:273` `if (reloadTries++ < 3)`。建议改为显式 `if (code === -3) return`。

**L2. 重试定时器不可取消，且回调闭包的是模块级 `win`，不是发起失败的窗口实例**
- 证据：`main.js:275` 区 `setTimeout(() => { try { win?.loadURL(shellUrl()) } catch {…} }, 3000)`。窗口被销毁重建后，旧定时器会给新窗口再加载一次；退出中也可能触发一次多余加载。

**L3. `setTimeout(dismissSplash, 120)` 无句柄、不可取消，与 `showSplash()` 复用存在极窄竞态**
- 证据：`main.js:262` `win.once('ready-to-show', () => {`、`main.js:267` `setTimeout(dismissSplash, 120)`；对比 `showSplash()`（`main.js:174`）已按 task-10 正确取消正在跑的淡出：`main.js:179` `if (splashFadeCancel) { try { splashFadeCancel() } catch { } splashFadeCancel = null }`。若 120 ms 内又有 `showSplash()`（例如 `main.js:273`–`278` 的失败分支），已在跑但未登记为 `splashFadeCancel` 的 `dismissSplash` 仍会把刚 `setOpacity(1)` 的 splash 淡出销毁，错误话术丢失。窗口极窄，评低。

**L4. `openDesktopWindow()` 创建的星图窗完全没有 `setWindowOpenHandler` / `will-navigate` 裁决，也没有 preload**
- 证据：`main.js:313` `function openDesktopWindow(...)`；`main.js:317` `webPreferences: { contextIsolation: true, nodeIntegration: false }`（无 preload、无 sandbox 显式声明）。主窗有两条裁决（`main.js:283` `setWindowOpenHandler`、`main.js:291` `will-navigate` + `shell.openExternal(url)`），星图窗没有。无 preload ⇒ 无 IPC 能力，故定低；实际影响是页面内点外链会顶掉星图界面。

**L5. IPC handle 无 sender 来源校验**
- 证据：`main.js:407`–`421` 全部 `ipcMain.handle(...)` 均未检查 `event.senderFrame.url`。主窗加载的是 loopback 的 `/web`（带 token 的 `shellUrl()`），一旦该页面被 XSS，页面即可 `quit` / `restart-family` / `boot-retry`（即反复拉起/杀掉服务家族）。加重因素是子框架不在 `will-navigate` 覆盖范围内（`will-navigate` 不拦 iframe 导航）。定为低是基于「该页面为自有本地服务」的信任假设；若 shell 页有第三方内容嵌入，应升为中。

**L6. `boot()` 的 `createMainWindow()` 与整体 whenReady 链无 try/catch，异常会成为未处理的 promise rejection**
- 证据：`app.whenReady().then(async () => { … await boot() })`（`main.js` 生命周期段，行号未逐行核验）；`boot()`（`main.js:390`）内 `createMainWindow()` 未包 try。

**L7. `execSync` 同步阻塞主进程**
- 证据：`main.js:149`、`main.js:154` 均在托盘「重启服务家族」路径上同步执行，UI 会短暂僵住。

---

### 已核验为「正确/无明显问题」的点（避免后续重复排查）

1. **单实例锁位置正确**：`main.js:425` `const gotLock = app.requestSingleInstanceLock()` → `main.js:427` `app.quit()`（无锁分支）→ `main.js:429` `app.on('second-instance', () => showMain())` 只在持锁分支注册，没有「无锁分支里注册监听」的经典错误。
2. **关窗 = 隐藏到托盘，且有退出逃生阀**：`main.js:163` `let quitting = false`、`main.js:294` close 拦截、`main.js:445`/`446` `app.on('before-quit', () => { quitting = true; saveBounds() })`、`main.js:364` 托盘「退出（服务家族照役）」→ `app.quit()`、`main.js:421` `ipcMain.handle('