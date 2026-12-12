/**
 * settlement-replay.test.mjs —— 结算五连修的验证用例（根因报告 report-settlement-gap.md · 2026-12-12）
 *
 * 当晚（2026-12-11 17:25 → 12-12 02:16 UTC）时间线：
 *   群 781084960 唤醒词命中 → 递话（rpcId 精认 turn=未知）→ assistant turn=106 tool-only
 *   （攒的正文=0 段）→ 「这轮没有人话，挂起放回队首等下一个转」→ 宿主模型切换打断回合链，
 *   9 小时零会话事件（turn 号 106→110 空洞 4 个）→ turn=110 四条认领路全空 →
 *   「回话没接上……6 条已认下却没人领（话会静默丢）」——挂起滞留 9 小时、桥零感知零告警。
 *
 * 五条修复（commit 0b5119d ① / a800a44 ② / 594eff6 ③ / e210909 ④⑤）：
 *   ①挂起滞留看门狗：30 分钟阈值，ERROR 日志 + warnOps 私聊告警（纯函数 lib/heartbeat.js stallAlertInfo）
 *   ②takeOwed 丢弃 stale 回话资格时补日志（丢的哪条、认下多久、挂起本体还在）
 *   ③「已认下却没人领」分支升 ERROR 并附滞留 key+滞留时长清单
 *   ④换壳兜底窗可配（fallbackWindowMinutes，默认 3 行为不变；放宽须三关：本轮有正文／
 *     私聊侧未被认下的挂起恰唯一／显式配大——挂起本体过期照旧不领，绝不翻旧账）
 *   ⑤assistant/message 缺 data.turn 补日志 + sid 比较归一化（剥花括号+小写再比）
 *
 * 手动喂入口：createBridge(...).onSessionEvent（index.js 2464 一带；根因报告写 2383-2384，
 * 五连修落码后行号顺移）。时间快进用 node:test 的 mock Date——桥内所有 Date.now 都走假钟，
 * 精确到毫秒可断言（9 小时空窗 = tick(9*3600*1000)）；不 mock setTimeout（createBridge
 * 测试路径不起任何定时器，deliver 的 250ms 气泡间隔走真钟，void 不等待）。
 *
 * 发送安全：onebotHttp 指死端口（ECONNREFUSED 立即回）、onebotWs 留空（不连 WS）——
 * 绝不真发 QQ 消息；发送失败只落「回话发送失败」日志，不影响认领/结算断言。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBridge, apply } from '../index.js'
import { stallAlertInfo } from '../lib/heartbeat.js'

const GID = '222222222'
const UID = '20002'
// 当晚起点：2026-12-11T17:25:00Z（唤醒词命中那一刻）
const T0 = Date.UTC(2026, 11, 11, 17, 25, 0)
const HOUR = 60 * 60 * 1000
const MIN = 60 * 1000

/** 标准测试桥：白名单群+私聊、目标会话钉死、指死端口、无 WS。
 *  pendingItems：建桥前预置的盘上挂起（重启回填现场的种子——必须在 createBridge 之前落盘）。 */
function makeBridge(t, { fallbackWindowMinutes, pendingItems } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-bridge-replay-'))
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
      wakeWords: ['Amikar'],
      ...(fallbackWindowMinutes !== undefined ? { fallbackWindowMinutes } : {}),
      // 指死端口：回话发送必然失败（ECONNREFUSED 立即回），绝不真发 QQ 消息
      onebotHttp: 'http://127.0.0.1:9',
      // 留空 = 不连 WS（OnebotClient.connect 对空 wsUrl 直接 return）
      onebotWs: ''
    },
    log: (s) => logs.push(String(s)),
    sessionController: { prompt: async () => {}, list: async () => ({ items: [] }) },
    homeDir: home,
    pendingFile
  })
  t.after(() => bridge.dispose())
  return { bridge, logs, home, pendingFile }
}

/** 群唤醒词消息（未 @，命中唤醒词 → 立即递话）——当晚 17:25:49 的形状。 */
function wakeGroupEvent({ mid = 'gm-replay-1', text = '所以amikar现在说话就是不过大脑是吗' } = {}) {
  return {
    post_type: 'message',
    message_type: 'group',
    group_id: Number(GID),
    user_id: Number(UID),
    message_id: mid,
    time: Math.floor(Date.now() / 1000),
    sender: { nickname: '群友甲' },
    message: [{ type: 'text', data: { text } }]
  }
}

/** 私聊白名单消息（私聊必递）——宽窗用例的递话形状。 */
function privateMsgEvent({ mid = 'pm-replay-1', text = '帮我看看这个' } = {}) {
  return {
    post_type: 'message',
    message_type: 'private',
    user_id: Number(UID),
    message_id: mid,
    time: Math.floor(Date.now() / 1000),
    sender: { nickname: '群友甲' },
    message: [{ type: 'text', data: { text } }]
  }
}

/** 递话后从盘上挂起读回声凭据（rpcId 精认的钥匙）与原文行。 */
function readPendingMeta(pendingFile) {
  const raw = JSON.parse(readFileSync(pendingFile, 'utf8'))
  const item = raw.items[raw.items.length - 1]
  return { requestId: item.meta?.requestId ?? '', text: item.text ?? '' }
}

/** 宿主回显 user/message（prompt 的 requestId 作 source.rpcId；当晚不带 turn）→ [sessionId, event]。 */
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

/** 喂会话事件（onSessionEvent 手动口）。 */
async function feed(bridge, sessionId, event) {
  await bridge.onSessionEvent({ id: sessionId }, event)
}

/** 唤醒词整条递话链：群消息 → 递进 → 回显认下（turn=未知，primed）。 */
async function wakeFlow(bridge, pendingFile, { sessionId = 'session-test' } = {}) {
  await bridge.handleOnebotEvent(wakeGroupEvent())
  const { requestId, text } = readPendingMeta(pendingFile)
  const [sid, ev] = echoEvent(requestId, text, sessionId)
  await feed(bridge, sid, ev)
  return { requestId, line: text }
}

/** 盘上挂起条目（宽窗用例的预置形状，同 model-switch-fallback.test.mjs 的写法）。 */
function primedEntry({ key, minutesAgo, chatType = 'private' }) {
  const stamp = Date.now() - minutesAgo * MIN
  return {
    key,
    userId: UID,
    text: chatType === 'group'
      ? `【QQ】群友甲（${UID}）@我（群 ${GID}）说：帮我看看这个`
      : `【QQ】群友甲（${UID}）说：帮我看看这个`,
    turn: null,
    at: stamp,
    primedAt: stamp,
    boundAt: stamp,
    meta: chatType === 'group' ? { chatType: 'group', groupId: GID, requestId: `rpc-${key}` } : { requestId: `rpc-${key}` }
  }
}

function writePendingDisk(pendingFile, items) {
  writeFileSync(pendingFile, JSON.stringify({ savedAt: Date.now(), items }))
}

/** 断言整场没有内部崩溃（onSessionEvent 的 try/catch 会把异常吞成这行日志）。 */
function assertNoCrash(logs, why) {
  assert.ok(!logs.some((l) => l.includes('处理会话事件出错')), `会话事件处理不该内部出错（${why}）：\n${logs.join('\n')}`)
}

// ============================================================================
// 回放①：当晚序列（唤醒词 → tool-only 转 → 9 小时空窗 → turn=110）
// 修复前：四条认领路全空、takeOwed 静默排空资格、「没接上」普通级日志，全程零告警。
// 修复后：挂起不再静默滞留——每一步丢失点都有日志，看门狗按新行为应报。
// ============================================================================

test('回放①当晚序列：唤醒词→tool-only 转（正文=0）→9 小时空窗（时间快进）→turn=110——修复后不再静默滞留', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  t.mock.timers.setTime(T0)
  const { bridge, logs, pendingFile } = makeBridge(t)
  const { line } = await wakeFlow(bridge, pendingFile)

  // 17:25:50.061 认下我们的递话（rpcId 精认 turn=未知）
  assert.ok(logs.some((l) => l.includes('认下我们的递话（rpcId 精认 turn=未知）')), `唤醒回显该被认下：\n${logs.join('\n')}`)
  // 17:25:59.986 assistant 首步 claimOwed(106)（事件里只有工具步，没有人话）
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn: 106, message: { content: [{ type: 'tool-call', name: 'recall' }] } } })
  // 17:25:59.993 整轮收尾 turn=106 攒的正文=0 段 → 挂起放回队首等下一个转（设计行为）
  await feed(bridge, 'session-test', { type: 'turn/end', data: { turn: 106, reason: 'complete' } })
  assert.ok(logs.some((l) => l.includes('整轮收尾 turn=106 攒的正文=0 段')), `当晚收尾行：\n${logs.join('\n')}`)
  assert.ok(logs.some((l) => l.includes('这轮没有人话（只有工具步），回话作废 → 挂起放回队首')), 'tool-only 转挂起放回队首（押给下一个转——当晚断链的起点）')
  assert.equal(bridge.pendingSize, 1, '挂起本体在队等下一个转')

  // ---- 9 小时空窗（17:26 → 02:16）：宿主模型切换，零会话事件，turn 号 106→110 空洞 4 个 ----
  t.mock.timers.tick(9 * HOUR)

  // 02:15 GUI 用户自己打字开的转（不是我们的递话）
  await feed(bridge, 'session-test', { type: 'user/message', data: { message: { content: [{ type: 'text', text: '昨天那个进化引擎跑得怎么样了' }] } } })
  assert.ok(logs.some((l) => l.includes('不是我们的递话')), 'GUI 轮照旧不认（防冒名不动）')

  // 02:16:04 assistant turn=110 首步 → claimOwed(110) → takeOwed 把滞留 9 小时的资格排空
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn: 110, message: { content: [{ type: 'tool-call', name: 'search' }] } } })
  // 修复②：资格被排空必须可见（当晚这里零日志）
  assert.ok(
    logs.some((l) => l.includes('回话资格过期丢弃') && l.includes('挂起本体还在')),
    `修复②：stale 资格丢弃要有日志（当晚静默排空）：\n${logs.join('\n')}`
  )

  // 02:16:40 assistant turn=110 攒的正文=2 段（新壳真回了话）
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn: 110, message: { content: [{ type: 'text', text: '（内部小结：查完了）' } ] } } })
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn: 110, message: { content: [{ type: 'text', text: '@群友甲 在的，我刚看完那页' }] } } })
  await feed(bridge, 'session-test', { type: 'turn/end', data: { turn: 110, reason: 'complete' } })
  assert.ok(logs.some((l) => l.includes('整轮收尾 turn=110 攒的正文=2 段')), '当晚 02:16:40 的收尾行')

  // 修复③：「已认下却没人领」升 ERROR 并附滞留 key+时长清单（当晚是普通级、无清单）
  const errLine = logs.find((l) => l.includes('ERROR 回话没接上（不盲取）') && l.includes('turn=110'))
  assert.ok(errLine, `修复③：没接上要升 ERROR：\n${logs.join('\n')}`)
  assert.ok(errLine.includes('1 条已认下却没人领'), '滞留条数在账')
  assert.ok(/\(540 分钟\)\]/.test(errLine), `滞留时长要进清单（9 小时=540 分钟）：${errLine}`)
  assert.ok(errLine.includes('q-'), '清单里要点名挂起 key（侧门补发有账可对）')

  // 挂起本体不被吞：等看门狗/侧门，而不是无声消失
  assert.equal(bridge.pendingSize, 1, '修复后挂起不再静默滞留——本体在队、全程有日志')
  assert.ok(!logs.some((l) => l.includes('已发 →')), '修复前这条回话会静默丢；现在也不许盲发旧账（宁可不回）')

  // 看门狗按新行为走：这份盘上挂起此刻就该触发滞留告警（30 分钟阈值 ≪ 540 分钟）
  const items = JSON.parse(readFileSync(pendingFile, 'utf8')).items
  const stall = stallAlertInfo({ items, now: Date.now(), thresholdMs: 30 * MIN })
  assert.equal(stall.count, 1, '看门狗视角：primed 滞留 1 条')
  assert.equal(stall.shouldAlert, true, `看门狗应报（最老 ${stall.minutes} 分钟 > 30 分钟阈值）`)
  assert.ok(stall.minutes >= 530, `滞留时长≈540 分钟（实际 ${stall.minutes}）`)
  assertNoCrash(logs, '当晚序列回放')
})

// ============================================================================
// 回放②：模型切换场景（事件形状变化 / turn 编号跳变 / 缺 data.turn / 换壳 sid 变体）
// 断言：不崩、缺 turn 有日志、sid 归一化比较不吞事件、新壳认领链重接成功。
// ============================================================================

test('回放②模型切换场景：缺 data.turn 有日志不崩、turn 编号跳变无碍、换壳 sid 变体不吞事件、新壳认领链重接', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  t.mock.timers.setTime(T0)
  const { bridge, logs, pendingFile } = makeBridge(t)
  const { requestId, line } = await wakeFlow(bridge, pendingFile)
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn: 106, message: { content: [{ type: 'tool-call', name: 'recall' }] } } })
  await feed(bridge, 'session-test', { type: 'turn/end', data: { turn: 106 } })
  assert.equal(bridge.pendingSize, 1, '旧壳把挂起押给下一个转')

  // ---- 模型切换：2 小时断流（turn 107-109 不存在——空洞 4 个的同类现场）----
  t.mock.timers.tick(2 * HOUR)

  // 形状变化一：assistant 事件缺 data.turn（修复⑤：不许静默断链，至少留一行日志）
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '@群友甲 新壳先说一句' }] } } })
  assert.ok(
    logs.some((l) => l.includes('assistant/message 缺 data.turn——跳过本条')),
    `修复⑤：缺 turn 必须有日志（当晚这里是完全静默）：\n${logs.join('\n')}`
  )
  // 形状变化二：带 turn 但没有 message 字段（事件形状漂移的另一变体）
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn: 110 } })

  // 形状变化三：新壳回显的 sid 带花括号+大写（裸 UUID/花括号漂移，当晚 11:41/03:09 实证被全等比较吞掉）
  const [variantSid, echoEv] = echoEvent(requestId, line, '{SESSION-TEST}')
  await feed(bridge, variantSid, echoEv)
  assert.ok(
    logs.filter((l) => l.includes('认下我们的递话（rpcId 精认 turn=未知）')).length >= 2,
    `修复⑤：sid 归一化后花括号+大写变体不许被吞（该二次认下）：\n${logs.join('\n')}`
  )

  // 新壳正文步 + 收尾：认领链重接（echo 重新立旗 → 认领 → 发送闸放行）
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn: 110, message: { content: [{ type: 'text', text: '@群友甲 新壳回了，我看下' }] } } })
  await feed(bridge, 'session-test', { type: 'turn/end', data: { turn: 110 } })
  assert.ok(logs.some((l) => l.includes('整轮收尾 turn=110 攒的正文=1 段')), '缺 turn 的那句话不许漏攒进 110 的正文')
  assert.ok(logs.some((l) => l.includes('取挂起（认领）')), `新壳认领链重接成功：\n${logs.join('\n')}`)
  assert.equal(bridge.pendingSize, 0, '挂起被新壳的回话接走（不再滞留）')
  assertNoCrash(logs, '模型切换场景')
})

// ============================================================================
// 修复①（定向）：看门狗 30 分钟阈值——纯函数边界 + apply 心跳接线
// ============================================================================

test('修复①看门狗阈值（stallAlertInfo）：30 分钟整点不报、超 1 分钟就报；turn 有主/未 primed/坏条目都不算滞留', () => {
  const now = T0
  const mk = (primedAt, extra = {}) => ({ key: 'q-1-1', userId: UID, text: 'x', turn: null, at: primedAt, primedAt, boundAt: primedAt, meta: {}, ...extra })
  // 整点 30 分钟：stalledMs > thresholdMs 是严格大于——整点不报（同阈值语义）
  const at30 = stallAlertInfo({ items: [mk(now - 30 * MIN)], now, thresholdMs: 30 * MIN })
  assert.equal(at30.shouldAlert, false, '整点 30 分钟不报（严格大于）')
  assert.equal(at30.count, 1)
  assert.equal(at30.minutes, 30)
  // 31 分钟：报
  const at31 = stallAlertInfo({ items: [mk(now - 31 * MIN)], now, thresholdMs: 30 * MIN })
  assert.equal(at31.shouldAlert, true, '超阈值 1 分钟就报——当晚 540 分钟才被看见，这里 31 分钟就得喊')
  // 不带 thresholdMs = 默认 30 分钟
  assert.equal(stallAlertInfo({ items: [mk(now - 31 * MIN)], now }).shouldAlert, true, '默认阈值 30 分钟')
  assert.equal(stallAlertInfo({ items: [mk(now - 29 * MIN)], now }).shouldAlert, false, '29 分钟不报')
  // turn 已有主的（正在被回）不算滞留；没 prime 过的不算；坏条目不炸
  const mixed = stallAlertInfo({
    items: [
      mk(now - 9 * HOUR, { turn: 110 }),
      mk(now - 9 * HOUR, { primedAt: null }),
      mk(now - 9 * HOUR, { primedAt: undefined }),
      null,
      '不是对象'
    ],
    now,
    thresholdMs: 30 * MIN
  })
  assert.equal(mixed.count, 0, '有主/未 primed/坏条目都不算滞留')
  assert.equal(mixed.shouldAlert, false)
  // 多条滞留：count 数全、minutes 按最老的算
  const two = stallAlertInfo({ items: [mk(now - 40 * MIN), mk(now - 9 * HOUR)], now, thresholdMs: 30 * MIN })
  assert.equal(two.count, 2)
  assert.equal(two.minutes, 540, 'minutes 按最老一条算')
  assert.equal(two.shouldAlert, true)
})

test('修复①看门狗接线（apply 心跳）：31 分钟 primed 挂起 → ERROR 日志 + heartbeat.json primedWaiting=1 + 私聊告警尝试；29 分钟只可见不告警', async (t) => {
  const runHome = async (minutesOld) => {
    const home = mkdtempSync(join(tmpdir(), 'dsh-bridge-watchdog-'))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const bridgeHome = join(home, '.dsh-qq-bridge')
    mkdirSync(bridgeHome, { recursive: true })
    writePendingDisk(join(bridgeHome, 'pending.json'), [primedEntry({ key: 'q-watch-1', minutesAgo: minutesOld })])
    const prevHome = process.env.DSH_HOME
    process.env.DSH_HOME = home
    const effects = []
    try {
      const ctx = {
        logger: { info: () => {}, warn: () => {} },
        get: () => null,
        effect: (fn, name) => { const d = fn(); if (typeof d === 'function') effects.push(d); return d },
        on: () => () => {},
        off: () => {},
        sessionController: { prompt: async () => {}, list: async () => ({ items: [] }) }
      }
      apply(ctx, {
        allowUsers: [UID],
        allowGroups: [GID],
        sessionId: 'session-test',
        selfUin: '10001',
        wakeWords: ['Amikar'],
        onebotHttp: 'http://127.0.0.1:9',
        onebotWs: ''
      })
      // 心跳 beat 在 apply 时同步跑第一拍：读盘上挂起 → 看门狗判定 → 写 heartbeat.json
      const logText = readFileSync(join(bridgeHome, 'bridge.log'), 'utf8')
      const hb = JSON.parse(readFileSync(join(bridgeHome, 'heartbeat.json'), 'utf8'))
      // 给 warnOps 的私聊告警（死端口 fetch）留一拍落地
      await new Promise((ok) => setTimeout(ok, 300))
      const logText2 = readFileSync(join(bridgeHome, 'bridge.log'), 'utf8')
      return { logText, logText2, hb }
    } finally {
      for (const d of effects.splice(0)) { try { d() } catch { /* ignore */ } }
      if (prevHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = prevHome
    }
  }

  // 31 分钟：ERROR + 心跳可见（2026-12-12 起：私聊推送已停——猫猫拍板运维警报不进聊天框，
  // warnOps 调用已注释，ERROR 日志留痕即可，不再要求「运维告警发送失败」的发送尝试日志）
  const alert = await runHome(31)
  assert.ok(alert.logText.includes('ERROR 挂起滞留 1 条，最老已 31 分钟没人领'), `修复①：31 分钟滞留必须 ERROR 告警：\n${alert.logText}`)
  assert.equal(alert.hb.primedWaiting, 1, 'heartbeat.json 的 primedWaiting 要照实记（观测面，报告建议④）')
  assert.equal(alert.hb.pending, 1)
  assert.ok(!alert.logText2.includes('运维告警发送失败'), '私聊推送已停用：运维警报只进日志，不进猫猫的聊天框')

  // 29 分钟：只可见不告警（阈值语义在接线层同样成立）
  const quiet = await runHome(29)
  assert.ok(!quiet.logText.includes('ERROR 挂起滞留'), '29 分钟不许告警（阈值 30 分钟）')
  assert.equal(quiet.hb.primedWaiting, 1, '不告警也要在 heartbeat.json 里看得见')
})

// ============================================================================
// 修复②（定向）：takeOwed 丢弃 stale 资格补日志
// ============================================================================

test('修复②takeOwed：16 分钟 stale 资格被丢时有日志（丢的哪条、超 15 分钟窗），挂起本体不被吞', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  t.mock.timers.setTime(T0)
  const { bridge, logs, pendingFile } = makeBridge(t)
  await wakeFlow(bridge, pendingFile)
  // 认下后 16 分钟（超 OWED_FRESH_MS=15 分钟）才来下一个转的首步
  t.mock.timers.tick(16 * MIN)
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn: 110, message: { content: [{ type: 'tool-call', name: 'search' }] } } })
  const drop = logs.find((l) => l.includes('回话资格过期丢弃'))
  assert.ok(drop, `修复②：stale 资格丢弃要有日志：\n${logs.join('\n')}`)
  assert.ok(drop.includes('（认下已 16 分钟，超 15 分钟新鲜窗）'), `丢的哪条、认下多久要写清：${drop}`)
  assert.ok(drop.includes('挂起本体还在'), '日志要点明挂起本体还在（等侧门/换壳兜底）')
  await feed(bridge, 'session-test', { type: 'turn/end', data: { turn: 110 } })
  assert.equal(bridge.pendingSize, 1, '资格没了不等于挂起被吞')
  assert.ok(logs.some((l) => l.includes('ERROR 回话没接上')), '资格排空后的收尾要报 ERROR（修复③同场在账）')
  assertNoCrash(logs, 'takeOwed 定向')
})

// ============================================================================
// 修复③（定向）：ERROR 升级双侧——有滞留升 ERROR+清单；良性分支保持普通文案
// ============================================================================

test('修复③ERROR 升级双侧：已认下却没人领 → ERROR+滞留清单；良性分支（挂起=0）保持普通文案不带 ERROR', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  t.mock.timers.setTime(T0)
  // —— 侧 A：有 primed 滞留 → ERROR + [key(时长)] 清单
  {
    const { bridge, logs } = makeBridge(t, { pendingItems: [primedEntry({ key: 'q-stall-1', minutesAgo: 9 * 60 })] })
    await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn: 110, message: { content: [{ type: 'text', text: '在的' }] } } })
    await feed(bridge, 'session-test', { type: 'turn/end', data: { turn: 110 } })
    const err = logs.find((l) => l.includes('回话没接上'))
    assert.ok(err && err.includes('ERROR'), `修复③：有滞留要升 ERROR：\n${logs.join('\n')}`)
    assert.ok(/\[q-stall-1\(540 分钟\)\]/.test(err), `清单要点名 key 和滞留时长：${err}`)
    assert.equal(bridge.pendingSize, 1)
    bridge.dispose() // 一场一 transport：侧 B 建桥前先摘牌（t.after 的 dispose 幂等）
  }
  // —— 侧 B：没有滞留（挂起=0，GUI 轮本来就不欠回话）→ 普通文案，不许误报 ERROR
  {
    const { bridge, logs } = makeBridge(t)
    await feed(bridge, 'session-test', { type: 'user/message', data: { message: { content: [{ type: 'text', text: '随便聊聊，不用管我' }] } } })
    await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn: 3, message: { content: [{ type: 'text', text: '好的' }] } } })
    await feed(bridge, 'session-test', { type: 'turn/end', data: { turn: 3 } })
    const benign = logs.find((l) => l.includes('回话没接上'))
    assert.ok(benign, `良性分支文案在场：\n${logs.join('\n')}`)
    assert.ok(!benign.includes('ERROR'), `良性分支不许升 ERROR（当晚文案升级只为滞留现场）：${benign}`)
    assert.ok(benign.includes('这转不是我们递的话'), '良性分支说明原因（不动挂起）')
    assertNoCrash(logs, 'ERROR 双侧')
  }
})

// ============================================================================
// 修复④（定向）：宽窗三关——配大+有正文+私聊唯一等待项才放宽；缺一照旧 3 分钟；
// 挂起本体过期绝不翻旧账。
// ============================================================================

test('修复④宽窗成功：fallbackWindowMinutes=720 + 有正文 + 私聊唯一等待项 → 4 小时旧挂起经换壳兜底宽窗+发送闸兜底送达', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  t.mock.timers.setTime(T0)
  const { bridge, logs, pendingFile } = makeBridge(t, { fallbackWindowMinutes: 720 })
  // 私聊递话 → 认下（primed）→ tool-only 转挂起放回（echo 旗在这轮被消费掉）
  await bridge.handleOnebotEvent(privateMsgEvent())
  const { requestId, text } = readPendingMeta(pendingFile)
  const [sid, ev] = echoEvent(requestId, text)
  await feed(bridge, sid, ev)
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn: 106, message: { content: [{ type: 'tool-call', name: 'recall' }] } } })
  await feed(bridge, 'session-test', { type: 'turn/end', data: { turn: 106 } })
  assert.equal(bridge.pendingSize, 1)

  // 4 小时空窗（模型切换；默认 3 分钟窗下这条必死）
  t.mock.timers.tick(4 * HOUR)

  // 新壳的转：没有 echo（递话旗丢失）→ 资格 15 分钟前已过期 → 走宽窗换壳兜底
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn: 110, message: { content: [{ type: 'text', text: '在的，我看看这个文件' }] } } })
  await feed(bridge, 'session-test', { type: 'turn/end', data: { turn: 110 } })
  assert.ok(
    logs.some((l) => l.includes('换壳兜底宽窗：私聊唯一等待项 + 本轮有正文，窗放宽为 720 分钟（fallbackWindowMinutes）')),
    `宽窗日志在场：\n${logs.join('\n')}`
  )
  assert.ok(logs.some((l) => l.includes('取挂起（换壳兜底）')), '4 小时旧挂起经宽窗领走')
  assert.ok(
    logs.some((l) => l.includes('发送闸兜底：递话旗丢失（疑似换壳断链）') && l.includes('正文为私聊正文')),
    '发送闸新鲜窗同步放宽（只放宽认领不放宽闸=白放宽）'
  )
  // deliver 是 void 异步管线：给死端口 fetch 一拍，让「回话发送失败」落进日志
  await new Promise((ok) => setTimeout(ok, 300))
  assert.ok(logs.some((l) => l.includes('回话发送失败')), '发送已尝试（死端口失败留痕=闸放行了）')
  assert.equal(bridge.pendingSize, 0, '挂起送达（出队）')
  assertNoCrash(logs, '宽窗成功')
})

test('修复④关③（默认不放宽）：fallbackWindowMinutes 缺省=3，同现场照旧「回话没接上」，挂起不吞（行为不变钉）', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  t.mock.timers.setTime(T0)
  const { bridge, logs, pendingFile } = makeBridge(t) // 不配 fallbackWindowMinutes = 3
  await bridge.handleOnebotEvent(privateMsgEvent())
  const { requestId, text } = readPendingMeta(pendingFile)
  const [sid, ev] = echoEvent(requestId, text)
  await feed(bridge, sid, ev)
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn: 106, message: { content: [{ type: 'tool-call', name: 'x' }] } } })
  await feed(bridge, 'session-test', { type: 'turn/end', data: { turn: 106 } })
  t.mock.timers.tick(4 * HOUR)
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn: 110, message: { content: [{ type: 'text', text: '在的，我看看这个文件' }] } } })
  await feed(bridge, 'session-test', { type: 'turn/end', data: { turn: 110 } })
  assert.ok(!logs.some((l) => l.includes('换壳兜底宽窗')), '没显式配大就不许放宽（默认 3 = 行为不变，能力先有）')
  assert.ok(!logs.some((l) => l.includes('取挂起（换壳兜底）')), '3 分钟窗接不住 4 小时旧挂起')
  assert.ok(logs.some((l) => l.includes('ERROR 回话没接上')), '照旧 ERROR 报没接上（修复③在场）')
  assert.equal(bridge.pendingSize, 1, '挂起本体不吞')
})

test('修复④关②（双等待不放宽）：配了 720 但私聊侧未被认下的挂起有两条 → 窗不放宽，两条都原样在队', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  t.mock.timers.setTime(T0)
  const { bridge, logs } = makeBridge(t, {
    fallbackWindowMinutes: 720,
    pendingItems: [
      primedEntry({ key: 'q-two-1', minutesAgo: 4 * 60 }),
      primedEntry({ key: 'q-two-2', minutesAgo: 4 * 60 + 1 })
    ]
  })
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn: 110, message: { content: [{ type: 'text', text: '在的' }] } } })
  await feed(bridge, 'session-test', { type: 'turn/end', data: { turn: 110 } })
  assert.ok(!logs.some((l) => l.includes('换壳兜底宽窗')), '多条分不清该发哪条——宁可不放宽（2026-11-05 盲取教训照守）')
  assert.ok(!logs.some((l) => l.includes('取挂起（换壳兜底）')), '3 分钟窗照旧')
  const err = logs.find((l) => l.includes('ERROR 回话没接上'))
  assert.ok(err && err.includes('2 条已认下却没人领'), `两条都进滞留清单：${err}`)
  assert.equal(bridge.pendingSize, 2, '一条都不许盲领')
})

test('修复④关①（无正文不放宽）：配了 720 但 turn/end 正文=0（tool-only）→ 走不到宽窗，ERROR 照报', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  t.mock.timers.setTime(T0)
  const { bridge, logs } = makeBridge(t, {
    fallbackWindowMinutes: 720,
    pendingItems: [primedEntry({ key: 'q-notext-1', minutesAgo: 4 * 60 })]
  })
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn: 110, message: { content: [{ type: 'tool-call', name: 'search' }] } } })
  await feed(bridge, 'session-test', { type: 'turn/end', data: { turn: 110 } })
  assert.ok(!logs.some((l) => l.includes('换壳兜底宽窗')), '没有正文就没有可发的回话——不许放宽窗领旧账')
  assert.ok(logs.some((l) => l.includes('整轮收尾 turn=110 攒的正文=0 段')), 'tool-only 转照旧')
  assert.ok(logs.some((l) => l.includes('ERROR 回话没接上')), '照旧 ERROR')
  assert.equal(bridge.pendingSize, 1)
})

test('修复④底线（宁可不回不翻旧账）：配了 720 但挂起本体已过 inFlight 6 小时宽窗 → 不领，ERROR 照报，挂起原样在队', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  t.mock.timers.setTime(T0)
  // boundAt 7 小时前 > inFlightMs 6 小时 → _expired —— 宽窗再大也绝不翻这笔旧账
  const { bridge, logs } = makeBridge(t, {
    fallbackWindowMinutes: 720,
    pendingItems: [primedEntry({ key: 'q-expired-1', minutesAgo: 7 * 60 })]
  })
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn: 110, message: { content: [{ type: 'text', text: '在的' }] } } })
  await feed(bridge, 'session-test', { type: 'turn/end', data: { turn: 110 } })
  assert.ok(!logs.some((l) => l.includes('取挂起')), '过期本体不领（_expired 的「宁可不回，不翻旧账」照守，宽窗绝不放宽它）')
  assert.ok(logs.some((l) => l.includes('ERROR 回话没接上')), '照旧 ERROR（看得见的丢）')
  assert.equal(bridge.pendingSize, 1, '过期本体原样在队（sweep 的事）')
})

// ============================================================================
// 修复⑤（定向）：sid 归一化 + 缺 data.turn
// ============================================================================

test('修复⑤sid 归一化：花括号/大写变体事件照认不吞；异会话事件照吞（挂起不被冒领）', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  t.mock.timers.setTime(T0)
  const { bridge, logs, pendingFile } = makeBridge(t)
  await bridge.handleOnebotEvent(privateMsgEvent())
  const { requestId, text } = readPendingMeta(pendingFile)
  // 变体一：花括号+大写（换壳 sid 格式漂移的实证形状，当晚 11:41/03:09 被全等比较吞掉）
  {
    const [sid, ev] = echoEvent(requestId, text, '{SESSION-TEST}')
    await feed(bridge, sid, ev)
    assert.ok(logs.some((l) => l.includes('认下我们的递话')), `花括号+大写变体要被归一化认下：\n${logs.join('\n')}`)
  }
  // 变体二：裸大写
  {
    const [sid, ev] = echoEvent(requestId, text, 'SESSION-TEST')
    await feed(bridge, sid, ev)
    assert.ok(
      logs.filter((l) => l.includes('认下我们的递话')).length >= 2,
      `裸大写变体同样不许被吞：\n${logs.join('\n')}`
    )
  }
  // 异会话：照吞——它的 assistant 首步不许把我们的资格/挂起领走
  await feed(bridge, 'session-other', { type: 'assistant/message', data: { turn: 999, message: { content: [{ type: 'text', text: '@群友甲 冒充的回话' }] } } })
  await feed(bridge, 'session-other', { type: 'turn/end', data: { turn: 999 } })
  assert.ok(!logs.some((l) => l.includes('取挂起')), '异会话事件不许碰我们的挂起')
  assert.ok(!logs.some((l) => l.includes('已发 →')), '异会话的回话不许发出去')
  assert.equal(bridge.pendingSize, 1, '挂起原样在队（资格也没被冒领——认领要过 sid 闸）')
  assertNoCrash(logs, 'sid 归一化')
})

test('修复⑤缺 data.turn：缺 turn（含 turn 是字符串的形状变化）有日志不崩；正文不漏攒、不误发', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  t.mock.timers.setTime(T0)
  const { bridge, logs } = makeBridge(t)
  // 形状一：整个 turn 字段缺失
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '@群友甲 没带 turn 的回话' }] } } })
  // 形状二：turn 是字符串（Number.isFinite('110') === false——宿主形状漂移的又一变体）
  await feed(bridge, 'session-test', { type: 'assistant/message', data: { turn: '110', message: { content: [{ type: 'text', text: '@群友甲 turn 是字符串' }] } } })
  const skips = logs.filter((l) => l.includes('assistant/message 缺 data.turn——跳过本条'))
  assert.equal(skips.length, 2, `两种缺 turn 形状都要留日志（当晚完全静默）：\n${logs.join('\n')}`)
  // 收尾：缺 turn 的正文不许漏进任何一轮
  await feed(bridge, 'session-test', { type: 'turn/end', data: {} })
  assert.ok(logs.some((l) => l.includes('整轮收尾 turn=未知 攒的正文=0 段')), '缺 turn 的正文不许攒进任何一轮')
  assert.ok(!logs.some((l) => l.includes('已发 →')), '没认上号的轮一个字不许发')
  assert.equal(bridge.pendingSize, 0)
  assertNoCrash(logs, '缺 data.turn')
})
