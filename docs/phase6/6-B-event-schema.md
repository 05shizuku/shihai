# Phase 6-B 事件结构与数据来源核验

> 执行日期：2026-12-06 ｜ 基线 `45e17f3` ｜ 性质：**字段核验（实证），无代码改动**

## 一、真实数据源（实证）

| 源 | 位置 | 形态 |
|---|---|---|
| **会话账**（她的对话） | `<shellDir>/sessions/…`（/web/session 代理） | user / assistant / tool / system 行 |
| **用量账本** | `<shellDir>/usage.jsonl` | 1057+ 行（含 `note="subtask"` 25 条） |
| **任务板** | `<shellDir>/tasks.json` | 识海任务卡（独立来源） |

## 二、字段存在性（逐项实证）

### 2.1 会话账 tool 行（6 字段，全量 union 实测）

```json
{"at":1796566563173,"kind":"tool","name":"sub_task","ok":false,"code":"","argKeys":["goal","maxRounds","mode"]}
```

| 字段 | 存在 | 说明 |
|---|---|---|
| `at` | ✅ | 毫秒时间戳（真实事件时间） |
| `kind` | ✅ | 'tool' |
| `name` | ✅ | 'sub_task' / 'readDoc' / … |
| `ok` | ✅ | 真实成败 |
| `code` | ✅ | 失败码（可空） |
| `argKeys` | ✅ | **参数键名**（值按显示面纪律不落账） |

### 2.2 明确缺失（不可伪造）

| 字段 | 状态 | 影响 |
|---|---|---|
| `goal` 值（子任务目标） | ❌ 不落账 | 摘要卡无法显示目标内容 |
| `receipt`（结果/报告/轮数） | ❌ 不落账（显示面纪律） | 摘要卡无法显示执行结果 |
| `taskId`（稳定子任务 ID） | ❌ 仅 async 模式在**内存 Map**（进程重启即失） | 无法跨会话追溯单个子任务 |
| `sessionId`（tool 行内） | ❌ 行级别无 | 靠册（sid）级归属 |

### 2.3 usage.jsonl 的 subtask 记录（真实消耗）

```json
{"at":1796566923796,"sid":"web-private-companion","channel":"nvidia-minimax",
 "model":"z-ai/glm-5.3-flash","estTok":0,"water":0,
 "usageIn":8834,"usageOut":184,"latencyMs":11121,"note":"subtask"}
```

| 字段 | 存在 | 说明 |
|---|---|---|
| at / sid / channel / model | ✅ | 时间/册/通道/模型 |
| usageIn / usageOut / latencyMs | ✅ | 真实消耗与耗时 |
| `note: "subtask"` | ✅ | **唯一来源标识**（区分主循环 round=N 与子任务） |
| taskId | ❌ | 无——**不能按任务分摊**（图纸 §5.3-C 锁死） |

## 三、事件分类映射（只列有真实证据的）

| 目标分类 | 真实证据 | 可实现 |
|---|---|---|
| `subtask_dispatched` | tool 行 name='sub_task'（at/ok/argKeys） | ✅ |
| `subtask_completed` / `failed` | tool 行 ok=true/false | ✅ |
| `subtask_consumption` | usage.jsonl note='subtask'（时间+消耗） | ✅（**但无法与具体 tool 行关联**——无共享 ID） |
| teammate_created / task_created 等（DSH team） | ❌ 壳面无 team 工具 | 未实现（如实） |
| lead_summary | ❌ 无 Lead 汇总事件字段 | 未实现 |

## 四、时间规则（图纸 §3.4）

- 对话消息时间 = tool 行 `at`
- 子任务消耗时间 = usage 行 `at`（**独立时间线，不合并**）
- **禁止**用时间接近把 usage 关联到具体 tool 行（无共享 ID）

## 五、去重与排序

- tool 行天然唯一（(at,name) 组合实际无重复）；renders 按 `at` 升序（已有）
- usage subtask 记录按 `at` 升序展示（轨迹页区块）

## 六、结论：6-C 可实现范围（诚实界定）

**能做**：
1. 对话流里 **sub_task 派活摘要卡**：时间 / 成功失败 / 参数键（`⬡ 子任务` 标识）
2. 轨迹页 **「子任务执行」区块**：usage.jsonl 的 subtask 记录（时间/耗时/消耗——**真实账本**）
3. 显式标注「结果摘要未落账（显示面纪律）」——不伪造 goal/report

**不做**（图纸锁死）：
- 结果内容摘要（receipt 未落账）
- 任务级 Token 分摊（无 taskId）
- 时间邻近的假关联

## 七、改进建议（需单独评审，本批不做）

若要让摘要卡显示「目标+结果」，需变更 **tool 行落账结构**（加 receipt 摘要字段）——属于「修改现有会话存储结构」，**图纸 §6.8 禁止**，需单独评审批准。
