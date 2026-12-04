/**
 * proactive-intent.test.mjs —— 意图账钉（R12 批 B·阶段 B，设计书 §3/§4/§11）：
 * 显式状态机（非法跳转拒）/ 去重（活意图合并、终态新证据可关联新建）/ 重启恢复（事件账重放）/
 * 过期批量关（不复活）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIntentStore, assertTransition, dedupeKeyOf, INTENT_STATUSES } from '../proactive-intent.mjs'

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'shihai-intent-'))
}

const DRAFT = (over = {}) => ({
  source: 'memory',
  reasonCode: 'remembered_commitment',
  action: 'fulfill_commitment',
  target: { channel: 'qq', scene: 'private:u1' },
  reason: { summary: '想起没聊完的话题', evidenceRefs: ['r_abc'] },
  ...over,
})

test('状态机：合法链 pending→approved 通过；非法跳转 pending→sent 拒绝', () => {
  assertTransition('pending', 'approved')
  assertTransition('approved', 'delivering')
  assertTransition('delivering', 'sent')
  assertTransition('sent', 'observing')
  assertTransition('observing', 'closed')
  assert.throws(() => assertTransition('pending', 'sent'), /非法跳转/, 'pending 直跳 sent 必须拒')
  assert.throws(() => assertTransition('rejected', 'approved'), /非法跳转/, '终态不可复活')
})

test('建意图：字段齐 → 建成 pending；缺证据/缺目标拒建（不允许没有理由的主动）', () => {
  const dir = tempDir()
  try {
    const s = createIntentStore({ dir, now: () => 1_700_000_000_000 })
    const r = s.create(DRAFT())
    assert.equal(r.created, true)
    assert.equal(r.intent.status, 'pending')
    assert.match(r.intent.id, /^pi_/)
    assert.throws(() => s.create(DRAFT({ reason: { summary: 'x', evidenceRefs: [] } })), /evidenceRefs/, '缺证据拒建')
    assert.throws(() => s.create(DRAFT({ target: { channel: 'qq', scene: '' } })), /target\.scene/, '目标不明拒建')
    assert.throws(() => s.create(DRAFT({ source: 'guess' })), /source 不在值域/, '来源不在枚举拒建')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('去重：同 key 活意图拒建（合并语义）；新证据（不同 key）可建', () => {
  const dir = tempDir()
  try {
    const s = createIntentStore({ dir, now: () => 1_700_000_000_000 })
    const r1 = s.create(DRAFT())
    assert.equal(r1.created, true)
    const r2 = s.create(DRAFT()) // 同 source/reasonCode/target/证据 → 同 key
    assert.equal(r2.created, false, '活意图撞 key 拒建')
    assert.equal(r2.existingId, r1.intent.id)
    const r3 = s.create(DRAFT({ reason: { summary: '新证据', evidenceRefs: ['r_new'] } }))
    assert.equal(r3.created, true, '不同证据 = 不同 key = 可建（新证据出关联新意图）')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('终态撞 key：可新建且带 relatedTo（关联记录，不复活旧意图）', () => {
  const dir = tempDir()
  try {
    const s = createIntentStore({ dir, now: () => 1_700_000_000_000 })
    const r1 = s.create(DRAFT())
    s.transition(r1.intent.id, 'rejected') // 终态
    const r2 = s.create(DRAFT({ relatedTo: [r1.intent.id] }))
    assert.equal(r2.created, true, '终态后允许新建（rejected ≠ 永久禁止同类理由）')
    assert.deepEqual(r2.intent.relatedTo, [r1.intent.id], '关联记录在账')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('重启恢复：新 store 从事件账重放，意图状态逐位一致（不复活已终态）', () => {
  const dir = tempDir()
  try {
    const s1 = createIntentStore({ dir, now: () => 1_700_000_000_000 })
    const a = s1.create(DRAFT())
    s1.create(DRAFT({ reasonCode: 'meaningful_followup', action: 'continue_topic', reason: { summary: 'b', evidenceRefs: ['row@1'] }, source: 'session' }))
    s1.transition(a.intent.id, 'approved')
    s1.transition(a.intent.id, 'expired')
    // 模拟重启：全新 store 同目录
    const s2 = createIntentStore({ dir, now: () => 1_700_000_100_000 })
    assert.equal(s2.list().length, 2, '两笔意图都在')
    const recovered = s2.get(a.intent.id)
    assert.equal(recovered.status, 'expired', '已终态的恢复后仍是终态（不复活）')
    assert.equal(s2.list({ status: 'pending' }).length, 1, 'pending 的照旧 pending')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('expireDue：到期意图批量关 expired；未到期不动', () => {
  const dir = tempDir()
  try {
    let t = 1_700_000_000_000
    const s = createIntentStore({ dir, now: () => t })
    const a = s.create(DRAFT({ expiresAt: t + 1000 }))
    const b = s.create(DRAFT({ source: 'session', reasonCode: 'meaningful_followup', action: 'continue_topic', reason: { summary: 'b', evidenceRefs: ['row@2'] }, expiresAt: t + 999_999 }))
    t += 2000 // 时间前进：a 过期
    const closed = s.expireDue()
    assert.deepEqual(closed, [a.intent.id])
    assert.equal(s.get(a.intent.id).status, 'expired')
    assert.equal(s.get(b.intent.id).status, 'pending', '未到期不动')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
