/**
 * shell/test/models-admin.test.mjs —— 模型管理面板 e2e（R8 壳模型管理，范围 B 判官钉）：
 *   · 鉴权钉：GET/POST /web/channels* 无凭 401（web-token 同一条闸——web.mjs 暴露的 authed）。
 *   · GET 列表钉：行形状（name/api/model/baseURL/contextWindow/credential/source/status/isPrimary）、
 *     ★主力 = 链首；响应零值（yaml 值/本地 key 不回显）。
 *   · credentialRef e2e：通道带 credentialRef → 模型调用带 yaml refs 的值（Authorization: Bearer）——
 *     动态凭证对象经 model-channel.mjs:370 现取语义走通；yaml 轮换（mtime/size 变）→ 不重启壳下一拍
 *     即用新值（热跟端到端钉）。
 *   · 409 钉：POST /web/credentials 对 ref 通道 → 409 + yaml 字节不变 + credentials.json 无新键。
 *   · primary 重排钉：POST /web/channels/primary → 盘上 config channels[0] 变 + GET 列表 isPrimary 变
 *     + **热生效实锤**（不重启壳，channel.call 直接打新主力）；config 写回保留 raw 其它键（companionName）。
 *   · models 索引代理钉：mock /models（OpenAI 形 data[]）→ id 列表；404 未知通道；凭证缺真话；零值。
 *   · 加/改通道钉：apiKey 写本地 + config 写回 + 热生效（call 即见新通道/新 model）；校验 400 族。
 *   · R9 A线 新钉：alias 人话层（盘上通道行 alias 字段 / 显示 / 校验 / 重排不洗 / 重启存活）、
 *     仪表盘观测（usage.jsonl 尾读 → latency/usage 行字段）、M-6 余额（deepseek 官方 /user/balance
 *     直挂 + 假 fetch；nvidia「—」真话；零值）。
 * 一切值都是 TEST_ 假串（判官③零真值）；真 .credentials.yaml / 生产 12742 / 生产 12741 零触碰。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import http from 'node:http'
import { startShell } from '../server.mjs'
import { mountModelsAdmin } from '../models-admin.mjs'
import { tempHome, writeServiceToken, cleanup } from './helpers.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/* ---------------- 夹具：mockA（Messages 形）/ mockB（OpenAI 形 + /models） ---------------- */

function mockMessages() {
  const hits = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      hits.push({ headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ content: [{ type: 'text', text: 'ok-a' }], stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 3 } }))
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, hits, url: `http://127.0.0.1:${server.address().port}` })))
}

function mockOpenAi() {
  const hits = []
  const modelHits = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (req.method === 'GET' && /\/models$/.test(req.url)) {
        modelHits.push({ headers: req.headers, url: req.url })
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ object: 'list', data: [{ id: 'test/model-1' }, { id: 'test/model-2' }, { id: 'test/model-3' }] }))
        return
      }
      hits.push({ headers: req.headers, body: JSON.parse(raw || '{}') })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: 'ok-b' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3 } }))
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, hits, modelHits, url: `http://127.0.0.1:${server.address().port}` })))
}

const REF_VALUE_V1 = 'TEST_REF_VALUE_0001'
const REF_VALUE_V2 = 'TEST_REF_VALUE_ROTATED_02'

function fixtureYaml(v1 = REF_VALUE_V1) {
  return [
    'version: 1',
    'records:',
    '  not_a_ref: SHOULD_NOT_APPEAR',
    'refs:',
    '  TEST_REF_KEY_1: ' + v1,
  ].join('\n') + '\n'
}

async function startStack() {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  writeFileSync(join(home, '.credentials.yaml'), fixtureYaml(), 'utf8') // TEST_ 夹具 yaml（壳的 home 下，非 DSH 真件）
  const a = await mockMessages()
  const b = await mockOpenAi()
  const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
  atomicWriteJson(
    join(shellDir, 'config.json'),
    {
      v: 1,
      companionName: '测试同伴',
      channels: [
        { name: 'mock-a', api: 'deepseek-account', model: 'mock-flash', baseURL: a.url, credential: 'deepseek-account', contextWindow: 128_000, maxTokens: 8_192 },
        { name: 'ref-ch', api: 'openai-completions', model: 'test/model-2', baseURL: b.url, credentialRef: 'TEST_REF_KEY_1', contextWindow: 1_000_000, maxTokens: 131_072 },
      ],
    },
    0o600,
  )
  atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: { 'deepseek-account': { token: 'TEST_TOKEN_E2E' } } }, 0o600)
  const shell = await startShell({ home, port: 0, echo: false })
  return { home, shellDir, a, b, shell }
}

async function stopStack(s) {
  await s.shell.close()
  s.a.server.close()
  s.b.server.close()
  cleanup(s.home)
}

function request(port, method, path, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8')
    const req = http.request(
      { host: '127.0.0.1', port, path, method, headers: { ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}), ...headers } },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8')
          let json = null
          try { json = JSON.parse(raw || 'null') } catch { json = null }
          resolve({ status: res.statusCode, headers: res.headers, raw, json })
        })
      },
    )
    req.on('error', reject)
    if (data) req.end(data)
    else req.end()
  })
}

const webTokenOf = (shellDir) => JSON.parse(readFileSync(join(shellDir, 'web-token.json'), 'utf8')).token
const cookieOf = (line) => line.split('\n')[0].split(';')[0]
async function login(port, token) {
  const res = await request(port, 'GET', `/web?token=${encodeURIComponent(token)}`)
  assert.equal(res.status, 200)
  return (res.headers['set-cookie'] ?? []).join('\n')
}

/* ---------------- ①② 鉴权 + GET 列表钉 ---------------- */

test('模型管理列表钉：无凭 401；有凭出全行形状（source/status/isPrimary）；响应零值（yaml 值不回显）', async () => {
  const s = await startStack()
  try {
    // 无凭 401（GET 与 POST 同一条闸）
    assert.equal((await request(s.shell.port, 'GET', '/web/channels')).status, 401)
    const barePost = await request(s.shell.port, 'POST', '/web/channels/primary', { body: { name: 'ref-ch' } })
    assert.equal(barePost.status, 401)
    assert.match(barePost.json.error, /令牌缺失/)

    const cookie = cookieOf(await login(s.shell.port, webTokenOf(s.shellDir)))
    const view = await request(s.shell.port, 'GET', '/web/channels', { headers: { cookie } })
    assert.equal(view.status, 200)
    assert.equal(view.json.ok, true)
    assert.equal(view.json.primary, 'mock-a', '★主力 = 链首')
    assert.equal(view.json.hot, true)
    assert.equal(view.json.restartRequired, false)
    const [rowA, rowB] = view.json.channels
    assert.equal(rowA.name, 'mock-a')
    assert.equal(rowA.isPrimary, true)
    assert.equal(rowA.source, '本地')
    assert.equal(rowA.status, '配了')
    assert.equal(rowA.credential, 'deepseek-account')
    assert.equal(rowB.name, 'ref-ch')
    assert.equal(rowB.isPrimary, false)
    assert.equal(rowB.source, 'dsh-refs:TEST_REF_KEY_1', '凭证来源列报 refs 键名（键名不是值）')
    assert.equal(rowB.status, '配了')
    assert.equal(rowB.credentialRef, 'TEST_REF_KEY_1')
    assert.equal(rowB.contextWindow, 1_000_000, '上下文窗口列在场（维护者原话「上下文什么的」）')
    assert.equal(rowB.baseURL, s.b.url)
    // 零值：yaml 值与本地 token 都不进响应
    assert.doesNotMatch(view.raw, new RegExp(REF_VALUE_V1), 'yaml 值不回显')
    assert.doesNotMatch(view.raw, /TEST_TOKEN_E2E/, '本地 token 不回显')
    // 日志零值
    const logText = readFileSync(join(s.shellDir, 'shell.log'), 'utf8')
    assert.doesNotMatch(logText, new RegExp(REF_VALUE_V1), '日志零值（§0.6）')
    assert.doesNotMatch(logText, /TEST_TOKEN_E2E/, '日志零值（本地值也不进）')
  } finally {
    await stopStack(s)
  }
})

/* ---------------- ③④ credentialRef e2e + yaml 轮换热生效（不重启壳） ---------------- */

test('credentialRef e2e 钉：模型调用带 yaml refs 值；yaml 轮换（mtime/size 变）→ 不重启壳下一拍即用新值', async () => {
  const s = await startStack()
  try {
    const r1 = await s.shell.channel.call({ system: 'x', history: [{ role: 'user', content: 'hi' }], tools: [] })
    assert.equal(r1.text, 'ok-a', '链首 mock-a 成功即用（failover 不白切）')
    assert.equal(r1.channel, 'mock-a')
    assert.equal(s.a.hits.at(-1).headers['x-dsh-auth-token'], 'TEST_TOKEN_E2E', '本地通道走 credentials.json')

    // 切 ref-ch 为主力（后续调用直接打它）——通道级热生效在 ⑥ 专钉；这里只换序后看凭证来源
    const cookie = cookieOf(await login(s.shell.port, webTokenOf(s.shellDir)))
    const sw = await request(s.shell.port, 'POST', '/web/channels/primary', { headers: { cookie }, body: { name: 'ref-ch' } })
    assert.equal(sw.status, 200, sw.raw)
    const r2 = await s.shell.channel.call({ system: 'x', history: [{ role: 'user', content: 'hi' }], tools: [] })
    assert.equal(r2.channel, 'ref-ch', '热生效：不重启壳，下一轮从新主力出发')
    assert.equal(r2.text, 'ok-b')
    assert.equal(s.b.hits.at(-1).headers.authorization, `Bearer ${REF_VALUE_V1}`, 'ref 通道凭证 = yaml refs 值（动态凭证经 :370 现取）')

    // yaml 轮换（size 变）→ 同一壳进程下一拍即用新值（热跟端到端）
    writeFileSync(join(s.home, '.credentials.yaml'), fixtureYaml(REF_VALUE_V2), 'utf8')
    const r3 = await s.shell.channel.call({ system: 'x', history: [{ role: 'user', content: 'hi' }], tools: [] })
    assert.equal(r3.channel, 'ref-ch')
    assert.equal(s.b.hits.at(-1).headers.authorization, `Bearer ${REF_VALUE_V2}`, 'DSH 侧轮换 key → 壳下一拍即用（不重启壳）')
  } finally {
    await stopStack(s)
  }
})

/* ---------------- ⑤ 409 钉：ref 通道的密钥写面 ---------------- */

test('409 钉：POST /web/credentials 对 credentialRef 通道 → 409 + yaml 字节不变 + credentials.json 无新键', async () => {
  const s = await startStack()
  try {
    const cookie = cookieOf(await login(s.shell.port, webTokenOf(s.shellDir)))
    const yamlBefore = readFileSync(join(s.home, '.credentials.yaml'), 'utf8')
    const credBefore = readFileSync(join(s.shellDir, 'credentials.json'), 'utf8')
    const res = await request(s.shell.port, 'POST', '/web/credentials', {
      headers: { cookie },
      body: { channel: 'TEST_REF_KEY_1', apiKey: 'TEST_TRY_WRITE_0004' },
    })
    assert.equal(res.status, 409, res.raw)
    assert.match(res.json.error, /只读永不写/, '真话：yaml 只读永不写')
    assert.match(res.json.error, /DSH 侧轮换/, '真话：换 key 的正路（DSH 侧轮换，壳热跟）')
    assert.equal(readFileSync(join(s.home, '.credentials.yaml'), 'utf8'), yamlBefore, 'yaml 字节级未动（只读钉）')
    assert.equal(readFileSync(join(s.shellDir, 'credentials.json'), 'utf8'), credBefore, 'credentials.json 未动（不落影子键）')
    // 纯本地通道照常可写（零回归：ref 机制不伤旧写面）
    const okLocal = await request(s.shell.port, 'POST', '/web/credentials', {
      headers: { cookie },
      body: { channel: 'deepseek-account', apiKey: 'TEST_LOCAL_WRITE_0005' },
    })
    assert.equal(okLocal.status, 200, okLocal.raw)
  } finally {
    await stopStack(s)
  }
})

/* ---------------- ⑥ primary 重排 + 热生效实锤 + config 写回保留 raw 键 ---------------- */

test('primary 钉：重排写回盘上 config + 热生效实锤（不重启壳下一轮打新主力）+ companionName 保留', async () => {
  const s = await startStack()
  try {
    const cookie = cookieOf(await login(s.shell.port, webTokenOf(s.shellDir)))
    const res = await request(s.shell.port, 'POST', '/web/channels/primary', { headers: { cookie }, body: { name: 'ref-ch' } })
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, true)
    assert.equal(res.json.hot, true)
    assert.equal(res.json.restartRequired, false)
    // 盘上写回：链序落 config.json（channels[0] = ref-ch）+ raw 其它键保留
    const onDisk = JSON.parse(readFileSync(join(s.shellDir, 'config.json'), 'utf8'))
    assert.equal(onDisk.channels[0].name, 'ref-ch')
    assert.equal(onDisk.channels[1].name, 'mock-a')
    assert.equal(onDisk.companionName, '测试同伴', 'config 写回保留 raw 其它键（sanitize 不吞别人的键）')
    assert.equal(onDisk.channels[0].credentialRef, 'TEST_REF_KEY_1', 'credentialRef 非空写回')
    assert.equal(onDisk.channels[1].credentialRef, undefined, '无 ref 通道不带 credentialRef 键')
    // GET 列表 isPrimary 已变
    const view = await request(s.shell.port, 'GET', '/web/channels', { headers: { cookie } })
    assert.equal(view.json.primary, 'ref-ch')
    assert.equal(view.json.channels.find((c) => c.name === 'ref-ch').isPrimary, true)
    // 热生效实锤：不重启壳，下一轮调用从新主力出发（mockA 不再被打）
    const aHitsBefore = s.a.hits.length
    const r = await s.shell.channel.call({ system: 'x', history: [{ role: 'user', content: 'hi' }], tools: [] })
    assert.equal(r.channel, 'ref-ch')
    assert.equal(s.a.hits.length, aHitsBefore, '旧主力不再被调用（原地重排生效——candidateOrder 每轮现读）')
    // 已是主力再设 = 幂等 200
    const again = await request(s.shell.port, 'POST', '/web/channels/primary', { headers: { cookie }, body: { name: 'ref-ch' } })
    assert.equal(again.status, 200)
    assert.match(again.json.note, /已是主力/)
  } finally {
    await stopStack(s)
  }
})

/* ---------------- ⑦ models 索引代理钉 ---------------- */

test('models 索引代理钉：mock /models → id 列表；404 未知通道；凭证缺真话；零值', async () => {
  const s = await startStack()
  try {
    const cookie = cookieOf(await login(s.shell.port, webTokenOf(s.shellDir)))
    // 正路：ref 通道 → 壳代理 GET <baseURL>/models（Bearer = yaml 值，但值不进响应）
    const ok = await request(s.shell.port, 'POST', '/web/channels/models', { headers: { cookie }, body: { name: 'ref-ch' } })
    assert.equal(ok.status, 200, ok.raw)
    assert.equal(ok.json.ok, true)
    assert.deepEqual(ok.json.models, ['test/model-1', 'test/model-2', 'test/model-3'])
    assert.equal(ok.json.count, 3)
    assert.match(s.b.modelHits[0].headers.authorization, /^Bearer TEST_REF_VALUE/, '代理确实带了该通道凭证（不假索引）')
    assert.doesNotMatch(ok.raw, new RegExp(REF_VALUE_V1), '响应零值（Bearer 头不进响应）')
    // 未知通道 404
    const miss = await request(s.shell.port, 'POST', '/web/channels/models', { headers: { cookie }, body: { name: 'nope' } })
    assert.equal(miss.status, 404)
    // 凭证缺真话：加一个本地 key 通道 → 清凭（401 路径）→ 索引真话「凭证缺」
    const add = await request(s.shell.port, 'POST', '/web/channels', {
      headers: { cookie },
      body: { channel: { name: 'vol-ch', api: 'openai-completions', model: 'test/model-1', baseURL: s.b.url, apiKey: 'TEST_VOL_KEY_0006' } },
    })
    assert.equal(add.status, 200, add.raw)
    assert.equal(s.shell.credentials.clear('vol-ch'), true, '清凭（模拟 401 后状态）')
    const noCred = await request(s.shell.port, 'POST', '/web/channels/models', { headers: { cookie }, body: { name: 'vol-ch' } })
    assert.equal(noCred.status, 200)
    assert.equal(noCred.json.ok, false)
    assert.match(noCred.json.error, /凭证缺/, '失败真话（describe 语义，零值）')
    // 日志零值
    const logText = readFileSync(join(s.shellDir, 'shell.log'), 'utf8')
    assert.doesNotMatch(logText, new RegExp(REF_VALUE_V1))
    assert.doesNotMatch(logText, /TEST_VOL_KEY_0006/)
  } finally {
    await stopStack(s)
  }
})

/* ---------------- ⑧⑨ 加/改通道钉 ---------------- */

test('加通道钉：apiKey 写本地 + config 写回 + 热生效（call 即见）；校验 400 族（api/model/凭证来源/ref+key 二选一）', async () => {
  const s = await startStack()
  try {
    const cookie = cookieOf(await login(s.shell.port, webTokenOf(s.shellDir)))
    // 校验族：不合法一律 400 且盘不动
    for (const [bad, pattern] of [
      [{ name: 'x', api: 'wrong-api', model: 'm', baseURL: s.b.url, apiKey: 'TEST_K' }, /api 不合法/],
      [{ name: 'x', api: 'openai-completions', model: '', baseURL: s.b.url, apiKey: 'TEST_K' }, /model 缺/],
      [{ name: 'x', api: 'openai-completions', model: 'm', baseURL: s.b.url }, /凭证来源/],
      [{ name: 'x', api: 'openai-completions', model: 'm', baseURL: s.b.url, credentialRef: 'TEST_REF_KEY_1', apiKey: 'TEST_K' }, /二选一/],
      [{ name: 'x', api: 'openai-completions', model: 'm', baseURL: s.b.url, apiKey: 'TEST_K', credentialRef: '   ' }, /credentialRef 不合法/],
    ]) {
      const res = await request(s.shell.port, 'POST', '/web/channels', { headers: { cookie }, body: { channel: bad } })
      assert.equal(res.status, 400, JSON.stringify(bad))
      assert.match(res.json.error, pattern)
    }
    const diskBefore = readFileSync(join(s.shellDir, 'config.json'), 'utf8')
    assert.equal(JSON.parse(diskBefore).channels.length, 2, '坏形状一次都没写盘')

    // 正路：apiKey 模式加通道
    const ok = await request(s.shell.port, 'POST', '/web/channels', {
      headers: { cookie },
      body: { channel: { name: 'test-add', api: 'openai-completions', model: 'test/model-3', baseURL: s.b.url, apiKey: 'TEST_ADD_KEY_0007', contextWindow: 200_000 } },
    })
    assert.equal(ok.status, 200, ok.raw)
    assert.equal(ok.json.hot, true)
    assert.doesNotMatch(ok.raw, /TEST_ADD_KEY_0007/, '回执零值（key 不回显）')
    // 盘上：config 通道在 + credentials.json 有键（set 落本地）
    const onDisk = JSON.parse(readFileSync(join(s.shellDir, 'config.json'), 'utf8'))
    const added = onDisk.channels.find((c) => c.name === 'test-add')
    assert.ok(added, 'config.json 写回通道行')
    assert.equal(added.credential, 'test-add', 'credential 缺省回落 name（本地键名）')
    assert.equal(added.contextWindow, 200_000)
    assert.equal(JSON.parse(readFileSync(join(s.shellDir, 'credentials.json'), 'utf8')).channels['test-add'].apiKey, 'TEST_ADD_KEY_0007')
    // GET 列表含新通道（来源 = 本地）
    const view = await request(s.shell.port, 'GET', '/web/channels', { headers: { cookie } })
    const row = view.json.channels.find((c) => c.name === 'test-add')
    assert.equal(row.source, '本地')
    assert.equal(row.isPrimary, false, '新通道排链尾（不抢主力）')
    // 热生效实锤：切新通道为主力 → call 直接打它（不重启壳）
    await request(s.shell.port, 'POST', '/web/channels/primary', { headers: { cookie }, body: { name: 'test-add' } })
    const r = await s.shell.channel.call({ system: 'x', history: [{ role: 'user', content: 'hi' }], tools: [] })
    assert.equal(r.channel, 'test-add')
    assert.equal(r.text, 'ok-b')
    assert.equal(s.b.hits.at(-1).headers.authorization, 'Bearer TEST_ADD_KEY_0007', '新通道凭证当场生效')
  } finally {
    await stopStack(s)
  }
})

test('改通道钉：点选换 model（POST /web/channels 改既有通道）→ 盘上/内存/下一轮调用三处一致', async () => {
  const s = await startStack()
  try {
    const cookie = cookieOf(await login(s.shell.port, webTokenOf(s.shellDir)))
    // 切 ref-ch 主力后改它的 model（页面「点选换 model」的形状：{name, model} 两键）
    await request(s.shell.port, 'POST', '/web/channels/primary', { headers: { cookie }, body: { name: 'ref-ch' } })
    const res = await request(s.shell.port, 'POST', '/web/channels', { headers: { cookie }, body: { channel: { name: 'ref-ch', model: 'test/model-1' } } })
    assert.equal(res.status, 200, res.raw)
    assert.equal(res.json.channel.model, 'test/model-1')
    assert.equal(res.json.channel.credentialRef, 'TEST_REF_KEY_1', '改 model 不动凭证形状')
    // 盘上 / GET / 下一轮调用三处一致
    const onDisk = JSON.parse(readFileSync(join(s.shellDir, 'config.json'), 'utf8'))
    assert.equal(onDisk.channels.find((c) => c.name === 'ref-ch').model, 'test/model-1')
    const view = await request(s.shell.port, 'GET', '/web/channels', { headers: { cookie } })
    assert.equal(view.json.channels.find((c) => c.name === 'ref-ch').model, 'test/model-1')
    const r = await s.shell.channel.call({ system: 'x', history: [{ role: 'user', content: 'hi' }], tools: [] })
    assert.equal(s.b.hits.at(-1).body.model, 'test/model-1', '热生效：下一轮请求体就是新 model（原地 Object.assign）')
    assert.equal(r.channel, 'ref-ch')
    // 同 size 覆写场景顺带钉：mtime 推进后 yaml 轮换仍被热跟（sleep 后写同长值）
    await sleep(40)
    writeFileSync(join(s.home, '.credentials.yaml'), fixtureYaml(REF_VALUE_V2), 'utf8')
    await s.shell.channel.call({ system: 'x', history: [{ role: 'user', content: 'hi' }], tools: [] })
    assert.equal(s.b.hits.at(-1).headers.authorization, `Bearer ${REF_VALUE_V2}`, '同 size 轮换也热跟（mtime 键）')
  } finally {
    await stopStack(s)
  }
})

/* ================= R9 模型通道配置面（A线）：alias 人话层 / 仪表盘观测 / M-6 余额 =================
 * 新钉（施工稿 §2.2/§2.3/§2.5）：
 *   · alias：POST 显式改 → 盘上 config 通道行 alias 字段 + GET 显示；改即覆盖 / 空串即清 /
 *     超长 400；主力重排与改 model 的写回不洗别名；关壳重启后仍在（盘上单一事实——sanitizeConfig
 *     不认 alias，models-admin mount 播种 + 写盘回注）。
 *   · 仪表盘观测：GET /web/channels 行带 latency（usage.jsonl 尾读，最新一行 latencyMs）/usage
 *     （今日调用数与令牌——跨天不算今日；坏行跳过；没账 = null「还没调用」）。
 *   · M-6 余额：deepseek 卡只对接官方 GET https://api.deepseek.com/user/balance（Bearer=通道凭证，
 *     零回显）；OpenAI 兼容通道没有余额端点 → 真话「—」不发注定失败的请求；凭证缺真话；上游
 *     非 200 真话。直挂 mountModelsAdmin + 假 fetch（不碰真 12742/12741，零真值）。
 */

test('R9 A线 alias 钉：POST 显式改 → 盘上通道行 alias 字段 + GET 显示；校验族；空串清空；重排不洗', async () => {
  const s = await startStack()
  try {
    const cookie = cookieOf(await login(s.shell.port, webTokenOf(s.shellDir)))
    // ① 显式设置（{name, alias} 两键形状——页面 ✎ 行内编辑的调用形状）
    const set1 = await request(s.shell.port, 'POST', '/web/channels', { headers: { cookie }, body: { channel: { name: 'mock-a', alias: 'DeepSeek 官方' } } })
    assert.equal(set1.status, 200, set1.raw)
    assert.equal(set1.json.channel.alias, 'DeepSeek 官方')
    const onDisk1 = JSON.parse(readFileSync(join(s.shellDir, 'config.json'), 'utf8'))
    assert.equal(onDisk1.channels.find((c) => c.name === 'mock-a').alias, 'DeepSeek 官方', '盘上通道行带 alias 字段（config 通道加 alias）')
    assert.equal(onDisk1.channels.find((c) => c.name === 'ref-ch').alias, undefined, '未设通道不带 alias 键（形状不扩散）')
    // ② GET 显示 + 零值照旧（alias 是人话名不是密钥——回显无妨；密钥零回显不破）
    const view = await request(s.shell.port, 'GET', '/web/channels', { headers: { cookie } })
    assert.equal(view.json.channels.find((c) => c.name === 'mock-a').alias, 'DeepSeek 官方')
    assert.equal(view.json.channels.find((c) => c.name === 'ref-ch').alias, '')
    assert.doesNotMatch(view.raw, new RegExp(REF_VALUE_V1), 'yaml 值不回显（零值照旧）')
    assert.doesNotMatch(view.raw, /TEST_TOKEN_E2E/, '本地 token 不回显（零值照旧）')
    // ③ 校验族：非字符串 / 超长 400（盘不动）
    const badType = await request(s.shell.port, 'POST', '/web/channels', { headers: { cookie }, body: { channel: { name: 'mock-a', alias: 5 } } })
    assert.equal(badType.status, 400)
    assert.match(badType.json.error, /alias 不合法/)
    const tooLong = await request(s.shell.port, 'POST', '/web/channels', { headers: { cookie }, body: { channel: { name: 'mock-a', alias: 'x'.repeat(65) } } })
    assert.equal(tooLong.status, 400)
    assert.match(tooLong.json.error, /alias 超长/)
    // ④ 主力重排（不带 alias 的写回）不洗别名——盘上单一事实经 map 回注
    await request(s.shell.port, 'POST', '/web/channels/primary', { headers: { cookie }, body: { name: 'ref-ch' } })
    const onDisk2 = JSON.parse(readFileSync(join(s.shellDir, 'config.json'), 'utf8'))
    assert.equal(onDisk2.channels[0].name, 'ref-ch')
    assert.equal(onDisk2.channels.find((c) => c.name === 'mock-a').alias, 'DeepSeek 官方', '重排写回不洗 alias')
    // ⑤ 空串清空 → 盘上键消失（改即覆盖 / 空即清，§2.3）
    const clr = await request(s.shell.port, 'POST', '/web/channels', { headers: { cookie }, body: { channel: { name: 'mock-a', alias: '   ' } } })
    assert.equal(clr.status, 200, clr.raw)
    assert.equal(clr.json.channel.alias, '')
    const onDisk3 = JSON.parse(readFileSync(join(s.shellDir, 'config.json'), 'utf8'))
    assert.equal(onDisk3.channels.find((c) => c.name === 'mock-a').alias, undefined, '清空后盘上不带 alias 键')
  } finally {
    await stopStack(s)
  }
})

test('R9 A线 alias 重启存活钉：设 alias → 关壳 → 同 home 重启 → GET 仍显示；改 model 不带 alias → 盘上别名不洗', async () => {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  writeFileSync(join(home, '.credentials.yaml'), fixtureYaml(), 'utf8')
  const a = await mockMessages()
  const b = await mockOpenAi()
  const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
  atomicWriteJson(
    join(shellDir, 'config.json'),
    {
      v: 1,
      channels: [
        { name: 'mock-a', api: 'deepseek-account', model: 'mock-flash', baseURL: a.url, credential: 'deepseek-account', contextWindow: 128_000, maxTokens: 8_192 },
        { name: 'ref-ch', api: 'openai-completions', model: 'test/model-2', baseURL: b.url, credentialRef: 'TEST_REF_KEY_1', contextWindow: 1_000_000, maxTokens: 131_072 },
      ],
    },
    0o600,
  )
  atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: { 'deepseek-account': { token: 'TEST_TOKEN_E2E' } } }, 0o600)
  const shell1 = await startShell({ home, port: 0, echo: false })
  try {
    const cookie1 = cookieOf(await login(shell1.port, webTokenOf(shellDir)))
    const set1 = await request(shell1.port, 'POST', '/web/channels', { headers: { cookie: cookie1 }, body: { channel: { name: 'ref-ch', alias: 'NVIDIA 主力' } } })
    assert.equal(set1.status, 200, set1.raw)
  } finally {
    await shell1.close()
    // mock 留到 shell2 段末尾再关（R9 A线续作记因：M0-3 切换即测试上线后，改 model 会先发最小
    // 请求——shell2 段的改 model 钉需要 mock 在线，否则被测试先行正确拦下）。
  }
  // 同 home 重启：sanitizeConfig 不认 alias → 内存通道对象不带它；models-admin mount 从盘播种，
  // GET 与后续写盘都回注——盘上单一事实（不因重启丢名）。
  const shell2 = await startShell({ home, port: 0, echo: false })
  try {
    const cookie2 = cookieOf(await login(shell2.port, webTokenOf(shellDir)))
    const view = await request(shell2.port, 'GET', '/web/channels', { headers: { cookie: cookie2 } })
    assert.equal(view.status, 200)
    assert.equal(view.json.channels.find((c) => c.name === 'ref-ch').alias, 'NVIDIA 主力', '重启后 alias 仍在（盘读回注）')
    // 改 model（不带 alias）→ 写盘后别名不洗（「改形状不洗显示层」同族钉）；M0-3：改 model 先过
    // 最小测试（mock 在线 → 通过 → recentModels 置顶也顺带落）
    const chg = await request(shell2.port, 'POST', '/web/channels', { headers: { cookie: cookie2 }, body: { channel: { name: 'ref-ch', model: 'test/model-1' } } })
    assert.equal(chg.status, 200, chg.raw)
    assert.equal(chg.json.ok, true, chg.raw)
    assert.equal(chg.json.test?.ok, true, 'M0-3：改 model 自动最小测试通过（回执带 test）')
    const onDisk = JSON.parse(readFileSync(join(shellDir, 'config.json'), 'utf8'))
    assert.equal(onDisk.channels.find((c) => c.name === 'ref-ch').model, 'test/model-1')
    assert.equal(onDisk.channels.find((c) => c.name === 'ref-ch').alias, 'NVIDIA 主力', '改 model 的写回不洗 alias（map 回注）')
    assert.deepEqual(onDisk.channels.find((c) => c.name === 'ref-ch').recentModels, ['test/model-1'], '§2.4 #3：改 model 成功 → recentModels 置顶（新 id 在前；盘上原本无 recent，只落新 id）')
    const view2 = await request(shell2.port, 'GET', '/web/channels', { headers: { cookie: cookie2 } })
    assert.equal(view2.json.channels.find((c) => c.name === 'ref-ch').alias, 'NVIDIA 主力')
  } finally {
    await shell2.close()
    a.server.close()
    b.server.close()
    cleanup(home)
  }
})

test('R9 A线 仪表盘观测钉：GET /web/channels 行带 latency/usage（usage.jsonl 尾读——最新一行 latencyMs + 今日调用/令牌；跨天不算今日；坏行跳过；没账 = null）', async () => {
  const s = await startStack()
  try {
    const cookie = cookieOf(await login(s.shell.port, webTokenOf(s.shellDir)))
    // 没账：latency null（显示「还没调用」——不编数）
    const view0 = await request(s.shell.port, 'GET', '/web/channels', { headers: { cookie } })
    assert.equal(view0.json.channels.find((c) => c.name === 'mock-a').latency, null)
    assert.deepEqual(view0.json.channels.find((c) => c.name === 'mock-a').usage, { todayCalls: 0, todayTokens: 0 })
    // 写 usage.jsonl 夹具（appendUsage 行形状：{at, sid, channel, model, estTok, water, usageIn, usageOut, latencyMs, note}）
    const now = Date.now()
    const rows = [
      { at: now - 26 * 3_600_000, sid: 'web-x', channel: 'mock-a', model: 'mock-flash', estTok: 1, water: 0, usageIn: 7, usageOut: 3, latencyMs: 999, note: 'yesterday' },
      { at: now - 60_000, sid: 'web-x', channel: 'mock-a', model: 'mock-flash', estTok: 1, water: 0, usageIn: 100, usageOut: 50, latencyMs: 1234, note: 'today-1' },
      '这不是 JSON 的坏行——显示面只认好行',
      { at: now - 1_000, sid: 'web-x', channel: 'mock-a', model: 'mock-flash', estTok: 1, water: 0, usageIn: 10, usageOut: 5, latencyMs: 2_000, note: 'today-2' },
      { at: now - 500, sid: 'web-x', channel: 'ref-ch', model: 'test/model-2', estTok: 1, water: 0, usageIn: 1, usageOut: 1, latencyMs: 456, note: 'today-ref' },
    ]
    const raw = rows.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n'
    writeFileSync(join(s.shellDir, 'usage.jsonl'), raw, 'utf8')
    const view = await request(s.shell.port, 'GET', '/web/channels', { headers: { cookie } })
    assert.equal(view.status, 200, view.raw)
    const rowA = view.json.channels.find((c) => c.name === 'mock-a')
    assert.equal(rowA.latency.lastLatencyMs, 2_000, '最后一次调用的 latencyMs = 最新一行（不是第一行）')
    assert.ok(rowA.latency.lastCallAt >= now - 60_000, 'lastCallAt 在场')
    assert.equal(rowA.usage.todayCalls, 2, '跨天那行不算今日')
    assert.equal(rowA.usage.todayTokens, 165, '今日令牌 = 100+50+10+5（坏行不计）')
    const rowB = view.json.channels.find((c) => c.name === 'ref-ch')
    assert.equal(rowB.latency.lastLatencyMs, 456)
    assert.equal(rowB.usage.todayCalls, 1)
    assert.equal(rowB.usage.todayTokens, 2)
    // 零值照旧（观测面加字段不破密钥零回显）
    assert.doesNotMatch(view.raw, new RegExp(REF_VALUE_V1))
    assert.doesNotMatch(view.raw, /TEST_TOKEN_E2E/)
  } finally {
    await stopStack(s)
  }
})

/* ---------------- M-6 余额钉：直挂 mountModelsAdmin + 假 fetch（不碰真网） ---------------- */

/** 直挂夹具：假 req（PassThrough 流）/ 假 res（收状态与体）/ POST 一步走完。 */
function adminPost(admin, path, bodyObj) {
  const req = new PassThrough()
  const res = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(k, v) { this.headers[k] = v },
    end(b) { this.body = String(b ?? '') },
  }
  const p = admin.handle(req, res, { path, method: 'POST' })
  req.end(bodyObj == null ? '' : JSON.stringify(bodyObj))
  return p.then(() => {
    let json = null
    try { json = JSON.parse(res.body || 'null') } catch { json = null }
    return { status: res.statusCode, raw: res.body, json }
  })
}

test('R9 A线 M-6 余额钉（假 fetch）：deepseek 卡只打官方 /user/balance（Bearer=通道凭证，零回显）；nvidia 卡「—」真话不发请求；凭证缺真话；上游 404 真话', async () => {
  const { home, shellDir } = tempHome()
  try {
    const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
    const configPath = join(shellDir, 'config.json')
    atomicWriteJson(
      configPath,
      {
        v: 1,
        channels: [
          { name: 'ds-ch', api: 'deepseek-account', model: 'deepseek-flash', baseURL: 'https://api.deepseek.com/anthropic', credential: 'ds-key', contextWindow: 1_000_000, maxTokens: 256_000 },
          { name: 'ds-broke', api: 'deepseek-account', model: 'deepseek-flash', baseURL: 'https://api.deepseek.com/anthropic', credential: 'no-key', contextWindow: 1_000_000, maxTokens: 256_000 },
          { name: 'nv-ch', api: 'openai-completions', model: 'test/model-1', baseURL: 'https://integrate.api.nvidia.example/v1', credential: 'nv-key', contextWindow: 128_000, maxTokens: 8_192 },
          { name: 'ds-open', api: 'openai-completions', model: 'deepseek-chat', baseURL: 'https://api.deepseek.com/v1', credential: 'ds-open-key', contextWindow: 128_000, maxTokens: 8_192 },
        ],
      },
      0o600,
    )
    const cfg = JSON.parse(readFileSync(configPath, 'utf8'))
    const calls = []
    const fakeFetch = async (url, opts) => {
      calls.push({ url, opts })
      if (calls.length === 1) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '110.05', granted_balance: '10.00', topped_up_balance: '100.00' }] }),
        }
      }
      return { ok: false, status: 404, text: async () => JSON.stringify({ error: { message: 'Not Found' } }) }
    }
    const credentials = {
      channels: { 'ds-key': { kind: 'token', value: 'TEST_DS_BAL_KEY' }, 'ds-open-key': { kind: 'apiKey', value: 'TEST_DS_OPEN_KEY' } },
      describe: (k) => (credentials.channels[k] ? '配了' : '缺'),
      sourceOf: (k) => (credentials.channels[k] ? '本地' : '缺'),
      set: () => {},
    }
    const admin = mountModelsAdmin({ shellDir, cfg, credentials, configPath, log: () => {}, authed: () => true, fetchImpl: fakeFetch })
    // ① deepseek 卡：官方端点 + 通道凭证 + 应答映射（余额值可显示——消费数据不是密钥）
    const r1 = await adminPost(admin, '/web/channels/balance', { name: 'ds-ch' })
    assert.equal(r1.status, 200, r1.raw)
    assert.equal(r1.json.ok, true)
    assert.equal(r1.json.totalBalance, '110.05')
    assert.equal(r1.json.currency, 'CNY')
    assert.equal(r1.json.available, true)
    assert.equal(r1.json.source, 'deepseek /user/balance')
    assert.equal(calls[0].url, 'https://api.deepseek.com/user/balance', '只对接 deepseek 官方余额端点（M-6 口径）')
    assert.equal(calls[0].opts.method, 'GET')
    assert.equal(calls[0].opts.headers.authorization, 'Bearer TEST_DS_BAL_KEY', '用该通道凭证上行（不假查）')
    assert.doesNotMatch(r1.raw, /TEST_DS_BAL_KEY/, '零值：凭证不回显（余额值可显示）')
    // ①′ 真机形状钉：openai-completions + 官方 baseURL（api.deepseek.com/v1）也是 deepseek 卡
    //    （平台判别而非适配器判别——真机 deepseek 卡就是这个形状）
    const r1b = await adminPost(admin, '/web/channels/balance', { name: 'ds-open' })
    assert.equal(r1b.status, 200, r1b.raw)
    assert.equal(r1b.json.ok, false, '第二个请求走 fakeFetch 的 404 分支')
    assert.equal(calls[1].url, 'https://api.deepseek.com/user/balance', '平台判别：官方 baseURL 的 openai 通道同样只打官方端点')
    assert.equal(calls[1].opts.headers.authorization, 'Bearer TEST_DS_OPEN_KEY', '用该通道自己的凭证')
    // ② nvidia 卡（openai-completions）：没有余额端点 → 真话「—」，不发注定失败的请求
    const r2 = await adminPost(admin, '/web/channels/balance', { name: 'nv-ch' })
    assert.equal(r2.status, 200, r2.raw)
    assert.equal(r2.json.ok, false)
    assert.equal(r2.json.unsupported, true)
    assert.match(r2.json.error, /没有余额端点/)
    assert.match(r2.json.error, /—/, '卡片显示「—」的服务端口径')
    assert.equal(calls.length, 2, 'OpenAI 兼容通道不发余额请求（nv-ch 未加新调用）')
    // ③ 凭证缺：真话（describe 语义），不发请求
    const r3 = await adminPost(admin, '/web/channels/balance', { name: 'ds-broke' })
    assert.equal(r3.status, 200, r3.raw)
    assert.equal(r3.json.ok, false)
    assert.match(r3.json.error, /凭证缺/)
    assert.equal(calls.length, 2)
    // ④ 上游非 200：真话（HTTP 状态 + error.message 截 140），零值
    const r4 = await adminPost(admin, '/web/channels/balance', { name: 'ds-ch' })
    assert.equal(r4.status, 200, r4.raw)
    assert.equal(r4.json.ok, false)
    assert.match(r4.json.error, /余额查询失败（HTTP 404）/)
    assert.match(r4.json.error, /Not Found/)
    assert.doesNotMatch(r4.raw, /TEST_DS_BAL_KEY/)
    // ⑤ 未知通道 404 / name 缺 400
    const r5 = await adminPost(admin, '/web/channels/balance', { name: 'nope' })
    assert.equal(r5.status, 404)
    const r6 = await adminPost(admin, '/web/channels/balance', {})
    assert.equal(r6.status, 400)
    assert.match(r6.json.error, /name 缺/)
  } finally {
    cleanup(home)
  }
})

/* ================= R9 A线续作钉（2026-12-02 第三实例接力）：M0-3 切换即测试 / M0-5 审计一行 /
 * M0-7 健康四态徽章 / §2.4 #3 最近使用置顶三。对照施工稿 §0 契约钉补缺（判官④钉覆盖面）。 ================= */

import { createHealthCache } from '../lib/channel-test.mjs'
import { readFileSync as readAudit } from 'node:fs'

/** 直挂夹具：POST 一步走完（M-6 adminPost 同款复用）。 */
function adminTestPost(admin, path, bodyObj) {
  const req = new PassThrough()
  const res = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(k, v) { this.headers[k] = v },
    end(b) { this.body = String(b ?? '') },
  }
  const p = admin.handle(req, res, { path, method: 'POST' })
  req.end(bodyObj == null ? '' : JSON.stringify(bodyObj))
  return p.then(() => {
    let json = null
    try { json = JSON.parse(res.body || 'null') } catch { json = null }
    return { status: res.statusCode, raw: res.body, json }
  })
}

test('R9 续作 M0-7 健康测试钉（直挂+假 fetch+可控钟）：test 路由四态（●通附延迟/✗down人话/○未测/凭证缺）+ 10 分钟缓存 + openai 线格式 + 零值', async () => {
  const { home, shellDir } = tempHome()
  try {
    const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
    const configPath = join(shellDir, 'config.json')
    atomicWriteJson(
      configPath,
      {
        v: 1,
        channels: [
          { name: 'ds-ch', api: 'deepseek-account', model: 'deepseek-flash', baseURL: 'https://api.deepseek.example/anthropic', credential: 'ds-key', contextWindow: 128_000, maxTokens: 8_192 },
          { name: 'ds-broke', api: 'deepseek-account', model: 'deepseek-flash', baseURL: 'https://api.deepseek.example/anthropic', credential: 'no-key', contextWindow: 128_000, maxTokens: 8_192 },
          { name: 'no-base', api: 'deepseek-account', model: 'deepseek-flash', baseURL: '', credential: 'ds-key', contextWindow: 128_000, maxTokens: 8_192 },
          { name: 'nv-ch', api: 'openai-completions', model: 'test/model-1', baseURL: 'https://integrate.api.nvidia.example/v1', credential: 'nv-key', contextWindow: 128_000, maxTokens: 8_192 },
        ],
      },
      0o600,
    )
    const cfg = JSON.parse(readAudit(configPath, 'utf8'))
    const calls = []
    const fakeFetch = async (url, opts) => {
      calls.push({ url, opts })
      if (calls.length === 1) return { ok: true, status: 200, text: async () => JSON.stringify({ content: [{ type: 'text', text: 'pong' }] }) }
      return { ok: false, status: 401, text: async () => JSON.stringify({ error: { message: 'bad key' } }) }
    }
    let clock = 10_000_000
    const healthCache = createHealthCache({ now: () => clock })
    const credentials = {
      channels: { 'ds-key': { kind: 'token', value: 'TEST_DS_TEST_KEY' }, 'nv-key': { kind: 'apiKey', value: 'TEST_NV_TEST_KEY' } },
      describe: (k) => (credentials.channels[k] ? '配了' : '缺'),
      sourceOf: (k) => (credentials.channels[k] ? '本地' : '缺'),
      set: () => {},
    }
    const admin = mountModelsAdmin({ shellDir, cfg, credentials, configPath, log: () => {}, authed: () => true, fetchImpl: fakeFetch, healthCache })
    // ① 通 → ●（附延迟）+ Messages 线格式（/v1/messages + x-dsh-auth-token + max_tokens 8）
    const r1 = await adminTestPost(admin, '/web/channels/test', { name: 'ds-ch' })
    assert.equal(r1.status, 200, r1.raw)
    assert.equal(r1.json.ok, true)
    assert.ok(Number.isFinite(r1.json.latencyMs), '●通附延迟')
    assert.equal(r1.json.health.state, 'ok')
    assert.equal(calls[0].url, 'https://api.deepseek.example/anthropic/v1/messages', 'deepseek-account 走 Messages 线格式')
    assert.equal(calls[0].opts.headers['x-dsh-auth-token'], 'TEST_DS_TEST_KEY', '用该通道凭证（不假测）')
    assert.equal(calls[0].opts.body && JSON.parse(calls[0].opts.body).max_tokens, 8, '最小请求 max_tokens 8（M0-3 口径）')
    assert.doesNotMatch(r1.raw, /TEST_DS_TEST_KEY/, '零值：凭证不回显')
    // ② 10 分钟缓存：同通道立刻再测 → 不重发（fakeFetch 计数不变）
    const r2 = await adminTestPost(admin, '/web/channels/test', { name: 'ds-ch' })
    assert.equal(r2.json.ok, true)
    assert.equal(calls.length, 1, '缓存 10 分钟内不重发（M0-7 控频）')
    // ③ 过期：钟推 11 分钟 → 徽章回「○未测」（不冒充健康）；再测重发 → 401 → ✗down 人话
    clock += 11 * 60_000
    const view = await adminTestPost(admin, '/web/channels/test', { name: 'ds-ch' })
    assert.equal(view.json.ok, false, '第二次真测走 401 分支')
    assert.equal(view.json.code, 'AUTH')
    assert.match(view.json.truth, /bad key/, '人话原因（真话，零值）')
    assert.equal(view.json.health.state, 'down')
    assert.equal(calls.length, 2, '过期后重发')
    // ④ 凭证缺 → skipped（没发请求）+ 真话
    const r4 = await adminTestPost(admin, '/web/channels/test', { name: 'ds-broke' })
    assert.equal(r4.json.ok, false)
    assert.equal(r4.json.skipped, true)
    assert.match(r4.json.truth, /凭证缺/)
    assert.equal(calls.length, 2, '凭证缺不发请求')
    // ⑤ 无 baseURL → skipped + UNTESTABLE（测试面不做缺省端点猜想——零真网）
    const r5 = await adminTestPost(admin, '/web/channels/test', { name: 'no-base' })
    assert.equal(r5.json.skipped, true)
    assert.match(r5.json.truth, /没有可测端点/)
    assert.equal(calls.length, 2)
    // ⑥ openai-completions 线格式（/chat/completions + Bearer）
    const r6 = await adminTestPost(admin, '/web/channels/test', { name: 'nv-ch' })
    assert.equal(r6.json.ok, false, '第二个请求走 401 分支')
    assert.equal(calls[2].url, 'https://integrate.api.nvidia.example/v1/chat/completions', 'openai 线格式')
    assert.equal(calls[2].opts.headers.authorization, 'Bearer TEST_NV_TEST_KEY', 'Bearer = 该通道凭证')
    assert.doesNotMatch(r6.raw, /TEST_NV_TEST_KEY/, '零值')
    // ⑦ 未知通道 404 / name 缺 400
    assert.equal((await adminTestPost(admin, '/web/channels/test', { name: 'nope' })).status, 404)
    const r7 = await adminTestPost(admin, '/web/channels/test', {})
    assert.equal(r7.status, 400)
    assert.match(r7.json.error, /name 缺/)
  } finally {
    cleanup(home)
  }
})

/** 选择性 mock（M0-3 测试先行钉）：max_tokens=8 的最小测试请求 → 500 拒；正常调用 → 200。 */
function mockSelective() {
  const hits = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
      hits.push({ headers: req.headers, body })
      if (Number(body.max_tokens) === 8) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'test-probe rejected' } }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3 } }))
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, hits, url: `http://127.0.0.1:${server.address().port}` })))
}

test('R9 续作 M0-3 测试先行钉（e2e）：换 model 被最小请求拦下 → 未保存（盘/GET/下一轮调用三处旧值）+ 人话真话；设主力同族链序未动', async () => {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  writeFileSync(join(home, '.credentials.yaml'), fixtureYaml(), 'utf8')
  const m = await mockSelective()
  const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
  atomicWriteJson(
    join(shellDir, 'config.json'),
    {
      v: 1,
      channels: [
        { name: 'sel-ch', api: 'openai-completions', model: 'test/model-2', baseURL: m.url, credentialRef: 'TEST_REF_KEY_1', contextWindow: 128_000, maxTokens: 8_192 },
      ],
    },
    0o600,
  )
  atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: {} }, 0o600)
  const shell = await startShell({ home, port: 0, echo: false })
  try {
    const cookie = cookieOf(await login(shell.port, webTokenOf(shellDir)))
    // ① 换 model：测试先行被拦（mock 拒 max_tokens 8）→ 200 + ok:false + test 真话，盘/内存零动
    const chg = await request(shell.port, 'POST', '/web/channels', { headers: { cookie }, body: { channel: { name: 'sel-ch', model: 'test/model-9' } } })
    assert.equal(chg.status, 200, chg.raw)
    assert.equal(chg.json.ok, false)
    assert.equal(chg.json.test.ok, false)
    assert.match(chg.json.error, /没换/, '人话：model 没换')
    assert.match(chg.json.error, /test\/model-2/, '真话说清原 model 继续在役')
    assert.equal(JSON.parse(readFileSync(join(shellDir, 'config.json'), 'utf8')).channels[0].model, 'test/model-2', '盘上 model 未动')
    // 下一轮调用仍是旧 model（内存未动——热生效语义不被坏配置污染）
    const r = await shell.channel.call({ system: 'x', history: [{ role: 'user', content: 'hi' }], tools: [] })
    assert.equal(m.hits.at(-1).body.model, 'test/model-2', '内存未动：调用体还是旧 model')
    // ② 设主力：同族被拦（唯一通道已是主力的幂等分支不测——加一条备份通道再试设主力到它）
    atomicWriteJson(join(shellDir, 'config.json'), {
      v: 1,
      channels: [
        { name: 'sel-ch', api: 'openai-completions', model: 'test/model-2', baseURL: m.url, credentialRef: 'TEST_REF_KEY_1', contextWindow: 128_000, maxTokens: 8_192 },
        { name: 'sel-b', api: 'openai-completions', model: 'test/model-2', baseURL: 'http://127.0.0.1:9', credentialRef: 'TEST_REF_KEY_1', contextWindow: 128_000, maxTokens: 8_192 },
      ],
    }, 0o600)
    // 重启壳装载新 config（加通道走 API 会过测试——这里直接盘上改 + 重启最省）
    await shell.close()
    const shell2 = await startShell({ home, port: 0, echo: false })
    try {
      const cookie2 = cookieOf(await login(shell2.port, webTokenOf(shellDir)))
      const pri = await request(shell2.port, 'POST', '/web/channels/primary', { headers: { cookie: cookie2 }, body: { name: 'sel-b' } })
      assert.equal(pri.status, 200, pri.raw)
      assert.equal(pri.json.ok, false, 'sel-b 测试没过（连不通端口 9）→ 主力没切')
      assert.match(pri.json.error, /主力没切/)
      const onDisk = JSON.parse(readFileSync(join(shellDir, 'config.json'), 'utf8'))
      assert.equal(onDisk.channels[0].name, 'sel-ch', '链序未动（原主力继续在役）')
      // ③ 审计零记录：被拦下的操作不留 primary/model 审计行（无操作即无审计）
      const auditRaw = existsAudit(shellDir) ? readFileSync(join(shellDir, 'audit.jsonl'), 'utf8') : ''
      assert.ok(!auditRaw.includes('"action":"primary"'), '被拦的设主力不留审计（无操作）')
      assert.ok(!auditRaw.includes('"action":"model"'), '被拦的换 model 不留审计（无操作）')
    } finally {
      await shell2.close()
    }
  } finally {
    m.server.close()
    cleanup(home)
  }
})

function existsAudit(shellDir) {
  try { return readAudit(join(shellDir, 'audit.jsonl')) !== undefined } catch { return false }
}

test('R9 续作 M0-5 审计钉（e2e）：设主力/换 model/加通道/改 alias 各记一行（时间·通道·动作·from→to，记动作不记值）+ 审计零密钥', async () => {
  const s = await startStack()
  try {
    const cookie = cookieOf(await login(s.shell.port, webTokenOf(s.shellDir)))
    // ① 设主力（mock 在线 → 测试过 → 切换成功）→ audit.jsonl 一行 primary
    const pri = await request(s.shell.port, 'POST', '/web/channels/primary', { headers: { cookie }, body: { name: 'ref-ch' } })
    assert.equal(pri.status, 200, pri.raw)
    assert.equal(pri.json.test.ok, true, 'M0-3 回执：设主力的测试通过（附延迟）')
    let lines = readFileSync(join(s.shellDir, 'audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(lines.length, 1)
    assert.equal(lines[0].action, 'primary')
    assert.equal(lines[0].channel, 'ref-ch')
    assert.equal(lines[0].from, 'mock-a')
    assert.equal(lines[0].to, 'ref-ch')
    assert.ok(lines[0].at, '审计行带时间')
    // ② 换 model（ref-ch 已是主力，mock 在线）→ model 行（from→to 是 model id）
    const chg = await request(s.shell.port, 'POST', '/web/channels', { headers: { cookie }, body: { channel: { name: 'ref-ch', model: 'test/model-1' } } })
    assert.equal(chg.status, 200, chg.raw)
    lines = readFileSync(join(s.shellDir, 'audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    const modelLine = lines.find((l) => l.action === 'model')
    assert.ok(modelLine, '换 model 记一行')
    assert.equal(modelLine.from, 'test/model-2')
    assert.equal(modelLine.to, 'test/model-1')
    assert.equal(modelLine.channel, 'ref-ch')
    // ③ 改 alias → alias 行（人话名 from→to）
    await request(s.shell.port, 'POST', '/web/channels', { headers: { cookie }, body: { channel: { name: 'ref-ch', alias: 'NVIDIA 主力' } } })
    lines = readFileSync(join(s.shellDir, 'audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    const aliasLine = lines.find((l) => l.action === 'alias')
    assert.ok(aliasLine, '改 alias 记一行')
    assert.equal(aliasLine.from, '')
    assert.equal(aliasLine.to, 'NVIDIA 主力')
    // ④ 加通道（apiKey 本地）→ channel.add 行
    const add = await request(s.shell.port, 'POST', '/web/channels', {
      headers: { cookie },
      body: { channel: { name: 'audit-ch', api: 'openai-completions', model: 'test/model-3', baseURL: s.b.url, apiKey: 'TEST_AUDIT_KEY_0009' } },
    })
    assert.equal(add.status, 200, add.raw)
    assert.equal(add.json.test.ok, true, '加通道保存后自动测试通过（回执带 test）')
    assert.equal(add.json.health.state, 'ok', '回执带健康四态')
    lines = readFileSync(join(s.shellDir, 'audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    const addLine = lines.find((l) => l.action === 'channel.add')
    assert.ok(addLine, '加通道记一行')
    assert.equal(addLine.to, 'test/model-3')
    // ⑤ 审计零密钥：值零进审计（key 的审计 from/to 是 describe 档位——web.test 钉）
    const auditRaw = readFileSync(join(s.shellDir, 'audit.jsonl'), 'utf8')
    assert.doesNotMatch(auditRaw, /TEST_AUDIT_KEY_0009/, '审计零值：apiKey 不进审计')
    assert.doesNotMatch(auditRaw, new RegExp(REF_VALUE_V1), '审计零值：refs 值不进审计')
    // ⑥ 换 model 成功 → recentModels 置顶三（连换四次 → 长度 3、最新在前）
    for (const id of ['test/model-1', 'test/model-2', 'test/model-3', 'test/model-1']) {
      const r = await request(s.shell.port, 'POST', '/web/channels', { headers: { cookie }, body: { channel: { name: 'ref-ch', model: id } } })
      assert.equal(r.status, 200, r.raw)
    }
    const onDisk = JSON.parse(readFileSync(join(s.shellDir, 'config.json'), 'utf8'))
    const recent = onDisk.channels.find((c) => c.name === 'ref-ch').recentModels
    assert.deepEqual(recent, ['test/model-1', 'test/model-3', 'test/model-2'], '§2.4 #3：置顶三上限 + 最新在前 + 去重')
    const view = await request(s.shell.port, 'GET', '/web/channels', { headers: { cookie } })
    assert.deepEqual(view.json.channels.find((c) => c.name === 'ref-ch').recentModels, recent, 'GET 行带 recentModels（下拉数据源）')
    // ⑦ 健康字段在场（M0-7 GET 行形状）
    const row = view.json.channels.find((c) => c.name === 'ref-ch')
    assert.ok(['ok', 'cooldown', 'down', 'untested'].includes(row.health.state), 'health 四态枚举在场')
  } finally {
    await stopStack(s)
  }
})
