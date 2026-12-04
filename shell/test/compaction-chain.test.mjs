/**
 * compaction-chain.test.mjs —— 多次压缩摘要断链钉（外部评审二·R11 批 F 修复入约）。
 * Bug：第二次压缩只总结当前可见行，上一轮 fold.summary 不进摘要话料——新 fold 顶掉旧 fold
 * 后，更早历史的摘要从上下文消失（有效记忆随压缩次数递减）。
 * 修复：compress 的摘要话料带上上一轮 summary（带「须原样并入」指令），摘要链不断。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLoop, rowsToHistory } from '../agent-loop.mjs'
import { createSessions } from '../sessions.mjs'
import { createTools } from '../tools.mjs'
import { createPrompt } from '../prompt.mjs'
import { tempHome, testShellConfig, writeServiceToken } from './helpers.mjs'
import { sanitizeConfig } from '../config.mjs'

/** 假通道：脚本化应答（记录每次入参）——同 agent-loop.test 的形状。 */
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
      return { text: s.text ?? '', toolCalls: s.toolCalls ?? [], usage: s.usage ?? { input: 3, output: 2 }, channel: 'mock', model: 'mock-flash', latencyMs: 1, ...s.extra }
    },
  }
}

async function setup({ cfgOverrides = {}, scripts } = {}) {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const { startServer } = await import('../../service/server.mjs')
  const svc = await startServer({ home, port: 0, echo: false })
  const cfg = sanitizeConfig(testShellConfig({ ...cfgOverrides }))
  const sessions = createSessions({ shellDir, log: () => {}, error: () => {} })
  const tools = createTools({ serviceUrl: `http://127.0.0.1:${svc.port}`, token: svc.token, toolReceiptMaxBytes: 1 << 20, log: () => {} })
  const prompt = createPrompt({ serviceUrl: `http://127.0.0.1:${svc.port}`, token: svc.token })
  const channel = fakeChannel(scripts ?? [{ text: '嗯。' }])
  const loop = createLoop({ sessions, prompt, channel, tools, cfg, log: () => {} })
  return { home, shellDir, svc, cfg, sessions, tools, prompt, channel, loop }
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

const cleanup = async (home) => {
  const { rmSync } = await import('node:fs')
  try { rmSync(home, { recursive: true, force: true }) } catch { /* temp 里失败不碍事 */ }
}

test('连续三次压缩：上一轮摘要进下一轮话料（链不断·外部评审二 P1）', async () => {
  const ctx = await setup({
    cfgOverrides: { contextWindow: 400, maxTokens: 16, keepTail: 2, thresholdRatio: 0.8 },
    scripts: [
      { text: '摘要一：最早的事。', usage: { input: 9, output: 9 } },   // 第一次压缩
      { text: '好。', usage: { input: 10, output: 2 } },                // 压缩后的正话
      { text: '摘要二：中间的事。', usage: { input: 9, output: 9 } },   // 第二次压缩
      { text: '好二。', usage: { input: 10, output: 2 } },              // 正话
      { text: '摘要三：最近的事。', usage: { input: 9, output: 9 } },   // 第三次压缩
      { text: '好三。', usage: { input: 10, output: 2 } },              // 正话
    ],
  })
  try {
    const sid = 'web-solo'
    // 第一轮：预埋旧账触发第一次压缩
    for (let i = 0; i < 6; i++) ctx.sessions.append(sid, { kind: 'user', text: `旧话A第${i}句，` + '字'.repeat(30), event: { id: `ea${i}` } })
    await ctx.loop.handleEvent(EVENT({ id: 'e-a', text: '触发压缩一' }))
    // 第二轮：再堆行触发第二次压缩
    for (let i = 0; i < 6; i++) ctx.sessions.append(sid, { kind: 'user', text: `旧话B第${i}句，` + '字'.repeat(30), event: { id: `eb${i}` } })
    await ctx.loop.handleEvent(EVENT({ id: 'e-b', text: '触发压缩二' }))
    // 第三轮：再堆行触发第三次压缩
    for (let i = 0; i < 6; i++) ctx.sessions.append(sid, { kind: 'user', text: `旧话C第${i}句，` + '字'.repeat(30), event: { id: `ec${i}` } })
    await ctx.loop.handleEvent(EVENT({ id: 'e-c', text: '触发压缩三' }))

    // 三次压缩都落了 fold 行
    const h = ctx.sessions.open(sid)
    const folds = h.rows.filter((r) => r.kind === 'system' && r.sub === 'compaction')
    assert.ok(folds.length >= 3, `三次压缩落账（实际 ${folds.length}）`)

    // 断链验收：第二、三次压缩的话料里必须带着上一轮的摘要
    const summaryCalls = ctx.channel.calls.filter((c) => /摘要/.test(c.system ?? ''))
    assert.ok(summaryCalls.length >= 3, `摘要调用 ≥3（实际 ${summaryCalls.length}）`)
    const t2 = JSON.stringify(summaryCalls[1]?.history ?? [])
    assert.ok(t2.includes('摘要一'), '第二次压缩话料带第一次摘要（链第一环）')
    const t3 = JSON.stringify(summaryCalls[2]?.history ?? [])
    assert.ok(t3.includes('摘要二'), '第三次压缩话料带第二次摘要（链第二环）')
  } finally {
    await ctx.svc.close()
    cleanup(ctx.home)
  }
})
