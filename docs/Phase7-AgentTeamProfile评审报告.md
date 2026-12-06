# Phase 7 Agent Team Profile 评审报告

> 执行日期：2026-12-06 ｜ 基线 `66290ae`
> 性质：**纯评审，未做任何挂载、未改 cordis.yml、未改任何配置**
> 结论先行：**方案 A —— 不挂载**

## 一、核验对象（实际源码，非 README 宣称）

- 包位置：`E:\DSH Desktop\resources\app\node_modules\@deepseek-ai\dsh-experimental-agent-team-profile`
- 版本：`0.2.1-rc.2`
- 挂载入口：`cordis.patch.yml`（bundle.patch），`lib/index.js` = 空导出（纯 patch 型 bundle）
- 依赖三包：`dsh-experimental-agent-team`（引擎）、`dsh-experimental-tool-agent-team`（工具）、`dsh-experimental-client-ui-agent-team`（客户端 UI）

## 二、挂载实际做什么（cordis.patch.yml 逐行）

```yaml
- id: tool-subagent-control     → disabled: true   ← 禁用原生「子代理控制」工具
- id: tool-subagent-list-agents → disabled: true   ← 禁用原生「列出智能体」工具
- id: tool-subagent             → disabled: true   ← 禁用原生「subagent 派活」工具
- id: tool-subagent-fork        → disabled: true   ← 禁用原生「fork 子代理」工具
- insert:
    - agent-team        (maxMembers: 8, maxTasks: 256, maxMessageBytes: 65536, disposalTimeoutMs: 5000)
    - tool-agent-team   (freshProvider: spawn, forkProvider: fork)
    - ui-agent-team     (Web UI 客户端界面)
```

## 三、能力重叠矩阵（实证填写）

| 能力 | DSH 原生已有 | Amikar 当前已有 | Profile 带来的 | 判定 |
|---|---|---|---|---|
| subagent 派活（`subagent`/`fork`） | ✅ 4 个工具在用 | ✅ 她一直在用（37 子智能体） | **禁用它们** | ❌ **不是重复，是替换/剥夺** |
| teammate 创建/派活（spawn_teammate 等） | ❌ 无 | ✅ 会话级 agentTeam（team/mode 已开） | 新增独立引擎 | ⚠️ 潜在重复 |
| 团队 Web UI | ❌ | ✅ **识海团队空间已自建**（A2-2/Phase 4 只读投影） | ui-agent-team 面板 | ❌ **与已建能力重复** |
| 任务板（maxTasks 256） | ❌ | ✅ 识海任务卡 + DSH team/task 事件 | 新任务板 | ⚠️ 双账本风险 |
| 团队通信（maxMessageBytes 64KB） | ❌ | 会话级 agentTeam 已有 | 引擎级 | 未知 |
| 资源统计 | ❌ | ✅ Phase 5 `/web/usage` 真实分账 | ❌ 无 | 无收益 |

## 四、风险评估

| 维度 | 风险 | 说明 |
|---|---|---|
| **A 身份风险** | 低 | 不改 Amikar 人格/提示词；但改变她的工具面 |
| **B 权限风险** | **高** | **禁用 4 个在用工具**（subagent 系列）——她现在的派活方式会失效；换成 team 工具（未知契约） |
| **C 调度风险** | **高** | 派活从 subagent → spawn_teammate，**改变她的实际工作方式** |
| **D 状态风险** | **中高** | 引入独立任务板（maxTasks 256）——与识海任务卡 + DSH team/task 形成**第三套任务账本** |
| **E 记忆风险** | 低 | patch 不含记忆相关 |
| **F 自动化风险** | 中 | team 引擎自动行为（disposalTimeoutMs 5000 等）未实证 |
| **G 回滚风险** | 低 | 纯 patch bundle，unmount 即恢复（但已产生的 team 数据会残留） |

## 五、结论：**方案 A · 不挂载**

理由（按权重）：
1. **不是「能力重复」而是「能力替换」**——它禁用她正在用的 4 个 subagent 工具（spawn/fork/list/control），这不是增强是剥夺+改道。
2. **UI 重复**——`ui-agent-team` 与识海自建的团队空间（A2-2 + Phase 4 只读投影 + Phase 5 真实资源）重复，且识海的更贴合「她 + 维护者」语境。
3. **三套任务账本风险**——profile 自带任务板（256 上限），与识海任务卡（CAS/证据/验收）和 DSH team/task 事件三者并存，违反「三种任务来源不合并、不加第四种」的红线。
4. **收益不明确**——当前 DSH 原生会话级 agentTeam（team/mode 已开）已能承载她建 teammate；识海已把它们投影成只读团队空间。
5. **RC 版本**（0.2.1-rc.2）+ 实验性包——生产环境无必要承担。

**保持现状：`agent-team-profile` 未挂载。**（与本轮所有施工一致，能力面零变化）

## 六、候选与后续（如果未来要重新评估）

触发条件（任一）：
- 她真的开始用 teammate 但原生 agentTeam 能力不足（如需要 >N 成员、成员间通信、独立任务板）
- 官方 profile 转正式版且明确「与 subagent 并存」而非替换

届时必须：独立试验环境 → 备份 cordis.yml → 单独施工单 → 完整回滚验证。

## 七、回滚分析（若曾挂载）

- 移除 profile 层（unmount bundle）即恢复原工具面（patch 的 disabled/insert 是描述性的）
- team 数据（会话日志 team/* 事件）保留在会话账里，不影响回滚
- cordis.yml 本体不受影响（profile 是 bundle patch，非 inline 配置）

## 八、提交

- 文档：`docs/Phase7-AgentTeamProfile评审报告.md`
- **未改任何配置/代码**（评审只读）
