# 身体 v2 · 真机观测（首拍 2026-12-10）

> 与 `test/v2-observation.md`（30 天合成观测，node --test 自动再生成）分开存放：
> 那份是重放权威（每次跑测试逐字节重写），这份是**真机核对记录**，手写只增不改。
> 出处：task-1 审计 G-B「v2 已翻牌但部署日验收/两周观测未见记录」；方案 plan.md §2B.3。

## 1. 部署态核对（2026-12-10 18:39 读取）

| 项 | 值 | 来源 |
|---|---|---|
| `v2.enabled` | `true` | `C:\Users\10113\.dsh\.dsh-body\config.json`（2026-12-09 23:51 写入） |
| 状态文件版本 | `v: 2` | `state.json`（v2 核在跑，v1→v2 迁移已完成） |
| 记忆→身体通路 | mood-events.jsonl 现存 5 行 sprout，source 全为 `dsh-remember` | 同目录 mood-events.jsonl |

## 2. 执受 sprout 流的端到端核对（readSproutEvents 消费侧）

5 行 sprout（2026-12-09，`detail.dominant` 全为 `curious`、`level` 全为 1）：

- **字节游标推进**：`state.v2MoodCursor = { offset: 751, copied: 5 }`——offset 751 = mood-events.jsonl
  当前文件大小（751 字节），游标顶到文件尾：5/5 行已消费，无 pending 撕裂行。
- **双账线一致**：`state.moodEventsConsumed = 5` = 游标 copied 5——侧账与共享 state 口径一致。
- **Q7 强度门槛（v2-events.mjs:114-116）**：本批 5 行 dominant 全为 `curious`，不在
  `ANGER_AXIS_DOMINANTS`（tense/restless）——闸不触发，属预期：闸只管「紧张/烦躁的低强度行」，
  curious 不分向 anger。真机尚未出现 tense/restless sprout，该闸的整行过滤行为待首次出现时补拍。
- **幻影防（v2-events.mjs:112-113）**：本批无 `level≤0`、无未知 dominant 行——5/5 全部有效，
  防线「无需触发」。真机未出现幻影行，同待补拍。

## 3. 结构钳位与五驱力现场

- `state.mood = 20.3`、`state.energy = 89.1`（2026-12-10 18:38 读取）——在域内，无越界。
- sprout 的 mood 折算偏移极小（SPROUT_FACTOR=0.05 × level × 100 = ±5 封顶/事件，
  v1 口径；v2 核内同量级）——5 次「心头一动」对 mood 的影响与「情绪有波动但不掀桌」的
  设计语义相符（合成观测 §5 的日净变幅纪律在真机上无异常迹象）。

## 4. 两周观测排期（承接 ADR-0009 复核纪律）

本记录只覆盖「首拍核对」。两周观测项（到期出报告，只增不改追加于此文件之后）：

1. RISE 0.08/0.18 跃升触发分布（资格模拟：`dsh-remember/tools/observe-conditions.mjs` 基线）；
2. textHitsBody 误命中分布（「此刻有点饿」族 standing 词对无关老账的白送率）；
3. Q7 门槛 0.6 的真实拦截率（等真机出现 tense/restless sprout）；
4. 质性档 0.55/0.3 的 memory_list 行尾分布（ADR-0009 钉的复核口径）。

——
（真机首拍 2026-12-10 · task-3 落笔 · 数据全部来自生产目录只读核对）
