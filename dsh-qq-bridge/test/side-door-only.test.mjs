/**
 * side-door-only.test.mjs —— 群回合侧门-only 的验证用例（v0.13.0，2026-12-14）
 *
 * 拍板背景（真事故链）：glm 偶发把思考混进正文（turn 256 八条直播、戳事件、mua 事件），
 * 泄漏守卫三补四补仍在打地鼠——猫猫拍板治本：群回复走侧门（显式 send_group_msg 直发），
 * 群回合的正文结算不再直接发送，只记日志；挂起照常消费（等同（沉默）语义——
 * 挂起不重排队，避免侧门补发时双发）。私聊回合不受影响（私聊没有泄漏史）。
 *
 * 「不发」的钉法：测试桥的 onebotHttp 指死端口（ECONNREFUSED 立即回）——真要发的话，
 * deliver 的 void 异步管线会在几百毫秒内落一行「回话发送失败」；侧门模式下被拦的正文
 * 连发送尝试都没有 → 一拍之后仍无「回话发送失败」= 群发送根本没被碰。发送成功才有
 *「已发 →」，同样不许出现。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBridge, DEFAULTS } from '../index.js'

const GID = '222222222'
const UID = '20002'
const MIN = 60 * 1000

/** 标准测试桥：白名单群+私聊、目标会话钉死、指死端口、无 WS。
 *  sideDoor：undefined = 缺省（出厂默认开）；false = 显式关（旧行为回退钉用）。
 *  pendingItems：建桥前预置的盘上挂起（必须在 createBridge 之前落盘）。 */
function makeBridge(t, { sideDoor, pendingItems } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-bridge-sidedoor-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const pendingFile = join(home, 'pending.json')
  if (pendingItems) writePendingDisk(pendingFile, pendingItems)
  const logs = []
  const bridge = createBridge({
    cfg: {
      selfUin: '10001',
      allowGroups: [GID],
      allowUsers: [UID],
      sessionId: 'session-test',
      promptPrefix: '【QQ】',
      // 指死端口：回话发送必然失败（ECONNREFUSED 立即回），绝不真发 QQ 消息
      onebotHttp: 'http://127.0.0.1:9',
      // 留空 = 不连 WS
      onebotWs: '',
      ...(sideDoor !== undefined ? { groupSideDoorOnly: sideDoor } : {})
    },
    log: (s) => logs.push(String(s)),
    sessionController: { prompt: async () => {}, list: async () => ({ items: [] }) },
    homeDir: home,
    pendingFile
  })
  t.after(() => bridge.dispose())
  return { bridge, logs, home, pendingFile }
}

/** 盘上挂起：primed 群挂起（10 分钟前认下——5 分钟回填窗外，走换壳兜底+发送闸兜底）。 */
function primedGroupPending({ key, minutesAgo }) {
  const stamp = Date.now() - minutesAgo * MIN
  return {
    key,
    userId: UID,
    text: `【QQ】群友甲（${UID}）@我（群 ${GID}）说：帮我看看这个`,
    turn: null,
    at: stamp,
    primedAt: stamp,
    boundAt: stamp,
    meta: { chatType: 'group', groupId: GID, requestId: `rpc-${key}` }
  }
}

/** 盘上挂起：等着回的群挂起（没 primed 过——takeWaitingGroup 的取件形状）。 */
function waitingGroupPending({ key }) {
  const stamp = Date.now() - 1 * MIN
  return {
    key,
    userId: UID,
    text: `【QQ】群友甲（${UID}）@我（群 ${GID}）说：群里的提问`,
    turn: null,
    at: stamp,
    meta: { chatType: 'group', groupId: GID, requestId: `rpc-${key}` }
  }
}

function writePendingDisk(pendingFile, items) {
  writeFileSync(pendingFile, JSON.stringify({ savedAt: Date.now(), items }))
}

/** 私聊白名单消息（私聊必递）。 */
function privateMsgEvent({ mid = 'pm-sd-1', text = '帮我看看这个' } = {}) {
  return {
    post_type: 'message',
    message_type: 'private',
    user_id: Number(UID),
    message_id: mid,
    time: Math.floor(Date.now() / 1000),
    sender: { nickname: '同伴' },
    message: [{ type: 'text', data: { text } }]
  }
}

/** 递话后从盘上挂起读回声凭据（rpcId 精认的钥匙）与原文行。 */
function readPendingMeta(pendingFile) {
  const raw = JSON.parse(readFileSync(pendingFile, 'utf8'))
  const item = raw.items[raw.items.length - 1]
  return { requestId: item.meta?.requestId ?? '', text: item.text ?? '' }
}

/** 宿主回显 user/message（prompt 的 requestId 作 source.rpcId）→ [sessionId, event]。 */
function echoEvent(rpcId, text, sessionId = 'session-test') {
  return [
    sessionId,
    {
      type: 'user/message',
      data: {
        source: { rpcId },
        message: { content: [{ type: 'text', text }] }
      }
    }
  ]
}

async function feed(bridge, sessionId, event) {
  await bridge.onSessionEvent({ id: sessionId }, event)
}

/** 喂一轮：assistant 正文步 + turn/end。 */
async function feedTurn(bridge, turn, text) {
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn, message: { content: [{ type: 'text', text }] } } })
  await feed(bridge, 'session-test', { type: 'turn/end', data: { turn, reason: 'complete' } })
}

/** deliver 的发送管线是 void 异步：给死端口 fetch 一拍，让「回话发送失败」（若真发了）落进日志。 */
const tick = (ms = 300) => new Promise((ok) => setTimeout(ok, ms))

function assertNoCrash(logs, why) {
  assert.ok(!logs.some((l) => l.includes('处理会话事件出错')), `会话事件处理不该内部出错（${why}）：\n${logs.join('\n')}`)
}

// ============================================================================
// 钉一（默认开）：群回合正文只拦不发——日志有拦记录+走侧门提示，挂起消费不重排队
// ============================================================================

test('侧门-only 默认开：群正文结算只拦记不发送（连发送尝试都没有），日志有拦记录+若要回话请走侧门，挂起消费不重排队', async (t) => {
  const { bridge, logs } = makeBridge(t, { pendingItems: [primedGroupPending({ key: 'q-sd-g1', minutesAgo: 10 })] })
  // 启动模式行在场（bridge.log 一眼看出当前模式）
  assert.ok(logs.some((l) => l.includes('群回合侧门-only：正文结算不再直发群')), `启动模式行：\n${logs.join('\n')}`)

  await feedTurn(bridge, 77, '@群友甲 收到了，我看下这个文件')

  // 认领与发送闸照旧走完（拦的是发送，不是认领）
  assert.ok(logs.some((l) => l.includes('取挂起（换壳兜底）')), `换壳兜底照常认领：\n${logs.join('\n')}`)
  assert.ok(logs.some((l) => l.includes('发送闸兜底')), '发送闸兜底照常放行（拦的是群出口，不是闸）')
  // 拦记录：正文前 80 字 + 「若要回话请走侧门」
  const blocked = logs.find((l) => l.includes('群回合正文已拦（侧门模式）'))
  assert.ok(blocked, `拦记录必须在：\n${logs.join('\n')}`)
  assert.ok(blocked.includes('@群友甲 收到了，我看下这个文件'), `拦记录带正文（前 80 字）：${blocked}`)
  assert.ok(blocked.includes('若要回话请走侧门'), `拦记录带侧门提示：${blocked}`)
  assert.ok(blocked.includes(`群 ${GID}`), `拦记录点名目标群：${blocked}`)

  await tick()
  // 不发的钉：连发送尝试都没有（死端口下真发必落「回话发送失败」；成功才有「已发 →」）
  assert.ok(!logs.some((l) => l.includes('回话发送失败')), `不许有任何发送尝试：\n${logs.join('\n')}`)
  assert.ok(!logs.some((l) => l.includes('已发 →')), '不许有发送成功痕迹')

  // 挂起照常消费（等同（沉默）语义）：认领时已出队，不重排队（防侧门补发时双发）
  assert.equal(bridge.pendingSize, 0, '挂起已消费（不重排队）')
  assert.ok(!logs.some((l) => l.includes('放回队首')), '不许放回队首（重排队会和侧门补发双发）')
  assertNoCrash(logs, '侧门-only 默认开')
})

// ============================================================================
// 钉二（关掉开关）：行为回退——群正文照发（旧行为钉）
// ============================================================================

test('侧门-only 关闭（groupSideDoorOnly=false）：群正文结算照发（旧行为回退钉），无拦记录', async (t) => {
  const { bridge, logs } = makeBridge(t, {
    sideDoor: false,
    pendingItems: [primedGroupPending({ key: 'q-sd-g2', minutesAgo: 10 })]
  })
  assert.ok(!logs.some((l) => l.includes('群回合侧门-only：')), '关掉后不许报侧门模式行')

  await feedTurn(bridge, 77, '@群友甲 收到了，我看下这个文件')
  assert.ok(!logs.some((l) => l.includes('群回合正文已拦（侧门模式）')), '旧行为下不许出现拦记录')
  assert.ok(logs.some((l) => l.includes('取挂起（换壳兜底）')), '认领照旧')

  await tick()
  assert.ok(
    logs.some((l) => l.includes('回话发送失败') && l.includes(`群 ${GID}`)),
    `发送尝试已发生（死端口失败留痕 = 旧行为的群发送路被走到了）：\n${logs.join('\n')}`
  )
  assert.equal(bridge.pendingSize, 0, '挂起照旧消费')
  assertNoCrash(logs, '侧门-only 关闭回退')
})

// ============================================================================
// 钉三（私聊不受影响）：侧门模式下私聊回合正文照发（私聊没有泄漏史，走老路）
// ============================================================================

test('侧门-only 私聊不受影响：私聊回合正文照常发送（走老路），无群拦记录', async (t) => {
  const { bridge, logs, pendingFile } = makeBridge(t)
  await bridge.handleOnebotEvent(privateMsgEvent())
  const { requestId, text } = readPendingMeta(pendingFile)
  const [sid, ev] = echoEvent(requestId, text)
  await feed(bridge, sid, ev)

  await feedTurn(bridge, 88, '在的，我看看这个文件')
  assert.ok(logs.some((l) => l.includes('取挂起（认领）')), `私聊认领照旧：\n${logs.join('\n')}`)
  assert.ok(!logs.some((l) => l.includes('群回合正文已拦（侧门模式）')), '私聊回合不许被侧门闸碰')

  await tick()
  assert.ok(
    logs.some((l) => l.includes('回话发送失败') && l.includes(UID)),
    `私聊发送尝试已发生（死端口失败留痕 = 私聊老路没被拦）：\n${logs.join('\n')}`
  )
  assert.equal(bridge.pendingSize, 0)
  assertNoCrash(logs, '私聊不受影响')
})

// ============================================================================
// 钉四（串台改道）：私聊轮里攒出的群答复，侧门模式下只拦记不群发；她的话照发私聊
// ============================================================================

test('侧门-only 串台改道：群答复只拦记不群发（挂起已消费不重排队），@ 前的正文照发私聊', async (t) => {
  const { bridge, logs, pendingFile } = makeBridge(t, {
    pendingItems: [waitingGroupPending({ key: 'q-sd-rewire' })]
  })
  // 私聊递话 → 认下（primed）
  await bridge.handleOnebotEvent(privateMsgEvent())
  const { requestId, text } = readPendingMeta(pendingFile)
  const [sid, ev] = echoEvent(requestId, text)
  await feed(bridge, sid, ev)

  // 私聊轮里攒出 @ 群答复 + 给她的正文（v0.9.1 串台改道的现场——@ 气泡前的归她，
  // 第一个 @ 气泡起整段归群，见 privateReplyText/groupReplyText 的切分语义）
  await feedTurn(bridge, 110, '给她的正文在这里\n\n@群友甲 这是给群里的答复')

  const blocked = logs.find((l) => l.includes('串台改道·侧门拦'))
  assert.ok(blocked, `串台改道的侧门拦记录必须在：\n${logs.join('\n')}`)
  assert.ok(blocked.includes(`群 ${GID}`), `拦记录点名目标群：${blocked}`)
  assert.ok(blocked.includes('若要回话请走侧门'), `拦记录带侧门提示：${blocked}`)
  assert.ok(blocked.includes('不重排队'), '拦记录点明挂起已消费不重排队')

  await tick()
  // 群答复没发：不许有对群的发送尝试；她的话照发（死端口失败留痕，目标是她）
  assert.ok(!logs.some((l) => l.includes('回话发送失败') && l.includes(`群 ${GID}`)), '群答复不许有任何发送尝试')
  assert.ok(
    logs.some((l) => l.includes('回话发送失败') && l.includes(UID)),
    `她的正文照走私聊老路（发送尝试留痕）：\n${logs.join('\n')}`
  )
  // 两条挂起（群等待 + 私聊）都被消费，一条都不重排队
  assert.equal(bridge.pendingSize, 0, '群挂起与私聊挂起都照常消费')
  assert.ok(!logs.some((l) => l.includes('放回队首')), '不许放回队首（防双发）')
  assertNoCrash(logs, '串台改道侧门拦')
})

// ============================================================================
// 钉五（出厂方向）：groupSideDoorOnly 出厂默认开——猫猫拍板的方向，不许悄悄翻面
// ============================================================================

test('groupSideDoorOnly 出厂默认开（DEFAULTS）：createBridge 缺省该键也按开算', () => {
  assert.equal(DEFAULTS.groupSideDoorOnly, true, 'DEFAULTS.groupSideDoorOnly 必须是 true（猫猫 2026-12-14 拍板的方向）')
})
