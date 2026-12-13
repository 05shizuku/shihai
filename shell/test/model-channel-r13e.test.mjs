/**
 * shell/test/model-channel-r13e.test.mjs —— R13-E2 钉（2026-12-13，工程审查包 A4/A5/A7）：
 *   A4：EMPTY_RESPONSE 是端点级故障——不烧 key 池（多把 key 只打一把），直接通道级 failover；
 *   A5：AUTH 清凭清**本池亲历 401 的每一把**（按引用清）；RATE_LIMIT/QUOTA 的 key 不清、
 *       好端端的 backup 通道凭据不被顺手清；
 *   A7：onRecover 抛错 → 回话仍成功、旗标保留、下一次成功调用补偿（恢复不丢机会）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createChannel } from '../model-channel.mjs'
import { tempHome, writeCredentials, writeConfig, cleanup } from './helpers.mjs'
import { loadShellConfig } from '../config.mjs'

function mockModel(handler) {
  const hits = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', async () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
      hits.push({ path: req.url, headers: req.headers, body })
      await handler({ res, body, index: hits.length - 1, headers: req.headers })
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, hits, url: `http://127.0.0.1:${server.address().port}` }))
  })
}

/** main 通道带 keyPool（c1 主 + c3 备）+ backup 通道（c2）——A4/A5 的多 key 现场需要 backup 通道承接 failover。 */
function setupHome(url) {
  const { home, shellDir } = tempHome()
  writeCredentials(shellDir, {
    c1: { token: 'TEST_TOKEN_MAIN_VALUE' },
    c2: { token: 'TEST_TOKEN_BACKUP_VALUE' },
    c3: { token: 'TEST_TOKEN_POOL2_VALUE' },
  })
  writeConfig(shellDir, {
    channels: [
      { name: 'main', api: 'deepseek-account', model: 'mock-flash', credential: 'c1', keyPool: ['c3'], baseURL: url, contextWindow: 128_000, maxTokens: 8_192 },
      { name: 'backup', api: 'deepseek-account', model: 'backup-flash', credential: 'c2', baseURL: url, contextWindow: 128_000, maxTokens: 8_192 },
    ],
    breakerMinutes: 5,
    cooldownMinutes: 10,
    maxSwitches: 8,
  })
  const { cfg, credentials } = loadShellConfig(home)
  return { home, cfg, credentials }
}

const HISTORY = [{ role: 'user', content: '早' }]
const reply = (text) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })

test('A4 钉：EMPTY_RESPONSE 不烧 key 池——主通道一把 key 失败即切 backup，池内 c3 不被调用', async () => {
  const { server, hits, url } = await mockModel(({ res }) => {
    // 200 + 空内容块 = EMPTY_RESPONSE（端点级故障，key 无责）
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ content: [], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 0 } }))
  })
  const { home, cfg, credentials } = setupHome(url)
  try {
    const ch = createChannel({ cfg, credentials, log: () => {}, sleepImpl: () => Promise.resolve() })
    await assert.rejects(() => ch.call({ system: '系统段', history: HISTORY, tools: [] }), /模型调用失败/)
    // 请求分布（EMPTY_RESPONSE 在 RETRY_CODES → 同 key 重试 5 次 = 6 次尝试，既有语义）：
    // 核心钉 = c3（池内第 2 把）零调用 + failover 切到 backup。
    const mainHits = hits.filter((h) => h.headers['x-dsh-auth-token'] === 'TEST_TOKEN_MAIN_VALUE')
    const poolHits = hits.filter((h) => h.headers['x-dsh-auth-token'] === 'TEST_TOKEN_POOL2_VALUE')
    const backupHits = hits.filter((h) => h.headers['x-dsh-auth-token'] === 'TEST_TOKEN_BACKUP_VALUE')
    assert.equal(poolHits.length, 0, `备选 key 不被端点级故障烧到（不轮换）——实际 ${poolHits.length}`)
    assert.equal(mainHits.length, 6, `EMPTY_RESPONSE 同 key 重试 5 次（6 尝试）后跳出池——实际 ${mainHits.length}`)
    assert.equal(backupHits.length, 6, 'failover 切到 backup 通道（同重试语义）')
  } finally {
    server.close()
    cleanup(home)
  }
})

test('A5 钉 a：main 池全灭（c1、c3 都 401）→ backup 200——两把 401 的都清，c2 存活', async () => {
  // main 两把都 401；backup 的 c2 好端端接住——清凭只清 main 池亲历 401 的两把。
  const { server, url } = await mockModel(({ headers, res }) => {
    if (headers['x-dsh-auth-token'] === 'TEST_TOKEN_BACKUP_VALUE') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(reply('backup 接住')))
    } else {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'auth failed' } }))
    }
  })
  const { home, cfg, credentials } = setupHome(url)
  try {
    const ch = createChannel({ cfg, credentials, log: () => {}, sleepImpl: () => Promise.resolve() })
    const r = await ch.call({ system: '系统段', history: HISTORY, tools: [] })
    assert.equal(r.text, 'backup 接住')
    assert.equal(!credentials.channels.c1, true, 'c1（亲历 401）被清')
    assert.equal(!credentials.channels.c3, true, 'c3（池内第 2 把，同样亲历 401）被清——旧实现只清 ch.credential 会漏掉它')
    assert.equal(!credentials.channels.c2, false, 'backup 通道的 c2 好端端，不被顺手清掉')
  } finally {
    server.close()
    cleanup(home)
  }
})

test('A5 钉 b（防误伤）：AUTH 与 RATE_LIMIT 混合——c1 401 清、c3 429 不清，c2 200 存活', async () => {
  // 按 token 分流：c1 恒 401（凭据真坏）、c3 恒 429（限流，凭据没坏）、c2 200 接住——
  // c3 同 key 重试 5 次全 429 → 池尽（最终码 RATE_LIMIT）→ failover backup。
  const { server, hits, url } = await mockModel(({ headers, res }) => {
    const t = headers['x-dsh-auth-token']
    if (t === 'TEST_TOKEN_MAIN_VALUE') {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'auth failed' } }))
    } else if (t === 'TEST_TOKEN_POOL2_VALUE') {
      res.writeHead(429, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'rate limited' } }))
    } else {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(reply('backup 接住')))
    }
  })
  const { home, cfg, credentials } = setupHome(url)
  try {
    const ch = createChannel({ cfg, credentials, log: () => {}, sleepImpl: () => Promise.resolve() })
    const r = await ch.call({ system: '系统段', history: HISTORY, tools: [] })
    assert.equal(r.text, 'backup 接住')
    assert.equal(!credentials.channels.c1, true, 'AUTH 失败的 c1 被清')
    assert.equal(!credentials.channels.c3, false, 'RATE_LIMIT 的 c3 凭据没坏，不清（按引用清，不扩大）')
    assert.equal(!credentials.channels.c2, false, 'backup 的 c2 好端端，不动')
  } finally {
    server.close()
    cleanup(home)
  }
})

test('A7 钉（端到端）：断供→恢复回调抛错→旗标不丢，下次成功补落盘', async () => {
  // 现场：main 池 c1/c3 都 401（AUTH → 清两把 + outageOn 置旗）→ failover backup c2 200 接住。
  // 恢复回调在「回话成功」时触发——第一次抛错（旗保留），第二次成功（旗清）。
  const { server, hits, url } = await mockModel(({ headers, res }) => {
    if (headers['x-dsh-auth-token'] === 'TEST_TOKEN_BACKUP_VALUE') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(reply('backup 接住——断供中的回话')))
    } else {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'auth failed' } }))
    }
  })
  const { home, cfg, credentials } = setupHome(url)
  try {
    const recoverCalls = []
    const ch = createChannel({
      cfg,
      credentials,
      log: () => {},
      sleepImpl: () => Promise.resolve(),
      onOutage: () => {},
      onRecover: () => {
        recoverCalls.push('called')
        if (recoverCalls.length === 1) throw new Error('第一次落盘失败（模拟磁盘抽风）')
      },
    })
    // 第一轮回话：main 池全灭（清 c1/c3，置旗）→ backup 接住 → onRecover 第一次抛错
    const r1 = await ch.call({ system: '系统段', history: HISTORY, tools: [] })
    assert.equal(r1.text, 'backup 接住——断供中的回话', '恢复回调抛错不挡回话')
    assert.equal(recoverCalls.length, 1, '恢复回调被调用过一次')
    assert.equal(ch.outageActive(), true, '落盘失败 → 内存旗标保留（不假装已恢复）')
    // 第二轮回话：成功 → 补偿落盘 → 旗清
    const r2 = await ch.call({ system: '系统段', history: HISTORY, tools: [] })
    assert.equal(r2.text, 'backup 接住——断供中的回话')
    assert.equal(recoverCalls.length, 2, '下一次成功调用补偿恢复回调')
    assert.equal(ch.outageActive(), false, '补偿成功 → 旗清')
  } finally {
    server.close()
    cleanup(home)
  }
})
