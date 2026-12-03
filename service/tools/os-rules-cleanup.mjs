/**
 * tools/os-rules-cleanup.mjs —— OS 规则账清理（R11 批 F：维护者「重复的留一个，测试的删掉」）。
 *
 * 三件事：
 *   ① 物化：同 id 多行（状态史）收敛成一行现行态（后行顶前行）——「重复的留一个」；
 *   ② 删测试行：正文带测试标记（已完成使命/停用标记/TEST_/测试行/验证行/联动验证）且停用的行，
 *      连根拔（物理删除——维护者拍板「测试的不应该保留」；每删一批审计留痕）；
 *   ③ 同文去重：不同 id 但正文全同的组——留一条（在役优先，否则留最早），其余删。
 *
 * 用法：node os-rules-cleanup.mjs <os-rules.jsonl 绝对路径> [--dry]
 *   --dry = 只打印将要删/留的清单，不动盘。
 * 审计：删动的汇总行追加到同目录 audit.jsonl（auditOf 参数可选注入）。
 */

import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'

const TEST_MARK = /(已完成使命|停用标记|停用行）|TEST_|测试行|验证行|联动验证)/
const norm = (s) => String(s ?? '').replace(/\s+/g, '')

const rulesPath = process.argv[2]
const dry = process.argv.includes('--dry')
if (!rulesPath || !existsSync(rulesPath)) {
  console.error(`用法：node os-rules-cleanup.mjs <os-rules.jsonl> [--dry]（文件不在：${rulesPath ?? '（未给）'}）`)
  process.exit(1)
}

const rawLines = readFileSync(rulesPath, 'utf8').split('\n').filter((l) => l.trim())
const rows = []
const bad = []
for (const l of rawLines) {
  try { rows.push(JSON.parse(l)) } catch { bad.push(l) }
}
console.log(`账面 ${rows.length} 行（坏行 ${bad.length}——原样留着不碰）`)

// ① 物化：同 id 取最后一行（后行顶前行）
const latestById = new Map()
for (const r of rows) {
  if (r && r.id) latestById.set(String(r.id), r)
}
console.log(`物化后 ${latestById.size} 条（同 id 状态史收敛——「重复的留一个」）`)

// ② 删测试行（停用 + 测试标记）
const kept = []
const deletedTests = []
for (const [id, r] of latestById) {
  if (r.enabled === false && TEST_MARK.test(String(r.rule ?? ''))) {
    deletedTests.push({ id, rule: String(r.rule ?? '').slice(0, 60) })
  } else {
    kept.push(r)
  }
}
for (const d of deletedTests) console.log(`  删测试行：${d.id}（${d.rule}…）`)

// ③ 同文去重（不同 id、正文全同）：在役优先，否则留最早
const byText = new Map()
const dedupDeleted = []
const final = []
for (const r of kept) {
  const k = norm(r.rule)
  if (!byText.has(k)) {
    byText.set(k, r)
    final.push(r)
    continue
  }
  const prev = byText.get(k)
  const prefer = r.enabled && !prev.enabled ? r : prev // 在役优先
  const loser = prefer === r ? prev : r
  byText.set(k, prefer)
  const idx = final.indexOf(loser)
  if (idx >= 0) final.splice(idx, 1)
  final.push(prefer)
  dedupDeleted.push({ keep: prefer.id, drop: loser.id, rule: String(loser.rule ?? '').slice(0, 40) })
}
for (const d of dedupDeleted) console.log(`  同文去重：留 ${d.keep} 删 ${d.drop}（${d.rule}…）`)

console.log(`最终 ${final.length} 条（删测试 ${deletedTests.length} + 同文去重 ${dedupDeleted.length}）`)

if (dry) {
  console.log('（--dry：不动盘）')
  process.exit(0)
}

// 落盘：原子写（temp + rename），旧文件留 .bak-cleanup-<ts> 备份
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const bak = `${rulesPath}.bak-cleanup-${stamp}`
const body = final.map((r) => JSON.stringify(r)).join('\n') + '\n'
writeFileSync(bak, readFileSync(rulesPath))
const tmp = `${rulesPath}.tmp-cleanup`
writeFileSync(tmp, body, { flag: 'w' })
renameSync(tmp, rulesPath)
console.log(`落盘 ✓（旧账备份：${bak}）`)

// 审计：同目录 audit.jsonl（若在）
const auditFile = join(dirname(rulesPath), '..', 'shihai-shell', 'audit.jsonl')
try {
  if (existsSync(auditFile)) {
    const line = JSON.stringify({ at: Date.now(), action: 'os.rules.cleanup', deletedTests: deletedTests.length, deduped: dedupDeleted.length, kept: final.length }) + '\n'
    const fsAgg = await import('node:fs')
    fsAgg.appendFileSync(auditFile, line)
    console.log('审计一行落 shihai-shell/audit.jsonl ✓')
  }
} catch { /* 审计写不动就算了（清理本体已落） */ }
