/**
 * shell/collaboration-store.mjs —— 协作批次的持久化索引。
 * 子任务本身仍以 subtasks.json 为事实来源；本文件只保存阶段、角色和子任务引用，不复制报告正文。
 */
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'

const STORE_VERSION = 1
const TERMINAL = new Set(['completed', 'failed', 'interrupted'])

function copy(value) { return JSON.parse(JSON.stringify(value)) }

export function createCollaborationStore(file, log = () => {}, now = () => Date.now()) {
  let data = { v: STORE_VERSION, seq: 0, runs: {} }
  try {
    if (existsSync(file)) {
      const raw = JSON.parse(readFileSync(file, 'utf8'))
      if (raw && typeof raw === 'object') data = {
        v: STORE_VERSION,
        seq: Number(raw.seq) || 0,
        runs: raw.runs && typeof raw.runs === 'object' ? raw.runs : {},
      }
    }
  } catch (err) {
    log(`协作索引读取失败（按空索引起，真话）：${String(err?.message ?? err).slice(0, 120)}`)
  }

  const save = () => {
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 })
    renameSync(tmp, file)
  }
  const event = (run, type, summary, extra = {}) => {
    run.events ??= []
    run.events.push({ at: now(), type: String(type), summary: String(summary).slice(0, 500), ...extra })
    if (run.events.length > 160) run.events = run.events.slice(-160)
  }

  return {
    file,
    create({ goal, sid = '', roles = [] } = {}) {
      const id = `collab-${++data.seq}`
      const at = now()
      const agents = {
        lead: { role: 'lead', name: '主控', status: 'coordinating', taskIds: [], note: '由当前 Amikar 会话负责规划、协调与最终汇总。' },
      }
      // 所有岗位都保留稳定席位；未选择的岗位标记 not_selected，后续自愈复测可以启用测试/审查席位。
      for (const role of ['research', 'execute', 'test', 'review']) {
        agents[role] = { role, status: roles.includes(role) ? 'queued' : 'not_selected', taskId: '', taskIds: [], report: '', error: '', startedAt: 0, finishedAt: 0 }
      }
      agents.heal = { role: 'heal', status: 'standby', taskId: '', taskIds: [], attempts: 0, report: '', error: '', startedAt: 0, finishedAt: 0 }
      const run = {
        id, goal: String(goal ?? '').trim().slice(0, 4000), sid: String(sid ?? '').slice(0, 120),
        status: 'running', stage: 'queued', roles: [...roles], agents,
        createdAt: at, updatedAt: at, completedAt: 0, healAttempts: 0, events: [],
      }
      event(run, 'created', '协作批次已创建，等待调度。')
      data.runs[id] = run
      save()
      return copy(run)
    },
    get(id) { const run = data.runs[String(id ?? '')]; return run ? copy(run) : null },
    list({ includeArchived = false } = {}) { return Object.values(data.runs).filter((r) => includeArchived || !r.archived).sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0)).map(copy) },
    archive(id) {
      const run = data.runs[String(id ?? '')]
      if (!run) throw new Error(`协作批次不存在：${String(id ?? '').slice(0, 40)}`)
      run.archived = true
      run.updatedAt = now()
      save()
      return copy(run)
    },
    setRoleModel(roleId, model) {
      const run = Object.values(data.runs).find((r) => r.agents?.[roleId])
      if (run) { run.agents[roleId].model = String(model ?? '').trim(); save() }
    },
    update(id, patch = {}, eventInfo = null) {
      const run = data.runs[String(id ?? '')]
      if (!run) throw new Error(`协作批次不存在：${String(id ?? '').slice(0, 40)}`)
      Object.assign(run, patch, { updatedAt: now() })
      if (eventInfo) event(run, eventInfo.type ?? 'update', eventInfo.summary ?? '协作状态更新。', eventInfo.extra ?? {})
      save()
      return copy(run)
    },
    updateAgent(id, role, patch = {}, eventInfo = null) {
      const run = data.runs[String(id ?? '')]
      if (!run) throw new Error(`协作批次不存在：${String(id ?? '').slice(0, 40)}`)
      const cur = run.agents?.[role]
      if (!cur) throw new Error(`协作角色不在本批次：${String(role ?? '')}`)
      run.agents[role] = { ...cur, ...patch }
      run.updatedAt = now()
      if (eventInfo) event(run, eventInfo.type ?? 'agent', eventInfo.summary ?? `${role} 状态更新。`, eventInfo.extra ?? {})
      save()
      return copy(run)
    },
    addAgentTask(id, role, taskId, status = 'running') {
      const run = data.runs[String(id ?? '')]
      if (!run) throw new Error(`协作批次不存在：${String(id ?? '').slice(0, 40)}`)
      const cur = run.agents?.[role]
      if (!cur) throw new Error(`协作角色不在本批次：${String(role ?? '')}`)
      const taskIds = Array.isArray(cur.taskIds) ? cur.taskIds : []
      if (taskId && !taskIds.includes(taskId)) taskIds.push(taskId)
      run.agents[role] = { ...cur, taskId: taskId || cur.taskId || '', taskIds, status, startedAt: cur.startedAt || now(), error: '' }
      run.updatedAt = now()
      event(run, 'agent-dispatched', `${cur.name ?? role} 已派发 · ${taskId}`, { role, taskId })
      save()
      return copy(run)
    },
    finishAgent(id, role, rec = {}) {
      const run = data.runs[String(id ?? '')]
      if (!run || !run.agents?.[role]) return null
      const cur = run.agents[role]
      const status = rec.status === 'completed' ? 'completed' : rec.status === 'interrupted' ? 'interrupted' : 'failed'
      run.agents[role] = {
        ...cur, status, report: String(rec.report ?? '').slice(0, 20000),
        error: String(rec.error ?? '').slice(0, 1000), finishedAt: Number(rec.finishedAt) || now(),
        taskId: rec.taskId || cur.taskId || '',
      }
      run.updatedAt = now()
      event(run, `agent-${status}`, `${cur.name ?? role} ${status === 'completed' ? '已完成' : status === 'interrupted' ? '中断' : '失败'}。`, { role, taskId: run.agents[role].taskId })
      save()
      return copy(run)
    },
    recoverOnStart() {
      let recovered = 0
      for (const run of Object.values(data.runs)) {
        if (!run || run.status !== 'running') continue
        run.status = 'interrupted'
        run.stage = 'interrupted'
        run.updatedAt = now()
        run.completedAt = now()
        for (const [role, agent] of Object.entries(run.agents ?? {})) {
          if (agent?.status === 'running' || agent?.status === 'queued' || agent?.status === 'coordinating') {
            run.agents[role] = { ...agent, status: 'interrupted', finishedAt: now(), error: agent.error || '壳进程重启，协作未自动续跑；请核对子任务记录后重新派发。' }
          }
        }
        event(run, 'interrupted', '壳进程重启，协作批次中断；子任务记录仍以 subtasks.json 为准。')
        recovered += 1
      }
      if (recovered) save()
      return recovered
    },
    stats() {
      const runs = Object.values(data.runs)
      return {
        total: runs.length,
        running: runs.filter((r) => r.status === 'running').length,
        awaitingLead: runs.filter((r) => r.status === 'awaiting_lead').length,
        failed: runs.filter((r) => r.status === 'failed').length,
        needsAttention: runs.filter((r) => r.status === 'needs_attention').length,
        completed: runs.filter((r) => r.status === 'completed').length,
        interrupted: runs.filter((r) => r.status === 'interrupted').length,
      }
    },
  }
}
