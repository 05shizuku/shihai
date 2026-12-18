/**
 * shell/collaboration.mjs —— Amikar 分阶段多智能体协作编排。
 * 阶段：调研（只读）→ 执行（受控写）→ 测试 + 审查（并行）→ 主控汇总。
 * 自愈不自动写盘；必须由维护者单独触发，最多两次。
 * 每个 worker 都走 tools 的 sub_task async 分支，因此复用 subtasks.json、usage.jsonl、预算闸和完成总线。
 */
import { join, dirname } from 'node:path'
import { readFileSync } from 'node:fs'
import { atomicWriteJson } from '../dsh-remember/lib/store.js'
import { getAgentRole, normalizeCollaborationRoles, publicAgentRoles, HEAL_MAX_ATTEMPTS } from './agent-roles.mjs'

const TERMINAL = new Set(['completed', 'failed', 'interrupted'])
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function reportOf(rec) {
  if (!rec) return ''
  if (rec.status === 'completed') return String(rec.report ?? '')
  return `子任务 ${rec.id ?? ''} 状态=${rec.status ?? '未知'}；${rec.error ?? rec.note ?? '没有报告。'}`
}

export function createCollaborationOps({ store, subtaskStore, dispatchSubtask, log = () => {}, now = () => Date.now(), pollMs = 700, maxWaitMs = 35 * 60_000, notifyLead = null } = {}) {
  if (!store || !subtaskStore || typeof dispatchSubtask !== 'function') throw new Error('协作编排器缺少 store / subtaskStore / dispatchSubtask。')
  const active = new Map()

  async function dispatchRole(runId, roleId, { context = '', goal = '', sid = '' } = {}) {
    const role = getAgentRole(roleId)
    if (!role || role.id === 'lead') throw new Error(`不允许派发这个角色：${roleId}`)
    store.updateAgent(runId, roleId, { status: 'running', startedAt: now(), error: '', report: '' }, { type: 'agent-start', summary: `${role.name} 开始工作。`, extra: { role: roleId } })
    const prompt = [
      `【协作目标】\n${goal || store.get(runId)?.goal || ''}`,
      `【你的岗位】${role.title}\n${role.mission}`,
      '【协作协议】只处理分配给你的职责；不要假设其他角色已完成；把可复核证据和未解决问题交回主控。不得伪造工具执行、文件修改或测试结果。',
    ].join('\n\n')
    try {
      const receipt = await dispatchSubtask({
        goal: prompt,
        context: String(context ?? '').slice(0, 12000),
        readonly: role.readonly,
        maxRounds: (role.readonly ? 12 : 8), // 2026-12-07 修：只读角色的活是读与分析——8 轮读不完大文件（sub-48 实证 43%）
        sid,
        mode: 'async',
        agentRole: roleId,
        collaborationId: runId,
      })
      if (!receipt || receipt.ok === false || !receipt.taskId) {
        const note = String(receipt?.note ?? '子任务派发没有返回 taskId。').slice(0, 500)
        store.finishAgent(runId, roleId, { status: 'failed', error: note, finishedAt: now() })
        throw new Error(`${role.name} 派发失败：${note}`)
      }
      store.addAgentTask(runId, roleId, String(receipt.taskId), 'running')
      return String(receipt.taskId)
    } catch (err) {
      const note = String(err?.message ?? err).slice(0, 500)
      const latest = store.get(runId)?.agents?.[roleId]
      if (latest?.status === 'running') store.finishAgent(runId, roleId, { status: 'failed', error: note, finishedAt: now() })
      throw err
    }
  }

  async function waitRole(runId, roleId, taskId) {
    const started = now()
    while (now() - started < maxWaitMs) {
      const rec = subtaskStore.get(taskId)
      if (rec && TERMINAL.has(String(rec.status))) {
        store.finishAgent(runId, roleId, {
          status: rec.status,
          report: rec.report ?? '',
          error: rec.error ?? rec.note ?? '',
          taskId,
          finishedAt: rec.completedAt ?? rec.updatedAt ?? now(),
        })
        return rec
      }
      await sleep(pollMs)
    }
    const error = `等待子任务超时（${Math.round(maxWaitMs / 60000)} 分钟）；子任务可能仍在后台运行，请查看委派执行页。`
    store.finishAgent(runId, roleId, { status: 'interrupted', error, taskId, finishedAt: now() })
    return { id: taskId, status: 'interrupted', error }
  }

  function runningChildTasks(run) {
    const pending = []
    for (const [roleId, agent] of Object.entries(run?.agents ?? {})) {
      if (roleId === 'lead') continue
      const ids = [...new Set([...(Array.isArray(agent?.taskIds) ? agent.taskIds : []), agent?.taskId].filter(Boolean))]
      for (const taskId of ids) {
        const rec = subtaskStore.get?.(taskId)
        if (rec?.status === 'running' || (agent?.status === 'running' && !rec)) pending.push({ role: roleId, taskId })
      }
    }
    return pending
  }

  async function runOne(runId, roleId, context = '') {
    const run = store.get(runId)
    const taskId = await dispatchRole(runId, roleId, { context, goal: run.goal, sid: run.sid })
    return await waitRole(runId, roleId, taskId)
  }

  async function runPipeline(runId) {
    const run = store.get(runId)
    const selected = new Set(run.roles)
    const outputs = []
    try {
      store.update(runId, { stage: 'research' }, { type: 'stage', summary: '阶段一：调研。' })
      if (selected.has('research')) {
        const rec = await runOne(runId, 'research')
        outputs.push(`【调研报告】\n${reportOf(rec)}`)
        if (rec.status !== 'completed') throw new Error('调研阶段没有正常完成，后续写操作已停止。')
      }

      if (selected.has('execute')) {
        store.update(runId, { stage: 'execute' }, { type: 'stage', summary: '阶段二：执行。' })
        const rec = await runOne(runId, 'execute', outputs.join('\n\n'))
        outputs.push(`【执行报告】\n${reportOf(rec)}`)
        if (rec.status !== 'completed') throw new Error('执行阶段没有正常完成，后续验证仍需人工检查。')
      }

      const verifyRoles = ['test', 'review'].filter((id) => selected.has(id))
      if (verifyRoles.length) {
        store.update(runId, { stage: 'verification' }, { type: 'stage', summary: '阶段三：测试与审查并行。' })
        const dispatchResults = await Promise.all(verifyRoles.map(async (roleId) => {
          try {
            const taskId = await dispatchRole(runId, roleId, { context: outputs.join('\n\n'), goal: run.goal, sid: run.sid })
            return { roleId, taskId }
          } catch (err) {
            return { roleId, error: String(err?.message ?? err).slice(0, 500) }
          }
        }))
        const results = await Promise.all(dispatchResults.map(async ({ roleId, taskId, error }) => {
          if (error) return { roleId, rec: { id: '', status: 'failed', error } }
          return { roleId, rec: await waitRole(runId, roleId, taskId) }
        }))
        for (const { roleId, rec } of results) outputs.push(`【${getAgentRole(roleId).name}报告】\n${reportOf(rec)}`)
      }

      const final = store.get(runId)
      const failed = Object.values(final.agents ?? {}).some((a) => ['failed', 'interrupted'].includes(a?.status))
      // 2026-12-07 修（审查席 F1·主控 grep 核实成立）：空报告不得进 awaiting_lead——动作有结论无=没交付
      const emptyReports = Object.entries(final.agents ?? {}).filter(([k, a]) => k !== 'lead' && a?.status === 'completed' && !String(a.report ?? '').trim())
      const hasBlocker = failed || emptyReports.length > 0
      store.updateAgent(runId, 'lead', {
        status: failed ? 'needs_attention' : 'ready',
        finishedAt: now(),
        note: failed ? '有角色未正常完成，等待检查。' : '各阶段已结束，等待主控汇总与最终验收。',
      }, { type: 'lead-ready', summary: failed ? '主控收到异常结果，准备检查。' : '主控收到全部角色报告，准备验收。' })
      store.update(runId, {
        status: failed ? 'needs_attention' : 'awaiting_lead',
        stage: failed ? 'needs_attention' : 'awaiting_lead',
        completedAt: now(),
      }, { type: hasBlocker ? 'needs-attention' : 'ready-for-lead', summary: hasBlocker ? (failed ? '有角色失败或中断' : '有角色交了空报告（' + emptyReports.map(([k]) => k).join('、') + '）') + '，等待处理。' : '协作阶段完成，等待主控汇总与最终验收。' })
      // 2026-12-07 修（她的验收报告：「主智能体没有接收到团体的信息」）：批次终态聚合唤醒主会话——每批一次，不逐角色刷屏
      try { notifyLead?.(store.get(runId), { stage: failed ? 'needs_attention' : 'awaiting_lead', failed }) } catch (err) { log(`协作批次唤醒主会话失败（真话）：${String(err?.message ?? err).slice(0, 120)}`) }
    } catch (err) {
      const message = String(err?.message ?? err).slice(0, 1000)
      log(`协作批次 ${runId} 停止：${message}`)
      store.updateAgent(runId, 'lead', { status: 'needs_attention', finishedAt: now(), note: '协作阶段提前停止；需要检查失败原因。' }, { type: 'lead-needs-attention', summary: '主控已接到停止原因，等待维护者检查。' })
      store.update(runId, { status: 'needs_attention', stage: 'needs_attention', completedAt: now(), error: message }, { type: 'pipeline-stopped', summary: message })
    } finally {
      active.delete(runId)
    }
  }

  /**
   * 角色模型运行时映射（R14-S1 审查轮下沉）：role-models.json 的持久化面。
   * 写面在 ops 层——web.mjs 保持「唯一写 = web-token」（D0-4 家族钉，web.test.mjs:679/927）；
   * 顺带修掉旧实现的脏成功：原 web.mjs 里 collaborationStore 不在作用域，写完文件
   * 同步运行中批次时必抛 ReferenceError（回执 400 但文件已落盘）。
   */
  function saveRoleModel({ roleId, model } = {}) {
    const role = String(roleId ?? '').trim()
    if (!role) throw new Error('roleId 缺。')
    const file = join(dirname(store.file), 'role-models.json')
    let data = {}
    try { data = JSON.parse(readFileSync(file, 'utf8')) } catch { }
    data[role] = String(model ?? '')
    atomicWriteJson(file, data, 0o600)
    // 同步更新当前运行中批次的 agents（内存即所见；批次落盘走 store 自己的账）
    for (const run of (store.list?.() ?? [])) {
      if (run.agents?.[role]) { run.agents[role].model = String(model ?? '') }
    }
    return { ok: true, roleId: role, model: String(model ?? ''), note: '角色模型已保存（role-models.json）。' }
  }

  function start({ goal, sid = '', roles } = {}) {
    const cleanGoal = String(goal ?? '').trim().slice(0, 4000)
    if (!cleanGoal) throw new Error('协作目标不能为空。')
    const selected = normalizeCollaborationRoles(roles)
    const running = Number(subtaskStore.stats?.().running ?? 0)
    if (running >= 6) throw new Error(`子智能体并发槽位已满（${running}/6），请等现有任务结束后再启动。`)
    const run = store.create({ goal: cleanGoal, sid: String(sid ?? ''), roles: selected })
    active.set(run.id, true)
    // 背景推进，但任务与结果立即持久化；不把 HTTP 请求挂到模型运行结束。
    void runPipeline(run.id).catch((err) => {
      const message = String(err?.message ?? err).slice(0, 1000)
      log(`协作批次 ${run.id} 未捕获异常：${message}`)
      try {
        store.updateAgent(run.id, 'lead', { status: 'needs_attention', finishedAt: now(), note: '协作编排发生未捕获异常。' }, { type: 'lead-needs-attention', summary: '主控已接到未捕获异常。' })
        store.update(run.id, { status: 'needs_attention', stage: 'needs_attention', error: message, completedAt: now() }, { type: 'pipeline-error', summary: message })
      } catch { }
      active.delete(run.id)
    })
    return { ok: true, runId: run.id, status: 'running', roles: selected, note: '协作批次已建立；调研→执行→测试/审查按阶段运行。派发成功不代表已经完成。' }
  }

  function accept({ runId } = {}) {
    const id = String(runId ?? '').trim()
    const run = store.get(id)
    if (!run) throw new Error('协作批次不存在。')
    if (active.has(id) || run.status === 'running') throw new Error('协作批次仍在运行，不能提前验收。')
    if (run.status !== 'awaiting_lead') throw new Error('只有所有协作阶段正常结束的批次才能标记验收完成；失败或中断批次必须先处理。')
    const pending = runningChildTasks(run)
    if (pending.length) throw new Error(`仍有子任务在后台运行（${pending.map(x => x.taskId).join(', ')}），不能验收或启动后续写入。`)
    // 自愈会改变代码，因此旧测试/审查报告随即失效；必须完成新一轮独立验证才可验收。
    // 2026-12-07 主控验收实测修复（F1 空报告进验收）：已完成但正文为空的席位视为未验证，不得验收。
    const blank = ['research', 'execute', 'test', 'review'].filter((role) => {
      const a = run.agents?.[role]
      if (!a || a.status === 'not_selected') return false
      return a.status === 'completed' && !String(a.report ?? '').trim()
    })
    if (blank.length) throw new Error('这些席位已完成但没有结论正文（' + blank.join('、') + '），不能验收；先召回重交结论。')
    if (Number(run.healAttempts ?? 0) > 0) {
      const missing = ['test', 'review'].filter((role) => run.agents?.[role]?.status !== 'completed')
      if (missing.length) throw new Error(`自愈后尚未完成重新验证（${missing.join('、')}），不能验收。`)
    }
    store.updateAgent(id, 'lead', { status: 'completed', finishedAt: now(), note: '主控已确认报告并完成验收。' }, { type: 'lead-accepted', summary: '主控已确认报告，协作验收完成。' })
    const completed = store.update(id, { status: 'completed', stage: 'completed', completedAt: now() }, { type: 'accepted', summary: '维护者/主控已完成本批次验收。' })
    return { ok: true, runId: id, status: 'completed', note: '协作批次已标记为验收完成。', run: completed }
  }

  /** 召回（2026-12-07 修「怎么就停下来了」）：completed 批次召回指定角色重交结论——
   *  动作有但结论没交（report 通路病）时，主控召回角色重跑「只交结论」；completed 不再是死路。 */
  function recall({ runId, roles } = {}) {
    const id = String(runId ?? '').trim()
    const run = store.get(id)
    if (!run) throw new Error('协作批次不存在。')
    // 2026-12-07 修（sub-49 高2）：recall 状态白名单——只许 completed/awaiting_lead（结论缺失场景）；failed/needs_attention 走 heal，失败闸不可被召回绕过
    if (active.has(id) || run.status === 'running') throw new Error('该批次仍在运行，不能召回。')
    if (!['completed', 'awaiting_lead'].includes(run.status)) throw new Error(`当前批次状态 ${run.status} 不可召回——failed/needs_attention 请走自愈或人工处理（失败闸不可绕）。`)
    const wanted = (Array.isArray(roles) && roles.length ? roles : ['research', 'review']).filter((r) => r !== 'lead' && r !== 'heal')
    if (!wanted.length) throw new Error('召回角色列表为空。')
    const pending = runningChildTasks(run)
    if (pending.length) throw new Error(`仍有子任务在后台运行（${pending.map((x) => x.taskId).join(', ')}），不能召回。`)
    const attempts = Number(run.recallAttempts ?? 0)
    if (attempts >= 3) throw new Error(`召回已到 3 次上限——报告仍缺结论就是引擎/模型层的病，人工处理（真话不无限循环烧预算）。`)
    const prevReports = Object.entries(run.agents ?? {}).filter(([r]) => wanted.includes(r)).map(([r, a]) => `【${getAgentRole(r)?.name ?? r} · ${a.status}】\n${a.report || a.error || '（上轮没有结论——这正是要重交的。）'}`).join('\n\n')
    const leadNotes = (run.leadNotes ?? []).map((x) => '· ' + x.text).join('\n') || '（无）'
    store.update(id, { status: 'running', stage: 'recall', recallAttempts: Number(run.recallAttempts ?? 0) + 1 }, { type: 'recall-start', summary: `主控召回 ${wanted.join('、')} 重交结论（第 ${Number(run.recallAttempts ?? 0) + 1} 次）。` })
    active.set(id, true)
    void (async () => {
      try {
        const context = `【原始目标】\n${run.goal}\n\n【召回原因】主控判定上轮结论缺失（动作有、结论没交）——本次只交结论：把你上轮动作里已经获得的发现、证据路径与风险，用结论文本明确写出来（不要只跑动作）。\n\n【上轮报告（供引用）】\n${prevReports}\n\n【主控批注】\n${leadNotes}`
        for (const roleId of wanted) {
          const rec = await runOne(id, roleId, context)
          if (rec.status !== 'completed') {
            store.update(id, { status: 'needs_attention', stage: 'needs_attention', completedAt: now() }, { type: 'recall-role-failed', summary: `召回的 ${roleId} 未正常完成，等待检查。` })
            return
          }
        }
        // 2026-12-07 修（审查席 F2）：召回若含 execute（改了文件）——test/review 旧报告失效，强制重验后才能 awaiting_lead
        if (wanted.includes('execute')) {
          store.update(id, { status: 'running', stage: 'reverification' }, { type: 'reverification-start', summary: '召回含执行——启动独立测试与审查复核。' })
          for (const roleId of ['test', 'review']) {
            const rec2 = await runOne(id, roleId, `【重验要求】主控召回了执行角色，代码可能已变。基于当前真实文件重新测试/审查，输出结论文本（不要只跑动作）。\n\n【原始目标】\n${run.goal}`)
            if (rec2.status !== 'completed') {
              store.update(id, { status: 'needs_attention', stage: 'needs_attention', completedAt: now() }, { type: 'reverification-failed', summary: `重验的 ${roleId} 未正常完成。` })
              return
            }
          }
        }
        store.updateAgent(id, 'lead', { status: 'ready', finishedAt: now(), note: '召回角色已重交结论，等待主控验收。' }, { type: 'lead-ready', summary: '召回角色已重交结论。' })
        store.update(id, { status: 'awaiting_lead', stage: 'awaiting_lead', completedAt: now() }, { type: 'recall-complete', summary: '召回角色已重交结论，等待主控验收。' })
        try { notifyLead?.(store.get(id), { stage: 'awaiting_lead', failed: false, afterHeal: false, recall: true }) } catch (err) { log(`召回批次唤醒主会话失败（真话）：${String(err?.message ?? err).slice(0, 120)}`) }
      } catch (err) {
        const message = String(err?.message ?? err).slice(0, 1000)
        store.update(id, { status: 'needs_attention', stage: 'needs_attention', error: message, completedAt: now() }, { type: 'recall-error', summary: '召回发生异常，需要检查。' })
      } finally { active.delete(id) }
    })()
    return { ok: true, runId: id, status: 'running', roles: wanted, note: '召回已派发；角色重交结论后回到主控验收。' }
  }
  function heal({ runId } = {}) {
    const id = String(runId ?? '').trim()
    const run = store.get(id)
    if (!run) throw new Error('协作批次不存在。')
    if (active.has(id)) throw new Error('该协作批次仍在运行，暂不能启动自愈。')
    if (!['awaiting_lead', 'needs_attention'].includes(run.status)) throw new Error('当前批次尚未进入可自愈阶段。')
    const pending = runningChildTasks(run)
    if (pending.length) throw new Error(`检测到仍在后台运行的子任务（${pending.map(x => x.taskId).join(', ')}）；为避免并发写入，暂不启动自愈。`)
    const attempts = Number(run.healAttempts ?? 0)
    if (attempts >= HEAL_MAX_ATTEMPTS) throw new Error(`自愈已达到 ${HEAL_MAX_ATTEMPTS} 次上限，请由主控重新拆解或人工处理。`)
    const reports = Object.entries(run.agents ?? {})
      .filter(([role]) => role !== 'lead' && role !== 'heal')
      .map(([role, agent]) => `【${getAgentRole(role)?.name ?? role} · ${agent.status}】\n${agent.report || agent.error || '没有报告。'}`)
      .join('\n\n')
    store.update(id, { status: 'running', stage: 'heal', healAttempts: attempts + 1 }, { type: 'heal-start', summary: `自愈智能体开始第 ${attempts + 1} 次定点修复。` })
    active.set(id, true)
    void (async () => {
      try {
        const rec = await runOne(id, 'heal', `【协作历史与验证报告】\n${reports}\n\n【主控批注】\n${(run.leadNotes ?? []).map((x) => '· ' + x.text).join('\n') || '（无）'}\n\n【自愈要求】仅修复已经证实的问题；如果报告没有可复现问题，返回不修改的理由。`)
        if (rec.status !== 'completed') {
          store.updateAgent(id, 'lead', { status: 'needs_attention', finishedAt: now(), note: '自愈失败，等待人工处理。' }, { type: 'lead-heal-failed', summary: '自愈未完成，主控等待人工介入。' })
          store.update(id, { status: 'needs_attention', stage: 'needs_attention', completedAt: now() }, { type: 'heal-failed', summary: '自愈未正常完成，需要人工介入。' })
          return
        }

        // 自愈改过文件，旧测试/审查报告不再有效。每轮自愈后强制新建测试与审查子任务，并行复核。
        store.update(id, { status: 'running', stage: 'reverification' }, { type: 'reverification-start', summary: '自愈完成，启动独立测试与审查复核。' })
        const verifyRoles = ['test', 'review']
        const dispatchResults = await Promise.all(verifyRoles.map(async (roleId) => {
          try {
            const context = `【原始目标】\n${run.goal}\n\n【协作历史与报告】\n${reports}\n\n【自愈报告】\n${reportOf(rec)}\n\n【复核要求】自愈已修改项目文件；请基于当前真实文件重新执行测试/审查，不要沿用旧报告结论。`
            const taskId = await dispatchRole(id, roleId, { context, goal: run.goal, sid: run.sid })
            return { roleId, taskId }
          } catch (err) {
            const message = String(err?.message ?? err).slice(0, 500)
            store.finishAgent(id, roleId, { status: 'failed', error: message, finishedAt: now() })
            return { roleId, error: message }
          }
        }))
        const results = await Promise.all(dispatchResults.map(async ({ roleId, taskId, error }) => {
          if (error) return { roleId, rec: { id: '', status: 'failed', error } }
          return { roleId, rec: await waitRole(id, roleId, taskId) }
        }))
        const failed = results.some(({ rec: result }) => result.status !== 'completed')
        store.updateAgent(id, 'lead', {
          status: failed ? 'needs_attention' : 'ready',
          finishedAt: now(),
          note: failed ? '自愈后的测试或审查未全部通过，需要继续处理。' : '自愈后的测试与审查已重新完成，等待主控最终验收。',
        }, { type: failed ? 'lead-reverification-failed' : 'lead-reverification-ready', summary: failed ? '自愈后复核未全部通过，等待进一步处理。' : '自愈后独立测试与审查均完成，等待主控验收。' })
        store.update(id, {
          status: failed ? 'needs_attention' : 'awaiting_lead',
          stage: failed ? 'needs_attention' : 'awaiting_lead',
          completedAt: now(),
        }, { type: failed ? 'reverification-failed' : 'reverification-complete', summary: failed ? '自愈后复核未全部通过，不能验收。' : '自愈后的独立测试与审查均完成，等待主控验收。' })
        try { notifyLead?.(store.get(id), { stage: failed ? 'needs_attention' : 'awaiting_lead', failed, afterHeal: true }) } catch (err) { log(`自愈批次唤醒主会话失败（真话）：${String(err?.message ?? err).slice(0, 120)}`) }
      } catch (err) {
        const message = String(err?.message ?? err).slice(0, 1000)
        store.updateAgent(id, 'lead', { status: 'needs_attention', finishedAt: now(), note: '自愈发生异常，需要人工检查。' }, { type: 'lead-heal-error', summary: '自愈异常已交回主控。' })
        store.update(id, { status: 'needs_attention', stage: 'needs_attention', error: message, completedAt: now() }, { type: 'heal-error', summary: message })
      } finally { active.delete(id) }
    })()
    return { ok: true, runId: id, status: 'running', healAttempt: attempts + 1, note: '自愈任务已派发；完成后需要主控重新测试和验收。' }
  }
  /** 主控批注（2026-12-07 修「团体和主智能体没有相互联系」）：批注落账+进下轮角色上下文。 */
  function addLeadNote({ runId, text } = {}) {
    const id = String(runId ?? '').trim()
    const run = store.get(id)
    if (!run) throw new Error('协作批次不存在。')
    const note = String(text ?? '').trim().slice(0, 2000)
    if (!note) throw new Error('批注内容为空。')
    const notes = [...(run.leadNotes ?? []), { at: now(), text: note }].slice(-20)
    store.update(id, { leadNotes: notes }, { type: 'lead-note', summary: `主控批注：${note.slice(0, 80)}` })
    return { ok: true, runId: id, notes: notes.length, note: '批注已入账；下次派发（自愈/重验）会带进角色上下文。' }
  }

  return {
    start,
    addLeadNote,
    recall,
    heal,
    accept,
    get: (id) => store.get(id),
    list: () => store.list(),
    stats: () => store.stats(),
    roles: publicAgentRoles,
  }
}
