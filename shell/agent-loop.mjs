/**
 * shell/agent-loop.mjs —— 对话循环（R6 批 A，施工稿 §3.2「对话循环」行 / §2.1 #1-4）。
 *
 * **确定性状态机**（收话→组装→调模型→工具循环→回话→落账；无随机、无时钟依赖的状态迁移）：
 *   RECEIVE   事件对象 v:1 校验（kind/scene 值域冻结，说明书 §十一 L227-239）+ 会话内幂等
 *             （同 event.id 的 user 行已在账 = 跳过，防重放双轮）。
 *   ASSEMBLE  prompt.assemble（§0.2 唯一出口）+ sessions.deriveRows（折叠遮蔽后的派生历史）。
 *   WATER     estimateTurn（万卷口径）→ 水位 ≥threshold 先压缩再发（§0.10：**不许裸发超窗请求**）。
 *   CALL      channel.call（retry→failover 内建）；模型报 CONTEXT_WINDOW_EXCEEDED → 压缩后重试
 *             一次（compaction-basic 同行为，#14）。
 *   TOOLS     tool_use 块串行执行（#1 记因：九件快操作，并行无收益），每调用一超时（#23）；
 *             九件之外的名字 → REJECTS 兜底（tools.runTool 内挡，同文案）。回执落 tool 行；
 *             每轮工具后重新估水位，超线先压。
 *   REPLY     assistant 行 + usage.jsonl 一行（批 A 搭车立对，§2.3 #5；水位字段进账——§七风险 2）。
 *
 * 失败真话：模型断供（ChannelError）→ system/note 行落账 + 返回 {ok:false, code, note}，
 * 不假装回过话；下一步的恢复补告/规则应答器是批 E（outage 旗标位已在 model-channel 置位）。
 * 工具轮上限 maxToolRounds=8（快操作语义，超限 = 最终一轮不带工具问直答，仍要工具 → 真话收轮）。
 *
 * R6 壳批 E 追加（断供契约钉，说明书十四⑥ / responder.mjs）：**outage 闸**——旗标/竿在 →
 * 不走模型：灯票攒着不叫（origin=self → OUTAGE_HELD，不回不记）；来话走规则应答（固定真话，
 * 每日 ≤3 防轰炸；闸在 user 落账之前，user 行由应答器补记，形状逐字同本循环）；探活拍
 * （默认 10 分钟）到拍的下一轮即探活（真实流量探活，不造假探针）——探活成功 → 收行 +
 * 恢复补告「断供 X 分钟，期间记了 N 句未回」随第一轮回话送达；断供型失败（ChannelError 非
 * 溢出/请求形状/图片族）的失败面 payload 从空话换固定真话字面（批 A 失败形状「payload:{text:固定真话}」
 * 的兑现——R6 壳批 E 字面化）。
 */

import { ChannelError } from './model-channel.mjs'
import { estimateTurn, shouldCompress } from './estimate.mjs'
import { dirname } from 'node:path' // R6 壳批 E：断供状态账的家 = <shellDir>（由 sessionsDir 推）
import { OUTAGE_FIXED_TEXT } from './model-channel.mjs'
import { createOutageResponder } from './responder.mjs'

const MAX_TOOL_ROUNDS = 8
const EVENT_KINDS = new Set(['message', 'group-stream'])
const SUMMARY_PROMPT =
  '把下面这段对话折叠成一份摘要：保留她说过的事、答应的事、没结的事、有用的细节；' +
  '摘要是给下一个回合的她自己看的，用白话，不超过 300 字。只输出摘要正文。' // 摘要 prompt 进 OS 规则是批 B 迁移项（#14 记因）

/** 事件对象 v:1 最小校验（值域冻结，L233-239；壳不发明第三种消息形状——§0.1 契约 1）。 */
export function validateEvent(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return '事件不是对象'
  if (event.v !== 1) return '事件缺 v:1 信封（§0.1 契约 1）'
  if (!event.id) return '事件缺 id（幂等去重靠它）'
  if (!EVENT_KINDS.has(event.kind)) return `kind 不在壳 v1 值域（message | group-stream），收到：${String(event.kind).slice(0, 30)}`
  if (!event.channel) return '事件缺 channel'
  const scene = String(event.scene ?? '')
  // R11 批 F（二轮审计·场景收紧）：private/group 的 <id> 段限形（1-64 位字词字符）+ 总长封顶——
  // startsWith('private') 曾放过裸 'private' 与畸形 id。既有合法形态（private:u0001 / group:<数字群号>）全过。
  if (scene.length > 100) return 'scene 超长（上限 100）'
  if (scene !== 'solo' && !/^private:[\w.-]{1,64}$/.test(scene) && !/^group:[\w.-]{1,64}$/.test(scene)) {
    return `scene 不在冻结值域（solo | private:<id> | group:<id>，id 限 1-64 位字词字符），收到：${scene.slice(0, 40)}`
  }
  if (typeof event.text !== 'string' || !event.text.trim()) return '事件缺 text（extractText 后的占位文本）'
  return ''
}

/** 会话账行 → 归一历史（model-channel 适配层吃这个形状再转线格式）。
 * R11 批 F（维护者拍板「上下文不能有太多附带图片一两张可以」）：行可带 image（[图:photos/…]
 * 占位解析出的相对路径）——imageOf 解析成功且属于**最后 maxImages 张**的行携带
 * image:{media_type,base64} 进模型上下文；更早的图行文本加「（图已省略）」占位、解析失败的
 * 加「（图读不出）」——预算按 estimateTurn 的 1100/张计，水位闸自然兜底。 */
export function rowsToHistory(rows, imageOf = null, maxImages = 2) {
  const handling = typeof imageOf === 'function' // R11 批 F：imageOf 不在场 = 旧调用形状，图片逻辑整体不走（零回归门）
  const imageIdx = []
  if (handling) for (let i = 0; i < rows.length; i++) if (rows[i] && rows[i].image) imageIdx.push(i)
  const keep = new Set(handling ? imageIdx.slice(Math.max(0, imageIdx.length - Math.max(1, maxImages))) : [])
  const history = []
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    const tail = handling && row.image && !keep.has(i) ? '（图已省略）' : ''
    if (row.kind === 'user') {
      let text = String(row.text ?? '') + tail
      let image = null
      if (row.image && keep.has(i)) {
        const resolved = imageOf(row.image)
        if (resolved) image = resolved
        else text += '（图读不出）'
      }
      history.push({ role: 'user', content: text, ...(image ? { image } : {}) })
    } else if (row.kind === 'assistant') {
      // R11 批 F 防线（08:51 实测）：三无 assistant 行（无文本/无工具调用/无思考）跳过——
      // API 拒「Invalid assistant message: content, tool_calls or reasoning_content must be set」。
      const hasCalls = Array.isArray(row.toolCalls) && row.toolCalls.length
      if (!String(row.text ?? '') && !hasCalls && !row.reasoning) continue
      history.push({
        role: 'assistant',
        content: String(row.text ?? ''),
        ...(Array.isArray(row.toolCalls) && row.toolCalls.length ? { toolCalls: row.toolCalls } : {}),
        // R11 批 F（思考模式契约）：reasoning_content 原样传回——GLM/deepseek 思考模式的
        // 多轮硬要求，缺失 = INVALID_REQUEST（她实测：本轮报错，上一轮正常回复）。
        // R11 批 F 二修（22:42 实测）：空串占位被 API 拒（空=缺失语义，「must be passed
        // back」照样触发）——换非空占位文本：契约满足且明确标注「未存档」。
        ...(row.reasoning
          ? { reasoning_content: row.reasoning }
          : Array.isArray(row.toolCalls) && row.toolCalls.length
            ? { reasoning_content: '（该轮思考内容未存档——修复前落账的历史行）' }
            : {}),
      })
    } else if (row.kind === 'tool') {
      let content = typeof row.receipt === 'string' ? row.receipt : JSON.stringify(row.receipt ?? {})
      let image = null
      if (handling && row.image && keep.has(i)) {
        const resolved = imageOf(row.image)
        if (resolved) image = resolved
        else content += '（图读不出）'
      } else if (handling && row.image && !keep.has(i)) {
        content += '（图已省略）'
      }
      history.push({
        role: 'tool_result',
        toolCallId: String(row.toolCallId ?? ''),
        name: String(row.name ?? ''),
        content,
        ...(image ? { image } : {}),
      })
    }
    // system 行（收尾/折叠/note）不进模型历史——折叠摘要以 deriveRows 的 fold 合成行进
  }
  // M-C 修复（她实测 INVALID_REQUEST 实案：assistant message with 'tool_calls' must be followed by
  // tool messages responding to each 'tool_call_id'）：中断/失败的轮次会在账本留下「有 toolCalls 但
  // 缺 tool 回执」的断裂历史，API 直接 400。读取侧补「中断占位」tool 行——账本不动，投影健壮。
  const out = []
  let open = null // Map(toolCallId → name)：上一条 assistant 的未响应调用
  const closeOpen = () => {
    if (!open) return
    for (const [id, name] of open) {
      out.push({
        role: 'tool_result',
        toolCallId: id,
        name,
        content: JSON.stringify({ ok: false, note: '（该工具调用被中断，无回执——历史修复占位，账本原样保留）' }),
      })
    }
    open = null
  }
  for (const m of history) {
    if (m.role === 'assistant' && Array.isArray(m.toolCalls) && m.toolCalls.length) {
      closeOpen()
      out.push(m)
      open = new Map(m.toolCalls.map((tc) => [String(tc?.id ?? ''), String(tc?.name ?? '')]))
    } else if (m.role === 'tool_result') {
      if (!open || !open.has(String(m.toolCallId ?? ''))) continue // H3 修：孤儿 tool_result（前导 assistant 已折叠）——丢弃（上下文在摘要），留着连环 400
      open.delete(String(m.toolCallId ?? ''))
      out.push(m)
    } else {
      closeOpen()
      out.push(m)
    }
  }
  closeOpen()
  return out
}

/**
 * createLoop({ sessions, prompt, channel, tools, cfg, log, now }) → { handleEvent(event) }。
 * handleEvent 归一返回任务对象（§0.1 唯一接缝）：
 *   { v:1, kind:'reply', id, at, scene, target, payload:{text}, originRefs:[event.id], priority }
 * 失败：{ v:1, kind:'reply', ok:false, code, payload:{text:固定真话}, ... }（不抛——失败也是回话面）。
 */
export function createLoop({ sessions, prompt, channel, tools, cfg, log = () => {}, now = () => Date.now(), responder = null, channelPref = null, imageOf = null, budgetGate = null, bookAccessOf = null } = {}) {
  if (!sessions || !prompt || !channel || !tools || !cfg) {
    throw new Error('agent-loop：sessions / prompt / channel / tools / cfg 缺一不立。')
  }
  // R13-E1（2026-12-13，工程审查包 A2）：seenEventIds 删除——它从建库起没有任何 .set() 写入点，
  // 是永远为空的假缓存；判重统一走 sessions.hasEventId（原始账查询，压缩遮蔽后照样命中）。
  const threshold = cfg.compaction.thresholdRatio
  const keepTail = cfg.compaction.keepTail

  // ---- R6 壳批 E：断供规则应答器（十四⑥）——旗标/竿在则不走模型；状态/起止两行/限额住 <shellDir>/ ----
  const outage = responder ?? createOutageResponder({ shellDir: dirname(sessions.sessionsDir), sessions, log, now })

  /** 派生 + 估水位（折叠摘要合成首行——遮蔽不删除，摘要进上下文可追溯）。 */
  function measure(sid, system, toolsSchema) {
    const { rows, fold } = sessions.deriveRows(sid)
    // R11 批 F：图片入上下文——上限 cfg.images.maxInContext（缺省 2，维护者「一两张可以」）
    const maxImages = Math.max(1, Math.min(4, Number(cfg.images?.maxInContext) || 2))
    const history = rowsToHistory(rows, imageOf, maxImages)
    if (fold?.summary) {
      history.unshift({ role: 'user', content: `（早前对话已折叠，摘要：${fold.summary}）` })
    }
    const est = estimateTurn({ system, messages: history, tools: toolsSchema })
    // 窗口取通道配置（channels[0] 的 contextWindow/maxTokens——chain 各条同族量级，取主通道口径）
    const cfgCh = cfg.channels[0] ?? {}
    const { ratio } = shouldCompress(est, cfgCh.contextWindow, cfgCh.maxTokens, threshold)
    return { rows, fold, history, est, ratio, window: cfgCh.contextWindow, output: cfgCh.maxTokens }
  }

  /**
   * 压缩（确定性第一版，#14）：折叠遮蔽 + 一次模型摘要（调主通道）；摘要失败 = 真话上抛，
   * 不做无摘要折叠（那等于裸发超窗的变体）。
   */
  async function compress(sid, measurement) {
    const { rows, fold: prevFold } = measurement
    if (rows.length <= keepTail) {
      throw new ChannelError(`上下文水位 ${Math.round(measurement.ratio * 100)}% 超线，但保尾窗内没有可折叠的历史——不裸发超窗请求（§0.10）。`, 'CONTEXT_WINDOW_EXCEEDED')
    }
    const covered = rows.slice(0, rows.length - keepTail)
    // R11 批 F 修复（外部评审二·多次压缩摘要断链）：上一轮 fold.summary 必须并入本次摘要
    // 话料——否则新 fold 顶掉旧 fold 后，更早历史的摘要从上下文消失（有效记忆随压缩次数递减）。
    const prevChain = prevFold?.summary ? `（更早历史的摘要，须原样并入新摘要继续保留：${prevFold.summary}）\n` : ''
    const transcript = prevChain + rows
      .map((r) => {
        if (r.kind === 'user') return `她收到：${r.text}`
        if (r.kind === 'assistant') return `她说：${r.text || '（调了工具）'}`
        if (r.kind === 'tool') return `工具 ${r.name}：${typeof r.receipt === 'string' ? r.receipt.slice(0, 200) : JSON.stringify(r.receipt ?? {}).slice(0, 200)}`
        return ''
      })
      .filter(Boolean)
      .join('\n')
    if (budgetGate) { const pf = budgetGate.preflight(now()); if (!pf.ok) throw new ChannelError(pf.truth, pf.code, { channel: 'budget' }); } // 压缩也烧 token——同闸
  const transcriptCapped = transcript.length > 200_000 ? transcript.slice(-200_000) : transcript
    const sum = await channel.call({ system: SUMMARY_PROMPT, history: [{ role: 'user', content: transcriptCapped }], tools: [] })
    if (budgetGate) budgetGate.record(sum.usage?.input ?? 0, sum.usage?.output ?? 0, now())
    sessions.markFold(sid, { summary: sum.text, coversAt: covered[covered.length - 1]?.at ?? 0, keepTail })
    // M2.5 复审①：压缩消耗落 usage.jsonl（note=summary）——否则重启回放低估当日用量，与「usage.jsonl 当日真源」声明不一致
    sessions.appendUsage({ sid, channel: 'compaction', model: '', estTok: 0, water: 0, usageIn: sum.usage?.input ?? 0, usageOut: sum.usage?.output ?? 0, latencyMs: 0, note: 'summary' })
    log(`压缩（${sid}）：折叠 ${covered.length} 行，保尾 ${keepTail} 行，摘要 ${sum.text.length} 字落账（遮蔽不删除）。`)
    return sum.text
  }

  // R11 批 F（外部评审二·P2 同 sid 并发写）：每 sid 一条 FIFO——同一本会话的回合严格串行
  // （上一回合完全落账后才开下一回合），不同 sid 仍并行。防「两条消息同进模型、后返回的
  // 先落账」的历史交错（12-03 22:36-22:41 后台轮交错的实证）。键 = channel:scene（sid 的合成输入）。
  const sidQueues = new Map()
  function handleEvent(event) {
    const key = sessions.sidFor({ channel: event.channel, scene: event.scene }) // 2026-12-08 修（sub-70 H2）：FIFO 键与账本同源
    const prev = sidQueues.get(key) ?? Promise.resolve()
    const run = prev.catch(() => {}).then(() => handleEventInner(event))
    const queued = run.catch(() => {}) // 队列不被单轮失败卡死
    sidQueues.set(key, queued)
    // R11 批 F（二轮审计·队列清理）：结算后清键——仅当 Map 里仍是自己（防误删后来排入的任务）

  return run
  }

  async function handleEventInner(event) {
    const bad = validateEvent(event)
    if (bad) {
      return { v: 1, kind: 'reply', ok: false, code: 'INVALID_EVENT', at: now(), scene: event?.scene ?? '', payload: { text: '' }, originRefs: [], note: bad }
    }
    const sid = sessions.sidFor({ channel: event.channel, scene: event.scene })
    const bookAccess = bookAccessOf ? String(bookAccessOf(sid) || 'mind') : 'mind'
    // 批：接入范围闸——work 册只读识海（工具写面真话拒绝）。bookAccessOf 由接线层传（books-meta.json access 字段）。
    // 会话内幂等：同 event.id 的 user 行已在**原始账** = 这轮走过了（崩溃重放不双轮）。
    // R13-E1（工程审查包 A2）：改查 sessions.hasEventId——旧实现查 deriveRows 投影，
    // 压缩（fold）把旧行遮掉后重投的事件在投影里看不见 → 重复执行；seenEventIds 又
    // 从未写入（假缓存）。原始账 append-only 遮蔽不删除，压缩/重启后照样命中。
    if (sessions.hasEventId(sid, event.id)) {
      return { v: 1, kind: 'reply', ok: false, code: 'DUPLICATE_EVENT', at: now(), scene: event.scene, payload: { text: '' }, originRefs: [event.id], note: '同一事件已经走过一轮（事件 id 幂等去重，查原始账）。' }
    }
    // ---- R6 壳批 E 断供闸（十四⑥规则应答器）：旗标/竿在 → 不走模型 ----
    let outageOpenAtStart = false
    if (outage.shouldGate()) {
      if (event.origin === 'self') return outage.held(event) // 灯票攒着不叫（十四⑥②；不回不记）
      if (!outage.probeDue()) return outage.respond({ event, sid }) // 规则应答快路（含 user 行自记）
      outage.markProbeStart() // 这一轮就是探活（真实流量探活，不造假探针）
      outageOpenAtStart = true
    }
    sessions.open(sid) // 崩溃收尾在这一步（open 时账尾不完整 → 补 interrupted_turn 行）
    // R11 批 F：[图:photos/…] 占位解析 → 行带 image（相对路径）——rowsToHistory 按 maxImages
    // 决定进模型还是省略占位；账面文本原样（显示面纪律不变，D-5 的占位即显示）
    const imgRef = (String(event.text ?? '').match(/\[图:([^\]]+)\]/) || [])[1]
    sessions.append(sid, { kind: 'user', text: event.text, ...(imgRef ? { image: imgRef.trim() } : {}), event: { id: event.id, channel: event.channel, scene: event.scene, from: event.from ?? '', origin: event.origin ?? '' } })
    // R11 册级模型：本册绑定的偏好通道（册架元数据 → server 接线注入；缺省 null = 跟随全局链）
    const prefer = typeof channelPref === 'function' ? channelPref(sid) : null

    const usageTotal = { input: 0, output: 0 }
    const calls = []
    try {
      // ---- ASSEMBLE（§0.2 唯一出口；失败上抛 → 真话回话面）----
      const asm = await prompt.assemble({ scene: event.scene })
      const toolsSchema = tools.listTools()

      // ---- WATER：先量后发；超线先压（§0.10）----
      let m = measure(sid, asm.system, toolsSchema)
      if (m.ratio >= threshold) {
        await compress(sid, m)
        m = measure(sid, asm.system, toolsSchema)
      }

      // ---- CALL → TOOLS 状态机 ----
      let finalText = ''
      let toolRounds = 0
      // R11 批 F（维护者「能不能让她自动继续干，不用再回继续」）：工具预算一轮 8，
      // 任务未完**自动续一轮**（×2=16 封顶，跑飞保护仍在）——多步屏幕活（开浏览器→搜索→
      // 播放→核验）一轮 8 步根本不够。续轮也尽才真收轮，想再续仍可手动「继续」。
      let autoContinued = false
      for (;;) {
        const budget = MAX_TOOL_ROUNDS * (autoContinued ? 2 : 1)
        let result
        try {
          if (budgetGate) { const pf = budgetGate.preflight(now()); if (!pf.ok) throw new ChannelError(pf.truth, pf.code, { channel: 'budget' }); } // M2.5 熔断闸：每次模型调用前 preflight（跨日重置/80% 预警/100% 拒绝）
          result = await channel.call({ system: asm.system, history: m.history, tools: (toolRounds >= budget && autoContinued) ? [] : toolsSchema, prefer }) // M6 修：续轮标记置位前不剥工具（曾 8 轮即空手收轮，×2 续轮死代码）
        } catch (err) {
          if (err instanceof ChannelError && err.code === 'CONTEXT_WINDOW_EXCEEDED' && toolRounds === 0) {
            // 溢出 → 压缩后重试一次（compaction-basic 同行为）
            await compress(sid, m)
            m = measure(sid, asm.system, toolsSchema)
            if (budgetGate) { const pf = budgetGate.preflight(now()); if (!pf.ok) throw new ChannelError(pf.truth, pf.code, { channel: 'budget' }); }
            result = await channel.call({ system: asm.system, history: m.history, tools: toolsSchema, prefer })
          } else {
            throw err
          }
        }
        usageTotal.input += result.usage?.input ?? 0
        usageTotal.output += result.usage?.output ?? 0
        if (budgetGate) budgetGate.record(result.usage?.input ?? 0, result.usage?.output ?? 0, now())
        // M-B-1 单轮硬闸：tool loop 每轮查累计——超 budget.maxTurnTokens 即刹（单日总闸之外的单轮闸，
        // 防一轮对话的工具循环无限烧；BUDGET_TRIPPED 族不进断供竿，人话进对话流）
        if (budgetGate) {
          const ct = budgetGate.checkTurn(usageTotal.input + usageTotal.output)
          if (!ct.ok) throw new ChannelError(ct.truth, ct.code, { channel: 'budget' })
        }
        calls.push({ channel: result.channel, model: result.model, latencyMs: result.latencyMs, usage: result.usage })
        sessions.appendUsage({
          sid,
          channel: result.channel,
          model: result.model,
          estTok: m.est,
          water: Math.round(m.ratio * 1000) / 1000,
          usageIn: result.usage?.input ?? 0,
          usageOut: result.usage?.output ?? 0,
          latencyMs: result.latencyMs ?? 0,
          note: `round=${toolRounds}`,
        })
        finalText = result.text
        if (!result.toolCalls?.length) break // REPLY 态
        // ---- TOOLS 态：assistant 行（带 toolCalls）→ 串行执行 → tool 行 ----
        sessions.append(sid, {
          kind: 'assistant',
          text: result.text,
          toolCalls: result.toolCalls,
          // R11 批 F（思考模式契约）：reasoning_content 落账——下一轮组历史必须原样传回
          //（GLM/deepseek 思考模式 API 硬要求：缺失 = INVALID_REQUEST「must be passed back」）
          ...(result.reasoning ? { reasoning: result.reasoning } : {}),
          channel: result.channel,
          model: result.model,
        })
        const toolRows = []
        for (const tc of result.toolCalls) {
          const receipt = await tools.runTool(tc.name, tc.args, { sessionId: sid, audience: asm.audience, bookAccess })
          // R11 批 F 二批：工具回执可带 image（look 截屏）→ 行带 image → 下一轮模型上下文携带（她看得见）
          const imgRef = receipt && typeof receipt === 'object' && receipt.image ? String(receipt.image) : null
          const row = sessions.append(sid, {
            kind: 'tool',
            name: tc.name,
            toolCallId: tc.id,
            args: tc.args,
            receipt,
            ...(imgRef ? { image: imgRef } : {}),
          })
          toolRows.push(row)
        }
        m = measure(sid, asm.system, toolsSchema)
        if (m.ratio >= threshold) {
          await compress(sid, m)
          m = measure(sid, asm.system, toolsSchema)
        }
        toolRounds++
        if (toolRounds > budget) {
          // R11 批 F 修复（08:51 实测）：上限真话收轮时 finalText 还是空（第 8 轮模型只发了
          // 工具调用没发文本）→ REPLY 落「三无」assistant 行 → 下一轮组历史 API 拒收。
          // 修复：收轮真话进 finalText——assistant 行有正文，下一轮上下文里她也说过「先说到这」。
          if (!autoContinued) {
            // R11 批 F（维护者「自动继续干，不用再回继续」）：预算尽但任务未完 → 自动续一轮
            //（工具 schema 恢复，模型接着干）——用户无感，过程块里看得到她在继续动手。
            autoContinued = true
            sessions.append(sid, { kind: 'system', sub: 'note', text: `工具轮到上限（${MAX_TOOL_ROUNDS}）——任务未完，自动续一轮（预算 ×2，再 ${MAX_TOOL_ROUNDS} 轮）。` })
          } else {
            const limitNote = `续轮也到上限（${budget}）——这轮先说到这，真话收轮。想继续跟我说一声，我接着干。`
            sessions.append(sid, { kind: 'system', sub: 'note', text: limitNote })
            finalText = limitNote
            break
          }
        }
      }

      // ---- R6 壳批 E：探活成功 → 收行 + 恢复补告随第一轮回话送达（十四⑥③）----
      // R8 复审四修（R8E-03）：补告记录行先于 assistant 行落账（账序=文本序——「补告已随回话送达」
      // 在回话行之前，Web 按账序重放不再同屏两现）；QQ 载荷仍带补告头（notice+finalText 只进
      // payload），assistant 账行落纯 finalText（补告头不进账行，账上不重复）。
      let notice = ''
      if (outageOpenAtStart) notice = outage.recovered({ sid })

      // ---- REPLY 态：assistant 行 + 任务对象 ----
      sessions.append(sid, {
        kind: 'assistant',
        text: finalText,
        channel: calls[calls.length - 1]?.channel ?? '',
        model: calls[calls.length - 1]?.model ?? '',
      })
      if (notice) finalText = `${notice}\n${finalText}`

      return {
        v: 1,
        kind: 'reply',
        ok: true,
        id: `reply-${event.id}`,
        at: now(),
        scene: event.scene,
        target: event.from ?? '',
        payload: { text: finalText },
        originRefs: [event.id],
        priority: 'qq 回话',
        usage: usageTotal,
        sid,
      }
    } catch (err) {
      const code = err instanceof ChannelError ? err.code : 'LOOP_THREW'
      const note = String(err?.message ?? err).slice(0, 200)
      sessions.append(sid, { kind: 'system', sub: 'note', text: `这一轮没回上（${code}）：${note}` })

      // ---- R6 壳批 E：断供字面化（十四⑥①）——断供型失败回固定真话，不回空话（限额内；批 A 失败形状兑现）----
      let payloadText = ''
      let ruleNote = ''
      if (outage.isOutageWorthy(err)) {
        const rule = outage.failed({ sid, code, note })
        if (rule === 'reply') {
          payloadText = OUTAGE_FIXED_TEXT
          ruleNote = '；已回固定真话（断供字面）。' // R8 复审四修（R8E-02）：「已回固定真话」的说明由 ruleNote 承担；施工记号不再进响应/显示面
        } else if (rule === 'quiet') {
          ruleNote = '；断供防轰炸限额（每日 3）已用完——只记账，恢复后补告。'
        }
      }

      return {
        v: 1,
        kind: 'reply',
        ok: false,
        code,
        id: `reply-${event.id}`,
        at: now(),
        scene: event.scene,
        target: event.from ?? '',
        payload: { text: payloadText },
        originRefs: [event.id],
        note: `${note}${ruleNote}`,
        sid,
      }
    }
  }

  return { handleEvent }
}
