/**
 * sid-fifo.test.mjs —— 同 sid 并发串行化钉（外部评审二·P2·R11 批 F 修复入约）。
 * 风险：同一本会话两条消息并发进循环 → 后返回的先落账 → 历史交错。
 * 修复：每 sid FIFO——同一会话的回合严格串行（上一回合完全落账才开下一回合）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLoop } from '../agent-loop.mjs'
import { createSessions } from '../sessions.mjs'
import { createTools } from '../tools.mjs'
import { createPrompt } from '../prompt.mjs'
import { tempHome, testShellConfig, writeServiceToken, cleanup } from './helpers.mjs'
import { sanitizeConfig } from '../config.mjs'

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
      const r = typeof s === 'function' ? await s() : s // 延迟钩子（制造交错窗口）
      return { text: r.text ?? '', toolCalls: r.toolCalls ?? [], usage: r.usage ?? { input: 3, output: 2 }, channel: 'mock', model: 'mock-flash', latencyMs: 1 }
    },
  }
}

async function setup({ scripts } = {}) {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const { startServer } = await import('../../service/server.mjs')
  const svc = await startServer({ home, port: 0, echo: false })
  const cfg = sanitizeConfig(testShellConfig({}))
  const sessions = createSessions({ shellDir, log: () => {}, error: () => {} })
  const tools = createTools({ serviceUrl: `http://127.0.0.1:${svc.port}`, token: svc.token, toolReceiptMaxBytes: 1 << 20, log: () => {} })
  const prompt = createPrompt({ serviceUrl: `http://127.0.0.1:${svc.port}`, token: svc.token })
  const channel = fakeChannel(scripts ?? [{ text: '嗯。' }])
  const loop = createLoop({ sessions, prompt, channel, tools, cfg, log: () => {} })
  return { home, svc, sessions, channel, loop }
}

const EVENT = (over = {}) => ({
  v: 1,
  id: '',
  at: 1_700_000_000_000,
  kind: 'message',
  channel: 'web',
  scene: 'solo',
  from: 'u1',
  text: '',
  origin: 'companion',
  ...over,
})

test('同 sid FIFO：并发两轮的账序 = user1→assistant1→user2→assistant2（不交错）', async () => {
  const ctx = await setup({
    scripts: [
      async () => { await new Promise((r) => setTimeout(r, 300)); return { text: '第一轮的回复（慢）', usage: { input: 10, output: 2 } } },
      { text: '第二轮的回复（快）', usage: { input: 10, output: 2 } },
    ],
  })
  try {
    const sid = 'web-solo'
    // 并发开两轮：第一轮的模型慢 300ms，第二轮快——无串行化时第二轮会先落账
    const p1 = ctx.loop.handleEvent(EVENT({ id: 'e-1', text: '第一句' }))
    const p2 = ctx.loop.handleEvent(EVENT({ id: 'e-2', text: '第二句' }))
    await Promise.all([p1, p2])
    // 账序断言
    const h = ctx.sessions.open(sid)
    const kinds = h.rows.filter((r) => r.kind === 'user' || r.kind === 'assistant').map((r) => `${r.kind}:${String(r.text).slice(0, 3)}`)
    assert.deepEqual(
      kinds,
      ['user:第一句', 'assistant:第一轮', 'user:第二句', 'assistant:第二轮'],
      `账序必须串行（实际 ${JSON.stringify(kinds)}）`,
    )
  } finally {
    await ctx.svc.close()
    cleanup(ctx.home)
  }
})

test('不同 sid 仍并行（串行化只锁同会话）', async () => {
  const ctx = await setup({
    scripts: [
      async () => { await new Promise((r) => setTimeout(r, 200)); return { text: '慢册回复', usage: { input: 10, output: 2 } } },
      { text: '快册回复', usage: { input: 10, output: 2 } },
    ],
  })
  try {
    // 两个不同 sid 并发开轮：快的先完成（不被慢的挡）
    const pSlow = ctx.loop.handleEvent(EVENT({ id: 'e-s1', scene: 'solo', text: '慢册的活' }))
    const pFast = ctx.loop.handleEvent(EVENT({ id: 'e-f1', scene: 'solo:another', text: '快册的活' }))
    const winner = await Promise.race([
      pFast.then(() => 'fast'),
      pSlow.then(() => 'slow'),
    ])
    assert.equal(winner, 'fast', '不同 sid 并行——快册不被慢册挡')
    await Promise.all([pSlow, pFast])
  } finally {
    await ctx.svc.close()
    cleanup(ctx.home)
  }
})
