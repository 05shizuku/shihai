import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PendingReplies } from '../lib/bridge.js'
import { createBridge } from '../index.js'

// ============================================================================
// 2026-12-25 两个「没结」的老问题回归钉：
//   ① r_eq8o5i1mvive1 群挂起认领精度（2026-11-24）：两个群同时 @ 排队时，回话按
//      先来后到认领，可能发进先认领到的群而不是本轮实际来自的群。
//      修：群递话成功记 lastGroupDelivery；被认领过又放回的旧挂起（revived）不再
//      抢走下一转——下一转优先认最近那次群递话的挂起；换壳兜底按 @ 对象/群号优先。
//   ② r_1bgcy5g148lf1b（2026-12-12）模型切换/重启后结算哑火、认领没落盘：
//      修：assistant 首步的资格认领写进挂起本体并落盘（turn/turnClaimed/turnEpoch），
//      重启后 turn/end 的 takeReply(turn) 原路接回；上一代落盘的认领视同重启回填放行。
// ============================================================================

const GID_A = '781084960'
const GID_B = '615628177'

function makeBridge(t, { home, logs, groupSideDoorOnly = true } = {}) {
  const h = home ?? mkdtempSync(join(tmpdir(), 'dsh-bridge-claim-'))
  if (!home) t.after(() => rmSync(h, { recursive: true, force: true }))
  const pendingFile = join(h, 'pending.json')
  const l = logs ?? []
  const prompts = []
  const bridge = createBridge({
    cfg: {
      selfUin: '10001',
      allowUsers: ['2316650553'],
      allowGroups: [GID_A, GID_B],
      sessionId: 'session-test',
      promptPrefix: '【QQ】',
      groupSideDoorOnly,
      // 指死端口：回话发送必然失败（ECONNREFUSED 立即回），绝不真发 QQ 消息
      onebotHttp: 'http://127.0.0.1:9',
      onebotWs: ''
    },
    log: (s) => l.push(String(s)),
    sessionController: {
      prompt: async (req) => { prompts.push(req); return { accepted: true } },
      list: async () => ({ items: [] })
    },
    homeDir: h,
    pendingFile
  })
  t.after(() => bridge.dispose())
  return { bridge, logs: l, home: h, pendingFile, prompts }
}

function groupAtEvent(gid, uid, nick, text, mid) {
  return {
    post_type: 'message',
    message_type: 'group',
    group_id: Number(gid),
    user_id: Number(uid),
    message_id: mid,
    time: Math.floor(Date.now() / 1000),
    sender: { nickname: nick },
    message: [{ type: 'at', data: { qq: '10001' } }, { type: 'text', data: { text: ` ${text}` } }]
  }
}

async function feed(bridge, event) {
  await bridge.onSessionEvent({ id: 'session-test' }, event)
}

async function echo(bridge, rpcId, text) {
  await feed(bridge, {
    type: 'user/message',
    data: { source: { rpcId }, message: { content: [{ type: 'text', text }] } }
  })
}

test('群挂起认领精度：两群同喊「复活吧」，A 转只有工具步放回后，B 转的回话落在 B 群（不再被旧群贪走）', async (t) => {
  const { bridge, logs, prompts } = makeBridge(t, { groupSideDoorOnly: false })

  // 两个群同时 @ 我（同一句「复活吧」）——两次递话都成功
  await bridge.handleOnebotEvent(groupAtEvent(GID_A, 111001, '甲', '复活吧', 'gm-a-1'))
  await bridge.handleOnebotEvent(groupAtEvent(GID_B, 2316650553, '猫猫', '复活吧', 'gm-b-1'))
  assert.equal(prompts.length, 2, '两次群 @ 都该递进会话')
  // 宿主回显（rpcId 精认，当晚形状 turn=null）——资格队按回声顺序 [A, B]
  await echo(bridge, prompts[0].requestId, prompts[0].content[0].text)
  await echo(bridge, prompts[1].requestId, prompts[1].content[0].text)
  assert.ok(logs.filter((l) => l.includes('认下我们的递话（rpcId 精认')).length === 2, `两条回声都该认下：\n${logs.join('\n')}`)

  // 第一转（A 的话）：只有工具步，没人话 → turn/end 把 A 放回队首（revived）
  await feed(bridge, { type: 'assistant/message', data: { turn: 201, message: { content: [{ type: 'tool-call', name: 'recall' }] } } })
  await feed(bridge, { type: 'turn/end', data: { turn: 201, reason: 'complete' } })
  assert.ok(logs.some((l) => l.includes('挂起放回队首')), 'A 转 tool-only 应把挂起放回队首')
  assert.equal(bridge.pendingSize, 2, '放回后两条都还在队里')

  // 第二转（B 的话）：正文是回给 B 群猫猫的 @ —— 应认 B 的挂起
  await feed(bridge, { type: 'assistant/message', data: { turn: 202, message: { content: [{ type: 'text', text: '@猫猫 我在～' }] } } })
  await feed(bridge, { type: 'turn/end', data: { turn: 202, reason: 'complete' } })
  await new Promise((r) => setTimeout(r, 80)) // deliver 的发送管线是异步的（气泡之间还隔 250ms）

  assert.ok(logs.some((l) => l.includes(`取挂起（认领）：chatType=群 对象=${GID_B}`)), `第二转该认 B 群挂起，实际：\n${logs.filter((l) => l.includes('取挂起')).join('\n')}`)
  assert.ok(logs.some((l) => l.includes(`→ 群 ${GID_B}`)), `回话该发往 B 群，实际：\n${logs.filter((l) => l.includes('回话') || l.includes('发送')).join('\n')}`)
  assert.ok(!logs.some((l) => l.includes(`→ 群 ${GID_A}`)), '回话不该发往 A 群（旧算法会发错这里）')
  assert.equal(bridge.pendingSize, 1, 'A 的挂起原样留着（等它真正的回话轮/侧门），没被吞')
})

test('群挂起认领精度：takeLatestPrimedOf 的 prefer 只加优先不改窗口（@ 对象/群号命中者优先，没命中照旧取最新）', () => {
  const now = Date.now()
  const p = new PendingReplies({
    initial: [
      { key: 'q-1-1', userId: '1', text: '【QQ】甲（111001）@我（群 781084960）说：复活吧', at: now - 60000, boundAt: now - 60000, primedAt: now - 60000, meta: { chatType: 'group', groupId: GID_A } },
      { key: 'q-1-2', userId: '2', text: '【QQ】猫猫（2316650553）@我（群 615628177）说：复活吧', at: now - 30000, boundAt: now - 30000, primedAt: now - 30000, meta: { chatType: 'group', groupId: GID_B } }
    ]
  })
  const byNick = p.takeLatestPrimedOf('group', now, 15 * 60 * 1000, { nickname: '甲' })
  assert.equal(byNick?.key, 'q-1-1', '@ 的对象是甲 → 认甲那条（哪怕它更旧）')
  const rest = p.takeLatestPrimedOf('group', now, 15 * 60 * 1000, { nickname: '查无此人' })
  assert.equal(rest?.key, 'q-1-2', '没命中优先条件 → 照旧取最新（旧行为不变）')
})

test('模型切换/重启结算：资格认领落盘，重启后 turn/end 仍按 turn 取回并送达（不再「回话没接上」）', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const T0 = 1798500000000
  t.mock.timers.setTime(T0)
  const home = mkdtempSync(join(tmpdir(), 'dsh-bridge-claim-restart-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const { bridge: b1, prompts } = makeBridge(t, { home })

  // 群 @ 递话 + 回声认下（rpcId 精认）→ 第一转 assistant 首步认领并落盘（turn 301）
  await b1.handleOnebotEvent(groupAtEvent(GID_A, 111001, '甲', '在吗', 'gm-r-1'))
  await echo(b1, prompts[0].requestId, prompts[0].content[0].text)
  await feed(b1, { type: 'assistant/message', data: { turn: 301, message: { content: [{ type: 'tool-call', name: 'recall' }] } } })
  const disk = JSON.parse(readFileSync(join(home, 'pending.json'), 'utf8'))
  const saved = disk.items.find((it) => it.meta?.groupId === GID_A)
  assert.equal(saved?.turn, 301, '认领该落盘：pending.json 里 turn=301')
  assert.equal(saved?.turnClaimed, true, 'turnClaimed 标记在场（区分回声精认）')
  assert.ok(saved?.turnEpoch, 'turnEpoch 在场（区分哪一代桥认领的）')
  b1.dispose()

  // 20 分钟后（超 5 分钟重启回填窗、也超群 15 分钟换壳兜底窗——旧代码这里只剩「回话没接上」）
  t.mock.timers.setTime(T0 + 20 * 60 * 1000)
  const { bridge: b2, logs } = makeBridge(t, { home })
  // 重启后同一转继续吐正文，再收尾
  await feed(b2, { type: 'assistant/message', data: { turn: 301, message: { content: [{ type: 'text', text: '@甲 在的～' }] } } })
  assert.equal(b2.pendingSize, 1, 'assistant 首步不该再抢别的挂起（这转盘上已有认领）')
  await feed(b2, { type: 'turn/end', data: { turn: 301, reason: 'complete' } })
  await new Promise((r) => setTimeout(r, 80)) // deliver 管线异步

  assert.ok(logs.some((l) => l.includes(`取挂起（认领）：chatType=群 对象=${GID_A}`)), `重启后该按落盘 turn 取回挂起：\n${logs.join('\n')}`)
  assert.ok(!logs.some((l) => l.includes('回话没接上')), '旧代码这里报「回话没接上」，回话静默丢')
  assert.ok(logs.some((l) => l.includes(`→ 群 ${GID_A}`)), '回话该送达（死端口下记发送失败也算走到了发送）')
  assert.equal(b2.pendingSize, 0, '挂起被消费')
})

test('PendingReplies 契约：claimTurn 落盘/revive 清 turn/hasTurnClaim', () => {
  const p = new PendingReplies({ initial: [{ key: 'q-2-1', userId: '1', text: 'x', at: Date.now(), meta: {} }] })
  assert.equal(p.hasTurnClaim(5), false)
  assert.equal(p.claimTurn('q-2-1', 5, 'e1'), true)
  assert.equal(p.hasTurnClaim(5), true)
  const e = p.entries()[0]
  assert.equal(e.turn, 5)
  assert.equal(e.turnClaimed, true)
  assert.equal(e.turnEpoch, 'e1')
  const got = p.takeReply(5)
  assert.equal(got?.key, 'q-2-1')
  assert.equal(got?.turnClaimed, true)
  // 放回：turn 清空（下一转才认得到）
  assert.equal(p.revive(got), true)
  assert.equal(p.entries()[0].turn, null)
  assert.equal(p.entries()[0].turnClaimed, false)
  assert.equal(p.hasTurnClaim(5), false)
})
