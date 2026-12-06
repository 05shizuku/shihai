# A-1b 记忆页实施方案（待审定，未执行）

> 维护者 2026-12-06 授权：可单独提交 A-1b 实施方案，先审定再执行。
> **特别要求（红线）：记忆编辑器、检索和记忆数据操作的交互语义优先于视觉统一——不得为套卡片样式而改变编辑行为、检索逻辑或数据读写。**

## 1. 现状盘点（实测）

### 1.1 记忆页选择器（12 条，含 4 条与设置页共用）

| 位置 | 选择器 | 说明 |
|---|---|---|
| L672 | `#settingsview .sgroup, #memoryview .sgroup, #overview ...` | **组合选择器**（4 页共用） |
| L681 | `#settingsview input[type=text], #memoryview .mta, #memoryview input[type=text]` | **组合**（设置+记忆） |
| L685 | `#settingsview input:focus, #memoryview .mta:focus` | 组合 |
| L688/697 | `#settingsview, #memoryview { background/top... }` | 组合（定位组） |
| L701 | `body.memory-open #memoryview` | 记忆页独立（显示/滚动） |
| L709/713 | `#settingsview .sgroup, #memoryview .sgroup` / `.sgt` | 组合（卡片/标题） |
| L766-777 | `#memoryview .mta/.mres/.mt/.mm/input[type=text]/.srow2` | **记忆页独立**（编辑器/检索结果/检索行） |

**关键约束**：A-1a 已对 `#settingsview` 侧做覆盖并验收；A-1b **不得改动任何组合选择器**（会波及已验收的设置页和未授权的总览/任务卡/轨迹）。

### 1.2 交互语义清单（absolute 不可动）

| # | 交互 | 现实现 | 说明 |
|---|---|---|---|
| S1 | 记忆载入 | `loadMemoryView()` → `GET /web/memory/files` → 渲染 textarea（`esc(text)` HTML 转义后作为 textarea 内容） | **载入路径不可改** |
| S2 | 编辑器输入 | 原生 `<textarea class="mta" id="mem-ta">`——**无 maxlength、无 autosave、无 input 监听** | **不得加 maxlength/autosave/oninput 逻辑**（视觉可改，行为不可增删） |
| S3 | 保存 | `#mem-save` click → `POST /web/memory/files {text}` → 提示「已保存 ✓ 下一轮生效」/错误原文 → 按钮 enable | **保存流程、按钮文案、禁用态时序不可改** |
| S4 | 检索触发 | `#mem-search` click（**仅点击，无回车绑定**）→ `q` 为空直接 return → `GET /web/memory/search?q=` | **不得新增回车提交**（除非同时保留点击路径——但本批不做增强） |
| S5 | 结果渲染 | `items = out.items || out.results`；**字符串/对象双形状兼容**（`typeof x === 'string' ? x : x.text ?? x.summary`）；文本截 240 字；meta 仅对象时有 | **兼容逻辑逐字保留**（曾因形状不识别修过一次） |
| S6 | 结果 DOM 类 | `.mres > .mt + .mm`（结构被 CSS 依赖） | **类名/层级不可改**（视觉只能加声明） |
| S7 | 状态文案 | 「读记忆…」「保存中…」「已保存 ✓ 下一轮生效」「没保存成功」「壳连不上」「检索中…」「没搜到（账本里没有相关的）。」「检索失败」 | **文案不动**（诚实工程口径） |
| S8 | 空/错态 | 检索空结果 hint；fetch 失败 hint | **不动** |

## 2. 视觉对齐方案（只加不改）

**方式与 A-1a 完全一致：在记忆页 CSS 区块末尾追加 `#memoryview` 作用域覆盖块，不删改任何既有规则（含组合选择器）——回滚 = 删该块。**

### 2.1 拟追加的 9 条规则（全部 `#memoryview` 前缀）

| # | 选择器 | 拟改（视觉） | 明确不改 |
|---|---|---|---|
| V1 | `#memoryview .sgroup` | card 体系：bg-panel / border-default / radius 16 / shadow-card / padding 20 | 不动组合选择器原规则 |
| V2 | `#memoryview .sgt` | 16px/650 text-primary（原 11px 蓝小标） | 文案不动 |
| V3 | `#memoryview .mta` | bg-input / border-default / radius md / 字号 13px / 行高 1.75 / `resize: vertical` 保留 | **不加 maxlength / autosave** |
| V4 | `#memoryview .mta:focus` | brand + shadow-glow | 不改 focus 触发方式 |
| V5 | `#memoryview input[type=text]`（检索框） | bg-input / border-default / 13px / focus brand | 不加回车绑定 |
| V6 | `#memoryview .mres` | bg-card / border-default / radius md / hover border-active | **不改 DOM 层级/类名** |
| V7 | `#memoryview .mres .mt / .mm` | 13px text-primary / 11px muted | 不改截断长度（240 字在 JS，不碰） |
| V8 | `#memoryview #mem-save` | btn-primary 渐变 + glow + 999px 胶囊 | 不改按钮文案/禁用时序 |
| V9 | `#memoryview .srow2 / .srow` | 间距 8→10 / align 保持 | 不改布局结构 |

### 2.2 明确不做（避免越界）

- 不改 `loadMemoryView()` 任何一行 JS（载入/保存/检索逻辑零改动）
- 不给检索框加回车提交、不给编辑器加自动保存/字符计数
- 不改 `esc()` 转义方式（textarea 内容仍走 HTML 转义）
- 不改 `/web/memory/files`、`/web/memory/search` 端点与默认值
- 不动 `body.memory-open`（显示/滚动行为）
- 不动任何组合选择器（设置/总览/任务卡/轨迹零影响）

## 3. 验收标准（含交互语义回归）

| # | 验收项 | 方法 | 通过条件 |
|---|---|---|---|
| 1 | 编辑器载入 | CDP：`mem-ta.value` vs 端点 text | 逐字一致 |
| 2 | 编辑→保存→重载 | CDP：改一个词→点保存→重读端点→重新进入记忆页 | 保存值 = 端点值 = 重载显示值 |
| 3 | 检索（字符串/对象形状） | CDP：`/web/memory/search?q=测试` 实测 q | 两种形状均正常渲染，无 `undefined` |
| 4 | 空检索 | 检索不存在的词 | 显示「没搜到（账本里没有相关的）。」 |
| 5 | 保存失败态 | 断网模拟（可选）/ 端点 500 | 显示错误原文，按钮恢复可用 |
| 6 | 视觉核验 | CDP 截图对比 v1.0 | 卡片/标题/editor/按钮/结果卡对齐 |
| 7 | 回归 | `web.test` 全量 | 44/44 pass |
| 8 | 设置页不受影响 | CDP 打开设置页截图 | 与 A-1a 验收态一致（组合选择器未动） |

## 4. 文件范围与提交

- **允许**：`shell/web/index.html`（仅追加 `#memoryview` 覆盖块）`shell/test/web.test.mjs`（若需新增记忆页钉子）
- **禁止**：`shell/web.mjs`、任何组合选择器、`loadMemoryView()` 函数体、`docs/amikar-theme.css`
- **提交粒度**：单页单提交，说明含选择器清单 + 测试结果 + 交互语义核对表（S1-S8 逐条「未动」确认）
- **回滚**：删除追加块即恢复（与 A-1a 同法）

## 5. 预估

- 追加约 30 行 CSS；0 行 JS 改动；工时 < 1 批
- 风险点仅 V3（textarea 视觉）与 V6（结果卡）——两者均为外观声明，不触及交互
