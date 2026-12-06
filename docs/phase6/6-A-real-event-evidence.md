# Phase 6-A 真实事件采集报告（阻塞 · 证据完整）

> 执行日期：2026-12-06 22:20 ｜ 基线 `81dee8b` ｜ 性质：**采集尝试 + 阻塞根因核验**（未伪造任何事件）

## 一、已执行的采集动作（真实）

1. 通过壳 `/chat` 端点（X-Shihai-Token 认证）向 Amikar 发送 Phase 6-A 采集指令（要求真实创建 teammate 做只读文档分析）。
2. **她真实执行了**：`POST /chat` 返回 `kind=reply ok=True`，她的回复是「**续轮也到上限（16）——这轮先说到这，真话收轮**」——即壳对话循环跑满了 16 轮工具上限。
3. 采集 Lead 会话日志（`session-bb00f425-…/session.v4.jsonl.zstd`，29892 行）：
   - `team/*` 事件仍**只有 1 条**：`{"type":"team/mode","seq":14845,"data":{"enabled":true}}`
   - **没有 team/member、team/task 事件**（0 条）

## 二、阻塞根因（决定性证据）

**识海壳对话面 ≠ DSH Lead 会话面。** 两个对话面工具集完全不同：

| 对话面 | 入口 | 工具数 | 团队工具 |
|---|---|---|---|
| **识海壳对话**（`/chat`，我发的指令走这里） | 12742 壳 agent-loop（`shell/tools.mjs`） | **5 个**：look / act / sub_task / sub_status / task_card | **无（0 个）** |
| **DSH Lead 会话**（Amikar 在 DSH Desktop 里） | DSH Desktop（`session-bb00f425`） | **77 个** | **有**：`spawn_teammate` / `team_task_create` / `team_task_get` / `team_task_list` / `team_task_update` |

证据来源（实际读取）：
- 壳工具面：`shell/tools.mjs` 的 `name:` 清单 → 5 个，`team` 类匹配 0。
- DSH Lead 会话：会话日志最新 `request/header.data.header.tools` → 77 个，team 类 5 个。

**因此**：通过 `/chat` 发出的指令，她只能用壳的 5 个工具——**物理上无法创建 teammate**。她的「16 轮上限」是真在干活（读文档/分析），但工具面里没有团队能力。

## 二·五、采集过程中的编码事故（如实记录，非产品 bug）

**首次发送时中文全部变成 `?`**（YG 截图实证：册名「?Phase 6-A ??????...」、消息体全问号）。根因：**PowerShell 5.1 的 `Invoke-RestMethod` 默认用非 UTF-8 编码发送 body**——测试脚本的问题，不是页面/壳的问题（页面 fetch 原生 UTF-8，正常）。

**修复**：发中文 body 必须
```powershell
$bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
Invoke-RestMethod -ContentType 'application/json; charset=utf-8' -Body $bytes
```
修复后重发，**她确认「重发的采集指令我这儿是完整可读的」**（中文完整入账）。

**次生问题**：乱码那一轮破坏了她的工具调用配对历史，下一轮报
`INVALID_REQUEST: An assistant message with 'tool_calls' must be followed by tool messages responding to each 'tool_call_id'`
——该轮未回上；后续新消息恢复正常（对话状态机自来修复）。

**清理**：乱码测试落进了 `web-solo` 册（/chat 缺省 scene=solo 的册），已用 `POST /web/books/delete` 移入 .trash（30 天后真删），册列表恢复 5 册干净。

**附带确认**：`/chat` 不带 scene 时落 `web-solo` 册（页面默认册是 `web-private-companion`）——后续测试消息需显式指定目标册。

## 三、按蓝图的判定

> 「如果当前会话没有原生团队能力，或 Amikar 无法创建 teammate，停止本阶段，不要通过安装 profile 绕过。」

**判定：6-A 阻塞。** 未做任何绕过：
- ❌ 未安装/挂载 agent-team-profile（Phase 7 结论：不挂载）
- ❌ 未修改 cordis.yml / 工具面 / 权限
- ❌ 未伪造 team/member、team/task 事件

## 四、解除阻塞的唯一合法路径

**在 DSH Desktop 里对 Amikar 说一遍采集指令**（她那边有 `spawn_teammate` 等 5 个团队工具）：

> 请用你当前可用的团队工具（spawn_teammate 等）真实创建一个 teammate，让它只读检查 `E:\大肥鱼\shihai\docs\Phase5A-数据源核验报告.md` 和 `Phase7-AgentTeamProfile评审报告.md`，整理「对话事件/团队事件/任务数据」的真实关联线索（哪些字段存在/缺失）。不要改文件、不要提交代码、不要调网页接口；teammate 只读分析，完成后交给你，你作为 Lead 汇总（区分原话与汇总）后再向我汇报；保留真实团队事件与任务记录；若环境不支持就如实说，不要伪造。

事件产生后，我按 6-B 采集原始样本（team/member、team/task 的完整字段）→ 核验 → 6-C 摘要卡。

## 五、交付物状态

| 蓝图要求 | 状态 |
|---|---|
| docs/phase6/6-A-real-event-evidence.md | ✅ 本文件（含阻塞根因与证据） |
| 原始事件样本 | ⚠️ 仅 team/mode 1 条（无 member/task 样本） |
| 字段存在性清单 | ✅ 见 §二（两个对话面工具集实证） |
| 数据缺口清单 | ✅ 缺 team/member、team/task 事件（因壳对话面无团队工具） |

## 六、未施工说明

- 6-B（事件结构核验）：**待真实事件样本**（无样本不猜字段）
- 6-C（摘要卡）：**未做**（图纸：无真实事件不显示虚构摘要）
- 6-D（跳转）：**未做**（无真实 taskId/sessionId 可跳）
- 6-E（测试）：**未做**（无实现可测）

## 七、红线遵守确认

- `agent-team-profile` 未挂载 ✓
- 未改 cordis.yml / 工具权限 / 调度 / OS / 子循环 ✓
- 未伪造 teammate/task/session/事件 ✓
- 未新增网页派活接口 ✓
- 未修改历史对话 ✓
