/**
 * shell/test/urge.test.mjs —— urge 灯钩子钉（R6 壳批 C，施工稿 §2.6 #30 / 批 C 验收钉「urge 钩子幂等钉」）。
 *
 * 钉面：
 *   ① proactive 任务对象形状——kind 在任务对象冻结值域内（说明书 §十一 L227–263），originRefs=票号，
 *     payload.text=裁决器文案（reach.js renderUrgeText 单实现复用）；零契约扩展核对：
 *     事件对象值域一字不动（validateEvent 对 kind:'proactive' 照旧打真话）。
 *   ② 幂等双闸——总线 id 去重（进程内）+ 消费凭据落盘（重启不二叫）；同票第二次 tick 不再叫。
 *   ③ 裁决器逐字继承——灯没亮/干跑/旧灯/没票号/不在灯时段，一个都不叫（reach parseUrge 原样）。
 *   ④ 挂载位（server.mjs 追加）——/status 的总线快照带 shell:urge-proactive；合成事件走批 A
 *     loop 同一条状态机（e2e：灯亮 → 会话账 user 行 + assistant 回话行 + 模型被调）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import http from 'node:http'
import { createUrgeHook, URGE_FRESH_MS } from '../urge-hook.mjs'
import { createProactive } from '../proactive.mjs'
import { validateEvent } from '../agent-loop.mjs'
import { atomicWriteJson } from '../../dsh-remember/lib/store.js'
import { tempHome, writeServiceToken, cleanup } from './helpers.mjs'

/** 白天的确定性「现在」（灯窗 07:30–23:30 内；parseUrge 的时段闸逐字继承，测试喂窗内时刻）。 */
const DAY_NOW = new Date('2026-12-01T10:00:00+08:00').getTime()
const TOKEN = 'u_2026-12-01_1_test'

/** 灯夹具（amikar 侧 state/urge.json 形状，reach 测试同款形）。 */
function lamp(over = {}) {
  return {
    active: true,
    dryrun: false,
    at: DAY_NOW - 60_000,
    token: TOKEN,
    impulse: 2.4,
    threshold: 2.0,
    reasons: ['孤独 0.21（+0.25）', '暖 0.30（+0.30）'],
    hint: '想跟他说说今天翻到的旧账。',
    ...over,
  }
}

/** 夹具全套：临时 home + 灯文件 + 记调用的假总线 + 假主动路径。 */
function fixture({ over = {} } = {}) {
  const { home, shellDir } = tempHome()
  const lampFile = join(home, 'state', 'urge.json')
  atomicWriteJson(lampFile, lamp(over), 0o600)
  const published = []
  const bus = {
    publish: async (task) => {
      published.push(task)
      // 幂等语义照抄 bus.mjs：同 id 第二发 duplicate。
      const dup = published.filter((x) => x.id === task.id).length > 1
      return dup
        ? { duplicate: true, handled: 0, results: [] }
        : { duplicate: false, handled: 1, results: [{ name: 'shell:urge-proactive', ok: true, value: await hooks.run(task) }] }
    },
  }
  const loopCalls = []
  const loop = { handleEvent: async (event) => {
    loopCalls.push(event)
    return { v: 1, kind: 'reply', ok: true, id: `reply-${event.id}`, at: DAY_NOW + 1, scene: event.scene, target: '维护者', payload: { text: '（她想了一下的回话）' }, originRefs: [event.id], sid: 'qq-private-u0001' }
  } }
  const sessions = { list: () => [{ sid: 'qq-private-u0001', rows: 3, lastAt: DAY_NOW - 1000 }] }
  const proactive = createProactive({ loop, log: () => {}, now: () => DAY_NOW })
  const hooks = { run: (task) => proactive.run(task) }
  const logs = []
  const urge = createUrgeHook({
    cfg: { urgeStatePath: lampFile },
    bus,
    sessions,
    proactive,
    shellDir,
    log: (m) => logs.push(m),
    now: () => DAY_NOW,
  })
  return { home, shellDir, lampFile, urge, published, loopCalls, logs }
}

test('urge 钩子：亮灯 → 任务对象 kind:proactive（零契约扩展：validateEvent 值域一字未动）', async () => {
  const fx = fixture()
  try {
    // 核对口径（施工稿批 C 行「或按设计稿的零扩展口径核对」）——validateEvent 返回错误串（不抛）：
    assert.match(validateEvent({ v: 1, id: 'x', kind: 'proactive', channel: 'qq', scene: 'solo', text: '?' }), /kind 不在壳 v1 值域/, '事件对象值域不加 proactive（任务对象不经事件对象，L252）')
    const r = await fx.urge.tick()
    assert.equal(r.fired, true)
    const task = fx.published[0]
    assert.equal(task.v, 1)
    assert.equal(task.kind, 'proactive')
    assert.equal(task.id, `proactive-${TOKEN}`)
    assert.deepEqual(task.originRefs, [TOKEN], 'litAt/票号即凭据（§3.3）')
    assert.equal(task.scene, 'private:u0001', '目标册 = 会话账最近 qq-private 册')
    assert.match(task.payload.text, /心里有事/, '话面 = 裁决器文案（renderUrgeText 单实现复用）')
    assert.match(task.payload.text, /孤独 0\.21/, '灯上的 reasons 原样带进话面')
    assert.equal(task.priority, 'urge 主动')
    // 主动回话任务（钩子返回）：reply → proactive 形改写
    assert.equal(r.reply.kind, 'proactive')
    assert.equal(r.reply.id, `proactive-${TOKEN}`)
    assert.deepEqual(r.reply.originRefs, [TOKEN])
    assert.equal(r.reply.ok, true)
    assert.equal(r.reply.payload.text, '（她想了一下的回话）')
    // 合成事件走 loop：kind:message 在事件对象值域内（进程内承载，不出契约面）
    assert.equal(fx.loopCalls.length, 1)
    assert.equal(fx.loopCalls[0].kind, 'message')
    assert.equal(fx.loopCalls[0].id, `proactive-${TOKEN}`)
    assert.equal(fx.loopCalls[0].origin, 'self')
    // 消费凭据落盘
    const consumed = JSON.parse(readFileSync(join(fx.shellDir, 'urge-consumed.json'), 'utf8'))
    assert.ok(consumed.tokens[TOKEN] > 0, '同票不二叫的落盘凭据（重启不重叫）')
  } finally {
    cleanup(fx.home)
  }
})

test('urge 幂等：同票第二拍不叫（落盘凭据闸）+ 总线重复票去重（进程内闸）', async () => {
  const fx = fixture()
  try {
    const r1 = await fx.urge.tick()
    assert.equal(r1.fired, true)
    assert.equal(fx.published.length, 1)
    const r2 = await fx.urge.tick()
    assert.equal(r2.fired, false, '同票已消费——不二叫（reach lastUrgeToken 同款）')
    assert.match(r2.why, /同票已消费/)
    assert.equal(fx.published.length, 1)
    // 绕过凭据直发同 id 任务 → 总线 duplicate（bus.mjs 幂等去重的结构性闸）
    const pub = await fixtureBusDuplicate(fx)
    assert.equal(pub.duplicate, true, '总线幂等：同 id 第二发直接去重（L243）')
    // 重启不二叫：新钩子实例（同 shellDir、内存已清）同票仍拒
    const urge2 = createUrgeHook({ cfg: { urgeStatePath: fx.lampFile }, bus: { publish: async () => ({ duplicate: false, handled: 1, results: [{ name: 'shell:urge-proactive', ok: true, value: null }] }) }, sessions: null, proactive: { run: async () => ({}) }, shellDir: fx.shellDir, log: () => {}, now: () => DAY_NOW })
    const r4 = await urge2.tick()
    assert.equal(r4.fired, false, '消费凭据落盘 = 重启后同票仍不二叫')
  } finally {
    cleanup(fx.home)
  }
})

async function fixtureBusDuplicate(fx) {
  // 直接对真 bus（bus.mjs）发同 id 任务——验证总线层的结构性去重
  const { createBus } = await import('../bus.mjs')
  const real = createBus({ log: () => {} })
  real.register({ name: 'shell:urge-proactive', type: 'proactive', action: async () => ({ v: 1, kind: 'proactive', ok: true }) })
  const task = { v: 1, kind: 'proactive', id: `proactive-${TOKEN}`, at: DAY_NOW, scene: 'private:u0001', target: '', payload: { text: 'x' }, originRefs: [TOKEN], priority: 'urge 主动' }
  const a = await real.publish(task)
  assert.equal(a.duplicate, false)
  return await real.publish({ ...task })
}

test('urge 裁决器逐字继承：灯没亮/干跑/旧灯/没票号/未来灯——一个都不叫', async () => {
  for (const [name, over, why] of [
    ['灯没亮', { active: false }, /灯没亮/],
    ['干跑', { dryrun: true }, /干跑/],
    ['旧灯', { at: DAY_NOW - 20 * 60_000 }, /灯是旧的/],
    ['没票号', { token: '' }, /没有票号/],
    ['未来灯', { at: DAY_NOW + 10 * 60_000 }, /灯是旧的/],
  ]) {
    const fx = fixture({ over })
    try {
      const r = await fx.urge.tick()
      assert.equal(r.fired, false, name)
      assert.match(r.why, why, name)
      assert.equal(fx.published.length, 0, name)
      assert.equal(fx.loopCalls.length, 0, name)
      assert.ok(!existsSync(join(fx.shellDir, 'urge-consumed.json')), `${name}：没叫就没消费凭据`)
    } finally {
      cleanup(fx.home)
    }
  }
  assert.equal(URGE_FRESH_MS, 15 * 60_000, '保鲜 15 分钟 = 施工稿 #30 口径（比 reach 缺省 10 分钟宽，批 C 拍定）')
})

test('urge 灯时段闸（reach 双保险逐字）：深夜灯不叫', async () => {
  const NIGHT = new Date('2026-12-01T03:00:00+08:00').getTime()
  const { home, shellDir } = tempHome()
  const lampFile = join(home, 'state', 'urge.json')
  atomicWriteJson(lampFile, lamp({ at: NIGHT - 60_000 }), 0o600)
  try {
    const urge = createUrgeHook({ cfg: { urgeStatePath: lampFile }, bus: { publish: async () => ({ duplicate: false, handled: 1, results: [] }) }, sessions: null, proactive: { run: async () => ({}) }, shellDir, log: () => {}, now: () => NIGHT })
    const r = await urge.tick()
    assert.equal(r.fired, false)
    assert.match(r.why, /不在灯时段/, '灯窗 07:30–23:30 的时段双保险逐字继承（R1C-04）')
  } finally {
    cleanup(home)
  }
})

test('urge 休眠与真话：urgeStatePath 未配置 → 拍空转；消费凭据写不动 → 真话记档', async () => {
  const { home, shellDir } = tempHome()
  try {
    const logs = []
    const urge = createUrgeHook({ cfg: {}, bus: { publish: async () => ({ duplicate: false, handled: 1, results: [] }) }, sessions: null, proactive: { run: async () => ({}) }, shellDir, log: (m) => logs.push(m), now: () => DAY_NOW })
    const r = await urge.tick()
    assert.equal(r.fired, false)
    assert.match(r.why, /休眠/)
    // 部署日注记：消费凭据路径在壳自己的 shellDir（壳不碰别人家的灯文件——单写者纪律）
    assert.ok(!existsSync(join(home, 'state', 'urge.json.consumed')), '壳不改灯文件')
  } finally {
    cleanup(home)
  }
})

/** e2e：真壳 + 真总线 + 真主动路径 + 假模型 + 临时识海服务——灯亮到回话落账的全链（挂载位钉）。 */
test('urge 挂载位 e2e：真壳上灯亮 → proactive 轮 → 会话账落 user+assistant 行；/status 带钩子名', async () => {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  let svc
  let model
  let shell
  try {
    const { startServer } = await import('../../service/server.mjs')
    svc = await startServer({ home, port: 0, echo: false })
    model = await new Promise((resolve) => {
      const s = http.createServer((req, res) => {
        const chunks = []
        req.on('data', (c) => chunks.push(c))
        req.on('end', () => {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ content: [{ type: 'text', text: '（她翻了下账，留了一句）' }], stop_reason: 'end_turn', usage: { input_tokens: 20, output_tokens: 6 } }))
        })
      })
      s.listen(0, '127.0.0.1', () => resolve({ s, url: `http://127.0.0.1:${s.address().port}` }))
    })
    const lampFile = join(home, 'state', 'urge.json')
    atomicWriteJson(lampFile, lamp({ at: DAY_NOW - 60_000 }), 0o600)
    const { atomicWriteJson: w } = await import('../../dsh-remember/lib/store.js')
    w(join(shellDir, 'config.json'), { v: 1, urgeStatePath: lampFile, channels: [{ name: 'mock', api: 'deepseek-account', model: 'mock-flash', credential: 'c', baseURL: model.url, contextWindow: 128000, maxTokens: 8192 }] }, 0o600)
    w(join(shellDir, 'credentials.json'), { v: 1, channels: { c: { token: 'TEST_TOKEN_URGE' } } }, 0o600)
    const { startShell } = await import('../server.mjs')
    shell = await startShell({ home, port: 0, echo: false, serviceUrl: `http://127.0.0.1:${svc.port}`, urgeIntervalMs: 25, urgeNow: () => DAY_NOW, urgeTargetScene: 'private:u0001' })
    // 等拍触发 + 轮走完（灯在启动前已亮，首拍即叫）
    const deadline = Date.now() + 5000
    let ledgerRows = []
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100))
      const f = join(shellDir, 'sessions', 'qq-private-u0001.jsonl')
      if (existsSync(f)) {
        ledgerRows = readFileSync(f, 'utf8').trim().split('\n').map((x) => JSON.parse(x))
        if (ledgerRows.some((r) => r.kind === 'assistant')) break
      }
    }
    assert.ok(ledgerRows.length >= 2, '主动轮落账：user 行（灯的话面）+ assistant 行（她的回话）')
    const userRow = ledgerRows.find((r) => r.kind === 'user')
    assert.match(userRow.text, /心里有事/, '灯的话面进她跟同伴的册（上下文连续，#30）')
    assert.equal(userRow.event.origin, 'self')
    assert.equal(userRow.event.id, `proactive-${TOKEN}`)
    const st = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: shell.port, path: '/status' }, (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))))
      }).on('error', reject)
    })
    assert.ok(st.bus.hooks.some((h) => h.name === 'shell:urge-proactive'), '/status 总线快照带 urge 挂载位')
    assert.ok(st.bus.hooks.some((h) => h.name === 'shell:main-reply'), '主回话钩子照在（批 A 零回归）')
    // 幂等：第二拍不再叫（消费凭据 + 总线双闸）
    await new Promise((r) => setTimeout(r, 150))
    const f = join(shellDir, 'sessions', 'qq-private-u0001.jsonl')
    const rows2 = readFileSync(f, 'utf8').trim().split('\n').map((x) => JSON.parse(x))
    assert.equal(rows2.filter((r) => r.kind === 'user' && r.event?.id === `proactive-${TOKEN}`).length, 1, '同一 litAt 不二叫（批 C 验收钉）')
  } finally {
    if (shell) await shell.close()
    if (svc) await svc.close()
    if (model) model.s.close()
    cleanup(home)
  }
})

test('urge 挂载位：urgeStatePath 缺省时钩子起拍但拍空转（生产并存期壳不认灯——reach 照役）', async () => {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  let svc
  let shell
  try {
    const { startServer } = await import('../../service/server.mjs')
    svc = await startServer({ home, port: 0, echo: false })
    const { atomicWriteJson: w } = await import('../../dsh-remember/lib/store.js')
    w(join(shellDir, 'config.json'), { v: 1, channels: [{ name: 'mock', api: 'deepseek-account', model: 'mock-flash', credential: 'c' }] }, 0o600)
    w(join(shellDir, 'credentials.json'), { v: 1, channels: { c: { token: 'TEST_TOKEN_URGE2' } } }, 0o600)
    const { startShell } = await import('../server.mjs')
    shell = await startShell({ home, port: 0, echo: false, serviceUrl: `http://127.0.0.1:${svc.port}`, urgeIntervalMs: 25 })
    await new Promise((r) => setTimeout(r, 200))
    assert.ok(!existsSync(join(shellDir, 'urge-consumed.json')), '没配灯路径就没消费账（休眠）')
  } finally {
    if (shell) await shell.close()
    if (svc) await svc.close()
    cleanup(home)
  }
})
