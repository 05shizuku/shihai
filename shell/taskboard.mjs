/**
 * shell/taskboard.mjs —— 识海任务卡系统（M2.5/M3，青云川任务卡设计×DSH 任务板 CAS 语义）：
 *   任务卡 = 最小可执行单元：目标（subject/description）、验收（acceptance）、作用域（scopePaths）、
 *   禁止项（forbidden）——她与维护者都能下发与流转，闭环在识海内部（不依赖 DSH agent-team——
 *   团队引擎在 DSH 侧是施工位；识海自己的日常任务卡住自己的家）。
 *
 * 存储：<shellDir>/tasks.json（atomicWriteJson 原子写；形状 {v:1, nextId, tasks:[...]}）。
 * 状态机：pending → in_progress → done | cancelled；reopen 回 pending。
 * CAS：每次变更带 expectedRevision（不符 TASK_STALE）——她与维护者不互相覆盖。
 * blockedBy：进 in_progress 前置检查（依赖全 done 才放行；done 自动解锁依赖者）。
 * owner：'amikar'（她建的/她认领的）| '维护者'（REST 建的）。
 */

import { join } from 'node:path'
import { atomicWriteJson, readJsonSafe } from '../dsh-remember/lib/store.js'

const TRANSITIONS = {
  claim: ['pending', 'in_progress'],
  start: ['pending', 'in_progress'],
  done: ['in_progress', 'done'],
  cancel: ['pending', 'cancelled'],
  reopen: ['done', 'pending'],
  reopenCancel: ['cancelled', 'pending'],
}

export function createTaskboard({ shellDir, log = () => {}, now = () => Date.now() } = {}) {
  const file = join(shellDir, 'tasks.json')

  function load() {
    const saved = readJsonSafe(file, null)
    if (saved && saved.v === 1 && Array.isArray(saved.tasks)) {
      return { nextId: Number(saved.nextId) || 1, tasks: saved.tasks }
    }
    return { nextId: 1, tasks: [] }
  }

  function save(state) {
    atomicWriteJson(file, { v: 1, nextId: state.nextId, tasks: state.tasks })
  }

  function find(state, id) {
    return state.tasks.find((t) => t.id === id) ?? null
  }

  function depsOpen(state, t) {
    return (t.blockedBy ?? []).filter((d) => {
      const dep = find(state, d)
      return dep && dep.status !== 'done'
    })
  }

  function list() {
    return load().tasks
  }

  function create({ subject, description = '', acceptance = '', scopePaths = [], forbidden = [], blockedBy = [], owner = '维护者' } = {}) {
    if (!subject || !String(subject).trim()) throw new Error('subject 缺——任务卡要有目标（最小可执行单元的第一要素）。')
    const state = load()
    const id = `task-${state.nextId}`
    state.nextId += 1
    const t = {
      id,
      revision: 1,
      subject: String(subject).slice(0, 300),
      description: String(description ?? '').slice(0, 4000),
      acceptance: String(acceptance ?? '').slice(0, 2000),
      scopePaths: Array.isArray(scopePaths) ? scopePaths.map(String).slice(0, 20) : [],
      forbidden: Array.isArray(forbidden) ? forbidden.map(String).slice(0, 20) : [],
      status: 'pending',
      owner,
      blockedBy: Array.isArray(blockedBy) ? blockedBy.map(String).slice(0, 10) : [],
      createdAt: now(),
      updatedAt: now(),
    }
    state.tasks.push(t)
    save(state)
    log(`任务卡：${id} 已建（${t.subject.slice(0, 40)}）by ${owner}。`)
    return t
  }

  function update({ id, expectedRevision, action, owner = '维护者', patch = {} } = {}) {
    const state = load()
    const t = find(state, id)
    if (!t) throw new Error(`任务卡不在：${id}`)
    if (Number(expectedRevision) !== t.revision) {
      const e = new Error(`revision 过期（当前 ${t.revision}，传入 ${expectedRevision}）——读最新再改（CAS，她与维护者不互相覆盖）。`)
      e.code = 'TASK_STALE'
      throw e
    }
    const act = String(action)
    if (act === 'edit') {
      if (patch.subject != null) t.subject = String(patch.subject).slice(0, 300)
      if (patch.description != null) t.description = String(patch.description).slice(0, 4000)
      if (patch.acceptance != null) t.acceptance = String(patch.acceptance).slice(0, 2000)
      t.updatedAt = now()
      t.revision += 1
      save(state)
      log(`任务卡：${id} 已编辑（by ${owner}）。`)
      return t
    }
    const tr = TRANSITIONS[act]
    if (!tr) throw new Error(`未知动作：${act}（claim/done/cancel/reopen/reopenCancel/edit）`)
    if (t.status !== tr[0]) throw new Error(`状态不匹配：${t.id} 现为 ${t.status}，${act} 需 ${tr[0]}`)
    if (act === 'claim') {
      const open = depsOpen(state, t)
      if (open.length) throw new Error(`依赖未完成：${open.join('、')}——先等它们 done（或改 blockedBy）。`)
      t.owner = owner
    }
    t.status = tr[1]
    t.updatedAt = now()
    t.revision += 1
    save(state)
    log(`任务卡：${id} ${act} → ${t.status}（by ${owner}）。`)
    return t
  }

  function remove(id) {
    const state = load()
    const t = find(state, id)
    if (!t) throw new Error(`任务卡不在：${id}`)
    state.tasks = state.tasks.filter((x) => x.id !== id)
    save(state)
    log(`任务卡：${id} 已删除（${t.subject.slice(0, 40)}）。`)
    return { id, subject: t.subject }
  }

  function stats() {
    const ts = load().tasks
    return {
      total: ts.length,
      pending: ts.filter((t) => t.status === 'pending').length,
      inProgress: ts.filter((t) => t.status === 'in_progress').length,
      done: ts.filter((t) => t.status === 'done').length,
    }
  }

  return { list, create, update, remove, stats }
}
