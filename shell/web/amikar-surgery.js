// AMIKAR 手术脚本 v5 · task-11 · Amikar 2026-12-07
// 用法（仓库根）：node shell/web/amikar-surgery.js
// v5 改进：CSS 刀自愈式（先删光全部 AMIKAR-POLISH 旧段——无论几份、什么格式——再注入一份最新，
//          对任意历史状态收敛）；JS 刀锚点随维护者并行改动更新（v4 教训：委托行被 collabGoal 分支覆盖）。
const fs = require('fs')
const p = 'shell/web/index.html'
let s = fs.readFileSync(p, 'utf8')
const log = []

// —— CSS 刀（自愈式）：删光旧段 → 注入最新一份 ——
const css = fs.readFileSync('shell/web/amikar-polish.css', 'utf8')
const reDel = /\/\* AMIKAR-POLISH[\s\S]*?\*\//g
let removed = 0
s = s.replace(reDel, () => { removed++; return '' })
if (!s.includes('</style>')) { console.log('找不到 </style>，中止。'); process.exit(1) }
s = s.replace('</style>', '\n' + css + '\n</style>')
log.push('CSS：清除旧段 ' + removed + ' 份，注入最新 1 份（' + css.length + ' 字符）')

// —— 刀 1：renderChat 新消息 diff ——
const a1old = "let rows=s.rows||[],lastUserId=[...rows].reverse().find(r=>r.kind==='user'&&r.id)?.id;"
const a1new = a1old + "let seenAll=S._seen||(S._seen={}),firstRender=!seenAll[S.activeSid],seenSet=seenAll[S.activeSid]||(seenAll[S.activeSid]=new Set());let fresh=firstRender?[]:rows.filter(r=>r.id&&!seenSet.has(r.id));fresh.forEach(r=>seenSet.add(r.id));let freshIds=new Set(fresh.map(r=>r.id));"
if (s.includes(a1new)) log.push('刀1：已在')
else if (s.includes(a1old)) { s = s.replace(a1old, a1new); log.push('刀1：已接') }
else log.push('⚠ 刀1 锚点未命中')

// —— 刀 2：article msg-enter ——
const a2old = "<article class=\"message ${r.kind==='user'?'user':''}\">"
const a2new = "<article class=\"message ${r.kind==='user'?'user':''}${r.id&&freshIds.has(r.id)?' msg-enter':''}\">"
if (s.includes(a2new)) log.push('刀2：已在')
else if (s.includes(a2old)) { s = s.replace(a2old, a2new); log.push('刀2：已接') }
else log.push('⚠ 刀2 锚点未命中')

// —— 刀 3：tool-event 状态 class ——
const a3old = "<div class=\"tool-event\">${r.ok?'✓':'!'}　"
const a3new = "<div class=\"tool-event ${r.ok?'tool-ok':'tool-err'}\"><span class=\"tool-mark\">${r.ok?'✓':'!'}</span>　"
if (s.includes(a3new)) log.push('刀3：已在')
else if (s.includes(a3old)) { s = s.replace(a3old, a3new); log.push('刀3：已接') }
else log.push('⚠ 刀3 锚点未命中')

// —— 刀 4：busy-text ——
const a4old = "${s.busy?'· 正在回应':''}"
const a4new = "${s.busy?'· <span class=\"busy-text\">正在回应</span>':''}"
if (s.includes(a4new)) log.push('刀4：已在')
else if (s.includes(a4old)) { s = s.replace(a4old, a4new); log.push('刀4：已接') }
else log.push('⚠ 刀4 锚点未命中')

// —— 刀 5（v5 更新锚点）：输入框自适应高度——挂在维护者的新委托行（含 collabGoal 分支）上 ——
const a5old = "document.addEventListener('input',ev=>{if(ev.target.id==='bookSearch')searchBooksInput(ev.target.value);if(ev.target.id==='collabGoal')S.collabDraft=ev.target.value;});"
const a5new = "document.addEventListener('input',ev=>{if(ev.target.id==='bookSearch')searchBooksInput(ev.target.value);if(ev.target.id==='collabGoal')S.collabDraft=ev.target.value;if(ev.target.id==='chatInput'){ev.target.style.height='auto';ev.target.style.height=Math.min(ev.target.scrollHeight,140)+'px'}});"
if (s.includes(a5new)) log.push('刀5：已在')
else if (s.includes(a5old)) { s = s.replace(a5old, a5new); log.push('刀5：已接（维护者新行上追加）') }
else log.push('⚠ 刀5 锚点未命中——委托行又被改过？grep addEventListener 看现状')

// —— 刀 6：消息时间相对化 ——
const a6old = "${r.kind==='user'?'你':'Amikar'} · ${stamp(r.at)}"
const a6new = "${r.kind==='user'?'你':'Amikar'} · <span title=\"${stamp(r.at)}\">${timeAgo(r.at)}</span>"
if (s.includes(a6new)) log.push('刀6：已在')
else if (s.includes(a6old)) { s = s.replace(a6old, a6new); log.push('刀6：已接') }
else log.push('⚠ 刀6 锚点未命中')

// —— 刀 7：busy 三点跳动 ——
const a7old = "${content||empty('这本会话册还没有消息','写下第一句话，新的会话记录会追加在这里。')}"
const a7new = "${content}${s.busy?'<div class=\"typing-dots\"><i></i><i></i><i></i></div>':(content?'':empty('这本会话册还没有消息','写下第一句话，新的会话记录会追加在这里。'))}"
if (s.includes(a7new)) log.push('刀7：已在')
else if (s.includes(a7old)) { s = s.replace(a7old, a7new); log.push('刀7：已接') }
else log.push('⚠ 刀7 锚点未命中')

fs.writeFileSync(p, s)
console.log('手术 v5 完成：\n' + log.map(l => '  · ' + l).join('\n'))
