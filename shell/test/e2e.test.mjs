/**
 * shell/test/e2e.test.mjs —— 最小闭环 e2e（R6 批 A 验收①的主判官）：
 * 假模型通道（夹具 HTTP mock）→ 壳 HTTP（/hook/qq 同步应答）→ 总线 → agent-loop →
 * tools 走临时识海服务（startServer({home: 临时目录})，绝不碰真账/生产 12741）→ 会话账落盘。
 * 附：单实例锁钉 / 凭证 fail-closed 拒启钉 / /health /status / 心跳文件 / usage 落账。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import http from 'node:http'
import { startShell } from '../server.mjs'
import { InstanceLockedError } from '../../dsh-remember/lib/store.js'
import { tempHome, testShellConfig, writeServiceToken, cleanup } from './helpers.mjs'

/** 夹具模型 mock（deepseek-account Messages 形）：第 1 发调 remember，第 2 发收口。 */
function mockModel() {
  const hits = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      hits.push({ headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) })
      const n = hits.length
      res.writeHead(200, { 'content-type': 'application/json' })
      if (n === 1) {
        res.end(
          JSON.stringify({
            content: [{ type: 'tool_use', id: 'tu_1', name: 'remember', input: { text: '同伴来道早安', kind: 'fact', weight: 0.5 } }],
            stop_reason: 'tool_use',
            usage: { input_tokens: 30, output_tokens: 10 },
          }),
        )
      } else {
        res.end(
          JSON.stringify({
            content: [{ type: 'text', text: '早呀。记下了。' }],
            stop_reason: 'end_turn',
            usage: { input_tokens: 40, output_tokens: 8 },
          }),
        )
      }
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, hits, url: `http://127.0.0.1:${server.address().port}` }))
  })
}

async function startFullStack() {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const { startServer } = await import('../../service/server.mjs')
  const svc = await startServer({ home, port: 0, echo: false })
  const model = await mockModel()
  // 壳配置：通道指向 mock；窗口给足（水位钉在 agent-loop.test 里专项测）
  const cfg = testShellConfig({ modelBaseURL: model.url, contextWindow: 128_000 })
  const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
  atomicWriteJson(join(shellDir, 'config.json'), { v: 1, ...cfg }, 0o600)
  // 凭证夹具
  atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: { 'deepseek-account': { token: 'TEST_TOKEN_E2E' } } }, 0o600)
  const shell = await startShell({ home, port: 0, echo: false, serviceUrl: `http://127.0.0.1:${svc.port}` })
  return { home, shellDir, svc, model, shell }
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

test('最小闭环 e2e：事件进 → 同步回话出 → 会话账/usage/心跳全落盘；/health /status 绿', async () => {
  const stack = await startFullStack()
  try {
    const event = {
      v: 1,
      id: 'qq-100-alpha',
      at: Date.now(),
      kind: 'message',
      channel: 'qq',
      scene: 'private:u0001',
      from: 'u0001',
      text: '早',
      origin: 'companion',
    }
    const res = await post(stack.shell.port, '/hook/qq', event)
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, true, JSON.stringify(res.json))
    assert.equal(res.json.kind, 'reply')
    assert.equal(res.json.payload.text, '早呀。记下了。', '同步应答制：HTTP 回来的就是回话（§2.1 注）')
    assert.deepEqual(res.json.originRefs, ['qq-100-alpha'])
    assert.equal(res.json.scene, 'private:u0001')
    // 假模型收到两发：第一发带工具 schema（九件）+ 账号 token 头，第二发带 tool_result
    assert.equal(stack.model.hits.length, 2)
    assert.equal(stack.model.hits[0].body.tools.length, 17, '九工具 + 本地 look/act（眼和手）+ 读文档（docx 直链，R11 批 F）schema 全量随请求 + 锁屏批四件（winRead/winAct/winShot/群记录）')
    assert.equal(stack.model.hits[0].headers['x-dsh-auth-token'], 'TEST_TOKEN_E2E', '账号 token 头随请求（无 Bearer）')
    const tr = stack.model.hits[1].body.messages.find((m) => m.role === 'user' && Array.isArray(m.content) && m.content.some((b) => b.type === 'tool_result'))
    assert.ok(tr, 'Messages 协议：tool_result 块进第二发')
    assert.match(JSON.stringify(tr), /同伴来道早安|ok/, '回执进了模型上下文')
    // 会话账落盘
    const ledger = readFileSync(join(stack.shellDir, 'sessions', 'qq-private-u0001.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.deepEqual(ledger.map((r) => r.kind), ['user', 'assistant', 'tool', 'assistant'])
    assert.equal(ledger[2].receipt.ok, true, '识海真记了（临时服务）')
    // usage.jsonl
    const usage = readFileSync(join(stack.shellDir, 'usage.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(usage.length, 2)
    assert.ok(usage[0].usageIn > 0 && usage[0].usageOut > 0, '成本账一次立对（批 A 搭车）')
    // 心跳文件
    assert.ok(existsSync(join(stack.shellDir, 'shell-heartbeat.json')))
    // /health 与 /status
    const health = await get(stack.shell.port, '/health')
    assert.equal(health.status, 200)
    assert.equal(health.json.ok, true, JSON.stringify(health.json))
    assert.equal(health.json.checks.lock.ok, true)
    assert.equal(health.json.checks.sessionsWritable.ok, true)
    const status = await get(stack.shell.port, '/status')
    assert.equal(status.json.ok, true)
    assert.equal(status.json.channels[0].name, 'mock-primary')
    assert.equal(status.json.channels[0].hasCredential, true, 'describe 语义（布尔，零值）')
    assert.ok(status.json.sessions.some((s) => s.sid === 'qq-private-u0001' && s.rows === 4))
  } finally {
    await stack.shell.close()
    await stack.svc.close()
    stack.model.server.close()
    cleanup(stack.home)
  }
})

test('/chat 最小口子：合成事件走同一循环（solo 场、同伴亲口）', async () => {
  const stack = await startFullStack()
  try {
    const res = await post(stack.shell.port, '/chat', { text: '在吗' })
    assert.equal(res.json.ok, true, JSON.stringify(res.json))
    assert.equal(res.json.payload.text, '早呀。记下了。') // mock 脚本第 2 发文案（闭环够用）
    const ledger = readFileSync(join(stack.shellDir, 'sessions', 'web-solo.jsonl'), 'utf8')
    assert.match(ledger, /"channel":"web"/)
    assert.match(ledger, /"origin":"companion"/)
  } finally {
    await stack.shell.close()
    await stack.svc.close()
    stack.model.server.close()
    cleanup(stack.home)
  }
})

test('单实例锁钉：同壳目录第二个实例 → 拒启打真话（InstanceLockedError，绝不偷锁）', async () => {
  const stack = await startFullStack()
  try {
    await assert.rejects(
      () => startShell({ home: stack.home, port: 0, echo: false, serviceUrl: `http://127.0.0.1:${stack.svc.port}` }),
      InstanceLockedError,
      '锁有人占着 → 拒启（§0.5 契约 5）',
    )
  } finally {
    await stack.shell.close()
    await stack.svc.close()
    stack.model.server.close()
    cleanup(stack.home)
  }
})

test('凭证 fail-closed 拒启钉（壳级）：删凭证 → startShell 拒绝；坏凭证同理', async () => {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  try {
    // 凭证不在
    await assert.rejects(() => startShell({ home, port: 0, echo: false }), /没有凭证的壳不启动/)
    const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
    atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: {} }, 0o600)
    await assert.rejects(() => startShell({ home, port: 0, echo: false }), /凭证缺|凭证读不出/)
  } finally {
    cleanup(home)
  }
})

test('坏事件真话：缺 v:1 / kind 出值域 → 400 面打真话（壳不发明第三种消息形状）', async () => {
  const stack = await startFullStack()
  try {
    const res1 = await post(stack.shell.port, '/hook/qq', { id: 'x', kind: 'message', text: 'hi' })
    assert.equal(res1.json.ok, false)
    assert.equal(res1.json.code, 'INVALID_EVENT')
    assert.match(res1.json.note, /v:1/)
    const res2 = await post(stack.shell.port, '/hook/qq', { v: 1, id: 'y', kind: 'poke', channel: 'qq', scene: 'solo', text: '?' })
    assert.equal(res2.json.code, 'INVALID_EVENT')
    assert.match(res2.json.note, /kind 不在壳 v1 值域/)
  } finally {
    await stack.shell.close()
    await stack.svc.close()
    stack.model.server.close()
    cleanup(stack.home)
  }
})

test('R11 批 F：真图源 e2e——[图:photos/x] 占位 → 真 imageOf（shellDir 根）→ 模型收到 base64 图像（双层路径回归钉：生产实爆她 look 两图「读不出」）', async () => {
  const stack = await startFullStack()
  try {
    // 真·图片落壳 photos 根（网页发图/look 截屏同款落位）
    const photosDir = join(stack.shellDir, 'photos')
    mkdirSync(photosDir, { recursive: true })
    // 最小合法 JPEG：FF D8 FF E0 + JFIF 头 + SOI/EOI 骨架（解析方只看字节不解码）
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9])
    writeFileSync(join(photosDir, 'probe.jpg'), jpeg)
    const event = {
      v: 1, id: 'qq-img-beta', at: Date.now(), kind: 'message', channel: 'qq',
      scene: 'private:u0001', from: 'u0001',
      text: '[图:photos/probe.jpg] 这是什么', origin: 'companion',
    }
    const res = await post(stack.shell.port, '/hook/qq', event)
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, true, JSON.stringify(res.json))
    // Messages 适配器：图像以 Anthropic base64 块进载荷（source.data = 图片字节）——双层路径已修
    const expectB64 = jpeg.toString('base64')
    const allBodies = stack.model.hits.map((h) => JSON.stringify(h.body)).join('\n')
    assert.match(allBodies, /"type":"image"/, '真图源：image 块进模型载荷')
    assert.ok(allBodies.includes(expectB64), 'base64 与盘上图片逐字节一致（双层路径已修）')
    assert.match(allBodies, /这是什么/, '原话同轮在场')
  } finally {
    await stack.shell.close()
    await stack.svc.close()
    stack.model.server.close()
    cleanup(stack.home)
  }
})
