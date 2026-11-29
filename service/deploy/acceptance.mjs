#!/usr/bin/env node
/**
 * service/deploy/acceptance.mjs —— 「关 DSH 验收」curl 全流程验收器（R5 验收准备件）。
 *
 * 对应 docs/G2-服务层-施工稿.md §0.6：关 DSH 验收 = 服务独立进程跑 curl 全流程 +
 * 跑一晚账照长。本器是前半件（全流程打点）的自动化：按 §0.6 顺序逐路由打真服务的
 * 十三条路由（health → status → remember 带 refs → recall → sections?audience= →
 * events → narrate → transform → vikarma → forget → memory_list / emotion_state /
 * emotion_tune，外加 events?since= 的游标推进复查），每步断言（HTTP 200 + 回执形状 +
 * v:1 信封 + ok），末尾打 PASS/FAIL 总账与逐项明细；fail-closed——任何一步 FAIL → exit 1。
 *
 * 纪律（§0.6 + R5 任务书）：
 *   · 只读探针与写探针分离：写类步骤打的每一条都带「验收探针 <runId>」标记
 *     （runId = 8 位随机十六进制，整轮唯一）；读类步骤一个字节都不写。
 *   · --cleanup：把本次验收写入的节点逐条 forget（mode:'seal' 按住——账本没有删除
 *     原语，「淡不等于删」是账本公理，core/memory.js 头注三条不变量之二；按住 =
 *     不再进 recall / sections 的现行面）并双向复查：普通 recall 不可见 +
 *     include_sealed=true 仍在账——真账照长、账可复核、不留现行垃圾。
 *     vikarma 行（vk_）与情绪调系数行（t_）是流账不是节点，forget 够不着，
 *     属验收的正常留痕（随账照长，/events 的 vikarma 流看得见）。
 *   · 本器只打 HTTP 面，不碰文件系统真账；不自动读默认 token 文件——token 必须显式给。
 *   · --selftest：自起临时 home + 随机口的真服务（service/server.mjs 的 startServer）
 *     跑同一套全流程断言（含写入与 forget 清理），全绿 exit 0——这是验收器自己的测试，
 *     临时目录跑完即清，绝不碰真 home。
 *
 * 用法：
 *   node service/deploy/acceptance.mjs --url http://127.0.0.1:12741 --token <token> [--cleanup]
 *   node service/deploy/acceptance.mjs --url http://127.0.0.1:12741 --token-file <token文件> [--cleanup]
 *   node service/deploy/acceptance.mjs --selftest
 *   node service/deploy/acceptance.mjs --help
 *
 * 执行时点：真机验收 = 维护者排停机窗口后的手动动作（步骤见 deploy/OVERNIGHT.md，
 * 回滚见 deploy/rollback.md）。本器本身不知道也不会去碰真 home 在哪。
 *
 * R5 验收准备件（「关 DSH 验收」执行面施工）。
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

const HTTP_TIMEOUT_MS = 8000
/** 一次 JSON 请求的超时（毫秒）。服务在但不答 = 8 秒后按 FAIL 记，不挂死验收。 */

/* ---------------------------------------------------------------- 参数面 */

function parseArgs(argv) {
  const out = { url: '', token: '', tokenFile: '', cleanup: false, selftest: false, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--help' || a === '-h') out.help = true
    else if (a === '--cleanup') out.cleanup = true
    else if (a === '--selftest') out.selftest = true
    else if (a === '--url') out.url = String(argv[(i += 1)] ?? '')
    else if (a === '--token') out.token = String(argv[(i += 1)] ?? '')
    else if (a === '--token-file') out.tokenFile = String(argv[(i += 1)] ?? '')
    else return { ok: false, error: `不认识的参数：${a}（--help 看用法）` }
  }
  return { ok: true, args: out }
}

function printHelp() {
  console.log(`识海 · 「关 DSH 验收」curl 全流程验收器（R5 验收准备件）

用法：
  node service/deploy/acceptance.mjs --url http://127.0.0.1:12741 --token <token> [--cleanup]
  node service/deploy/acceptance.mjs --url http://127.0.0.1:12741 --token-file <token文件> [--cleanup]
  node service/deploy/acceptance.mjs --selftest
  node service/deploy/acceptance.mjs --help

参数：
  --url <base>        服务根，如 http://127.0.0.1:12741（必填，selftest 除外）
  --token <token>     X-Shihai-Token 的值（与 --token-file 二选一；不给 = 拒打，fail-closed）
  --token-file <路径> 从 JSON 文件读 token（{"token":...}；服务首启动写在
                      <home>/.dsh-remember/service-token.json，把 <home> 换成你的家目录）
  --cleanup           末尾把本次验收写入的节点逐条 forget（mode:'seal' 按住）并复查：
                      普通 recall 不可见、include_sealed=true 仍在账——真账照长，不留现行垃圾。
                      跑一晚起服验收建议都带（清单见 service/deploy/OVERNIGHT.md）
  --selftest          自检：自起临时 home + 随机口真服务（startServer）跑全流程断言
                      （含写入/forget 清理），全绿 exit 0——不碰真 home，这是验收器自己的测试
  --help              本说明

打点顺序（施工稿 §0.6，13 路由全覆盖）：
  1  GET  /health              三项自检（进程/账本可写/游标新鲜）全绿
  2  GET  /status              面板回执形状 + 记基线（rawLines/rawEchoes）
  3  POST /remember            写·探针：主种子（带 changes/will_do，给 vikarma/transform 用）
  4  POST /remember            写·探针：refs 从条（引用主种子，验 refs 链）
  5  GET  /recall              q=<探针标记> 翻得到刚写的条
  6  GET  /sections?audience=  solo 轮：ok/v:1/audience/八段齐（七段+主池段）
  7  GET  /events              形状（{events,next}，事件对象 v:1）+ 记游标基线
  8  POST /narrate             写·探针：思量（refs 指主种子）
  9  POST /transform           写·探针：转识成智（w_ id）
  10 POST /vikarma             写·探针：违熏（reason=未触发）
  11 POST /forget             写·探针：把 refs 从条 mode:'fade' 淡出
  12 GET  /memory_list         列得到主种子
  13 GET  /emotion_state       情绪面形状（dominant 字符串）
  14 POST /emotion_tune       写·探针：调系数（id t_ 前缀）
  15 GET  /events?since=基线   游标推进：拿到本轮增量且 next 变了（§0.6「游标推进」的打点）

写探针标记：每条带「验收探针 <runId>」前缀（runId 整轮唯一），隔夜对账认得出是验收写的。
退出码：全绿 0；任何一步 FAIL（含清理失败）1——fail-closed。`)
}

/* ---------------------------------------------------------------- HTTP 面 */

/** 带 token 的 JSON 请求；超时/断连/非 JSON 一律按 { ok:false } 回来，由步骤自己判。 */
async function callApi(base, path, token, { method = 'GET', body } = {}) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), HTTP_TIMEOUT_MS)
  try {
    const res = await fetch(base + path, {
      method,
      headers: {
        'X-Shihai-Token': token,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    })
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      json = null
    }
    return { ok: true, code: res.status, json, raw: String(text).slice(0, 200) }
  } catch (err) {
    return { ok: false, code: 0, json: null, raw: String(err?.cause?.message ?? err?.message ?? err) }
  } finally {
    clearTimeout(timer)
  }
}

/** 断言原语：不满足即抛——步骤 runner 把它记成该步的 FAIL 与原因。 */
function check(cond, msg) {
  if (!cond) throw new Error(msg)
}

/** runId：8 位十六进制，整轮唯一；强保证至少一个字母（纯数字形会脏了号码哨兵的眼）。 */
function makeRunId() {
  for (;;) {
    const id = randomBytes(4).toString('hex')
    if (/[a-f]/.test(id)) return id
  }
}

/* ---------------------------------------------------------------- 全流程 */

/**
 * 跑一轮全流程。返回 { ok, results, baseline, runId, marker, writtenIds }。
 * results = [{name, kind, ok, detail}]；baseline = { rawLines, rawEchoes, eventsNext }。
 * 任何一步抛错都记 FAIL 后继续走完——总账要全貌，fail-closed 只管退出码。
 */
async function runFlow({ base, token, cleanup, log }) {
  const runId = makeRunId()
  const marker = `验收探针 ${runId}`
  const iso = new Date().toISOString()
  const results = []
  const writtenIds = []
  const baseline = { rawLines: null, rawEchoes: null, eventsNext: '' }
  const a = () => writtenIds[0] ?? '' // 主种子
  const b = () => writtenIds[1] ?? '' // refs 从条（forget 步的对象）

  const step = async (name, kind, fn) => {
    try {
      const detail = await fn()
      results.push({ name, kind, ok: true, detail: detail ?? '' })
      log(`  ✔ [${name}]${detail ? ` ${detail}` : ''}`)
    } catch (err) {
      const why = String(err?.message ?? err)
      results.push({ name, kind, ok: false, detail: why })
      log(`  ✘ [${name}] ${why}`)
    }
  }

  /* ---- 1 /health：三项自检全绿 ---- */
  await step('health（三项自检）', '读', async () => {
    const r = await callApi(base, '/health', token)
    check(r.ok && r.code === 200, `GET /health → ${r.ok ? r.code : r.raw}`)
    check(r.json?.ok === true, '/health ok:false——三项自检有红，出事先说了')
    const c = r.json.checks ?? {}
    check(c.process?.ok === true, 'health.process 不绿（进程面）')
    check(c.ledgerWritable?.ok === true, 'health.ledgerWritable 不绿（账本写不进）')
    check(c.cursor?.fast?.ok === true, 'health.cursor.fast 不绿（快层游标）')
    check(c.cursor?.intent?.ok === true, 'health.cursor.intent 不绿（意图层游标）')
    return `三项全绿 pid=${c.process?.pid ?? '?'}`
  })

  /* ---- 2 /status：面板形状 + 基线（§0.6「隔夜对账」的 rawLines/rawEchoes 出口） ---- */
  await step('status（面板·基线）', '读', async () => {
    const r = await callApi(base, '/status', token)
    check(r.ok && r.code === 200, `GET /status → ${r.ok ? r.code : r.raw}`)
    check(r.json?.ok === true, '/status ok:false')
    check(r.json?.plugin?.name === 'dsh-remember-service', `plugin.name 不是服务壳：${JSON.stringify(r.json?.plugin ?? null).slice(0, 80)}`)
    check(typeof r.json?.rawLines === 'number' && typeof r.json?.rawEchoes === 'number', 'rawLines/rawEchoes 缺数（基线记不成）')
    check(r.json?.wake?.enabled === false, 'wake.enabled 不是 false（唤醒编排在宿主侧，服务该打真话）')
    baseline.rawLines = r.json.rawLines
    baseline.rawEchoes = r.json.rawEchoes
    return `基线 lines=${r.json.rawLines} echo=${r.json.rawEchoes}`
  })

  /* ---- 3 /remember 主种子（写·探针）：带 changes/will_do，给 transform/vikarma 喂料 ---- */
  await step('remember-主种子', '写·探针', async () => {
    const r = await callApi(base, '/remember', token, {
      method: 'POST',
      body: {
        text: `${marker} · 主种子——curl 全流程验收器写入（${iso}）`,
        weight: 0.9,
        changes: `${marker} · 多了一条独立入口`,
        will_do: `${marker}——下次验收直接复跑本器`,
        known: '验收器在场，这条是探针',
      },
    })
    check(r.ok && r.code === 200, `POST /remember → ${r.ok ? r.code : r.raw}`)
    check(r.json?.ok === true, `/remember ok:false：${String(r.json?.note ?? '').slice(0, 120)}`)
    check(r.json?.v === 1, '/remember 回执缺 v:1 信封（§0.1）')
    check(/^r_/.test(String(r.json?.id ?? '')), `id 形状不对（要 r_ 前缀）：${String(r.json?.id ?? '').slice(0, 40)}`)
    writtenIds.push(r.json.id)
    return `id=${r.json.id}`
  })

  /* ---- 4 /remember refs 从条（写·探针）：验 refs 链 ---- */
  await step('remember-refs-从条', '写·探针', async () => {
    check(a(), '主种子没写成，refs 无处指（前一步已 FAIL）')
    const r = await callApi(base, '/remember', token, {
      method: 'POST',
      body: {
        text: `${marker} · refs 从条——引用主种子的第二条`,
        weight: 0.7,
        changes: `${marker} · refs 链在场`,
        refs: [a()],
      },
    })
    check(r.ok && r.code === 200, `POST /remember(refs) → ${r.ok ? r.code : r.raw}`)
    check(r.json?.ok === true, `/remember(refs) ok:false：${String(r.json?.note ?? '').slice(0, 120)}`)
    check(r.json?.v === 1, '/remember(refs) 回执缺 v:1 信封')
    check(/^r_/.test(String(r.json?.id ?? '')), `id 形状不对：${String(r.json?.id ?? '').slice(0, 40)}`)
    writtenIds.push(r.json.id)
    return `id=${r.json.id} refs=[${a()}]`
  })

  /* ---- 5 /recall：按探针标记翻账 ---- */
  await step('recall（按词翻）', '读', async () => {
    check(a(), '主种子没写成，翻无从翻（前一步已 FAIL）')
    const r = await callApi(base, `/recall?q=${encodeURIComponent(runId)}&limit=5`, token)
    check(r.ok && r.code === 200, `GET /recall → ${r.ok ? r.code : r.raw}`)
    check(r.json?.ok === true, '/recall ok:false')
    check(r.json?.v === 1, '/recall 回执缺 v:1 信封')
    check(Array.isArray(r.json?.items), '/recall items 不是数组')
    check(
      r.json.items.some((s) => String(s).includes(a())),
      `翻不到刚写的主种子 ${a()}（items ${r.json.items.length} 条里没有它）`,
    )
    return `翻到 ${a()}（${r.json.items.length} 条）`
  })

  /* ---- 6 /sections?audience=solo：八段齐（七段+主池段，§0.2） ---- */
  await step('sections-audience（solo）', '读', async () => {
    const r = await callApi(base, '/sections?audience=solo', token)
    check(r.ok && r.code === 200, `GET /sections → ${r.ok ? r.code : r.raw}`)
    check(r.json?.ok === true, '/sections ok:false')
    check(r.json?.v === 1, '/sections 回执缺 v:1 信封')
    check(r.json?.audience === 'solo', `audience 回声不对：${String(r.json?.audience ?? '')}`)
    const s = r.json?.sections ?? {}
    for (const k of ['main', 'self', 'unsettled', 'curiosity', 'habit', 'stream', 'narration', 'emotion']) {
      check(typeof s[k] === 'string', `sections.${k} 缺或不是字符串（八段要齐）`)
    }
    return '八段齐（audience=solo 回声正确）'
  })

  /* ---- 7 /events：形状 + 游标基线 ---- */
  await step('events（游标基线）', '读', async () => {
    const r = await callApi(base, '/events', token)
    check(r.ok && r.code === 200, `GET /events → ${r.ok ? r.code : r.raw}`)
    check(r.json?.ok === true, '/events ok:false')
    check(r.json?.v === 1, '/events 回执缺 v:1 信封')
    check(Array.isArray(r.json?.events), '/events events 不是数组')
    check(r.json.count === r.json.events.length, `count 与 events 数不一致：${r.json.count} vs ${r.json.events.length}`)
    check(r.json.events.every((e) => e?.v === 1), '事件对象有缺 v:1 的（§0.1）')
    check(r.json.events.every((e) => ['lines', 'echo', 'vikarma'].includes(e?.src)), '事件 src 超出 lines/echo/vikarma 三流')
    check(typeof r.json?.next === 'string' && r.json.next, '/events next 缺（游标基线记不成）')
    baseline.eventsNext = r.json.next
    return `${r.json.events.length} 行，next 已记（隔夜对账的基线）`
  })

  /* ---- 8 /narrate（写·探针）：思量，refs 指主种子 ---- */
  await step('narrate（思量）', '写·探针', async () => {
    check(a(), '主种子没写成，思量无处引（前一步已 FAIL）')
    const r = await callApi(base, '/narrate', token, {
      method: 'POST',
      body: {
        narrative: `${marker} · 思量——我看这一晚的账：服务独立进程，账照长。`,
        refs: [a()],
        changes: `${marker} · 思量在场`,
      },
    })
    check(r.ok && r.code === 200, `POST /narrate → ${r.ok ? r.code : r.raw}`)
    check(r.json?.ok === true, `/narrate ok:false：${String(r.json?.note ?? '').slice(0, 120)}`)
    check(/^n_/.test(String(r.json?.id ?? '')), `id 形状不对（思量 n_ 前缀）：${String(r.json?.id ?? '').slice(0, 40)}`)
    writtenIds.push(r.json.id)
    return `id=${r.json.id}（引 ${a()}）`
  })

  /* ---- 9 /transform（写·探针）：转识成智 ---- */
  await step('transform（转识成智）', '写·探针', async () => {
    check(a(), '主种子没写成，转化无从谈（前一步已 FAIL）')
    const r = await callApi(base, '/transform', token, {
      method: 'POST',
      body: {
        seedId: a(),
        insight: `${marker} · 转识——独立进程并不可怕，怕的是没人对账。`,
      },
    })
    check(r.ok && r.code === 200, `POST /transform → ${r.ok ? r.code : r.raw}`)
    check(r.json?.ok === true, `/transform ok:false：${String(r.json?.note ?? '').slice(0, 120)}`)
    check(/^w_/.test(String(r.json?.id ?? '')), `id 形状不对（智 w_ 前缀）：${String(r.json?.id ?? '').slice(0, 40)}`)
    writtenIds.push(r.json.id)
    return `id=${r.json.id} ← ${a()}`
  })

  /* ---- 10 /vikarma（写·探针）：违熏（reason 三选一，探针用「未触发」） ---- */
  await step('vikarma（违熏）', '写·探针', async () => {
    check(a(), '主种子没写成，违熏无处挂（前一步已 FAIL）')
    const r = await callApi(base, '/vikarma', token, {
      method: 'POST',
      body: {
        seedId: a(),
        reason: '未触发',
        actual: `${marker}——验收器自动记的，未真实违熏`,
      },
    })
    check(r.ok && r.code === 200, `POST /vikarma → ${r.ok ? r.code : r.raw}`)
    check(r.json?.ok === true, `/vikarma ok:false：${String(r.json?.note ?? '').slice(0, 120)}`)
    check(/^vk_/.test(String(r.json?.id ?? '')), `id 形状不对（违熏 vk_ 前缀）：${String(r.json?.id ?? '').slice(0, 40)}`)
    return `id=${r.json.id}（流账，forget 够不着，随账照长）`
  })

  /* ---- 11 /forget（写·探针）：把 refs 从条淡出（§0.6 流程步，fade 档） ---- */
  await step('forget（淡出·fade）', '写·探针', async () => {
    check(b(), 'refs 从条没写成，淡出无从谈（前一步已 FAIL）')
    const r = await callApi(base, '/forget', token, {
      method: 'POST',
      body: { id: b(), mode: 'fade' },
    })
    check(r.ok && r.code === 200, `POST /forget → ${r.ok ? r.code : r.raw}`)
    check(r.json?.ok === true, `/forget ok:false：${String(r.json?.note ?? '').slice(0, 120)}`)
    check(r.json?.v === 1, '/forget 回执缺 v:1 信封')
    check(r.json?.id === b(), `forget 回执的 id 不是淡出的那条：${String(r.json?.id ?? '').slice(0, 40)}`)
    return `id=${r.json.id} mode=fade`
  })

  /* ---- 12 /memory_list：列得到主种子 ---- */
  await step('memory_list（列账）', '读', async () => {
    check(a(), '主种子没写成，列账无从验（前一步已 FAIL）')
    const r = await callApi(base, '/memory_list?limit=10', token)
    check(r.ok && r.code === 200, `GET /memory_list → ${r.ok ? r.code : r.raw}`)
    check(r.json?.ok === true, '/memory_list ok:false')
    check(r.json?.v === 1, '/memory_list 回执缺 v:1 信封')
    check(Array.isArray(r.json?.items), '/memory_list items 不是数组')
    check(
      r.json.items.some((s) => String(s).includes(a())),
      `列不到主种子 ${a()}（items ${r.json.items.length} 条里没有它）`,
    )
    return `列到 ${a()}（${r.json.items.length} 条）`
  })

  /* ---- 13 /emotion_state：情绪面形状 ---- */
  await step('emotion_state（情绪面）', '读', async () => {
    const r = await callApi(base, '/emotion_state?limit=8', token)
    check(r.ok && r.code === 200, `GET /emotion_state → ${r.ok ? r.code : r.raw}`)
    check(r.json?.v === 1, '/emotion_state 回执缺 v:1 信封')
    check(typeof r.json?.ok === 'boolean', '/emotion_state ok 缺或不是布尔')
    check(r.json?.ok === true, `/emotion_state ok:false：${String(r.json?.note ?? '').slice(0, 120)}`)
    check(typeof r.json?.dominant === 'string', '/emotion_state dominant 缺或不是字符串')
    return `dominant=${r.json.dominant}`
  })

  /* ---- 14 /emotion_tune（写·探针）：调系数（t_ id 流账） ---- */
  await step('emotion_tune（调系数）', '写·探针', async () => {
    const r = await callApi(base, '/emotion_tune', token, {
      method: 'POST',
      body: { emotion: 'warm', to: 1.2, reason: `${marker}——路由验收自动写入，系数口径归命令层` },
    })
    check(r.ok && r.code === 200, `POST /emotion_tune → ${r.ok ? r.code : r.raw}`)
    check(r.json?.ok === true, `/emotion_tune ok:false：${String(r.json?.note ?? '').slice(0, 120)}`)
    check(r.json?.v === 1, '/emotion_tune 回执缺 v:1 信封')
    check(/^t_/.test(String(r.json?.id ?? '')), `id 形状不对（调系数 t_ 前缀）：${String(r.json?.id ?? '').slice(0, 40)}`)
    return `id=${r.json.id} warm→1.2（流账，随账照长）`
  })

  /* ---- 15 /events?since=基线：游标推进（§0.6「游标推进」的打点） ---- */
  await step('events-since（游标推进）', '读', async () => {
    check(baseline.eventsNext, 'events 步没给出基线游标（前一步已 FAIL），推进无从验')
    const r = await callApi(base, `/events?since=${encodeURIComponent(baseline.eventsNext)}`, token)
    check(r.ok && r.code === 200, `GET /events?since → ${r.ok ? r.code : r.raw}`)
    check(r.json?.ok === true, '/events?since ok:false')
    check(r.json?.v === 1, '/events?since 回执缺 v:1 信封')
    check(r.json.count >= 1, `基线之后没有增量（count=${r.json.count}）——本轮写探针的行没进流？`)
    check(r.json.next !== baseline.eventsNext, 'next 没动——游标没推进')
    check(r.json.events.every((e) => e?.v === 1), '增量里有缺 v:1 的事件对象')
    return `增量 ${r.json.count} 行，next 已推进`
  })

  /* ---- 清理（--cleanup / selftest）：按住 + 双向复查 ---- */
  if (cleanup) {
    await step('cleanup-seal（按住）', '写·清理', async () => {
      const sealable = writtenIds.filter((id) => /^(r_|n_|w_)/.test(id))
      check(sealable.length > 0, '本轮没有可按住的节点（写探针全没落？）')
      const sealed = []
      for (const id of sealable) {
        const r = await callApi(base, '/forget', token, { method: 'POST', body: { id, mode: 'seal' } })
        check(r.ok && r.code === 200, `POST /forget(seal ${id}) → ${r.ok ? r.code : r.raw}`)
        check(r.json?.ok === true, `seal ${id} ok:false：${String(r.json?.note ?? '').slice(0, 120)}`)
        sealed.push(id)
      }
      return `按住 ${sealed.length} 条（${sealed.join('、')}）——账还在，只是不再现行`
    })
    await step('cleanup-recall（复查不可见）', '读', async () => {
      const r = await callApi(base, `/recall?q=${encodeURIComponent(runId)}&limit=20`, token)
      check(r.ok && r.code === 200, `GET /recall(复查) → ${r.ok ? r.code : r.raw}`)
      check(r.json?.ok === true, '/recall(复查) ok:false')
      const leaked = (r.json?.items ?? []).filter((s) => writtenIds.some((id) => String(s).includes(id)))
      check(leaked.length === 0, `按住后还翻得到：${leaked.slice(0, 2).join(' ⏐ ').slice(0, 160)}`)
      return `按标记翻 ${r.json?.items?.length ?? 0} 条，验收条零现行 ✔`
    })
    await step('cleanup-ledger（复查账仍在）', '读', async () => {
      const r = await callApi(base, `/recall?q=${encodeURIComponent(runId)}&limit=20&include_sealed=true`, token)
      check(r.ok && r.code === 200, `GET /recall(include_sealed) → ${r.ok ? r.code : r.raw}`)
      check(r.json?.ok === true, '/recall(include_sealed) ok:false')
      const still = (r.json?.items ?? []).filter((s) => writtenIds.some((id) => String(s).includes(id)))
      check(still.length > 0, 'include_sealed 也翻不到——账没写进去或被误删（淡不等于删，这是公理）')
      return `include_sealed=true 翻回 ${still.length} 条——真账照长，账可复核 ✔`
    })
  }

  return { ok: results.every((r) => r.ok), results, baseline, runId, marker, writtenIds }
}

/* ---------------------------------------------------------------- 总账 */

function printLedger(results, baseline, cleanup) {
  const pass = results.filter((r) => r.ok).length
  const fails = results.filter((r) => !r.ok)
  console.log('')
  console.log('== 验收总账 ==')
  for (const r of results) {
    console.log(`  ${r.ok ? '✔' : '✘'} ${r.name}（${r.kind}）${r.ok ? ` — ${r.detail}` : ` — FAIL：${r.detail}`}`)
  }
  if (baseline) {
    const next = baseline.eventsNext ? baseline.eventsNext.slice(0, 24) + (baseline.eventsNext.length > 24 ? '…' : '') : '（无）'
    console.log(
      `  基线：rawLines=${baseline.rawLines ?? '?'} rawEchoes=${baseline.rawEchoes ?? '?'} events.next=${next}（隔夜对账抄这三样，见 deploy/OVERNIGHT.md）`,
    )
  }
  console.log(
    fails.length === 0
      ? `== 结果：PASS ${pass}/${results.length}（exit 0）==`
      : `== 结果：FAIL ${pass}/${results.length}，红 ${fails.length} 项：${fails.map((f) => f.name).join('、')}（exit 1，fail-closed）==`,
  )
  if (fails.length === 0 && !cleanup) {
    console.log('  （提示：本轮没带 --cleanup，验收探针还现行着——隔夜对账请认识「验收探针」标记，或补跑一轮带 --cleanup）')
  }
}

/* ---------------------------------------------------------------- 入口 */

async function runSelftest() {
  console.log('selftest：自起临时 home + 随机口真服务（startServer）——真 home 零接触，跑完全清。')
  const { startServer } = await import('../server.mjs')
  const home = mkdtempSync(join(tmpdir(), 'shihai-accept-selftest-'))
  let svc = null
  try {
    svc = await startServer({ home, port: 0 })
    console.log(`  临时服务起：http://127.0.0.1:${svc.port}（token 已就位，不打进日志）`)
    const res = await runFlow({
      base: `http://127.0.0.1:${svc.port}`,
      token: svc.token,
      cleanup: true,
      log: (line) => console.log(line),
    })
    printLedger(res.results, res.baseline, true)
    if (res.ok) console.log('selftest：全绿——验收器可用（含写入与 forget 清理）。')
    else console.log('selftest：有红——验收器自己没立住，别拿它去打真服务。')
    return res.ok
  } catch (err) {
    console.log(`  ✘ [selftest-起服务] ${String(err?.message ?? err)}`)
    console.log('selftest：起服务就翻车（临时 home 上 startServer 失败）——验收器没立住。')
    return false
  } finally {
    if (svc) {
      try {
        await svc.close()
      } catch {
        /* 已停就算了 */
      }
    }
    try {
      rmSync(home, { recursive: true, force: true })
    } catch {
      console.log(`  注意：临时目录没清掉，手工看一下：${home}`)
    }
  }
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2))
  if (!parsed.ok) {
    console.error(`参数不认识：${parsed.error}`)
    process.exitCode = 1
    return
  }
  const args = parsed.args
  if (args.help) {
    printHelp()
    return
  }
  if (args.selftest) {
    process.exitCode = (await runSelftest()) ? 0 : 1
    return
  }

  if (!args.url) {
    console.error('--url 没给：例如 --url http://127.0.0.1:12741（--help 看用法）')
    process.exitCode = 1
    return
  }
  let token = args.token
  if (!token && args.tokenFile) {
    try {
      token = String(JSON.parse(readFileSync(args.tokenFile, 'utf8')).token ?? '')
    } catch (err) {
      console.error(`token 文件读不出（${args.tokenFile}）：${String(err?.message ?? err)}——fail-closed，不带 token 不打。`)
      process.exitCode = 1
      return
    }
  }
  if (!token) {
    console.error('token 没给：--token <token> 或 --token-file <文件>（fail-closed，不带 token 不打）。')
    process.exitCode = 1
    return
  }

  const base = args.url.replace(/\/+$/, '')
  console.log('识海 · 「关 DSH 验收」curl 全流程验收器（R5 验收准备件）')
  console.log(`  目标：${base}`)
  console.log('  纪律：读探针不写真账；写探针每条带「验收探针 <runId>」标记')
  console.log(args.cleanup ? '  清理：--cleanup 在——末尾按住全部验收节点并双向复查' : '  清理：未带 --cleanup——验收写入留在现行面（隔夜对账认「验收探针」标记）')
  console.log('  逐项：')
  const res = await runFlow({ base, token, cleanup: args.cleanup, log: (line) => console.log(line) })
  printLedger(res.results, res.baseline, args.cleanup)
  process.exitCode = res.ok ? 0 : 1
}

main().catch((err) => {
  console.error(`验收器自身故障（fail-closed）：${String(err?.stack ?? err?.message ?? err).slice(0, 400)}`)
  process.exitCode = 1
})
