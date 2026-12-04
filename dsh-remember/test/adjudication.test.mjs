/**
 * adjudication.test.mjs —— R13.2 裁决账钉（设计书 §3 + 维护者五约束）：
 * 状态机（pending→adjudicated，无跳级）/ 重复检测 / 双轨裁决者 / 崩溃恢复（executing 续做）/
 * 值域与必填校验。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAdjudicationLedger, ADJUDICATION_DECISIONS } from '../lib/adjudication.js'

function makeLedger(execute) {
  const dir = mkdtempSync(join(tmpdir(), 'adj-'))
  const ledger = createAdjudicationLedger({ dir, log: () => {}, now: () => 1_800_000_000_000, execute })
  return { ledger, dir }
}

test('状态机：detected 即 pending；keep_anchor 裁决闭环', () => {
  const { ledger, dir } = makeLedger()
  try {
    const r = ledger.detect({ anchorId: 'r_anchor', challengerId: 'r_new', anchorText: '旧事实', challengerText: '新事实', challengerStatus: 'verified', ruleHits: ['same_slot'] })
    assert.equal(r.created, true)
    assert.equal(r.record.status, 'pending', 'detected 即 pending（无跳级路径）')
    // 裁决 keep_anchor
    const a = ledger.adjudicate(r.eventId, { decision: 'keep_anchor', adjudicator: 'amikar', reason: '挑战者证据不足' })
    assert.equal(a.ok, true)
    const rec = ledger.get(r.eventId)
    assert.equal(rec.status, 'adjudicated')
    assert.equal(rec.decision, 'keep_anchor')
    assert.equal(rec.adjudicator, 'amikar')
    assert.ok(rec.resolvedAt > 0, '裁决时间留痕')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('约束1：不能从 detected 直接跳 replace——必须走裁决记录（executing→adjudicated 全留痕）', () => {
  const { ledger, dir } = makeLedger(() => true)
  try {
    const r = ledger.detect({ anchorId: 'a', challengerId: 'c', challengerStatus: 'verified' })
    const a = ledger.adjudicate(r.eventId, { decision: 'replace_anchor', adjudicator: 'maintainer', reason: '证据确凿' })
    assert.equal(a.ok, true)
    // 事件账三段全在：detected → executing → adjudicated
    const evs = readFileSync(join(dir, 'anchor-adjudications.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    assert.deepEqual(evs.map((e) => e.type), ['detected', 'executing', 'adjudicated'], '三段事件链完整（无跳级）')
    assert.equal(evs[1].decision, 'replace_anchor')
    assert.equal(evs[2].recovered ?? false, false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('约束4：重复检测——同锚同挑战者未终态不重复建', () => {
  const { ledger, dir } = makeLedger()
  try {
    const r1 = ledger.detect({ anchorId: 'a', challengerId: 'c', challengerStatus: 'unchecked' })
    const r2 = ledger.detect({ anchorId: 'a', challengerId: 'c', challengerStatus: 'unchecked' })
    assert.equal(r1.created, true)
    assert.equal(r2.created, false, '重复候选不重复建')
    assert.equal(r2.eventId, r1.eventId)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('约束校验：decision 值域 / adjudicator 必填 / reason 必填 / 重复裁决拒绝', () => {
  const { ledger, dir } = makeLedger(() => true)
  try {
    const r = ledger.detect({ anchorId: 'a', challengerId: 'c', challengerStatus: 'verified' })
    assert.equal(ledger.adjudicate(r.eventId, { decision: 'auto_send', adjudicator: 'x', reason: 'y' }).ok, false, 'decision 值域拒')
    assert.equal(ledger.adjudicate(r.eventId, { decision: 'keep_anchor', reason: 'y' }).ok, false, 'adjudicator 必填')
    assert.equal(ledger.adjudicate(r.eventId, { decision: 'keep_anchor', adjudicator: 'amikar' }).ok, false, 'reason 必填')
    const ok = ledger.adjudicate(r.eventId, { decision: 'keep_anchor', adjudicator: 'maintainer', reason: '证据不足保留' })
    assert.equal(ok.ok, true)
    const again = ledger.adjudicate(r.eventId, { decision: 'replace_anchor', adjudicator: 'maintainer', reason: '改主意' })
    assert.equal(again.ok, false, '已裁决不重复裁决')
    assert.match(again.why, /不重复裁决/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('阻塞验收项：executing 中断 → recover() 续做节点变更并补完成事件（幂等）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'adj-rec-'))
  try {
    // 执行器带外部副作用计数（模拟节点变更）——第一次注入时故意失败一半
    let externalMutations = 0
    let failExecution = false
    const ledger = createAdjudicationLedger({
      dir,
      log: () => {},
      now: () => 1_800_000_000_000,
      execute: ({ decision }) => {
        if (failExecution) return false
        externalMutations++
        return true
      },
    })
    const r = ledger.detect({ anchorId: 'a', challengerId: 'c', challengerStatus: 'verified' })
    failExecution = true // 模拟节点变更时进程崩溃（executing 已落账、完成事件未落）
    const broken = ledger.adjudicate(r.eventId, { decision: 'replace_anchor', adjudicator: 'amikar', reason: '证据确凿' })
    assert.equal(broken.ok, false, '执行失败如实返回失败')
    // 崩溃后重启：新 ledger 实例 + 正常执行器 → recover 续做
    failExecution = false
    const ledger2 = createAdjudicationLedger({
      dir,
      log: () => {},
      now: () => 1_800_000_100_000,
      execute: () => { externalMutations++; return true },
    })
    const rec = ledger2.recover()
    assert.equal(rec.stuck, 1, '发现 1 个 executing 残事务')
    assert.equal(rec.recovered.length, 1, '恢复 1 个')
    const done = ledger2.get(r.eventId)
    assert.equal(done.status, 'adjudicated', '恢复后补完成事件')
    assert.equal(done.decision, 'replace_anchor')
    // 再 recover 一次：无残事务（幂等——不会重复执行已完成的裁决）
    const again = ledger2.recover()
    assert.equal(again.stuck, 0, '无残事务（幂等）')
    assert.ok(externalMutations >= 1, '节点变更执行器至少跑过一次（幂等续做）')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('值域常量导出：三种显式裁决（设计书 §3.3）', () => {
  assert.deepEqual(ADJUDICATION_DECISIONS, ['keep_anchor', 'replace_anchor', 'split_memory'])
})
