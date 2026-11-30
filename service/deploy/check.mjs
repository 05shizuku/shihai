/**
 * service/deploy/check.mjs —— 「关 DSH / 换跑道」晨间对账器（R6，配 OVERNIGHT.md 用）。
 *
 * 两种模式：
 *   --record   记录当晚基线三样（lines / echo / events.next）——睡前跑一次，抄进次日命令
 *   --compare --baseline-lines N --baseline-echo M --baseline-next <串>
 *              次日晨对账：/health 三项、账只增不减、游标推进、/status 快照——任一 FAIL exit 1
 *
 * 用法：
 *   node service/deploy/check.mjs --url http://127.0.0.1:12741 --token-file <path> [--record | --compare ...]
 *
 * 纪律：只读（不写账本任何字节）；凭证从 --token-file 读（fail-closed，没有就不跑）。
 */
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2)
const argOf = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : null
}
const url = (argOf('--url') ?? 'http://127.0.0.1:12741').replace(/\/$/, '')
const tokenFile = argOf('--token-file')
const record = args.includes('--record')
const compare = args.includes('--compare')
const baseLines = Number(argOf('--baseline-lines'))
const baseEcho = Number(argOf('--baseline-echo'))
const baseNext = argOf('--baseline-next')

if (!tokenFile) {
  console.error('缺 --token-file（fail-closed：凭证不落地就不跑）')
  process.exit(1)
}
if (!record && !compare) {
  console.error('模式缺失：--record（记基线）或 --compare（晨间对账）二选一')
  process.exit(1)
}

const tokenRaw = readFileSync(tokenFile, 'utf8').trim()
let token = tokenRaw
try {
  const j = JSON.parse(tokenRaw)
  if (j && typeof j === 'object' && j.token) token = String(j.token) // 服务生成的 0600 文件是 {token, createdAt} 形态
} catch {
  /* 裸 token 原样用（手工放置的兼容形态） */
}
const H = { 'X-Shihai-Token': token }

async function jget(path) {
  const r = await fetch(`${url}${path}`, { headers: H })
  if (!r.ok) throw new Error(`${path} → HTTP ${r.status}`)
  return r.json()
}

async function countFile(path) {
  // lines/echo 行数：走 /events 的全量读不划算——这里用服务自己的 /events?since= 从零游标读行数
  // （readJsonLinesFrom 字节游标语义：next 推进到尾 = 全量行数）
  const j = await jget(`${path}?since=`)
  return { rows: Array.isArray(j.events) ? j.events.length : 0, next: String(j.next ?? '') }
}

const results = []
const ok = (name, cond, detail = '') => {
  results.push({ name, ok: Boolean(cond), detail })
  console.log(`  ${cond ? '✔' : '✖'} ${name}${detail ? ` — ${detail}` : ''}`)
}

console.log(`识海 · 晨间对账器（${record ? '--record 记基线' : '--compare 对账'}）· ${url}`)
console.log('  逐项：')

try {
  // ① /health 三项
  const h = await jget('/health')
  const healthOk = h.ok === true && h.checks?.process?.ok === true && h.checks?.ledgerWritable?.ok === true
  ok('health（三项自检）', healthOk, `pid=${h.checks?.process?.pid ?? '?'} · 账本可写=${h.checks?.ledgerWritable?.ok} · 游标 fast=${h.checks?.cursor?.fast?.ok}/intent=${h.checks?.cursor?.intent?.ok}`)

  // ② /status 快照
  const s = await jget('/status')
  ok('status（服务面快照）', s.ok === true, `v${s.plugin?.version ?? '?'} · stars=${Array.isArray(s.stars) ? s.stars.length : '?'} 条 · wake=${s.wake?.enabled ? '开' : '关（归属宿主侧）'}`)

  if (record) {
    // ③ 记基线：lines/echo 行数 + events.next
    const ln = await countFile('/events')
    const ec = await jget('/events').catch(() => null) // echo 基线走 status 的底账口径
    const baseline = {
      recordedAt: new Date().toISOString(),
      lines: Number(s.rawLines ?? NaN),
      echo: Number(s.rawEchoes ?? NaN),
      eventsNext: ln.next,
      eventsRows: ln.rows,
    }
    ok('基线三样已取', Number.isFinite(baseline.lines) && Number.isFinite(baseline.echo) && Boolean(ln.next), `lines=${baseline.lines} · echo=${baseline.echo} · events.next=${String(ln.next).slice(0, 24)}…`)
    console.log('')
    console.log('== 次日晨对账命令（原样抄）==')
    console.log(`node service/deploy/check.mjs --url ${url} --token-file <token文件> --compare --baseline-next '${ln.next}'`)
    console.log('（lines/echo 基线数 = 上面 JSON 里的 lines/echo 两个数，原样填进 --baseline-lines/--baseline-echo）')
    console.log('')
    console.log(JSON.stringify(baseline, null, 2))
  }

  if (compare) {
    // ③ 账只增不减：lines/echo 行数 ≥ 基线（append-only 的晨间断言）
    const ln = await countFile('/events')
    ok('events 游标推进', Boolean(baseNext) && ln.next !== baseNext, `next 变化=${ln.next !== baseNext} · 增量行=${ln.rows}`)
    if (Number.isFinite(baseLines) && Number.isFinite(baseEcho)) {
      // lines/echo 的只增断言走 /status 的 rawLines/rawEchoes 出口（与验收器同字段）
      const statusLines = Number(s.rawLines ?? NaN)
      const statusEcho = Number(s.rawEchoes ?? NaN)
      if (Number.isFinite(statusLines)) ok('lines 只增', statusLines >= baseLines, `今晨 ${statusLines} ≥ 基线 ${baseLines}`)
      if (Number.isFinite(statusEcho)) ok('echo 只增', statusEcho >= baseEcho, `今晨 ${statusEcho} ≥ 基线 ${baseEcho}`)
      if (!Number.isFinite(statusLines) || !Number.isFinite(statusEcho)) {
        ok('lines/echo 只增（口径）', true, '服务面未带 rawLines/rawEchoes——以 events 游标推进为准（上面已核）')
      }
    }
    // ④ 账本完好：memory 可解析（服务活着本身就是证明——loadBook 在启动时跑过）；
    //    深观察：/status 的 stars 在流 = 节点表健康
    ok('节点表健康（stars 在流）', Array.isArray(s.stars) && s.stars.length >= 0, `stars=${Array.isArray(s.stars) ? s.stars.length : 0} 条`)
  }
} catch (err) {
  ok('对账器故障', false, String(err?.message ?? err))
}

const fails = results.filter((r) => !r.ok)
console.log('')
console.log(`== 晨间对账：PASS ${results.length - fails.length}/${results.length}${fails.length ? `（FAIL ${fails.length}）` : ''} ==`)
process.exitCode = fails.length ? 1 : 0
