## 结论

先说明审核纪律与路径事实：本次只做只读动作（`listDir` / `fileInfo` / `grepFiles`，另有一次 `recall` 查仓库根，无写操作，未修改任何文件）。任务里写的 `shell/web/index.html` 实际位于仓库根 `E:\大肥鱼\shihai` 下，即 **`E:\大肥鱼\shihai\shell\web\index.html`（146747 字节）**；同目录还有 `index.html.bak-20261207`、`index.html.v4.bak`、`amikar-surgery.js`、`amikar-polish.css`（未审）。我先按 `D:\shell\web` 取文件被工具以「越界：path 必须在识海仓库内」拒绝，属正常边界，未绕过。

重要的诚实声明：`grepFiles` 回传的每行文本都是**截断的**（长行只给出前缀），且 `esc\(` 的命中数已达工具上限 60 条（`count:60`），因此**尚不能说「esc 覆盖完整性已核验」**。下面只列有直接证据的缺口；字段级是否漏 esc 的一律进「待验证」，不冒充结论。

### 高

**H-1　`x.kind` 未转义直接拼进 HTML class 属性**
证据（index.html:471，摘录为原始回传）：
```
host.innerHTML = items.length ? items.map((x) => '<div class="banner ' + x.kind + '">' + esc(x.text) + '</div>').join('') : ''
```
同一行里 `x.text` 过了 `esc`，`x.kind` 没有。`kind` 一旦含 `"` 或 `><svg onload=...`，就能跳出 `class="` 属性注入标签/事件处理器（DOM XSS）。缺口是确定的；`kind` 是否可被服务端/外部数据控制 → **待验证**（未追到 items 的数据源）。

### 中

**M-1　`renderChat` 里 `S.books.find` 与 `S.activeSid.startsWith` 无空值防护，与同文件其他写法不一致**
证据（index.html:245）：
```
function renderChat(){let s=S.data.session||{},book=S.books.find(x=>x.sid===S.activeSid)||{},readonly=S.activeSid.startsWith('qq-')||S.activeSid.startsWith('qq-group-')
```
对照证据：同文件 index.html:196 写的是 `S.books?.find(...)`，index.html:246 写的是 `let list=S.books||[]`。也就是说作者在别处知道要防，这一处漏了。`S.books` 为 `undefined`（如 `/web/books` 请求失败、未加载）时 `.find` 直接 `TypeError`；`S.activeSid` 为 `null` 时 `.startsWith` 同样抛错。崩溃的是整页 `innerHTML` 渲染入口，属「一次取数失败 → 工作台白屏」类。触发条件依赖运行时数据，具体路径待验证，但代码级缺口确定。

**M-2　`style="color:${rm.color}"` / `background:${rm.color}"` 走属性上下文但没过 `esc`**
证据（index.html:291，截断）：
```
return `<div class="chat-msg"><div class="chat-avatar" style="background:${rm.color}">${esc(rm.name.slice(0, 1))}</div><div class="chat-bubble-wrap"><div class="chat-role" style="color:${rm.color}">${…
```
同一行内 `rm.name` 过了 `esc`，`rm.color` 没有。若 `color` 来自角色配置而非写死常量，`"` 可闭合 style 属性。`rm` 大概率是本地渲染映射表 → 可达性**待验证**，故不升「高」。

**M-3　协作页主体渲染对 `run` 的空值守卫不一致（潜在空值崩溃）**
证据（index.html:309、313、222）：
```
309: const healBtn=canHeal?btn(`触发自愈（第 ${Number(run.healAttempts||0)+1}/2 轮）`,'collab-heal','terra',`data-id="${esc(run.id)}"`):'';
313: const recallBtn=run&&run.status==='completed'?btn('召回重交结论','collab-recall','small',`data-id="${esc(run.id)}" …
222: return contextSection('当前协作批次',`<div class="context-value">${esc(run.id)}</div>…esc(run.goal||'') …
```
313 行显式写了 `run&&`，309 与 222 是裸 `run.healAttempts` / `run.id`。若 `canHeal` 在 `run==null` 时仍为真，309 抛 `TypeError` 整页渲染失败；222 同理取决于外层是否有 null 分支（**待验证**：222 行被截断，看不到前置 `if(!run)`）。此处按「守卫不一致 + 崩溃面」记中，不判为已确认崩溃。

### 低

**L-1　`collab-note` 提交只做 trim 非空校验，长度上限未在本行体现**
证据（index.html:385，截断）：
```
case'collab-note':{const form=document.getElementById('collabNoteForm');const text=form?String((new FormData(form).get('collabNoteText'))||'').trim():'';if(!text){toast('先写批注内容');break}try{const r=awa…
```
对照 index.html:353 子任务目标明确写了 `maxlength="4000"`。批注是否也有 `maxlength`、服务端是否再校验 → **待验证**（noteForm 模板在 315 行且被截断）。

**L-2　轮询只有 `document.hidden` 一个闸**
证据（index.html:410，截断）：
```
async function boot(){initEvents();renderChrome();await navigate('home');setInterval(async()=>{if(document.hidden)return;try{let f=await get('/web/family');S.data.family=f;let s=await get('/web/sessio…
```
可见的节流条件只有「页面隐藏就跳过」。看不到的部分（间隔毫秒数、是否有「上一轮未完成则跳过」的重入锁、是否有 `clearInterval`）都在截断处 → **待验证**。可确定的次生风险方向是：每个 tick 拉 `/web/family`、`/web/session` 等全量接口，而第 45 行注释自述这页是「renderChat 全量 innerHTML 重渲架构」：
```
45: 微交互打磨：全部为循环型动画 / 过渡型效果——在 renderChat 全量 innerHTML 重渲架构下安全
```
即「高频全量取数 + 全量重渲」叠加，加上协作页自带 `btn('刷新','refresh','small')` 手动刷新（index.html:316），并发渲染竞态/重复请求的担忧成立，但「是否真的形成风暴」缺间隔与重入锁证据，**不作为结论**。

### 未决事项（一律「待验证」，不当结论用）

1. `collabChatFlow(run)`（index.html:255 起，到 316）函数体 60 余行只见到断片，goal/report/note 的每个插值点是否过 `esc` **未能逐点核验**。已确认过的点：302 `esc(r.id)`/`esc(r.goal)`、305 `esc(run.stage)`、306 `esc(报告标题)`、307 `esc(e.summary)`/`esc(e.role)`、309/310/313 `esc(run.id)` 与 `esc(recallRoles.join(','))`。
2. `noteForm`（index.html:315）模板内 `<textarea name="collabNoteText">` 是否存在预填值未转义、是否有 `maxlength` → 未读全，待验证。
3. `collabRoleCard`（index.html:253）里 `role` / `agent.status` / `agent.taskIds` 的转义情况 → 行被截断，待验证。
4. `esc(` 命中已达上限 60 条，渲染函数总数 27 处 `innerHTML` 与 60 条 `esc` 命中之间的一一对应关系**没有做完**，因此「esc 覆盖完整性」这个审核目标本身只给出部分结论，不能宣称已审完。
5. 轮询间隔值、重入锁、`navigate` 是否清定时器 → 均落在 410 行截断处，待验证。

### 建议的下一步取证（若给下一轮）

用 `readFile` 带行范围读 253–316、405–415 三段原文，即可把 H-1/M-3/L-1/L-2 的「待验证」转成定论；再 `grepFiles` 追 `kind:` 与 `rm.color` 的赋值处，判定 H-1/M-2 的可达性。本轮工具已收回，不做这些动作。