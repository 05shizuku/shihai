## 结论

**审核范围（如实说明覆盖程度）**：`service/supervisor.mjs` 读了前 12,000/16,187 字符（约 L1–L330）；`service/server.mjs` **只做了 fileInfo，一字未读**——任务书中「启动序 config→credentials→loop→bus 的失败恢复」这一项**未经取证，不构成审核结论**。行号以 grepFiles 锚点（L122/L285/L333/L335）校准，其余为字符偏移估算，标「约」。

**取证命令输出**：
- `fileInfo service/supervisor.mjs` → `sizeBytes: 20847`
- `fileInfo service/server.mjs` → `sizeBytes: 55931`（未读）
- `grepFiles "family-status"` → 9 条，落在 `service/supervisor.mjs:122/285/333/335`、`shell/web.mjs:1170/1257`、`dsh-remember/client.js:1549`、`service/test/supervisor.test.mjs:152`

---

### 高

**H1 · spawn `error` 路径的 exit 守卫短路 → 子进程拉起失败后永不重启，自愈静默失效（与注释宣称相反）**
证据（约 L82–L101，原文摘录）：
```js
child.on('error', (err) => {
  const r = st.get(spec.name)
  if (stopping || !r || r.child !== child) return
  st.set(spec.name, { ...r, child: null })          // ← 先把 child 置 null
  child.emit('exit', 1) // 复用 exit 管道（风暴记账/退避/熔断全继承——…缺口一并堵上）
})
child.on('exit', (code) => {
  const r = st.get(spec.name)
  if (stopping || !r || r.child !== child) return   // ← r.child 已是 null，恒真 → 直接 return
```
`emit('exit')` 是**同步**调用，此时 `st` 里该条目的 `child` 已被置 `null`，exit 守卫第一句就 return：`scheduleRestart` / 退避升级 / 风暴熔断**全都不执行**。之后真实 exit 事件到来时同样被该守卫挡掉（`r.child === null !== child`）。净效果：ENOENT/管道错类失败后该 child 永久离线。
推断（未验证）：`status()` 返回 `alive:false, storm:null`，若心跳如实透传，面板会呈现「已死但无高优告警」的假象。
性质备注：该行注释明确声称「缺口一并堵上」，实现与注释矛盾——属于修复引入的回归，不是已知取舍。

---

### 中

**M1 · spawn 同步抛错路径不计入风暴/升级记账，固定 5s 无限重试**
约 L76–L81（`try { child = spec.spawn() } catch … scheduleRestart(spec)`）与约 L131–L137 的 `scheduleRestart` 只用一个 `restartDelayMs` 定时器，不改 `fastRestarts`/`crashTimes`。若 `spawn()` 持续同步抛错（路径不存在等），每 5s 重试一次、无退避、无熔断上限——与 M-B-2「短窗连续闪退达限即停」的语义不一致（日志刷屏 + 无告警的无限循环）。

**M2 · adopted「连续两拍不健康 = 原进程死透」无 PID/端口复核，半死进程会污染退避与熔断账**
约 L150–L165：`downs >= 2` → 直接 `spawnChild(spec)`，注释自认「原进程死透后端口空出，自己的子进程接得住」。若原进程只是假死/卡住而仍占 12741/12742，新实例绑定失败即快退 → 被记为快退、推向升级退避，5 次后**风暴熔断会关掉这个 child 的自动重启 60s×N**，而真正健康的原进程反而无人看护。对照证据：RSS 巡检明确做了 PID 复核（复审 F2「杀决策也核对 PID（防误杀新实例）」），adopted 路径没有同等复核——同一文件内标准不一致。

**M3 · `family-status.json` 心跳的「真实性」未取证**
我只能看到注释 L333「R11：30 秒心跳——状态行（控制台+日志双写）+ family-status.json」与 L335 `const famStatus = join(dataHome, 'family-status.json')`；**实际写入代码在未读段（offset 12000 之后）**，因此无法判断：是否 `atomicWriteJson`（导入见约 L24）、是否含可判陈旧的时间戳、熔断/子进程全挂期间是否照写、读方（`shell/web.mjs:1170/1257`，未读）是否校 mtime。**此项结论为「未验证」，不作为通过。**

---

### 低

- **L1** 约 L168–L178 `stop()`：只 `clearTimeout` + `child.kill()`，不等待退出；adopted 进程按设计不碰（合规）。但 `startRssWatch` 的 `tick` 若正卡在 `await readRss` 中，返回后会再 `setTimeout` 并 `monitors.add`（集合已被清空）——停机期残留定时器，进程退出即止。
- **L2** 约 L205–L215 `readRss`：采集失败一律 `return null`，调用侧 `if (!bytes || bytes <= 0) continue`，**无任何日志**。注释写「采不到真话跳过」，实现是静默跳过——「真话」没落到日志上。
- **L3** 直跑入口守卫冗余：`const argv1 = process.argv[1] ? import.meta.url.endsWith(...) && process.argv[1].toLowerCase().endsWith('supervisor.mjs') : false` 与紧随的 `if (argv1 || process.argv[1]?.toLowerCase().endsWith('supervisor.mjs'))` 重复，后半句已覆盖；前者第一项恒真，等于没起作用（低，但属可删的死表达式）。
- **L4** `startRssWatch()` 在 `start()` 的 await 序列末尾，若 `waitHealthy` 长时间挂起则 RSS 巡检不启动；且 `waitHealthy` 的 `setTimeout` 被 `stop()` 清掉后 promise 永不 resolve（`stopping` 分支的 `resolve(false)` 只在 poll 能跑时才到）→ `start()` 悬挂。

---

### 已核、判定无问题（列出以说明边界是真算过的，不是漏看）

- **A1 熔断可达性（关键边界自测通过）**：`fast` 判定 `life < fastExitMs(10s)`，`fr >= fastRestartLimit(3)` 后 delay 升到 `escalatedDelayMs(60s)` ⇒ 相邻快退事件间隔 ≤ 70s，5 次跨度 ≤ 280s < `stormWindowMs(300s)`，`escalatedStrikes = fr - 3 + 1` 可达 3 → 熔断**能**触发，未被滚动窗吞掉。
- **A2** 非快退退出时 `const wins = fast ? … : []` / `fr = 0` → 长期稳定后重生不会误熔断。
- **A3** `stop()` 后 `stopping` 守卫使 exit 不触发重启（正确方向）。
- **A4** `status()` 中 adopted 的 `alive: null`，不把接管监视中的外部进程误报为死。
- **A5** RSS 巡检 `await` 后复取现场并核 PID（复审 F2），避免误杀新实例。

---

### 未决事项（必须交回，不能算审过）

1. **`service/server.mjs` 全文未读（55,931 B）**：启动序（config→credentials→loop→bus）的失败恢复、以及与 supervisor 两 child 的启动序契合度、单例/端口冲突处理——**全部未审**。
2. **`supervisor.mjs` offset 12000–16187 未读**：直跑入口、`SHIHAI_DATA`/数据家解析、**`family-status.json` 心跳真实写入实现**、以及 `claimInstance`（约 L24 导入）的**实际调用点**——单例闸的并发窗口目前**无法评价**。
3. **`dsh-remember/lib/store.js` 未读**：`claimInstance` 是否 O_EXCL / 崩溃残留锁能否自愈、`atomicWriteJson` 是否真正原子——这两个正是单例闸与心跳真实性的地基。
4. **`shell/web.mjs:1170/1257`** 读方未读：心跳陈旧判定、熔断标注（`storm` 经 L285 透传）是否真的升到高优告警面。
5. `service/test/supervisor.test.mjs:152` 只断言 `st1.storm` 存在，**未见 H1（spawn error 路径）的用例**——建议核实该路径是否根本无覆盖。