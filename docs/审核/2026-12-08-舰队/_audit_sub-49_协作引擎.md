## 结论

审核范围：`shell/collaboration.mjs`（全 19446 字已读）、`shell/collaboration-store.mjs`（全 6420 字已读，状态机持久化侧必须一起看）、`shell/agent-roles.mjs`（全 6922 字已读）。调用侧仅用 grep 取证，未读正文（见「未决事项」）。全程只读，未修改任何文件。

行号精度说明：带「L」且无「约」的行号来自 grep 命中（精确）；其余为按已读文本顺序推算的约数，标「约」。

---

### 高 1｜`getAgentRole` 走原型链，`agentToolGuard` 对非自有键返回 `{ok:true}` —— 白名单整体可绕

证据 1，`shell/agent-roles.mjs` L111-113（L111 为 grep 精确命中）：
```
export function getAgentRole(id) {
  const key = String(id ?? '').trim()
  return AGENT_ROLES[key] ?? null
}
```
`AGENT_ROLES` 是对象字面量（`Object.freeze` 只冻结自有属性，不改原型链）。因此 `getAgentRole('constructor')` 返回 `Object` 构造函数（truthy），`getAgentRole('toString')` / `'valueOf'` / `'hasOwnProperty'` 同理。

证据 2，同文件 L77-78 起（L77 精确）的守卫，逐道闸都用 `role.id` 比较，而原型函数上 `id` 为 `undefined`：
```
export function agentToolGuard(roleId, name, args = {}) {
  const role = getAgentRole(roleId)
  if (!role || role.id === 'lead') return { ok: false, ... }   // role 为函数：truthy 且 id!=='lead' → 放行
  if (role.readonly) { ... }                                    // undefined → 假 → 整个 allowedTools 检查被跳过
  if (role.id === 'execute' && tool === 'runCmd' && ...)        // undefined → 跳过
  if (['execute', 'heal'].includes(role.id)) { ... }            // undefined → 写路径检查跳过
  if (['test', 'heal'].includes(role.id) && tool === 'runCmd')  // undefined → 命令白名单跳过
  return { ok: true }                                           // ← 全部闸门被跳过
```
即 `agentToolGuard('constructor', 'writeFile', { path: '...' })` 在守卫层返回 ok。

可达性（分层结论，不冒充）：`shell/tools.mjs` L1127-1129 有 enum 兜底，`agentRole && !['research','execute','test','review','heal'].includes(agentRole)` 直接拒；`shell/server.mjs` L236 `toolGuard: role ? (name, args) => agentToolGuard(role.id, name, args) : null` 传的是 `role.id`，而 L221 `const role = getAgentRole(agentRole)` —— 若 `agentRole` 来自 `subtasks.json` 回读的脏数据，`role.id` 为 `undefined`，`agentToolGuard` 第一行 `!role`→ `undefined` 是 falsy，但 `getAgentRole(undefined)` 返回 `null`（`AGENT_ROLES['undefined']` 不存在），此处反而安全。真正的洞在 `shell/collaboration.mjs` dispatchRole：`getAgentRole(roleId)` 后只判 `!role || role.id === 'lead'`（L23 精确为 `const role = getAgentRole(roleId)`），而 `roleId` 在 `recall` 里来自外部 `roles` 数组且未过 `COLLABORATION_ROLE_IDS`（见 高 2），`'constructor'` 可通过检查。
影响：白名单的每条闸门都是「按 role.id 打补丁」而非「default deny」，一旦 roleId 有任一未校验入口即全线失效。
建议：`getAgentRole` 改 `Object.hasOwn(AGENT_ROLES, key) ? AGENT_ROLES[key] : null`；`agentToolGuard` 改为先确定 `role.id` 属于 `COLLABORATION_ROLE_IDS ∪ {'heal'}`，否则 `return { ok: false }`（default deny）。

---

### 高 2｜`recall` 可把 failed/interrupted 批次刷成 `awaiting_lead`，进而被 `accept` 验收 —— 失败闸被绕过

证据 A，`shell/collaboration.mjs` `recall()` 开头只挡两种状态（无状态白名单）：
```
if (active.has(id) || run.status === 'running') throw new Error('该批次仍在运行，不能召回。')
```
`needs_attention` / `failed` / `interrupted` / `completed` 全部放行。

证据 B，同函数末尾无条件改写状态：
```
store.updateAgent(id, 'lead', { status: 'ready', ... })
store.update(id, { status: 'awaiting_lead', stage: 'awaiting_lead', completedAt: now() }, { type:'recall-complete', ... })
```
证据 C，`accept()` 的准入正是靠这一条：
```
if (run.status !== 'awaiting_lead') throw new Error('只有所有协作阶段正常结束的批次才能标记验收完成；失败或中断批次必须先处理。')
```
证据 D，`accept` 只对自愈批次补验，且不检查 report 是否为空：
```
if (Number(run.healAttempts ?? 0) > 0) { const missing = ['test','review'].filter(...) ; if (missing.length) throw ... }
```
（空报告检查只在 `runPipeline` 内以 `emptyReports` 实现，`accept` 不复核。）

攻击链：批次 `execute` 失败 → `status='needs_attention'`（runPipeline catch 分支）→ 调 `recall({roles:['research','review']})`（默认值就是这两个）→ 两者 completed → `status='awaiting_lead'` → `accept` 通过，`:accepted` 入账，`error` 字段仍是旧的失败原因但状态已洗白。
影响：失败批次的拦截语义归零；且 `recall` 的 `wanted` 不校验 `run.roles`（见 中 1），可把用户当初明确排除的 `execute` 拉回来改代码。
建议：`recall` 加状态白名单（仅 `completed`/`awaiting_lead`）；`accept` 独立复核「所有 `agents[*].status==='completed' && report 非空`」，不依赖上游 `hasBlocker`。

---

### 高 3｜`dispatchRole` 的「先标 running、后落 taskId」窗口内 `runningChildTasks` 返回空 → accept/heal 并发闸失效

证据 A，`shell/collaboration.mjs` `dispatchRole` 顺序（L23 附近为 role 解析，其后）：
```
store.updateAgent(runId, roleId, { status: 'running', startedAt: now(), ... }, {...})
...
const receipt = await dispatchSubtask({ ... })        // ← await 期间 agents[role].status='running'，taskIds 仍为空
store.addAgentTask(runId, roleId, String(receipt.taskId), 'running')
```
证据 B，`runningChildTasks` 只从已落账的 id 出发穷举：
```
const ids = [...new Set([...(Array.isArray(agent?.taskIds) ? agent.taskIds : []), agent?.taskId].filter(Boolean))]
for (const taskId of ids) { ... }
```
`ids` 为空 → 循环体不执行 → 返回 `pending = []`。
证据 C，`accept` / `heal` / `recall` 全部以 `pending.length` 作为唯一并发证据：
```
const pending = runningChildTasks(run)
if (pending.length) throw new Error(`仍有子任务在后台运行（...）`)
```
影响：在 `await dispatchSubtask` 的整个窗口内（模型起跑前，可能数百 ms 到数秒），另一请求执行 `heal`（会写文件）可与正在派发的 `execute` 并发，产生双重写入/自愈改到一半被覆盖。
补充同类：`catch` 块只在 `latest?.status === 'running'` 时补 `failed`；若 `dispatchSubtask` 已启动子任务但自身抛错，任务已真跑而 `taskIds` 无记录 → 幽灵子任务，后续闸门永远看不见它。
建议：`updateAgent('running')` 前先占位（`taskIds` 推入 `pending:<role>:<nonce>`），或引入 `dispatching` 中间态并纳入 `runningChildTasks`。

---

### 高 4｜`test` 岗位既不受 `allowedTools` 约束、也不受写路径约束（`readonly:false` + 写检查只覆盖 execute/heal）

证据 A，`shell/agent-roles.mjs` test 角色定义：
```
test: Object.freeze({ id:'test', ..., mode:'test', readonly: false,
  allowedTools: ['listDir','readFile','grepFiles','fileInfo','runCmd'], ... })
```
证据 B，`agentToolGuard` 中 `allowedTools` 只在 `if (role.readonly)` 分支生效 —— `test` 的 `readonly:false` 使其整个跳过：
```
if (role.readonly) {
  const allowedRead = new Set(role.allowedTools ?? [...])
  if (!allowedRead.has(tool) && !(tool === 'task_card' && ...)) return { ok:false, ... }
}
```
证据 C，路径写检查只枚举 `execute`/`heal`：
```
if (['execute', 'heal'].includes(role.id)) {
  if (tool === 'writeFile' || tool === 'appendFile') { if (!safeRepoPath(args?.path)) ... }
  if (tool === 'copyFile') { ... }
}
```
结论：`agentToolGuard('test','writeFile',{path:'shell/web/index.html'})` 逐条走完无任何 return，落到 `return { ok: true }`。`test` 的 `allowedTools` 声称不含 `writeFile`，实际未被执行。
影响：测试岗（设计上「只读验证，不修复」）可写任意非保护区文件，绕过「执行/自愈才能改代码」的分权。
是否为真实可利用取决于工具层是否另按 `allowedTools` 生成 schema（见 未决 1；`shell/test/agent-roles.test.mjs` L13 只断言了 `allowedTools.includes('writeFile') === false`，未测 guard 行为 —— 该用例给出的是虚假安全感）。
建议：把 `allowedTools` 检查从 `readonly` 分支里提出来，对所有非 lead 角色一律 default deny；写检查改为 `tool 属于写类 → 必须 role.readonly===false 且 path 合规`。

---

### 中 1｜`recall`/`heal` 的 `roles` 未经岗位白名单与 `run.roles` 约束（越出 start 时的角色选择）

证据，`shell/collaboration.mjs` `recall()`：
```
const wanted = (Array.isArray(roles) && roles.length ? roles : ['research','review']).filter((