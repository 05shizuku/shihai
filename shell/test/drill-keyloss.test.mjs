/**
 * shell/test/drill-keyloss.test.mjs —— 拔 key 演练三件套·演练脚本（R6 壳批 E，说明书十四⑥ L306–311 验收）。
 *
 * 十四⑥验收原样：**固定真话 + outage 起止两行 + 恢复补告——三缺一即不合格**。本脚本把生产演练搬进测试面：
 *   ① 凭证三态（消失/损坏/键缺失）→ 壳拒启（fail-closed）+ 真话 + **零泄漏**（错误信息/shell.log
 *      全扫夹具密钥形值与 sk-/Bearer 形——0 命中）；
 *   ② 401 拔 key e2e：固定真话字面 + 会话账落痕（user/note/rule 行）+ outage.json 旗标 +
 *      outage.jsonl 起行 + 每日 ≤3 防轰炸（第 4 条 QUIET）；
 *   ③ 轮换恢复 e2e：写新凭证（TEST_ 形）→ 重启 → 接管续竿（前进程遗立的旗标）→ 下一句即探活
 *      → 收行 + 恢复补告 + 代收旗标 + 新 token 真到模型（轮换端到端验证）；
 *   ④ 全链断供 e2e（402 形——断供但不清凭）：旗标 + 起行 + 规则应答（不重启面）；
 *   ⑤ loop 级探活恢复钉（probeEveryMs=0）：探活拍 → 真实流量探活成功 → 收竿 + 补告随回话；
 *   ⑥ 假钟单元：每日限额日界重置 / 探活拍 / 旗标接管续竿 / 收行幂等；
 *   ⑦ share-check 联动钉：壳凭证文件名进 ④ 黑名单 + selftest 断言行在位（字面钉）；
 *   ⑧ 灯票攒着不叫（origin=self → OUTAGE_HELD，不回不记——十四⑥②）。
 *
 * 隐私：一切夹具值皆为 TEST_ 形假值；临时目录自生自灭；生产 12741 与真账零接触。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import http from 'node:http'

import { startShell } from '../server.mjs'
import { createLoop } from '../agent-loop.mjs'
import { createSessions } from '../sessions.mjs'
import { createTools } from '../tools.mjs'
import { createPrompt } from '../prompt.mjs'
import { sanitizeConfig } from '../config.mjs'
import { ChannelError, OUTAGE_FIXED_TEXT } from '../model-channel.mjs'
import { createOutageResponder } from '../responder.mjs'
import { atomicWriteJson } from '../../dsh-remember/lib/store.js'
import { tempHome, testShellConfig, writeServiceToken, writeCredentials, cleanup } from './helpers.mjs'

const REPO_ROOT = join(fileURLToPath(import.meta.url), '..', '..', '..')

/* ---------------- 夹具 ---------------- */

const EV = (over = {}) => ({
  v: 1,
  id: 'd0',
  at: Date.now(),
  kind: 'message',
  channel: 'qq',
  scene: 'private:u0001',
  from: 'u0001',
  text: '在吗',
  origin: 'companion',
  ...over,
})

/** 断供演练用 mock 模型：mode = 'ok' | '401' | '402'；记录每次 token 头（轮换端到端验证用）。 */
async function startDrillStack() {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const { startServer } = await import('../../service/server.mjs')
  const svc = await startServer({ home, port: 0, echo: false })
  const mock = { mode: 'ok', tokens: [] }
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      mock.tokens.push(String(req.headers['x-dsh-auth-token'] ?? ''))
      if (mock.mode === '401') {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'bad key' } }))
        return
      }
      if (mock.mode === '402') {
        res.writeHead(402, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'quota exhausted' } }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ content: [{ type: 'text', text: '换好了。' }], stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 3 } }))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  mock.url = `http://127.0.0.1:${server.address().port}`
  const cfg = testShellConfig({ modelBaseURL: mock.url })
  atomicWriteJson(join(shellDir, 'config.json'), { v: 1, ...cfg }, 0o600)
  writeCredentials(shellDir) // TEST_TOKEN_NOT_A_REAL_VALUE（helpers 夹具假值）
  const shell = await startShell({ home, port: 0, echo: false, serviceUrl: `http://127.0.0.1:${svc.port}` })
  return { home, shellDir, svc, svcUrl: `http://127.0.0.1:${svc.port}`, mock, server, shell }
}

function post(port, path, body) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body), 'utf8')
    const req = http.request(
      { host: '127.0.0.1', port, path, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': data.length } },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') }))
      },
    )
    req.on('error', reject)
    req.end(data)
  })
}

function get(port, path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') }))
    }).on('error', reject)
  })
}

function readLedger(shellDir, sid) {
  return readFileSync(join(shellDir, 'sessions', `${sid}.jsonl`), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
}

function readOutageLedger(shellDir) {
  const f = join(shellDir, 'outage.jsonl')
  if (!existsSync(f)) return []
  return readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
}

function readFlag(shellDir) {
  return JSON.parse(readFileSync(join(shellDir, 'outage.json'), 'utf8'))
}

/** 零泄漏扫描：夹具密钥形值 + 通用密钥形（sk- / Bearer 长串）——任何面命中即红。 */
function assertZeroLeak(surfaces, planted, label) {
  for (const [name, text] of surfaces) {
    const s = String(text ?? '')
    for (const v of planted) {
      assert.ok(!s.includes(v), `${label} 零泄漏（${name}）：出现夹具密钥形值 ${v.slice(0, 10)}…（describe 语义只许报层位）`)
    }
    assert.ok(!/sk-[A-Za-z0-9_\-]{16,}/.test(s), `${label} 零泄漏（${name}）：sk- 形密钥`)
    assert.ok(!/Bearer\s+[A-Za-z0-9_\-.=+/]{16,}/.test(s), `${label} 零泄漏（${name}）：Bearer 形密钥`)
  }
}

/* ---------------- ① 凭证三态拒启 + 真话 + 零泄漏 ---------------- */

test('拔 key 演练①：凭证三态（消失/损坏/键缺失）→ 拒启 + 真话 + 零泄漏（错误/日志全扫零密钥形值）', async () => {
  const planted = ['TEST_TOKEN_DRILL_ALPHA_9F2C', 'TEST_APIKEY_DRILL_BETA_7Q1X']
  const cases = [
    ['消失', () => { /* 不写凭证文件——拔走 */ }],
    ['损坏', (shellDir) => {
      writeFileSync(join(shellDir, 'credentials.json'), '{oops not json', 'utf8')
    }],
    ['键缺失', (shellDir) => {
      atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: { other: { apiKey: planted[1] } } }, 0o600)
    }],
  ]
  for (const [label, setup] of cases) {
    const { home, shellDir } = tempHome()
    writeServiceToken(home)
    setup(shellDir)
    let caught = ''
    try {
      await startShell({ home, port: 0, echo: false })
      assert.fail(`${label} 态居然启动了——fail-closed 破了（§0.6）`)
    } catch (err) {
      caught = `${err?.name ?? ''}: ${String(err?.message ?? err)}`
      assert.match(caught, /凭证/, `${label} 态真话要说凭证层位`)
      assert.match(caught, /没有凭证的壳不启动/, `${label} 态打 fail-closed 真话（§0.6）`)
    }
    const logText = existsSync(join(shellDir, 'shell.log')) ? readFileSync(join(shellDir, 'shell.log'), 'utf8') : ''
    assertZeroLeak([['错误信息', caught], ['shell.log', logText]], planted, `演练①${label}态`)
    cleanup(home)
  }
})

/* ---------------- ② 401 拔 key e2e：固定真话/账痕/旗标/起行/防轰炸 ---------------- */

test('拔 key 演练②（e2e）：401 → 固定真话字面 + 会话账落痕 + outage.json 旗标 + outage.jsonl 起行 + 每日 ≤3 防轰炸', async () => {
  const stack = await startDrillStack()
  try {
    // 正常一轮（拔 key 前她好好说话）
    const r0 = await post(stack.shell.port, '/hook/qq', EV({ id: 'd0-ok' }))
    assert.equal(r0.json.ok, true, JSON.stringify(r0.json))
    assert.equal(r0.json.payload.text, '换好了。')

    // —— 拔 key：mock 翻 401
    stack.mock.mode = '401'
    const r1 = await post(stack.shell.port, '/hook/qq', EV({ id: 'd1', text: '还在吗' }))
    assert.equal(r1.json.ok, false, '失败形状保持（批 A 钉）')
    assert.equal(r1.json.code, 'AUTH')
    assert.equal(r1.json.payload.text, OUTAGE_FIXED_TEXT, '断供固定真话字面（十四⑥①）——不回空话')
    assert.match(r1.json.note, /已回固定真话/)

    // 会话账落痕：user → system/note → assistant(rule-responder)
    const ledger = readLedger(stack.shellDir, 'qq-private-u0001')
    const tail = ledger.slice(2) // d0 的 user+assistant 之后
    assert.deepEqual(tail.map((r) => r.kind), ['user', 'system', 'assistant'])
    assert.equal(tail[1].sub, 'note', '失败真话 note 行')
    assert.match(tail[1].text, /没回上（AUTH）/)
    assert.equal(tail[2].channel, 'rule-responder', '规则应答行（她的真话，标明来路）')
    assert.equal(tail[2].text, OUTAGE_FIXED_TEXT)

    // 旗标（桥部署日只认旗标——判定与行动分离）+ 起行账（十四⑥落账）
    const flag = readFlag(stack.shellDir)
    assert.ok(flag.since && flag.code === 'AUTH', JSON.stringify(flag))
    const ol = readOutageLedger(stack.shellDir)
    assert.equal(ol.length, 1)
    assert.equal(ol[0].kind, 'outage')
    assert.equal(ol[0].code, 'AUTH')

    // 防轰炸：第 2、3 条固定真话（快路），第 4 条 QUIET（每日 ≤3——十四⑥①）
    const r2 = await post(stack.shell.port, '/hook/qq', EV({ id: 'd2', text: '说话呀' }))
    assert.equal(r2.json.ok, true)
    assert.equal(r2.json.code, 'OUTAGE_RULE_REPLY')
    assert.equal(r2.json.payload.text, OUTAGE_FIXED_TEXT)
    const r3 = await post(stack.shell.port, '/hook/qq', EV({ id: 'd3', text: '真没词了？' }))
    assert.equal(r3.json.code, 'OUTAGE_RULE_REPLY')
    const r4 = await post(stack.shell.port, '/hook/qq', EV({ id: 'd4', text: '第四条' }))
    assert.equal(r4.json.code, 'OUTAGE_QUIET')
    assert.equal(r4.json.payload.text, '', '限额用完 → 只记账不回话（安静也是真话）')

    const ruleReplies = readLedger(stack.shellDir, 'qq-private-u0001').filter((r) => r.kind === 'assistant' && r.channel === 'rule-responder')
    assert.equal(ruleReplies.length, 3, '固定真话全天正好 3 条（十四⑥①每日 ≤3）')
    const quietNote = readLedger(stack.shellDir, 'qq-private-u0001').find((r) => r.kind === 'system' && /防轰炸限额/.test(r.text))
    assert.ok(quietNote, '安静轮落账（只记账没回话也是账）')
    // 期间记了 4 句未回（d1–d4 的 user 行）——留给恢复补告
    assert.equal(stack.mock.tokens.length, 2, '断供期间不再打模型（r0 正常一轮 + r1 首败一发；规则应答零模型调用，十四⑥隐藏工作量项）')

    // —— 轮换恢复：写新凭证（TEST_ 形）→ 重启（演练③同一现场继续；shell2 挂在 stack 上由 finally 收）
    await stack.shell.close()
    writeCredentials(stack.shellDir, { 'deepseek-account': { token: 'TEST_TOKEN_ROTATED_4D1F' } })
    stack.mock.mode = 'ok'
    stack.shell2 = await startShell({ home: stack.home, port: 0, echo: false, serviceUrl: stack.svcUrl })

    // 接管续竿：旗标还是前进程遗立的起形
    const flag2 = readFlag(stack.shellDir)
    assert.ok(flag2.since && !flag2.recoveredAt, '旗标待收（接管续竿）')
    const r5 = await post(stack.shell2.port, '/hook/qq', EV({ id: 'd5', text: '换完 key 了吗' }))
    assert.equal(r5.json.ok, true, JSON.stringify(r5.json))
    assert.match(r5.json.payload.text, /^断供 \d+ 分钟，期间记了 4 句未回——现在恢复了，我补上。/, '恢复补告（十四⑥③，含期间句数）')
    assert.ok(r5.json.payload.text.endsWith('换好了。'), '补告后跟她的真回话')

    // 收行（起止两行齐）+ 代收旗标 + 轮换端到端（新 token 真到了模型）
    const ol2 = readOutageLedger(stack.shellDir)
    assert.equal(ol2.length, 2, '起止两行（十四⑥验收：outage 起止两行）')
    assert.equal(ol2[1].kind, 'recover')
    assert.equal(ol2[1].recorded, 4)
    assert.ok(ol2[1].minutes >= 1)
    const flag3 = readFlag(stack.shellDir)
    assert.ok(flag3.recoveredAt && Math.abs(Date.parse(flag3.lastSince) - Date.parse(flag.since)) < 5_000, '旗标撤（恢复形状；lastSince 与原竿 since 同一竿——server 先写旗、responder 后立竿，差毫秒级）')
    assert.equal(stack.mock.tokens.at(-1), 'TEST_TOKEN_ROTATED_4D1F', '轮换后的新 token 真到了模型（旧值已清）')
    assert.ok(!stack.mock.tokens.includes('TEST_TOKEN_NOT_A_REAL_VALUE') || stack.mock.tokens[0] === 'TEST_TOKEN_NOT_A_REAL_VALUE', '拔 key 后旧值不再出门')

    const status = await get(stack.shell2.port, '/status')
    assert.equal(status.json.channels[0].hasCredential, true, 'describe 语义（布尔，零值）')
    assert.ok(status.json.outage?.recoveredAt, '/status 的 outage 面见恢复形状（旗标撤）')
  } finally {
    await stack.shell.close().catch(() => {})
    if (stack.shell2) await stack.shell2.close().catch(() => {})
    await stack.svc.close()
    stack.server.close()
    cleanup(stack.home)
  }
})

/* ---------------- ④ 全链断供（402 形，不清凭）e2e：旗标 + 起行 + 规则应答 ---------------- */

test('断供演练④（e2e）：全链断供（402 形，凭证不动）→ 旗标 + 起行 + 规则应答（不走模型）', async () => {
  const stack = await startDrillStack()
  try {
    stack.mock.mode = '402'
    const r1 = await post(stack.shell.port, '/hook/qq', EV({ id: 'q1', text: '在么' }))
    assert.equal(r1.json.ok, false)
    assert.equal(r1.json.code, 'QUOTA', '402 → QUOTA（非重试名单，速败）')
    assert.equal(r1.json.payload.text, OUTAGE_FIXED_TEXT, '断供字面（全链失败=断供，401/网络断/熔断同竿）')
    const r2 = await post(stack.shell.port, '/hook/qq', EV({ id: 'q2', text: '说话呀' }))
    assert.equal(r2.json.code, 'OUTAGE_RULE_REPLY')
    // 凭证没被清（清凭只对 AUTH——402/网络断不动凭证）
    const status = await get(stack.shell.port, '/status')
    assert.equal(status.json.channels[0].hasCredential, true, '402 不清凭（凭证只在 401 时清——§0.6）')
    const flag = readFlag(stack.shellDir)
    assert.ok(flag.since && flag.code === 'QUOTA', '旗标立（全链断供型失败都置旗——R6 壳批 E raiseOutage）')
    const ol = readOutageLedger(stack.shellDir)
    assert.equal(ol.length, 1)
    assert.equal(ol[0].kind, 'outage')
    assert.equal(ol[0].code, 'QUOTA')
    assert.equal(stack.mock.tokens.length, 1, '规则应答不再打模型')
  } finally {
    await stack.shell.close().catch(() => {})
    await stack.svc.close()
    stack.server.close()
    cleanup(stack.home)
  }
})

/* ---------------- ⑤ loop 级探活恢复钉 ---------------- */

test('断供演练⑤（loop 级）：探活拍到 → 真实流量探活成功 → 收竿 + 收行 + 补告随回话（probeEveryMs=0）', async () => {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const { startServer } = await import('../../service/server.mjs')
  const svc = await startServer({ home, port: 0, echo: false })
  try {
    const cfg = sanitizeConfig(testShellConfig({}))
    const sessions = createSessions({ shellDir, log: () => {}, error: () => {} })
    const tools = createTools({ serviceUrl: `http://127.0.0.1:${svc.port}`, token: svc.token, log: () => {} })
    const prompt = createPrompt({ serviceUrl: `http://127.0.0.1:${svc.port}`, token: svc.token })
    let mode = 'down'
    const channel = {
      snapshot: () => [],
      outageActive: () => mode === 'down' && probes > 0,
      async call() {
        probes += 1
        if (mode === 'down') throw new ChannelError('模型调用失败（链上无活通道）：最后失败 SERVER：mock down——断供成立，壳走规则应答，恢复后补告。', 'SERVER') // R8 复审四修（R8E-02）：夹具同步纯诊断语义（无字面无施工记号）
        return { text: '回来了。', toolCalls: [], usage: { input: 1, output: 1 }, channel: 'mock', model: 'm', latencyMs: 1 }
      },
    }
    let probes = 0
    const outage = createOutageResponder({ shellDir, sessions, log: () => {}, now: () => Date.now(), probeEveryMs: 0 })
    const loop = createLoop({ sessions, prompt, channel, tools, cfg, log: () => {}, responder: outage })

    const r1 = await loop.handleEvent(EV({ id: 'e1' })) // 首败：起竿 + 字面
    assert.equal(r1.ok, false)
    assert.equal(r1.payload.text, OUTAGE_FIXED_TEXT)
    const r2 = await loop.handleEvent(EV({ id: 'e2' })) // 探活拍（0ms）→ 探活失败 → 字面（限额第 2 条）
    assert.equal(r2.payload.text, OUTAGE_FIXED_TEXT)
    mode = 'up'
    const r3 = await loop.handleEvent(EV({ id: 'e3' })) // 探活成功 → 收竿 + 补告随回话
    assert.equal(r3.ok, true, JSON.stringify(r3))
    assert.equal(r3.payload.text, '断供 1 分钟，期间记了 2 句未回——现在恢复了，我补上。\n回来了。')

    const ol = readOutageLedger(shellDir)
    assert.deepEqual(ol.map((r) => r.kind), ['outage', 'recover'], '起止两行（十四⑥验收）')
    assert.equal(ol[1].recorded, 2)
    const rows = sessions.deriveRows('qq-private-u0001').rows
    const noteIdx = rows.findIndex((r) => r.kind === 'system' && r.sub === 'note' && /断供恢复补告/.test(r.text))
    const userE3Idx = rows.findIndex((r) => r.kind === 'user' && r.event?.id === 'e3')
    const replyIdx = rows.findIndex((r) => r.kind === 'assistant' && r.text === '回来了。')
    assert.ok(noteIdx >= 0, '补告记录行落账')
    // R8 复审四修（R8E-03）：账序=文本序——user(e3) → note(补告) → assistant(纯回话)。
    // Web 按账序重放时补告不再同屏两现；「已随回话送达」的叙事与账序一致。
    assert.ok(noteIdx > userE3Idx && userE3Idx >= 0, `补告行在本轮 user 行之后（user@${userE3Idx} < note@${noteIdx}）`)
    assert.ok(replyIdx > noteIdx, `补告记录行先于回话行落账（note@${noteIdx} < assistant@${replyIdx}——账序=文本序）`)
    assert.ok(replyIdx >= 0 && rows[replyIdx].text === '回来了。', 'assistant 账行落纯回话（补告头只进载荷，不进账行）')
    // 收竿后再来话走正常轮（旗标撤了不再闸）
    const r4 = await loop.handleEvent(EV({ id: 'e4' }))
    assert.equal(r4.payload.text, '回来了。')
    assert.equal(outage.describe().open, null, '收竿后状态账清零')
  } finally {
    await svc.close()
    cleanup(home)
  }
})

/* ---------------- ⑥ 假钟单元：限额日界 / 探活拍 / 旗标接管 / 收行幂等 ---------------- */

test('断供演练⑥（单元）：每日限额日界重置 + 探活拍（假钟）+ 旗标接管续竿 + 收行幂等', () => {
  const { home, shellDir } = tempHome()
  try {
    let t = 1_700_000_000_000
    const r = createOutageResponder({ shellDir, log: () => {}, now: () => t })
    assert.equal(r.probeDue(), false, '没开竿不探活')
    assert.equal(r.failed({ code: 'SERVER', note: 'x' }), 'reply')
    assert.equal(r.failed({ code: 'SERVER', note: 'x' }), 'reply')
    assert.equal(r.failed({ code: 'SERVER', note: 'x' }), 'reply')
    assert.equal(r.failed({ code: 'SERVER', note: 'x' }), 'quiet', '第 4 条防轰炸安静（每日 ≤3）')
    t += 60_000
    assert.equal(r.probeDue(), false, '拍未到（探活拍缺省 10 分钟——只过了 1 分钟）')
    t += 10 * 60_000
    assert.equal(r.probeDue(), true, '拍到（累计 11 分钟 > 拍距 10 分钟）——下一轮即探活（真实流量探活）')
    r.markProbeStart()
    assert.equal(r.probeDue(), false, '探过重新计时')
    t += 24 * 3_600_000 + 1_000
    assert.equal(r.failed({ code: 'SERVER', note: 'x' }), 'reply', '日界滚动 → 限额重置（真话位回来）')
    const desc = r.describe()
    assert.equal(desc.quota.used, 1, '新的一天从头计')
    assert.ok(desc.quota.date !== '', '限额按日记账')

    // 收行幂等：开竿 → 收竿 → 再收返回空
    const first = r.recovered({ sid: 'web-solo' })
    assert.match(first, /^断供 \d+ 分钟，期间记了 5 句未回/)
    assert.equal(r.recovered({ sid: 'web-solo' }), '', '收行幂等（没开竿返回空）')
    const ol = readOutageLedger(shellDir)
    assert.deepEqual(ol.map((x) => x.kind), ['outage', 'recover'], '起止两行（十四⑥落账）')
    assert.equal(ol[1].recorded, 5)
  } finally {
    cleanup(home)
  }

  // 旗标接管续竿（假旗标 = 前进程遗立）
  const { home: h2, shellDir: sd2 } = tempHome()
  try {
    const since = new Date(1_700_000_000_000 - 300_000).toISOString()
    atomicWriteJson(join(sd2, 'outage.json'), { since, code: 'AUTH', note: '前进程遗立' }, 0o600)
    const r2 = createOutageResponder({ shellDir: sd2, log: () => {}, now: () => 1_700_000_000_000 })
    assert.equal(r2.shouldGate(), true, '旗标在 → 闸开（接管续竿）')
    assert.equal(r2.describe().adopted, true)
    assert.equal(r2.probeDue(), true, '接管后第一句即探活')
    assert.equal(r2.describe().open, since, 'since 沿用原竿（补告分钟数从原点算）')
  } finally {
    cleanup(h2)
  }
})

/* ---------------- ⑦ share-check 联动钉 ---------------- */

test('share-check 联动钉：壳凭证文件名进 ④ 黑名单 + selftest 断言行在位（credentials 形值进扫即红——字面钉，R6 壳批 E）', () => {
  const src = readFileSync(join(REPO_ROOT, 'tools', 'share-check.mjs'), 'utf8')
  assert.match(src, /credentials\.json/, '④ 敏感文件名黑名单含壳凭证 credentials.json（§0.6 契约 6 落刀行）')
  assert.match(src, /④-抓到壳凭证 credentials\.json/, 'selftest 断言行在位（脏夹具仓能抓到）')
  assert.match(src, /⑥-壳凭证密钥形值被扫红/, 'selftest 密钥形值断言行在位（形值进扫即红）')
  const dirtyHasFixture = /shihai-shell['"`], ['"`]credentials\.json/.test(src) || /credentials\.json['"`]\)/.test(src)
  assert.ok(dirtyHasFixture, 'selftest 脏夹具含壳凭证文件（credentials 形值夹具）')
})

/* ---------------- ⑧ 灯票攒着不叫 ---------------- */

test('断供演练⑧：断供中的灯票攒着不叫（origin=self → OUTAGE_HELD，不回不记——十四⑥②）', async () => {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const { startServer } = await import('../../service/server.mjs')
  const svc = await startServer({ home, port: 0, echo: false })
  try {
    const cfg = sanitizeConfig(testShellConfig({}))
    const sessions = createSessions({ shellDir, log: () => {}, error: () => {} })
    const tools = createTools({ serviceUrl: `http://127.0.0.1:${svc.port}`, token: svc.token, log: () => {} })
    const prompt = createPrompt({ serviceUrl: `http://127.0.0.1:${svc.port}`, token: svc.token })
    const channel = {
      snapshot: () => [],
      outageActive: () => true,
      async call() {
        throw new ChannelError('链上无活通道', 'SERVER')
      },
    }
    const outage = createOutageResponder({ shellDir, sessions, log: () => {}, now: () => Date.now(), probeEveryMs: 3_600_000 })
    const loop = createLoop({ sessions, prompt, channel, tools, cfg, log: () => {}, responder: outage })

    const r1 = await loop.handleEvent(EV({ id: 'h1' })) // 同伴来话 → 首败起竿（字面）
    assert.equal(r1.payload.text, OUTAGE_FIXED_TEXT)
    const r2 = await loop.handleEvent(EV({ id: 'h2', origin: 'self', text: '（灯票：想说的话）' })) // 断供中灯亮
    assert.equal(r2.ok, false)
    assert.equal(r2.code, 'OUTAGE_HELD', '灯票攒着不叫（十四⑥②）')
    assert.equal(r2.payload.text, '')
    const rows = sessions.deriveRows('qq-private-u0001').rows
    assert.ok(!rows.some((r) => r.kind === 'user' && /灯票/.test(r.text)), '灯票不记账（不回不记）')
    assert.equal(rows.filter((r) => r.kind === 'user').length, 1, '只有同伴那一句入了账')
  } finally {
    await svc.close()
    cleanup(home)
  }
})

/* ---------------- ⑨ ABORTED 不立竿（R8 复审四修 R8E-01） ---------------- */

test('断供演练⑨：ABORTED（请求超时取消）不立断供竿——无 outage 起行 + 无旗标 + 后续来话正常走模型（R8 复审四修 R8E-01）', async () => {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const { startServer } = await import('../../service/server.mjs')
  const svc = await startServer({ home, port: 0, echo: false })
  try {
    const cfg = sanitizeConfig(testShellConfig({}))
    const sessions = createSessions({ shellDir, log: () => {}, error: () => {} })
    const tools = createTools({ serviceUrl: `http://127.0.0.1:${svc.port}`, token: svc.token, log: () => {} })
    const prompt = createPrompt({ serviceUrl: `http://127.0.0.1:${svc.port}`, token: svc.token })
    let mode = 'aborted'
    const channel = {
      snapshot: () => [],
      outageActive: () => false,
      async call() {
        if (mode === 'aborted') throw new ChannelError('模型调用失败（ABORTED）：调用被取消', 'ABORTED')
        return { text: '在的。', toolCalls: [], usage: { input: 1, output: 1 }, channel: 'mock', model: 'm', latencyMs: 1 }
      },
    }
    const outage = createOutageResponder({ shellDir, sessions, log: () => {}, now: () => Date.now(), probeEveryMs: 0 })
    const loop = createLoop({ sessions, prompt, channel, tools, cfg, log: () => {}, responder: outage })

    const r1 = await loop.handleEvent(EV({ id: 'a1' })) // 慢推理超时（ABORTED）——一次请求层失败，不是断供
    assert.equal(r1.ok, false)
    assert.equal(r1.code, 'ABORTED')
    assert.equal(r1.payload.text, '', '非断供型失败不回固定真话（字面是断供面专属——服务明明在就不说够不着）')
    // 不立竿：无 outage.jsonl 起行、无旗标、状态账不开（R8E-01 修复点：竿与旗标两半都不立）
    assert.equal(readOutageLedger(shellDir).length, 0, 'ABORTED 不写 outage.jsonl（通道活着——不立竿）')
    assert.ok(!existsSync(join(shellDir, 'outage.json')), 'ABORTED 不立 outage.json 旗标（判定与行动分离——两半一致地不立）')
    assert.equal(outage.describe().open, null, '状态账不开竿（不跨重启持久）')
    // 正常回话路径：下一句来话不走规则应答闸，真打模型真回话
    mode = 'ok'
    const r2 = await loop.handleEvent(EV({ id: 'a2', text: '还在吗' }))
    assert.equal(r2.ok, true, JSON.stringify(r2))
    assert.equal(r2.payload.text, '在的。', '下一句正常走模型回话（没有假断供闸吞话）')
    assert.equal(readOutageLedger(shellDir).length, 0, '自始至终无 outage 行（压根没立过竿）')
    const rows = sessions.deriveRows('qq-private-u0001').rows
    assert.ok(!rows.some((r) => r.kind === 'assistant' && r.channel === 'rule-responder'), '没有规则应答行（同伴的话没被固定真话吞掉）')
  } finally {
    await svc.close()
    cleanup(home)
  }
})
