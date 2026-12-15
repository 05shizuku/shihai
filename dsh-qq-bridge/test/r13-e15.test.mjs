/**
 * r13-e15.test.mjs —— R13-E15 三组测试缺口补钉（2026-12-15，路 A 审查 top3 剩余）：
 *
 * 1. 去重护栏「活着」钉：tool-sent.json 同目标同文 120s 内 → deliver 拦 + dedup-skipped
 *    留证 + 内容比对反向（不同内容放行）。护栏 v4 曾自 v0.12.2 起静默死 12 天
 *   （ReferenceError 被 catch 吞、零测试覆盖——9948b4f 复活时的审查结论「再死一次依旧
 *    无人知」由本钉终结）。
 * 2. 群流 DSH 挂起生命周期：盘上预置 groupFlow 挂起 → echo 认领 → turn/end → 侧门闸拦
 *    → 挂起消费不复活（看门狗 20h 误报的藏身缝：群流件被消费后 primedWaiting 归 0）。
 * 3. shell 运行时闸端到端 + 坏值按开算：transport=shell 的群 @ 递话成功后，壳回的群回话
 *    被侧门闸拦（send_group_msg 零次）；groupSideDoorOnly='false'（字符串坏值）按开算。
 *
 * 夹具照抄 side-door-only.test.mjs（已绿基座）：死端口钉法（ECONNREFUSED 立即回）、
 * 盘上预置挂起、readPendingMeta 读回 requestId+包裹原文喂 echo（原文全等认领两路全咬）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBridge, DEFAULTS } from '../index.js'

const GID = '222222222'
const UID = '20002'
const MIN = 60 * 1000

function makeBridge(t, { sideDoor, pendingItems, transport, shellUrl } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-bridge-e15-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const pendingFile = join(home, 'pending.json')
  if (pendingItems) writePendingDisk(pendingFile, pendingItems)
  const logs = []
  const cfg = {
    selfUin: '10001',
    allowGroups: [GID],
    allowUsers: [UID],
    sessionId: 'session-test',
    promptPrefix: '【QQ】',
    onebotHttp: 'http://127.0.0.1:9',
    onebotWs: '',
    ...(transport ? { transport, shellUrl } : {}),
    ...(sideDoor !== undefined ? { groupSideDoorOnly: sideDoor } : {}),
  }
  const bridge = createBridge({
    cfg,
    log: (s) => logs.push(String(s)),
    sessionController: { prompt: async () => {}, list: async () => ({ items: [] }) },
    homeDir: home,
    pendingFile,
  })
  t.after(() => bridge.dispose())
  return { bridge, logs, home, pendingFile }
}

function writePendingDisk(pendingFile, items) {
  writeFileSync(pendingFile, JSON.stringify({ savedAt: Date.now(), items }))
}

function readPendingMeta(pendingFile) {
  const raw = JSON.parse(readFileSync(pendingFile, 'utf8'))
  const item = raw.items[raw.items.length - 1]
  return { requestId: item.meta?.requestId ?? '', text: item.text ?? '', key: item.key ?? '' }
}

function echoEvent(rpcId, text, sessionId = 'session-test') {
  return [
    sessionId,
    { type: 'user/message', data: { source: { rpcId }, message: { content: [{ type: 'text', text }] } } },
  ]
}

async function feed(bridge, sessionId, event) {
  await bridge.onSessionEvent({ id: sessionId }, event)
}

async function feedTurn(bridge, turn, text) {
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn, message: { content: [{ type: 'text', text }] } } })
  await feed(bridge, 'session-test', { type: 'turn/end', data: { turn, reason: 'complete' } })
}

const tick = (ms = 300) => new Promise((ok) => setTimeout(ok, ms))

function privateMsgEvent({ mid = 'pm-e15-1', text = '帮我看看这个' } = {}) {
  return {
    post_type: 'message', message_type: 'private', message_id: mid, user_id: UID,
    sender: { nickname: '维护者' }, message: [{ type: 'text', data: { text } }], raw_message: text,
  }
}

// ─────────────────────── 钉组 1：去重护栏活着 ───────────────────────

test('护栏活着（正向）：tool-sent 同目标同文 120s 内 → deliver 拦 + dedup-skipped 留证', async (t) => {
  const { bridge, logs, home, pendingFile } = makeBridge(t)
  // 第一轮：私聊递话 → 认领 → 回话发送（死端口失败留痕 = 路走过）
  await bridge.handleOnebotEvent(privateMsgEvent())
  const first = readPendingMeta(pendingFile)
  const [sid1, ev1] = echoEvent(first.requestId, first.text)
  await feed(bridge, sid1, ev1)
  await feedTurn(bridge, 88, '在的，我看看这个')
  await tick()
  assert.ok(logs.some((l) => l.includes('取挂起')), '第一轮认领在场')
  assert.ok(logs.some((l) => l.includes('回话发送失败')), '第一轮发送尝试发生（死端口失败留痕=路走过）')
  // 侧门刚发过同文（tool-sent.json = 护栏输入；target/text 对齐第一轮挂起）
  writeFileSync(join(home, 'tool-sent.json'), JSON.stringify({
    at: Date.now(), target: `private:${UID}`, text: '在的，我看看这个', sid: 'session-test',
  }))
  // 第二轮同文：再递一条 → 认领 → deliver → 护栏拦（同目标同文 120s 内）
  await bridge.handleOnebotEvent(privateMsgEvent({ mid: 'pm-e15-2', text: '再看看' }))
  const second = readPendingMeta(pendingFile)
  const [sid2, ev2] = echoEvent(second.requestId, second.text)
  await feed(bridge, sid2, ev2)
  await feedTurn(bridge, 89, '在的，我看看这个')
  assert.ok(logs.some((l) => l.includes('去重v4')), '护栏日志在场（护栏活着——9948b4f 复活后的存在性证明）')
  assert.ok(existsSync(join(home, 'dedup-skipped.jsonl')), '留证账 dedup-skipped.jsonl 落盘')
})

test('护栏活着（反向）：内容不同 → 放行（内容比对没死，不误拦）', async (t) => {
  const { bridge, logs, home, pendingFile } = makeBridge(t)
  // 侧门刚发过「晚安」（tool-sent 预置）
  writeFileSync(join(home, 'tool-sent.json'), JSON.stringify({
    at: Date.now(), target: `private:${UID}`, text: '晚安', sid: 'session-test',
  }))
  // 私聊递话（内容不同）→ 认领 → deliver → 放行（比对活着）
  await bridge.handleOnebotEvent(privateMsgEvent())
  const first = readPendingMeta(pendingFile)
  const [sid1, ev1] = echoEvent(first.requestId, first.text)
  await feed(bridge, sid1, ev1)
  await feedTurn(bridge, 90, '这个和侧门发的不一样')
  await tick()
  assert.ok(!logs.some((l) => l.includes('去重v4')), '同窗异文不误拦')
  assert.ok(logs.some((l) => l.includes('回话发送失败')), '内容不同 → 放行发送（比对活着）')
})

// ─────────────────────── 钉组 2：群流 DSH 挂起生命周期 ───────────────────────

test('群流生命周期：groupFlow 挂起 → echo 认领 → turn/end 侧门拦 → 挂起消费不复活（看门狗误报缝锁死）', async (t) => {
  const { bridge, logs, home, pendingFile } = makeBridge(t, {
    pendingItems: [{
      key: 'q-e15-flow',
      userId: UID,
      text: '【QQ】[群流·仅供知悉|群 222222222] 窗内 2 条（非 @，合并递入；看见不等于要回应）：\n- 路人: （窗内闲聊）',
      turn: null,
      at: Date.now() - 1 * MIN,
      primedAt: Date.now() - 1 * MIN,
      boundAt: Date.now() - 1 * MIN,
      meta: { chatType: 'group', groupId: GID, groupFlow: true, requestId: 'qqgf-e15' },
    }],
  })
  // 群流件认领：echo（盘上 meta.requestId）→ 精认
  const first = readPendingMeta(pendingFile)
  const [sid1, ev1] = echoEvent(first.requestId, first.text)
  await feed(bridge, sid1, ev1)
  // assistant 攒（沉默）+ turn/end → 侧门闸拦、挂起消费
  await feedTurn(bridge, 77, '（沉默）')
  assert.ok(logs.some((l) => l.includes('取挂起')), '群流件被认领')
  // 消费不复活：重放 turn/end 零取挂起（primedWaiting 归 0，看门狗误报缝锁死）
  const takeCount = logs.filter((l) => l.includes('取挂起')).length
  await feedTurn(bridge, 78, '（沉默）')
  assert.equal(logs.filter((l) => l.includes('取挂起')).length, takeCount, '重放零取挂起（消费不复活）')
  // 断言 primedWaiting 语义：pendingSize 归 0（挂起已消费）
  assert.equal(bridge.pendingSize, 0, '挂起已消费（群流件生命周期闭环）')
})

// ─────────────────────── 钉组 3：shell 运行时闸 + 坏值按开算 ───────────────────────

function doubleDutyMock(t, replyPayload) {
  const hits = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', async () => {
      hits.push({ path: req.url, body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(replyPayload))
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      t.after(() => server.close())
      resolve({ server, hits, url: `http://127.0.0.1:${server.address().port}` })
    })
  })
}

test('shell 运行时闸：群 @ 递话走壳成功后，壳回的群回话被侧门闸拦（send_group_msg 零次）', async (t) => {
  const { server, hits, url } = await doubleDutyMock(t, {
    v: 1, kind: 'reply', ok: true, at: Date.now(), scene: `group:${GID}`, payload: { text: '群里才有的答案' }, originRefs: [],
  })
  const { bridge, logs, home, pendingFile } = makeBridge(t, {
    transport: 'shell', shellUrl: url, sideDoor: true,
  })
  await bridge.handleOnebotEvent({
    post_type: 'message', message_type: 'group', group_id: Number(GID), user_id: 30001,
    message: '[CQ:at,qq=10001] shell 模式问我', raw_message: '[CQ:at,qq=10001] shell 模式问我',
    message_id: 99001, self_id: 10001, sender: { nickname: '群友甲' },
  })
  await tick()
  assert.ok(logs.some((m) => m.includes('侧门')), '群回话被侧门闸拦（日志在场）')
  assert.ok(!hits.some((x) => x.path === '/send_group_msg'), 'send_group_msg 零次（群出口焊死）')
})

test('坏值按开算：groupSideDoorOnly 字符串 "false" ≠ false → 闸照拦（复审运行时钉）', async (t) => {
  const { server, hits, url } = await doubleDutyMock(t, {
    v: 1, kind: 'reply', ok: true, at: Date.now(), scene: `group:${GID}`, payload: { text: '嗯' }, originRefs: [],
  })
  const { bridge, logs, home, pendingFile } = makeBridge(t, {
    transport: 'shell', shellUrl: url,
    groupSideDoorOnly: 'false', // 字符串坏值（手改 config.json 形）—— !== false → 按开算
  })
  await bridge.handleOnebotEvent({
    post_type: 'message', message_type: 'group', group_id: Number(GID), user_id: 30001,
    message: '[CQ:at,qq=10001] 坏值场', raw_message: '[CQ:at,qq=10001] 坏值场',
    message_id: 99101, self_id: 10001, sender: { nickname: '群友甲' },
  })
  await tick()
  assert.ok(logs.some((m) => m.includes('侧门')), '坏值按开算：闸照拦（fail-safe 方向）')
  assert.ok(!hits.some((x) => x.path === '/send_group_msg'), '坏值下群发送零次')
})

test('sweepExpiredPendings：过保留期(24h)挂起被心跳方法清掉并出声（R13-E12 修正的现场钉）', async (t) => {
  const { bridge, logs, home, pendingFile } = makeBridge(t, {
    pendingItems: [{
      key: 'q-e15-expired',
      userId: '10002',
      text: '【QQ】同伴（10002）说：早',
      turn: null,
      at: Date.now() - 25 * 60 * 60 * 1000, // 25h 前——超 24h 保留期
      primedAt: Date.now() - 25 * 60 * 60 * 1000,
      meta: { chatType: 'private', requestId: 'rpc-e15-exp' },
    }],
  })
  assert.equal(bridge.pendingSize, 1, '预置挂起在场')
  const swept = bridge.sweepExpiredPendings()
  assert.equal(swept, 1, '清扫数=1')
  assert.equal(bridge.pendingSize, 0, '过保留期挂起被清')
  assert.ok(logs.some((m) => m.includes('挂起超保留期被心跳清扫')), '清扫出声')
  // 未到期挂起不动（对拍）
  writeFileSync(join(home, 'pending.json'), JSON.stringify({ savedAt: Date.now(), items: [{
    key: 'q-e15-fresh', userId: '10002', text: '【QQ】同伴（10002）说：还在期', turn: null,
    at: Date.now(), meta: { chatType: 'private' },
  }] }))
  const fresh = bridge.sweepExpiredPendings()
  assert.equal(fresh, 0, '未到期不清')
})
