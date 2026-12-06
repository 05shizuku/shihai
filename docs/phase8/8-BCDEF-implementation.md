# Phase 8-B/C/D/E/F 实现记录（合并提交说明）

> 执行日期：2026-12-06 ｜ 基线 `3026d63` → 交付 HEAD `6ee960c`
> 说明：8-B（结果落账）与 8-C（ID 持久化）在同一函数内聚实现（tools.mjs 的 sub_task 分支），
> 无法物理拆分而不重复改同一段代码——合并为一次提交（`a7e170c`），8-E 独立提交（`6ee960c`）。
> 8-D（usage 关联）与 8-B/C 同提交（onRecord 透传是同一链路）。

## 一、8-B 结果摘要持久化

**实现**（`shell/subtask-store.mjs` 新模块 + tools.mjs 落账）：
- 存储：`<shellDir>/subtasks.json`——**原子写**（tmp + rename）
- 字段：`id/status/goal/createdAt/startedAt/completedAt/elapsedMs/report/rounds/sid/readonly/error/resultVersion/updatedAt`
- 生命周期：create → `running`（落账）→ `completed`（report+rounds）或 `failed`（error）→ 重启未完成 → `interrupted`
- 当前状态集：`running / completed / failed / interrupted`（与现有内存状态机兼容）

**幂等与一致性**：
- 同 id upsert（后写覆盖）
- **终态保护**：`completed/failed` 不被迟到 `running` 覆盖（单测钉）
- 写失败 → 日志真话（`子任务落账失败（真话）：…`），**不向 UI 宣称成功**（UI 读不到就是读不到）

**实测**：`subtasks.json` 已落账 2 条（sub-1/sub-2），goal 中文完整、状态真实。

## 二、8-C substaskId 持久化

- `allocSubtaskId()`：优先 `subtaskStore.allocId()`（**持久化 seq**，写盘后再返回）；无 store 退化进程内计数（测试/旧路径兼容）
- **sync 模式也分配 ID**（此前只有 async 有）——身份统一，sync 返回值带回 `taskId`
- 实测：seq 从 1 连到 2（**重启后从 2 继续**，不复用旧 ID）

## 三、8-D usage 关联

- 链路：`tools.mjs（subtaskId）→ subTaskRunner（签名加 subtaskId）→ runSubLoop（参数）→ onRecord（带 subtaskId）→ appendUsage 落账`
- 字段：usage 行新增 `subtaskId`（可证明时）；**旧记录无此字段照常读**
- 实测：`{"note":"subtask","subtaskId":"sub-1","usageIn":7253}` ✓

## 四、8-E UI 联动

- **新端点** `GET /web/subtasks`（只读，401 闸）——`{ok, tasks[], stats, source, note}`；note 声明「无 report 的如实为空（不补造）」
- **轨迹页子任务区块升级**：优先显示持久化结果（id/状态中文/目标/轮数/结果摘要），usage 消耗记录作补充（含带 subtaskId 关联条数），**两类来源分开陈列**
- 对话流摘要卡：保持 Phase 6 版（tool 行真实字段 + 未落账标注）

## 五、8-F 恢复与一致性

- `recoverOnStart()`：启动时把 `running` → `interrupted`（附 note「进程重启——未续跑，如实标记中断」），**不伪装完成**
- **实测**：重启壳后 `/web/subtasks` 显示 sub-1/sub-2 均 `interrupted` ✓
- 终态不被恢复逻辑改写（单测钉）
- 写入失败/坏文件：读失败按空库起 + 日志真话，不拖垮启动

## 六、测试

- 单测钉（subtask-store）：持久化 seq / 终态保护 / 恢复 running→interrupted / stats（`subloop.test.mjs`）
- 端点钉：`/web/subtasks` 401 闸 + 字段形状 6 断言
- **全量：104/104 pass**

## 七、红线遵守

| 红线 | 状态 |
|---|---|
| 结果摘要来自真实返回值 | ✅（只保存不生成） |
| subtaskId 稳定（非内存计数器） | ✅（持久化 seq） |
| Usage 关联来自真实调用上下文 | ✅（subtaskId 同链路透传） |
| 不按时间/ Session 猜测归属 | ✅ |
| 历史 usage 不补造 | ✅（旧行无字段照常读） |
| 不把失败/中断标记完成 | ✅（终态保护+恢复标记） |
| 不因重启丢已落账结果 | ✅（subtasks.json 持久） |
| 不改变能力边界 | ✅（工具面零变化） |
| 不挂载 profile / 不改 cordis.yml | ✅ |
| 不新增写接口 | ✅（/web/subtasks 只读） |
