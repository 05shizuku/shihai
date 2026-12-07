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
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { atomicWriteJson, readJsonSafe } from '../dsh-remember/lib/store.js'

const TRANSITIONS = {
  claim: ['pending', 'in_progress'],
  start: ['pending', 'in_progress'],
  done: ['in_progress', 'done'],
  cancel: ['pending', 'in_progress', 'cancelled'], // M4（评审 MEDIUM）：进行中的卡也能放弃（曾只许 pending——claim 后死等 done）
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

  function create({ subject, description = '', acceptance = '', scopePaths = [], forbidden = [], blockedBy = [], targetSid = '', evidence = false, owner = '维护者', sourceMid = '', sourceSid = '' } = {}) {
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
      targetSid: String(targetSid ?? '').slice(0, 120), // v1.8.1 派给哪个会话（web 家族 sid；空=默认同伴册）
      sourceMid: String(sourceMid ?? '').slice(0, 80), // 2026-12-07（superagent 领域借鉴）：源消息 mid——这张卡从哪句话开的（回话路由+审计）
      sourceSid: String(sourceSid ?? '').slice(0, 120),
      evidence: evidence === true, // M-C-3 证据门禁标记（true=完成前必附报告+证据文件 SHA-256）
      blockedBy: Array.isArray(blockedBy) ? blockedBy.map(String).slice(0, 10) : [],
      execution: null, // { startedAt, dispatched } —— 认领触发后记录（运行轨迹锚点）
      createdAt: now(),
      updatedAt: now(),
    }
    // M3（评审 MEDIUM）：blockedBy 悬空 id 曾静默当已满足（依赖名打错=依赖悄悄失效）
    const missing = (t.blockedBy ?? []).filter((d) => !state.tasks.some((x) => x.id === d))
    if (missing.length) throw new Error(`blockedBy 里有不存在的任务 id：${missing.join('、')}——先建它们或删掉这行依赖。`)
    state.tasks.push(t)
    save(state)
    log(`任务卡：${id} 已建（${t.subject.slice(0, 40)}）by ${owner}${t.targetSid ? ' → ' + t.targetSid : ''}。`)
    return t
  }

  /** M-C-3 证据门禁（任务书终局验收 5 的识海版）：done 前——①evidence:true 的卡必须有执行报告；
   *  ②报告里的「[证据: <path>]」标记自动算 SHA-256 附 execution.evidence（文件在才算证据，缺文件=门禁驳回）。
   *  非证据卡（evidence 未标）不受限——查账/汇报类任务不误伤。 */
  function collectEvidence(t) {
    const marks = String(t.execution?.report ?? '').match(/\[证据:\s*([^\]\n]+)\]/g) ?? []
    const out = []
    for (const m of marks) {
      const p = m.replace(/^\[证据:\s*/, '').replace(/\]$/, '').trim()
      if (!p || !existsSync(p)) return { ok: false, missing: p }
      out.push({ path: p, sha256: createHash('sha256').update(readFileSync(p)).digest('hex') })
    }
    return { ok: true, evidence: out }
  }

  function update({ id, expectedRevision, action, owner = '维护者', patch = {}, targetSid = '', report = '' } = {}) {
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
      if (patch.targetSid != null) t.targetSid = String(patch.targetSid).slice(0, 120)
      if (patch.waitingOn != null) t.waitingOn = String(patch.waitingOn).slice(0, 300) // 2026-12-07：等人什么（空串=清）——面板「需人优先」的数据源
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
      if (targetSid) t.targetSid = String(targetSid).slice(0, 120) // 认领时可指定派给哪个会话
    }
    if ((act === 'reopen' || act === 'reopenCancel') && t.execution) {
      delete t.execution.report // M-C 复审 F3-②：重开的卡不带上一轮的旧报告（防误读——新一轮干完再写新的）
      delete t.execution.finishedAt
      delete t.execution.evidence // T6（评审 LOW）：重开清旧证据（重做后旧 SHA-256 不该再挂卡上）
    }
    t.status = tr[1]
    if (act === 'done') {
      // M-C-4 报告回卡：完成时附执行报告（她/子循环干了什么、结果如何——卡上留档，维护者在视图里看）
      if (report && String(report).trim()) {
        t.execution = { ...(t.execution ?? {}), report: String(report).slice(0, 4000), finishedAt: now() }
      }
      // M-C-3 证据门禁：evidence:true 的卡——①报告必附（无报告=驳回）②报告里的 [证据: path] 自动算 SHA-256
      if (t.evidence === true) {
        if (!String(t.execution?.report ?? '').trim()) {
          const e = new Error(`证据门禁：这张卡标了要证据（evidence），完成前必须附执行报告（干了什么/结果如何/证据文件路径）。`)
          e.code = 'EVIDENCE_REQUIRED'
          throw e
        }
        const ev = collectEvidence(t)
        if (!ev.ok) {
          const e = new Error(`证据门禁：报告里标了 [证据: ${ev.missing}] 但文件不在盘上——证据必须真实存在（哈希才算数）。`)
          e.code = 'EVIDENCE_MISSING'
          throw e
        }
        // T1（评审 HIGH）：零证据报告曾绕过门禁——evidence:true 就必须真有证据（只有报告没有 [证据: path] 标记=驳回）
        if (!ev.evidence.length) {
          const e = new Error(`证据门禁：报告里没有任何 [证据: 路径] 标记——evidence 卡要求真实证据文件（SHA-256 入账），光有报告不算。`)
          e.code = 'EVIDENCE_EMPTY'
          throw e
        }
        t.execution.evidence = ev.evidence
      }
    }
    t.updatedAt = now()
    t.revision += 1
    save(state)
    log(`任务卡：${id} ${act} → ${t.status}${act === 'done' && report ? '（附报告）' : ''}（by ${owner}）。`)
    return t
  }

  function markDispatched(id, targetSid) {
    // 执行锚点：认领触发成功后落卡（运行轨迹：从这张卡触发的会话与时刻——任务卡详情/轨迹视图用）
    const state = load()
    const t = find(state, id)
    if (!t) return
    // T2（评审 MEDIUM）：合并写入（曾整体替换冲掉 done 附的 report/evidence）+ revision bump（曾 CAS 盲区）
    t.execution = { ...(t.execution ?? {}), sid: String(targetSid ?? t.targetSid ?? ''), startedAt: now(), dispatched: true }
    t.revision += 1
    t.updatedAt = now()
    save(state)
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

  return { list, create, update, remove, markDispatched, stats }
}
