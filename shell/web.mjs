/**
 * shell/web.mjs —— Web 聊天页路由挂载（R6 壳批 D，施工稿 §3.2「Web 聊天页」行 / §五批 D）。
 *
 * 职责（批 D 三件的服务侧两件）：
 *   · 页面托管：GET / 与 /web 托管 shell/web/index.html（单文件原生 JS 零依赖零构建）。
 *     鉴权形状照识海服务 /ui 先例（service/server.mjs 同款）：?token= 验签 → 派发会话 cookie
 *     → 出页面；无 token / 错 token → 401 真话页。token 文件 = <shellDir>/web-token.json
 *     （0600；首启生成、重启复用、删掉即轮换——service-token.json 同款语义）。
 *   · 册尾回放：GET /web/session 读会话账尾部（**每次直接读盘**——刷新不失史钉的根：
 *     盘上是唯一事实，重启/别处追写的行照样回放；坏行计数如实返回，不假装没看见）。
 *
 * 鉴权细节（照先例 + 一处刻意不同）：
 *   · cookie 名 = `shihai_shell_token`，**与服务侧 `shihai_token` 刻意不同名**——cookie 不隔离
 *     端口（RFC 6265），同主机 12741/12742 同名 cookie 会互相踩（谁后派发谁顶掉谁）。
 *   · 数据面认 X-Shihai-Token 头或本壳 cookie；页面认 URL token（与服务 /ui 同形）。
 *     鉴权组件（web-token）建不出 → 503 fail-closed（页面与数据面都拒，壳其余路由照役——
 *     QQ 回话不陪葬；服务侧同族语义：鉴权组件不可用 → 503 拒绝服务）。
 *   · tokenMatches = service/server.mjs 同款常数时间比较（复制不 import——壳不背服务模块图，
 *     config.mjs 家目录解析同款先例）。
 *
 * 显示面纪律（核对结论，§0.8 / P0② 契约 6 / philosophy）：
 *   · 聊天页是**她的对话面**（同伴在页上说话，她在账上应话）；包裹（trust 护甲）是模型上下文
 *     出口的护甲（§0.8：包裹在回执 note 里原样进上下文），受众是模型不是同伴——设置页/星图
 *     「同伴仪表盘不包裹」的既定边界延到聊天页：**对话流渲染 user/assistant 原文（包裹本就
 *     不在她的话里），工具行只显示动作与结果状态、不展开回执 note（包裹不进同伴显示面）**。
 *   · 页面不包裹、不剥任何文本（壳内不写第二套包裹/剥标签文案——§0.8 红线；本模块只投影
 *     字段集，不改一字）。system 行（打断收尾/折叠摘要/没回上的真话）逐字回放——真话面。
 *
 * 配置键消费点清单（R6A-001/002 纪律：键落地当天列全）：
 *   · companionName → 本文件（读 <shellDir>/config.json 原文；页面显示同伴名的唯一消费点，
 *     壳核心不消费——sanitizeConfig 不认它属预期，describe 语义只报有/缺）。缺省空 = 页面
 *     回落通用称呼「同伴」。无真昵称进仓（隐私随仓公开，配置驱动）。
 *
 * 路由增量（批 A/C 件的追加挂载位在 server.mjs，本文件承载全部新逻辑）：
 *   GET /            页面托管（?token= 验签 + cookie 派发）
 *   GET /web         同上（§3.2 路由表「静态 /（聊天页）」行 + /web 别名）
 *   GET /web/session 册尾回放（?sid= 可选、?tail= 可选；cookie 或 X-Shihai-Token 头）
 *   GET /web/credentials  模型密钥状态（R8 壳批 D 延伸）：每通道一行 describe（配了/缺）——**零值**，
 *                         响应里没有任何 key 字段（页面据此渲染「模型密钥」折叠面板）
 *   POST /web/credentials 模型密钥保存（同上增量）：{channel, apiKey} → 校验 → credentials.set()
 *                         → 重读现文件→merge→atomicWriteJson(0600) + 内存热生效（见下「热生效」）
 *
 * 热生效（R8 壳批 D 延伸的核对结论，不是猜的）：
 *   model-channel.mjs:370 `attemptWithRetry` **每次调用都现取** `credentials.channels[ch.credential]`，
 *   snapshot() 同族；凭证对象由 createChannel 闭包持有同一引用、壳生命周期内不换对象。所以
 *   credentials.set() 落盘后同步更新内存里的 channels[k]，**下一次模型调用即用新值**——不需要重建
 *   通道、不需要重启壳。页面文案因此是「已保存（热生效）」；响应里的 hot/restartRequired 两字段是
 *   页面文案的唯一事实源（服务端哪天换成需要重建通道的形态，页面跟着改一个字即可，不撒谎）。
 *   分支说明（为何不选另一种）：401 清凭（credentials.clear）已经把「内存与盘同改」立成先例，
 *   set() 沿同一形状最小；重建 channel 会丢熔断/冷却状态（breakerUntil、active），代价更大。
 *
 * 隐私纪律（本增量新增的三条，与 §0.6 同族）：
 *   · 页面不回显：GET 只出 describe（配了/缺）+ 通道名/凭证键名（都是 config 里的键名，不是值）；
 *     页面把输入框一律 password 型、autocomplete=off，保存成功即清空 DOM 里的值。
 *   · 日志零值：只记「通道 X 已更新（describe：配了）」；长度/形状校验的报错只报长度档位，不带值。
 *   · 写面校验：channel 必须在 config.channels 点名的凭证集内（不认识的键不写——不替人凭空造凭证）；
 *     apiKey 必须是非空字符串且 ≤ CRED_KEY_MAX（512）。
 *
 * 星图入口：/web/session 响应带 starUrl（<serviceUrl>/ui?token=<服务token>——/ui?token= 先例
 * 原样；服务 token 只在已过本壳闸的 loopback 页面上流转，服务不在/无 token 时回落裸 /ui，
 * 由服务侧 401 页面告诉来访者带 token）。模型凭证零泄漏不受影响（那才是 §0.6 的对象）。
 *
 * R8 壳模型管理增量（credentialRef 机制的范围 B 配套，落点 shell/models-admin.mjs 承载新路由）：
 *   · mountWeb 返回值追加 authed（纯增量，不破坏旧形状）——models-admin 复用**同一条** web-token
 *     闸（单实现纪律：鉴权组件不复制第二份）。
 *   · credentialRows 行追加 credentialRef 字段（形状，不是值）——页面与 /web/channels 据此标「凭证来源」。
 *   · POST /web/credentials 对 credentialRef 通道 → **409**：yaml（.credentials.yaml）只读永不写，
 *     ref 优先级下本地 key 会被遮蔽；换 key = DSH 侧轮换（壳下一拍即用，mtime 热跟）——真话拒绝，
 *     不假装存上了。
 *
 * R9 模型通道配置面（A线增量，docs/模型通道配置面-施工稿.md §2.3——key 条目 alias 人话层）：
 *   · GET /web/credentials 行追加 alias 字段（config.json 通道行的人话名，models-admin 写面）——
 *     页面显示 alias 优先于凭证键名。盘读合并：sanitizeConfig（config.mjs）不认得 alias，重启后
 *     内存通道对象不带它——这里每次现读盘上 config.json（companionName 同款口径，盘上是唯一事实）。
 *   · credentialRef 通道在页上标「同源：.credentials.yaml」+ DSH 侧轮换指路（§2.2 v1 口径；
 *     写面 409 拦截照旧——yaml 只读永不写，页面渲染层只是把既有真话说得更醒目）。
 *
 * R9 A线续作（2026-12-02，第三实例接力补完——M0-3 换 key 即测试 + M0-5 审计一行）：
 *   · POST /web/credentials 保存成功后**自动对该通道发一个最小请求**（max_tokens 8，shell/lib/
 *     channel-test.mjs minChannelTest 单实现——models-admin 的 test 路由与 M0-3 同一条实现）：
 *     通 → 回执 test.ok=true（●绿）；败 → **自动回滚**（旧值在 = credentials.set 恢复旧值，回执
 *     ok:false + rolledBack + 人话原因；原来没配 = 无旧值可回滚，保留新值 + 真话说明——回滚到
 *     「缺」只会更糟）；形状不可测（缺 baseURL，测试面不做缺省端点猜想）→ 保留 + 真话「验证留给
 *     下一轮调用」。测试结果进共享 healthCache（server.mjs 建一份传两个 mount——仪表盘徽章即见）。
 *   · M0-5 审计一行：换 key 记 {action:'key', channel:凭证键, from:旧describe, to:新describe}
 *     ——**记 describe 档位（配了/缺），绝不记值**（零值纪律：审计文件零密钥）；回滚另记
 *     {action:'key.rollback'}。审计写失败出真话不炸操作（channel-test.mjs appendAudit 记因）。
 *
 * R9 壳批 D-1/D-2 增量（docs/壳聊天页与配置面-施工稿.md §2.1/§2.2/§4 D-1+D-2 行）：
 *   GET /web/body    身体面板数据面（D-2）：服务端代理识海服务 GET /dsh-body/status——serviceUrl
 *                    +token **服务端注入**，页面零密钥（照 /web/session 的代理先例形状；token 只在
 *                    已过本壳闸的 loopback 请求里流转，与 starUrl 同纪律）。服务 200 → 原样转交
 *                    （零改写：readings/heartbeat/v2 全透传，不在壳侧派生任何新语义量——死水/包络/
 *                    悬置判定都在页面观察面做，service/server.mjs buildBodyStatus 同款口径）；
 *                    服务 401（token 被拒）→ 502 人话；服务不在/超时 → 502 人话；服务侧其余
 *                    4xx/5xx 原码转交（真话不过代理的嘴改写）。壳对身体目录零触碰（D0-4 只读钉：
 *                    本路由只发一个 GET，不读不写任何 .dsh-body 文件——state.json 归服务读）。
 *   GET /web/books   册列表（D-1 顶栏「册名点击展开册列表」的最小版；§2.4 全量版在 D-4）：读
 *                    <shellDir>/sessions/*.jsonl **全家族**（R11 换轴后：QQ 对话册经 /hook/qq
 *                    住在壳里=壳原生会话账，不再按家族过滤），每册给
 *                    sid/title（首句截断）/total/bad/lastAt——新册按钮切走的册从这里切回来，
 *                    不 stranded。default 字段 = 聊天页默认册（sidFor({channel:'web',scene})）。
 *   /web/session 响应追加 garbled 字段（D-1 乱码诚实提示）：册尾（本次回放的尾窗行）里「乱码行」
 *                    计数——判定=文本含 U+FFFD 或连续 ?（≥3 个，半角；单问号是正常标点不冤枉）。
 *                    工具测试残留之类原样在账（不删不遮，账不撒谎），页面据此挂「册尾有 N 行乱码」提示。
 *   新册调用面：/chat 的 book 字段在 server.mjs 追加段（channel=`web-<book>` → sidFor 派生
 *                    `web-<book>-private-companion`）——本文件不重复实现，只在 /web/books 的
 *                    default 字段与页面 sid 镜像里保持同一拼法（sessions.mjs sidFor 唯一事实源）。
 *
 * R9 D-3 第二步增量（2026-12-02，OS 规则编辑器页面 UI——写路由已在役：GET/POST /os/rules 于
 * 12741 生产实测通过；本批只做壳代理与页面，服务侧零改动）：
 *   GET  /web/os/rules    身体面板同族服务代理（照 /web/body 先例形状）：→ 服务 GET /os/rules。
 *                    服务 200 → 原样转交（零改写：{v:1,ok,rules,bad} 全透传——append-only 账本行
 *                    原样，含被顶替旧行与休眠行；bad 坏行真话）；401（token 被拒）→ 502 人话；
 *                    服务不在/超时 → 502 固定人话；服务侧其余 4xx/5xx 原码转交。
 *   POST /web/os/rules    → 服务 POST /os/rules：**body 原样转交，壳侧零校验**——schema 在服务侧
 *                    （kind 六枚举/scene 白名单/rule ≤500/source 服务端写死，全部 12741 裁定）；
 *                    400 真话原码过代理的嘴（壳不改写不吞）；超上限体被 readBody 掐成空体 →
 *                    服务 400 人话（内存不泡超长体，形状裁定权仍在服务）。成功回执 {ok:true,id} 原样。
 *   GET  /web/os/preview  → 服务 GET /sections?audience=private&os=1（§4.2 接口唯一：编译器住
 *                    服务侧，壳内零编译逻辑）：os.text/used/dropped 原样透传，页面渲染「查看当前
 *                    编译」折叠——面板提交成功后自动刷新预览（新规则可见）。
 *   · 零密钥钉照家族：token 只在已过本壳闸的 loopback 请求里由服务端注入（x-shihai-token 头），
 *     页面与响应零 token；401/网络失败的人话零值（不记 token 不漏堆栈）。壳对 os-rules.jsonl
 *     零触碰（D0-4 只读钉同族：本路由只给服务发 GET/POST，不读不写任何规则文件——账归服务）。
 *
 * R9 D-4 增量（2026-12-02，册删除安全族 + 导出 TXT + 册搜索——D0-10 全条落壳）：
 *   GET  /web/export?sid=   导出 TXT（判官件①）：读该册会话账全文 → 纯文本一行账行 =
 *                    `[HH:MM] 谁：内容`（本地时；user 行带 from、缺省 user；assistant 原文；
 *                    system 行 text||summary；**工具行只 name+ok——回执/args 不进导出面**）。
 *                    多行文本压一行（换行可见化成「 ⏎ 」——一行账行 = 一行 TXT，「行数对」的
 *                    对账口径；正文无标题行，册名在文件名里）。响应头 content-type
 *                    text/plain + content-disposition attachment（RFC 5987 filename*=
 *                    UTF-8'' 百分号编码 + ASCII 兜底 filename）。鉴权同款（闸/401/503）；
 *                    册不在盘上 404 人话。
 *   GET  /web/books?q=    册搜索（判官件②）：q 非空 → 逐册逐行扫 text（user/assistant 的
 *                    text、system 的 text||summary；tool 无 text 不扫）的 includes，
 *                    大小写不敏感 → 每册行追加 hits（命中**行数**；无 q 时 hits=0 字段仍在
 *                    ——形状稳定）。行另追加 firstAt（确认弹窗的时间范围起点）与 test
 *                    （books-meta.json 的测试标记）。页面过滤显示在页侧做（hits>0 才显）。
 *   POST /web/books/delete  册删除安全族（判官件③，D0-10）：{sid} → **软删除**——
 *                    sessions/<sid>.jsonl 移入 sessions/.trash/（renameSync；.trash 不存在
 *                    则建；撞名加 .1/.2 序号——不覆盖已躺 trash 的历史），→ 审计一行
 *                   （audit.jsonl：action='book.delete'，记 sid+行数+去向文件名，**零内容**）
 *                    → 回执 {ok, sid, lines, trash}。**两个不可删**（服务端 400 人话）：
 *                    ① sid=当前活跃册——server.mjs 没有 currentSid 概念（核对结论：壳侧唯一
 *                    可判的「活跃」= 聊天页默认册 defaultSid()=sidFor({channel:'web',scene})，
 *                    即本比较对象）；② 该册有未消费挂起——灯文件在（cfg.urgeStatePath）且
 *                    parseUrge 接（urge-hook 同款参数）且票不在 urge-consumed.json = 挂起在，
 *                    落点册按 urge-hook.resolveScene 同款解析（最新 qq-private 册 → 兜底
 *                    private:companion，channel=qq——proactive.mjs 合成事件的通道）；**无挂起
 *                    面（urgeStatePath 未配置/灯文件不在）→ 跳过此检查并记档**（审计行
 *                    urgeCheck='skipped' + 日志一行真话）。册不存在 404 人话。
 *   （GET /web/books 顺手）30 天自动真删：进列表前扫 .trash（含 export/ 子目录），mtime 超
 *                    30 天的删掉，每件记审计行 {action:'book.trash.purge', file, ttlDays}。
 *   POST /web/books/mark    测试册标记（判官件④）：{sid, test:true|false} → 元数据落
 *                    sessions/books-meta.json（{<sid>:{test:true,markedAt}}；false = 摘标记
 *                    ——删键）。标 true 要求那册在盘上（404 人话）；摘标记永远允许（顺手清残）。
 *                    meta 读写与导出 TXT 落盘都经 lib/bookshelf.mjs（D-4 新写面独立成件——
 *                    web.mjs「无裸文件写 + 唯一 atomicWriteJson 调用 = web-token」照旧成立）。
 *   POST /web/books/purge-test  测试册一键清：{export:bool} → 批量软删所有 test 标记且在盘上
 *                    的册（export=true 时先逐册走导出逻辑把 TXT 落 sessions/.trash/export/，
 *                    回执只带文件名与行数——**正文不进回执不进日志**）；两个不可删闸在这里
 *                    不 400 而是跳过并进回执 skipped（安全闸批量面不炸整批）；每册审计一行
 *                    （via='purge-test'）+ 一行汇总 {action:'book.purge-test', count}。
 *                    没有标记册 = 无事可做（ok:true, purged:[]，不写审计——没发生的不记账）。
 *   隐私钉（本批四件的公共纪律）：导出/删除的全部正文只活在两处——HTTP 响应体与
 *                    sessions/.trash/（运行时数据，不进仓）；日志与审计只有 sid、行数、
 *                    文件名、动作，零正文零回执（§0.6 家族）。
 *
 * R11 增量（2026-12-02，壳聊天页 D-5 + §2.5 两只读页 + §2.6④ 撤回——docs/壳聊天页与配置面-施工稿.md）：
 *   POST /web/photo        发图落盘（D-5③）：字节读入（上限 8MB）→ 魔数认格式（png/jpg/gif/webp，
 *                    不信扩展名）→ bookshelf.savePhoto 落 <shellDir>/photos/（运行时数据不进仓；
 *                    文件名全生成制——用户原始文件名零落盘零日志）→ 回执 [图:photos/<file>] 占位。
 *                    **图片本体零字节进模型载荷**（占位是纯文本，随 /chat 的 text 走——D-5 验收钉）。
 *   GET  /web/urge     urge 灯只读页（§2.5）：parseUrge 单实现裁决 + urge-consumed 今日计数；
 *                    零写入（D0-4 只读钉）；零密钥（不回显 urge token 与她的 hint 文案）。
 *   GET  /web/bridge   桥状态只读页（§2.5）：代理服务 /dsh-qq-bridge/status（/web/body 同族先例）；
 *                    过渡期服务侧 503 真话原样转交——换跑道后此页自动活。
 *   POST /web/session/withdraw  撤回自己刚发的（§2.6④ 服务半边）：只许撤当前册最后一条 user 行；
 *                    system/withdraw 追记（append-only，被撤行原样在账），GET /web/session 回放
 *                    投影隐藏（撤回投影，撤回真话行照常回放）；「删 DOM」在前端。重发 v1.5。
 *   停止生成 v1（§2.6②）在前端：AbortController 断 fetch——停止等待 ≠ 杀死她（在途轮照常落账），
 *                    服务端形状零变化。
 *   R10A-13 顺手收口：GET /web/books 的 30 天清扫加进程内互斥旗（并发双跑双审计窗收口）。
 *   新写面（photos/ 落盘 + withdraw 系统行）全在 lib/bookshelf.mjs——web.mjs「零裸文件写」钉照旧。
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { atomicWriteJson, readJsonSafe } from '../dsh-remember/lib/store.js'
import { sidFor } from './sessions.mjs'
import { minChannelTest, appendAudit } from './lib/channel-test.mjs' // R9 A线续作：M0-3 换 key 即测试 + M0-5 审计（单实现）
import { BUDGET_DEFAULTS } from './budget.mjs'
import { parseUrge } from '../dsh-reach/lib/reach.js' // R9 D-4：挂起闸认灯（urge-hook 同一裁决器，单实现不复制）
import { URGE_FRESH_MS } from './urge-hook.mjs' // R9 D-4：灯保鲜窗（urge-hook 单一事实源）
import { readBooksMeta, writeBooksMeta, writeExportTxt, savePhoto, appendWithdrawRow, sweepPhotos, sweepLooks, sweepSpill, bumpBalance, readGroupNames as readGroupNamesStore, updateGroupName } from './lib/bookshelf.mjs' // R9 D-4 册架件 + R11 D-5 发图落盘/§2.6④ 撤回系统行/photos TTL/批 F 加饭写面+looks/spill TTL（新写面独立成件——web.mjs 零写调用形状照旧，见该件头注）

/** 聊天页的场（§0.3 受众显式传参；§五批 D 钉「受众显式」）：同伴白名单场——页上说话的是同伴。 */
export const WEB_SCENE = 'private:companion'

const COOKIE_NAME = 'shihai_shell_token'
const TOKEN_FILE = 'web-token.json'
const DEFAULT_TAIL = 200
const MAX_TAIL = 500
const TITLE_MAX = 24
/** 模型密钥写入的长度上限（R8 壳批 D 延伸）：512 字符——真 key 远短于此，超长一律当坏形状拒。 */
const CRED_KEY_MAX = 512
/** 凭证写面的请求体上限（两个短字段；超出即拒，不读进内存里泡着）。 */
const CRED_BODY_MAX = 4096
/** R9 D-4：trash 保鲜期（30 天自动真删的阈值——软删除不是终点，也不是转眼就没）。 */
const TRASH_TTL_MS = 30 * 24 * 60 * 60 * 1000

function sendJson(res, code, obj) {
  try {
    res.statusCode = code
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify(obj ?? null))
  } catch {
    /* 连接断了就算了 */
  }
}

function sendHtml(res, code, html, extraHeaders = {}) {
  try {
    res.statusCode = code
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v)
    res.end(html)
  } catch {
    /* 连接断了就算了 */
  }
}

/** 常数时间 token 比较（service/server.mjs tokenMatches 同款复制——壳不背服务模块图）。 */
function tokenMatches(presented, token) {
  if (typeof presented !== 'string' || !presented || typeof token !== 'string' || !token) return false
  const a = Buffer.from(presented)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

function cookieValue(cookieHeader, name) {
  for (const part of String(cookieHeader ?? '').split(';')) {
    const idx = part.indexOf('=')
    if (idx > 0 && part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim())
  }
  return ''
}

/* ---------------- R11 D-5：发图上传读面与格式认读 ---------------- */

/** 发图字节上限（8MB——手机拍照直出也够；超限不读进内存）。 */
const PHOTO_MAX_BYTES = 8 * 1024 * 1024

/** 读原始字节体（R11 发图上传用；超上限返回 null——不把超限体读进内存）。 */
function readBodyRaw(req, maxBytes) {
  return new Promise((resolvePromise) => {
    const chunks = []
    let size = 0
    let done = false
    const finish = (v) => {
      if (done) return
      done = true
      resolvePromise(v)
    }
    req.on?.('data', (c) => {
      size += c.length
      if (size > maxBytes) {
        // R11R-02：超限不再 destroy 连接（客户端会收到连接重置而非 400，人话送不出）——
        // 改为摘掉 data 监听 + resume 排空剩余体，让路由把 400 人话正常送达
        req.removeAllListeners?.('data')
        req.resume?.()
        finish(null)
        return
      }
      chunks.push(c)
    })
    req.on?.('end', () => finish(Buffer.concat(chunks)))
    req.on?.('error', () => finish(null))
  })
}

/** 图片魔数认读（R11 D-5：扩展名不可信，认字节）——png / jpeg / gif / webp 四族，认不出返回 ''。 */
function imageExtOf(buf) {
  if (!buf || buf.length < 12) return ''
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png'
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg'
  const s = buf.toString('latin1')
  if (s.startsWith('GIF8')) return 'gif'
  if (s.slice(0, 4) === 'RIFF' && s.slice(8, 12) === 'WEBP') return 'webp'
  return ''
}

/**
 * 读请求体（凭证写面自用；server.mjs 的 readBody 只服务批 A 的两条路——本模块自带一份，
 * 同 tokenMatches 复制不 import 的理由：壳内模块各自闭合，不背调用方的私有件）。
 * 超上限 → 返回 ''（调用方按坏请求拒；不把超长体读进内存）。
 */
function readBody(req, maxBytes = CRED_BODY_MAX) {
  // 2026-12-07 修（评审 L2/N1）：旧实现溢出 finish('') + req.destroy()——destroy 拆 socket 连 400 都发不出、'' 让调用方误判「缺字段」。
  // 统一走 readBodyRaw（溢出 finish(null) + 摘监听排空不拆 socket）；调用方判 null（/web/subtask 据此回 413）。
  return readBodyRaw(req, maxBytes)
}

/**
 * web-token（页面会话凭据）：首启生成 <shellDir>/web-token.json（0600），之后读回；删掉即轮换。
 * 建不出/读不出 → 返回 null（鉴权组件不可用 → 页面与数据面 503 fail-closed，壳其余照役）。
 */
function loadWebToken(shellDir, log) {
  const file = join(shellDir, TOKEN_FILE)
  const existing = readJsonSafe(file, null)
  if (existing && typeof existing.token === 'string' && existing.token.trim()) return { token: existing.token, file, created: false }
  try {
    const token = randomBytes(32).toString('hex')
    atomicWriteJson(file, { token, createdAt: new Date().toISOString() }, 0o600)
    log(`Web 聊天页 token 已生成：${file}（0600；重启复用，删掉即轮换）。`)
    return { token, file, created: true }
  } catch (err) {
    log(`Web 聊天页 token 建不出（${file}）：${String(err?.message ?? err).slice(0, 120)}——页面面 503 fail-closed（壳其余照役）。`)
    return null
  }
}

/** 会话账直读（每次读盘——刷新不失史的根；坏行计数如实返回，不隔离不改账：显示面只读）。 */
function readBookFile(file) {
  if (!existsSync(file)) return { rows: [], bad: 0 }
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return { rows: [], bad: -1 } // -1 = 读不出（〇-B L60 家族：显示面如实打「读不出」，不假装空册）
  }
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1) // BOM 剥离（R1A-12 / R1B-03 家族教训收编）
  const rows = []
  let bad = 0
  for (const line of raw.split('\n')) {
    const t = line.trim()
    if (!t) continue
    try {
      const row = JSON.parse(t)
      if (row && typeof row === 'object') rows.push(row)
      else bad++
    } catch {
      bad++
    }
  }
  return { rows, bad }
}

/** 显示面投影（只挑字段不改一字；回执 note / args 不进同伴显示面——见头注显示面纪律）。 */
function projectRow(r) {
  if (r.kind === 'user') return { at: r.at, kind: 'user', text: String(r.text ?? ''), from: String(r.event?.from ?? ''), id: String(r.event?.id ?? '') }
  // R11 批 F：assistant 带 toolCalls 的**键名形状**（中间轮判定——渲染层据此跳过工具轮的复述文本；
  // args 值是记忆正文/工具入参，按显示面纪律不进投影——只留 id/name/argKeys 零内容）
  if (r.kind === 'assistant') return { at: r.at, kind: 'assistant', text: String(r.text ?? ''), ...(Array.isArray(r.toolCalls) && r.toolCalls.length ? { toolCalls: r.toolCalls.map((tc) => ({ id: String(tc.id ?? ''), name: String(tc.name ?? ''), argKeys: tc.args && typeof tc.args === 'object' ? Object.keys(tc.args) : [] })) } : {}) }
  if (r.kind === 'tool') {
    const receipt = r.receipt && typeof r.receipt === 'object' ? r.receipt : {}
    // R11 批 F：tool 行带 args 的**键名列表**（F-6 徽章展开看「调了什么形状」——参数值是
    // 记忆正文/工具入参，按显示面纪律（§0.8）不进投影；键名零内容）
    return { at: r.at, kind: 'tool', name: String(r.name ?? ''), ok: receipt.ok === true, code: String(receipt.code ?? ''), argKeys: r.args && typeof r.args === 'object' ? Object.keys(r.args) : null }
  }
  if (r.kind === 'system') return { at: r.at, kind: 'system', sub: String(r.sub ?? ''), text: String(r.text ?? ''), summary: String(r.summary ?? '') }
  return null
}

/** 册名 = 首句截断（§2.1 #5：壳聊天面用首句截断当册名——标题是 GUI 装饰，省一次模型调用）。 */
function bookTitle(rows, sid = '', groupNames = null) {
  // R11 批 F（维护者拍板「群册【QQ】群：群号、个人册名字加QQ号——更明了」+「QQ 群名也弄上」）：
  // QQ 家族册结构化命名——群册【QQ】<群名>（<群号>）（群名来自 group-names.json 缓存，OneBot
  // get_group_info 背景刷新；无群名回落【QQ】群：<群号>）；私聊册【QQ】<昵称>（<号>）（昵称取
  // 册内最新一条 QQ 递话的模式匹配——昵称会变取最新）；壳/web 册维持首行截断原样。
  const sidStr = String(sid ?? '')
  const gm = /^qq-group-(\d+)$/.exec(sidStr)
  if (gm) {
    const gid = gm[1]
    const gn = groupNames && groupNames[gid] ? String(groupNames[gid].name ?? '').trim() : ''
    return gn ? `【QQ】${gn}（${gid}）` : `【QQ】群：${gid}`
  }
  const pm = /^qq-private-(\d+)$/.exec(sidStr)
  if (pm) {
    const uid = pm[1]
    let nick = ''
    for (const r of rows) {
      if (r.kind !== 'user') continue
      const m = /^【QQ】(.+?)（\d+）说：/.exec(String(r.text ?? '').split('\n')[0])
      if (m) nick = m[1] // 昵称会变——取册内最新一条的
    }
    return nick ? `【QQ】${nick}（${uid}）` : `【QQ】私聊：${uid}`
  }
  for (const r of rows) {
    if (r.kind === 'user') {
      const firstLine = String(r.text ?? '').split('\n')[0].trim()
      return firstLine.slice(0, TITLE_MAX)
    }
  }
  return ''
}

/* ---------------- R9 壳批 D-1：乱码诚实提示（账不撒谎——只提示，不删不遮） ----------------
 * 判定（施工指令口径）：文本含 U+FFFD（替换符）或连续 ?（≥3 个半角问号；单/双问号是正常标点，
 * 不冤枉）。乱码行照常回放（不删不遮），只在响应里如实报数——页面挂「册尾有 N 行乱码」提示。
 * 计数范围 = 本次回放的尾窗行（页面「册尾」看到什么，数就说什么——不数看不见的行，不虚报）。 */
const GARBLED_Q_RE = /\?{3,}/
function isGarbledText(s) {
  const t = String(s ?? '')
  return t.includes('\uFFFD') || GARBLED_Q_RE.test(t)
}
function garbledCountOf(projectedRows) {
  let n = 0
  for (const r of projectedRows) {
    for (const v of Object.values(r)) {
      if (typeof v === 'string' && isGarbledText(v)) {
        n += 1
        break // 一行只记一次
      }
    }
  }
  return n
}

/* ---------------- R9 D-4：导出 TXT / 册搜索 / 册删除安全族 / 测试册一键清 ----------------
 * 纯函数族（格式化/文件名/守卫判定都在这里，HTTP 面只做闸与编排）。隐私钉：本区产出的
 * 正文只进 HTTP 响应体与 sessions/.trash/（运行时数据，不进仓）；日志与审计只有 sid、
 * 行数、文件名、动作——零正文零回执（§0.6 家族）。 */

/** 本地时 HH:MM（导出行的时间头；at 读不出的行如实打 --:--——不编时刻）。 */
function hhmmOf(ms) {
  const d = new Date(Number(ms))
  if (!Number.isFinite(d.getTime())) return '--:--'
  const p = (x) => String(x).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 多行文本压一行：换行可见化成「 ⏎ 」——一行账行 = 一行 TXT（行数对的对账口径）。 */
function oneLine(s) {
  return String(s ?? '').replace(/\r?\n/g, ' ⏎ ')
}

/** 行的文本面（user/assistant 的 text；system 缺 text 用 summary；tool 无 text——搜索与导出同源）。 */
function rowTextOf(r) {
  if (r.kind === 'user' || r.kind === 'assistant') return String(r.text ?? '')
  if (r.kind === 'system') return String(r.text ?? '') || String(r.summary ?? '')
  return ''
}

/**
 * 导出正文（判官件①格式）：一行账行 = 一行 TXT `[HH:MM] 谁：内容`。
 *   user 行「谁」= event.from（谁说的话如实带名），缺省 user；assistant=assistant；
 *   tool 行只 name+ok（`tool <name>：ok|fail`——回执/args 永不进导出面，显示面纪律同族）；
 *   system 行=system：text||summary。未知 kind 不猜（跳过——账里没有的形状不进导出面）。
 * 正文无标题行：册名在文件名里，行数严格等于账行数（判官「行数对」的对账口径）。
 */
function formatBookTxt(rows) {
  const out = []
  for (const r of rows) {
    const t = hhmmOf(r?.at)
    if (r?.kind === 'user') out.push(`[${t}] ${String(r?.event?.from ?? '').trim() || 'user'}：${oneLine(r?.text)}`)
    else if (r?.kind === 'assistant') out.push(`[${t}] assistant：${oneLine(r?.text)}`)
    else if (r?.kind === 'tool') out.push(`[${t}] tool ${String(r?.name ?? '')}：${r?.receipt?.ok === true ? 'ok' : 'fail'}`)
    else if (r?.kind === 'system') out.push(`[${t}] system：${oneLine(rowTextOf(r))}`)
  }
  return out.length ? `${out.join('\n')}\n` : ''
}

/** 导出文件名：册名（首句截断）或 sid 兜底 + -YYYYMMDD.txt；Windows 非法字符清洗 + 限长 60。 */
function exportFilename(title, sid, now = new Date()) {
  const p = (x) => String(x).padStart(2, '0')
  const ymd = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}`
  const base = String(title ?? '').trim() || String(sid ?? '').trim() || 'book'
  const safe = base.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 60).trim() || 'book'
  return `${safe}-${ymd}.txt`
}

/** RFC 5987 content-disposition：ASCII 兜底 filename + filename*=UTF-8'' 百分号编码。 */
function contentDispositionOf(name) {
  const ascii = String(name).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  const encoded = encodeURIComponent(String(name)).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`
}

/** 测试册标记与导出 TXT 落盘（readBooksMeta/writeBooksMeta/writeExportTxt）住 lib/bookshelf.mjs
 *  ——D-4 的两个新写面独立成件（web.mjs「无裸文件写 + 唯一 atomicWriteJson 调用 = web-token」
 *  的源码钉照旧成立，记因见该件头注）。 */

/**
 * 挂起闸（D0-10 ②，简化口径）：无挂起面（urgeStatePath 未配置 / 灯文件不在）→ 跳过并记档
 * （返回 checked:false，调用方把 why 写进审计 urgeCheck 与日志——「记档」的落点）；灯在 →
 * parseUrge（urge-hook.tick 同款参数：urgeFreshMs=URGE_FRESH_MS）→ 亮且票不在
 * urge-consumed.json = 未消费挂起在——落点册按 urge-hook.resolveScene 同款顺序解析
 * （最新 qq-private-* 册 → 兜底 private:companion），channel='qq'（proactive.mjs 合成事件的
 * 通道——挂起最终落哪册由 sidFor({channel:'qq',scene}) 裁定）。
 */
function pendingUrgeGuard({ shellDir, cfg, sid, nowMs = Date.now() }) {
  const lampPath = String(cfg?.urgeStatePath ?? '').trim()
  if (!lampPath) return { checked: false, pending: false, why: '无挂起面（urgeStatePath 未配置）' }
  if (!existsSync(lampPath)) return { checked: false, pending: false, why: '无挂起面（灯文件不在）' }
  const sig = parseUrge(readJsonSafe(lampPath, null), nowMs, { urgeFreshMs: URGE_FRESH_MS })
  if (!sig.ok) return { checked: true, pending: false, why: `灯不接（${sig.why}）` }
  const consumed = readJsonSafe(join(shellDir, 'urge-consumed.json'), null)?.tokens ?? {}
  if (consumed[sig.urge.token]) return { checked: true, pending: false, why: '灯票已消费' }
  // 落点册解析（urge-hook.resolveScene 同款顺序；读不出的账走兜底场——真话在 why 里随行）
  let scene = 'private:companion'
  try {
    const dir = join(shellDir, 'sessions')
    const cands = []
    for (const name of readdirSync(dir)) {
      if (!name.startsWith('qq-private-') || !name.endsWith('.jsonl')) continue
      const { rows } = readBookFile(join(dir, name))
      const lastAt = rows.length ? Number(rows[rows.length - 1].at) || 0 : 0
      cands.push({ sid: name.slice(0, -'.jsonl'.length), lastAt })
    }
    cands.sort((a, b) => b.lastAt - a.lastAt)
    if (cands.length && cands[0].lastAt > 0) scene = `private:${cands[0].sid.slice('qq-private-'.length)}`
  } catch { /* 兜底场照用（记因：挂起落点的解析失败不该炸删除闸的形状） */ }
  let targetSid = ''
  try {
    targetSid = sidFor({ channel: 'qq', scene })
  } catch { targetSid = '' }
  return { checked: true, pending: true, why: `灯亮且票未消费（落点册 ${targetSid || scene}）`, targetSid }
}

let sweepingTrash = false // R10A-13：并发 GET 清扫互斥旗（进程内——双跑双审计窗收口；清扫本身幂等）

/** 30 天自动真删（判官件③顺手件）：扫 .trash（含 export/ 子目录），mtime 超 TTL 的删掉，
 *  每件记审计行 {action:'book.trash.purge', file, ttlDays}（记文件名不记内容）。返回删了几件。 */
function sweepTrash(shellDir, log) {
  const dir = join(shellDir, 'sessions', '.trash')
  if (!existsSync(dir)) return 0
  const cutoff = Date.now() - TRASH_TTL_MS
  let n = 0
  const walk = (d) => {
    let entries = []
    try {
      entries = readdirSync(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const p = join(d, e.name)
      if (e.isDirectory()) {
        walk(p)
        continue
      }
      try {
        if (statSync(p).mtimeMs < cutoff) {
          rmSync(p, { force: true })
          n += 1
          if (!appendAudit(shellDir, { action: 'book.trash.purge', file: e.name, ttlDays: 30 })) {
            log(`trash 清扫：${e.name} 已真删，但审计行写失败（痕迹补在日志）。`)
          }
        }
      } catch (err) {
        log(`trash 清扫跳过 ${e.name}：${String(err?.message ?? err).slice(0, 120)}`)
      }
    }
  }
  walk(dir)
  return n
}

/** 软删除的移动步：sessions/<sid>.jsonl → sessions/.trash/<sid>.jsonl（.trash 不存在则建；
 *  撞名加 .1/.2 序号——绝不覆盖已躺 trash 的历史）。返回绝对路径。 */
function softDeleteBook(shellDir, sid) {
  const sessionsDir = join(shellDir, 'sessions')
  const trashDir = join(sessionsDir, '.trash')
  if (!existsSync(trashDir)) mkdirSync(trashDir, { recursive: true })
  const src = join(sessionsDir, `${sid}.jsonl`)
  let dest = join(trashDir, `${sid}.jsonl`)
  for (let i = 1; existsSync(dest); i++) dest = join(trashDir, `${sid}.${i}.jsonl`)
  renameSync(src, dest)
  return dest
}

const NOTOKEN_PAGE =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<title>识海 · 壳</title><p>需要令牌：在 URL 后带 <code>?token=…</code>（token 文件在 shihai-shell/web-token.json）。' +
  '本壳 loopback-only，令牌不出本机。</p>'
const AUTHDOWN_PAGE =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<title>识海 · 壳</title><p>鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）——壳其余路由照役。</p>'

/**
 * mountWeb({ shellDir, serviceToken, serviceUrl, cfg, credentials, log }) → { handle(req, res, { url, path, method }) }。
 * handle 返回 true = 本路由已应答；false = 不是批 D 的路（调用方继续走批 A 面 / 404）。
 *   · cfg / credentials（R8 壳批 D 延伸增量）：模型密钥区的两个只读来源——cfg.channels 给「哪些凭证键
 *     被点名」，credentials.describe() 给「配了/缺」、credentials.set() 落保存。缺这两个 → 密钥面
 *     503 fail-closed（页面其余部分照役），不猜、不凭空造通道。
 */
export function mountWeb({ shellDir, serviceToken = '', serviceUrl = 'http://127.0.0.1:12741', cfg = null, credentials = null, log = () => {}, fetchImpl = fetch, healthCache = null, bridgeStatus = null, budgetStatus = null, taskboardOps = null, taskRunner = null, settingsOps = null, memoryOps = null, busyOf = null, proactiveSystem = null, subtaskStore = null, subTaskRunner = null, collaborationOps = null } = {}) {
  const indexFile = join(dirname(fileURLToPath(import.meta.url)), 'web', 'index.html')
  const webToken = loadWebToken(shellDir, log)
  if (webToken) log(`Web 聊天页挂载：GET / 与 /web（token 文件 ${webToken.file}${webToken.created ? '，新生成' : '，复用'}）+ GET /web/session（册尾回放，含 garbled 乱码计数）+ GET/POST /web/credentials（模型密钥区：${credentials && cfg ? '接线' : '未接线（503 fail-closed）'}）+ GET /web/books（册列表）+ GET /web/body（身体面板服务代理，页面零密钥）+ GET/POST /web/os/rules + GET /web/os/preview（OS 规则编辑器服务代理，页面零密钥——R9 D-3 第二步）——companionName=${readJsonSafe(join(shellDir, 'config.json'), {})?.companionName ? '有' : '缺'}（describe 语义，零值）。`)

  const defaultSid = () => sidFor({ channel: 'web', scene: WEB_SCENE })

/* ---------------- R11 批 F（维护者「QQ 群名也弄上」）：群名缓存 + OneBot 背景刷新 ----------------
 * group-names.json（<shellDir>）缓存 { <gid>: { name, at } }；bookTitle 群册分支：缓存有名 →
 * 【QQ】<群名>（<群号>），无/过期 → 【QQ】群：<群号>（下次面板刷新即有名——背景刷新不阻塞路由）。
 * OneBot 凭证读桥家 config（onebotHttp/httpToken——只读，DSH 侧轮换同源）；查不到就算了不挡路由。 */
const bridgeCfg = (() => {
  const bh = String(process.env.SHIHAI_BRIDGE_HOME ?? '').trim()
  if (!bh) return null
  const cf = join(bh, 'config.json')
  if (!existsSync(cf)) return null
  return readJsonSafe(cf, null)
})()
function readGroupNames() {
  return readGroupNamesStore(shellDir)
}
async function refreshGroupName(gid) {
  try {
    if (!bridgeCfg || !bridgeCfg.onebotHttp) return
    const res = await fetch(`${String(bridgeCfg.onebotHttp).replace(/\/+$/, '')}/get_group_info`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(bridgeCfg.httpToken ? { authorization: `Bearer ${bridgeCfg.httpToken}` } : {}) },
      body: JSON.stringify({ group_id: Number(gid) }),
      signal: AbortSignal.timeout(8000),
    })
    const out = await res.json()
    const name = String(out?.data?.group_name ?? '').trim()
    if (!name) return
    updateGroupName(shellDir, gid, name)
  } catch { /* 查不到就算了——下次面板刷新再试 */ }
}
function ensureGroupNames(gids) {
  if (!bridgeCfg || !bridgeCfg.onebotHttp) return
  for (const gid of gids) {
    const e = readGroupNames()[String(gid)]
    if (e && e.name && e.at && Date.now() - Number(e.at) < 24 * 3600_000) continue // 24h 内新鲜
    refreshGroupName(String(gid)).catch(() => {})
  }
}

  /** 密钥面可用？（cfg + credentials.set 都在）；不可用 = 503 fail-closed，页面其余照役。 */
  const credFaceReady = () => Boolean(cfg && credentials && typeof credentials.set === 'function' && typeof credentials.describe === 'function')

  /**
   * 通道行（describe 语义，零值）：凭证键集**只来自 config.channels 的 credential 字段**——
   * 页上能写的键就是壳真正会用的键，不替人凭空造凭证；同键多通道只出一行（去重）。
   * R9 模型通道配置面：行追加 alias（§2.3 人话层——盘读合并，models-admin 写面；内存通道重启后
   * 不带 alias，盘上是唯一事实，companionName 同款现读口径）。
   */
  function credentialRows() {
    const aliasMap = new Map()
    const rawCfg = readJsonSafe(join(shellDir, 'config.json'), {})
    for (const c of Array.isArray(rawCfg?.channels) ? rawCfg.channels : []) {
      const al = String(c?.alias ?? '').trim()
      if (!al) continue
      const key = String(c?.credential ?? '').trim() || String(c?.name ?? '').trim()
      if (key && !aliasMap.has(key)) aliasMap.set(key, al)
    }
    const rows = []
    const seen = new Set()
    for (const ch of cfg?.channels ?? []) {
      const key = String(ch?.credential ?? '').trim() || String(ch?.name ?? '').trim()
      if (!key || seen.has(key)) continue
      seen.add(key)
      rows.push({
        credential: key,
        alias: aliasMap.get(key) ?? '', // 人话名（没有 = ''，页面回落凭证键名）
        channel: String(ch?.name ?? ''),
        api: String(ch?.api ?? ''),
        model: String(ch?.model ?? ''),
        credentialRef: String(ch?.credentialRef ?? ''), // R8 壳模型管理：形状，不是值（ref 通道写面 409 的判据）
        status: credentials.describe(key), // '配了' | '缺'——describe 语义，永不报值
        kind: credentials.channels?.[key]?.kind ?? '', // 'apiKey' | 'token' | ''（形状，不是值）
      })
    }
    return rows
  }

  /** 数据面闸（照服务先例：X-Shihai-Token 头或派发的会话 cookie；URL token 只是页面入口的形状）。 */
  function authed(req) {
    if (!webToken) return false
    const header = req.headers?.['x-shihai-token']
    const presented = (typeof header === 'string' && header) || cookieValue(req.headers?.cookie, COOKIE_NAME) || ''
    return tokenMatches(presented, webToken.token)
  }

  /**
   * OS 规则编辑器的服务代理内核（R9 D-3 第二步，/web/body 同族形状抽出的共用体——三条路
   * /web/os/rules GET/POST 与 /web/os/preview 只差 upstream 路径与方法，闸/人话/转交形状全同族）：
   *   · 壳闸：web-token 建不出 503；无凭 401；壳没拿到服务 token 503 人话（不做注定 401 的调用）。
   *   · token 服务端注入（x-shihai-token 头）——页面与响应零密钥（零密钥钉，D-2 家族）。
   *   · 服务 200 → 原样转交（零改写：rules/bad 与 os.text/used/dropped 全透传，壳不派生新语义量）；
   *     401（token 被拒）→ 502 人话；网络失败（不在/超时）→ 502 固定人话（D0-5：不漏堆栈不漏值）；
   *     服务侧其余 4xx/5xx 原码转交（真话不过代理的嘴改写——400 的 schema 人话是服务侧写的）。
   */
  async function osProxy(req, res, upstreamPath, { method = 'GET', body = null, label = 'OS 规则面板' } = {}) {
    if (!webToken) {
      sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
      return true
    }
    if (!authed(req)) {
      sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
      return true
    }
    if (!serviceToken) {
      // 壳侧没拿到服务令牌（server.mjs 启动序同款真话）——不做注定 401 的调用，直接人话
      sendJson(res, 503, { ok: false, error: `壳没拿到识海服务 token——先起服务（12741）再开${label}；工具与八段同样会被 401 拒。` })
      return true
    }
    try {
      const upstream = await fetch(`${serviceUrl}${upstreamPath}`, {
        method,
        headers: {
          'x-shihai-token': serviceToken, // token 服务端注入，页面零密钥
          ...(body != null ? { 'content-type': 'application/json' } : {}),
        },
        ...(body != null ? { body } : {}),
        signal: AbortSignal.timeout(5000),
      })
      if (upstream.status === 401) {
        log(`服务代理（${label}）：服务把壳的令牌拒了（401，${upstreamPath}）——零值（不记 token）。`)
        sendJson(res, 502, { ok: false, error: `识海服务把壳的令牌拒了（服务 token 不在或过期）——先起服务/换 token，${label}等它回来。` })
        return true
      }
      let data = null
      try {
        data = await upstream.json()
      } catch {
        data = null
      }
      if (upstream.ok && data) {
        sendJson(res, 200, data) // 原样转交（零改写）：append-only 行与编译账全透传，壳不派生新语义量
        return true
      }
      // 服务侧其余 4xx/5xx 原码转交（真话不过代理的嘴改写）；读不出 body 时给一句人话兜底
      sendJson(res, upstream.status >= 400 ? upstream.status : 502, data ?? { ok: false, error: `识海服务应答异常（HTTP ${upstream.status}）——${label}先亮真话。` })
      return true
    } catch (err) {
      // 网络层失败（服务不在/超时）——固定人话，不漏堆栈不漏密钥形状（D0-5 错误人话钉）
      const host = String(serviceUrl).replace(/^https?:\/\//, '').replace(/\/+$/, '')
      log(`服务代理（${label}）：服务没应答（${String(err?.name ?? err)}，${upstreamPath}）——零值。`)
      sendJson(res, 502, { ok: false, error: `识海服务不在（${host} 没应答）——${label}等它回来。` })
      return true
    }
  }

  async function handle(req, res, { url, path, method }) {
    // ---- 页面托管（照 service /ui 先例：URL token 验签 → 派发 cookie → 出页面）----
    if (method === 'GET' && (path === '/' || path === '/web')) {
      if (!webToken) {
        sendHtml(res, 503, AUTHDOWN_PAGE)
        return true
      }
      const qToken = url.searchParams.get('token')
      const pageOk = typeof qToken === 'string' && qToken.length > 0 && tokenMatches(qToken, webToken.token)
      if (!pageOk) {
        sendHtml(res, 401, NOTOKEN_PAGE)
        return true
      }
      let html
      try {
        html = readFileSync(indexFile, 'utf8')
      } catch (err) {
        sendHtml(res, 500, `<!doctype html><meta charset="utf-8"><p>页面读不出（${indexFile.slice(-40)}）：${String(err?.code ?? err?.message ?? err)}</p>`)
        return true
      }
      // 验签后派发会话 cookie——页面的同源 fetch 不带 token 头，靠 cookie 过 /web/session 的闸
      //（cookie 名与服务刻意不同名：cookie 不隔离端口，同名会互相踩——见头注）。
      // 验签后派发会话 cookie——页面的同源 fetch 不带 token 头，靠 cookie 过 /web/session 的闸
      //（cookie 名与服务刻意不同名：cookie 不隔离端口，同名会互相踩——见头注）。
      // no-store 由 sendHtml 内置（页面是活文档，客户端绝不吃缓存旧页）——此处不重复声明。
      sendHtml(res, 200, html, {
        'set-cookie': `${COOKIE_NAME}=${encodeURIComponent(webToken.token)}; Path=/; HttpOnly; SameSite=Strict`,
      })
      return true
    }

    // ---- 册尾回放（cookie 或 X-Shihai-Token 头；fail-closed）----
    if (method === 'GET' && path === '/web/session') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      const sid = String(url.searchParams.get('sid') ?? '').trim() || defaultSid()
      if (!/^[A-Za-z0-9._-]+$/.test(sid)) {
        sendJson(res, 400, { ok: false, error: 'sid 不合法（只认 [A-Za-z0-9._-]）' })
        return true
      }
      // R11 追记（换轴后边界更新）：QQ 对话册经 /hook/qq 住在壳里=壳原生会话账——读面全家族开
      // （R10A-03 的 web-only 闸随换轴退役；charset 闸仍在，穿越闸仍在；删除面照旧全家族）。
      const tailRaw = Number(url.searchParams.get('tail') ?? DEFAULT_TAIL)
      const tail = Math.max(1, Math.min(MAX_TAIL, Number.isFinite(tailRaw) ? Math.floor(tailRaw) : DEFAULT_TAIL))
      const { rows, bad } = readBookFile(join(shellDir, 'sessions', `${sid}.jsonl`))
      const companionName = String(readJsonSafe(join(shellDir, 'config.json'), {})?.companionName ?? '').trim()
      // R11 §2.6④ 撤回投影：被 system/withdraw 认领的 user 行不进回放——原行在账（append-only，
      // 账不撒谎），显示面隐藏；system/withdraw 真话行本身照常回放。
      const withdrawnIds = new Set(rows.filter((r) => r?.kind === 'system' && r?.sub === 'withdraw').map((r) => String(r.targetId ?? '')))
      const visibleRows = withdrawnIds.size ? rows.filter((r) => !(r?.kind === 'user' && withdrawnIds.has(String(r?.event?.id ?? '')))) : rows
      const projected = visibleRows.map(projectRow).filter(Boolean)
      const tailRows = projected.slice(Math.max(0, projected.length - tail))
      sendJson(res, 200, {
        v: 1,
        ok: bad === -1 ? false : true,
        at: new Date().toISOString(),
        sid,
        scene: WEB_SCENE,
        title: bookTitle(rows, sid, readGroupNames()),
        // R11 批 F（维护者「没有运行状态，我都不知道她到底在没在运行」）：循环在跑旗——
        // QQ 册只读视图的「她正在回应…」指示的数据源（QQ 轮不走 /chat 的 thinking 流程）
        busy: typeof busyOf === 'function' ? busyOf() : false,
        total: rows.length,
        bad,
        // R9 壳批 D-1：乱码诚实提示——册尾（本次回放的尾窗）乱码行计数（判定见 isGarbledText）；
        // 乱码行本身照常在 rows 里原样回放（不删不遮，账不撒谎）。
        garbled: garbledCountOf(tailRows),
        companionName,
        starUrl: serviceToken ? `${String(serviceUrl).replace(/\/+$/, '')}/ui?token=${encodeURIComponent(serviceToken)}` : `${String(serviceUrl).replace(/\/+$/, '')}/ui`,
        unreadable: bad === -1,
        rows: tailRows,
        // R11 批 F（维护者「上下文使用数据也可以加上」）：当前册最后一次模型调用的 usageIn
        // （即该轮的上下文 token 占用）+ 模型的 contextWindow——状态条算百分比的数据源。
        contextUsage: (() => {
          try {
            const usageLines = readFileSync(join(shellDir, 'usage.jsonl'), 'utf8').split('\n').filter(Boolean)
            for (let i = usageLines.length - 1; i >= 0; i--) {
              try {
                const u = JSON.parse(usageLines[i])
                if (u.sid === sid && Number(u.usageIn) > 0) return { usageIn: Number(u.usageIn), at: u.at }
              } catch { /* 坏行跳过 */ }
            }
          } catch { /* usage.jsonl 读不出就算了 */ }
          return null
        })(),
      })
      return true
    }

    // ---- R9 壳批 D-1：册列表（顶栏「册名点击展开册列表」最小版；新册切走的册从这里切回） ----
    // R9 D-4 增量：进列表前 30 天顺手扫 trash（超期件真删并各记审计行）；q= 册搜索（hits）；
    // 行追加 firstAt / test（books-meta.json 现读）——三件都是纯增量，旧消费者零感知。
    if (method === 'GET' && path === '/web/books') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      // R9 D-4 顺手件：30 天自动真删（审计在 sweepTrash 里逐件记；这里只补一行日志）。
      // R10A-13 顺手收口：进程内互斥旗防并发 GET 双跑双审计（清扫本身幂等，旗只收审计窗）。
      // R11R-03：photos/ 30 天 TTL 同族清扫（图片不随册删但也不是孤儿——生命周期对齐 trash 族）。
      let swept = 0
      if (!sweepingTrash) {
        sweepingTrash = true
        try {
          swept = sweepTrash(shellDir, log)
          const photoGone = sweepPhotos(shellDir, TRASH_TTL_MS, (mtime) => mtime < Date.now() - TRASH_TTL_MS)
          for (const f of photoGone) {
            if (!appendAudit(shellDir, { action: 'photo.ttl.purge', file: f, ttlDays: 30 })) log(`photos 清扫：${f} 已真删，审计行写失败（痕迹补在日志）。`)
          }
          if (photoGone.length) log(`photos 30 天清扫：真删 ${photoGone.length} 件（每件审计一行）。`)
          // R11 批 F：一次性数据 TTL 族补全——looks（截屏，24h）与 spill（回执溢出全文，7 天）。
          // 截屏是「看一眼」的一次性产物（她看过就进上下文了，文件只是留证）；spill 同理（指针在册）。
          const looksGone = sweepLooks(shellDir, 24 * 3600_000, (mtime) => mtime < Date.now() - 24 * 3600_000)
          for (const f of looksGone) {
            if (!appendAudit(shellDir, { action: 'look.ttl.purge', file: f, ttlHours: 24 })) log(`looks 清扫：${f} 已真删，审计行写失败（痕迹补在日志）。`)
          }
          if (looksGone.length) log(`looks 24 小时清扫：真删 ${looksGone.length} 件（每件审计一行）。`)
          const spillGone = sweepSpill(shellDir, 7 * 24 * 3600_000, (mtime) => mtime < Date.now() - 7 * 24 * 3600_000)
          for (const f of spillGone) {
            if (!appendAudit(shellDir, { action: 'spill.ttl.purge', file: f, ttlDays: 7 })) log(`spill 清扫：${f} 已真删，审计行写失败（痕迹补在日志）。`)
          }
          if (spillGone.length) log(`spill 7 天清扫：真删 ${spillGone.length} 件（每件审计一行）。`)
        } finally { sweepingTrash = false }
      }
      if (swept > 0) log(`trash 30 天清扫：真删 ${swept} 件（每件审计一行）。`)
      const q = String(url.searchParams.get('q') ?? '').trim()
      const qlc = q.toLowerCase()
      const meta = readBooksMeta(shellDir)
      let names = []
      try {
        names = readdirSync(join(shellDir, 'sessions'))
      } catch {
        names = [] // 会话目录还没建 = 合法首次启动（L60 判据：不存在不是事故）
      }
      const books = []
      for (const name of names) {
        if (!name.endsWith('.jsonl')) continue // R11 换轴后全家族列出（QQ 对话册经 /hook/qq 住在壳里=壳原生会话账）
        const sid = name.slice(0, -'.jsonl'.length)
        if (!/^[A-Za-z0-9._-]+$/.test(sid)) continue
        const { rows, bad } = readBookFile(join(shellDir, 'sessions', name))
        // R9 D-4 册搜索：q 非空 → 逐行扫 text（user/assistant 的 text、system 的 text||summary；
        // tool 无 text 不扫）的 includes，大小写不敏感 → hits = 命中行数
        let hits = 0
        if (qlc) for (const r of rows) if (rowTextOf(r).toLowerCase().includes(qlc)) hits += 1
        // v1.7.1 per-book 接入标记：access='mind'（接入识海——她的认知场，记忆/意图层认它）|
        // 'work'（工作会话——维护者的施工/测试册，不进她的世界）。缺省判定：QQ 册与默认册
        // = mind（她的社交与同伴主场）；web-<nonce> = work（维护者的壳页会话）。显式 access 覆盖。
        const access = String(meta[sid]?.access ?? (sid.startsWith('qq-') || sid === 'web-private-companion' ? 'mind' : 'work'))
        books.push({
          sid,
          title: bookTitle(rows, sid, readGroupNames()),
          total: rows.length,
          bad,
          garbled: garbledCountOf(rows.map(projectRow).filter(Boolean)),
          firstAt: rows.length ? rows[0].at : null, // R9 D-4：删除确认「时间范围」的起点
          lastAt: rows.length ? rows[rows.length - 1].at : null,
          hits, // R9 D-4：命中行数（无 q = 0，形状稳定——页面据此过滤显示）
          test: meta[sid]?.test === true, // R9 D-4：测试标记（「标记为测试 / 清理测试册」的数据源）
          access, // v1.7.1：接入标记（mind=接入识海 / work=工作会话）——册树分组的数据源
          model: String(meta[sid]?.model ?? ''), // R11 册级模型（空 = 跟随全局链）
        })
      }
      // 默认册置顶，其余按最后活跃新→旧；上限 50（聊天页的列表够用，全量导出是 D-4 的事）
      const def = defaultSid()
      books.sort((a, b) => (a.sid === def ? -1 : b.sid === def ? 1 : (Number(b.lastAt) || 0) - (Number(a.lastAt) || 0)))
      // R11 批 F：QQ 群名背景刷新（不阻塞路由——首拍可能显示群号，下一拍刷新即有名）
      ensureGroupNames(books.filter((b) => /^qq-group-\d+$/.test(b.sid)).map((b) => b.sid.replace(/^qq-group-/, '')))
      sendJson(res, 200, {
        v: 1,
        ok: true,
        at: new Date().toISOString(),
        default: def,
        books: books.slice(0, 50),
        channelNames: (cfg?.channels ?? []).map((c) => String(c.name ?? '')).filter(Boolean), // R11 册级模型下拉的数据源（键名零密钥）
        // R11 批 F（维护者「改了配置名字，别的地方还是旧名」）：册级模型下拉的显示层——
        // alias 人话名优先（NVIDIA），value 照旧内部名（nvidia-minimax）——绑定语义零变化
        channelOptions: (() => {
          const aliasMap = new Map(
            (readJsonSafe(join(shellDir, 'config.json'), {})?.channels ?? [])
              .map((c) => [String(c?.name ?? ''), String(c?.alias ?? '').trim()])
              .filter(([n, a]) => n && a),
          )
          return (cfg?.channels ?? [])
            .map((c) => String(c.name ?? ''))
            .filter(Boolean)
            .map((n) => ({ name: n, alias: aliasMap.get(n) || '' }))
        })(),
      })
      return true
    }

    // ---- R9 壳批 D-2：身体面板数据面（服务代理——页面零密钥，serviceUrl+token 服务端注入） ----
    // 只发一个 GET 给识海服务 /dsh-body/status（壳对身体目录零触碰，D0-4 只读钉：state.json 归服务读）。
    if (method === 'GET' && path === '/web/body') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      if (!serviceToken) {
        // 壳侧没拿到服务令牌（server.mjs 启动序同款真话）——不做注定 401 的调用，直接人话
        sendJson(res, 503, { ok: false, error: '壳没拿到识海服务 token——先起服务（12741）再开身体面板；工具与八段同样会被 401 拒。' })
        return true
      }
      try {
        const upstream = await fetch(`${serviceUrl}/dsh-body/status`, {
          headers: { 'x-shihai-token': serviceToken }, // token 服务端注入，页面零密钥
          signal: AbortSignal.timeout(5000),
        })
        if (upstream.status === 401) {
          log('身体面板代理：服务把壳的令牌拒了（401）——零值（不记 token）。')
          sendJson(res, 502, { ok: false, error: '识海服务把壳的令牌拒了（服务 token 不在或过期）——先起服务/换 token，身体面板等它回来。' })
          return true
        }
        let data = null
        try {
          data = await upstream.json()
        } catch {
          data = null
        }
        if (upstream.ok && data) {
          sendJson(res, 200, data) // 原样转交（零改写）：readings/heartbeat/v2 全透传，壳不派生新语义量
          return true
        }
        // 服务侧其余 4xx/5xx 原码转交（真话不过代理的嘴改写）；body 读不出时给一句人话兜底
        sendJson(res, upstream.status >= 400 ? upstream.status : 502, data ?? { ok: false, error: `识海服务应答异常（HTTP ${upstream.status}）——身体面板先亮真话。` })
        return true
      } catch (err) {
        // 网络层失败（服务不在/超时）——固定人话，不漏堆栈不漏密钥形状（D0-5 错误人话钉）
        const host = String(serviceUrl).replace(/^https?:\/\//, '').replace(/\/+$/, '')
        log(`身体面板代理：服务没应答（${String(err?.name ?? err)}）——零值。`)
        sendJson(res, 502, { ok: false, error: `识海服务不在（${host} 没应答）——身体面板等它回来。` })
        return true
      }
    }

    // ---- R9 D-3 第二步：OS 规则编辑器数据面（三条路走 osProxy 同族内核——见 osProxy 注）----
    // 壳对 os-rules.jsonl 零触碰（D0-4 只读钉同族：只给服务发 GET/POST，不读不写任何规则文件）。
    if (path === '/web/os/rules') {
      if (method === 'GET') {
        // 全量行回执原样转交：{v:1,ok,rules,bad}——append-only 账本行原样（含被顶替旧行），bad 坏行真话
        return await osProxy(req, res, '/os/rules')
      }
      if (method === 'POST') {
        // R10A-08（P3）：先过闸再读体——与 delete/mark/credentials「先 401 后读体」形状对齐，
        // 无凭试探不把体读进内存，且留一行零值痕（不记请求体）。
        if (!webToken) {
          sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
          return true
        }
        if (!authed(req)) {
          log('OS 规则写入：未带令牌的写入请求被拒（401）——零值（不记请求体）。')
          sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
          return true
        }
        // body 原样转交，壳侧零校验（schema 在服务侧）；超上限体被 readBody 掐成空体 → 服务 400 人话
        const raw = await readBody(req)
        return await osProxy(req, res, '/os/rules', { method: 'POST', body: raw })
      }
      sendJson(res, 405, { ok: false, error: '/web/os/rules 只收 GET / POST' })
      return true
    }
    if (method === 'GET' && path === '/web/os/preview') {
      // 编译预览：服务 GET /sections?audience=private&os=1（§4.2 接口唯一——编译器住服务侧，
      // 壳内零编译逻辑；audience=private = 聊天页同伴白名单场的受众档，页面只渲染 os.text/used/dropped）
      return await osProxy(req, res, '/sections?audience=private&os=1')
    }

    // ---------------- R11 D-5 + §2.5（发图落盘 / urge 灯只读 / 桥状态只读 / 撤回） ----------------
    // 全量记档见头注「R11 增量」块；此处只守闸与编排，写面全在 lib/bookshelf.mjs（零裸文件写钉照旧）。

    // D-5 ③：发图落盘（POST /web/photo）——图片本体零字节进模型载荷：壳落 photos/（运行时数据
    // 不进仓），回执只给 [图:photos/<file>] 占位；格式认字节（魔数）不认扩展名；用户原始文件名
    // 零落盘零日志（文件名可能带人话）。上限 8MB（PHOTO_MAX_BYTES）。
    if (method === 'POST' && path === '/web/photo') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        log('发图：未带令牌的写入请求被拒（401）——零值（不记请求体）。')
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      const buf = await readBodyRaw(req, PHOTO_MAX_BYTES)
      if (!buf) {
        sendJson(res, 400, { ok: false, error: '图片太大或没读到（上限 8MB）。' })
        return true
      }
      const ext = imageExtOf(buf)
      if (!ext) {
        sendJson(res, 400, { ok: false, error: '认不出图片格式（只收 png/jpg/gif/webp——按文件字节认，不按扩展名）。' })
        return true
      }
      const rel = savePhoto({ shellDir, buf, ext })
      log(`发图：落盘 ${rel}（${buf.length} 字节）——占位进载荷，图片本体不进模型。`)
      sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), file: rel, placeholder: `[图:${rel}]` })
      return true
    }

    // §2.5：urge 灯只读页（GET /web/urge）——D0-4 只读钉同族：本路由只读不写任何灯文件；
    // parseUrge 单实现裁决（与 urge-hook/挂起闸同一把尺）。零密钥：不回显 urge token 与她的 hint。
    if (method === 'GET' && path === '/web/urge') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      const lampPath = String(cfg?.urgeStatePath ?? '').trim()
      const lamp = { configured: Boolean(lampPath), exists: false, lit: false, why: '无挂起面（urgeStatePath 未配置）', at: null, threshold: null, impulse: null }
      if (lampPath) {
        const raw = readJsonSafe(lampPath, null)
        lamp.exists = raw != null
        // R11 修（第三颗定时炸弹）：灯窗透传——parseUrge 的时段双保险此前恒用回退档（07:30–23:30），
        // 夜里跑面板/测试时灯被「不在灯时段里」拒掉（lit:false）。壳配置的 lampWindow* 现在透传进
        // 裁决器（配置驱动，与 urge-hook 的口径对齐由配置说了算）；未配置照旧回退档。
        const sig = parseUrge(raw, Date.now(), {
          urgeFreshMs: URGE_FRESH_MS,
          ...(cfg && cfg.lampWindowStart !== undefined ? { lampWindowStart: cfg.lampWindowStart } : {}),
          ...(cfg && cfg.lampWindowEnd !== undefined ? { lampWindowEnd: cfg.lampWindowEnd } : {}),
        })
        lamp.lit = sig.ok === true
        lamp.why = String(sig.why ?? '')
        if (raw && typeof raw === 'object') {
          lamp.at = Number(raw.at) || null
          lamp.threshold = Number.isFinite(Number(raw.threshold)) ? Number(raw.threshold) : null
          lamp.impulse = Number.isFinite(Number(raw.impulse)) ? Number(raw.impulse) : null
        }
      }
      let consumedToday = 0
      const consumed = readJsonSafe(join(shellDir, 'urge-consumed.json'), null)?.tokens ?? {}
      const midnight = new Date()
      midnight.setHours(0, 0, 0, 0)
      for (const ts of Object.values(consumed)) { if (Number(ts) >= midnight.getTime()) consumedToday += 1 }
      // R11 批 F（Urge 施工稿 U-a/U-b）：构成字段透传 + 安静段 + 点亮历史（壳侧只读累计——读不写）
      const rawAll = lampPath ? readJsonSafe(lampPath, null) : null
      const rawParts = rawAll && typeof rawAll === 'object' ? {
        planPart: Number.isFinite(Number(rawAll.planPart)) ? Number(rawAll.planPart) : null,
        missPart: Number.isFinite(Number(rawAll.missPart)) ? Number(rawAll.missPart) : null,
        lonelyAll: Number.isFinite(Number(rawAll.lonelyAll)) ? Number(rawAll.lonelyAll) : null,
        bodyCoef: Number.isFinite(Number(rawAll.bodyCoef)) ? Number(rawAll.bodyCoef) : null,
        // R11 批 F（U-c 对齐 Amikar 方案）：state 字段透传（urge.mjs 自己结算：expired=亮超时未消费）——
        // 面板显示已消费/已过期未消费；安静 vs 漏接的区分权在收方本人记账（不发明第二真相源）
        state: typeof rawAll.state === 'string' ? rawAll.state : null,
        // R11 批 F（施工稿二 V-a）：权威账字段透传——最近点亮读 lastFiredAt（非 mtime）、
        // 今日次数读 todayCount（day=今日才有效）、本周/日均撤（壳侧累计已证少计，宁少勿错 Q-V1:A）
        lastFiredAt: Number.isFinite(Number(rawAll.lastFiredAt)) ? Number(rawAll.lastFiredAt) : 0,
        todayCount: Number.isFinite(Number(rawAll.todayCount)) ? Number(rawAll.todayCount) : 0,
        day: typeof rawAll.day === 'string' ? rawAll.day : '',
      } : null
      const quietWindow = (cfg && cfg.lampWindowStart !== undefined && cfg.lampWindowEnd !== undefined) ? {
        start: String(cfg.lampWindowStart), end: String(cfg.lampWindowEnd),
        inQuiet: (() => { const h = new Date().getHours(); return h < Number(cfg.lampWindowStart) || h >= Number(cfg.lampWindowEnd) })(),
      } : null
      sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), lamp, consumedToday, raw: rawParts, quietWindow, note: 'v1 只读——改 urge 配置去 DSH/amikar 侧（D0-4）。' })
      return true
    }

    // §2.5：桥状态只读页（GET /web/bridge）——代理识海服务 /dsh-qq-bridge/status（/web/body 同族
    // 代理先例：token 服务端注入、200 原样转交、401→502 人话、不在→502 人话）。过渡期服务侧
    // 503（「该器官在 DSH 侧」）真话原样转交——换跑道后此页自动活。
    // ---- R11 批 F：加饭写面（POST /web/body/feed {amount}）——维护者「关 DSH 后加饭不好加」----
    // 钱包账（.dshw-usage.json 的 lastBalance）+amount 原子写 0600；身体托管下一拍 readBalance
    // 认出涨额 → topup 事件喂核（档位按涨额——一大勺/一勺/半勺/一点，核内整条链现成）。
    // 与身体托管的余额读面同源同派生（body-host:374——dshHome=dirname(bodyHome)，balanceFile
    // 取身体 config 覆盖或缺省）。D0-4 收窄为「身体状态文件零写」（state/mood 永不经此）——
    // 钱包是喂食接口不是身体账，两个世界读同一份（DSH 开着时宿主钱包记账，关着这份按钮顶上）。
    if (method === 'POST' && path === '/web/body/feed') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        log('加饭：未带令牌的写入请求被拒（401）——零值（不记请求体）。')
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      const bodyHome = String(process.env.SHIHAI_BODY_HOME ?? '').trim()
      if (!bodyHome || !existsSync(bodyHome)) {
        sendJson(res, 503, { ok: false, error: '身体托管不在役（SHIHAI_BODY_HOME 未点名或目录不在）——加饭面只在壳托管身体时开放。' })
        return true
      }
      const raw = await readBody(req)
      let body = null
      try { body = raw ? JSON.parse(raw) : null } catch { body = null }
      const amount = Number(body?.amount)
      if (!Number.isFinite(amount) || amount < 0.01 || amount > 1000) {
        sendJson(res, 400, { ok: false, error: 'amount 要在 0.01 ~ 1000 之间（加多少她 felt 多少——档位按涨额）。' })
        return true
      }
      const dshHome = dirname(bodyHome)
      const bodyCfg = readJsonSafe(join(bodyHome, 'config.json'), {}) || {}
      const balanceFile = String(bodyCfg.balanceFile ?? '').trim() || join(dshHome, '.dshw-usage.json')
      let bumped
      try {
        bumped = bumpBalance(balanceFile, amount)
      } catch (err) {
        sendJson(res, 500, { ok: false, error: `加饭没写上（${String(err?.message ?? err).slice(0, 120)}）` })
        return true
      }
      // 档名与核 topup 档同阈（8/2.4/0.4/0.01）；审计记档名不记金额（身体托管「金额不进日志」纪律同族）
      const tier = amount >= 8 ? '一大勺' : amount >= 2.4 ? '一勺' : amount >= 0.4 ? '半勺' : '一点'
      if (!appendAudit(shellDir, { action: 'body.feed', tier })) log('加饭：审计行写失败——余额已顶上，痕迹补在日志。')
      log(`加饭：钱包账顶上（档位 ${tier}）——下一拍身体托管认出涨额喂核。`)
      sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), tier, balance: bumped.next, note: '已加——身体托管下一拍（约半分钟）认出涨额，加饭事件喂核。' })
      return true
    }

    // ---- R11 批 F：家族状态（GET /web/family）——监督器心跳写 <数据家>/family-status.json，
    // 面板/徽章据此显示「全家在役」。控制台 ^C/关窗杀不死数据；心跳一停（30s×2）= 监督器不在，真话说。
    // R12 批 B（主动性重构·阶段 B 观察模式）：/web/proactive 只读状态面（§12 十一项的统计半边）——
    // 直接读 proactive/ 数据文件（意图快照+决策账），不依赖运行对象（文件即契约，§11 状态快照可重建）。
    if (method === 'GET' && path === '/web/proactive') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      const proDir = join(shellDir, 'proactive')
      const st = readJsonSafe(join(proDir, 'state.json'), null)
      const control = readJsonSafe(join(proDir, 'control.json'), { paused: false })
      const decFile = join(proDir, 'decisions.jsonl')
      const rows = []
      if (existsSync(decFile)) {
        for (const l of readFileSync(decFile, 'utf8').split('\n').filter(Boolean).slice(-400)) {
          try { rows.push(JSON.parse(l)) } catch { /* 坏行跳过（账面纪律同族） */ }
        }
      }
      const todayKey = new Date().toISOString().slice(0, 10)
      const todayRows = rows.filter((r) => String(r.at ?? '').slice(0, 10) === todayKey)
      const intents = st?.intents ? Object.values(st.intents) : []
      const byStatus = {}
      for (const i of intents) byStatus[i.status] = (byStatus[i.status] ?? 0) + 1
      const lastDecision = [...rows].reverse().find((r) => r.kind === 'decision') ?? null
      sendJson(res, 200, {
        v: 1, ok: true, at: new Date().toISOString(),
        mode: cfg.proactive?.mode ?? 'observe',
        enabled: cfg.proactive?.enabled === true,
        deliveryEnabled: cfg.proactive?.deliveryEnabled === true,
        groupEnabled: cfg.proactive?.groupEnabled === true,
        paused: control.paused === true,
        today: {
          candidates: todayRows.filter((r) => r.kind === 'created').length,
          approved: todayRows.filter((r) => r.kind === 'decision' && r.result === 'approve').length,
          deferred: todayRows.filter((r) => r.kind === 'decision' && r.result === 'defer').length,
          rejected: todayRows.filter((r) => r.kind === 'decision' && r.result === 'reject').length,
          observations: todayRows.filter((r) => r.kind === 'observation').length,
        },
        intents: { total: intents.length, byStatus, pending: intents.filter((i) => i.status === 'pending').map((i) => ({ id: i.id, source: i.source, reasonCode: i.reasonCode, summary: i.reason?.summary ?? '', createdAt: i.createdAt })) },
        lastDecision: lastDecision ? { intentId: lastDecision.intentId, result: lastDecision.result, reasonCodes: lastDecision.reasonCodes, at: lastDecision.at } : null,
        recent: rows.slice(-10),
      })
      return true
    }
    // 人工暂停/恢复（§12 控制 1/2）：走挂载把手——web 面不落笔（D0-4 单写不变量）。
    // 未挂载 = 没有可暂停的对象（503 真话：观察模式缺省关）。
    if (method === 'POST' && path === '/web/proactive/pause') {
      if (!proactiveSystem || typeof proactiveSystem.setPaused !== 'function') {
        sendJson(res, 503, { ok: false, error: '主动子系统未挂载（cfg.proactive.enabled=false）——没有可暂停的对象' })
        return true
      }
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      const raw = await readBody(req)
      let body = {}
      try { body = raw ? JSON.parse(raw) : {} } catch { body = {} }
      if (typeof body.paused === 'boolean') {
        proactiveSystem.setPaused(body.paused)
        sendJson(res, 200, { v: 1, ok: true, paused: body.paused })
        return true
      }
      sendJson(res, 200, { v: 1, ok: true, paused: Boolean(proactiveSystem.describe?.().paused) })
      return true
    }

    if (method === 'GET' && path === '/web/family') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      const shihaiHomeEnv = String(process.env.SHIHAI_HOME ?? '').trim()
      const dataHome = shihaiHomeEnv ? dirname(shihaiHomeEnv) : ''
      const famFile = dataHome ? join(dataHome, 'family-status.json') : ''
      let fam = null
      if (famFile && existsSync(famFile)) {
        try {
          fam = readJsonSafe(famFile, null)
          const ageMs = fam?.at ? Date.now() - Date.parse(fam.at) : null
          // 心跳新鲜度：30s 心跳 ×2 = 60s 内算「监督器在岗」；超龄 = 监督器不在（真话）
          if (fam && ageMs != null && ageMs > 120_000) fam.supervisorDown = true
        } catch { fam = null }
      }
      if (!fam) {
        sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), family: null, note: '家族心跳读不到——监督器不在役（数据家未迁移或监督器已停）。' })
        return true
      }
      sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), family: fam })
      return true
    }

    if (method === 'GET' && path === '/web/bridge') {
      // R11 批 F：桥壳侧托管在役时直读本进程桥的状态（零代理零跳转）；未托管照旧代理服务侧
      // （过渡期 503=「该器官在 DSH 侧」真话原样转交——DSH 侧桥在役时的形状）。
      if (typeof bridgeStatus === 'function') {
        try {
          sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), hostedBy: 'shihai-shell', bridge: bridgeStatus() })
        } catch (err) {
          sendJson(res, 500, { ok: false, error: `桥状态读不出（${String(err?.message ?? err).slice(0, 120)}）` })
        }
        return true
      }
      return await osProxy(req, res, '/dsh-qq-bridge/status', { label: '桥状态面板' })
    }

    // ---- v1.7 任务卡 REST（识海任务板：她与维护者共看同一块板；authed 闸家族一致）----
    if (method === 'GET' && path === '/web/tasks') {
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      if (typeof taskboardOps !== 'function') {
        sendJson(res, 503, { ok: false, error: '任务板未接线（旧壳进程？）——重启壳家族。' })
        return true
      }
      sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), tasks: taskboardOps().list(), stats: taskboardOps().stats() })
      return true
    }
    if (method === 'POST' && path === '/web/tasks') {
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      if (typeof taskboardOps !== 'function') {
        sendJson(res, 503, { ok: false, error: '任务板未接线（旧壳进程？）——重启壳家族。' })
        return true
      }
      const raw = await readBody(req)
      let body = null
      try { body = raw ? JSON.parse(raw) : null } catch { body = null }
      try {
        const t = taskboardOps().create({ subject: body?.subject, description: body?.description, acceptance: body?.acceptance, scopePaths: body?.scopePaths, forbidden: body?.forbidden, blockedBy: body?.blockedBy, targetSid: body?.targetSid, evidence: body?.evidence, owner: '维护者' })
        sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), task: t })
      } catch (err) {
        sendJson(res, 400, { ok: false, error: String(err?.message ?? err).slice(0, 200) })
      }
      return true
    }
    // ---- v2.0 设置中心（P0-1）：预算闸/执行面参数可视化——读现行值 + 分段写 config.json 热生效 ----
    if (method === 'GET' && path === '/web/settings') {
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      const cfgNow = readJsonSafe(join(shellDir, 'config.json'), {}) ?? {}
      sendJson(res, 200, {
        v: 1, ok: true, at: new Date().toISOString(),
        budget: cfgNow.budget ?? {},
        budgetDefaults: BUDGET_DEFAULTS,
        budgetStatus: typeof budgetStatus === 'function' ? budgetStatus() : null,
        exec: { toolTimeoutMs: cfgNow.toolTimeoutMs ?? 30_000, toolReceiptMaxBytes: cfgNow.toolReceiptMaxBytes ?? 16_384 },
      })
      return true
    }
    if (method === 'POST' && path === '/web/settings') {
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      if (typeof settingsOps !== 'function') {
        sendJson(res, 503, { ok: false, error: '设置未接线（旧壳进程？）——重启壳家族。' })
        return true
      }
      const raw = await readBody(req)
      let body = null
      try { body = raw ? JSON.parse(raw) : null } catch { body = null }
      try {
        const out = settingsOps().apply(body ?? {})
        sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), ...out })
      } catch (err) {
        sendJson(res, 400, { ok: false, error: String(err?.message ?? err).slice(0, 200) })
      }
      return true
    }
    // ---- v2.0 记忆面板（P0-2）：MEMORY.md 读写 + recall 检索（壳代理 12741）----
    if ((method === 'GET' || method === 'POST') && path === '/web/memory/files') {
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      if (typeof memoryOps !== 'function') {
        sendJson(res, 503, { ok: false, error: '记忆面板未接线（旧壳进程？）——重启壳家族。' })
        return true
      }
      if (method === 'GET') {
        sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), ...memoryOps().read() })
        return true
      }
      const raw = await readBody(req)
      let body = null
      try { body = raw ? JSON.parse(raw) : null } catch { body = null }
      try {
        const out = memoryOps().write(String(body?.text ?? ''))
        sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), ...out })
      } catch (err) {
        sendJson(res, 400, { ok: false, error: String(err?.message ?? err).slice(0, 200) })
      }
      return true
    }
    if (method === 'GET' && path === '/web/memory/search') {
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      const q = String(url.searchParams.get('q') ?? '').trim()
      if (!q) { sendJson(res, 400, { ok: false, error: 'q 缺——检索要一个关键词。' }); return true }
      try {
        const r = await fetchImpl(`${serviceUrl}/recall?${new URLSearchParams({ q, limit: '12', audience: 'solo' })}`, { headers: { 'x-shihai-token': serviceToken }, signal: AbortSignal.timeout(8000) })
        const data = await r.json().catch(() => null)
        sendJson(res, r.status === 200 ? 200 : 502, data ?? { ok: false, error: `服务 ${r.status}` })
      } catch (err) {
        sendJson(res, 502, { ok: false, error: `识海服务连不上（${String(err?.message ?? err).slice(0, 100)}）` })
      }
      return true
    }

    // ══ Phase 10-A 网页派壳子任务（维护者批准：只派识海自己的 sub_task，不碰 DSH team；后台跑 202）══
    if (method === 'POST' && path === '/web/subtask') {
      if (!authed(req)) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return true }
      let body = {}
      // L2（评审 LOW）：goal 允许 4000 字（CJK≈12KB）——旧 4096 字节上限会把长 goal 掐成 '' 误报「缺 goal」
      const rawBody = await readBody(req, 16384)
      if (rawBody === null) { sendJson(res, 413, { ok: false, error: '请求体超过 16KB 上限——goal 请控制在 4000 字内。' }); return true }
      try { body = JSON.parse(rawBody || '{}') } catch { sendJson(res, 400, { ok: false, error: '请求体不是 JSON' }); return true }
      const goal = String(body.goal ?? '').trim().slice(0, 4000)
      if (!goal) { sendJson(res, 400, { ok: false, error: '缺 goal（要派什么活）' }); return true }
      if (typeof subTaskRunner !== 'function') { sendJson(res, 503, { ok: false, error: '子循环未接线（旧壳进程？）——重启壳。' }); return true }
      const readonly = body.readonly === true
      const sid = String(body.sid ?? '').slice(0, 120)
      // 只转发：alloc/persist 由 tools 的 sub_task async 分支统一负责（避免双 ID）
      try {
        const receipt = await subTaskRunner({ goal, readonly, sid, mode: 'async' })
        // N2（评审 MEDIUM）：并发上限命中等拒绝返回 ok:false——曾无条件 202 {ok:true}，前端弹「已派出：null」
        if (receipt && receipt.ok === false) { sendJson(res, 429, { ok: false, error: String(receipt.note ?? '派活被拒').slice(0, 200) }); return true }
        log('网页派子任务：' + String(receipt?.taskId ?? '?') + '（' + goal.slice(0, 40) + '）')
        sendJson(res, 202, { ok: true, taskId: receipt?.taskId ?? null, status: 'running', note: receipt?.note ?? '后台跑起来了——轨迹页/团队页看进度与结果（结果落 subtasks.json，真实返回值）' })
      } catch (err) {
        sendJson(res, 500, { ok: false, error: '派活失败：' + String(err?.message ?? err).slice(0, 160) })
      }
      return true
    }
    // ══ Phase 10-B 任务区间消耗（维护者批准：claim→done 区间的 usage 过滤，区间近似非独占）══
    if (method === 'GET' && path === '/web/task-usage') {
      if (!authed(req)) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return true }
      if (typeof taskboardOps !== 'function') { sendJson(res, 503, { ok: false, error: '任务板未接线' }); return true }
      const tid = String(url.searchParams.get('task') ?? '').trim()
      if (!tid) { sendJson(res, 400, { ok: false, error: '缺 task 参数' }); return true }
      const all = taskboardOps().list()
      const tk = all.find((x) => String(x.id) === tid)
      if (!tk) { sendJson(res, 404, { ok: false, error: '没有这张任务卡：' + tid }); return true }
      const from = Number(tk.execution?.startedAt) || 0
      const to = Number(tk.execution?.finishedAt) || Number(tk.updatedAt) || 0
      if (!from) { sendJson(res, 200, { ok: true, taskId: tid, window: null, total: null, note: '该任务未认领过（无 execution.startedAt）——没有可统计的区间。' }); return true }
      try {
        const usageFile = join(shellDir, 'usage.jsonl')
        const txt = existsSync(usageFile) ? readFileSync(usageFile, 'utf8') : ''
        let calls = 0; let inTok = 0; let outTok = 0
        for (const l of (txt.trim() ? txt.trim().split(String.fromCharCode(10)) : [])) {
          let o = null
          try { o = JSON.parse(l) } catch { continue }
          const at = Number(o.at) || 0
          if (at < from || (to && at > to)) continue
          calls += 1; inTok += Number(o.usageIn) || 0; outTok += Number(o.usageOut) || 0
        }
        sendJson(res, 200, {
          ok: true, taskId: tid,
          window: { from, to: to || null, status: tk.status },
          total: { calls, inTok, outTok },
          note: '区间近似：任务 claim→done（或最后更新）期间的全部账本调用——非任务独占（她可能顺手聊了别的）；无 taskId 字段故不做独占分摊。',
        })
      } catch (err) { sendJson(res, 500, { ok: false, error: String(err?.message ?? err).slice(0, 120) }) }
      return true
    }

    // ══ Phase 8-E 子任务持久化只读视图（v4.0 Phase 8·只读，不新增写接口）══
    if (method === 'GET' && path === '/web/subtasks') {
      if (!authed(req)) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return true }
      if (!subtaskStore || typeof subtaskStore.list !== 'function') {
        sendJson(res, 503, { ok: false, error: '子任务存储未接线（旧壳进程？）——重启壳。' }); return true
      }
      sendJson(res, 200, { ok: true, at: new Date().toISOString(), source: 'shihai-shell/subtasks.json', tasks: subtaskStore.list(), stats: subtaskStore.stats(), note: '只读持久化视图：结果来自真实 sub_task 返回值；无 report 的如实为空（不补造）' })
      return true
    }

    // ══ 多智能体协作工作台：协作批次索引 + 既有 sub_task 执行器；团队事件只读聚合，不写 DSH team/* ══
    if (method === 'GET' && path === '/web/collaborations') {
      if (!authed(req)) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return true }
      if (!collaborationOps || typeof collaborationOps.list !== 'function') {
        sendJson(res, 503, { ok: false, error: '协作引擎未接线（旧壳进程？）——重启壳。' }); return true
      }
      sendJson(res, 200, {
        ok: true,
        at: new Date().toISOString(),
        runs: collaborationOps.list(),
        stats: collaborationOps.stats(),
        roles: collaborationOps.roles?.() ?? [],
        source: 'shihai-shell/collaborations.json + subtasks.json',
        note: '批次/角色来自协作索引；子任务状态与报告以 subtasks.json 为事实来源。',
      })
      return true
    }
    if (method === 'POST' && path === '/web/collaboration') {
      if (!authed(req)) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return true }
      if (!collaborationOps || typeof collaborationOps.start !== 'function') {
        sendJson(res, 503, { ok: false, error: '协作引擎未接线（旧壳进程？）——重启壳。' }); return true
      }
      const rawBody = await readBody(req, 16384)
      if (rawBody === null) { sendJson(res, 413, { ok: false, error: '请求体超过 16KB 上限。' }); return true }
      let body = {}
      try { body = JSON.parse(rawBody || '{}') } catch { sendJson(res, 400, { ok: false, error: '请求体不是 JSON。' }); return true }
      const sid = String(body.sid ?? '').trim()
      if (sid && !/^web-[A-Za-z0-9_-]{1,100}$/.test(sid)) {
        sendJson(res, 400, { ok: false, error: '协作任务只能关联 Web 工作会话册，不能把 QQ/外部通道会话当作协作执行上下文。' }); return true
      }
      try {
        const receipt = collaborationOps.start({ goal: body.goal, sid, roles: body.roles })
        log(`多智能体协作批次已创建：${receipt.runId}（角色 ${receipt.roles.join('/')}）`)
        sendJson(res, 202, receipt)
      } catch (err) {
        const message = String(err?.message ?? err).slice(0, 300)
        sendJson(res, /并发槽位/.test(message) ? 429 : 400, { ok: false, error: message })
      }
      return true
    }
    if (method === 'POST' && path === '/web/collaboration/accept') {
      if (!authed(req)) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return true }
      if (!collaborationOps || typeof collaborationOps.accept !== 'function') {
        sendJson(res, 503, { ok: false, error: '协作验收接口未接线（旧壳进程？）——重启壳。' }); return true
      }
      const rawBody = await readBody(req, 4096)
      if (rawBody === null) { sendJson(res, 413, { ok: false, error: '请求体超过 4KB 上限。' }); return true }
      let body = {}
      try { body = JSON.parse(rawBody || '{}') } catch { sendJson(res, 400, { ok: false, error: '请求体不是 JSON。' }); return true }
      try {
        const receipt = collaborationOps.accept({ runId: body.runId })
        log(`多智能体协作批次已验收：${receipt.runId}`)
        sendJson(res, 200, receipt)
      } catch (err) {
        sendJson(res, 400, { ok: false, error: String(err?.message ?? err).slice(0, 300) })
      }
      return true
    }

    if (method === 'POST' && path === '/web/collaboration/recall') {
      if (!authed(req)) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return true }
      const raw3 = await readBody(req)
      let body3 = null
      try { body3 = raw3 ? JSON.parse(raw3) : null } catch { body3 = null }
      try {
        const out3 = collaborationOps.recall({ runId: body3?.runId, roles: body3?.roles })
        sendJson(res, 200, out3)
      } catch (err) {
        sendJson(res, 400, { ok: false, error: String(err?.message ?? err).slice(0, 200) })
      }
      return true
    }    if (method === 'POST' && path === '/web/collaboration/model') {
      if (!authed(req)) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return true }
      const rawM = await readBody(req)
      let bodyM = null
      try { bodyM = rawM ? JSON.parse(rawM) : null } catch { bodyM = null }
      try {
        const role = String(bodyM?.roleId ?? '')
        const model = String(bodyM?.model ?? '')
        if (!role) throw new Error('roleId 缺。')
        // 写 role-models.json（运行时配置，不碰 frozen AGENT_ROLES）
        const rmFile = join(shellDir, 'role-models.json')
        let rmData = {}
        try { rmData = JSON.parse(readFileSync(rmFile, 'utf8')) } catch { }
        rmData[role] = model
        atomicWriteJson(rmFile, rmData, 0o600)
        // 同步更新当前运行中批次的 agents
        for (const run of (collaborationStore?.list?.() ?? [])) {
          if (run.agents?.[role]) { run.agents[role].model = model }
        }
        sendJson(res, 200, { ok: true, roleId: role, model, note: '角色模型已保存（role-models.json）。' })
      } catch (err) {
        sendJson(res, 400, { ok: false, error: String(err?.message ?? err).slice(0, 200) })
      }
      return true
    }    if (method === 'POST' && path === '/web/collaboration/archive') {
      if (!authed(req)) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return true }
      const rawA = await readBody(req)
      let bodyA = null
      try { bodyA = rawA ? JSON.parse(rawA) : null } catch { bodyA = null }
      try {
        const outA = collaborationOps.archive({ runId: bodyA?.runId })
        sendJson(res, 200, { ok: true, runId: outA.id, archived: true, note: '已归档（数据仍在 collaborations.json）。' })
      } catch (err) {
        sendJson(res, 400, { ok: false, error: String(err?.message ?? err).slice(0, 200) })
      }
      return true
    }    if (method === 'POST' && path === '/web/collaboration/note') {
      if (!authed(req)) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return true }
      const raw2 = await readBody(req)
      let body2 = null
      try { body2 = raw2 ? JSON.parse(raw2) : null } catch { body2 = null }
      try {
        const out2 = collaborationOps.addLeadNote({ runId: body2?.runId, text: body2?.text })
        sendJson(res, 200, out2)
      } catch (err) {
        sendJson(res, 400, { ok: false, error: String(err?.message ?? err).slice(0, 200) })
      }
      return true
    }
    if (method === 'POST' && path === '/web/collaboration/heal') {
      if (!authed(req)) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return true }
      if (!collaborationOps || typeof collaborationOps.heal !== 'function') {
        sendJson(res, 503, { ok: false, error: '协作引擎未接线（旧壳进程？）——重启壳。' }); return true
      }
      const rawBody = await readBody(req, 4096)
      if (rawBody === null) { sendJson(res, 413, { ok: false, error: '请求体超过 4KB 上限。' }); return true }
      let body = {}
      try { body = JSON.parse(rawBody || '{}') } catch { sendJson(res, 400, { ok: false, error: '请求体不是 JSON。' }); return true }
      try {
        const receipt = collaborationOps.heal({ runId: body.runId })
        log(`多智能体自愈已人工触发：${receipt.runId}（第 ${receipt.healAttempt} 次）`)
        sendJson(res, 202, receipt)
      } catch (err) {
        sendJson(res, 400, { ok: false, error: String(err?.message ?? err).slice(0, 300) })
      }
      return true
    }

    // ══ Phase 5-C 只读资源统计（v4.0 §5.6：明确范围/来源/时间/缺失/未归属；不改账本、不复制账本）══
    if (method === 'GET' && path === '/web/usage') {
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      try {
        const usageFile = join(shellDir, 'usage.jsonl') // shellDir = <数据家>/shihai-shell（usage 账本同目录）
        const txt = existsSync(usageFile) ? readFileSync(usageFile, 'utf8') : ''
        const lines = txt.trim() ? txt.trim().split('\n') : []
        const range = url.searchParams.get('range') === 'all' ? 'all' : 'today'
        const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0)
        const bySid = new Map()
        const total = { calls: 0, inTok: 0, outTok: 0, estTok: 0, lastAt: 0 }
        let skippedLines = 0
        const subtasks = []
        for (const l of lines) {
          let o = null
          try { o = JSON.parse(l) } catch { skippedLines += 1; continue }
          const at = Number(o.at) || 0
          if (range === 'today' && at < todayStart.getTime()) continue
          const sid = String(o.sid || '')
          if (!sid) { skippedLines += 1; continue }
          const cur = bySid.get(sid) || { sid, calls: 0, inTok: 0, outTok: 0, estTok: 0, lastAt: 0 }
          cur.calls += 1
          cur.inTok += Number(o.usageIn) || 0
          cur.outTok += Number(o.usageOut) || 0
          cur.estTok += Number(o.estTok) || 0
          if (at > cur.lastAt) cur.lastAt = at
          bySid.set(sid, cur)
          total.calls += 1
          total.inTok += Number(o.usageIn) || 0
          total.outTok += Number(o.usageOut) || 0
          total.estTok += Number(o.estTok) || 0
          if (at > total.lastAt) total.lastAt = at
          if (String(o.note ?? '') === 'subtask') {
            // Phase 6-D：子任务执行明细（真实账本，来源标识 note=subtask；无 taskId 不做任务级关联）
            subtasks.push({ at, sid, channel: String(o.channel ?? ''), model: String(o.model ?? ''), usageIn: Number(o.usageIn) || 0, usageOut: Number(o.usageOut) || 0, latencyMs: Number(o.latencyMs) || 0 })
          }
        }
        sendJson(res, 200, {
          ok: true, range, at: new Date().toISOString(),
          source: 'shihai-shell/usage.jsonl', // 真实账本只读投影，不复制
          total,
          members: [...bySid.values()].sort((a, b) => b.calls - a.calls),
          skippedLines, // 未归属/坏行如实计数（未知不等于零）
          subtasks: subtasks.sort((a, b) => b.at - a.at).slice(0, 100), // 子任务执行明细（note=subtask 真实记录，倒序 100 条）
          note: '只读投影：按会话(册) sid 分账；usage 无 taskId 字段——不提供任务级分摊（不伪造）',
        })
      } catch (err) {
        sendJson(res, 500, { ok: false, error: String(err?.message ?? err).slice(0, 120) })
      }
      return true
    }

    if (method === 'GET' && path === '/web/inbox') {
      // M-C-4 待办收件箱（Tobs 式两级收件箱的用户侧）：汇总「需要维护者看/拍板」的事项——
      // v1 = 任务板视角：待认领的卡（pending）+ 进行中的卡（in_progress，她手上）+ 带报告未读的卡。
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      if (typeof taskboardOps !== 'function') {
        sendJson(res, 503, { ok: false, error: '任务板未接线（旧壳进程？）——重启壳家族。' })
        return true
      }
      const all = taskboardOps().list()
      sendJson(res, 200, {
        v: 1, ok: true, at: new Date().toISOString(),
        awaitingClaim: all.filter((t) => t.status === 'pending'), // 待认领（可以派给她或自己干）
        inProgress: all.filter((t) => t.status === 'in_progress'), // 她手上在干的（运行态看对话流）
        withReport: all.filter((t) => t.status === 'done' && t.execution?.report), // 完成带报告（可回看/验收）
        stats: taskboardOps().stats(),
      })
      return true
    }
    if (method === 'POST' && path === '/web/tasks/update') {
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      if (typeof taskboardOps !== 'function') {
        sendJson(res, 503, { ok: false, error: '任务板未接线（旧壳进程？）——重启壳家族。' })
        return true
      }
      const raw = await readBody(req)
      let body = null
      try { body = raw ? JSON.parse(raw) : null } catch { body = null }
      try {
        const t = taskboardOps().update({ id: body?.id, expectedRevision: body?.expectedRevision, action: body?.action, owner: '维护者', patch: body?.patch ?? {}, targetSid: body?.targetSid, report: body?.report })
        // M2.5「认领即触发」：claim 成功 → 任务目标注入目标会话的对话轮（v1.8.1：targetSid 可选——
        // 空=默认同伴册；fire-and-forget——她带任务上下文开干，busy 亮，干完用 task_card 标 done）
        if (body?.action === 'claim' && body?.autoStart !== false && typeof taskRunner === 'function') {
          const target = String(body?.targetSid ?? t.targetSid ?? '')
          const parts = [`[任务卡 ${t.id} 已认领——下发执行${target ? ' → ' + target : ''}]`, `目标：${t.subject}`]
          if (t.description) parts.push(`详情：${t.description}`)
          if (t.acceptance) parts.push(`验收：${t.acceptance}`)
          if ((t.scopePaths ?? []).length) parts.push(`作用域：${t.scopePaths.join('、')}`)
          if ((t.forbidden ?? []).length) parts.push(`禁止：${t.forbidden.join('、')}`)
          parts.push('请开干——干完用 task_card（action=update, updateAction=done）把它标完成。')
          taskRunner(parts.join('\n'), target)
          // 执行锚点落卡（运行轨迹：从这张卡触发的会话与时刻）
          try { taskboardOps().markDispatched(t.id, target) } catch { /* 锚点写失败不挡派发 */ }
        }
        sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), task: taskboardOps().list().find((x) => x.id === t.id) ?? t, dispatched: body?.action === 'claim' && body?.autoStart !== false && typeof taskRunner === 'function' })
      } catch (err) {
        const code = err?.code === 'TASK_STALE' ? 409 : 400
        sendJson(res, code, { ok: false, error: String(err?.message ?? err).slice(0, 200) })
      }
      return true
    }
    // 批 UX：清理已完结子任务记录（留最近 keep 条；running 不动——只清回溯面，不碰在跑的）
    if (method === 'POST' && path === '/web/subtasks/clear') {
      if (!authed(req)) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return true }
      if (!subtaskStore || typeof subtaskStore.clearTerminal !== 'function') { sendJson(res, 503, { ok: false, error: '子任务存储未接线' }); return true }
      const raw = await readBody(req)
      let body = {}
      try { body = JSON.parse(raw || '{}') } catch { body = {} }
      const keep = Math.max(1, Math.min(500, Number(body?.keep) || 50))
      try {
        const removed = subtaskStore.clearTerminal(keep)
        log('子任务记录清理：删 ' + removed + ' 条终态（留 ' + keep + '）。')
        sendJson(res, 200, { v: 1, ok: true, removed, note: '终态记录已清（running 未动）；usage 账本行是账，不随清理消失。' })
      } catch (err) {
        sendJson(res, 500, { ok: false, error: String(err?.message ?? err).slice(0, 160) })
      }
      return true
    }
    if (method === 'POST' && path === '/web/tasks/delete') {
      // v1.8 任务卡删除（真删——任务卡非账本，无 append-only 义务；blockedBy 死引用由 depsOpen 宽容跳过）
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      if (typeof taskboardOps !== 'function') {
        sendJson(res, 503, { ok: false, error: '任务板未接线（旧壳进程？）——重启壳家族。' })
        return true
      }
      const raw = await readBody(req)
      let body = null
      try { body = raw ? JSON.parse(raw) : null } catch { body = null }
      try {
        const removed = taskboardOps().remove(String(body?.id ?? ''))
        sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), removed })
      } catch (err) {
        sendJson(res, 400, { ok: false, error: String(err?.message ?? err).slice(0, 200) })
      }
      return true
    }

    if (method === 'POST' && path === '/web/books/access') {
      // v1.7.1 per-book 接入标记切换：{sid, access:'mind'|'work'}——册树分组的数据源（显式覆盖缺省判定）
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      const raw = await readBody(req)
      let body = null
      try { body = raw ? JSON.parse(raw) : null } catch { body = null }
      const sid = String(body?.sid ?? '')
      const access = String(body?.access ?? '')
      if (!/^[A-Za-z0-9._-]{8,120}$/.test(sid)) {
        // v1.7.1 复审 F4：sid 形状钉（家族 5 处 sid 端点同款）——脏 sid 不进 books-meta 键。
        // R13-E1 复审 P2-4：上限 80 → 120 对齐 sidFor（消歧后缀使 ≤120 的 sid 成正规形态）。
        sendJson(res, 400, { ok: false, error: 'sid 形状不对（8-120 位字母数字._-）。' })
        return true
      }
      if (!sid || !['mind', 'work'].includes(access)) {
        sendJson(res, 400, { ok: false, error: 'sid 与 access（mind=接入识海 / work=工作会话）都要给。' })
        return true
      }
      const accMeta = readBooksMeta(shellDir)
      accMeta[sid] = { ...(accMeta[sid] ?? {}), access }
      try {
        writeBooksMeta(shellDir, accMeta)
      } catch (err) {
        sendJson(res, 500, { ok: false, error: `接入标记没写上（${String(err?.code ?? '盘面错误')}）——详情在壳日志。` })
        return true
      }
      if (!appendAudit(shellDir, { action: 'book.access', sid, access })) log(`册接入标记：审计行写失败——标记已生效，痕迹补在日志。`)
      log(`册接入标记：${sid} → ${access === 'mind' ? '接入识海' : '工作会话'}。`)
      sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), sid, access })
      return true
    }

    if (method === 'GET' && path === '/web/budget') {
      // M2.5 熔断闸状态：底栏预算灯/右栏/总览的数据源（budget.mjs status 快照）。authed 家族一致性（复审 P3）
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      if (typeof budgetStatus !== 'function') {
        sendJson(res, 503, { ok: false, error: '预算闸未接线（旧壳进程？）——重启壳家族。' })
        return true
      }
      try {
        sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), budget: budgetStatus() })
      } catch (err) {
        sendJson(res, 500, { ok: false, error: `预算状态读不出（${String(err?.message ?? err).slice(0, 120)}）` })
      }
      return true
    }

    // ---- v1.3.1 星图就地视图：壳页 iframe 内嵌服务 /ui——页面与数据全走壳代理（token 服务端
    // 注入），iframe 跨站带不出 SameSite=Strict 的 cookie（2026-12-06 实探：服务 cookie
    // shihai_token SameSite=Strict，直嵌数据面必 401）——代理是唯一正路，页面零密钥不变。
    if (method === 'GET' && path === '/web/star') {
      if (!authed(req)) {
        // v1.3.1 复审补闸：星图页面虽零密钥，但数据面同源才可达——页面也不给未鉴权者
        sendHtml(res, 401, '<!doctype html><meta charset="utf-8"><body style="background:#070b18;color:#8fa0c9;font:13px/1.7 sans-serif;display:grid;place-items:center;height:100%"><p>需要令牌（先开 /web?token=… 拿会话）。</p></body>')
        return true
      }
      if (!serviceToken) {
        sendHtml(res, 503, '<!doctype html><meta charset="utf-8"><body style="background:#070b18;color:#8fa0c9;font:13px/1.7 sans-serif;display:grid;place-items:center;height:100%"><p>壳没拿到识海服务 token——先起服务（12741），星图等它回来。</p></body>')
        return true
      }
      try {
        const upstream = await fetch(`${serviceUrl}/ui?token=${encodeURIComponent(serviceToken)}`, { signal: AbortSignal.timeout(8000) })
        const html = await upstream.text()
        sendHtml(res, upstream.status, html) // no-store 由 sendHtml 内置
      } catch (err) {
        sendHtml(res, 502, `<!doctype html><meta charset="utf-8"><body style="background:#070b18;color:#8fa0c9;font:13px/1.7 sans-serif;display:grid;place-items:center;height:100%"><p>识海服务不在——星图等它回来（${String(err?.name ?? err)}）。</p></body>`)
      }
      return true
    }
    if ((method === 'GET' || method === 'POST') && (path === '/dsh-remember/config' || path === '/dsh-remember/status' || path === '/dsh-remember/forget' || path === '/dsh-remember/selftest' || path === '/dsh-qq-bridge/status')) {
      // 星图页面（/web/star iframe 内）的数据面：同路径代理 12741——iframe 里相对根 fetch 落到壳，壳转手注入 token。
      // 桥状态照星图设计原样转发：服务侧 503 = 星图的黄色 transitional「桥已迁壳侧（真值看聊天页家族灯）」——语义准确。
      const raw = method === 'POST' ? await readBody(req) : null
      return await osProxy(req, res, path, { method, body: raw, label: '星图数据面' })
    }
    if (method === 'GET' && path === '/dsh-body/status') {
      // 星图 iframe 内的身体状态：转 12741（服务侧在役，200 实测）
      return await osProxy(req, res, '/dsh-body/status', { label: '星图身体状态' })
    }
    if (method === 'GET' && path === '/web/team') {
      // M3 任务卡视图数据面（立项书 v0.1）：读 DSH 侧 Lead 会话日志的 team/* 事件（zstd 解压
      // + 形状解析：{type:'team/task'|'team/member', data:{task|member}}）→ {members, tasks} 投影。
      // CAS 快照序列：同 id 多行取最后一行（最新 revision）。零写面——只读投影。
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      const sid = url.searchParams.get('sid') || ''
      if (!sid || !/^[A-Za-z0-9_-]{8,80}$/.test(sid)) {
        sendJson(res, 400, { ok: false, error: 'sid 缺或形状不对（Lead 会话 id，如 bridge config 的 sessionId）。' })
        return true
      }
      const home = homedir()
      const roots = [join(home, '.dsh', 'sessions')]
      const sidBare = sid.replace(/^session-/, '') // 容忍「完整带前缀」与「裸 id」两种传法（复审实案：双前缀曾致 404）
      let logFile = null
      for (const root of roots) {
        if (!existsSync(root)) continue
        for (const ws of readdirSync(root, { withFileTypes: true })) {
          if (!ws.isDirectory()) continue
          for (const name of [`session-${sidBare}`, sid]) {
            const cand = join(root, ws.name, name)
            const z = join(cand, 'session.v4.jsonl.zstd')
            const plain = join(cand, 'session.v4.jsonl')
            if (existsSync(z)) { logFile = { file: z, zstd: true }; break }
            if (existsSync(plain)) { logFile = { file: plain, zstd: false }; break }
          }
          if (logFile) break
        }
        if (logFile) break
      }
      if (!logFile) {
        sendJson(res, 404, { ok: false, error: `Lead 会话日志找不到（sid=${sid.slice(0, 24)}…）——她在 DSH 侧还没开过队，或会话在别的家。` })
        return true
      }
      try {
        const zlib = await import('node:zlib')
        let text = ''
        if (logFile.zstd) text = zlib.zstdDecompressSync(readFileSync(logFile.file)).toString('utf8')
        else text = readFileSync(logFile.file, 'utf8')
        const members = new Map()
        const tasks = new Map()
        const events = [] // v4.0 团队空间：协作事件流（全 team/* 事件，时间倒序在客户端排）
        let lastEventAt = 0
        for (const line of text.split('\n')) {
          if (!line.includes('"team/')) continue
          let ev = null
          try { ev = JSON.parse(line) } catch { continue }
          if (!ev || typeof ev.type !== 'string' || !ev.type.startsWith('team/')) continue
          const t = Number(ev.time) || 0
          if (t > lastEventAt) lastEventAt = t
          if (ev.type === 'team/member' && ev.data && ev.data.member) {
            members.set(ev.data.member.name ?? ev.data.member.id ?? '?', { at: t, ...ev.data.member })
            events.push({ type: ev.type, at: t, seq: ev.seq, member: ev.data.member.name ?? ev.data.member.id ?? '', summary: `${ev.data.member.name ?? ''} 成员记录更新`.trim() })
          } else if (ev.type === 'team/task' && ev.data && ev.data.task) {
            tasks.set(ev.data.task.id ?? '?', { at: t, ...ev.data.task }) // CAS 快照：后行覆盖前行（最新 revision）
            events.push({ type: ev.type, at: t, seq: ev.seq, task: ev.data.task.id ?? '', summary: `${ev.data.task.id ?? ''} ${ev.data.task.subject ?? ''}（rev ${ev.data.task.revision ?? ''} · ${ev.data.task.status ?? ''}）` })
          } else {
            // Phase 4 修（v4.0 施工总图 B-1 核验实案）：非 member/task 事件给人话类型名（此前 summary 空串→前端显示「team/modeteam/mode」重复）
            const typeZh = { 'team/mode': '团队模式设置', 'team/lead': 'Lead 事件' }[ev.type] ?? ev.type
            events.push({ type: ev.type, at: t, seq: ev.seq, summary: typeZh })
          }
        }
        sendJson(res, 200, {
          v: 1, ok: true, at: new Date().toISOString(), sid,
          members: [...members.values()],
          tasks: [...tasks.values()].sort((a, b) => (Number(a.id?.replace('task-', '')) || 0) - (Number(b.id?.replace('task-', '')) || 0)),
          events: events.sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 200),
          lastEventAt,
        })
      } catch (err) {
        sendJson(res, 500, { ok: false, error: `团队日志解析失败（${String(err?.message ?? err).slice(0, 120)}）——真话见壳日志。` })
      }
      return true
    }

    // §2.6④：撤回自己刚发的（POST /web/session/withdraw {id}）——「前端删 DOM + 记系统行」的
    // 服务半边：只许撤当前册**最后一条** user 行（刚发的），system/withdraw 追记（append-only，
    // 被撤行原样在账）；回放投影隐藏（见 GET /web/session 的 R11 撤回投影）。重发 v1.5。
    if (method === 'POST' && path === '/web/session/withdraw') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        log('撤回：未带令牌的写入请求被拒（401）——零值（不记请求体）。')
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      const raw = await readBody(req)
      let body = null
      try { body = raw ? JSON.parse(raw) : null } catch { body = null }
      const wid = body && typeof body === 'object' && !Array.isArray(body) ? String(body.id ?? '').trim() : ''
      if (!wid) {
        sendJson(res, 400, { ok: false, error: 'id 缺——撤哪条。' })
        return true
      }
      // R11R-01：册参数（可选 book nonce，/chat 同款拼法）——非默认册的撤回从此可达。
      // sid 恒由 sidFor 派生（web 家族构造性成立——R10A-03 家族闸不破，正则先挡 nonce 形状）。
      const bookRaw = body && typeof body.book === 'string' ? (body.book.trim().match(/^[A-Za-z0-9_-]{1,64}$/)?.[0] ?? '') : ''
      const sid = bookRaw ? sidFor({ channel: `web-${bookRaw}`, scene: WEB_SCENE }) : defaultSid()
      const bookFile = join(shellDir, 'sessions', `${sid}.jsonl`)
      if (!existsSync(bookFile)) {
        sendJson(res, 404, { ok: false, error: '当前册还没有账——没得撤。' })
        return true
      }
      const { rows } = readBookFile(bookFile)
      // R11R-06 幂等：同 id 已有撤回行 → 200 幂等回执（不再追第二条 system/withdraw）
      if (rows.some((r) => r?.kind === 'system' && r?.sub === 'withdraw' && String(r.targetId ?? '') === wid)) {
        log(`撤回：${sid} ${wid} 已撤过（幂等回执，不双记）。`)
        sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), targetId: wid, idempotent: true, note: '这条已经撤过了（幂等，账面无变化）。' })
        return true
      }
      const lastUser = [...rows].reverse().find((r) => r?.kind === 'user')
      if (!lastUser) {
        sendJson(res, 400, { ok: false, error: '册里还没有你发的话——没得撤。' })
        return true
      }
      if (String(lastUser?.event?.id ?? '') !== wid) {
        sendJson(res, 400, { ok: false, error: '只许撤回自己刚发的那条（v1 口径）。' })
        return true
      }
      appendWithdrawRow(shellDir, sid, { targetId: wid })
      log(`撤回：${sid} 最近一条 user 行已标撤（system/withdraw 追记，原行在账）。`)
      sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), targetId: wid, note: '已撤回——原行在账（append-only），显示面隐藏；系统真话行已记。' })
      return true
    }

    // ---- R9 D-4 ①：导出 TXT（GET /web/export?sid=）——判官件，格式与隐私钉见头注 D-4 块 ----
    if (method === 'GET' && path === '/web/export') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      const expSid = String(url.searchParams.get('sid') ?? '').trim() || defaultSid()
      if (!/^[A-Za-z0-9._-]+$/.test(expSid)) {
        sendJson(res, 400, { ok: false, error: 'sid 不合法（只认 [A-Za-z0-9._-]）' })
        return true
      }
      // R11 追记：导出与回放同边界——全家族开（见 /web/session 换轴后闸注）。
      const expFile = join(shellDir, 'sessions', `${expSid}.jsonl`)
      if (!existsSync(expFile)) {
        sendJson(res, 404, { ok: false, error: '那册不在盘上（sessions/ 里没有它的账）——没得导。' })
        return true
      }
      const { rows: expRows } = readBookFile(expFile)
      const expBody = formatBookTxt(expRows)
      try {
        res.statusCode = 200
        res.setHeader('content-type', 'text/plain; charset=utf-8')
        res.setHeader('cache-control', 'no-store')
        res.setHeader('content-disposition', contentDispositionOf(exportFilename(bookTitle(expRows, expSid, readGroupNames()), expSid)))
        res.setHeader('x-book-lines', String(expRows.length)) // 行数对账口径（判官「行数对」随手可核）
        res.end(expBody)
      } catch {
        /* 连接断了就算了 */
      }
      return true
    }

    // ---- R9 D-4 ③：册删除安全族（POST /web/books/delete {sid}）——软删除 + 两个不可删（D0-10 全条） ----
    if (method === 'POST' && path === '/web/books/delete') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        // 写面被无凭试探也要留痕（零值：只记被拒，不记来的什么）
        log('册删除：未带令牌的写入请求被拒（401）——零值（不记请求体）。')
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      const raw = await readBody(req)
      let body = null
      try {
        body = raw ? JSON.parse(raw) : null
      } catch {
        body = null
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        sendJson(res, 400, { ok: false, error: '要 JSON 对象：{sid}' })
        return true
      }
      const sid = typeof body.sid === 'string' ? body.sid.trim() : ''
      if (!sid) {
        sendJson(res, 400, { ok: false, error: 'sid 缺——要删哪册。' })
        return true
      }
      if (!/^[A-Za-z0-9._-]+$/.test(sid)) {
        sendJson(res, 400, { ok: false, error: 'sid 不合法（只认 [A-Za-z0-9._-]）' })
        return true
      }
      const delFile = join(shellDir, 'sessions', `${sid}.jsonl`)
      if (!existsSync(delFile)) {
        sendJson(res, 404, { ok: false, error: '那册不在盘上（sessions/ 里没有它的账）——没得删。' })
        return true
      }
      const { rows: delRows } = readBookFile(delFile)
      // 不可删①当前活跃册：server.mjs 没有 currentSid 概念（核对结论见头注 D-4 块①）——壳侧
      // 唯一可判的「活跃」= 聊天页默认册 defaultSid()。它正被聊天页用着，删了当场断线，闸死。
      if (sid === defaultSid()) {
        log(`册删除被拒（400）：${sid} 是当前活跃册（聊天页默认册）——D0-10 闸①。`)
        sendJson(res, 400, { ok: false, error: '这是当前活跃册（聊天页默认册）——不删。它正被聊天页用着；先在别的册说话，或另起一册。' })
        return true
      }
      // 不可删②未消费挂起：灯亮且票未消费 → 该册的挂起还没落地，删了会丢话；无挂起面 → 跳过并记档。
      // R10A-02（P2）：闸按册拦——挂起的落点册（guard.targetSid）才是保护对象；挂起在途但落点
      // 不是这本 → 放行（审计行如实注明「落点非此册」），不再错杀无关册。
      const guard = pendingUrgeGuard({ shellDir, cfg, sid })
      if (guard.pending && guard.targetSid === sid) {
        log(`册删除被拒（400）：${sid} 有未消费挂起——D0-10 闸②（${guard.why}）。`)
        sendJson(res, 400, { ok: false, error: `该册有未消费的挂起（${guard.why}）——先让它说完（票被消费）再删。` })
        return true
      }
      let to = ''
      try {
        to = softDeleteBook(shellDir, sid)
      } catch (err) {
        log(`册删除失败：${sid} 移动失败（${String(err?.message ?? err).slice(0, 120)}）——账没动。`)
        // R10A-06（P3）：客户端回执只给 err.code + 人话——ENOENT 形的 message 会带全路径，内部路径形状不出闸
        sendJson(res, 500, { ok: false, error: `没删成（移入 .trash 失败：${String(err?.code ?? '盘面错误')}）——账没动，详情在壳日志。` })
        return true
      }
      const trashName = basename(to)
      // 测试标记随册走（册已不在盘上——残标记顺手清）
      const delMeta = readBooksMeta(shellDir)
      if (delMeta[sid]) {
        delete delMeta[sid]
        writeBooksMeta(shellDir, delMeta)
      }
      // 审计一行：记 sid+行数+去向，零内容（urgeCheck 记档：checked=查过且过 / skipped=无挂起面跳过）
      if (!appendAudit(shellDir, { action: 'book.delete', sid, lines: delRows.length, to: trashName, via: 'page', urgeCheck: !guard.checked ? `skipped（${guard.why}）` : guard.pending ? `落点非此册（${guard.why}）` : 'checked' })) {
        log('册删除：审计行写失败——删除已生效，痕迹补在日志。')
      }
      log(`册删除（软删）：${sid}（${delRows.length} 行）→ sessions/.trash/${trashName}；挂起检查：${!guard.checked ? `跳过（${guard.why}）` : guard.pending ? '挂起在途但落点非此册' : '过'}。`)
      sendJson(res, 200, {
        v: 1,
        ok: true,
        at: new Date().toISOString(),
        sid,
        lines: delRows.length,
        trash: trashName,
        note: !guard.checked ? `已移入 .trash（30 天后真删）；挂起检查：跳过——${guard.why}（记档）。` : guard.pending ? `已移入 .trash（30 天后真删）；挂起检查：挂起在途但落点非此册（${guard.why}）。` : '已移入 .trash（30 天后真删）；挂起检查：过（无未消费挂起）。',
      })
      return true
    }

    // ---- R9 D-4 ④：测试册标记（POST /web/books/mark {sid, test}）→ sessions/books-meta.json ----
    if (method === 'POST' && path === '/web/books/mark') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        log('测试册标记：未带令牌的写入请求被拒（401）——零值（不记请求体）。')
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      const raw = await readBody(req)
      let body = null
      try {
        body = raw ? JSON.parse(raw) : null
      } catch {
        body = null
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        sendJson(res, 400, { ok: false, error: '要 JSON 对象：{sid, test}' })
        return true
      }
      const sid = typeof body.sid === 'string' ? body.sid.trim() : ''
      if (!sid) {
        sendJson(res, 400, { ok: false, error: 'sid 缺——要标哪册。' })
        return true
      }
      if (!/^[A-Za-z0-9._-]+$/.test(sid)) {
        sendJson(res, 400, { ok: false, error: 'sid 不合法（只认 [A-Za-z0-9._-]）' })
        return true
      }
      const markTest = body.test === true
      if (markTest && !existsSync(join(shellDir, 'sessions', `${sid}.jsonl`))) {
        sendJson(res, 404, { ok: false, error: '那册不在盘上——标不了（先说一句话让它落账，或核对 sid）。' })
        return true
      }
      const markMeta = readBooksMeta(shellDir)
      if (markTest) markMeta[sid] = { ...(markMeta[sid] ?? {}), test: true, markedAt: new Date().toISOString() }
      else if (markMeta[sid]) {
        // R11 册级模型共存：摘测试标只摘 test/markedAt——册级模型绑定不动
        delete markMeta[sid].test
        delete markMeta[sid].markedAt
        if (!Object.keys(markMeta[sid]).length) delete markMeta[sid]
      }
      try {
        writeBooksMeta(shellDir, markMeta)
      } catch (err) {
        sendJson(res, 500, { ok: false, error: `标记没写上（${String(err?.code ?? '盘面错误')}）——详情在壳日志。` })
        return true
      }
      if (!appendAudit(shellDir, { action: 'book.mark', sid, test: markTest })) log('测试册标记：审计行写失败——标记已生效，痕迹补在日志。')
      log(`测试册标记：${sid} → ${markTest ? 'test=true' : '已摘标'}。`)
      sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), sid, test: markTest })
      return true
    }

    // ---- R9 D-4 ④：测试册一键清（POST /web/books/purge-test {export}）——批量软删 test 标记册 ----
    // 批量面上两个不可删闸不 400：跳过进 skipped（整批不因一册炸）；export=true 时导不出的也不删。
    if (method === 'POST' && path === '/web/books/purge-test') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        log('测试册一键清：未带令牌的写入请求被拒（401）——零值（不记请求体）。')
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      const raw = await readBody(req)
      let body = null
      try {
        body = raw ? JSON.parse(raw) : null
      } catch {
        body = null
      }
      const doExport = body?.export === true
      const meta = readBooksMeta(shellDir)
      const sids = Object.keys(meta).filter((s) => meta[s]?.test === true && /^[A-Za-z0-9._-]+$/.test(s))
      const purged = []
      const skipped = []
      let metaDirty = false
      for (const sid of sids) {
        const file = join(shellDir, 'sessions', `${sid}.jsonl`)
        if (!existsSync(file)) {
          delete meta[sid] // 残标记（册已不在盘上）顺手清
          metaDirty = true
          continue
        }
        if (sid === defaultSid()) {
          skipped.push({ sid, why: '当前活跃册不删（安全闸①）' })
          continue
        }
        const guard = pendingUrgeGuard({ shellDir, cfg, sid })
        if (guard.pending && guard.targetSid === sid) {
          // R10A-02：闸按册拦（与单册删除同口径）——落点非此册的挂起不拦批量清理。
          skipped.push({ sid, why: `有未消费挂起（安全闸②：${guard.why}）` })
          continue
        }
        const { rows } = readBookFile(file)
        // export=true：先逐册走导出逻辑把 TXT 落 .trash/export/（正文只进盘上 trash 目录——不进回执不进日志；
        // 落盘经 lib/bookshelf.writeExportTxt——web.mjs 零写调用形状照旧）
        let exportName = ''
        if (doExport) {
          try {
            const dest = writeExportTxt({ shellDir, content: formatBookTxt(rows), baseName: exportFilename(bookTitle(rows, sid, readGroupNames()), sid) })
            exportName = basename(dest)
          } catch (err) {
            log(`测试册一键清：${sid} 导出失败（${String(err?.message ?? err).slice(0, 120)}）——本册跳过（真话：没删，先保账）。`)
            skipped.push({ sid, why: '导出失败（export=true 时导不出的不删）' })
            continue
          }
        }
        let to = ''
        try {
          to = softDeleteBook(shellDir, sid)
        } catch (err) {
          log(`测试册一键清：${sid} 移动失败（${String(err?.message ?? err).slice(0, 120)}）——本册跳过。`)
          skipped.push({ sid, why: '移入 .trash 失败' })
          continue
        }
        delete meta[sid]
        metaDirty = true
        const trashName = basename(to)
        if (!appendAudit(shellDir, { action: 'book.delete', sid, lines: rows.length, to: trashName, via: 'purge-test', urgeCheck: !guard.checked ? `skipped（${guard.why}）` : guard.pending ? `落点非此册（${guard.why}）` : 'checked' })) {
          log('测试册一键清：审计行写失败——删除已生效，痕迹补在日志。')
        }
        purged.push({ sid, lines: rows.length, ...(exportName ? { export: exportName } : {}) })
      }
      if (metaDirty) writeBooksMeta(shellDir, meta)
      if (purged.length > 0) {
        if (!appendAudit(shellDir, { action: 'book.purge-test', count: purged.length, exported: purged.filter((p) => p.export).length })) {
          log('测试册一键清：汇总审计行写失败——痕迹补在日志。')
        }
      }
      log(`测试册一键清：清了 ${purged.length} 册${doExport ? `（导出 ${purged.filter((p) => p.export).length} 份）` : ''}${skipped.length ? `，跳过 ${skipped.length}` : ''}。`)
      sendJson(res, 200, {
        v: 1,
        ok: true,
        at: new Date().toISOString(),
        purged,
        skipped,
        note: purged.length ? `清了 ${purged.length} 册（软删，30 天后真删）。` : '没有标了测试的册在盘上——无事可做。',
      })
      return true
    }

    // ---- R11 册级模型（维护者「给册单独分配模型」）：POST /web/books/model {sid, model} ----
    // model = 现役通道名（该册下一轮的模型调用**优先**走它，failover 照旧落全局链；breaker 照旧
    // 全局生效）；'' = 清除绑定（跟随全局）。绑定住 sessions/books-meta.json（册架件 0600 元数据
    // 账——与测试标记同柜共存，摘标不丢绑定）；审计一行记动作不记值（通道名是配置键非密钥）。
    // 生效路径：/chat 与 /hook/qq 的每轮 channel.call 带 prefer（server.mjs channelPref 从
    // books-meta 现读）→ model-channel.call 把偏好通道提到候选序最前；册偏好调用不动全局
    // failover 记忆（某本书的选择不该把全局链首拽走）。
    if (method === 'POST' && path === '/web/books/model') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        log('册级模型：未带令牌的写入请求被拒（401）——零值（不记请求体）。')
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      const raw = await readBody(req)
      let body = null
      try { body = raw ? JSON.parse(raw) : null } catch { body = null }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        sendJson(res, 400, { ok: false, error: '要 JSON 对象：{sid, model}' })
        return true
      }
      const sid = typeof body.sid === 'string' ? body.sid.trim() : ''
      if (!sid || !/^[A-Za-z0-9._-]+$/.test(sid)) {
        sendJson(res, 400, { ok: false, error: 'sid 缺或不合法（只认 [A-Za-z0-9._-]）。' })
        return true
      }
      const modelWanted = typeof body.model === 'string' ? body.model.trim() : ''
      const names = (cfg?.channels ?? []).map((c) => String(c.name ?? '')).filter(Boolean)
      if (modelWanted && !names.includes(modelWanted)) {
        sendJson(res, 400, { ok: false, error: `不认识的通道「${modelWanted.slice(0, 40)}」（现役：${names.join(' / ') || '无'}）。` })
        return true
      }
      if (modelWanted && !existsSync(join(shellDir, 'sessions', `${sid}.jsonl`))) {
        sendJson(res, 404, { ok: false, error: '那册不在盘上——绑不了（先说一句话让它落账，或核对 sid）。' })
        return true
      }
      const meta = readBooksMeta(shellDir)
      if (modelWanted) meta[sid] = { ...(meta[sid] ?? {}), model: modelWanted }
      else if (meta[sid]) {
        delete meta[sid].model
        if (!Object.keys(meta[sid]).length) delete meta[sid]
      }
      try {
        writeBooksMeta(shellDir, meta)
      } catch (err) {
        sendJson(res, 500, { ok: false, error: `绑定没写上（${String(err?.code ?? '盘面错误')}）——详情在壳日志。` })
        return true
      }
      if (!appendAudit(shellDir, { action: 'book.model', sid, model: modelWanted || '(跟随全局)' })) log('册级模型：审计行写失败——绑定已生效，痕迹补在日志。')
      log(`册级模型：${sid} → ${modelWanted || '跟随全局'}（下一轮该册的模型调用优先走它，failover 照旧落全局链）。`)
      sendJson(res, 200, { v: 1, ok: true, at: new Date().toISOString(), sid, model: modelWanted, note: modelWanted ? '已绑定——该册下一轮模型调用优先走它（failover 照旧落全局链）。' : '已清除绑定——该册跟随全局链。' })
      return true
    }

    // ---- 模型密钥状态（R8 壳批 D 延伸：describe 语义、零值——响应里没有 key 字段）----
    if (method === 'GET' && path === '/web/credentials') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      if (!credFaceReady()) {
        sendJson(res, 503, { ok: false, error: '凭证面未接线（cfg/credentials 不在）——密钥区暂停，页面其余照役（fail closed）' })
        return true
      }
      sendJson(res, 200, {
        v: 1,
        ok: true,
        at: new Date().toISOString(),
        // 热生效的**唯一事实源**：页面文案照这两个字段说，不自己编（见头注「热生效」）。
        hot: true,
        restartRequired: false,
        maxKeyLength: CRED_KEY_MAX,
        channels: credentialRows(),
      })
      return true
    }

    // ---- 模型密钥保存（R8 壳批 D 延伸：写 credentials.json + 内存热生效；日志零值）----
    if (method === 'POST' && path === '/web/credentials') {
      if (!webToken) {
        sendJson(res, 503, { ok: false, error: '鉴权组件不可用（web-token 建不出），拒绝服务（fail closed）' })
        return true
      }
      if (!authed(req)) {
        // 写面被无凭试探也要留痕（零值：只记被拒，不记来的什么）
        log('模型密钥：未带令牌的写入请求被拒（401）——零值（不记请求体）。')
        sendJson(res, 401, { ok: false, error: `令牌缺失或不正确（先开 /web?token=… 拿会话；cookie 名 ${COOKIE_NAME}）` })
        return true
      }
      if (!credFaceReady()) {
        sendJson(res, 503, { ok: false, error: '凭证面未接线（cfg/credentials 不在）——密钥区暂停（fail closed）' })
        return true
      }
      const raw = await readBody(req)
      let body = null
      try {
        body = raw ? JSON.parse(raw) : null
      } catch {
        body = null
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        sendJson(res, 400, { ok: false, error: '要 JSON 对象：{channel, apiKey}' })
        return true
      }
      const channel = typeof body.channel === 'string' ? body.channel.trim() : ''
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : ''
      const allowed = credentialRows().map((r) => r.credential)
      if (!channel) {
        sendJson(res, 400, { ok: false, error: 'channel 缺（通道的凭证键名）' })
        return true
      }
      // R11 批 F（key 池）：备选凭证名放行——「主凭证名#N」（N≥2）派生命名称作该通道的备选位。
      // 不算凭空造凭证：key 池的 key 必须**先落盘**才允许入池（fail-closed 顺序的唯一通路——
      // 通道 keyPool 引用不存在的凭证键 = 重启拒启，绝不这么写）。池名与通道的绑定在下一步
      // /web/channels 的 keyPool 落盘时确立。
      const credAlt = new RegExp(
        '^(' +
          (cfg?.channels ?? [])
            .map((c) => String(c?.credential ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
            .filter(Boolean)
            .join('|') +
          ')#\\d+$',
      )
      if (!allowed.includes(channel) && !credAlt.test(channel)) {
        // 不认识的键不写：不替人凭空造凭证（键名不是秘密，回显键集不违零值）
        sendJson(res, 400, { ok: false, error: `通道不在 config.channels 的凭证集内（只认：${allowed.join('、') || '空'}，或某通道主凭证名#N 的备选位）` })
        return true
      }
      // R8 壳模型管理：credentialRef 通道的写面 409——yaml（.credentials.yaml）只读永不写；
      // ref 优先级下往 ref 名写本地 key 会被遮蔽（假配了）。真话：换 key 走 DSH 侧轮换（壳 mtime
      // 热跟下一拍即用）；要本地覆盖 = 改 config 给独立 credential 键名（不走 ref 名）。
      const refCh = (cfg?.channels ?? []).find(
        (c) => c?.credentialRef && (String(c?.credential ?? '').trim() || String(c?.name ?? '').trim()) === channel,
      )
      if (refCh) {
        log(`模型密钥：通道 ${refCh.name} 的写入被拒（409）——凭证走 DSH refs（credentialRef=${refCh.credentialRef}），yaml 只读永不写（零值）。`)
        sendJson(res, 409, {
          ok: false,
          error: `通道 ${refCh.name} 的凭证走 DSH refs（credentialRef=${refCh.credentialRef}）——.credentials.yaml 只读永不写。换 key 请在 DSH 侧轮换（壳下一拍即用）；要本地覆盖请改 config 给独立 credential 键名。`,
        })
        return true
      }
      if (!apiKey) {
        sendJson(res, 400, { ok: false, error: 'apiKey 为空——空值等于没配，不写（要清凭请走 401 清凭路径）' })
        return true
      }
      if (apiKey.length > CRED_KEY_MAX) {
        // 零值：只报长度档位，不摘录、不回显
        sendJson(res, 400, { ok: false, error: `apiKey 超长（${apiKey.length} > ${CRED_KEY_MAX}）——不当形状拒。` })
        return true
      }
      // R9 A线续作：旧值快照（只进回滚变量——绝不进日志/响应/审计，零值纪律）。
      const priorValue = credentials.channels[channel]?.value ?? null
      try {
        credentials.set(channel, apiKey)
      } catch (err) {
        // 写盘失败 → 内存没动（config.mjs set() 的次序保证）：如实报没存上，不假装热生效
        log(`模型密钥：通道 ${channel} 写入失败（${String(err?.message ?? err).slice(0, 120)}）——describe：${credentials.describe(channel)}（零值）。`)
        sendJson(res, 500, { ok: false, error: `没存上：${String(err?.message ?? err).slice(0, 200)}`, channel, status: credentials.describe(channel), hot: false })
        return true
      }
      // R9 A线续作 M0-5：审计一行（换 key——from/to 是 describe 档位「配了/缺」，绝不记值）。
      const auditOk = appendAudit(shellDir, { action: 'key', channel, from: priorValue ? '配了' : '缺', to: '配了' })
      if (!auditOk) log('模型密钥：审计行写失败（key）——操作已生效，痕迹补在日志（appendAudit 记因）。')
      // R9 A线续作 M0-3（换 key 即测试）：保存成功后自动对该通道发一个最小请求（max_tokens 8）——
      // 通 → ●绿；败 → 自动回滚（旧值在 = 恢复旧值；原来没配 = 无旧值可回滚，保留 + 真话）；
      // 形状不可测（缺 baseURL——测试面不做缺省端点猜想）→ 保留 + 真话「验证留给下一轮调用」。
      const testCh = (cfg?.channels ?? []).find((c) => (String(c?.credential ?? '').trim() || String(c?.name ?? '').trim()) === channel)
      if (testCh) {
        const r = await minChannelTest({ ch: testCh, credentials, fetchImpl })
        if (healthCache && testCh?.name) healthCache.set(testCh.name, r) // 与仪表盘徽章共享（M0-7）
        if (r.ok) {
          log(`模型密钥：通道 ${channel} 已更新（describe：${credentials.describe(channel)}）——最小请求测试通过（${r.latencyMs}ms，零值）。`)
          sendJson(res, 200, {
            v: 1,
            ok: true,
            at: new Date().toISOString(),
            channel,
            status: credentials.describe(channel),
            hot: true,
            restartRequired: false,
            test: { ok: true, latencyMs: r.latencyMs },
            note: `已保存（热生效）——写盘 merge（0600）+ 内存同步；最小请求测试通过（${r.latencyMs}ms），下一次模型调用即用新值。`,
          })
          return true
        }
        if (r.skipped) {
          log(`模型密钥：通道 ${channel} 已更新（describe：${credentials.describe(channel)}）——测试没做成（${r.code ?? ''}）：验证留给下一轮调用（零值真话）。`)
          sendJson(res, 200, {
            v: 1,
            ok: true,
            at: new Date().toISOString(),
            channel,
            status: credentials.describe(channel),
            hot: true,
            restartRequired: false,
            test: { ok: false, skipped: true, code: r.code ?? '', truth: r.truth ?? '' },
            note: `已保存（热生效）——${r.truth ?? '该通道没有可测端点，验证留给下一轮调用。'}`,
          })
          return true
        }
        // 测试败 → 回滚判断（M0-3：败→自动回滚+人话原因）
        if (priorValue) {
          try {
            credentials.set(channel, priorValue) // 恢复旧值（盘 + 内存同步——set 的 merge 语义同族）
          } catch (err) {
            log(`模型密钥：通道 ${channel} 测试失败且回滚也失败（${String(err?.message ?? err).slice(0, 120)}）——真话出声（零值）。`)
            sendJson(res, 200, {
              v: 1,
              ok: false,
              at: new Date().toISOString(),
              channel,
              status: credentials.describe(channel),
              hot: true,
              restartRequired: false,
              rolledBack: false,
              test: { ok: false, code: r.code ?? '', truth: r.truth ?? '' },
              error: `新 key 测试失败（${r.truth ?? r.code ?? '原因不明'}），且回滚旧值也失败——describe：${credentials.describe(channel)}。请人工处理。`,
            })
            return true
          }
          if (!appendAudit(shellDir, { action: 'key.rollback', channel, from: '配了', to: '配了' })) {
            log('模型密钥：审计行写失败（key.rollback）——回滚已生效，痕迹补在日志。')
          }
          log(`模型密钥：通道 ${channel} 新 key 测试失败（${r.code ?? ''}）——已自动回滚到旧 key（describe：${credentials.describe(channel)}；零值）。`)
          sendJson(res, 200, {
            v: 1,
            ok: false,
            at: new Date().toISOString(),
            channel,
            status: credentials.describe(channel),
            hot: true,
            restartRequired: false,
            rolledBack: true,
            test: { ok: false, code: r.code ?? '', truth: r.truth ?? '' },
            error: `新 key 没换上：测试失败（${r.truth ?? r.code ?? '原因不明'}）——已自动回滚到旧 key（旧 key 继续在役）。`,
          })
          return true
        }
        // 无旧值可回滚：保留新值（回滚到「缺」只会更糟）+ 真话说明——M0-3 的「无不知道对不对」由
        // 回执里的测试结果满足（卡片徽章据 healthCache 如实亮 ✗）。
        log(`模型密钥：通道 ${channel} 已更新（describe：${credentials.describe(channel)}）——新 key 测试失败（${r.code ?? ''}），原无旧值可回滚，已保留（零值真话）。`)
        sendJson(res, 200, {
          v: 1,
          ok: true,
          at: new Date().toISOString(),
          channel,
          status: credentials.describe(channel),
          hot: true,
          restartRequired: false,
          keptNoPrior: true,
          test: { ok: false, code: r.code ?? '', truth: r.truth ?? '' },
          note: `已保存（热生效）——但最小请求测试失败（${r.truth ?? r.code ?? '原因不明'}）；原来没配 key，无旧值可回滚，新 key 已保留。`,
        })
        return true
      }
      // 日志零值：只记键名与 describe 结果（凭证键未被通道点名时走到这——不测，按旧形状回执）
      log(`模型密钥：通道 ${channel} 已更新（describe：${credentials.describe(channel)}）——零值（不落值；热生效：通道每次调用现取凭证）。`)
      sendJson(res, 200, {
        v: 1,
        ok: true,
        at: new Date().toISOString(),
        channel,
        status: credentials.describe(channel),
        hot: true,
        restartRequired: false,
        note: '已保存（热生效）——写盘 merge（0600）+ 内存同步，下一次模型调用即用新值。',
      })
      return true
    }

    return false
  }

  // R8 壳模型管理：authed 暴露（纯增量）——models-admin 复用同一条 web-token 闸（单实现）。
  return { handle, webTokenFile: webToken?.file ?? null, authed }
}
