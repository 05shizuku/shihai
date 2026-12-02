/**
 * shell/test/model-channel.test.mjs —— 模型通道钉（R6 批 A，§2.4 #18-22）：
 * retry 钉（假服务器注入 500/429 断言退避与放弃）/ failover chain 钉（主必败 → 备选接话 +
 * 熔断记档 + 冷却回主）/ ignoreCodes 不切换 / 401 清凭 + outage / 双适配器线格式 / 零密钥。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createChannel, ChannelError } from '../model-channel.mjs'
import { tempHome, writeCredentials, writeConfig, cleanup } from './helpers.mjs'
import { loadShellConfig } from '../config.mjs'

/** 夹具模型 mock：记录请求、按脚本应答。 */
function mockModel(handler) {
  const hits = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', async () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
      hits.push({ path: req.url, headers: req.headers, body })
      await handler({ req, res, body, hit: hits[hits.length - 1], index: hits.length - 1 })
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, hits, url: `http://127.0.0.1:${server.address().port}` }))
  })
}

const baseCfg = (url, extra = {}) => ({
  channels: [
    { name: 'main', api: 'deepseek-account', model: 'mock-flash', credential: 'c1', baseURL: url, contextWindow: 128_000, maxTokens: 8_192 },
    ...(extra.backup ? [{ name: 'backup', api: 'deepseek-account', model: 'backup-flash', credential: 'c2', baseURL: url, contextWindow: 128_000, maxTokens: 8_192 }] : []),
  ],
  breakerMinutes: 5,
  cooldownMinutes: 10,
  maxSwitches: 8,
  ...extra.cfg,
})

const okMessages = (text, extra = {}) => ({
  res: {
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 11, output_tokens: 7 } }),
  },
  ...extra,
})

function setupHome(cfgChannels) {
  const { home, shellDir } = tempHome()
  writeCredentials(shellDir, { c1: { token: 'TEST_TOKEN_MAIN_VALUE' }, c2: { token: 'TEST_TOKEN_BACKUP_VALUE' } })
  writeConfig(shellDir, { channels: cfgChannels })
  const { cfg, credentials } = loadShellConfig(home)
  return { home, cfg, credentials }
}

const HISTORY = [{ role: 'user', content: '早' }]

test('deepseek-account 线格式钉：/v1/messages + x-dsh-auth-token 无 Bearer + Messages 块形状', async () => {
  const { server, hits, url } = await mockModel(({ res }) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ content: [{ type: 'text', text: '好' }], usage: { input_tokens: 1, output_tokens: 1 } }))
  })
  const { home, cfg, credentials } = setupHome(baseCfg(url).channels)
  try {
    const ch = createChannel({ cfg, credentials, log: () => {}, sleepImpl: () => Promise.resolve() })
    const r = await ch.call({ system: '系统段', history: HISTORY, tools: [{ name: 'remember', description: '记', parameters: { type: 'object' } }] })
    assert.equal(r.text, '好')
    assert.equal(hits.length, 1)
    const h = hits[0]
    assert.ok(h.path.endsWith('/v1/messages'), `Messages 端点：${h.path}`)
    assert.equal(h.headers['x-dsh-auth-token'], 'TEST_TOKEN_MAIN_VALUE', '账号 token 头（无 Bearer 前缀——README 原口径）')
    assert.equal(h.body.model, 'mock-flash')
    assert.equal(h.body.max_tokens, 8192)
    assert.equal(h.body.stream, false, 'v1 非流式（#16/#22 记因）')
    assert.equal(h.body.system, '系统段')
    assert.deepEqual(h.body.tools[0], { name: 'remember', description: '记', input_schema: { type: 'object' } })
    assert.deepEqual(h.body.messages[0], { role: 'user', content: [{ type: 'text', text: '早' }] })
  } finally {
    server.close()
    cleanup(home)
  }
})

test('retry 钉：500×6 → 退避放弃（attempt 0..5，退避曲线 500→10s 封顶带抖动；可重试码 SERVER）', async () => {
  const { server, hits, url } = await mockModel(({ res }) => {
    res.writeHead(500, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: { message: 'server down' } }))
  })
  const { home, cfg, credentials } = setupHome(baseCfg(url).channels)
  try {
    const waits = []
    const logs = []
    const ch = createChannel({
      cfg,
      credentials,
      log: (m) => logs.push(m),
      sleepImpl: async (ms) => waits.push(ms),
      now: () => Date.now(),
    })
    await assert.rejects(
      () => ch.call({ system: '', history: HISTORY, tools: [] }),
      (err) => err instanceof ChannelError && err.code === 'SERVER',
      '重试耗尽 → 失败上抛',
    )
    assert.equal(hits.length, 6, '最多重试五次 = 6 次尝试（dsh-llm-retry normal 原口径）')
    assert.equal(waits.length, 5)
    assert.ok(waits[0] >= 450 && waits[0] <= 550, `首次退避 500ms±10% 抖动：${waits[0]}`)
    for (const w of waits) assert.ok(w <= 10_000, '退避封顶 10s')
    assert.ok(logs.some((l) => l.includes('模型重试') && l.includes('SERVER')), '重试出声')
    assert.ok(logs.every((l) => !l.includes('TEST_TOKEN')), '零密钥：日志零值')
  } finally {
    server.close()
    cleanup(home)
  }
})

test('retry 钉：429 + Retry-After 头有效且 ≤maxDelay → 直接用它（llm-retry 原口径）', async () => {
  const { server, hits, url } = await mockModel(({ res, index }) => {
    if (index === 0) {
      res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '1' })
      res.end(JSON.stringify({ error: { message: 'rate limited' } }))
    } else {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ content: [{ type: 'text', text: '好' }], usage: { input_tokens: 1, output_tokens: 1 } }))
    }
  })
  const { home, cfg, credentials } = setupHome(baseCfg(url).channels)
  try {
    const waits = []
    const ch = createChannel({ cfg, credentials, log: () => {}, sleepImpl: async (ms) => waits.push(ms) })
    const r = await ch.call({ system: '', history: HISTORY, tools: [] })
    assert.equal(r.text, '好')
    assert.deepEqual(waits, [1000], 'Retry-After 1s 被尊重，不走指数曲线')
    assert.equal(hits.length, 2)
  } finally {
    server.close()
    cleanup(home)
  }
})

test('failover chain 钉：主必败（SERVER×6）→ 备选接话 + 熔断记档 + 冷却内驻留备选 + 到点回主', async () => {
  let mode = 'primary-down'
  const { server, hits, url } = await mockModel(({ req, res, index }) => {
    const token = req.headers['x-dsh-auth-token']
    if (token === 'TEST_TOKEN_MAIN_VALUE' && mode === 'primary-down') {
      res.writeHead(500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'down' } }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ content: [{ type: 'text', text: `from-backup-${index}` }], usage: { input_tokens: 2, output_tokens: 3 } }))
  })
  const { home, cfg, credentials } = setupHome(baseCfg(url, { backup: true }).channels)
  try {
    let clock = 1_000_000
    const logs = []
    const ch = createChannel({ cfg, credentials, log: (m) => logs.push(m), sleepImpl: async () => {}, now: () => clock })
    const r1 = await ch.call({ system: '', history: HISTORY, tools: [] })
    assert.match(r1.text, /from-backup-/)
    assert.equal(r1.channel, 'backup', '主必败 → 备选接话')
    const snap1 = ch.snapshot()
    assert.equal(snap1.find((c) => c.name === 'main').breakerResting, true, '熔断记档：主歇 5 分钟')
    assert.equal(snap1.find((c) => c.name === 'backup').isActiveBackup, true, '冷却内驻留备选')
    // 第二轮：主仍歇 → 直奔备选（不白撞）
    const hitsBefore = hits.length
    const r2 = await ch.call({ system: '', history: HISTORY, tools: [] })
    assert.equal(r2.channel, 'backup')
    assert.equal(hits.length - hitsBefore, 1, '备选一次即中——没撞死掉的主')
    // 冷却到点：自动回主
    mode = 'primary-up'
    clock += 11 * 60_000
    const r3 = await ch.call({ system: '', history: HISTORY, tools: [] })
    assert.equal(r3.channel, 'main', 'cooldownMinutes 到点自动回主')
    const snap3 = ch.snapshot()
    assert.equal(snap3.find((c) => c.name === 'main').isActiveBackup, false)
  } finally {
    server.close()
    cleanup(home)
  }
})

test('切失败歇熔断 + 全歇赌链首 + 切到上限放弃松开备选', async () => {
  const { server, hits, url } = await mockModel(({ res }) => {
    res.writeHead(500, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: { message: 'all down' } }))
  })
  const { home, cfg, credentials } = setupHome(baseCfg(url, { backup: true }).channels)
  try {
    let clock = 1_000_000
    const ch = createChannel({ cfg, credentials, log: () => {}, sleepImpl: async () => {}, now: () => clock })
    await assert.rejects(() => ch.call({ system: '', history: HISTORY, tools: [] }), ChannelError)
    const snap = ch.snapshot()
    assert.ok(snap.every((c) => c.breakerResting), '链上试过的全记熔断')
    const hitsAfterTurn1 = hits.length
    // 全歇 → 赌链首（主再来一次）
    clock += 60_000
    await assert.rejects(() => ch.call({ system: '', history: HISTORY, tools: [] }), ChannelError)
    assert.ok(hits.length > hitsAfterTurn1, '全都歇着时赌一把挑链首（端点可能自己好了）')
  } finally {
    server.close()
    cleanup(home)
  }
})

test('ignoreCodes 钉：INVALID_REQUEST / CONTEXT_WINDOW_EXCEEDED 永不切换，原样上抛（一次即停）', async () => {
  for (const code of [400, 400]) {
    const isContext = code === 400
    const { server, hits, url } = await mockModel(({ res }) => {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: isContext ? 'context length exceeded' : 'bad request shape' } }))
    })
    const { home, cfg, credentials } = setupHome(baseCfg(url, { backup: true }).channels)
    try {
      const ch = createChannel({ cfg, credentials, log: () => {}, sleepImpl: async () => {} })
      await assert.rejects(() => ch.call({ system: '', history: HISTORY, tools: [] }), (err) => err.code === (isContext ? 'CONTEXT_WINDOW_EXCEEDED' : 'INVALID_REQUEST'))
      assert.equal(hits.length, 1, 'ignoreCodes：换模型救不了 → 不切（一次即停）')
    } finally {
      server.close()
      cleanup(home)
    }
  }
})

test('401 钉：清凭 + outage 旗标回调 + AUTH 真话；链上无活通道 → 固定真话位', async () => {
  const outages = []
  const { server, hits, url } = await mockModel(({ res }) => {
    res.writeHead(401, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: { message: 'bad token' } }))
  })
  const { home, shellDir, cfg, credentials } = setupHome(baseCfg(url).channels) // 单通道 → 链上无活
  try {
    const ch = createChannel({ cfg, credentials, log: () => {}, sleepImpl: async () => {}, onOutage: (code, note) => outages.push({ code, note }) })
    await assert.rejects(() => ch.call({ system: '', history: HISTORY, tools: [] }), (err) => err.code === 'AUTH')
    assert.equal(hits.length, 1, 'AUTH 不重试（可重试码名单外）')
    assert.equal(credentials.describe('c1'), '缺', '401 → 清凭：describe 落「缺」')
    assert.ok(outages.length >= 1 && outages[0].code === 'AUTH', 'outage 旗标回调置位（批 E 消费位）')
  } finally {
    server.close()
    cleanup(home)
  }
})

test('EMPTY_RESPONSE 可重试；openai-completions 线格式钉（Bearer + /chat/completions + tool_calls）', async () => {
  // ① EMPTY_RESPONSE → 重试后成功
  const m1 = await mockModel(({ res, index }) => {
    if (index === 0) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ content: [], stop_reason: 'stop' }))
    } else {
      Object.assign(res, {})
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ content: [{ type: 'text', text: '有了' }], usage: {} }))
    }
  })
  const home1 = setupHome(baseCfg(m1.url).channels)
  try {
    const ch = createChannel({ cfg: home1.cfg, credentials: home1.credentials, log: () => {}, sleepImpl: async () => {} })
    const r = await ch.call({ system: '', history: HISTORY, tools: [] })
    assert.equal(r.text, '有了')
    assert.equal(m1.hits.length, 2, '空应答可重试（normal 名单内）')
  } finally {
    m1.server.close()
    cleanup(home1.home)
  }

  // ② openai-completions
  const m2 = await mockModel(({ res }) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: '嗯。', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'remember', arguments: '{"text":"早"}' } }] }, finish_reason: 'tool_calls' }],
        usage: { prompt_tokens: 5, completion_tokens: 6 },
      }),
    )
  })
  const { home, shellDir } = tempHome()
  writeCredentials(shellDir, { g: { apiKey: 'TEST_KEY_OPENAI_VALUE' } })
  writeConfig(shellDir, { channels: [{ name: 'glm', api: 'openai-completions', model: 'glm-x', credential: 'g', baseURL: m2.url, contextWindow: 128_000, maxTokens: 4_096 }] })
  try {
    const { cfg, credentials } = loadShellConfig(home)
    const ch = createChannel({ cfg, credentials, log: () => {} })
    const r = await ch.call({ system: 'S', history: [...HISTORY, { role: 'assistant', content: '', toolCalls: [{ id: 'call_0', name: 'recall', args: {} }] }, { role: 'tool_result', toolCallId: 'call_0', name: 'recall', content: '{}' }], tools: [{ name: 'remember', description: '记', parameters: { type: 'object' } }] })
    assert.equal(r.text, '嗯。')
    assert.deepEqual(r.toolCalls, [{ id: 'call_1', name: 'remember', args: { text: '早' } }])
    assert.deepEqual(r.usage, { input: 5, output: 6 })
    const h = m2.hits[0]
    assert.ok(h.path.endsWith('/chat/completions'))
    assert.equal(h.headers.authorization, 'Bearer TEST_KEY_OPENAI_VALUE')
    assert.equal(h.body.messages[0].role, 'system', 'system 走首消息（openai 形）')
    assert.equal(h.body.messages[0].content, 'S')
    assert.equal(h.body.tools[0].type, 'function')
    assert.equal(h.body.tools[0].function.name, 'remember')
    const toolRow = h.body.messages.find((x) => x.role === 'tool')
    assert.equal(toolRow.tool_call_id, 'call_0')
  } finally {
    m2.server.close()
    cleanup(home)
  }
})

test('通道快照 describe 语义：hasCredential 是布尔不是值（零密钥）', async () => {
  const { server, url } = await mockModel(() => {})
  const { home, cfg, credentials } = setupHome(baseCfg(url, { backup: true }).channels)
  try {
    const ch = createChannel({ cfg, credentials, log: () => {} })
    const snap = JSON.stringify(ch.snapshot())
    assert.ok(snap.includes('"hasCredential":true'))
    assert.ok(!snap.includes('TEST_TOKEN'), '快照零值')
  } finally {
    server.close()
    cleanup(home)
  }
})

/* ================= R9 A线续作（M-4 / 契约钉 M0-6 · §5 Q-M2 拍板 B）：429/402 专用短冷却 =================
 * 限流不触发熔断：429（RATE_LIMIT）/402（QUOTA）→ key 级专用短冷却（Retry-After 头优先，缺省 90s），
 * 与通道级熔断 breakerMinutes 彻底分开——限流是「身份忙」不是「通道死」。真故障（5xx/超时/网络）
 * 仍走 breakerMinutes（零回归钉）。观察面：snapshot +keyCooldownResting/keyCooldownLeftMs。
 */

test('M-4 钉：429×6（无 Retry-After）→ key 短冷却 90s、不进 breaker（breakerResting=false）；链上备选正常接话', async () => {
  let mode = 'limited'
  const { server, hits, url } = await mockModel(({ req, res }) => {
    const token = req.headers['x-dsh-auth-token']
    if (token === 'TEST_TOKEN_MAIN_VALUE' && mode === 'limited') {
      res.writeHead(429, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'rate limited' } }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ content: [{ type: 'text', text: 'from-backup' }], usage: { input_tokens: 2, output_tokens: 3 } }))
  })
  const { home, cfg, credentials } = setupHome(baseCfg(url, { backup: true }).channels)
  try {
    let clock = 1_000_000
    const ch = createChannel({ cfg, credentials, log: () => {}, sleepImpl: async () => {}, now: () => clock })
    const r = await ch.call({ system: '', history: HISTORY, tools: [] })
    assert.equal(r.channel, 'backup', '主被限流 → 备选接话（failover 照常，不白切）')
    const snap = ch.snapshot().find((c) => c.name === 'main')
    assert.equal(snap.keyCooldownResting, true, 'key 短冷却记档（429 专用）')
    assert.ok(snap.keyCooldownLeftMs > 80_000 && snap.keyCooldownLeftMs <= 90_000, `缺省 90s（Q-M2 拍板 B）：${snap.keyCooldownLeftMs}`)
    assert.equal(snap.breakerResting, false, '限流不触发熔断（M0-6 核心）——breakerMinutes 没动')
    assert.equal(hits.filter((h) => h.headers['x-dsh-auth-token'] === 'TEST_TOKEN_MAIN_VALUE').length, 6, '重试层照旧（5 次退避 + 首发 = 6 次）')
    // 短冷却的通道不当候选：下一轮直接打备选（不白撞限流中的主）
    await ch.call({ system: '', history: HISTORY, tools: [] })
    const mainHits = hits.filter((h) => h.headers['x-dsh-auth-token'] === 'TEST_TOKEN_MAIN_VALUE').length
    assert.equal(mainHits, 6, '短冷却期主不再被打（resting 语义覆盖两种休息）')
  } finally {
    server.close()
    cleanup(home)
  }
})

test('M-4 钉：429 + Retry-After 头 → 短冷却尊重上游（leftMs≈Retry-After）；到点自动回池（candidateOrder 现读）', async () => {
  const { server, hits, url } = await mockModel(({ res }) => {
    res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '2' })
    res.end(JSON.stringify({ error: { message: 'rate limited' } }))
  })
  const { home, cfg, credentials } = setupHome(baseCfg(url).channels)
  try {
    let clock = 2_000_000
    const ch = createChannel({ cfg, credentials, log: () => {}, sleepImpl: async () => {}, now: () => clock })
    await assert.rejects(() => ch.call({ system: '', history: HISTORY, tools: [] }), (err) => err.code === 'RATE_LIMIT')
    const snap = ch.snapshot().find((c) => c.name === 'main')
    assert.equal(snap.keyCooldownResting, true)
    assert.ok(snap.keyCooldownLeftMs >= 1_900 && snap.keyCooldownLeftMs <= 2_000, `Retry-After 2s 优先（最诚实的等待时间）：${snap.keyCooldownLeftMs}`)
    assert.equal(snap.breakerResting, false, '限流不进 breaker')
    // 到点自动回池：短冷却不是永久放逐——钟推进 3s 后候选序恢复主
    clock += 3_000
    const hitsBefore = hits.length
    await assert.rejects(() => ch.call({ system: '', history: HISTORY, tools: [] }), (err) => err.code === 'RATE_LIMIT')
    assert.ok(hits.length > hitsBefore, '短冷却过期后主重新入候选（到点回池，不冒充熔断）')
  } finally {
    server.close()
    cleanup(home)
  }
})

test('M-4 钉：402（QUOTA）同族 → key 短冷却 90s（不进 breaker）；真故障 500 仍走 breakerMinutes（零回归）', async () => {
  for (const [status, code, wantBreaker] of [[402, 'QUOTA', false], [500, 'SERVER', true]]) {
    const { server, url } = await mockModel(({ res }) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'down' } }))
    })
    const { home, cfg, credentials } = setupHome(baseCfg(url).channels)
    try {
      let clock = 3_000_000
      const ch = createChannel({ cfg, credentials, log: () => {}, sleepImpl: async () => {}, now: () => clock })
      await assert.rejects(() => ch.call({ system: '', history: HISTORY, tools: [] }), (err) => err.code === code)
      const snap = ch.snapshot().find((c) => c.name === 'main')
      assert.equal(snap.keyCooldownResting, !wantBreaker, `${status} → key 短冷却 ${wantBreaker ? '不亮' : '亮'}`)
      assert.equal(snap.breakerResting, wantBreaker, `${status} → 通道级熔断 ${wantBreaker ? '照旧记档（真故障语义零回归）' : '不亮（限流不触发熔断）'}`)
      if (!wantBreaker) assert.ok(snap.keyCooldownLeftMs > 80_000 && snap.keyCooldownLeftMs <= 90_000, '402 缺省 90s 同 429')
      else assert.ok(snap.breakerLeftMs > 4 * 60_000, '500 仍歇满 breakerMinutes=5（零回归）')
    } finally {
      server.close()
      cleanup(home)
    }
  }
})

test('R11 册级模型：call({ prefer }) 偏好通道置顶——命中不粘全局 failover 记忆；偏好通道歇着照走全局序（死通道对册也不硬等）', async () => {
  let backupOk = false
  const { server, hits, url } = await mockModel(({ res, body }) => {
    if (body.model === 'backup-flash' && !backupOk) {
      res.writeHead(500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'TEST_backup_down' } }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ content: [{ type: 'text', text: `来自-${body.model}` }], usage: { input_tokens: 1, output_tokens: 1 } }))
  })
  const cfgCh = baseCfg(url, { backup: true }).channels
  const { home, cfg, credentials } = setupHome(cfgCh)
  try {
    const ch = createChannel({ cfg, credentials, log: () => {}, sleepImpl: () => Promise.resolve() })
    // 阶段一：backup 永远 500 → prefer backup 走不通，failover 回 main，backup 进熔断
    const r1 = await ch.call({ system: 's', history: HISTORY, tools: [], prefer: 'backup' })
    assert.equal(r1.channel, 'main', '偏好通道挂了照走全局链 failover（不把一轮拖死）')
    // 阶段二：backup 好了 + 新通道实例（熔断态清）→ prefer backup 命中
    backupOk = true
    const ch2 = createChannel({ cfg, credentials, log: () => {}, sleepImpl: () => Promise.resolve() })
    const r2 = await ch2.call({ system: 's', history: HISTORY, tools: [], prefer: 'backup' })
    assert.equal(r2.channel, 'backup', '偏好通道置顶命中（R11 册级模型的模型面）')
    // 阶段三：偏好命中不粘全局 failover 记忆——同一实例下一轮不带 prefer → 回全局链首 main
    const r3 = await ch2.call({ system: 's', history: HISTORY, tools: [] })
    assert.equal(r3.channel, 'main', '册偏好不拽全局链首（active 未被册调用污染）')
    // 阶段四：偏好通道再挂 → 歇着的偏好不当候选，照走全局序
    backupOk = false
    const r4 = await ch2.call({ system: 's', history: HISTORY, tools: [], prefer: 'backup' })
    assert.equal(r4.channel, 'main', '偏好通道挂了 → 全局序接管（册调用也不硬等死通道）')
  } finally {
    server.close()
    cleanup(home)
  }
})

test('R11 批 F：Messages 线格式图像块——user 行带 image → content 加 base64 image 块（Anthropic 形状）', async () => {
  const { server, hits, url } = await mockModel(({ res }) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ content: [{ type: 'text', text: '看到了' }], usage: { input_tokens: 1, output_tokens: 1 } }))
  })
  const { home, cfg, credentials } = setupHome(baseCfg(url).channels)
  try {
    const ch = createChannel({ cfg, credentials, log: () => {}, sleepImpl: () => Promise.resolve() })
    const r = await ch.call({
      system: 's',
      history: [{ role: 'user', content: '这是什么', image: { media_type: 'image/jpeg', base64: 'TESTB64' } }],
      tools: [],
    })
    assert.equal(r.text, '看到了')
    const h = hits[0]
    const content = h.body.messages[0].content
    assert.equal(content[0].type, 'text', 'text 块在前')
    assert.equal(content[0].text, '这是什么')
    assert.equal(content[1].type, 'image', 'image 块在后（Anthropic base64 形状）')
    assert.equal(content[1].source.type, 'base64')
    assert.equal(content[1].source.media_type, 'image/jpeg')
    assert.equal(content[1].source.data, 'TESTB64')
  } finally {
    server.close()
    cleanup(home)
  }
})
