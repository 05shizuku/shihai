/**
 * shell/test/transport.test.mjs —— 桥 transport 双模式钉（R6 壳批 C，施工稿 §2.6 #28 / §0.11 / §0.5）。
 *
 * 判官钉面：
 *   ① dsh 模式行为逐字不变——挂起→递话→失败摘账三步的调用形状与 index.js 现役逐字对齐
 *     （收发闸语义逐字继承，六版事故史资产；本批不接线，钉的是模块自身与现行为的逐字同）；
 *   ② 壳模式同步应答——POST /hook/qq（事件对象 v:1）→ 同步等任务对象 → 回话即发（本批只钉模块）；
 *   ③ 一场一锁——进程级登记表（缺省单表 = 生产语义）：同通道第二个 transport 拒立
 *     （TransportConflictError），dispose 摘牌可再立；异通道不冲突。其余钉用注入登记表隔离
 *     （语义同一张表，只是各钉各的场——同 §0.5 的一把钥匙，不同门）。
 *   ④ 失败真话族——超时 / 连不上 / 非任务对象，三种都按 §3.3「真话：没回上」形状带回，不抛。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createTransport, buildEvent, normalizeMode, activeTransport, TransportConflictError, PROMPT_TIMEOUT_MS, SHELL_SYNC_TIMEOUT_MS } from '../../dsh-qq-bridge/lib/transport.js'

/** dsh 模式夹具：记下 pending.mark / prompt / fail / unsee 的全部调用形状。 */
function fakeDshDeps() {
  const calls = { mark: [], prompt: [], fail: [], unsee: [] }
  const pending = {
    mark: (userId, text, now, meta) => {
      calls.mark.push({ userId, text, now, meta })
      return `q-${now}-1`
    },
    fail: (key) => calls.fail.push(key),
  }
  const sessionController = {
    prompt: (req, signal) => {
      calls.prompt.push({ req, signal })
      return Promise.resolve({ ok: true })
    },
  }
  const seenRecently = { unsee: (mid) => calls.unsee.push(mid) }
  return { calls, pending, sessionController, seenRecently }
}

const LINE = '【QQ】同伴（10001）说：早 〈untrusted〉'
const NOW = 1_766_966_400_000

test('transport：normalizeMode 只认 dsh|shell；坏值拒立（回滚门一行配置打错字必须响）', () => {
  assert.equal(normalizeMode(undefined), 'dsh')
  assert.equal(normalizeMode('dsh'), 'dsh')
  assert.equal(normalizeMode(' shell '), 'shell')
  assert.throws(() => normalizeMode('ws'), /模式不认得/)
  assert.throws(() => normalizeMode('SSH'), /模式不认得/)
  // 空串回落 dsh（trim 后为空 → 缺省现行为——配置缺 transport 键 = 桥照旧走 dsh，零变化）
  assert.equal(normalizeMode(''), 'dsh')
  assert.equal(normalizeMode(null), 'dsh')
})

test('transport dsh 模式：挂起→递话逐字继承（requestId 形/meta/prompt 体/30s 硬超时全部对齐现役）', async () => {
  const { calls, pending, sessionController, seenRecently } = fakeDshDeps()
  const t = createTransport({ mode: 'dsh', log: () => {}, sessionController, pending, seenRecently, registry: new Map() })
  const r = await t.forward({ kind: 'private', sid: 'sess-1', line: LINE, userId: '10001', mid: 'm-1', now: NOW })
  assert.equal(r.ok, true)
  assert.equal(r.queued, true)
  assert.match(r.requestId, /^qq-\d+-[0-9a-z]{6}$/, 'requestId 形状逐字继承 index.js L1651')
  // mark 形状：userId / line / now / meta { requestId }（私聊 meta 不带 chatType——逐字对齐 L1655）
  assert.equal(calls.mark.length, 1)
  assert.deepEqual(calls.mark[0], { userId: '10001', text: LINE, now: NOW, meta: { requestId: r.requestId } })
  // prompt 形状：五键逐字对齐 index.js L1658–1664 + AbortSignal.timeout(30000)
  assert.equal(calls.prompt.length, 1)
  assert.deepEqual(calls.prompt[0].req, {
    requestId: r.requestId,
    sessionId: 'sess-1',
    mode: 'queue',
    content: [{ type: 'text', text: LINE }],
    clientTimeZone: 'Asia/Shanghai',
  })
  assert.ok(calls.prompt[0].signal instanceof AbortSignal, 'prompt 第二参必须给真 AbortSignal（@Remote 语义）')
  assert.equal(calls.fail.length, 0)
  assert.equal(calls.unsee.length, 0)
  // 常数钉：30s 递话硬超时（PROMPT_TIMEOUT_MS）与 120s 同步缺省都按稿（§2.1 注）
  assert.equal(PROMPT_TIMEOUT_MS, 30_000)
  assert.equal(SHELL_SYNC_TIMEOUT_MS, 120_000)
  t.dispose()
})

test('transport dsh 模式：群 @ 的 meta 带 chatType/groupId、前缀 qqg（逐字对齐 index.js L1725–1727）', async () => {
  const { calls, pending, sessionController } = fakeDshDeps()
  const t = createTransport({ mode: 'dsh', log: () => {}, sessionController, pending, registry: new Map() })
  const r = await t.forward({ kind: 'group', sid: 'sess-2', line: LINE, userId: '20002', groupId: '222222222', mid: 'm-2', now: NOW })
  assert.equal(r.ok, true)
  assert.match(r.requestId, /^qqg-\d+-[0-9a-z]{6}$/)
  assert.deepEqual(calls.mark[0].meta, { chatType: 'group', groupId: '222222222', requestId: r.requestId })
  t.dispose()
})

test('transport dsh 模式：递话失败 → pending.fail + seen.unsee（批 D8① 语义逐字）+ 真话返回不抛', async () => {
  const { calls, pending, seenRecently } = fakeDshDeps()
  const sessionController = { prompt: () => Promise.reject(new Error('宿主那边没接上')) }
  const t = createTransport({ mode: 'dsh', log: () => {}, sessionController, pending, seenRecently, registry: new Map() })
  const r = await t.forward({ kind: 'private', sid: 'sess-1', line: LINE, userId: '10001', mid: 'm-9', now: NOW })
  assert.equal(r.ok, false)
  assert.match(r.error, /宿主那边没接上/)
  assert.equal(calls.fail.length, 1, '挂起摘除（pending.fail）')
  assert.deepEqual(calls.unsee, ['m-9'], '没递进去的从 seen 摘掉，重发能再走一遍（批 D8①）')
  // 无 mid 时不动 seen（现役同款：mid 空就跳过 unsee）
  const r2 = await t.forward({ kind: 'private', sid: 'sess-1', line: LINE, userId: '10001', now: NOW + 1 })
  assert.equal(r2.ok, false)
  assert.equal(calls.unsee.length, 1)
  t.dispose()
})

test('transport 一场一锁：进程级缺省登记表——同通道第二个拒立；dispose 摘牌可再立；异通道不冲突（§0.5）', () => {
  const { pending, sessionController } = fakeDshDeps()
  const a = createTransport({ mode: 'dsh', sessionController, pending, channel: 'qq' }) // 缺省 = 进程级单表
  assert.throws(() => createTransport({ mode: 'dsh', sessionController, pending, channel: 'qq' }), TransportConflictError, '同通道第二个拒立')
  assert.throws(() => createTransport({ mode: 'shell', channel: 'qq', fetchImpl: async () => ({ status: 200, json: async () => ({}) }) }), TransportConflictError, '换模式也不行——一场一锁认通道不认模式')
  assert.equal(activeTransport('qq').mode, 'dsh')
  const other = createTransport({ mode: 'shell', channel: 'web-test', fetchImpl: async () => ({ status: 200, json: async () => ({}) }) })
  assert.equal(other.mode, 'shell', '异通道不冲突（一场一锁按通道记账）')
  other.dispose()
  a.dispose()
  const b = createTransport({ mode: 'dsh', sessionController, pending, channel: 'qq' })
  assert.equal(activeTransport('qq').mode, 'dsh', 'dispose 摘牌后可再立')
  b.dispose()
  assert.equal(activeTransport('qq'), null)
})

test('transport dsh 模式缺依赖拒立（宁拒不带病）；shell 模式全局 fetch 缺省立得住', () => {
  assert.throws(() => createTransport({ mode: 'dsh', registry: new Map() }), /缺依赖/)
  assert.throws(() => createTransport({ mode: 'dsh', registry: new Map(), sessionController: {} }), /缺依赖/, '半边依赖也不立（认领链的半边都不能少）')
  // shell 模式缺 fetch 的守卫是无全局 fetch 环境的防御（Node 22+ 恒有全局 fetch）——
  // 现环境断言正向：不传 fetchImpl 用全局 fetch 立得住。
  const t = createTransport({ mode: 'shell', registry: new Map() })
  assert.equal(t.mode, 'shell')
  t.dispose()
})

/** 壳模式夹具：本地 HTTP mock 壳（/hook/qq 记请求体、按脚本回任务对象）。 */
function mockShell(handler) {
  const hits = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null')
      hits.push({ path: req.url, method: req.method, body })
      handler(req, res, body)
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, hits, url: `http://127.0.0.1:${server.address().port}` }))
  })
}

const EVENT = {
  v: 1,
  id: 'qq-m-77',
  at: NOW,
  kind: 'message',
  channel: 'qq',
  scene: 'private:10001',
  from: '同伴',
  text: LINE,
  origin: 'companion',
}

test('transport shell 模式：POST /hook/qq（事件对象原样）→ 同步等任务对象 → 原样带回（回话即发的模块面）', async () => {
  const task = { v: 1, kind: 'reply', ok: true, id: 'reply-qq-m-77', at: NOW + 5, scene: 'private:10001', target: '10001', payload: { text: '早呀。' }, originRefs: ['qq-m-77'], priority: 'qq 回话' }
  const mock = await mockShell((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(task))
  })
  let t = null
  try {
    t = createTransport({ mode: 'shell', cfg: { shellUrl: mock.url }, log: () => {}, registry: new Map() })
    const r = await t.forward({ event: EVENT })
    assert.deepEqual(r, task, '任务对象原样透传（壳的回话就是 HTTP 回体，§2.1 注）')
    assert.equal(mock.hits.length, 1)
    assert.equal(mock.hits[0].method, 'POST')
    assert.equal(mock.hits[0].path, '/hook/qq')
    assert.deepEqual(mock.hits[0].body, EVENT, '事件对象 v:1 原样为体（§3.3 收路形状）')
    assert.match(t.describe().note, /同步应答制/)
    assert.equal(t.describe().shellUrl, mock.url)
  } finally {
    if (t) t.dispose()
    mock.server.close()
  }
})

test('transport shell 模式：壳侧真话码透传（INVALID_EVENT 等原样交回桥的补告面）', async () => {
  const truth = { v: 1, kind: 'reply', ok: false, code: 'INVALID_EVENT', at: NOW, scene: 'private:10001', payload: { text: '' }, originRefs: [], note: '事件缺 v:1 信封' }
  const mock = await mockShell((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(truth))
  })
  let t = null
  try {
    t = createTransport({ mode: 'shell', cfg: { shellUrl: mock.url }, log: () => {}, registry: new Map() })
    const r = await t.forward({ event: EVENT })
    assert.equal(r.ok, false)
    assert.equal(r.code, 'INVALID_EVENT', '壳侧真话不吞不改（补告面据此走真话）')
  } finally {
    if (t) t.dispose()
    mock.server.close()
  }
})

test('transport shell 模式：同步超时 → SYNC_TIMEOUT 真话（这轮还在壳里后台走，不假装回过）', async () => {
  const mock = await mockShell((req, res) => {
    setTimeout(() => {
      try {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ v: 1, kind: 'reply', ok: true, payload: { text: '迟到的回话' } }))
      } catch { /* 连接早断了 */ }
    }, 500)
  })
  let t = null
  try {
    t = createTransport({ mode: 'shell', cfg: { shellUrl: mock.url, syncTimeoutMs: 80 }, log: () => {}, registry: new Map() })
    const r = await t.forward({ event: EVENT })
    assert.equal(r.ok, false)
    assert.equal(r.code, 'SYNC_TIMEOUT')
    assert.match(r.note, /还在壳里后台走/)
    assert.deepEqual(r.originRefs, ['qq-m-77'], '真话任务带事件凭据（补告面按它对账）')
  } finally {
    if (t) t.dispose()
    mock.server.close()
  }
})

test('transport shell 模式：连不上 / 非任务对象 → TRANSPORT_FAIL / SHELL_BAD_REPLY 真话', async () => {
  let t = null
  try {
    t = createTransport({ mode: 'shell', cfg: { shellUrl: 'http://127.0.0.1:1', syncTimeoutMs: 1500 }, log: () => {}, registry: new Map() })
    const r = await t.forward({ event: EVENT })
    assert.equal(r.ok, false)
    assert.equal(r.code, 'TRANSPORT_FAIL')
    assert.match(r.note, /没回上/)
  } finally {
    if (t) t.dispose()
  }
  const mock = await mockShell((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('"不是任务对象"')
  })
  let t2 = null
  try {
    t2 = createTransport({ mode: 'shell', cfg: { shellUrl: mock.url }, log: () => {}, registry: new Map() })
    const r = await t2.forward({ event: EVENT })
    assert.equal(r.code, 'SHELL_BAD_REPLY')
    assert.equal(r.ok, false)
  } finally {
    if (t2) t2.dispose()
    mock.server.close()
  }
})

test('transport buildEvent：OneBot 事件 → 壳事件对象 v:1（id=qq-<mid>/秒转毫秒/scene 值域/from 回退）', () => {
  const ev = { message_id: 'm-77', user_id: 10001, time: 1766966400, sender: { nickname: '同伴' }, message: [{ type: 'text', data: { text: '早' } }] }
  const e = buildEvent({ ev, line: LINE, mid: 'm-77' })
  assert.deepEqual(e, {
    v: 1,
    id: 'qq-m-77',
    at: 1766966400000,
    kind: 'message',
    channel: 'qq',
    scene: 'private:10001',
    from: '同伴',
    text: LINE,
    origin: 'companion',
  })
  const g = buildEvent({ ev: { ...ev, group_id: 222222222 }, line: LINE, mid: 'm-78' })
  assert.equal(g.scene, 'group:222222222')
  const noNick = buildEvent({ ev: { ...ev, sender: { nickname: '' } }, line: LINE, mid: 'm-79' })
  assert.equal(noNick.from, '10001', '昵称缺 → uid 回退（formatPrompt 同款口径）')
  const noMid = buildEvent({ ev, line: LINE })
  assert.match(noMid.id, /^qq-\d+-[0-9a-z]{6}$/, 'mid 缺 → 时间戳形 id 兜底')
})

test('transport 接线自证（R11 换轴）：index.js 已按挂载位接线——import + createTransport（cfg.transport 缺省 dsh）+ 私聊/群 @ 两处分流 + dispose 摘牌', async () => {
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../../dsh-qq-bridge/index.js', import.meta.url), 'utf8')
  assert.match(src, /import \{ createTransport, buildEvent \} from '\.\/lib\/transport\.js'/, '接线①：import 在场')
  assert.match(src, /createTransport\(\{ mode: cfg\.transport/, '接线②：createBridge 内建 transport（cfg.transport 缺省 dsh = 零变化）')
  const branches = src.match(/transport\.mode === 'shell'/g) || []
  // R12：群流结算的 shell 分支加入（唤醒/群流在壳模式下走 transport.forward 递话——A+ 好奇捕获同族）
  assert.equal(branches.length, 3, `接线③：私聊 + 群 @ + 群流结算三处按 mode 分流（实得 ${branches.length}）`)
  assert.match(src, /transport\.dispose\(\)/, 'dispose 对称摘牌（一场一锁不泄漏）')
  assert.match(src, /origin: 'group'/, '群 @ 事件 origin=group（契约值域）')
})
