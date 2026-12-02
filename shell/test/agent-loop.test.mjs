/**
 * shell/test/agent-loop.test.mjs —— 对话循环钉（R6 批 A，§2.1 #1-4 / §0.10）：
 * 水位钉（注入超长历史 → 压缩先行，摘要行落账）/ 溢出重试钉 / 工具循环（真转译走临时识海服务）/
 * §0.8 包裹逐字在上下文钉 / 事件幂等 / 值域校验 / 断供真话（失败面不假装回话）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createLoop, validateEvent, rowsToHistory } from '../agent-loop.mjs'
import { ChannelError, OUTAGE_FIXED_TEXT } from '../model-channel.mjs'
import { createSessions } from '../sessions.mjs'
import { createTools } from '../tools.mjs'
import { createPrompt } from '../prompt.mjs'
import { MEMORY_NOTE } from '../../core/protocol/trust.js'
import { tempHome, testShellConfig, writeServiceToken, cleanup } from './helpers.mjs'
import { sanitizeConfig } from '../config.mjs'

/** 假通道：脚本化应答（记录每次入参）。 */
function fakeChannel(scripts) {
  const calls = []
  let i = 0
  return {
    calls,
    snapshot: () => [{ name: 'mock', hasCredential: true }],
    async call(input) {
      calls.push(input)
      const s = scripts[Math.min(i, scripts.length - 1)]
      i++
      if (s instanceof Error) throw s
      if (typeof s === 'function') return s(i)
      return { text: s.text ?? '', toolCalls: s.toolCalls ?? [], usage: s.usage ?? { input: 3, output: 2 }, channel: 'mock', model: 'mock-flash', latencyMs: 1, ...s.extra }
    },
  }
}

async function setup({ cfgOverrides = {}, scripts, channelPref, imageOf } = {}) {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const { startServer } = await import('../../service/server.mjs')
  const svc = await startServer({ home, port: 0, echo: false })
  const cfg = sanitizeConfig(testShellConfig({ ...cfgOverrides }))
  const sessions = createSessions({ shellDir, log: () => {}, error: () => {} })
  const tools = createTools({ serviceUrl: `http://127.0.0.1:${svc.port}`, token: svc.token, toolReceiptMaxBytes: 1 << 20, log: () => {} })
  const prompt = createPrompt({ serviceUrl: `http://127.0.0.1:${svc.port}`, token: svc.token })
  const channel = fakeChannel(scripts ?? [{ text: '嗯。' }])
  const loop = createLoop({ sessions, prompt, channel, tools, cfg, log: () => {}, channelPref, imageOf })
  return { home, shellDir, svc, cfg, sessions, tools, prompt, channel, loop }
}

const EVENT = (over = {}) => ({
  v: 1,
  id: 'qq-1-abc',
  at: 1_700_000_000_000,
  kind: 'message',
  channel: 'qq',
  scene: 'private:u0001',
  from: 'u0001',
  text: '早',
  origin: 'companion',
  ...over,
})

test('事件校验：值域冻结（§0.1 契约 1）——v:1/kind/scene/text 各层真话', () => {
  assert.equal(validateEvent(EVENT()), '')
  assert.match(validateEvent({ ...EVENT(), v: 2 }), /v:1/)
  assert.match(validateEvent({ ...EVENT(), kind: 'poke' }), /kind 不在壳 v1 值域/)
  assert.match(validateEvent({ ...EVENT(), scene: '私人' }), /scene 不在冻结值域/)
  assert.match(validateEvent({ ...EVENT(), text: ' ' }), /缺 text/)
  assert.match(validateEvent({ ...EVENT(), id: '' }), /缺 id/)
})

test('最小闭环（假模型通道 → agent-loop 走一轮 → tools 走临时识海服务 → 会话账落盘）', async () => {
  const ctx = await setup({
    scripts: [
      { text: '', toolCalls: [{ id: 't1', name: 'remember', args: { text: '同伴说早', kind: 'fact', weight: 0.5 } }] },
      { text: '早。记下了。', usage: { input: 20, output: 5 } },
    ],
  })
  try {
    const reply = await ctx.loop.handleEvent(EVENT())
    assert.equal(reply.ok, true, JSON.stringify(reply))
    assert.equal(reply.kind, 'reply', '任务对象（§0.1 唯一接缝）')
    assert.equal(reply.v, 1)
    assert.equal(reply.payload.text, '早。记下了。')
    assert.deepEqual(reply.originRefs, ['qq-1-abc'], '派单可审计')
    // 会话账落盘：user → assistant(toolCalls) → tool → assistant
    const { rows } = ctx.sessions.deriveRows('qq-private-u0001')
    assert.equal(rows[0].kind, 'user')
    assert.equal(rows[0].text, '早')
    assert.equal(rows[0].event.id, 'qq-1-abc')
    assert.equal(rows[1].kind, 'assistant')
    assert.deepEqual(rows[1].toolCalls, [{ id: 't1', name: 'remember', args: { text: '同伴说早', kind: 'fact', weight: 0.5 } }])
    assert.equal(rows[2].kind, 'tool')
    assert.equal(rows[2].name, 'remember')
    assert.equal(rows[2].receipt.ok, true, '识海服务真记了（回执剥 v:1 信封）')
    assert.ok(rows[2].receipt.id)
    assert.equal(rows[3].kind, 'assistant')
    assert.equal(rows[3].text, '早。记下了。')
    // usage.jsonl 一行一调（批 A 搭车立对）
    const usage = readFileSync(join(ctx.shellDir, 'usage.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(usage.length, 2, '两次模型调用两行')
    assert.ok(usage.every((u) => u.sid === 'qq-private-u0001' && Number.isFinite(u.water)), '水位字段进账')
    // 工具结果进上下文（第二轮调用的 history 含 tool_result）
    const second = ctx.channel.calls[1]
    const tr = second.history.find((h) => h.role === 'tool_result')
    assert.ok(tr, 'tool_result 在上下文')
    assert.match(tr.content, /"ok":true/, '回执原文在上下文')
  } finally {
    await ctx.svc.close()
    cleanup(ctx.home)
  }
})

test('§0.8 包裹钉：回执里的账本包裹逐字进上下文（壳剥信封不剥包裹，不写第二套文案）', async () => {
  const ctx = await setup({
    scripts: [
      { text: '', toolCalls: [{ id: 't1', name: 'remember', args: { text: '窗台有猫', kind: 'fact' } }] },
      { text: '', toolCalls: [{ id: 't2', name: 'recall', args: { q: '猫' } }] },
      { text: '想起来了。' },
    ],
  })
  try {
    const reply = await ctx.loop.handleEvent(EVENT({ text: '那只猫叫什么来着' }))
    assert.equal(reply.ok, true)
    const third = ctx.channel.calls[2]
    const tr = third.history.find((h) => h.role === 'tool_result' && h.name === 'recall')
    assert.ok(tr, 'recall 回执在上下文')
    assert.ok(tr.content.includes(MEMORY_NOTE), '包裹句逐字在上下文（壳不剥、不改写）')
  } finally {
    await ctx.svc.close()
    cleanup(ctx.home)
  }
})

test('水位钉：超线历史 → 压缩先行（先打摘要调用）+ 折叠行落账 + 第二轮历史变短', async () => {
  const ctx = await setup({
    cfgOverrides: { contextWindow: 400, maxTokens: 16, keepTail: 2, thresholdRatio: 0.8 },
    scripts: [
      { text: '摘要：都在寒暄。', usage: { input: 9, output: 9 } },
      { text: '好。', usage: { input: 10, output: 2 } },
    ],
  })
  try {
    // 预埋 6 行旧账（超过保尾 2）
    const sid = 'web-solo'
    for (let i = 0; i < 6; i++) ctx.sessions.append(sid, { kind: 'user', text: `旧话第${i}句，' + '字'.repeat(30)`, event: { id: `e${i}` } })
    const reply = await ctx.loop.handleEvent(EVENT({ id: 'e-late', channel: 'web', scene: 'solo', text: '现在呢' }))
    assert.equal(reply.ok, true, JSON.stringify(reply))
    // 第一发是摘要调用（压缩先行——不许裸发超窗）
    const first = ctx.channel.calls[0]
    assert.match(first.system, /摘要/, '摘要 prompt 打头')
    assert.ok(first.history.length === 1 && first.history[0].role === 'user', '被折叠的行拼成转述')
    // 折叠行落账（遮蔽不删除）
    const h = ctx.sessions.open(sid)
    const fold = h.rows.find((r) => r.kind === 'system' && r.sub === 'compaction')
    assert.ok(fold, '摘要行落账')
    assert.match(fold.summary, /寒暄/)
    // 派生历史变短：最后一发的历史 = 保尾 2 行 + 新 user 行
    const last = ctx.channel.calls[1]
    assert.ok(last.history.length <= 3, `压缩后历史 ${last.history.length} ≤ 保尾2+新1`)
  } finally {
    await ctx.svc.close()
    cleanup(ctx.home)
  }
})

test('溢出重试钉：模型报 CONTEXT_WINDOW_EXCEEDED → 压缩后重试一次（compaction-basic 同行为）', async () => {
  const ctx = await setup({
    // 大窗口：水位预压不触发（工具 schema 就有 3k+ tok，窗口小会先走水位路径）——
    // 本钉专测「模型侧溢出」分支：失败 → 摘要 → 重试（一次）。
    cfgOverrides: { contextWindow: 128_000, maxTokens: 16, keepTail: 2 },
    scripts: [
      new ChannelError('context length exceeded', 'CONTEXT_WINDOW_EXCEEDED'),
      { text: '摘要：寒暄。' },
      { text: '压缩后答上了。' },
    ],
  })
  try {
    for (let i = 0; i < 6; i++) ctx.sessions.append('web-solo', { kind: 'user', text: `旧${i}，${'字'.repeat(30)}`, event: { id: `x${i}` } })
    const reply = await ctx.loop.handleEvent(EVENT({ id: 'e-of', channel: 'web', scene: 'solo', text: '继续' }))
    assert.equal(reply.ok, true, JSON.stringify(reply))
    assert.equal(reply.payload.text, '压缩后答上了。')
    assert.equal(ctx.channel.calls.length, 3, '失败 → 摘要 → 重试（一次）')
    assert.match(ctx.channel.calls[1].system, /摘要/, '第二发是摘要调用')
    assert.ok(ctx.channel.calls[1].history.length === 1, '被折叠的行拼成转述')
    // 折叠行落账
    const h = ctx.sessions.open('web-solo')
    assert.ok(h.rows.some((r) => r.kind === 'system' && r.sub === 'compaction'), '折叠行在账上')
  } finally {
    await ctx.svc.close()
    cleanup(ctx.home)
  }
})

test('事件幂等钉：同 event.id 重放 → DUPLICATE_EVENT，不再落轮', async () => {
  const ctx = await setup({ scripts: [{ text: '第一次' }, { text: '不该发生' }] })
  try {
    const r1 = await ctx.loop.handleEvent(EVENT())
    assert.equal(r1.ok, true)
    const r2 = await ctx.loop.handleEvent(EVENT())
    assert.equal(r2.ok, false)
    assert.equal(r2.code, 'DUPLICATE_EVENT')
    const { rows } = ctx.sessions.deriveRows('qq-private-u0001')
    assert.equal(rows.filter((r) => r.kind === 'user').length, 1, '不双轮')
  } finally {
    await ctx.svc.close()
    cleanup(ctx.home)
  }
})

test('断供真话钉：模型通道失败 → ok:false + 固定真话字面 + note/规则行落账，不假装回话（R6 壳批 E 字面化——批 A 空话 → 十四⑥①固定真话）', async () => {
  const ctx = await setup({ scripts: [new ChannelError('链上无活通道', 'SERVER')] })
  try {
    const reply = await ctx.loop.handleEvent(EVENT())
    assert.equal(reply.ok, false)
    assert.equal(reply.code, 'SERVER')
    assert.equal(reply.payload.text, OUTAGE_FIXED_TEXT, '断供固定真话字面（R6 壳批 E：批 A 的失败面空话换字面，十四⑥①）')
    const { rows } = ctx.sessions.deriveRows('qq-private-u0001')
    const note = rows.find((r) => r.kind === 'system' && r.sub === 'note')
    assert.ok(note, '失败真话落账')
    assert.match(note.text, /没回上（SERVER）/)
    const ruleRow = rows.find((r) => r.kind === 'assistant' && r.channel === 'rule-responder')
    assert.ok(ruleRow, '规则应答行落账（她的真话，channel 标明 rule-responder——不是假装的模型行）')
    assert.equal(ruleRow.text, OUTAGE_FIXED_TEXT)
    // 起行账（responder 自有账；outage.json 旗标归 server 回调，e2e 钉在 drill-keyloss）
    const outageLedger = readFileSync(join(ctx.shellDir, 'outage.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(outageLedger.length, 1, 'outage.jsonl 起行一行（十四⑥落账）')
    assert.equal(outageLedger[0].kind, 'outage')
    assert.equal(outageLedger[0].code, 'SERVER')
  } finally {
    await ctx.svc.close()
    cleanup(ctx.home)
  }
})

test('rowsToHistory：user/assistant/tool 三类映射；system 行不进模型历史', () => {
  const history = rowsToHistory([
    { kind: 'user', text: 'a' },
    { kind: 'system', sub: 'note', text: '不进' },
    { kind: 'assistant', text: 'b', toolCalls: [{ id: 't', name: 'n', args: {} }] },
    { kind: 'tool', name: 'n', toolCallId: 't', receipt: { ok: true } },
  ])
  assert.deepEqual(history.map((h) => h.role), ['user', 'assistant', 'tool_result'])
  assert.equal(history[1].toolCalls[0].id, 't')
  assert.equal(history[2].toolCallId, 't')
  assert.equal(history[2].content, '{"ok":true}')
})

test('R11 册级模型线程钉：createLoop 的 channelPref(sid) 每轮带到 channel.call 的 prefer 位（缺省 null = 跟随全局）', async () => {
  const seenSids = []
  const ctx = await setup({
    scripts: [{ text: '好。' }],
    channelPref: (sid) => {
      seenSids.push(sid)
      return 'chan-x'
    },
  })
  let ctx2 = null
  try {
    const reply = await ctx.loop.handleEvent(EVENT({ text: '绑定册的一轮' }))
    assert.equal(reply.ok, true)
    assert.equal(ctx.channel.calls[0].prefer, 'chan-x', '偏好通道每轮随 sid 进 call 的 prefer 位')
    assert.equal(seenSids.length, 1, 'channelPref 按 sid 查一次')
    // 缺省（不接 channelPref）= prefer null（跟随全局链——server 接线的回落口径）
    ctx2 = await setup({ scripts: [{ text: '好。' }] })
    await ctx2.loop.handleEvent(EVENT({ id: 'e-nopref', text: '全局册的一轮' }))
    assert.equal(ctx2.channel.calls[0].prefer, null, '未接 channelPref → prefer null（跟随全局）')
  } finally {
    // 两个夹具服务都要关——不关 runner 挂着（HTTP 服务拖着事件循环，本件其他测试同款收尾）。
    // R11 教训入账：finally 里引用 try 内声明的变量 = ReferenceError → 服务永远没关 → runner 挂。
    try { if (ctx.svc) await ctx.svc.close() } catch { /* 已停就算了 */ }
    try { if (ctx2 && ctx2.svc) await ctx2.svc.close() } catch { /* 已停就算了 */ }
    cleanup(ctx.home)
    if (ctx2 && ctx2.home) cleanup(ctx2.home)
  }
})

test('R11 批 F：rowsToHistory 图片上限——最后 2 张进模型（imageOf 解析）、更早的「（图已省略）」占位、解析失败「（图读不出）」', () => {
  const rows = [
    { kind: 'user', text: '第一张 [图:photos/a.jpg]', image: 'photos/a.jpg' },
    { kind: 'assistant', text: '嗯' },
    { kind: 'user', text: '第二张 [图:photos/b.jpg]', image: 'photos/b.jpg' },
    { kind: 'user', text: '第三张 [图:photos/c.jpg]', image: 'photos/c.jpg' },
  ]
  const imageOf = (ref) => (ref.endsWith('b.jpg') ? null : { media_type: 'image/jpeg', base64: `b64-${ref}` })
  const h = rowsToHistory(rows, imageOf, 2)
  assert.ok(h[0].content.includes('图已省略'), '最早的图行省略占位')
  assert.ok(!h[0].image, '省略行不携带 image')
  assert.ok(h[2].content.includes('图读不出'), '解析失败的图行如实标注（b.jpg 读不出）')
  assert.ok(!h[2].image, '解析失败不携带 image')
  assert.equal(h[3].image.media_type, 'image/jpeg', '最后一张携带 image（进模型）')
  assert.equal(h[3].image.base64, 'b64-photos/c.jpg', 'base64 解析在场')
  // 无 imageOf（旧调用形状）→ 零回归：不携带 image、不加省略尾巴
  const h2 = rowsToHistory(rows)
  assert.ok(!h2[0].content.includes('图已省略'), '旧调用形状零回归（无 imageOf 不省略）')
  assert.ok(!h2[3].image, '旧调用形状不携带 image')
})
