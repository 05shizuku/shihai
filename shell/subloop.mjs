/**
 * shell/subloop.mjs —— 子智能体循环（M-C-1，任务书 §2.1 Exec/Review 角色的识海原生实现）：
 *   她可以用 sub_task 工具 spawn 一个子智能体：独立上下文（fresh history——零主会话历史泄漏）、
 *   独立目标、轮数上限、可选只读（冷上下文审核模式）——跑完交报告回主循环（报告回卡随 M-C-4）。
 *
 * 形态验证：Tobs 的「主会话 + Assignment 派生」（docs/独立系统-任务书融合路线.md §四½）——
 *   主循环（她）派生独立后台子循环；任务书 §2.3-4「Review 禁用 fork 强制冷上下文 spawn」
 *   在此落地：子循环不继承主会话任何历史，system 只装调用方显式给的材料。
 *
 * 预算与刹车：
 *   · 子循环的每次模型调用都走 budgetGate（preflight + record + checkTurn）——她烧的每一分都在闸内；
 *   · maxRounds 硬顶（缺省 6——子任务短跑；到顶交半程报告，真话不假装跑完）。
 *
 * 并行：sub_task 的 async 模式（后台 Promise + sub_status 查询）由接线层（tools.mjs/server.mjs）
 *   组装；本件只提供单次同步 runSubLoop——并发 = 调用方同时起多个 runSubLoop（Promise 并行真值）。
 */

import { ChannelError } from './model-channel.mjs'

export const SUBLOOP_DEFAULTS = { maxRounds: 6, maxRoundsLimit: 12 }

// 只读白名单（维护者实测暴露的 readonly 缺陷修复）：readonly 放行读类，写/执行类不进场
const READONLY_ALLOW = new Set(['look', 'readDoc', 'winRead', 'recall', 'sub_status', 'listDir', 'readFile', 'grepFiles', 'fileInfo']) // 2026-12-07：新文件读类进白名单（冷审核要读得了文件；writeFile 仍禁止）

/**
 * runSubLoop({ channel, budgetGate, tools, systemText, userText, maxRounds, readonly, log, now })
 *   channel：model-channel 实例（call({ messages, system, tools }) → { text, toolCalls, usage, … }）；
 *   budgetGate：M2.5 熔断闸（preflight/record/checkTurn 同款三挂点）；
 *   tools：createTools 实例（runTool(name, args)）——readonly 时由接线层传裁剪后的工具面；
 *   返回 { ok, text, rounds, usage: {input, output}, toolCalls: n, note? }。
 */
export async function runSubLoop({
  channel,
  budgetGate = null,
  tools = null,
  systemText = '',
  userText = '',
  maxRounds = SUBLOOP_DEFAULTS.maxRounds,
  readonly = false,
  allowedTools = null, // 角色工具白名单；除 readonly 外，用于测试角色的受限执行面
  toolGuard = null, // 岗位二次授权：命令与写入路径在工具真正执行前检查
  subtaskId = '', // Phase 8-D：当前子任务身份（usage 关联用——可证明时落账）
  onRecord = null, // M-C 复审缺口修复：子循环消耗落 usage.jsonl（挂主 sid，note='subtask'）——不落则重启回放低估当日用量
  depth = 0, // M-C 复审 F2-①：嵌套深度（0=她派的小弟；≥1=小弟的小弟——被 tools.sub_task 分支拒绝，防失控递归）
  wallClockMs = 300_000, // M-C 复审 F2-②：墙钟时长硬顶（同步阻塞主循环的时长闸——到顶交半程报告真话）
  log = () => {},
  now = () => Date.now(),
} = {}) {
  if (!channel) throw new Error('子循环：channel 缺——没有模型通道跑不了。')
  if (!userText || !String(userText).trim()) throw new Error('子循环：目标（userText）缺——子智能体要知道干什么。')
  const rounds = Math.min(SUBLOOP_DEFAULTS.maxRoundsLimit, Math.max(1, Math.floor(Number(maxRounds) || SUBLOOP_DEFAULTS.maxRounds)))
  const deadline = now() + Math.max(10_000, Math.floor(Number(wallClockMs) || 300_000))
  const messages = [{ role: 'user', content: String(userText) }]
  // 维护者实测实锤修：channel.call 的 tools 参数是 **模型 schema 数组**（不是 createTools 实例）——
  // 此前直接传实例，模型看不到工具清单 → toolCalls 恒 0（子智能体只能空谈）。readonly 时只给读类 schema。
  const allSchema = tools && typeof tools.listTools === 'function' ? tools.listTools() : Array.isArray(tools) ? tools : []
  const allowed = Array.isArray(allowedTools) ? new Set(allowedTools.map((x) => String(x))) : null
  const roleFiltered = allowed ? allSchema.filter((s) => allowed.has(String(s?.name ?? ''))) : allSchema
  const toolSchema = readonly
    ? roleFiltered.filter((s) => READONLY_ALLOW.has(s?.name) || s?.name === 'task_card')
    : roleFiltered
  const system = String(systemText ?? '').trim()
  const usageTotal = { input: 0, output: 0 }
  let toolCallCount = 0
  let lastText = ''
  let lastToolName = ''

  for (let round = 0; round < rounds; round++) {
    // M-C 复审 F2-②：墙钟闸——同步阻塞主循环的时长硬顶（到顶交半程报告，真话不假装跑完）
    const timeLeftMs = deadline - now()
    // 2026-12-07 修（「为什么都是没有结论」系统性故障根因）：worker 的轮数被工具动作吃光——
    // 循环从未给模型一个「收尾轮」，最后一轮还在递工具结果，时间到直接掐断 → report 永远空（sub-21/33/35/36 同款）。
    // 收尾轮机制：最后一轮（或墙钟剩 <90s）收走工具 schema + 注入收尾指令，模型只能写结论文本。
    const isFinalRound = round === rounds - 1 || (round > 0 && timeLeftMs < 90_000)
    if (now() > deadline && !isFinalRound) {
      return { ok: true, text: lastText, rounds: round, usage: { ...usageTotal }, toolCalls: toolCallCount, note: `时长到顶（${Math.round(wallClockMs / 1000)}s）——交半程报告，需要继续请再派一轮（真话：没跑完不假装跑完）。` }
    }
    if (budgetGate) {
      const pf = budgetGate.preflight(now())
      if (!pf.ok) throw new ChannelError(pf.truth, pf.code, { channel: 'budget' })
    }
    // 2026-12-07 诊断（临时）：每轮 history 的 assistant/tool 配对 summary
    log('子循环轮 ' + (round + 1) + ' history: ' + JSON.stringify(messages.map((m) => ({ r: m.role, tc: m.toolCalls ? m.toolCalls.length : 0, tid: m.toolCallId || '', id: (m.toolCalls && m.toolCalls[0] && m.toolCalls[0].id) || '' })).slice(-6)))
    if (isFinalRound && round > 0 && !messages.some((m) => m.role === 'user' && String(m.content ?? '').includes('【收尾】'))) {
      messages.push({ role: 'user', content: '【收尾】这是最后一轮——工具已收回。基于你已完成的动作，输出最终结论报告：发现、证据（文件/行号/命令输出）、风险与未决事项。不要调用任何工具，只写文本。' })
    }
    const roundTools = isFinalRound && round > 0 ? [] : toolSchema // 空数组：通道按「无工具可用」处理，模型只能写文本（undefined 会崩 tools.length——已修实案）
    // 2026-12-07 修（主控验收实测：墙钟与轮数同时到顶 → 收尾轮被派了已过期的 deadline，注定失败）：
    // 收尾轮是最后机会，给它独立的 120s 预算，不与旧 deadline 取 min（Math.min 在 now()>deadline 时返回过去的时刻）。
    // 代价：总时长最多超 wallClockMs 约 120s，这是有意的——宁可多等两分钟，也不要交出空报告。
    const finalBudgetMs = isFinalRound && round > 0 ? now() + 120_000 : deadline
    const result = await channel.call({ system, history: messages, tools: roundTools, deadlineMs: finalBudgetMs }) // 墙钟约束单次尝试（不只轮间） // 修（她实测实锤）：契约是 {system, history, tools}；tools 必须是 schema 数组（此前传实例致模型看不到工具）
    usageTotal.input += result.usage?.input ?? 0
    usageTotal.output += result.usage?.output ?? 0
    if (budgetGate) budgetGate.record(result.usage?.input ?? 0, result.usage?.output ?? 0, now())
    if (onRecord) {
      try {
        onRecord({ channel: result.channel ?? 'subtask', model: result.model ?? '', estTok: 0, water: 0, usageIn: result.usage?.input ?? 0, usageOut: result.usage?.output ?? 0, latencyMs: result.latencyMs ?? 0, note: 'subtask', ...(subtaskId ? { subtaskId } : {}) })
      } catch { /* 落账失败不打扰子循环（内存账已记——重启回放少计方向，真话在日志） */ }
    }
    // 2026-12-07 修（主控验收实测：收尾轮返回空文本会把前几轮的全部内容冲成兜底文案 → 报告只剩「没有结论」）：
    // 只在非空时更新，保住最后一个有内容的文本；收尾轮空手而归时交的是上一轮的真结论，不是兜底句。
    const roundText = String(result.text ?? '')
    if (roundText.trim()) lastText = roundText
    if (budgetGate) {
      const ct = budgetGate.checkTurn(usageTotal.input + usageTotal.output)
      if (!ct.ok) throw new ChannelError(ct.truth, ct.code, { channel: 'budget' })
    }
    // 2026-12-07 修（她实测 INVALID_REQUEST 实案）：模型 toolCall 无 id 时统一生成——
    // 此前 assistant 侧原样（id=undefined）而 tool 消息生成 call-*，id 不匹配 → API 判「缺 tool 响应」
    const rawCalls = Array.isArray(result.toolCalls) ? result.toolCalls : []
    let callSeq = 0
    const calls = rawCalls.map((tc) => ({ ...tc, id: tc.id ?? 'call-' + round + '-' + (++callSeq) }))
    if (!calls.length) {
      return { ok: true, text: lastText, rounds: round + 1, usage: { ...usageTotal }, toolCalls: toolCallCount }
    }
    // 工具轮：结果回灌（子循环自己继续想——主循环不受干扰）
    messages.push({ role: 'assistant', content: result.text ?? '', toolCalls: calls })
    for (const tc of calls) {
      toolCallCount += 1
      lastToolName = String(tc?.name ?? lastToolName)
      let receipt
      if (!tools) receipt = { ok: false, note: '子循环没接工具面——只能想不能动（真话）。' }
      else {
        const nm = String(tc?.name ?? '')
        const allowedByRole = !allowed || allowed.has(nm)
        const isRead = READONLY_ALLOW.has(nm) || (nm === 'task_card' && String(tc?.args?.action ?? '') === 'list')
        if (!allowedByRole) {
          receipt = { ok: false, note: '当前角色的工具权限不包含 ' + (nm || '未知工具') + '；请按岗位权限完成任务并如实报告。' }
        } else if (readonly && !isRead) {
          receipt = { ok: false, note: '只读子循环（冷上下文审核模式）——写/执行类工具不进场（真话）；读类可用：' + [...READONLY_ALLOW].join('/') }
        } else {
          const policy = typeof toolGuard === 'function' ? toolGuard(nm, tc.args ?? {}) : { ok: true }
          if (!policy || policy.ok === false) {
            receipt = { ok: false, note: String(policy?.note ?? '岗位工具策略拒绝了这次调用。').slice(0, 500) }
          } else {
            try { receipt = await tools.runTool(nm, tc.args ?? {}, { subDepth: depth + 1 }) } catch (err) { receipt = { ok: false, note: `工具失败：${String(err?.message ?? err).slice(0, 120)}` } }
          }
        }
      }
      // 2026-12-07 修（真根因）：wire 转换只认 role='tool_result'——此前 push 'tool' 落进兜底分支变 user 消息
      // → assistant(tool_calls) 后没有 tool 响应 → API 判「must be followed by tool messages」
      messages.push({ role: 'tool_result', toolCallId: tc.id, content: JSON.stringify(receipt).slice(0, 16_000) })
    }
  }
  const __activity = lastText || (toolCallCount ? `（本程无结论文本——只有工具动作 ${toolCallCount} 次，最后动作：${String(lastToolName ?? '无')}。真话：没有给结论，只给了动作记录。）` : '（本程无任何输出——真话。）')
return { ok: true, text: __activity, rounds, usage: { ...usageTotal }, toolCalls: toolCallCount, note: `轮数到顶（${rounds}）——交半程报告，需要继续请再派一轮（真话：没跑完不假装跑完）。` }
}
