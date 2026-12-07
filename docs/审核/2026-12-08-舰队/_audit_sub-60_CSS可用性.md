## 结论

审核对象：`shell/web/index.html` 的 `<style>` 段（第 6–244 行，共 239 行；文件 154,121 字节）。本次审核**只读**，未修改任何文件；证据来自 `fileInfo`、`grepFiles`、`readFile`（分页 0→约 36,000 字符，已覆盖全部 CSS，未覆盖 244 行之后的全部 HTML/JS）。

**分级汇总：高 4 条 · 中 6 条 · 低 5 条 · 未能验证 2 条。**

---

### 高

**H1｜模态遮罩 z-index(20) 低于侧栏折叠钮 z-index(30)：开模态时侧栏开关仍可点击并浮在遮罩之上**
- 证据：第 25 行 `.pane-toggle{position:fixed;top:50%;transform:translateY(-50%);z-index:30;...}`（grep 确认行 25）；第 15 行（≈）`.modal-backdrop{position:fixed;inset:0;background:rgba(24,34,28,.35);backdrop-filter:blur(3px);z-index:20;...}`
- 影响：`.modal-backdrop` 是 `position:fixed` 且带 `backdrop-filter`（会创建层叠上下文），`z-index:20 < 30`，两个 `#toggleLeft/#toggleRight` 按钮（第 598–599 行 `<button id="toggleLeft" class="pane-toggle" data-pane="left">…`）会渲染在遮罩**之上**且 `pointer-events` 默认 `auto`。模态打开时让用户点一下侧栏箭头即可切换侧栏