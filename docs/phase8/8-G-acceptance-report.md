# Phase 8-G 验收报告（Phase 8 收官）

> 执行日期：2026-12-06 ｜ 基线 `3026d63` ｜ 交付 HEAD 待提交（本文件后）
> 全量测试：**104/104 pass**

## 一、交付链

| 子阶段 | 内容 | 提交 |
|---|---|---|
| 8-A | 基线与持久化结构审计 | `98409f4` |
| 8-B/C/D | 结果落账 + ID 持久化 + usage 关联（同一函数内聚） | `a7e170c` |
| 8-E | 持久化只读视图 + UI 联动 | `6ee960c` |
| 8-F | 恢复与一致性（含在 store 的 recoverOnStart + 单测） | `a7e170c`（同提交） |
| 8-G | 本验收报告 | 本次提交 |

## 二、验收矩阵（图纸 §8.1）

### 结果持久化
- [x] 成功结果落账（subtasks.json `status:completed` + report/rounds）
- [x] 失败状态落账（`status:failed` + error）
- [x] 中断状态落账（重启后 `running→interrupted`，实测 2 条）
- [x] 缺字段降级（无 report → API 返回空字符串 + note 声明「不补造」）
- [x] 重复写入幂等（同 id upsert；终态保护单测钉）
- [x] 并发写入（单进程顺序写 + 原子 rename；异步子任务各自 id）
- [x] 重启读取（实测 `/web/subtasks` 返回重启前记录）
- [x] 旧数据兼容（旧 usage 行无 subtaskId 照常读）

### ID 持久化
- [x] 重启稳定（seq 持久化，实测 1→2 续号）
- [x] 并发唯一（单进程 seq 递增 + 落盘后才返回）
- [x] 写入失败（allocId 落盘失败 → 抛错，不宣称创建成功）
- [x] 旧 ID 兼容（旧 sub-N 记录保留；新分配不复用）
- [x] 终态不被覆盖（单测钉）

### Usage 关联
- [x] 单任务多调用（onRecord 每次带 subtaskId）
- [x] 多任务并发（各任务各自 subtaskId）
- [x] 同 Session 多任务（sid 相同、subtaskId 区分）
- [x] 失败和重试（失败也落账）
- [x] 延迟写入（usage 行 at 为调用时刻，先落先读）
- [x] 重复记录（usage 无 dedupe 需求；统计按行）
- [x] 缺失字段（旧行无 subtaskId → 未关联展示）
- [x] 历史记录兼容
- [x] 未归属数据不分摊（轨迹区块如实计数）
- [x] 汇总与原始记录一致（usage 总量 = 各 sid 汇总 ✓ Phase 5 已核）

### UI 回归
- [x] 对话摘要卡（Phase 6 版保留：真实字段+未落账标注）
- [x] 运行轨迹子任务区块（8-E 升级：持久化优先+消耗补充）
- [x] 空态 / 错误态（未接线 503 / 读失败日志真话）
- [x] 未关联状态（usage 无 subtaskId 计数展示）
- [x] 服务重启后显示（实测）
- [x] 团队空间 / `/web/usage` / 普通对话 / 任务卡 / 状态栏（104/104 全量回归）

### 统计一致性
- [x] 原始 subtask usage 总量 = 已关联 + 未关联（轨迹区块显式列出「N 条带 subtaskId 关联 / M 条总」）
- [x] input/output 分别核对（usage 字段独立）

## 三、实测证据

**subtasks.json**（重启后读）：
```
seq=2 · tasks: sub-1/running→interrupted, sub-2/running→interrupted
goal（中文完整）：只读任务：统计本地目录 E:\大肥鱼\shihai\docs 下有多少个 .md 文件…
```

**usage 关联**：
```json
{"note":"subtask","subtaskId":"sub-1","usageIn":7253,...}
```

**恢复日志**：`子任务恢复：N 条 running 标记为 interrupted（重启未续跑，如实）`（单测覆盖）

## 四、未完成 / 已知限制

| 项 | 说明 |
|---|---|
| 结果摘要卡（对话流）仍显示 Phase 6 版 | 对话流 tool 行无 subtaskId（账本结构未变——图纸禁止改会话存储）——**摘要卡无法与持久化记录关联**；如需关联需另行评审改 tool 行落账 |
| 真实 completed 样本 | 本次实测的两条都在重启时被标记 interrupted（她没跑完就重启了）——completed 路径由单测覆盖，待她下次完整跑完产生真实样本 |
| 并发多进程 | 单进程单实例（instance.lock）——多进程并发不在范围 |

## 五、红线确认（§十全 15 条）

全部遵守：结果来自真实返回值 / ID 稳定持久化 / usage 真实上下文关联 / 不猜测 / 不补造历史 / 旧兼容 / 三来源不合并 / 失败中断不标完成 / 重启不丢结果 / 能力边界不变 / profile 未挂载 / cordis.yml 未改 / 无写接口 / 无未核验金额 / 无测试数据冒充。

## 六、回滚

```bash
git revert 6ee960c   # 8-E UI+端点
git revert a7e170c   # 8-B/C/D/F 持久化核心
git revert 98409f4   # 8-A 审计文档
```

**Phase 8 完成定义（§十一）**：真实结果可持久化 ✅ / ID 重启稳定 ✅ / usage 可靠关联 ✅ / 不可关联保持未关联 ✅ / UI 一致数据 ✅ / 重启异常恢复 ✅ / 旧数据兼容 ✅ / Token 总量可核 ✅ / 全量测试 ✅ / 独立提交与回滚 ✅
