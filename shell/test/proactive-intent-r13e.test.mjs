/**
 * proactive-intent-r13e.test.mjs —— R13-E3 钉（2026-12-13，工程审查包 A6）：
 * created 事件重放必须过与写入同一条 schema 闸——盘上手改/损坏的 created 行
 * （status:'approved'、未知状态、异常时间戳、伪造 id、重复 id）跳过并留审计，不静默接纳；
 * 合法历史事件照常回放（版本兼容）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, appendFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIntentStore, validatePersistedIntent } from '../proactive-intent.mjs'

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'shihai-intent-r13e-'))
}

const DRAFT = (over = {}) => ({
  source: 'memory',
  reasonCode: 'remembered_commitment',
  action: 'fulfill_commitment',
  target: { channel: 'qq', scene: 'private:u1' },
  reason: { summary: '想起没聊完的话题', evidenceRefs: ['r_abc'] },
  ...over,
})

/** 直改事件账（模拟盘上手改/损坏）：向 intents.jsonl 追加一行（store 的 dir 即 proactive 目录）。 */
function injectEvent(dir, ev) {
  appendFileSync(join(dir, 'intents.jsonl'), JSON.stringify(ev) + '\n', 'utf8')
}

test('A6 主钉：created 事件携带 status:approved（手改痕迹）→ 重放跳过，不进 live intents', () => {
  const dir = tempDir()
  try {
    const logs = []
    const s = createIntentStore({ dir, now: () => 1_700_000_000_000, log: (m) => logs.push(m) })
    const forged = {
      version: 1,
      id: 'pi_forged000_999',
      dedupeKey: 'memory|remembered_commitment|private:u1|r_fake',
      source: 'memory',
      reasonCode: 'remembered_commitment',
      action: 'fulfill_commitment',
      target: { channel: 'qq', scene: 'private:u1' },
      reason: { summary: '伪造的理由', evidenceRefs: ['r_fake'] },
      createdAt: 1_700_000_000_000,
      notBefore: 0,
      expiresAt: 1_700_000_000_000 + 48 * 3600_000,
      status: 'approved', // ← 手改：跳过决策直接「已批准」
      decision: null,
      delivery: null,
      feedback: null,
      relatedTo: [],
    }
    injectEvent(dir, { v: 1, at: 1_700_000_000_000, type: 'created', intent: forged })
    const s2 = createIntentStore({ dir, now: () => 1_700_000_000_000, log: (m) => logs.push(m) })
    assert.equal(s2.get('pi_forged000_999'), null, '伪造 approved 意图不得进入 live intents')
    assert.ok(logs.some((m) => m.includes('非法 created 跳过')), '跳过必须留审计出声')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('A6 钉：expiresAt ≤ createdAt / 未知状态 / 伪造 id 形状 → 全部跳过', () => {
  const dir = tempDir()
  try {
    createIntentStore({ dir, now: () => 1_700_000_000_000 })
    const base = {
      version: 1,
      dedupeKey: 'memory|remembered_commitment|private:u1|r_x',
      source: 'memory',
      reasonCode: 'remembered_commitment',
      action: 'fulfill_commitment',
      target: { channel: 'qq', scene: 'private:u1' },
      reason: { summary: 'x', evidenceRefs: ['r_x'] },
      status: 'pending',
      decision: null, delivery: null, feedback: null, relatedTo: [],
    }
    injectEvent(dir, { v: 1, at: 1, type: 'created', intent: { ...base, id: 'pi_bad1_1', createdAt: 5_000, expiresAt: 4_000 } }) // 永不过期族
    injectEvent(dir, { v: 1, at: 1, type: 'created', intent: { ...base, id: 'pi_bad2_2', createdAt: 1_000, expiresAt: 9_000, status: 'closed' } }) // 未知初始态
    injectEvent(dir, { v: 1, at: 1, type: 'created', intent: { ...base, id: 'evil-id', createdAt: 1_000, expiresAt: 9_000 } }) // 伪造 id 形状
    const s2 = createIntentStore({ dir, now: () => 1_700_000_000_000 })
    assert.equal(s2.get('pi_bad1_1'), null)
    assert.equal(s2.get('pi_bad2_2'), null)
    assert.equal(s2.get('evil-id'), null)
    assert.equal(s2.counts().total, 0, '三条非法 created 全部被隔离')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('A6 钉：重复 id 的第二条 created 跳过（账以首条为准，不双记）', () => {
  const dir = tempDir()
  try {
    const logs = []
    const s = createIntentStore({ dir, now: () => 1_700_000_000_000, log: (m) => logs.push(m) })
    const r = s.create(DRAFT())
    assert.equal(r.created, true)
    // 把同一条 created 事件再注一遍（模拟重放窗口重复）
    const line = readFileSync(join(dir, 'intents.jsonl'), 'utf8').trim().split('\n')[0]
    appendFileSync(join(dir, 'intents.jsonl'), line + '\n', 'utf8')
    const s2 = createIntentStore({ dir, now: () => 1_700_000_000_000, log: (m) => logs.push(m) })
    assert.equal(s2.counts().total, 1, '重复 created 不重复入账')
    assert.ok(logs.some((m) => m.includes('重复 created 跳过')))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('A6 兼容钉：合法历史事件重放照常（版本不破）', () => {
  const dir = tempDir()
  try {
    const s = createIntentStore({ dir, now: () => 1_700_000_000_000 })
    const r = s.create(DRAFT())
    s.transition(r.intent.id, 'approved', { decision: 'ok' })
    // 重启重建：合法事件链完整回放
    const s2 = createIntentStore({ dir, now: () => 1_700_000_000_000 })
    const back = s2.get(r.intent.id)
    assert.equal(back.status, 'approved', '合法链 pending→approved 重放无损')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('A6 写入端同闸钉：create 产出的 intent 必然过 validatePersistedIntent（双端一致性）', () => {
  const dir = tempDir()
  try {
    const s = createIntentStore({ dir, now: () => 1_700_000_000_000 })
    const r = s.create(DRAFT())
    assert.equal(validatePersistedIntent(r.intent), true, 'create 产出直接过持久化校验')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
