import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCollaborationStore } from '../collaboration-store.mjs'
import { createCollaborationOps } from '../collaboration.mjs'

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function waitFor(fn, timeoutMs = 1500) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = fn()
    if (value) return value
    await delay(3)
  }
  throw new Error('等待协作批次完成超时')
}
function harness({ failRole = '', stuckRole = '', maxWaitMs = 300 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'amikar-collaboration-'))
  const store = createCollaborationStore(join(dir, 'collaborations.json'))
  const records = new Map()
  const dispatches = []
  let seq = 0
  let verificationDispatchCount = 0
  let verificationReadCount = 0
  const subtaskStore = {
    stats: () => ({ running: 0 }),
    get: (id) => {
      const rec = records.get(id)
      if (rec?.agentRole === 'test' || rec?.agentRole === 'review') {
        verificationReadCount += 1
        if (verificationDispatchCount === 2) rec.sawParallelDispatch = true
      }
      return rec
    },
  }
  const dispatchSubtask = async (args) => {
    dispatches.push(args)
    if (args.agentRole === 'test' || args.agentRole === 'review') verificationDispatchCount += 1
    if (args.agentRole === failRole) return { ok: false, note: 'mock dispatch failed' }
    const id = `sub-${++seq}`
    records.set(id, { id, status: args.agentRole === stuckRole ? 'running' : 'completed', report: `${args.agentRole} 实际报告`, completedAt: args.agentRole === stuckRole ? 0 : Date.now(), agentRole: args.agentRole })
    return { ok: true, taskId: id }
  }
  const ops = createCollaborationOps({ store, subtaskStore, dispatchSubtask, pollMs: 1, maxWaitMs })
  return { dir, store, ops, dispatches, records, get verificationDispatchCount() { return verificationDispatchCount }, get verificationReadCount() { return verificationReadCount } }
}

test('协作流水线：调研→执行→测试/审查并行，所有席位引用真实 sub_task 报告', async () => {
  const h = harness()
  try {
    const start = h.ops.start({ goal: '完整审查并修复项目', sid: 'web-private-companion' })
    assert.equal(start.status, 'running')
    const run = await waitFor(() => {
      const r = h.ops.get(start.runId)
      return r && r.status !== 'running' ? r : null
    })
    assert.equal(run.status, 'awaiting_lead')
    assert.equal(run.stage, 'awaiting_lead')
    assert.deepEqual(h.dispatches.map(x => x.agentRole), ['research', 'execute', 'test', 'review'])
    assert.equal(run.agents.research.report, 'research 实际报告')
    assert.equal(run.agents.execute.report, 'execute 实际报告')
    assert.equal(run.agents.test.report, 'test 实际报告')
    assert.equal(run.agents.review.report, 'review 实际报告')
    assert.equal(run.agents.lead.status, 'ready', '主控席位在阶段结束后进入待验收')
    assert.ok(run.agents.test.taskId)
    assert.ok(run.agents.review.taskId)
    assert.equal(h.verificationDispatchCount, 2)
    assert.ok(h.verificationReadCount >= 2)
  } finally { rmSync(h.dir, { recursive: true, force: true }) }
})

test('协作失败闭环：调研派发失败时不继续执行写任务', async () => {
  const h = harness({ failRole: 'research' })
  try {
    const start = h.ops.start({ goal: '检查问题', roles: ['research', 'execute'] })
    const run = await waitFor(() => {
      const r = h.ops.get(start.runId)
      return r && r.status !== 'running' ? r : null
    })
    assert.equal(run.status, 'needs_attention')
    assert.deepEqual(h.dispatches.map(x => x.agentRole), ['research'])
    assert.equal(run.agents.research.status, 'failed')
    assert.equal(run.agents.execute.status, 'queued')
    assert.equal(run.agents.lead.status, 'needs_attention', '异常分支必须同步更新主控席位，不能留在协调中')
  } finally { rmSync(h.dir, { recursive: true, force: true }) }
})


test('验证并行派发部分失败：另一验证席位仍完成并回报，不遗留假运行状态', async () => {
  const h = harness({ failRole: 'review' })
  try {
    const start = h.ops.start({ goal: '验证并行派发容错', roles: ['research', 'execute', 'test', 'review'] })
    const run = await waitFor(() => {
      const r = h.ops.get(start.runId)
      return r && r.status !== 'running' ? r : null
    })
    assert.equal(run.status, 'needs_attention')
    assert.equal(run.agents.test.status, 'completed')
    assert.equal(run.agents.review.status, 'failed')
    assert.equal(run.agents.review.error, 'mock dispatch failed')
    assert.equal(run.agents.lead.status, 'needs_attention')
  } finally { rmSync(h.dir, { recursive: true, force: true }) }
})

test('自愈只能人工触发且最多两轮', async () => {
  const h = harness()
  try {
    const start = h.ops.start({ goal: '验证并修复目标', roles: ['research', 'execute', 'test', 'review'] })
    await waitFor(() => h.ops.get(start.runId)?.status === 'awaiting_lead')
    const first = h.ops.heal({ runId: start.runId })
    assert.equal(first.healAttempt, 1)
    await waitFor(() => h.ops.get(start.runId)?.status === 'awaiting_lead')
    const second = h.ops.heal({ runId: start.runId })
    assert.equal(second.healAttempt, 2)
    await waitFor(() => h.ops.get(start.runId)?.status === 'awaiting_lead')
    assert.throws(() => h.ops.heal({ runId: start.runId }), /达到 2 次上限/)
    assert.equal(h.dispatches.filter(x => x.agentRole === 'heal').length, 2)
  } finally { rmSync(h.dir, { recursive: true, force: true }) }
})

test('自愈后自动重新派发测试与审查；新报告完成前不得验收', async () => {
  const h = harness()
  try {
    const start = h.ops.start({ goal: '修复后必须重新验证', roles: ['research', 'execute'] })
    await waitFor(() => h.ops.get(start.runId)?.status === 'awaiting_lead')
    const heal = h.ops.heal({ runId: start.runId })
    assert.equal(heal.healAttempt, 1)
    const run = await waitFor(() => {
      const current = h.ops.get(start.runId)
      return current && current.status !== 'running' ? current : null
    })
    assert.equal(run.status, 'awaiting_lead')
    assert.deepEqual(h.dispatches.map(x => x.agentRole), ['research', 'execute', 'heal', 'test', 'review'])
    assert.equal(run.agents.test.status, 'completed')
    assert.equal(run.agents.review.status, 'completed')
    assert.equal(run.agents.test.report, 'test 实际报告')
    assert.equal(run.agents.review.report, 'review 实际报告')
    assert.equal(h.ops.accept({ runId: start.runId }).status, 'completed')
  } finally { rmSync(h.dir, { recursive: true, force: true }) }
})

test('自愈后的测试复核失败时批次保持需处理状态', async () => {
  const h = harness({ failRole: 'test' })
  try {
    const start = h.ops.start({ goal: '复测失败不可验收', roles: ['research', 'execute'] })
    await waitFor(() => h.ops.get(start.runId)?.status === 'awaiting_lead')
    h.ops.heal({ runId: start.runId })
    const run = await waitFor(() => {
      const current = h.ops.get(start.runId)
      return current && current.status === 'needs_attention' ? current : null
    })
    assert.equal(run.agents.test.status, 'failed')
    assert.equal(run.agents.review.status, 'completed')
    assert.throws(() => h.ops.accept({ runId: start.runId }), /只有所有协作阶段正常结束/)
  } finally { rmSync(h.dir, { recursive: true, force: true }) }
})

test('并发槽位已满时拒绝新协作批次', () => {
  const h = harness()
  try {
    const blocked = createCollaborationOps({
      store: h.store,
      subtaskStore: { stats: () => ({ running: 6 }) },
      dispatchSubtask: async () => ({ ok: true, taskId: 'sub-1' }),
    })
    assert.throws(() => blocked.start({ goal: '不应启动', roles: ['research', 'execute'] }), /并发槽位已满/)
  } finally { rmSync(h.dir, { recursive: true, force: true }) }
})


test('主控验收闭环：只有待验收批次可完成，完成后统计与主控席位一致', async () => {
  const h = harness()
  try {
    const start = h.ops.start({ goal: '验收状态闭环', roles: ['research', 'execute'] })
    await waitFor(() => h.ops.get(start.runId)?.status === 'awaiting_lead')
    const result = h.ops.accept({ runId: start.runId })
    assert.equal(result.status, 'completed')
    assert.equal(h.ops.get(start.runId).agents.lead.status, 'completed')
    assert.equal(h.ops.stats().completed, 1)
    assert.throws(() => h.ops.accept({ runId: start.runId }), /只有所有协作阶段正常结束/)
  } finally { rmSync(h.dir, { recursive: true, force: true }) }
})

test('超时但底层子任务仍运行时，阻止自愈，避免并发写入', async () => {
  const h = harness({ stuckRole: 'research', maxWaitMs: 15 })
  try {
    const start = h.ops.start({ goal: '检查超时后的底层任务状态', roles: ['research', 'execute'] })
    const run = await waitFor(() => {
      const r = h.ops.get(start.runId)
      return r && r.status === 'needs_attention' ? r : null
    })
    assert.equal(run.agents.research.status, 'interrupted')
    assert.equal(h.records.get(run.agents.research.taskId).status, 'running', '模拟执行器实际仍在运行')
    assert.throws(() => h.ops.heal({ runId: start.runId }), /仍在后台运行的子任务/)
  } finally { rmSync(h.dir, { recursive: true, force: true }) }
})
