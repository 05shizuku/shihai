# R8 修复面复审 —— 壳批 D（Web 聊天页）+ 批 E（断供 + 凭证收口）独立复审

- 审计轮次：R8 · 独立复审（补审——两批当时由 lead 自判未走独立审）
- 审计人：独立子代理（只审不修）
- 时间：2026-12-01
- 仓库：E:\大肥鱼\shihai · 审面基线 = c473d1e（批 D）+ 0d4422e（批 E）两 diff + 盘上现态断供/web 面
- 边界声明：模型管理在途件（467a5aa / d5efb00：config.mjs credentialRef、/web/credentials 面、model-channel 超时一行）**不在审面**，只在与其相交处注明「在途件外溢观察」；工作树在审时干净（HEAD=d5efb00）。
- 判官实跑：见 §判官实录（shell 套件按口径排除在途文件 red 归属 / 六套件 / share-check+selftest）。

---

## 一、审面与核对方法

- 两 diff 全读：`git show c473d1e`（935 行：web/index.html 257 + web.mjs 263 + server.mjs +13 + web.test 352 + docs/README）、`git show 0d4422e`（960 行：responder.mjs 311 + agent-loop +49 + model-channel +27 + drill-keyloss.test 442 + drill-keyloss.md 108 + share-check 14 + allowlist +3）。
- 盘上现态精读：server.mjs（全 459 行）、web.mjs（全 445 行，含 d5efb00 增量边界识别）、agent-loop.mjs（全 300 行）、sessions.mjs（全 226 行，折叠语义）、model-channel.mjs（关键段）、config.mjs（凭证拒启文案）、tools.mjs/bus.mjs（REJECTS 与 error 形状）、service/server.mjs（cookie 名对照）、test/helpers.mjs（夹具形状）。
- 每条发现均给出 file:line 证据与触发路径；宁缺毋滥，推演类发现标注置信度。

## 二、发现清单

（逐条边审边写，见下——最终编号与计数以文末 §五 统计为准。）

计数：P0×0 · P1×1 · P2×3 · 观察级 6（§三，不占编号）。

### R8E-01 · P1 · 断供误立竿：ABORTED（超时取消/请求层失败）被判定为断供——单次慢推理超时让壳进入假断供 ≥10 分钟

- **file:line**：`shell/responder.mjs:44`（`NOT_OUTAGE_CODES` 无 `ABORTED`）+ `:291`（`isOutageWorthy`）；`shell/model-channel.mjs:36`（`IGNORE_CODES` 含 `ABORTED`）+ `:139`/`:252`（超时 abort → `code:'ABORTED'`，truth「调用被取消」）+ `:455-457`（IGNORE 族原样上抛，在 `:471` `raiseOutage` **之前**）；`shell/agent-loop.mjs:272-273`（catch 对 `isOutageWorthy` 走 `outage.failed` 立竿）；`shell/config.mjs:65`（retryableCodes 无 ABORTED——不重试直上）。
- **问题**：`ABORTED` 唯一产生路径是模型调用超时（`REQUEST_TIMEOUT_MS` 计时 `ac.abort()`）——通道层把它归 IGNORE 族（「换模型救不了」的**请求层**失败，通道活着），responder 层的 `NOT_OUTAGE_CODES` 却恰好漏了它（与 `IGNORE_CODES` 差集 = {ABORTED}）→ loop catch 对它立断供竿。
- **证据（实跑复现，2026-12-01）**：mock 通道抛 `ChannelError(…,'ABORTED')` → r1 `payload.text` = OUTAGE_FIXED_TEXT 字面 + `outage.jsonl` 记 `outage:ABORTED` 起行 + `outage-responder.json` 的 `state.open` 立竿持久化（`shouldGate()=true`）+ **`outage.json` 旗标不存在**（IGNORE 分支在 raiseOutage 之前 throw——responder 竿与旗标面失衡）+ r2 走 `OUTAGE_RULE_REPLY`（闸关，不再打模型，同伴的话被规则应答吞掉）。
- **触发与后果**：GLM 推理型长 prompt 超时是真机已发生场景（467a5aa 实测 60.1s 撞旧 60s 超时，超时一行改 120s 正为它——旁证此路径可触发）。一次慢推理超时 → 回话「服务暂时够不着」（**假断供：服务明明在**——「不假装」纪律反向破）+ responder 立竿（状态账 0600 持久、重启不清：接管面沿用 `state.open`）→ ≤10 分钟内后续来话全走规则应答（每日 3 条封顶）被吞；且 `outage.json` 旗标不立 → 「判定与行动分离」两半失衡（桥部署日只认旗标的世界里这竿对桥隐形，壳内却在吞话）；恢复要等探活拍（≥10 分钟）后的下一句真实来话。
- **修法**：`NOT_OUTAGE_CODES` 并入 `'ABORTED'`（一行）；drill-keyloss.test 补「ABORTED 不立竿」钉；drill-keyloss.md §0 判定口径补 ABORTED 归位说明。
- **置信度**：高（静态链闭合 + 实跑复现）。

### R8D-01 · P2 · 「账读不出」真话页在浏览器半边断链：unreadable banner 不可达，页面无声停留旧态

- **file:line**：`shell/web.mjs:337`/`:346`（服务侧形状 `ok:false` + `unreadable:true`，bad=-1）+ `shell/web/index.html:280`（`if (!data || !data.ok) return;`）vs `:221`（renderFlow 的 unreadable banner 永不可达）。
- **问题**：readBookFile 读不出时返回 `{rows:[], bad:-1}`（web.mjs:188 注释自称「〇-B L60 家族：显示面如实打『读不出』」）——服务侧真话形状齐全；页面 loadSession 在 `ok:false` 时提前 return，`renderFlow`（含 banner 分支）永远不执行。
- **证据（实跑）**：账位同名目录占位 → `GET /web/session` 返回 `status=200 ok=false unreadable=true bad=-1`——服务侧按设计出真话；页面侧行为静态闭环（ok:false → return → banner 不可达）。
- **触发与后果**：账文件被锁/权限事故（Windows AV、备份占用、ACL）→ 同伴聊天页无任何提示，停留旧内容或空流——「文件在但读不出是事故，必须响」（〇-B L60）在 GUI 半边断响；旧内容继续显示恰好构成「假装没看见」。
- **修法**：loadSession 对 `data.unreadable` 放行渲染（`renderHeader(data)` + `renderFlow([], data)`——banner 分支已写好），非 unreadable 的 `ok:false` 才静默。
- **置信度**：高。

### R8E-02 · P2 · OUTAGE_FIXED_TEXT 嵌入 ChannelError.message：内部诊断串 + 施工记号进账/回话/显示面，固定真话单轮三现

- **file:line**：`shell/model-channel.mjs:472-473`（message 嵌入字面 + 「R6 壳批 E」记号）+ `shell/agent-loop.mjs:266-267`（catch 把 err.message 截 200 记 system/note 行）+ `:293`（回话 note 同串再拼 ruleNote）+ `shell/web/index.html:310`（sendFlow 把 `json.note` 直显进对话流）。
- **问题**：全链失败 message = 「模型调用失败（链上无活通道）：最后失败 AUTH：<上游 error.message 截140>——断供成立：壳走规则应答（服务暂时够不着。……），恢复后补告（R6 壳批 E）。」——同伴显示面出现内部工程语言（「链上无活通道」「断供成立」「R6 壳批 E」施工记号）；同一字面在单轮内三处重复（note 行、rule-responder assistant 行、响应 payload）。
- **触发与后果**：每次断供（真实或 R8E-01 的误立）后，web 页 sys 行 + 她的 bubble（固定真话）+ 账内 note 行同屏三现字面；message 全长超 200 时字面被截半（note 行 `.slice(0, 200)`）；ruleNote 再拼「；已回固定真话（断供字面，R6 壳批 E）。」继续加长。
- **修法**：ChannelError.message 回归纯诊断语义（去字面嵌入——「已回固定真话」的说明由 loop 的 ruleNote 承担即可）；web 页 sendFlow 的 note 直显择要（如只取 `这一轮没回上（${code}）` 头段）。
- **置信度**：高（行为确定；drill②/agent-loop.test 现行断言侧面印证 note 行含全串）。

### R8E-03 · P2 · 恢复补告的账序与文本序相反：显示面补告同屏两现

- **file:line**：`shell/agent-loop.mjs:236-248`（assistant 行先落账 `:237-242`，`outage.recovered({sid})` `:246-247` 才把补告 note 行 append 进账、同时把 notice 拼进回话文本头）。
- **问题**：账序 = user → assistant(纯回话) → system/note(「断供恢复补告（已随回话送达）：断供 X 分钟…」)；回话文本 = 补告 + "\n" + 回话。web 页按账序重放：先渲染 bubble（文本头已含补告），随后又渲染 sys 行补告记录——同一补告同屏两现，且账上补告行排在回话之后，与「补告随回话送达」的叙事相反。
- **触发与后果**：每次真实恢复轮（drill⑤ 场景）在 web 页补告两现；账序与验收叙事（十四⑥③「随第一轮回话送达」）不一致。
- **修法**：`recovered` 的 append 挪到 assistant 行落账之前（先补告行后回话行），或补告记录行不再重复全文（只记「补告已随本轮回话送达」）。
- **置信度**：高（静态可证；现行测试只断言 payload 文本未断言账序——测试面缺口，见 §五）。

## 三、任务点名场景核对结论（观察级，不占编号）

1. **批 D 显示面纪律（重点 1）——落对**：对话流渲染 user/assistant 原文（index.html 全部走 `textContent`——免注入同族）；工具行只投影动作与结果（web.mjs:211-214，receipt.note/args 不出投影集；web.test 钉「工具入参与回执正文不进显示面」）；页面不包裹不剥（壳内无第二套包裹/剥标签文案）；system 行逐字回放。与「同伴仪表盘不包裹」边界同族自洽。note 行的内容质量问题另记 R8E-02。
2. **批 D 会话账回放 vs 折叠遮蔽（重点 2）——回放把被折叠的行也放出来（刻意设计）**：web.mjs readBookFile 直读盘全量 + projectRow，无 coversAt 处理；sessions.mjs:147-157 deriveRows 的遮蔽只作用于模型上下文（deriveRows 消费方），显示面=全史回放（头注「盘上是唯一事实」自洽）；折叠摘要行照回放（「早先的对话已折叠，摘要：…」）。显示面与遮蔽解耦不构成缺陷——账不撒谎；注明这是设计选择而非遗漏。
3. **批 E 断供三分支状态机（重点 3）——主链落对，缝隙一条（观察级）**：灯票 OUTAGE_HELD 不回不记 ✓（drill⑧；held 的 reply 无 sid/usage 字段——非契约字段，无消费方）；规则应答每日 ≤3 随 `outage-responder.json` 持久、重启不重置、本地日界 rollDay ✓（drill②/⑥）；恢复补告随第一轮回话 ✓（drill⑤）。状态遗漏核对：**断供中重启**——接管续竿正确（`state.open` 沿用 / 缺则从旗标重立、recorded 跨重启累计、探活计时归零）；**恢复瞬间并发来话**——探活轮 await 期间到达的第二事件走 respond 快路（扣限额、进账、recorded+1 进补告 N——补告覆盖它 ✓；`lastProbeAt` 拍内挡住无双探活）；缝隙=跨册场景：与探活轮不同册的并发来话收到「等恢复了补告你」承诺，其册无显式补告行（验收口径「随第一轮回话送达」只单点，跨册靠「逐句补上」承接，手册 §6 自洽——记录备查）。
4. **批 E 凭证三态演练零泄漏（重点 4）——过**：三态拒启文案全在（config.mjs:166-168/:175/:178/:261-262），message 只含层位+文件名+键名（describe 语义，零值）；drill① 对错误信息与 shell.log 全扫 TEST_ 形值/sk-/Bearer 形 0 命中；TEST_ 夹具值与真形值边界清晰（helpers.mjs 全 TEST_ 形；drill-keyloss.md「一切样值皆为 TEST_ 形假值」）；401 清凭与 402 不清凭分野正确（drill②/④）。
5. **web 鉴权（重点 5）——专钉落对；写口无闸为批 A 既有设计（记录备查）**：?token= 验签 → Set-Cookie 派发（web.mjs:309-311，HttpOnly + SameSite=Strict + Path=/）→ cookie 或 X-Shihai-Token 头双路过闸（:280-285，常数时间比较）；**`shihai_shell_token`（web.mjs:82）与 `shihai_token`（service/server.mjs:497/:512）不同名专钉确认**——cookie 不隔离端口，同主机 12741/12742 同名会互踩，现名互踏不成立；头名同名但两服务 token 值域独立、各自验签。写口 POST /chat 无鉴权（server.mjs:7-9 头注「壳 HTTP 面无 token」+ loopback-only 声明）——批 A 既有，批 D 零改动未扩大（本机任意进程可 POST /chat 以 origin=companion 入册——威胁模型声明范围内）。读口有闸/写口无闸的纵深倒挂属批 A 设计取舍，非批 D 引入。
6. **跨批一致性（重点 6）——零漂移**：会话账行形状（respond 的 user 行 event 五字段逐字同 loop:155；rule-responder 行 channel 标注来路；append+fsync 同族）；事件对象 v:1（/chat 合成七字段过 validateEvent 值域）；REJECTS 形状零触碰（tools.mjs:27/:45 未动，web 工具行只投影 name/ok/code，REJECTS note 不进显示面）；旗标恢复形状 `{recoveredAt,lastSince,lastCode}` server（server.mjs:141）与 responder 代收（responder.mjs:273）幂等双写同形；outage.jsonl 行形状与手册 §0.3 一致。
7. **文档/口径漂移（2 条）**：① drill-keyloss.md §2「失败码是 TRANSPORT/TIMEOUT/SERVER 族」——TIMEOUT 实为不可达码（model-channel.mjs:140 `signal?.aborted ? 'TIMEOUT' : 'TRANSPORT'` 的第二分支被 :139 先行拦截；callOpenAi 无 TIMEOUT 分支），断网实际归 TRANSPORT（同族语义行为一致，仅手册漂移；批 A 既有，批 E 手册引用之）。② drill 手册 §4 三态表少列第四态「凭证结构不对（缺 channels 对象）」（config.mjs:178 也有真话拒启）。
8. **其他备查（3 条）**：③ `/web/session?sid=` 可读任意册（含 qq-private-*，无场校验）——被 web-token 闸挡（token 持有者=本机维护者，与直接读盘同权），投影纪律在任意 sid 下一一致。④ starUrl 携带服务 token 进 /web/session 响应——照 /ui?token= 先例，仅达已过闸页面；服务 token 与 web token 值域独立。⑤ web-token 即长期会话凭据本身（cookie 值=token 原值、无过期、删文件即轮换）——service-token 同款语义（先例口径）。

## 四、判官实录（2026-12-01，只读实跑）

- **shell 套件分文件**（node --test 逐文件，16 文件 117 项）：批 DE 审面文件全绿——web 10/10、drill-keyloss 7/7（批 E 三件套钉全过）、agent-loop 8/8（含批 E 字面化钉）、model-channel 9/9、sessions 8/8、tools 6/6、transport 12/12、urge 7/7、e2e 5/5、bus 4/4、config 7/7、estimate 4/4、body-host 12/12、drill-deploy 4/4。**红 3 条全部落在模型管理在途件**：dsh-credentials.test.mjs fail=2（「yaml 只读钉：解析器源码零写 API」「sanitize 钉：credentialRef 空串拒启」）、models-admin.test.mjs fail=1（「改通道钉：改 model 不动凭证形状」）——**归属模型管理施工中，不记批 DE 账**（红因全在 credentialRef/yaml refs 面，与批 D 基面/批 E 断供面无交）。
- **五套件零回归**：remember 351/351 · bridge 122/122 · body 112/112 · reach 54/54 · service 11/11（与批 D 判官基线逐数一致）。
- **share-check**：主跑 exit 0（七查全过）；selftest 21/21 全过（含批 E 双新断言「④-抓到壳凭证 credentials.json」「⑥-壳凭证密钥形值被扫红」）。
- 考卷双门与冒烟不在本次判官口径（任务书：shell 分文件 / 六套件 / share-check）。
- 审计专用实跑验证（脚本在工作区 D:\work\测试\_audit_verify.mjs，不进仓）：A——mock ABORTED → 固定真话 + outage.jsonl 起行 + state.open 立竿 + 旗标不立 + 第二轮规则应答吞话（R8E-01 复现）；B——账位目录占位 → `/web/session` 返回 `ok:false unreadable:true bad:-1`（R8D-01 服务侧形状复现）。

## 五、统计

- **分级计数**：P0=0 · P1=1（R8E-01）· P2=3（R8D-01、R8E-02、R8E-03）· 观察级=6（§三.3 跨册补告单点 + §三.7 两条文档漂移 + §三.8 三条备查）。
- **三分类统计**：
  - 代码缺陷（有修法可落）：4 —— R8E-01（P1）+ R8D-01 / R8E-02 / R8E-03（P2）
  - 测试面缺口：2 —— 「ABORTED 不立竿」无钉（随 R8E-01 落钉）、「补告账序」无钉（随 R8E-03 落钉）
  - 文档/口径漂移：2 —— drill 手册 TIMEOUT 族、三态表缺第四态
  - （设计面记录，不需要动刀：5 —— 折叠全量回放、/chat 无闸、sid 跨册、starUrl、web-token 长期凭据语义）
- **批次归属**：批 D 账 1 条（R8D-01 P2）；批 E 账 3 条（R8E-01 P1 + R8E-02/R8E-03 P2）；模型管理在途件账 0 条（3 红与在途增量均归属施工中，仅相交处注记）。

## 六、在途件边界注记（审面纪律留痕）

- 实测环境与前骨架注记的两处对表：现态 HEAD=d5efb00（656a99a 之上叠 467a5aa 超时一行 + d5efb00 密钥区），**工作树在审时有在途施工改动**（M：config.mjs / server.mjs / web.mjs / web/index.html；未跟踪：shell/lib/、models-admin.mjs、test/models-admin.test.mjs、test/dsh-credentials.test.mjs）——前骨架「工作树在审时干净」按本审实测修正；server.mjs 实测 477 行、web.mjs 实测 469 行（骨架记 459/445 为 diff 版行数）。
- 边界核对结论：批 D 基础面（页面托管/册尾回放/投影/token 闸/聊天页逻辑）在现态与 c473d1e diff 逐行一致，无施工外溢混入批 D 基面；web.mjs 现态增量全部在 /web/credentials 密钥区（模型管理面，避开）；server.mjs 现态增量全部为 models-admin 挂载（避开）；model-channel.mjs:35 超时一行（120s）为 467a5aa 在途件（避开，仅在 R8E-01 触发面引用其存在与真机记录）。

