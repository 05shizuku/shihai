/**
 * workbatch.test.mjs —— 工作收尾例外（v0.14.0，2026-12-19 猫猫拍板的主动性修复之一）。
 *
 * 诊断：check-in 的安静门把「他在忙」当成「别打扰」，越忙越沉默。悖论修法：
 * 工作批次结束时无视安静门强制来一条打卡。桥这侧只管观测——
 *   递话成功记活跃账（noteDelivered）→ 心跳每分钟判定（checkWorkBatch）→
 *   连续活跃 2h+ 且安静 5 分钟（5–10 分钟抓取窗）且无挂起未认领
 *   → 往 <DSH_HOME>/.dsh-reach/force-checkin.json 落 {at, reason}（4 小时一顶帽）。
 *
 * 两层钉：
 *   · 纯逻辑（lib/workbatch.js）：批次记账（长间隔开新批）、判定全闸
 *     （开关/活跃账/挂起未认领/安静窗/批长/4 小时帽）、旗标形状；
 *   · 接线（createBridge）：递话成功真的记账、批满安静后真的落旗标、
 *     帽内不重写、挂起未认领挡闸、开关关不落、没配旗标路径不跑。
 *
 * 跑法：node --test test/workbatch.test.mjs
 * 时间快进不 mock Date：noteDelivered/checkWorkBatch 都收显式 now（测试直接传），精确到毫秒。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createBridge } from '../index.js'
import {
  WORKBATCH_FLAG_WRITE_COOLDOWN_MS,
  WORKBATCH_QUIET_WINDOW_MS,
  makeForceCheckinRow,
  noteWorkBatchDelivery,
  workBatchCfgOf,
  workBatchVerdict,
} from '../lib/workbatch.js'

const MIN = 60 * 1000
const HOUR = 60 * MIN
const T0 = Date.UTC(2026, 11, 19, 10, 0, 0) // 2026-12-19 18:00（本地），纯计数用

// ---------------------------------------------------------------- 纯逻辑：三旋钮

test('workBatchCfgOf：默认 2 小时/5 分钟/开着；坏值回落默认档，越界按边界收', () => {
  assert.deepEqual(workBatchCfgOf({}), { enabled: true, minHours: 2, idleMinutes: 5, idleMs: 5 * MIN })
  assert.equal(workBatchCfgOf({ workBatchDetectEnabled: false }).enabled, false)
  assert.equal(workBatchCfgOf({ workBatchDetectEnabled: true }).enabled, true, '显式 true 也开')
  assert.equal(workBatchCfgOf({ workBatchDetectEnabled: '垃圾' }).enabled, true, '只有显式 false 才关')
  assert.equal(workBatchCfgOf({ workBatchMinHours: '垃圾' }).minHours, 2, '坏值回落 2')
  assert.equal(workBatchCfgOf({ workBatchMinHours: 99 }).minHours, 24, '越上界收 24')
  assert.equal(workBatchCfgOf({ workBatchMinHours: 0 }).minHours, 2, '0 当坏值回落')
  assert.equal(workBatchCfgOf({ workBatchMinHours: 1.5 }).minHours, 1.5, '支持小数（测试/调参用）')
  assert.equal(workBatchCfgOf({ workBatchIdleMinutes: '垃圾' }).idleMinutes, 5)
  assert.equal(workBatchCfgOf({ workBatchIdleMinutes: 0 }).idleMinutes, 1, '0 收下限 1')
  assert.equal(workBatchCfgOf({ workBatchIdleMinutes: 600 }).idleMinutes, 60, '越上界收 60')
})

// ---------------------------------------------------------------- 纯逻辑：批次记账

test('noteWorkBatchDelivery：第一笔开批；批内连递不换批；隔了 ≥ 安静阈值再来 = 开新批', () => {
  const s = {}
  noteWorkBatchDelivery(s, T0)
  assert.equal(s.batchStartedAt, T0, '第一笔 = 批次起点')
  assert.equal(s.lastActivityAt, T0)
  noteWorkBatchDelivery(s, T0 + 4 * MIN)
  assert.equal(s.batchStartedAt, T0, '4 分钟后的第二笔还在同一批（间隔 < 5 分钟）')
  noteWorkBatchDelivery(s, T0 + 2 * HOUR)
  assert.equal(s.batchStartedAt, T0 + 2 * HOUR, '隔了 2 小时才来 = 上一批早断了，开新批')
  noteWorkBatchDelivery(s, T0 + 2 * HOUR + 3 * MIN)
  assert.equal(s.batchStartedAt, T0 + 2 * HOUR, '批内连递不换批')
})

// ---------------------------------------------------------------- 纯逻辑：判定

/** 造一段「从 t0 起每分钟递话、共 minutes 分钟」的批次账 */
function batchState({ start = T0, minutes = 125 } = {}) {
  const s = {}
  for (let i = 0; i <= minutes; i++) noteWorkBatchDelivery(s, start + i * MIN)
  return s
}

test('判定：活跃 2h+ → 安静 5–10 分钟 → 无挂起未认领 → fire（工作批次结束）', () => {
  const s = batchState({ minutes: 125 }) // 批长 125 分钟 > 2h
  const v = workBatchVerdict(s, T0 + 125 * MIN + 5 * MIN, {}, 0)
  assert.equal(v.fire, true)
  assert.equal(v.reason, '工作批次结束')
  assert.equal(v.spanMs, 125 * MIN, 'span = 最后递话 - 批次起点')
  assert.equal(v.quietMs, 5 * MIN)
})

test('判定：不足 2 小时不写（批次才 1.9h）', () => {
  const s = batchState({ minutes: 114 }) // 114 分钟 = 1.9h
  const v = workBatchVerdict(s, T0 + 114 * MIN + 5 * MIN, {}, 0)
  assert.equal(v.fire, false)
  assert.match(v.why, /小时/)
})

test('判定：还在活跃（没安静够）不写', () => {
  const s = batchState({ minutes: 125 })
  const v = workBatchVerdict(s, T0 + 125 * MIN + 4 * MIN, {}, 0)
  assert.equal(v.fire, false)
  assert.match(v.why, /才安静/)
})

test('判定：抓取窗（idle+5 分钟）过了不补写', () => {
  const s = batchState({ minutes: 125 })
  const v = workBatchVerdict(s, T0 + 125 * MIN + 11 * MIN, {}, 0)
  assert.equal(v.fire, false)
  assert.match(v.why, /已过/)
  assert.equal(WORKBATCH_QUIET_WINDOW_MS, 5 * MIN, '抓取窗就是 5 分钟（设计原话：最后活动距今 5-10 分钟区间）')
})

test('判定：还有挂起没人认领不写（话没回完不叫收尾）', () => {
  const s = batchState({ minutes: 125 })
  const v = workBatchVerdict(s, T0 + 125 * MIN + 5 * MIN, {}, 2)
  assert.equal(v.fire, false)
  assert.match(v.why, /挂起/)
})

test('判定：开关关着不写', () => {
  const s = batchState({ minutes: 125 })
  const v = workBatchVerdict(s, T0 + 125 * MIN + 5 * MIN, { workBatchDetectEnabled: false }, 0)
  assert.equal(v.fire, false)
  assert.match(v.why, /开关/)
})

test('判定：没有递话账不写（空账防误报）', () => {
  assert.equal(workBatchVerdict({}, T0 + 9 * MIN, {}, 0).fire, false)
  assert.equal(workBatchVerdict(null, T0 + 9 * MIN, {}, 0).fire, false)
})

test('判定：4 小时帽——帽内不重复写，帽外（且窗内）放行', () => {
  assert.equal(WORKBATCH_FLAG_WRITE_COOLDOWN_MS, 4 * HOUR, '帽就是 4 小时（设计原话：4 小时窗口内最多写一次）')
  const s = batchState({ minutes: 125 })
  s.lastFlagWriteAt = T0 + 125 * MIN + 5 * MIN - 3 * HOUR // 3 小时前刚写过
  const v = workBatchVerdict(s, T0 + 125 * MIN + 5 * MIN, {}, 0)
  assert.equal(v.fire, false)
  assert.match(v.why, /4 小时帽/)
  const s2 = batchState({ minutes: 125 })
  s2.lastFlagWriteAt = T0 + 125 * MIN + 5 * MIN - 4 * HOUR - 1 // 恰好满 4 小时
  assert.equal(workBatchVerdict(s2, T0 + 125 * MIN + 5 * MIN, {}, 0).fire, true)
})

test('makeForceCheckinRow：形状 {at, reason}（reach 的 parseForceCheckIn 认这个）', () => {
  const row = makeForceCheckinRow(T0 + 5 * MIN)
  assert.deepEqual(row, { at: T0 + 5 * MIN, reason: '工作批次结束' })
  assert.equal(makeForceCheckinRow(T0, '自定义理由').reason, '自定义理由')
  assert.equal(makeForceCheckinRow(T0, '').reason, '工作批次结束', '空理由回落默认')
})

// ---------------------------------------------------------------- 接线（createBridge）

/** 标准测试桥：指死端口、无 WS、旗标落 tmp 的 reach 假家——绝不碰真配置（影子工作区纪律） */
function makeBridge(t, { pendingItems, workBatchDetectEnabled } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-bridge-workbatch-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const pendingFile = join(home, 'pending.json')
  if (pendingItems) writeFileSync(pendingFile, JSON.stringify({ savedAt: Date.now(), items: pendingItems }))
  const forceCheckinFile = join(home, 'reach-fake', 'force-checkin.json')
  const logs = []
  const bridge = createBridge({
    cfg: {
      selfUin: '10001',
      allowGroups: ['222222222'],
      allowUsers: ['10002'],
      sessionId: 'session-test',
      promptPrefix: '【QQ】',
      onebotHttp: 'http://127.0.0.1:9', // 指死端口：绝不真发 QQ 消息
      onebotWs: '', // 不连 WS
      ...(workBatchDetectEnabled !== undefined ? { workBatchDetectEnabled } : {}),
    },
    log: (s) => logs.push(String(s)),
    sessionController: { prompt: async () => ({}), list: async () => ({ items: [] }) },
    homeDir: home,
    pendingFile,
    forceCheckinFile,
  })
  t.after(() => bridge.dispose())
  return { bridge, logs, home, forceCheckinFile }
}

/** 私聊白名单消息（dsh 路：transport.forward 内先挂起再递话，假 sessionController 立即回） */
function privateMsgEvent({ mid = 'pm-wb-1', text = '帮我看看这个' } = {}) {
  return {
    post_type: 'message',
    message_type: 'private',
    user_id: 10002,
    message_id: mid,
    time: Math.floor(Date.now() / 1000),
    sender: { nickname: '猫猫' },
    message: [{ type: 'text', data: { text } }],
  }
}

test('接线：活跃 2h+ → 安静 5min → 旗标写入；帽内（4h 窗口）不重复写', async (t) => {
  const { bridge, logs, forceCheckinFile } = makeBridge(t)
  // 活跃账走显式 now 快进：从 T0 起每分钟递话、连递 125 分钟（> 2h）
  for (let i = 0; i <= 125; i++) bridge.noteDelivered(T0 + i * MIN)
  assert.equal(bridge.workBatchState.lastActivityAt, T0 + 125 * MIN, '递话成功记活跃账')
  assert.equal(bridge.workBatchState.batchStartedAt, T0, '批内连递不换批')
  // 判定拍（显式 now）：安静 5 分钟 → fire → 旗标落盘
  const fireAt = T0 + 125 * MIN + 5 * MIN
  assert.equal(bridge.checkWorkBatch(fireAt), true)
  assert.ok(existsSync(forceCheckinFile), '旗标文件在')
  const row = JSON.parse(readFileSync(forceCheckinFile, 'utf8'))
  assert.deepEqual(row, { at: fireAt, reason: '工作批次结束' })
  assert.ok(logs.some((s) => s.includes('工作收尾例外') && s.includes('force-checkin.json')), '日志注明判定', logs.join(' | '))
  // 4 小时帽：下一拍（安静 6 分钟、仍在抓取窗内）不重写
  assert.equal(bridge.checkWorkBatch(fireAt + 1 * MIN), false, '帽内不重复写')
  assert.equal(JSON.parse(readFileSync(forceCheckinFile, 'utf8')).at, fireAt, '旗标内容没被盖')
  assert.equal(bridge.workBatchState.lastFlagWriteAt, fireAt, '帽账记下了')
})

test('接线：不足 2 小时不写', async (t) => {
  const { bridge, forceCheckinFile } = makeBridge(t)
  for (let i = 0; i <= 114; i++) bridge.noteDelivered(T0 + i * MIN) // 1.9h
  assert.equal(bridge.checkWorkBatch(T0 + 114 * MIN + 5 * MIN), false)
  assert.equal(existsSync(forceCheckinFile), false, '旗标没落')
})

test('接线：挂起未认领挡闸（话没回完不叫收尾）', async (t) => {
  const { bridge, forceCheckinFile } = makeBridge(t, {
    pendingItems: [{ key: 'q-1', userId: '10002', text: '没回完的话', turn: null, at: T0 + 129 * MIN }],
  })
  for (let i = 0; i <= 125; i++) bridge.noteDelivered(T0 + i * MIN)
  assert.equal(bridge.checkWorkBatch(T0 + 125 * MIN + 5 * MIN), false)
  assert.equal(existsSync(forceCheckinFile), false)
})

test('接线：开关关着（workBatchDetectEnabled=false）不落旗标', async (t) => {
  const { bridge, forceCheckinFile } = makeBridge(t, { workBatchDetectEnabled: false })
  for (let i = 0; i <= 125; i++) bridge.noteDelivered(T0 + i * MIN)
  assert.equal(bridge.checkWorkBatch(T0 + 125 * MIN + 5 * MIN), false)
  assert.equal(existsSync(forceCheckinFile), false)
})

test('接线：真递话路（私聊 prompt 成功）也记活跃账', async (t) => {
  const { bridge } = makeBridge(t)
  await bridge.handleOnebotEvent(privateMsgEvent())
  // transport.forward 的 promise 已 await 完成（handleOnebotEvent 内部 await）
  assert.equal(bridge.workBatchState.lastActivityAt > 0, true, '递话成功 = 活跃账记了一笔')
})

test('接线：没配旗标路径（forceCheckinFile 缺省）不跑判定也不抛', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-bridge-workbatch-nofile-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const bridge = createBridge({
    cfg: { selfUin: '10001', allowUsers: ['10002'], allowGroups: ['222222222'], onebotHttp: 'http://127.0.0.1:9', onebotWs: '' },
    log: () => {},
    sessionController: { prompt: async () => ({}), list: async () => ({ items: [] }) },
    homeDir: home,
  })
  t.after(() => bridge.dispose())
  for (let i = 0; i <= 125; i++) bridge.noteDelivered(T0 + i * MIN)
  assert.equal(bridge.checkWorkBatch(T0 + 125 * MIN + 5 * MIN), false)
})
