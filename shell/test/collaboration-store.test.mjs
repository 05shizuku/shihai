import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCollaborationStore } from '../collaboration-store.mjs'

test('协作索引：批次/角色/事件持久化，重启如实标记中断', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amikar-collab-store-'))
  const file = join(dir, 'collaborations.json')
  let now = 1000
  try {
    const store = createCollaborationStore(file, () => {}, () => ++now)
    const run = store.create({ goal: '检查项目', sid: 'web-private-companion', roles: ['research', 'execute'] })
    assert.equal(run.id, 'collab-1')
    assert.equal(run.agents.lead.status, 'coordinating')
    assert.equal(run.agents.heal.status, 'standby')
    store.updateAgent(run.id, 'research', { status: 'running' }, { type: 'start', summary: '调研开始' })
    store.addAgentTask(run.id, 'research', 'sub-1')
    store.finishAgent(run.id, 'research', { status: 'completed', report: '发现一项风险', taskId: 'sub-1' })
    store.update(run.id, { status: 'running', stage: 'execute' })
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(raw.runs['collab-1'].agents.research.report, '发现一项风险')
    assert.equal(raw.runs['collab-1'].agents.research.taskId, 'sub-1')

    const restarted = createCollaborationStore(file, () => {}, () => ++now)
    assert.equal(restarted.recoverOnStart(), 1)
    const recovered = restarted.get(run.id)
    assert.equal(recovered.status, 'interrupted')
    assert.equal(recovered.stage, 'interrupted')
    assert.equal(recovered.agents.research.status, 'completed', '已完成角色不伪装成中断')
    assert.equal(recovered.agents.execute.status, 'interrupted', '正在执行角色被如实标中断')
    assert.equal(recovered.events.at(-1).type, 'interrupted')
    assert.equal(restarted.stats().interrupted, 1)
    assert.equal(restarted.stats().completed, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
