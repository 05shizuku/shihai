# Phase 6-E 验收报告

> 执行日期：2026-12-06 ｜ 基线 `45e17f3` ｜ 交付 HEAD `bb63680`
> 全量测试：**102/102 pass**

## 一、Phase 6 各子阶段状态

| 子阶段 | 内容 | 状态 | 提交 |
|---|---|---|---|
| 6-A | 真实事件采集 | ✅ 完成（含阻塞根因与真实路径探明） | `48c4944` `d9aad70` |
| 6-B | 事件结构与字段核验 | ✅ 完成（实证：6 字段 tool 行 + usage subtask 明细） | `2a0a80e` |
| 6-C | 对话流子任务摘要卡 | ✅ 完成（.subcard 渲染） | `2a0a80e` |
| 6-D | 轨迹页子任务区块 + 跳转 | ✅ 完成（25 条真实记录上屏） | `2a0a80e` `bb63680` |
| 6-E | 测试与回归 | ✅ 完成（102/102） | 本文件 |

## 二、关键事实（6-A 探明，贯穿全程）

**识海她的「团队能力」= 壳的 `sub_task` 子循环**（不是 DSH Agent Team）：
- 壳工具面 5 个（look/act/sub_task/sub_status/task_card）——无 spawn_teammate
- 修掉 3 个致命 bug 后，`sub_task` 端到端可用（真实模型调用 25 条记录）

**修掉的 bug**（她实测暴露）：
| bug | 提交 |
|---|---|
| `sub_task` 参数名（messages vs history）——从落地起就坏 | `67f10cb` |
| 子循环工具面（实例当 schema + readonly 全拒） | `4e653f5` |
| deepseek 主通道 INVALID_REQUEST（断裂历史致 400） | `45e17f3` |

## 三、6-C/D 交付内容

### 对话流子任务摘要卡（`.subcard`）
- 数据：tool 行真实字段（`at` / `ok` / `argKeys`）
- 显示：`⬡ 子任务 · 已派出/失败 · 时间` + `参数：goal, maxRounds, mode`
- **诚实标注**：「结果摘要未落账（显示面纪律：参数值不进面板）」
- **不伪造** goal/report/轮数（未落账）

### 轨迹页「子任务执行」区块
- 数据源：`/web/usage` 的 `subtasks[]`（usage.jsonl `note="subtask"` 真实账本行，倒序 100 条）
- 显示：时间 / 耗时 / in-out 消耗 / 通道
- **诚实标注**：「结果摘要未落账（显示面纪律）；无 taskId 不做任务级分摊（不伪造）」
- **CDP 实测**：25 条真实记录上屏（22:21~22:31 · 耗时 2-101s · nvidia-minimax）

## 四、禁止事项遵守确认

| 红线 | 状态 |
|---|---|
| 不伪造 teammate/task/event/session/执行结果 | ✅（未落账内容如实标注） |
| 不把普通对话文本包装成团队事件 | ✅ |
| 不把 Agent 回复伪装成 Lead 汇总 | ✅（无 Lead 汇总事件，未显示） |
| 不将 tasks.json、Sub-loop 并入 Agent Team Task | ✅（三来源分离） |
| 不修改 cordis.yml / 不挂载 profile | ✅ |
| 不改工具权限/调度/OS/子循环 | ✅（仅修 bug） |
| 不新增网页派活/控制接口 | ✅ |
| 不改历史对话/不重排消息 | ✅（读侧渲染，账本不动） |
| 不因缺失字段补造 taskId/sessionId/时间 | ✅（6-B 明确记录缺失） |
| 不为了 UI 完整生成虚构成功状态 | ✅ |

## 五、未实现（如实）

| 项 | 原因 |
|---|---|
| Lead 汇总事件摘要卡 | 无 Lead 汇总事件字段（DSH 侧无，壳侧无） |
| 子任务结果内容摘要 | receipt 未落账（显示面纪律）——需改落账结构，图纸禁止 |
| 任务级 Token 分摊 | usage 无 taskId（图纸 §5.3-C 锁死） |
| teammate/任务事件摘要（DSH team） | 壳对话面工具面无 team 能力（6-A 实证） |

## 六、已知改进建议（需单独评审）

1. **sub_task 结果摘要落账**（tool 行加 receipt 摘要字段）——需批准改会话存储结构
2. **async sub-N taskId 持久化**（当前内存 Map 重启即失）
3. **usage subtask 记录加 taskId**（需子循环回传——当前无）

## 七、回滚方式

每个提交独立回滚：
```bash
git revert bb63680   # 6-D 接线修复
git revert 2a0a80e   # 6-B/C/D 主体
git revert d9aad70   # 6-A 编码事故记录
git revert 48c4944   # 6-A 报告
```

## 八、最终状态

- **HEAD `bb63680`**，工作树干净，**102/102 测试绿**
- Phase 1-7 全部完成（Phase 7 结论：不挂载）
- `agent-team-profile` 未挂载，能力面零变化
- 识海的 `sub_task` 子智能体能力从今天起真正可用（25 条真实执行记录为证）
