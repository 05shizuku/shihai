// AMIKAR 手术脚本 v3 · task-11 · Amikar 2026-12-07
// 用法（仓库根）：node shell/web/amikar-surgery.js
// 特性：幂等（每刀独立检查「已是最终态」）、并行兼容（只动自己的锚点）、部分成功也落盘报真话。
const fs = require('fs')
const p = 'shell/web/index.html'
let s = fs.readFileSync(p, 'utf8')
const log = []

// —— CSS 刀：AMIKAR-POLISH 段整体刷新到最新（存在则替换，不存在则注入） ——
const css = fs.readFileSync('shell/web/amikar-polish.css', 'utf8')
const reCss = /\/\* AMIKAR-POLISH[\s\S]*?\n<\/style>/
if (reCss.test(s)) { s = s.replace(reCss, css + '\n</style>'); log.push('CSS 段已刷新（' + css.length + ' 字符）') }
else if (s.includes('</style>')) { s = s.replace('</style>', '\n' + css + '\n</style>'); log.push('CSS 段已注入（' + css.length + ' 字符）') }
else { console.log('找不到 </style> 锚点，中止（未写盘）。'); process.exit(1) }

// —— 刀 1：renderChat 头部「新消息 diff」逻辑 ——
const a1old = "let rows=s.rows||[],lastUserId=[...rows].reverse().find(r=>r.kind==='user'&&r.id)?.id;"
const a1new = a1old + "let seenAll=S._seen||(S._seen={}),firstRender=!seenAll[S.activeSid],seenSet=seenAll[S.activeSid]||(seenAll[S.activeSid]=new Set());let fresh=firstRender?[]:rows.filter(r=>r.id&&!seenSet.has(r.id));fresh.forEach(r=>seenSet.add(r.id));let freshIds=new Set(fresh.map(r=>r.id));"
if (s.includes(a1new)) log.push('刀1 diff 逻辑：已在（跳过）')
else if (s.includes(a1old)) { s = s.replace(a1old, a1new); log.push('刀1 diff 逻辑：已接') }
else log.push('⚠ 刀1 锚点未命中')

// —— 刀 2：article class 接 msg-enter ——
const a2old = "<article class=\"message ${r.kind==='user'?'user':''}\">"
const a2new = "<article class=\"message ${r.kind==='user'?'user':''}${r.id&&freshIds.has(r.id)?' msg-enter':''}\">"
if (s.includes(a2new)) log.push('刀2 msg-enter：已在（跳过）')
else if (s.includes(a2old)) { s = s.replace(a2old, a2new); log.push('刀2 msg-enter：已接') }
else log.push('⚠ 刀2 锚点未命中')

// —— 刀 3：tool-event 状态 class + 圆点标 ——
const a3old = "<div class=\"tool-event\">${r.ok?'✓':'!'}　"
const a3new = "<div class=\"tool-event ${r.ok?'tool-ok':'tool-err'}\"><span class=\"tool-mark\">${r.ok?'✓':'!'}</span>　"
if (s.includes(a3new)) log.push('刀3 tool-event：已在（跳过）')
else if (s.includes(a3old)) { s = s.replace(a3old, a3new); log.push('刀3 tool-event：已接') }
else log.push('⚠ 刀3 锚点未命中')

// —— 刀 4：「正在回应」包 busy-text ——
const a4old = "${s.busy?'· 正在回应':''}"
const a4new = "${s.busy?'· <span class=\"busy-text\">正在回应</span>':''}"
if (s.includes(a4new)) log.push('刀4 busy-text：已在（跳过）')
else if (s.includes(a4old)) { s = s.replace(a4old, a4new); log.push('刀4 busy-text：已接') }
else log.push('⚠ 刀4 锚点未命中')

// —— 刀 5（第三批）：输入框自适应高度（挂进 document input 委托，架构合拍） ——
const a5old = "document.addEventListener('input',ev=>{if(ev.target.id==='bookSearch')searchBooksInput(ev.target.value);});"
const a5new = "document.addEventListener('input',ev=>{if(ev.target.id==='bookSearch')searchBooksInput(ev.target.value);if(ev.target.id==='chatInput'){ev.target.style.height='auto';ev.target.style.height=Math.min(ev.target.scrollHeight,140)+'px'}});"
if (s.includes(a5new)) log.push('刀5 自适应高度：已在（跳过）')
else if (s.includes(a5old)) { s = s.replace(a5old, a5new); log.push('刀5 自适应高度：已接') }
else log.push('⚠ 刀5 锚点未命中——input 委托行可能被改过')

// —— 刀 6（第三批）：消息时间相对化（悬浮 title 看绝对时间；timeAgo 已有，接上就用） ——
const a6old = "${r.kind==='user'?'你':'Amikar'} · ${stamp(r.at)}"
const a6new = "${r.kind==='user'?'你':'Amikar'} · <span title=\"${stamp(r.at)}\">${timeAgo(r.at)}</span>"
if (s.includes(a6new)) log.push('刀6 相对时间：已在（跳过）')
else if (s.includes(a6old)) { s = s.replace(a6old, a6new); log.push('刀6 相对时间：已接') }
else log.push('⚠ 刀6 锚点未命中——msg-head 模板可能被改过')

fs.writeFileSync(p, s)
console.log('手术 v3 完成：\n' + log.map(l => '  · ' + l).join('\n'))
