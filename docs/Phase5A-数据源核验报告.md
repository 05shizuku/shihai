# Phase 5-A 数据源核验报告

> 执行日期：2026-12-06
> 前置基线：`9056fdf`（Phase 1-4 完成）
> 施工总图：Phase 5–7 后续施工总图 §5.2
> **本报告只做核验，不写 UI、不造关联、不改任何代码。**

## 一、核验方法

全部结论来自**实际文件读取**（非猜测）：
- `E:\大肥鱼\数据\home\shihai-shell\usage.jsonl`（shihai 壳的用量账本）
- `C:\Users\10113\.dsh\sessions\--E-~5927~80A5~9C7C-Plugin--\session-bb00f425-.../session.v4.jsonl.zstd`（Lead 会话日志，zstd 解压后解析）
- `C:\Users\10113\.dsh\sessions\`（DSH 全部会话目录）

## 二、核验结果表（施工总图 §5.2-D）

| # | 核验项 | 结果 | 证据 |
|---|---|---|---|
| 1 | Lead Session ID | ✅ **已确认** | bridge cfg.sessionId = `session-bb00f425-3b12-4b40-af93-0337e6a99706`（/web/bridge 实测） |
| 2 | teammate Session ID | ⚠️ **证据不足** | Lead 日志 29893 行中 `team/*` 事件**仅 1 条**（team/mode enabled:true）——**无 team/member 事件样本**（她尚未创建过 teammate），无法证明 member 事件是否携带 sessionId 字段 |
| 3 | usage 数据源 | ✅ **已确认** | ①shihai：`usage.jsonl` 1057 行 0.2MB，字段 `at/sid/channel/model/estTok/water/usageIn/usageOut/latencyMs/note` 完整 ②DSH：session 日志 `assistant/attempt.data.stream[]` 含 `chunk.usage{inputTokens,outputTokens,totalTokens}`（实测样本确认） |
| 4 | usage 与 session 关联 | ✅ **已确认**（shihai 侧） | `usage.jsonl` 每条都有 `sid` 字段（0 条缺失）：qq-group-781084960(381)/qq-private-2316650553(347)/qq-group-615628177(266)/web-private-companion(56)/web-solo(4)/web-testfold1(3) — **按册（会话）分账成立** |
| 5 | taskId 与 session 关联 | ⚠️ **证据不足** | 无 team/task 事件样本可核验；DSH 侧 task 事件结构未知 |
| 6 | usage 与 task 关联 | ❌ **不可得** | usage 记录的粒度是**会话（册）级**，**无 taskId 字段**；DSH session usage 同样是 step/session 级，无 task 标注 |
| 7 | 数据重复处理 | ✅ **已确认** | `at+sid` 组合重复数 = **0**（1057 行全唯一）——无需去重逻辑，但统计仍按 (at,sid) 幂等键实现 |
| 8 | 数据延迟情况 | ✅ **已确认** | `at` 为调用时刻毫秒时间戳（最后一条 1796558705282 = 2026-12-06 当时），写入即时，无延迟窗口 |

## 三、关键结论（决定 Phase 5 范围）

### 3.1 成立的能力

- **Amikar（Lead）自身消耗统计**：`usage.jsonl` 真实、按 sid 分账、无重复、时间准确 → **可做真数展示**（今日/累计/按册）。
- **DSH 会话级 usage 读取**：可从 session 日志的 `assistant/attempt.chunk.usage` 汇总**任一会话**的 input/output/total tokens → **teammate 一旦存在即可按会话文件统计**（但当前 0 teammate，暂无数据可展示——显示「暂无 teammate 会话」）。

### 3.2 不成立的能力（按图纸 §5.3-C 锁死）

- **任务级 Token 分摊**：**不可做**。usage 无 taskId；一个会话可执行多个任务。若强行分摊 = 伪造。
- **teammate 身份关联**：**暂不可做**（无 team/member 事件样本）。一旦她创建 teammate（产生真实事件）可二次核验并补上。

### 3.3 按图纸的处置

> 「如果 Phase 5-A 无法证明身份关联，停止后续依赖该关联的功能。允许继续完成不依赖该关联的成员级统计。」

本批范围据此定为：
- ✅ **做**：Lead/整体资源统计 UI（真实 usage.jsonl 数据）+ 未归属说明 + 「任务级无可靠关联→不分摊」的明确标注
- ⏸ **暂缓**：teammate 级统计、任务级资源、任务-Session 关联展示（待真实 team 事件后二次核验）
- ❌ **禁止**：任何估算/分摊/按名称猜测关联

## 四、Phase 5 后续子阶段调整

| 子阶段 | 原计划 | 调整后 |
|---|---|---|
| 5-B 身份与 usage 关联 | Lead+teammate 映射 | **只落 Lead 侧 + 未归属槽位**（teammate 部分等事件） |
| 5-C 资源统计 UI | 团队资源面板 | **做**（Lead 真数/未归属/缺失说明），teammate 区显示「暂无 teammate 会话数据」 |
| 5-D 任务关联 | 任务卡加 Session 关联 | **暂缓**（无可靠 task↔session 数据） |
| 5-E 测试验收 | 12 场景 | 按本批范围改为：真数正确/无重复/未归属明示/缺失不显示 0/原有只读无回归 |

## 五、附：数据样本（脱敏）

```
usage.jsonl 样本（最后一条）:
{"at":1796558705282,"sid":"qq-private-2316650553","channel":"nvidia-minimax",
 "model":"z-ai/glm-5.3-flash","estTok":75422,"water":0.63,
 "usageIn":174444,"usageOut":522,"latencyMs":27959,"note":"round=0"}

DSH session usage 样本（assistant/attempt）:
{"type":"assistant/attempt",...,"data":{"stream":[{"chunk":{"type":"usage",
 "usage":{"inputTokens":0,"outputTokens":0,"totalTokens":0}}}, ...]}}

team/* 事件（全量仅 1 条）:
{"type":"team/mode","data":{"enabled":true}}
```

## 六、提交

- 文档：`docs/Phase5A-数据源核验报告.md`
- **未改任何代码**（红线：先证明数据能关联，再决定 UI 怎么展示）
