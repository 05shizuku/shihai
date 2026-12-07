## 结论

**先明确证据边界（影响结论强度）**：目标文件 154,121 B / 136,023 字符，脚本从第 274 行起，且**每个渲染函数都被压成单行超长文本**（如 362–374 行、456 行、471–472 行，一行即一整函数）。`grepFiles` 每条命中只回 ~60–80 字符前缀，`readFile` 按字符 offset 分页；我实际逐字读到的是第 274–约 308 行的公共层 + 各渲染函数的**首行前缀**。因此：**公共 helper（esc/btn/pageHead/keyval/panel/contextSection/empty/statusPill）与空值兜底前缀是高置信证据；9 个 render 函数体内部的模板插值覆盖率、模板内 `.length/.map` 的直接取值，我未逐字审阅，属未决项，不给"已通过"结论。**

---

### 高

**H1 · `keyval()` 第二参不过 `esc`，调用点须手工 esc，属易漏注入面**
`shell/web/index.html:302`
```js
function keyval(k,v){return `<div class="key-value"><span>${esc(k)}</span><span>${v}</span></div>`}
```
k 过 esc、**v 原样拼进 innerHTML**。同文件已出现"调用点自己补救"的写法，证明这是靠纪律而非靠封装：
- `index.html:353` `keyval('路径',esc(m.path||'MEMORY.md'))`
- `index.html:359` `keyval('已配置',n(c.channels?.length))+keyval('主力',esc(c.primary||'未读取'))`

任何一处漏写 `esc()`（尤其 `c.primary`、`m.path`、`b._error` 类服务端字符串）即为 HTML 注入。风险等级：高（封装不设防 + 已有补救惯例说明已知危险）。

**H2 · `showModal()` 标题不过 `esc`，且调用点已示范必须自行 esc**
`index.html:474`
```js
function showModal(title,body,actions=''){let m=$('#modal');m.innerHTML=`<div class="modal-head"><h2>${title}</h2>...
```
对照 `index.html:488` `showModal('搜索：'+esc(q), ...)` —— 唯一一处动态标题被手工 esc，说明 `title` 槽位是裸插值。`m.innerHTML` 直接赋值，`title`/`body` 均为原样 HTML。

**H3 · `btn()` 的 label / action / attrs 三参全部裸拼**
`index.html:285`
```js
function btn(label,action,cls='',attrs=''){return `<button class="btn ${cls}" data-action="${action}" ${attrs}>${label}</button>`}
```
`action` 进入属性位且**无白名单**，配合 H6 的全局 `[data-action]` 委托 = 注入点可直接指定要触发的行为；`label` 进入文本位不过 esc。当前多数调用传静态中文字面量（`btn('刷新','refresh')`、`btn('添加通道','new-channel','pr…')`），故**当前触发概率低、结构风险高**。

**H4 · `renderChat()` 对 `S.books` 与 `S.activeSid` 无兜底，且与 `renderBooks()` 风格不一致**
`index.html:369`
```js
function renderChat(){let s=S.data.session||{},book=S.books.find(x=>x.sid===S.activeSid)||{},readonly=S.activeSid.startsWith('qq-')||S.activeSid.startsWith('qq-group-');
```
同一函数族里 `index.html:370` 写的是 `let list=S.books||[]`，`index.html:362` 的 renderHome 逐项 `|| {}`。两处硬假设：`S.books` 必为数组（`.find`）、`S.activeSid` 必为字符串（`.startsWith`）。`S` 初始化 `index.html:277` 确有 `books:[]`、`activeSid:'web-private-companion'`，但 `index.html` 的 `loadPageData('team')` 分支会**重写** `S.books=(b.books||[]).filter(...)`（`index.html:334` 附近，team 分支）——一旦某条路径把 `S.books` 赋成非数组或把 `activeSid` 清成 `undefined/null`，render 抛错会中断 `navigate()` 末尾的 `render()`（`index.html:303`），表现为**整页停在「正在读取这一工作区…」**，症状易被误判为"服务没回来"。

### 中

**M1 · 全局唯一 click 委托 + `data-action` 无校验、无 default 分支可确认**
`index.html:525`
```js
document.addEventListener('click',async ev=>{let p=ev.target.closest('[data-page]');if(p){await navigate(p.dataset.page);return}let a=ev.target.closest('[data-action]');if(a){ev.preventDefault();await
```
正面：单一委托、`[data-page]` 优先、`closest` 而非 target 判定，健壮。风险：① 任何带 `data-action` 的注入节点都会被这套委托接走并 `await` 执行（与 H3/H1 叠加放大）；② `switch` 位于 `index.html:491` 起，同样被压行，**我无法确认是否存在 `default:` 兜底分支**——缺失则未知 action 静默失败、无 toast、无日志，属可观测性缺口。

**M2 · 渲染函数对「`softGet` 失败后返回 `{_error}`」的容错只做在顶层，子字段取值不可见**
`softGet` 的失败形态是 `S.data[key]={_error:e.message}`（`index.html:290` 附近：`catch(e){S.data[key]={_error:e.message}`）。各渲染函数顶层普遍做了对象兜底，前缀证据：
- `index.html:362` renderHome `let i=S.data.inbox||{},t=S.data.tasks||{},sub=S.data.subtasks||{},sess=S.data.session||{},f=S.data.family?.family||{},b=S.data.budget?.budget||{}`
- `index.html:373` renderTasks `a=S.data.tasks||{},tasks=a.tasks||[]`
- `index.html:374` renderSubtasks `d=S.data.subtasks||{},items=d.tasks||[],stats=d.stats||{}`
- `index.html:471` renderChannels `d=S.data.channels||{},rows=d.channels||[]`
- `index.html:472` renderUsage `u=S.data.usage||{},b=S.data.budget?.budget||{},t=u.total||{}`
- `index.html:456` renderRuntime `f=S.data.family?.family||{},b=S.data.bridge?.bridge||S.data.bridge||{},u=…,h=…,budget=…,p=…`
- `index.html:419-420` renderTeam `const data=S.data.collaborations||{};const runs=data.runs||[];const run=runs.find(...)||runs[0]||null;` + `const agents=run?.agents||{}`
- `index.html:364` `const chs = S.data.channels?.channels || []`

**结论：顶层不会因"某个 data 未加载"而崩（未加载 = `S.data.X` 为 `undefined` → `||{}` 接住 → 空态渲染）；`{_error}` 形态也不会崩在这一层。** 残留崩溃面在下沉一到二级的取值（如 `stats.xxx.length`、`i.awaitingClaim.map`），这些位置**在我拿到的前缀之外，未验证**。这是本次审核最大盲区。

**M3 · 两套取数风格混用，`S.data.bridge?.bridge||S.data.bridge` 语义有歧义**
`index.html:456`（同上）`b=S.data.bridge?.bridge||S.data.bridge||{}`：当 `/web/bridge` 返回扁平对象（无 `.bridge` 子键）时 `b` 落到 `S.data.bridge` 本身；但若桥接服务真实返回 `{bridge:{ok:false,…}}`，`||` 会因 `{ok:false}` 为真值而取子键，行为正确。问题在两份投影共用一套 UI 分支，`b.ok===false` 判定（`index.html:464`）在两种形态下含义不同，易出现"显示已读取但字段全空"。同类可选链混写：`index.html:364` 用 `?.`、`index.html:471` 用 `||`。

**M4 · `$('#workContent').innerHTML=` 无元素存在性守卫**
`index.html:303`（`navigate` 先写 loading）、`index.html:535`（`boot().catch(...$('#workContent').innerHTML=…`）。若模板结构调整导致 `#workContent` 缺失，这里直接 TypeError，且发生在 catch 内会形成二次抛出。属低概率/低severity，但属"渲染层兜底"该有的一行。

### 低

**L1 · `esc()` 本体正确且 null-safe（正面发现）**
`index.html:280`
```js
function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
```
覆盖 `& < > " '` 五字符，`v??''` 处理 `null/undefined`，`String()` 兜数字。这是全文件**唯一**一处 esc 定义（grep 仅 1 命中），不存在重复/漂移实现。

**L2 · 已确认安全的输出通道（正面）**
`index.html:288` `toast(t){let e=$('#toast');e.textContent=t;…}` —— 文本通道，安全。
`index.html:287` `empty(title,desc)` —— `esc(title)` 与 `esc(desc)` 双覆盖。
`index.html:281` `pill(t,c='')` —— `esc(t)`，`c` 为调用方静态 class。
`index.html:308`（`statusPill`）经 `pill()` 间接过 esc。

**L3 · 未过 esc 的静态槽位（结构性，当前无动态调用）**
`index.html:301` `pageHead(kicker,title,desc,actions)`：`esc(kicker)` 但 `${title}` `${desc}` 裸插值；
`index.html:286` `panel(title,body,meta)`：`${title}` `${meta}` 裸插值；
`index.html:305` `contextSection(title,html)`：`${title}` 裸插值。
现有调用点均为静态中文/内部 HTML 片段，故实际风险低，但同 H1/H2 属"封装不设防"的同一类设计债务。

**L4 · 数值/时间格式化静默吞错**
`index.html:281` `n(v)` → `Number(v)||0`（非法值显示 0，与"不把缺失解释成零"的产品口径相抵）；`stamp(v)`/`timeAgo(v)` 返回 `'—'`/`'时间未知'`（可接受）。

---

### 未决事项（必须在下一轮补齐，勿据本报告宣称"已审完"）

1. **9 个 render 函数体内部模板的 esc 覆盖率未验证** — 362/369/370/373/374/418-440/456/471/472 均为超长单行，我只有前缀。需按字符 offset 逐段（每次 ~400 行等价字符）读完 362–374、418–442、456–472。
2. **`data-action` 生成 ↔ `switch case` 一一对应未验证** — 已见生成点 `select-book`（`index.html:371`）、`collab-select`（`index.html:426`）、`go-chat`（`index.html:481`）、`open-star`（`index.html:446`）、`save-memory`（`index.html:445`）、`refresh`；在 `index.html:491–521` 的 case 前缀里**未见** `select-book`/`collab-select`/`go-chat`/`open-star`/`save-memory`，但因每行被截断至 ~60 字符，**不能据此判定缺失**——需完整读 491–524 后逐条比对。
3. **`switch` 是否有 `default:`** — 同上，未确认。
4. **`boot()` 轮询的 catch 体未读**（`index.html:534` 截断于 `try{let f=await get('/web/family');S.data.family=f;`）：若轮询失败把 `S.data.family` 写成 `undefined` 而不在 catch 内复原，会与 M2 的顶层兜底共同作用；需确认是否 `S.data.family={_error:…}` 形式。
5. **`loadPageData('team')` 对 `S.books` 的重写是否会污染 chat 页状态**（与 H4 联动）— 需读该分支完整语句与 `S.lastChatSid` 交互。

---

### 纪律声明
本轮仅使用 `readFile` / `listDir` / `grepFiles` / `fileInfo`，**未修改、未创建任何文件**，未触碰 `index.html.bak-20261207`、`index.html.v4.bak`、`amikar-surgery.js` 等任务外文件。`amikar-surgery.js` 的存在提示"渲染层由外部脚本二次介入"（CSS 内注释亦印证：`health-dot.busy`、`msg-enter`、`tool-ok/tool-err` 由手术脚本追加），**运行期的实际渲染结果可能与本文件静态文本不一致，本次静态审核无法覆盖该层**——这是一个独立且更可能出问题的风险面，建议单独立项。