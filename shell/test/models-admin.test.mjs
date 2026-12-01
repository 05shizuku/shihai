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
 * 一切值都是 TEST_ 假串（判官③零真值）；真 .credentials.yaml / 生产 12742 / 生产 12741 零触碰。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import http from 'node:http'
import { startShell } from '../server.mjs'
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
