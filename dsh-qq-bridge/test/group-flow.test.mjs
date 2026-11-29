import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBridge, makeSeenFile } from '../index.js'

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

// R2（R1B-10，2026-11-29）：群日志已挪到查重之后 —— 协议端重发/双实例重放同一条
// message_id 时，「群 · 用户：原文」只打一遍（第二遍只有「重复事件跳过」）。
test('R1B-10：重复群事件（同 message_id）群日志只打一遍', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-bridge-flow-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const logs = []
  const bridge = createBridge({
    cfg: { selfUin: '10001', allowGroups: ['222222222'], groupFlow: true, sessionId: 'session-test', promptPrefix: '【QQ】' },
    log: (s) => { logs.push(String(s)) },
    sessionController: { prompt: async () => {}, list: async () => ({ items: [] }) },
    // 查重要用真的 seen 文件（createBridge 默认桩恒 false，查重永不触发）
    seenRecently: makeSeenFile(home),
    homeDir: home,
    pendingFile: join(home, 'pending.json')
  })
  t.after(() => bridge.dispose())
  const ev = groupEvent({ text: '重复的那句' })
  await bridge.handleOnebotEvent(ev)
  await bridge.handleOnebotEvent(ev) // 协议端重发：同一条事件原样再来一次
  const groupLogs = logs.filter((s) => s.includes('群 222222222 · 20002：重复的那句'))
  assert.equal(groupLogs.length, 1)
  assert.equal(logs.filter((s) => s.includes('重复事件跳过')).length, 1)
})

// R2（R1B-11，2026-11-29）：结算失败留证钉 —— prompt 失败 / targetSessionId 为 null 两条路
// 都要把窗内容落 flow-failed-<ts>.json 到桥 home，日志点名路径（不重试，防风暴）。
// 无目标会话分支在单实例内端到端不可达（话题窗只在 @ 递话/群回话成功后开，那时 targetSid
// 必已置位），属防御分支；留证本体（dumpFailedFlow）由下面 prompt 失败钉直接盖住，
// 这里再补一条「无窗结算不误报」的守卫。
test('R1B-11：prompt 失败时窗内容落 flow-failed-<ts>.json 留证（原因入档）', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-bridge-flow-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const logs = []
  let failPrompt = false
  const bridge = createBridge({
    cfg: { selfUin: '10001', allowGroups: ['222222222'], groupFlow: true, sessionId: 'session-test', promptPrefix: '【QQ】' },
    log: (s) => { logs.push(String(s)) },
    sessionController: { prompt: async () => { if (failPrompt) throw new Error('boom') }, list: async () => ({ items: [] }) },
    // @ 递话失败会走 seenRecently.unsee —— 给一个带 unsee 的桩（真实 makeSeenFile 有此方法）
    seenRecently: Object.assign(() => false, { unsee: () => {} }),
    homeDir: home,
    pendingFile: join(home, 'pending.json')
  })
  t.after(() => bridge.dispose())
  await bridge.handleOnebotEvent(groupEvent({ text: '开窗', atMe: true })) // 递话成功 → 开窗
  await bridge.handleOnebotEvent(groupEvent({ text: '窗内闲聊' }))
  assert.equal(readdirSync(home).filter((f) => f.startsWith('flow-failed-')).length, 0)
  failPrompt = true
  bridge.flushExpiredFlows(Date.now() + 9 * 60 * 1000)
  await new Promise((resolve) => setTimeout(resolve, 30))
  const failed = readdirSync(home).filter((f) => f.startsWith('flow-failed-') && f.endsWith('.json'))
  assert.equal(failed.length, 1)
  const payload = JSON.parse(readFileSync(join(home, failed[0]), 'utf8'))
  assert.equal(payload.groupId, '222222222')
  assert.equal(payload.reason, 'boom')
  assert.equal(payload.entries.length, 1)
  assert.match(payload.entries[0].text, /窗内闲聊/)
  assert.ok(logs.some((s) => s.includes('群流结算失败留证') && s.includes('flow-failed-')))
})

test('R1B-11：无窗时结算不误报（不写 flow-failed 文件）', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-bridge-flow-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const bridge = createBridge({
    cfg: { selfUin: '10001', allowGroups: ['222222222'], groupFlow: true, sessionId: 'session-test', promptPrefix: '【QQ】' },
    log: () => {},
    sessionController: { prompt: async () => {}, list: async () => ({ items: [] }) },
    seenRecently: Object.assign(() => false, { unsee: () => {} }),
    homeDir: home,
    pendingFile: join(home, 'pending.json')
  })
  t.after(() => bridge.dispose())
  bridge.flushExpiredFlows(Date.now() + 9 * 60 * 1000)
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(readdirSync(home).filter((f) => f.startsWith('flow-failed-')).length, 0)
})
