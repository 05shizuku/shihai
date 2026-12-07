## 结论

**审核覆盖声明（先说最要紧的）**：ui.html 共 105416 字符 / 115841 字节。我按每次约 12000 字符分页读了 4 页（offset 0 / 12000 / 24000 / 36000，到约 48000 字符处中断），**只覆盖约 46%**。工具在最后一轮被收回，剩余 54%（含四项审核目标的核心实现）**我没有读到，不能给结论**。readFile 只返回字符偏移、不返回行号，所以下面证据一律标「偏移≈N 字符 + 代码摘录」，不编行号。

因此本报告分两段：**A. 有证据可判的发现**；**B. 明确未覆盖、需要续审的清单**（不含猜测定性）。

---

### A. 有证据的发现

#### 中-1｜布局/关系缓存以「可见星数量」为键，成员变化而数量不变时会静默陈旧或丢星
证据（偏移≈42000）：
```js
if (graphDirty || !graphPos || Object.keys(graphPos).length !== visible.length) {
  graphPos = computeSphereLayout(visible)
  graphDirty = false
}
```
```js
function refreshRelations(visible) {
  if (relSrc === S.st && relCount === visible.length) return
```
两处都用 `length` 当身份。触发条件：一轮轮询里可见集合发生变化但**条数恰好相等**（一条 private 转 public、同时新增/消隐另一条；或删一条加一条）。此时 `graphPos` 不重算，新 id 在 `graphPos` 里没有坐标 → `frameGraph` 里 `var u = graphPos[visible[i].id]; if (u) items.push(...)` 直接跳过，**该星在画面上消失**；同时 `rel` 也不重算，关系连线与档案邻接表指向旧集合。
补充：我在已读范围内没找到任何把 `graphDirty` 置回 `true` 的代码（只见 `graphDirty = true` 初值与 `= false` 的重置），若数据刷新处确无置真，则条件退化为纯数量比较，缺陷必然成立。此项依赖未见代码，标注为「高概率成立、待刷新处确认」。
建议：缓存键改成 `visible.map(s=>s.id).join('|')` 的签名，或直接比较 `S.st` 引用 + reveal 状态。

#### 中-2｜`fmtWhen` 在日期不可解析时原样返回输入串（潜在 HTML 注入面）
证据（偏移≈33000）：
```js
function fmtWhen(v) { if (!v) return '还没发生'; var t = new Date(v).getTime(); if (isNaN(t)) return String(v); ... }
```
`new Date(v)` 解析失败时 `return String(v)` —— **未走 `esc()`**，把入参原字节返回。若调用方把这个返回值直接拼进 `innerHTML`（该文件大量 `'<div class="meta">' + ... + '</div>'` 风格，见 `hintHtml`），而时间字段来自后端/账本内容，则 `'<img src=x onerror=...>'` 这类串会原样落地。
同时注意：`esc()` 本身是对的（偏移≈33000）：
```js
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c] }) }
```
五字符覆盖完整，没有绕过。问题只在于**部分出口绕过了 esc**。
定性：本身是中；**一旦确认某个 `fmtWhen(...)` 调用点位于 `innerHTML` 拼接内，应升为高**。调用点未读到，不下高判。

#### 中-3｜`locked` / `S.selected` 可能长期指向已不可见的星，自转让位永久失效
证据（偏移≈40000，`selectStar`）：
```js
var st = starById(id)
if (!st || (st.private && !S.reveal)) return
S.selected = id
... locked = true ...
```
守卫只挡「点进去」这一条路径，**没有反向清理**：选中后若关闭 reveal（`#reveal` 按钮，页面存在，见 offset≈24000 的 `reveal` / `reveal-note`）或该星在新一轮轮询中消失，`S.selected` 与 `locked` 仍是旧值。而自转条件（偏移≈42000）：
```js
if (!dragging && !locked && !anim) cam.rotY += dt * 0.00012
```
`locked === true` → 自转永久停住，且 `draw()` 的 `var busy = dragging || anim || hoveredId || S.selected` 让帧率一直按全速跑（耗电/CPU）。是否存在清理取决于 reveal 切换与数据刷新处的实现（未读到），标为待确认。

#### 低-1｜`viewCenter()` 每帧 4 次 `getBoundingClientRect()`，并与 0.18s 布局过渡叠加
证据（偏移≈40000）：
```js
var l = rect('left-dock'), r = rect('p-star'), b = rect('downstrip')
left = l ? Math.max(0, Math.min(w * 0.46, l.right - cr.left + 12)) : 0
```
该函数在 `frameGraph` / `frameSpiral` 里**每帧**调用一次（`var vc = viewCenter()`），即每帧 4 次强制同步布局（含 canvas 自身的 `getBoundingClientRect`）。待机 30fps 尚可，拖动/选中态全速 60fps 时翻倍。另外样式里：
```css
#left-dock,#p-star { transition:left .18s ease,right .18s ease,width .18s ease,top .18s ease,bottom .18s ease; }
```
布局切换（`data-layout` 变 / 抽屉开合）后 180ms 内，测量拿到的是**过渡中的中间矩形**，球心会跟着漂一段，表现是「切换布局时星图先抖一下再归位」。`@media (prefers-reduced-motion:reduce)` 只关了 transition（`#left-dock,#p-star { transition:none }`），没关测量。
建议：把面板矩形缓存到 layout 变化事件里，或测量结果按帧缓存；过渡期间跳过重测。

#### 低-2｜首拉加载态用设备像素坐标画字，dpr>1 时位置偏移
证据（偏移≈33000）：
```js
ctx.fillText('识海正在展开…（首次构图要几秒）', c.width / 2, c.height / 2)
```
此监听器在 `resize()` **之后**触发（`resize()` 在脚本主体里同步调用，DOMContentLoaded 在其后），所以 canvas 已是 `宽×dpr`；但坐标用的是 `c.width/2`（设备像素），而每帧渲染用的是 `ctx.setTransform(dpr,0,0,dpr,0,0)` 后的 CSS 像素坐标系。dpr=2 时这段字画在画面中心偏右偏下的 2 倍位置，且随后立刻被首帧 `backdrop()` 覆盖 —— 加载态实际是「闪一下错位文字」。影响极低，但它是死代码级的无效实现。

#### 低-3｜CSS 是 v1/v3/v4 三层叠加而非重写，重复定义严重
证据：`:root` 定义两次（偏移≈8000 与 ≈18000），`.panel` 两次，`#p-star` 三处（`right:14px; top:14px; width:330px; max-height:calc(100vh - 226px)` → 后改 `position:absolute; right:16px; ... bottom:184px` → 再由 `html[data-layout="wide"] #p-star` 覆盖），`#downstrip` 三处，`#logbox/#tlbox` 的 `max-height` 有 150px / 94px / `calc(var(--adaptive-bottom) - 64px)` 三个值靠顺序决定。当前能跑，但任何一次规则重排都会改变呈现，且旧注释（「R6/R9 维护者拍板…时间线挪右下角」）与新注释（「v4 自适应工作区」）在同文件里互相矛盾。纯维护性风险。

#### 低-4｜抽屉缺少 `aria-controls` 与焦点管理
证据（偏移≈24000 + ≈33000）：
```html
<button class="btn" id="adaptive-data" type="button" aria-pressed="false">数据</button>
```
```js
if (dataBtn) { dataBtn.setAttribute('aria-pressed', drawer === 'data' ? 'true' : 'false'); ... }
```
`aria-pressed` 有同步，但没有 `aria-controls="left-dock"` / `aria-expanded`，打开的是 `position:fixed; z-index:32` 覆盖层，也没有焦点陷阱与 Esc 关闭（Esc 目前只绑了「重置视角」，见 `id="resetview" title="镜头退回全景（Esc）"`）。键盘用户打开抽屉后 Tab 会跑到背后画布。

#### 正面结论（值得保留，别在重设计中丢掉）
- 渲染循环的异常隔离是对的（偏移≈42000）：
  ```js
  } catch (err) { lastErr = String((err && err.stack) || err) }
  requestAnimationFrame(draw)
  ```
  `requestAnimationFrame` 在 catch 之外无条件续，单帧渲染异常不会杀死动画循环。但 `lastErr` 在已读范围内**没有读取/展示点**，错误只进变量，用户侧不可见（是否在未见代码里展示，未知）。
- private 过滤收敛在单一出口 `visibleStars()`，`selectStar` 另有独立守卫，双层比单层稳。
- `animateTo` 的角度走短路（`shortAngle`）与 `anim` 单槽、`onDone` 全传 `null`（偏移≈40000：`animateTo({...}, 780, null)`、`resetView` 的 `620, null`），所以「连续点星覆盖 anim 丢回调」当前**没有实际危害**——这是可确认的非问题。

---

### B. 未覆盖、必须续审（不做任何定性）

剩余约 57000 字符（offset ≈48000–105416）我没有读到。下列四项**任务指定的核心目标，主要实现都在这一段**，我不给任何结论：

1. **状态轮询的错误处理**：未见 `fetch` / `setInterval` / 重试 / 超时 / 失败降级 / `lastErr` 消费点。已读部分只有变量声明 `var lastErr = null`、`var lastTs = 0` 与一句设计注释「R11 批 F：首拉 /status 期间给加载态」。轮询本体、错误重试、离线后是否清空星图 —— **全部未审**。
2. **XSS 转义覆盖**：`renderStar` / 星档案详情 / `tlbox`（时间线）/ `logbox`（日志）/ `emo-note`（情绪笔记）的 HTML 拼接**一行都没读到**。上面中-2 只是我从 `esc` / `fmtWhen` 定义侧推出的可疑出口，覆盖率的真实结论必须看每个 `innerHTML` 调用点。
3. **Canvas 拾取**：未见 `pointerdown/move/up`、hit test、`projected` 的赋值（只见到注释 `var projected = [] // 每帧的屏幕投影（拾取与调试口共用）`）、`hoveredId` 写入点、点击阈值 `dragMoved` 的判定。拾取与面板 z-order 的竞态（面板上按下是否穿透到画布）**未审**。
4. **私密节点边界**：`reveal` 的持久化与切换时是否调用 `resetView` / 清 `S.selected`、`statusWord` 返回的「深观层」在 reveal 关闭时是否仍被渲染进档案 —— 未审（与中-3 是同一条线）。

**建议的续审落点**（精确到可 grep 的锚点，下一轮直接用）：
- `grepFiles: "innerHTML|insertAdjacentHTML|fmtWhen\("` —— 一次拿全部转义出口。
- `grepFiles: "setInterval|setTimeout|fetch\(|lastErr|\.catch\("` —— 一次拿轮询与错误处理。
- `grepFiles: "pointerdown|pointermove|pointerup|addEventListener\('click'|projected"` —— 一次拿拾取。
- `grepFiles: "reveal"` —— 拿 private 显隐的全部读写点。
- 然后 `readFile offset≈56000` 起两页读完剩余。

**纪律说明**：本轮没有修改任何文件；`listDir dsh-remember` 确认 ui.html 存在（115841 字节，修改时间 1796627505000），除 ui.html 外未读取同目录其他文件内容。