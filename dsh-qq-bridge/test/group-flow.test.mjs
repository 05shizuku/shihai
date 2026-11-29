import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBridge } from '../index.js'

// R1（R1B-12，2026-11-29）：夹具脱敏 —— 原 userId/群号/管理员号为真形 QQ 号、昵称为真昵称，
// 仓库公开违反说明书 §十二；统一换 10001/20002/222222222/「群友甲」占位（断言不依赖这些值）。
function groupEvent({ text, atMe = false, userId = '20002', nickname = '群友甲', groupId = '222222222' }) {
  const message = []
  if (atMe) message.push({ type: 'at', data: { qq: '10001' } })
  message.push({ type: 'text', data: { text } })
  return {
    post_type: 'message',
    message_type: 'group',
    sub_type: 'normal',
    group_id: Number(groupId),
    user_id: Number(userId),
    sender: { nickname },
    message_id: `m${Math.random().toString(36).slice(2, 8)}`,
    time: Math.floor(Date.now() / 1000),
    self_id: 10001,
    message
  }
}

function makeBridge(t, { groupFlow }) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-bridge-flow-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const prompts = []
  const bridge = createBridge({
    cfg: { selfUin: '10001', allowGroups: ['222222222'], groupFlow, sessionId: 'session-test', promptPrefix: '【QQ】' },
    log: () => {},
    sessionController: { prompt: async (req) => { prompts.push(req) }, list: async () => ({ items: [] }) },
    homeDir: home,
    pendingFile: join(home, 'pending.json')
  })
  t.after(() => bridge.dispose())
  return { bridge, prompts }
}

test('groupFlow 开：@ 递话开窗，窗内非 @ 消息不唤醒，过期结算合并为一轮群流', async (t) => {
  const { bridge, prompts } = makeBridge(t, { groupFlow: true })
  await bridge.handleOnebotEvent(groupEvent({ text: '叫我一声', atMe: true }))
  assert.equal(prompts.length, 1)
  await bridge.handleOnebotEvent(groupEvent({ text: '忘了 @ 的第一句' }))
  await bridge.handleOnebotEvent(groupEvent({ text: '忘了 @ 的第二句' }))
  assert.equal(prompts.length, 1)
  bridge.flushExpiredFlows(Date.now() + 9 * 60 * 1000)
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(prompts.length, 2)
  const flow = prompts[1].content[0].text
  assert.match(flow, /群流·仅供知悉/)
  assert.match(flow, /忘了 @ 的第一句/)
  assert.match(flow, /忘了 @ 的第二句/)
})

test('groupFlow 关：非 @ 消息一律不递（现状不破坏）', async (t) => {
  const { bridge, prompts } = makeBridge(t, { groupFlow: false })
  await bridge.handleOnebotEvent(groupEvent({ text: '叫一声', atMe: true }))
  assert.equal(prompts.length, 1)
  await bridge.handleOnebotEvent(groupEvent({ text: '没 @ 的闲聊' }))
  bridge.flushExpiredFlows(Date.now() + 9 * 60 * 1000)
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(prompts.length, 1)
})

test('窗缓存上限 20 条：第 21 条起丢弃最早的', async (t) => {
  const { bridge, prompts } = makeBridge(t, { groupFlow: true })
  await bridge.handleOnebotEvent(groupEvent({ text: '开窗', atMe: true }))
  for (let i = 1; i <= 25; i++) {
    await bridge.handleOnebotEvent(groupEvent({ text: `闲聊第 ${i} 句` }))
  }
  bridge.flushExpiredFlows(Date.now() + 9 * 60 * 1000)
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(prompts.length, 2)
  const flow = prompts[1].content[0].text
  assert.match(flow, /闲聊第 20 句/)
  assert.doesNotMatch(flow, /闲聊第 1 句/)
})
