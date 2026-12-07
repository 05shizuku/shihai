## 结论

审核方式与覆盖率（先说清楚）：`shell/web/index.html` 共 154121 字节 / 136023 字符，脚本区在第 274–597 行。我实际完成的动作只有：`fileInfo`（大小）、`listDir`（同目录文件）、`grepFiles`（softGet/loadPageData/startCollaboration/handleAction、setInterval 家族、case' 分支共 34 条、script 标签）、`readFile`（offset 54000 的单段，含 rightTeam/rightSubtask/renderHome/renderChat 等）。**我没有做全文 400 行分页通读**，489–521 各分支只看到 grep 截断后的单行文本。以下结论凡涉及"是否 try/catch、周期毫秒数、某一分支尾部"的，都是基于截断片段的推定，我逐条标注了"未验证"。工具已收走，无法补读。

---

### 高

**H1. 数据源故障被 softGet 静默吞掉，页面上表现为"没有数据"，把故障伪装成业务空态**
- 证据 `index.html:291`：`async function softGet(path,key){try{S.data[key]=await get(path);return S.data[key]}catch(e){S.data[key]={_error:e.message};return S.data[key]}}` —— 失败不抛错、返回正常值。
- 证据 `index.html:301`：`case'home':await Promise.all([softGet('/web/inbox','inbox'),softGet('/web/tasks','tasks'),...)` —— 只有 home 走 `Promise.all` 汇总，且每个都是 softGet（永不 reject）。
- 唯一显式暴露错误的页面是 home（readFile 证据，renderHome 内）：`let issues=[i._error,t._error,sub._error].filter(Boolean);` 与 `部分数据源读取失败：${esc(issues.join('；'))}`。
- 反例证据（readFile，rightTeam）：`const runs=S.data.collaborations?.runs||[];` 紧随其后 `if(!run)return ...'当前没有协作批次。先在主工作区输入目标并选择岗位…'` —— `/web/team` 或 `/web/collaborations` 读取失败时 `_error` 对象没有 `.runs`，面板会确定地显示"当前没有协作批次"。rightSubtask 同理（`S.selectedSubtask` 依赖 `S.data.subtasks?.tasks`）。
- 影响：用户无法区分"服务挂了 / 网络断了 / 真的没数据"，协作验收、任务认领等判断会被误导。

**H2. 轮询只有一处 setInterval，且无句柄/无 teardown/无重入保护/无失败退避；团队与预算面板根本不自动刷新**
- 证据 `index.html:534`：`async function boot(){initEvents();renderChrome();await navigate('home');setInterval(async()=>{if(document.hidden)return;try{let f=await get('/web/family');S.data.family=f;let s=await get('/web/sessio` …（截断）
  - 返回值未赋给任何变量 → 全文 `clearInterval` 零命中（grep `setInterval|setTimeout\(|clearInterval` 仅 3 条：288 clearTimeout、523 setTimeout、534 setInterval）→ 无卸载路径，重复 `boot()`（重连、HMR、Electron 重载）会叠加多个计时器，请求频率线性翻倍。
  - `setInterval(async …)` 无"上一轮未完成则跳过"的守卫：请求耗时超过周期即并发堆积。
  - `if(document.hidden)return` 放在了异步回调内部（正确位置），但**没有 `visibilitychange` 监听**，隐藏期间仍按周期唤醒（空转，成本低但非零）。
  - 轮询覆盖的端点只有 `/web/family` 与 `/web/session`；`/web/budget`、`/web/team`、`/web/collaborations` 未见周期性拉取，只能靠 `case'refresh'`（491）或重新导航触发 → 协作批次状态与预算熔断灯在长开页面上长期陈旧。
  - 周期毫秒数与 `try{` 是否有对应 `catch`：**未验证**（截断处正好停在 `try{`）。若无 catch，则每一 tick 在网络故障时产生一次未捕获 rejection。

### 中

**M1. softGet 失败时用 `{_error}` 覆盖原有可用数据，瞬时故障把整块内容清空**
- 证据同上 `291`：`catch(e){S.data[key]={_error:e.message};...}` —— 不是保留上一次成功值再附加错误标记，而是直接替换。刷新抖动即导致页面由"有数据"退回空态（与 H1 叠加）。

**M2. 点击找不到目标时静默 `break`，用户零反馈**
- `index.html:506`：`case'collab-heal':{const run=(S.data.collaborations?.runs||[]).find(x=>x.id===id);if(!run)break;` —— 列表未加载或已过期时点了没反应。
- `index.html:502`：`case'subtask-select':{let t=(S.data.subtasks?.tasks||[]).find(x=>x.id===id);if(t){S.selectedSubtask=t;render()}break}` —— 无 else 分支。
- `index.html:498`：`case'task-select':{let t=(S.data.tasks?.tasks||[]).find(x=>x.id===id);if(t){...} ` —— 找不到既不清选中也不提示；仅在 `S.page==='home'` 时重导航后重查，其它页无兜底。

**M3. 会话切换顺序不一致，`search-open-book` 可能与导航产生竞态/双拉取**
- `index.html:492` `case'select-book':if(sid){closeModal();S.activeSid=sid;...await loadSession();render()}` —— 先设 sid。
- `index.html:493` `case'open-book':if(sid){closeModal();S.activeSid=sid;await navigate('chat');await loadSession();render()}` —— 先设 sid。
- `index.html:521` `case'search-open-book':if(sid){closeModal();await navigate('chat');S.activeSid=sid;await loadSession();render()}` —— **先 navigate 再设 sid**：`navigate('chat')` 内部会 `loadPageData('chat')`（`303` 证据），此时用的还是旧 `S.activeSid`，随后再改 sid + `loadSession()`，等于两个会话各拉一次，先返回的渲染可能覆盖后返回的（无请求序号/abort，见 M4）。

**M4. 异步竞态无序号/AbortController；搜索防抖也缺乱序保护**
- `index.html:523`：`function searchBooksInput(q){clearTimeout(S.bookSearchTimer);S.bookSearchTimer=setTimeout(async()=>{try{let d=await get('/web/books?q='+encodeURIComponent(q));S.books=d.books||[];if(S.page==='books'){…` —— 防抖正确、`encodeURIComponent` 正确，但**没有 sequence token / abort**：先发的慢响应可覆盖后发的快响应，`S.books` 出现与输入框不一致的结果。catch 是否存在：未验证。

**M5. 高副作用动作缺少"进行中"去重，confirm 是唯一栅栏，双击即重复提交**
- `index.html:510` `case'collab-accept':{if(!confirm('确认主控已检查全部角色报告…'))break;try{const r=await post('/web/collaboration/accept',{runId:id});await loadPageData('team');render();toast(...` —— confirm 存在（好），但无按钮禁用/in-flight 标志，重复点击可重复 accept。
- `index.html:508` `case'collab-recall':{const roles=String(el?.dataset?.roles||'').split(',').filter(Boolean);if(!confirm('召回角色重交结论？…'))break;try{const r=await post('/web/collaboration/recall',{runId:id` —— 同上；且 `roles` 为空数组时不做校验直接 POST（会白跑一次"重新派子任务"）。
- `index.html:518` `case'channel-test':try{let r=await post('/web/channels/test',{name});…` —— 无 confirm（合理，只读探测）但也无去重，连点会打多条外部探测请求。
- confirm 覆盖清单（已确认存在的拦截）：withdraw-message(489)、delete-book(497)、subtasks-clear(501)、collab-heal(506，文案含备份/Git 提示，恰当)、collab-recall(508)、collab-accept(510)。整体方向是对的。

**M6. `new FormData($('#...'))` 无 null 守卫，缺 try/catch → 抛 TypeError 中断整个 handleAction**
- `index.html:503`：`case'team-load':{let f=$('#teamForm'),v=new FormData(f).get('sid');` —— 表单不在 DOM（切页/渲染失败）即抛。
- `index.html:519`：`case'settings-save':{let f=$('#settingsForm');let d=new FormData(f);` —— 同型；这一句在 try 之外（截断处未见外层 try），一旦抛出后续分支执行链受影响。

**M7. `handleAction` 入口无 el 守卫，与内部 `el?.` 防御风格自相矛盾**
- `index.html:489`：`async function handleAction(a,el){let id=el.dataset.id,name=el.dataset.name,sid=el.dataset.sid;` —— 解引用早于 switch。
- 同一函数 `index.html:508` 又写 `String(el?.dataset?.roles||'')` —— 前一行已经会因 el 为空崩掉，可选链无效，属风格不一致的隐患（是否有事件委托传 null，未验证）。

### 低

**L1. 目录里留存两份旧版页面，可能被静态服务直接访问到旧交互层**
- `listDir shell/web`：`index.html.bak-20261207`（119823 B）、`index.html.v4.bak`（326179 B）与线上 `index.html`（154121 B）同目录。若 `/web` 是静态托管的，这两份历史版本（含不同 confirm 覆盖与轮询逻辑）可被外部直取。

**L2. 会话切换三分支重复实现，`S.activeSid` 不写 URL/hash**
- 证据 492 / 493 / 521 三处几乎同构。副作用：刷新或前进后退后无法恢复当前册（`const S={page:'home',...,activeSid:'web-private-companion',...}`，277 行初始化固定值）。

**L3. `renderChat` 的已读集合只增不减**
- readFile 证据：`let seenAll=S._seen||(S._seen={}),firstRender=!seenAll[S.activeSid],seenSet=seenAll[S.activeSid]||(seenAll[S.activeSid]=new Set());…fresh.forEach(r=>seenSet.add(r.id))` —— 每个 sid 的 Set 永久累积 message id，且 sid 键不删除；长时间长会话下内存单调增长（无裁剪阈值）。属"轮询/内存"一类里唯一可确认的泄漏面。

**L4. 良好实践（无需动作，避免误报）**
- `index.html:288` `clearTimeout(S.toastTimer);S.toastTimer=setTimeout(...,2500)` —— 定时器有清理。
- `index.html:489` withdraw-message 的 `if(!messageId||!confirm(...))` 先校验后确认，是全文件最规范的错误路径写法，可作为其它分支的改造模板。

---

### 拿不准 / 未决（请在下一轮补读）

1. **第 511 行缺失**：`case'` 共 34 条命中，489–521 基本连续但独缺 511 行 → 该行可能写法不同（如双引号 case）或存在一个我完全没审到的分支。
2. **有按钮无 case**：rightTask（readFile 证据）渲染了 `task-claim / task-done / task-reopen / task-edit / task-delete / new-subtask`，但 34 条 case 里只出现 `task-usage`、`task-select`。说明另有一条分发路径未被检索到。**其中 `btn('真删这张卡','task-delete','small danger',…)` 是硬删除，其 confirm 拦截是否存在、是否二次确认，完全未验证 —— 这是本次审核最大的盲区，建议按高优先级补审。**
3. **轮询周期与 catch**：534 行截断在 `try{` 与 `let s=await get('/web/sessio…`，毫秒数、catch/finally、后续端点（是否含 budget/team）都未读到。任务描述里的 "budget/team 轮询" 在文件里只确认到 family/session，**budget/team 是否存在另有计时器未被我这 3 条 grep 命中，不确定**。
4. `loadPageData(301)` 其余 case（tasks/subtasks/team/usage/books/settings…）是否也带 `Promise.all` 与错误呈现，未读全文，所以"仅 home 汇报错误"这一结论是**基于 home 分支与 rightTeam/rightSubtask 空态文案的推断，不是全量核查**。
5. collab-note(509)/collab-recall(508)/collab-accept(510) 的 POST 之后是否清空输入、是否 `softGet` 后 `render`、失败 toast 文案，均被截断，未验证。

**一句话风险排序**：H1（错误伪装成空态）+ H2（轮询无 teardown、团队/预算不刷新）是体验与误判的主源；未决第 2 条（task-delete 的 confirm 去向）是唯一可能演化为数据损失的点，优先级应高于本报告任一已确认项。