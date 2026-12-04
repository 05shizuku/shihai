/**
 * proactive-decision.test.mjs —— 决策钉（R12 批 B·阶段 B，设计书 §6 + 评审约束）：
 * B1 全局关=不出同意票（未知 mode 拒）/ B2 非窗口延迟 / 人工暂停优先 / B4 会话进行中不插 /
 * B6 日限延迟 / B9 同候选决策稳定 / 阶段 B approve 的终点=决策对象（无 delivery 可调）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createDecision } from '../proactive-decision.mjs'

const INTENT = (over = {}) => ({
  id: 'pi_x_1',
  source: 'memory',
  reasonCode: 'remembered_commitment',
  target: { channel: 'qq', scene: 'private:u1' },
  action: 'fulfill_commitment',
  reason: { summary: 's', evidenceRefs: ['r_1'] },
  expiresAt: Date.now() + 3600_000,
  ...over,
})

const CFG_OK = { mode: 'observe', enabled: true, allowedWindow: { start: '00:00', end: '23:59' }, pauseOnLiveConversation: true, dailySendLimit: 1, minIntervalHours: 12, maxPendingPerTarget: 3 }

test('B1：未知 mode = 安全拒绝（坏配置不出同意票）', () => {
  const d = createDecision({ cfg: { ...CFG_OK, mode: 'turbo' } })
  const r = d.decide(INTENT(), { evidenceOk: true })
  assert.equal(r.result, 'reject')
  assert.ok(r.reasonCodes.includes('unknown_mode'))
})

test('人工暂停优先于窗口：paused=true → defer（即使窗口内）', () => {
  const d = createDecision({ cfg: CFG_OK })
  const r = d.decide(INTENT(), { evidenceOk: true, paused: true })
  assert.equal(r.result, 'defer')
  assert.ok(r.reasonCodes.includes('manual_pause'))
})

test('B2：非主动时段 → defer 且 notBefore=下次窗口起点', () => {
  // 用真实时钟造非窗口：allowedWindow 设在「昨天」区间外不可能——改用注入 now 的方式
  const fixedNow = new Date('2026-12-04T03:00:00') // 凌晨 3 点（窗口 07:30 起）
  const d = createDecision({ cfg: { ...CFG_OK, allowedWindow: { start: '07:30', end: '23:30' } }, now: () => fixedNow.getTime() })
  const r = d.decide(INTENT(), { evidenceOk: true })
  assert.equal(r.result, 'defer')
  assert.ok(r.reasonCodes.includes('outside_allowed_window'))
  assert.equal(r.notBefore, fixedNow.getTime() + (4.5 * 60 * 60_000), 'notBefore=当天 07:30')
})

test('B4：目标会话进行中 → defer（实时对话不被后台主动插入）', () => {
  const d = createDecision({ cfg: CFG_OK })
  const r = d.decide(INTENT(), { evidenceOk: true, liveConversation: true })
  assert.equal(r.result, 'defer')
  assert.ok(r.reasonCodes.includes('live_conversation'))
})

test('R4：证据不可追溯 → reject（管线预检失败兜底）', () => {
  const d = createDecision({ cfg: CFG_OK })
  const r = d.decide(INTENT(), { evidenceOk: false })
  assert.equal(r.result, 'reject')
  assert.ok(r.reasonCodes.includes('evidence_untraceable'))
})

test('B6：日限达到 → defer 到明天（B 阶段 sent 恒 0，规则在位阶段 D 生效）', () => {
  const d = createDecision({ cfg: { ...CFG_OK, dailySendLimit: 1 } })
  const r = d.decide(INTENT(), { evidenceOk: true, sentToday: 1 })
  assert.equal(r.result, 'defer')
  assert.ok(r.reasonCodes.includes('daily_send_limit'))
})

test('B9：同候选同上下文重复决策，结果与 reasonCodes 稳定（policyVersion 在票上）', () => {
  const d = createDecision({ cfg: CFG_OK })
  const ctx = { evidenceOk: true }
  const r1 = d.decide(INTENT(), ctx)
  const r2 = d.decide(INTENT(), ctx)
  assert.equal(r1.result, r2.result)
  assert.deepEqual(r1.reasonCodes, r2.reasonCodes)
  assert.equal(r1.policyVersion, 1)
  assert.equal(r2.policyVersion, 1)
})

test('阶段 B 终点：approve 的决策对象只带 result/reasonCodes/notBefore——没有 delivery 字段可调', () => {
  const d = createDecision({ cfg: CFG_OK })
  const r = d.decide(INTENT(), { evidenceOk: true })
  assert.equal(r.result, 'approve')
  const keys = Object.keys(r)
  assert.ok(keys.includes('intentId') && keys.includes('result') && keys.includes('policyVersion'))
  assert.ok(!keys.includes('deliver') && !keys.includes('send') && !keys.includes('delivery'), '决策对象不含任何投递面（约束 B 的形状证据）')
})


test('窗口 fail-closed：非法开始时间 → defer（绝不跳过时段闸）', () => {
  const d = createDecision({ cfg: { ...CFG_OK, allowedWindow: { start: '25:99', end: '23:30' } } })
  const r = d.decide(INTENT(), { evidenceOk: true })
  assert.equal(r.result, 'defer', '垃圾开始时间不能放行')
  assert.ok(r.reasonCodes.includes('invalid_allowed_window'))
})

test('窗口 fail-closed：非法结束时间 → defer', () => {
  const d = createDecision({ cfg: { ...CFG_OK, allowedWindow: { start: '07:30', end: 'abc' } } })
  const r = d.decide(INTENT(), { evidenceOk: true })
  assert.equal(r.result, 'defer')
  assert.ok(r.reasonCodes.includes('invalid_allowed_window'))
})

test('窗口 fail-closed：空窗口（两端缺失）→ defer', () => {
  const d = createDecision({ cfg: { ...CFG_OK, allowedWindow: {} } })
  const r = d.decide(INTENT(), { evidenceOk: true })
  assert.equal(r.result, 'defer')
  assert.ok(r.reasonCodes.includes('invalid_allowed_window'))
})

test('跨午夜合法窗：23:00 在 22:00-06:00 窗内 → 走 approve 路径（合法跨午夜窗不误伤）', () => {
  const fixedNow = new Date('2026-12-04T23:00:00')
  const d = createDecision({ cfg: { ...CFG_OK, allowedWindow: { start: '22:00', end: '06:00' } }, now: () => fixedNow.getTime() })
  const r = d.decide(INTENT(), { evidenceOk: true })
  assert.equal(r.result, 'approve', '合法跨午夜窗内的时刻正常放行')
})

test('跨午夜合法窗：12:00 在 22:00-06:00 窗外 → defer', () => {
  const fixedNow = new Date('2026-12-04T12:00:00')
  const d = createDecision({ cfg: { ...CFG_OK, allowedWindow: { start: '22:00', end: '06:00' } }, now: () => fixedNow.getTime() })
  const r = d.decide(INTENT(), { evidenceOk: true })
  assert.equal(r.result, 'defer')
  assert.ok(r.reasonCodes.includes('outside_allowed_window'))
})
