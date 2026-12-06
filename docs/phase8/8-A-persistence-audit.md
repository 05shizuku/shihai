# Phase 8-A 基线与持久化结构审计

> 执行日期：2026-12-06 ｜ 基线 `3026d63`（已核验：HEAD 一致、工作树干净）｜ 性质：**纯审计，零代码改动**

## 一、审计矩阵（逐项真实证据）

| # | 核验项 | 结果 | 证据 |
|---|---|---|---|
| 1 | **子任务 ID 生成位置** | `shell/tools.mjs` L322-323：`const subTasks = new Map()` + `let subTaskSeq = 0`；**仅 async 模式生成** `sub-${++subTaskSeq}`（L808）；**sync 模式无 ID**（L817 直接 await） | 源码 |
| 2 | **子任务状态存储** | **纯内存**（`subTasks` Map，`entry.status` running/done/failed）；**进程重启即失** | 源码 L806-814 |
| 3 | **子任务结果存储** | **未持久化**：sync 的返回值直接进 tool 行（`clampReceipt`）；async 的 `entry.report` 在内存 Map | 源码 L812 |
| 4 | **Usage 写入路径** | `sessions.appendUsage(row)` → `appendLine(<shellDir>/usage.jsonl, {at: Date.now(), ...row})`——**row 为任意字段对象**（追加字段零障碍） | `shell/sessions.mjs` |
| 5 | **Usage 与 subtask 上下文** | **当前不可取得**：`subTaskRunner`（server.mjs）签名 `{goal, context, readonly, maxRounds, sid, depth}` 中**无 subtaskId**；subloop 的 `onRecord` 固定 `{channel, model, estTok:0, water:0, usageIn, usageOut, latencyMs, note:'subtask'}` | 源码 `subloop.mjs` L60-64 |
| 6 | **重启恢复** | **不支持**：subtasks 状态在内存，重启清零；usage.jsonl 已落盘的记录可读（持久 ✓） | 源码 + 实测 |
| 7 | **历史数据格式** | usage 行：`{at, sid, channel, model, estTok, water, usageIn, usageOut, latencyMs, note}`（1057+ 行，其中 note='subtask' 25 条）；tool 行：`{at, kind, name, ok, code, argKeys}` | 实测样本 |
| 8 | **并发隔离** | async 模式靠 Map 键（sub-N）隔离；sync 模式并发请求**无 ID 隔离**（各自 await，互不串扰但无身份） | 源码 |
| 9 | **当前风险** | ①重启丢子任务身份与结果 ②sync 子任务无身份（无法与 usage 关联）③usage 的 subtask 记录无归属锚点 ④async 的 sub-N 与 usage 无 join key | 见上 |

## 二、最小改动路径（8-B~8-F 设计依据）

### 2.1 新增最小持久化层
- **文件**：`<shellDir>/subtasks.json`（新文件，原子写：tmp + rename）
- **结构**：
```json
{ "seq": 12, "tasks": { "sub-12": { "id":"sub-12","status":"completed","goal":"...","report":"...","rounds":3,"createdAt":...,"startedAt":...,"completedAt":...,"durationMs":...,"sid":"web-private-companion","error":null,"resultVersion":1 } } }
```
- 状态集：`queued / running / completed / failed / interrupted / unknown`（与现有内存状态机兼容：running→completed/failed）

### 2.2 各子阶段改动点

| 子阶段 | 改动 | 文件 |
|---|---|---|
| **8-B 结果落账** | `subTaskRunner` 完成后（tools.mjs 的 then/catch）写 subtasks.json（幂等 subtaskId） | tools.mjs + server.mjs |
| **8-C ID 持久化** | `subTaskSeq` 改为「读 subtasks.json.seq → +1 → 原子写」；**sync 模式也分配 ID**（身份统一） | tools.mjs |
| **8-D usage 关联** | `subTaskRunner` 增参数 `subtaskId` → `runSubLoop` 透传 → `onRecord` 带 `subtaskId` → `appendUsage` 落账（**旧记录无字段照常读**） | server.mjs + subloop.mjs |
| **8-E UI 联动** | 摘要卡/轨迹页读 subtasks.json（新只读端点 `/web/subtasks` 或并入 `/web/usage`）——显示 goal/report/rounds/状态/关联消耗 | web.mjs + index.html |
| **8-F 恢复** | 启动时读 subtasks.json：`running` → `interrupted`（重启未续跑，如实）；终态不覆盖 | server.mjs 启动序 |

### 2.3 兼容与红线

- **旧 usage 记录**：无 subtaskId → 显示「未关联」，**不补写不猜测** ✓
- **旧 tool 行**：照常显示（摘要卡显示「结果摘要未落账」）✓
- **不合并三种任务来源** ✓
- **不新增写接口**（/web/subtasks 只读）✓
- **不改 cordis.yml/profile** ✓

## 三、8-A 验收确认

- [x] 关键调用路径已核验（tools.mjs/subTaskRunner/subloop/appendUsage/UI 读取）
- [x] 现有存储格式已读取（usage.jsonl 十字段样本 / tool 行六字段样本）
- [x] 真实样本已取得（note='subtask' 25 条；tool 行 8 条）
- [x] 明确「只存在内存」的信息（subTasks Map / subTaskSeq / async report）
- [x] 明确需新增的最小字段（subtasks.json 十字段 + usage 加 subtaskId）
- [x] 未发生代码或配置修改（本文件外零改动）

**→ 可进入 8-B/8-C（可并行，但分别独立提交）。**
