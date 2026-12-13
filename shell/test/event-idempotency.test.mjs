/**
 * shell/test/event-idempotency.test.mjs —— 对话循环事件幂等钉（R13-E1，2026-12-13，工程审查包 A2）：
 *
 * 病灶：handleEventInner 判重只查 deriveRows 投影——压缩（fold coversAt）把旧行遮掉后，
 * 同一 event.id 重投（断供重投/桥重试/进程重启）在投影里看不见 → 重复执行（重复调模型、
 * 重复落账）。seenEventIds 自建库起无任何 .set() 写入，是永远为空的假缓存。
 * 修复：判重改走 sessions.hasEventId（原始账，遮蔽不删除）+ 删 seenEventIds。
 *
 * 验收（审查包阶段 1B）：相同 event.id 在压缩前后、重启后重投，模型调用次数为 0；
 * 不同 event.id 正常执行。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createSessions } from '../sessions.mjs'
import { createLoop } from '../agent-loop.mjs'
import { tempHome, cleanup } from './helpers.mjs'

/** 最小假宿主：channel 计数调用量、tools 空、prompt 固定、cfg 与生产形状同族。 */
function makeLoopFixture(home, { callImpl } = {}) {
  const logs = []
  const sessions = createSessions({
    shellDir: join(home, 'shihai-shell'),
    log: (m) => logs.push(m),
    error: (m) => logs.push(`ERROR: ${m}`),
  })
  let callCount = 0
  const channel = {
    call: async (input) => {
      callCount += 1
      if (callImpl) return callImpl(input, callCount)
      return { text: `应答#${callCount}`, usage: { input: 10, output: 5 } }
    },
  }
  const prompt = { assemble: async ({ scene }) => ({ system: '测试系统段', scene }) }
  const tools = { listTools: () => [], runTool: async () => ({ ok: true, note: '' }) }
  const cfg = {
    compaction: { thresholdRatio: 0.8, keepTail: 4 },
    channels: [{ name: 'mock', contextWindow: 100000, maxTokens: 4096 }],
    images: { maxInContext: 2 },
  }
  const loop = createLoop({ sessions, prompt, channel, tools, cfg, log: (m) => logs.push(m) })
  return { loop, sessions, logs, callCount: () => callCount }
}

function makeEvent(id, text) {
  return {
    v: 1,
    id,
    kind: 'message',
    channel: 'web',
    scene: 'private:companion',
    from: '测试',
    origin: 'companion',
    text,
  }
}

test('重投钉：同一 event.id 重投 → DUPLICATE_EVENT，模型调用次数 0 增量（A2 验收）', async () => {
  const { home } = tempHome()
  try {
    const f = makeLoopFixture(home)
    const r1 = await f.loop.handleEvent(makeEvent('evt-dup', '第一遍'))
    assert.equal(r1.ok !== false, true, '首轮正常执行')
    assert.equal(f.callCount(), 1)
    const r2 = await f.loop.handleEvent(makeEvent('evt-dup', '第一遍'))
    assert.equal(r2.code, 'DUPLICATE_EVENT')
    assert.equal(f.callCount(), 1, '重投不调模型')
  } finally {
    cleanup(home)
  }
})

test('压缩后重投钉：fold 遮蔽旧 user 行后重投同 event.id → 仍判重（A2 主病灶现场）', async () => {
  const { home } = tempHome()
  try {
    const f = makeLoopFixture(home)
    await f.loop.handleEvent(makeEvent('evt-comp', '会被压缩的老话'))
    assert.equal(f.callCount(), 1)
    // 手工触发压缩现场：把该册的历史折叠掉（coversAt 覆盖 evt-comp 的 user 行）
    const sid = f.sessions.sidFor({ channel: 'web', scene: 'private:companion' })
    const h = f.sessions.open(sid)
    f.sessions.markFold(sid, { summary: '全折了', coversAt: h.rows[h.rows.length - 1].at, keepTail: 0 })
    const { rows } = f.sessions.deriveRows(sid)
    assert.equal(rows.some((r) => r.kind === 'user' && r.event?.id === 'evt-comp'), false, '投影确实看不见（病灶现场复现）')
    // 重投：旧实现会重新执行（投影判重失效）——新实现从原始账命中
    const r2 = await f.loop.handleEvent(makeEvent('evt-comp', '会被压缩的老话'))
    assert.equal(r2.code, 'DUPLICATE_EVENT', '压缩后重投必须判重')
    assert.equal(f.callCount(), 1, '模型调用零增量')
  } finally {
    cleanup(home)
  }
})

test('重启后重投钉：新 loop 实例（同数据家）对已落账 event.id 照样判重（幂等不靠内存）', async () => {
  const { home } = tempHome()
  try {
    {
      const f = makeLoopFixture(home)
      await f.loop.handleEvent(makeEvent('evt-restart', '重启前的话'))
      assert.equal(f.callCount(), 1)
    }
    {
      const f2 = makeLoopFixture(home)
      const r = await f2.loop.handleEvent(makeEvent('evt-restart', '重启前的话'))
      assert.equal(r.code, 'DUPLICATE_EVENT', '新实例从盘上原始账命中')
      assert.equal(f2.callCount(), 0, '重启后重投不调模型')
    }
  } finally {
    cleanup(home)
  }
})

test('不同 event.id 正常执行钉：去重不误伤新事件（A2 验收反面）', async () => {
  const { home } = tempHome()
  try {
    const f = makeLoopFixture(home)
    await f.loop.handleEvent(makeEvent('evt-a', '第一件'))
    const r2 = await f.loop.handleEvent(makeEvent('evt-b', '第二件'))
    assert.equal(r2.ok !== false, true, '不同 id 照常走循环')
    assert.equal(f.callCount(), 2)
    const sid = f.sessions.sidFor({ channel: 'web', scene: 'private:companion' })
    const h = f.sessions.open(sid)
    assert.equal(h.rows.filter((r) => r.kind === 'user').length, 2, '两轮都落账')
  } finally {
    cleanup(home)
  }
})

test('落账形状钉：user 行携带 event 全身份（判重与追溯的锚）', async () => {
  const { home } = tempHome()
  try {
    const f = makeLoopFixture(home)
    await f.loop.handleEvent(makeEvent('evt-shape', '形状检查'))
    const sid = f.sessions.sidFor({ channel: 'web', scene: 'private:companion' })
    const file = join(home, 'shihai-shell', 'sessions', `${sid}.jsonl`)
    assert.ok(existsSync(file))
    const userRow = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).find((r) => r.kind === 'user')
    assert.equal(userRow.event.id, 'evt-shape')
    assert.equal(userRow.event.channel, 'web')
    assert.equal(userRow.event.scene, 'private:companion')
  } finally {
    cleanup(home)
  }
})
