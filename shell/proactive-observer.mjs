/**
 * shell/proactive-observer.mjs —— 主动理由观察器（R12 批 B，主动性重构设计书 §5）。
 *
 * 职责：从已有数据里**发现候选理由**，不决定是否行动（decision 的事）、不发送（delivery 的事）。
 * 只读：记忆（12741 服务 /recall，kind=open）、会话册（尾窗行）、身体（事件流只读——阶段 B 纯观察零意图）。
 *
 * 阶段 B 三源（设计书 §5.1 + 评审拍板）：
 *   · memory 源：/recall?kind=open（未结事/约定）→ remembered_commitment 候选。
 *     证据引用 = 记忆节点 ID（拍板 3）；受众分域纪律（约束 A）：节点 audience 带 group:* →
 *     **跳过并记观察**（群证据不转私聊意图；群主动关闭）——统一事实≠共享全部记忆。
 *   · session 源：私聊册尾窗她自己的承诺语（等我/稍后/回头…给/发/补）→ meaningful_followup 候选。
 *     证据引用 = `册sid@行at`（单调 at = 稳定行标识）。只认她自己的承诺，不猜对方心理（§5.2 规则 4）。
 *   · body 源：**零意图**（§5.3 验收：只有身体波动，没有具体理由，不生成必须联系的意图）——
 *     只记观察行数，供 audit 统计「观察了多少、为什么没出候选」。
 *
 * A+ 捕获通道（主动性 A+ 立项文档「第一个具体用例：好奇自动捕获」2026-12-05）：
 *   · session 源的第二产出 = **captures**（记忆写入候选，不是联系候选）——她自己的话里冒出
 *     未解之问（我想知道/很好奇/想知道为什么…）→ 捕获为 {kind:'curiosity', context, text}。
 *     写入由管线层执行（走记忆服务 /remember）——观察器零副作用纪律不破（只输出不动手）。
 *     判定 conservative：只认她**明确说出想知道**的句子，不猜沉默里的好奇。
 *
 * 发现纪律（设计书 §5.2）：候选必须带来源与证据引用；记忆不可用 = 跳过并记原因（不伪造理由）；
 * 目标册解析不出 = 不生成可执行意图（A7）。
 */
/** 她自己的承诺语标记（保守集——只认明确的自承诺，不猜对方）。 */
const SELF_COMMIT_RE = /(等我|稍后|回头|之后|待会儿)[^。！？\n]{0,24}(给|发|告诉|补|整理|发你|查)/

/**
 * A+ 好奇捕获（保守集）：她自己明确说出「想知道」的句子——
 * 「我想知道X」「很好奇X」「想知道为什么X」族。不猜反问（「为什么不呢」歧义）、不猜他人之问。
 */
const CURIOSITY_RE = /(我想知道[^。！？\n]{2,60}|很好奇[^。！？\n]{2,60}|想知道为什么[^。！？\n]{2,60})/

/**
 * createObserver({ cfg, sessions, service, log, now, alive, targetScene, watermark })
 * service.recallOpen() → 记忆节点数组（或 null = 服务不可用——诚实跳过不伪造）。
 * watermark()/{set(at)}：会话源扫描水位（只看上次扫过之后的新行——重复扫描不重复产候选的另一半）。
 */
export function createObserver({ cfg = {}, sessions = null, service = null, log = () => {}, now = () => Date.now(), alive = null, targetScene = '', watermark = null }) {
const windowMinutes = Math.max(5, Number(cfg.observeWindowMinutes) || 240) // 会话源尾窗（4h 缺省）
const capturePerScan = Math.max(1, Number(cfg.curiosityCaptureMax) || 2) // A+：单拍捕获上限（防爆发）

/** 目标册解析（urge-hook resolveScene 同款顺序——最近 qq-private 册；解析不出 = null）。 */
function resolveTargetScene() {
const explicit = String(targetScene ?? '').trim()
if (explicit) return explicit
try {
const books = (sessions?.list?.() ?? [])
.filter((b) => typeof b?.sid === 'string' && b.sid.startsWith('qq-private-'))
.filter((b) => Number(b?.lastAt) > 0)
.sort((a, b) => (Number(b.lastAt) || 0) - (Number(a.lastAt) || 0))
if (books.length) {
const uid = books[0].sid.slice('qq-private-'.length)
if (uid) return `private:${uid}`
}
} catch { /* 读不出走 null（A7：不生成可执行意图） */ }
return null
}

/** memory 源：未结事 → 候选（受众分域纪律在内）。目标册解析不出 = 零候选（A7）。 */
async function scanMemory(targetScene) {
const out = { candidates: [], observations: [], skipped: [] }
if (!targetScene) {
out.observations.push({ source: 'memory', why: '目标册解析不出——不生成可执行意图（A7）' })
return out
}
if (!service || typeof service.recallOpen !== 'function') {
out.observations.push({ source: 'memory', why: 'service.recallOpen 不在场——记忆源跳过（不伪造理由，§5.2 规则 7）' })
return out
}
let nodes = null
try {
nodes = await service.recallOpen()
} catch (err) {
out.observations.push({ source: 'memory', why: `记忆不可用（${String(err?.message ?? err).slice(0, 80)}）——跳过不伪造（§5.2 规则 7）` })
return out
}
if (!Array.isArray(nodes)) {
out.observations.push({ source: 'memory', why: '记忆源返回非数组——跳过不伪造' })
return out
}
for (const node of nodes) {
const aud = String(node.audience ?? '')
// 约束 A（受众分域）：群域证据不转私聊意图；群主动关闭 → 跳过并记观察。
if (aud.startsWith('group:')) {
out.skipped.push({ source: 'memory', id: node.id, why: `受众=${aud}——群证据不转私聊意图（约束 A），群主动关闭（cfg.groupEnabled=false）` })
continue
}
const summary = String(node.text ?? '').replace(/\s+/g, ' ').slice(0, 80)
if (!summary) {
out.skipped.push({ source: 'memory', id: node.id, why: '节点正文空——无法形成理由摘要' })
continue
}
out.candidates.push({
source: 'memory',
reasonCode: 'remembered_commitment',
action: 'fulfill_commitment',
target: { channel: 'qq', scene: targetScene },
reason: { summary: `未结事：${summary}`, evidenceRefs: [String(node.id ?? '')].filter(Boolean) },
priority: 'normal',
urgency: 'low',
})
}
return out
}

/** session 源：私聊册尾窗她自己的承诺 → 候选；她自己的未解之问 → curiosity 捕获（A+）。 */
function scanSession(targetScene) {
const out = { candidates: [], captures: [], observations: [], skipped: [] }
if (!sessions || typeof sessions.deriveRows !== 'function' || !targetScene) {
out.observations.push({ source: 'session', why: !targetScene ? '目标册解析不出——不生成可执行意图（A7）' : 'sessions 不在场——会话源跳过' })
return out
}
let sid
try {
sid = sessions.sidFor({ channel: 'qq', scene: targetScene })
} catch {
out.observations.push({ source: 'session', why: 'sid 解析失败——会话源跳过' })
return out
}
let rows = []
try {
rows = sessions.deriveRows(sid).rows
} catch {
out.observations.push({ source: 'session', why: `册 ${sid} 读不出——会话源跳过（不伪造）` })
return out
}
const since = Number(watermark?.get?.() ?? 0) || now() - windowMinutes * 60_000
let scanned = 0
for (const r of rows) {
const at = Number(r.at) || 0
if (at <= since) continue
scanned++
if (r.kind !== 'assistant') continue
const text = String(r.text ?? '')
if (!text) continue
// A+ 好奇捕获：她自己说出「想知道」→ 捕获为记忆写入候选（不是联系候选）
if (CURIOSITY_RE.test(text) && out.captures.length < capturePerScan) {
const m = CURIOSITY_RE.exec(text)
const phrase = String(m[1] ?? '').replace(/\s+/g, ' ').trim()
out.captures.push({
source: 'session',
kind: 'curiosity',
context: phrase.slice(0, 30),
text: phrase.slice(0, 80),
evidenceRefs: [`${sid}@${at}`],
at,
})
}
if (!SELF_COMMIT_RE.test(text)) continue
const m2 = SELF_COMMIT_RE.exec(text)
const summary = text.replace(/\s+/g, ' ').slice(0, 80)
out.candidates.push({
source: 'session',
reasonCode: 'meaningful_followup',
action: 'continue_topic',
target: { channel: 'qq', scene: targetScene },
reason: { summary: `自己的承诺：${summary}（「${m2[1]}…」）`, evidenceRefs: [`${sid}@${at}`] },
priority: 'normal',
urgency: 'low',
})
}
out.observations.push({ source: 'session', why: `尾窗扫了 ${scanned} 行（水位 ${new Date(since).toISOString()}）——承诺标记候选 ${out.candidates.length}、好奇捕获 ${out.captures.length}` })
return out
}

/**
 * 一轮扫描。返回 { candidates, captures, observations, skipped, targetScene, bodyNote }。
 * 纯观察——返回值交给上层（管线）进 intent/decision/audit/**capture 写入**；本件零副作用（只读纪律）。
 */
async function scan() {
if (typeof alive === 'function' && !alive()) {
return { candidates: [], captures: [], observations: [{ source: 'observer', why: '壳锁不在手——观察器不自扫' }], skipped: [], targetScene: null, bodyNote: '' }
}
const targetScene = resolveTargetScene()
const mem = await scanMemory(targetScene)
const ses = targetScene ? scanSession(targetScene) : { candidates: [], captures: [], observations: [{ source: 'session', why: '目标册解析不出——不生成可执行意图（A7）' }], skipped: [] }
// body 源：**阶段 B 暂不接入**（二轮终审 P2 拍板：保持身体核隔离优先于名义观察）——
// 不读身体事件流/状态，零意图、零写核；阶段 C/E 评审决定是否接只读数据源。
const bodyNote = 'body 源：暂不接入（阶段 B 范围决策）——零意图、零写核、不读身体数据；只有身体波动没有具体理由不生成联系意图（§5.3）'
return {
candidates: [...mem.candidates, ...ses.candidates],
captures: [...ses.captures],
observations: [...mem.observations, ...ses.observations, { source: 'body', why: bodyNote }],
skipped: [...mem.skipped, ...ses.skipped],
targetScene,
bodyNote,
}
}

return { scan, resolveTargetScene }
}
