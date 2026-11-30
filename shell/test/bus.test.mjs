/**
 * shell/test/bus.test.mjs —— 总线钉（R6 批 A）：id 幂等去重 / 过滤器 / 失败可见 code / value 交回。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { createBus } from '../bus.mjs'

test('事件 id 幂等去重：同一 id 二投 = duplicate，不进钩子', async () => {
  const bus = createBus()
  let hits = 0
  bus.register({ type: 'message', action: () => hits++ })
  const ev = { v: 1, id: 'qq-1-abc', kind: 'message' }
  const r1 = await bus.publish(ev)
  assert.equal(r1.duplicate, false)
  assert.equal(r1.handled, 1)
  const r2 = await bus.publish(ev)
  assert.equal(r2.duplicate, true, '重复必须留下日志（L243）——这里以 duplicate 标记留痕')
  assert.equal(hits, 1, '钩子只跑一次')
})

test('类型与过滤器：类型不符不接；过滤器 false 跳过；过滤器抛错 = FILTER_THREW（失败可见）', async () => {
  const bus = createBus()
  const seen = []
  bus.register({ type: 'poke', name: 'wrong-type', action: () => seen.push('poke') })
  bus.register({ type: 'message', name: 'filtered', filter: (e) => e.scene === 'solo', action: () => seen.push('solo') })
  bus.register({ type: 'message', name: 'boom-filter', filter: () => { throw new Error('filter 炸了') }, action: () => seen.push('boom') })
  const r = await bus.publish({ v: 1, id: 'e1', kind: 'message', scene: 'group:g1' })
  assert.deepEqual(seen, [])
  assert.ok(r.results.some((x) => x.name === 'boom-filter' && x.code === 'FILTER_THREW'), '失败必留 code（L244）')
  const r2 = await bus.publish({ v: 1, id: 'e2', kind: 'message', scene: 'solo' })
  assert.deepEqual(seen, ['solo'])
  assert.equal(r2.handled, 1)
})

test('钩子抛错 = HOOK_THREW + 不挡别的钩子；动作返回值经 value 交回（同步应答制）', async () => {
  const logs = []
  const bus = createBus({ log: (m) => logs.push(m) })
  bus.register({ type: 'message', name: 'bad', action: () => { throw new Error('炸') } })
  bus.register({ type: 'message', name: 'main', action: (ev) => ({ kind: 'reply', payload: { text: `回:${ev.text}` } }) })
  const r = await bus.publish({ v: 1, id: 'e3', kind: 'message', text: '早' })
  assert.equal(r.handled, 1, '炸掉的钩子不算 handled')
  const main = r.results.find((x) => x.name === 'main')
  assert.equal(main.ok, true)
  assert.equal(main.value.payload.text, '回:早')
  assert.ok(logs.some((l) => l.includes('炸')), '失败出声')
})

test('register/off：注销后不再接；缺类型/非函数 action 拒注册', async () => {
  const bus = createBus()
  let hits = 0
  const off = bus.register({ type: 'message', action: () => hits++ })
  assert.throws(() => bus.register({ action: () => {} }), /事件类型缺/)
  assert.throws(() => bus.register({ type: 'x', action: 42 }), /不是函数/)
  off()
  await bus.publish({ v: 1, id: 'e4', kind: 'message' })
  assert.equal(hits, 0)
  assert.equal(bus.snapshot().hooks.length, 0)
  assert.equal(bus.snapshot().dedupeCap, 10000, '去重环有界')
})
