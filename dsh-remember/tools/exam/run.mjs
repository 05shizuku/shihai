// 识海考卷跑分器（定案 F）：
//   node tools/exam/run.mjs [--frozen|--draft] [--file <memory.json>] [--json]
// 指标：R@5（期望条目进前五）+ MRR@5 + 分类别命中 + 负题命中（必须 0）。
// 负题判据（2026-11-22 F-fix 标定）：命中里最高 relevance ≥ NEG_FLOOR(0.5) 才算假命中。
//   标定依据（实测 53 题）：修前相对归一让负题全部 ≥0.6（炸）；修后绝对分负题落在
//   0.30–0.49（最弱正题 0.37、多数正题 ≥0.45——四个候选特征 bm/cov/topIdf/topShare
//   全部与正题重叠，单调重打分无法全 silencing，0.5 是「多词扎实命中才算候选」的
//   产品口径）。阈值版本化在 frozen.jsonl 的 fix 字段与 run.mjs 本头注，不悄悄改。
// 2026-11-22 F-fix 同步：跑卷器按生产口径戴 MIN_RELEVANCE 闸（searchNodes 同款
// `relevance < MIN_RELEVANCE` 跳过）——跑分必须 mirror 生产，不 mirror 就会替假命中报喜。
// exam-v1.1 修靶记录：#24 原靶 r_z46voe 已 superseded（她重写过同一句「自由」，
// 现役 r_132dgv4），靶改 r_132dgv4/r_14qykt3——冻结集只做版本化修正，不悄悄改。
// 纪律：--frozen 的题集已冻结（exam-v1），任何调参不许据它做——调参只许在 draft 上。
// 语义分叉注意（2026-11-28 立记；R2 R1D-06 更新 2026-11-29）：本跑分器读裸账
// （memory.json 全量节点，不滤 private、不带 conditions/跃升）。正题自 exam-v1.2 起
// 过 searchNodes 本体（生产闸 MIN_RELEVANCE + score×0.25+relevance 混合排序）——
// 「跑分必须 mirror 生产」的正题半边补齐；残余 gap：生产 recall 传四路激活 scoreOf
// （echo 轴在裸账不可复算），此处走 fallback rank，差距记 ADR-0007。负题维持
// NEG_FLOOR=0.5 的产品口径（标定见下头注，版本化不悄悄改）。
import { homedir } from 'node:os'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rankByQuery, MIN_RELEVANCE } from '../../../core/search.js'

/** 负题假命中线（2026-11-22 标定，见头注）：修后负题 top 全落 0.30–0.49，修前全 ≥0.6。 */
const NEG_FLOOR = 0.5
import { isSealed, searchNodes } from '../../../core/memory.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const dshHome = process.env.SHIHAI_HOME || process.env.DSH_HOME || join(process.env.USERPROFILE || homedir(), '.dsh')
const file = process.argv.includes('--file')
  ? process.argv[process.argv.indexOf('--file') + 1]
  : join(dshHome, '.dsh-remember', 'memory.json')
const draft = process.argv.includes('--draft')
const pub = process.argv.includes('--public') // 公开卷口径（批 pii 拆分，2026-11-26）：46 题，门按 B′ 判
const asJson = process.argv.includes('--json')
const gate = process.argv.includes('--gate')

const casesFile = join(HERE, pub ? 'frozen-public.jsonl' : draft ? 'draft.jsonl' : 'frozen.jsonl')
// R2（R1D-16）：草稿卷不存在给真话，不裸抛 ENOENT
if (!existsSync(casesFile)) {
  console.error(`考卷文件不在：${casesFile}${draft ? ' —— --draft 需要先建草稿卷 tools/exam/draft.jsonl（调参只许在草稿卷上做）' : ''}`)
  process.exit(1)
}
const cases = readFileSync(casesFile, 'utf8')
  .split(/\r?\n/)
  .filter((l) => l.trim())
  .map((l, i) => {
    try { return JSON.parse(l) } catch { console.error(`坏行跳过 #${i + 1}`); return null }
  })
  .filter(Boolean)

const raw = JSON.parse(readFileSync(file, 'utf8'))
const nodes = (Array.isArray(raw) ? raw : raw.nodes ?? []).filter((n) => n && !isSealed(n, Date.now()))

const pos = cases.filter((c) => !c.neg)
const neg = cases.filter((c) => c.neg)

let hits = 0
let mrrSum = 0
const rows = []
const byCat = new Map()
for (const c of pos) {
  // R2（R1D-06）：正题过 searchNodes 本体——生产闸（MIN_RELEVANCE 全量剔除）+ 生产排序
  // （score×0.25 + relevance 混合）。残余 gap 如实记：生产 recall 传四路激活 scoreOf，
  // 其 echo 轴在裸账不可复算，此处走 searchNodes 的 fallback rank——差距记 ADR-0007 追记。
  const hits5 = searchNodes(nodes, c.q, { limit: 5, now: Date.now() })
  const top5 = hits5.map((h) => `${h.node.id}(${h.relevance.toFixed(3)})`)
  const hitIdx = hits5.findIndex((h) => (c.expect ?? []).some((e) => h.node.id.startsWith(e)))
  const hit = hitIdx >= 0
  if (hit) { hits += 1; mrrSum += 1 / (hitIdx + 1) }
  const cat = byCat.get(c.cat) ?? { total: 0, hit: 0 }
  cat.total += 1
  if (hit) cat.hit += 1
  byCat.set(c.cat, cat)
  rows.push(`${hit ? '✔' : '✗'} ${c.q} → 期望 ${(c.expect ?? []).join('/')} ${hit ? `（第 ${hitIdx + 1} 位）` : `（未进前五；实际：${top5.join(' ') || '无'}）`} · ${c.why ?? ''}`)
}

let negHits = 0
for (const c of neg) {
  const ranked = [...rankByQuery(nodes, c.q).entries()]
      .filter(([, r]) => r.relevance >= MIN_RELEVANCE) // 生产闸（searchNodes 同款）
      .sort((a, b) => b[1].relevance - a[1].relevance)
  const over = ranked.filter(([, r]) => r.relevance >= NEG_FLOOR) // 负题判据：≥0.5 的才算假命中（标定见头注）
    const pass = over.length === 0
  if (!pass) negHits += 1
  rows.push(`${pass ? '✔' : '✗'} [负题] ${c.q} → ${pass ? '正确沉默' : `不该命中却命中：${ranked.slice(0, 3).map(([n, r]) => `${n.id}(${r.relevance.toFixed(3)})`).join(' ')}`}`)
}

const r5 = pos.length ? hits / pos.length : 0
const mrr = pos.length ? mrrSum / pos.length : 0
const summary = {
  suite: pub ? 'frozen-public' : draft ? 'draft' : 'frozen',
  ledger: nodes.length,
  cases: cases.length,
  recallAt5: Number(r5.toFixed(3)),
  mrrAt5: Number(mrr.toFixed(3)),
  negativeHits: negHits,
  byCategory: [...byCat.entries()].map(([cat, v]) => ({ cat, hit: v.hit, total: v.total })),
}

if (gate) {
  // 双门账（批 pii 拆分，ADR-0007）：本地全卷按 B″−0.05，公开卷按 B″′−0.05——两本门账分记、互不漂移。
  // R2（R1D-06，2026-11-29）：runner 升 exam-v1.2（正题 mirror 生产 searchNodes），基线按新口径重立
  // （旧 exam-v1.1 口径的 B/B′ 进 ADR-0007 历史行，不再可比）。
  const GATES = {
    frozen: { r5: 0.825, mrr: 0.596, why: 'B″ − 0.05（B″ = 0.875/0.646/负题 0，53 题全卷，exam-v1.2 mirror 口径 2026-11-29 立数；旧 exam-v1.1 口径 B=0.938/0.739 不可比，见 ADR-0007）' },
    'frozen-public': { r5: 0.804, mrr: 0.576, why: 'B″′ − 0.05（B″′ = 0.854/0.626/负题 0，46 题公开卷，exam-v1.2 mirror 口径 2026-11-29 立数）' },
  }
  const g = GATES[summary.suite] ?? GATES.frozen
  const pass = summary.recallAt5 >= g.r5 && summary.mrrAt5 >= g.mrr && summary.negativeHits === 0
  console.log(`[门·${summary.suite}] R@5 ≥ ${g.r5} && MRR@5 ≥ ${g.mrr} && 负题 0 → ${pass ? 'PASS' : 'FAIL'}（账本 ${summary.ledger} 条；${g.why}）`)
  process.exitCode = pass ? 0 : 1
}

if (asJson) {
  console.log(JSON.stringify({ ...summary, rows }, null, 2))
} else {
  console.log(`账本 ${nodes.length} 条 · 考卷 ${cases.length} 题（正 ${pos.length}/负 ${neg.length}）`)
  console.log(`R@5 = ${hits}/${pos.length} = ${summary.recallAt5} · MRR@5 = ${summary.mrrAt5} · 负题命中 = ${negHits}/${neg.length}（必须 0）`)
  for (const [cat, v] of byCat) console.log(`  ${cat}: ${v.hit}/${v.total}`)
  for (const r of rows) console.log(r)
}
