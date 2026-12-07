/**
 * shell/test/subloop.test.mjs —— 子智能体循环钉（M-C-1）：
 *   ① 纯文本子任务：单轮返回报告（零工具调用即收）；
 *   ② 工具轮：子循环自己跑工具并继续想（结果回灌）；
 *   ③ 冷上下文：readonly=true 时工具调用被拒（只读真话，不进写面）；
 *   ④ 轮数硬顶：maxRounds 到顶交半程报告（真话 note，不假装跑完）；
 *   ⑤ 预算闸：子循环的模型调用走 preflight/record/checkTurn（超限刹）；
 *   ⑥ 单日熔断传导：preflight 不 ok → ChannelError(BUDGET_TRIPPED)。
 * channel/tools/budgetGate 全 mock（形状照 model-channel/createTools 真接口）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { runSubLoop } from '../subloop.mjs'
import { ChannelError } from '../model-channel.mjs'

/** mock channel：按脚本逐轮应答（text / toolCalls / usage）。 */
function mockChannel(script) {
  let i = 0
  const seen = []
  return {
    seen,
    call: async (req) => {
      // M-C 契约钉（她实测实锤修）：调用方必须传 history（数组）——channel.call 真实签名 {system, history, tools}；
      // 传 messages 会让 model 层 history.map 崩「history is not iterable」（sub_task 从落地即坏，本钉防回归）
      if (req && !Array.isArray(req.history)) throw new Error('CHANNEL_CONTRACT: history 必须是数组（收到 ' + typeof (req && req.history) + '）')
      seen.push(req)
      const step = script[Math.min(i, script.length - 1)]
      i += 1
      return { text: step.text ?? '', toolCalls: step.toolCalls ?? [], usage: step.usage ?? { input: 100, output: 50 }, channel: 'mock', model: 'mock-1', latencyMs: 5 }
    },
  }
}

const mockTools = (handler) => ({ runTool: async (name, args) => handler(name, args) })
const gate = ({ enabled = true, used = 0, limit = 25_000_000, turnLimit = 80_000 } = {}) => {
  const rec = []
  return {
    rec,
    preflight: (nw) => (!enabled || used < limit ? { ok: true } : { ok: false, code: 'BUDGET_TRIPPED', truth: '今日预算已熔断' }),
    record: (i, o) => rec.push([i, o]),
    checkTurn: (t) => (t > turnLimit ? { ok: false, code: 'BUDGET_TRIPPED', truth: '单轮用量已超限' } : { ok: true }),
  }
}

test('M-C-1 ①：纯文本子任务——单轮返回报告（零工具即收）', async () => {
  const ch = mockChannel([{ text: '报告：查完了，结论是 A。' }])
  const r = await runSubLoop({ channel: ch, userText: '查一下 X', systemText: '你是子智能体。' })
  assert.equal(r.ok, true)
  assert.equal(r.text, '报告：查完了，结论是 A。')
  assert.equal(r.rounds, 1)
  assert.equal(r.toolCalls, 0)
  assert.equal(ch.seen[0].history.length, 1, 'fresh history——只有任务消息（零主会话泄漏）')
  assert.equal(ch.seen[0].system, '你是子智能体。')
})

test('M-C-1 ②：工具轮——子循环跑工具并继续想（结果回灌下一轮）', async () => {
  const ch = mockChannel([
    { text: '我先查账。', toolCalls: [{ id: 'c1', name: 'recall', args: { q: 'X' } }] },
    { text: '查完了：X 的结论是 B。' },
  ])
  const tools = mockTools((name, args) => ({ ok: true, note: `查到 ${args.q} 的记录 3 条` }))
  const r = await runSubLoop({ channel: ch, tools, userText: '查 X' })
  assert.equal(r.rounds, 2)
  assert.equal(r.toolCalls, 1)
  assert.equal(r.text, '查完了：X 的结论是 B。')
  const round2 = ch.seen[1].history
  assert.equal(round2.length, 3, 'user + assistant(toolCalls) + tool(结果回灌)')
  assert.equal(round2[2].role, 'tool_result')
  assert.match(String(round2[2].content), /查到 X 的记录 3 条/) // content 为字符串（OpenAI tool 形状）
  assert.equal(round2[2].toolCallId, 'c1', 'tool_call_id 与 assistant.toolCalls[0].id 一致')
})

test('M-C-1 ③：readonly=true 冷上下文审核——工具调用被拒（只读真话）', async () => {
  const ch = mockChannel([
    { text: '我要写文件。', toolCalls: [{ id: 'c1', name: 'writeSomething', args: {} }] },
    { text: '明白，只读评审：材料结论 C。' },
  ])
  let toolRan = false
  const tools = mockTools(() => { toolRan = true; return { ok: true } })
  const r = await runSubLoop({ channel: ch, tools, userText: '审这段材料', readonly: true })
  assert.equal(toolRan, false, 'readonly 子循环的工具**没有真跑**（冷上下文审核——写/执行不进场）')
  assert.match(r.text, /只读评审/)
  assert.ok(ch.seen.every((s) => s.history.every((m) => m.role !== 'tool_result' || String(m.content).includes('只读子循环'))), '拒答真话回灌（小弟知道自己被限了）')
})

test('M-C-1 ④：轮数硬顶——到顶交半程报告（真话 note，不假装跑完）', async () => {
  const ch = mockChannel([{ text: '还在干。', toolCalls: [{ id: 'c', name: 'recall', args: { q: 'x' } }] }])
  const tools = mockTools(() => ({ ok: true, note: 'ok' }))
  const r = await runSubLoop({ channel: ch, tools, userText: '长活', maxRounds: 2 })
  assert.equal(r.rounds, 2)
  assert.match(r.note ?? '', /轮数到顶.*没跑完不假装跑完/)
})

test('M-C-1 ⑤：预算闸三挂点——每轮 preflight + record + checkTurn', async () => {
  const ch = mockChannel([
    { text: '干。', toolCalls: [{ id: 'c1', name: 'recall', args: {} }], usage: { input: 1000, output: 500 } },
    { text: '完。', usage: { input: 1000, output: 500 } },
  ])
  const tools = mockTools(() => ({ ok: true }))
  const g = gate({ turnLimit: 5_000 })
  const r = await runSubLoop({ channel: ch, budgetGate: g, tools, userText: '查' })
  assert.equal(r.ok, true)
  assert.equal(g.rec.length, 2, '两轮都落 record（她的 token 一分不漏账）')
  assert.equal(r.usage.input, 2000, '子循环 usage 累计')
})

test('M-C-1 ⑥：单日熔断传导——preflight 不 ok → ChannelError(BUDGET_TRIPPED)', async () => {
  const ch = mockChannel([{ text: 'x' }])
  const g = gate({ used: 30_000_000, limit: 25_000_000 })
  await assert.rejects(
    () => runSubLoop({ channel: ch, budgetGate: g, userText: '查' }),
    (e) => e instanceof ChannelError && e.code === 'BUDGET_TRIPPED',
  )
})

test('M-C-1 ⑦：目标缺 → 报错（子智能体要知道干什么）', async () => {
  await assert.rejects(() => runSubLoop({ channel: mockChannel([]), userText: '' }), /目标.*缺/)
})

test('M-C 复审缺口修复钉：onRecord 落账回调（子循环消耗挂 usage.jsonl，不低估回放）', async () => {
  const ch = mockChannel([
    { text: '干。', toolCalls: [{ id: 'c1', name: 'recall', args: {} }], usage: { input: 700, output: 300 } },
    { text: '完。', usage: { input: 500, output: 250 } },
  ])
  const tools = mockTools(() => ({ ok: true }))
  const rec = []
  const r = await runSubLoop({ channel: ch, tools, userText: '查', onRecord: (row) => rec.push(row) })
  assert.equal(rec.length, 2, '两轮都回调 onRecord（落 usage.jsonl 的钩子）')
  assert.equal(rec[0].usageIn, 700)
  assert.equal(rec[1].note, 'subtask', 'note 标记 subtask（回放/分账可辨识）')
  assert.equal(r.usage.input, 1200, '内存累计照旧')
})

test('M-C 复审收尾钉：嵌套深度拒（真分发链） + 墙钟顶 + reopen 清旧报告', async () => {
  // ① 嵌套深度：走真 tools.mjs 分发——depth=1 的 ctx 调 sub_task → 被拒（防失控递归）
  const { createTools } = await import('../tools.mjs')
  let spawnedGoal = ''
  const toolsReal = createTools({
    serviceUrl: 'http://127.0.0.1:12741', token: 'TEST', log: () => {},
    taskboard: { list: () => [], create: () => ({}), update: () => ({}) },
    subTaskRunner: ({ goal }) => { spawnedGoal = goal; return { ok: true, text: '跑完' } },
  })
  const rNested = await toolsReal.runTool('sub_task', { goal: '小弟的小弟' }, { subDepth: 1 })
  assert.equal(spawnedGoal, '', 'depth=1 不真派（嵌套拒——小弟的小弟不允许）')
  assert.match(rNested.note ?? '', /嵌套深度限制/)
  await toolsReal.runTool('sub_task', { goal: '正经小弟' }, { subDepth: 0 })
  assert.equal(spawnedGoal, '正经小弟', 'depth=0 正常派发')
  // ② 墙钟顶：流逝假钟（每次 now() 推进 60s）→ deadline 算完下一查即超 → 半程报告
  let clock = 0
  const ch3 = mockChannel([{ text: '还在干。', toolCalls: [{ id: 'c', name: 'recall', args: {} }] }])
  const r3 = await runSubLoop({ channel: ch3, tools: mockTools(() => ({ ok: true })), userText: '长活', wallClockMs: 100, now: () => (clock += 60_000) })
  assert.match(r3.note ?? '', /时长到顶/, '墙钟硬顶触发（半程报告真话）')
  // ③ reopen 清旧报告（复审 F3-②）——独立 tmpdir（subloop.test 无 fixture helper，自建）
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { createTaskboard } = await import('../taskboard.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'shihai-tb-'))
  try {
    const tb = createTaskboard({ shellDir: dir, log: () => {} })
    const t = tb.create({ subject: '带旧报告的卡' })
    tb.update({ id: t.id, expectedRevision: 1, action: 'claim', owner: 'amikar' })
    tb.update({ id: t.id, expectedRevision: 2, action: 'done', report: '旧报告' })
    const reopened = tb.update({ id: t.id, expectedRevision: 3, action: 'reopen' })
    assert.equal(reopened.execution?.report ?? '', '', '重开清旧报告（防误读）')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('M-C-v2 async 并行钉：mode=async 立回 taskId + sub_status 查到 done（真并行不阻塞）', async () => {
  const { createTools } = await import('../tools.mjs')
  const resolvers = []
  const slowRunner = ({ goal }) => new Promise((resolve) => { resolvers.push(() => resolve({ ok: true, text: `报告：${goal} 干完了`, rounds: 2 })) })
  const tools = createTools({
    serviceUrl: 'http://127.0.0.1:12741', token: 'TEST', log: () => {},
    taskboard: { list: () => [], create: () => ({}), update: () => ({}) },
    subTaskRunner: slowRunner,
  })
  // 连派两个 async（立刻返回 running——不阻塞）
  const p1 = await tools.runTool('sub_task', { goal: '并行活一', mode: 'async' })
  const p2 = await tools.runTool('sub_task', { goal: '并行活二', mode: 'async' })
  assert.equal(p1.ok, true)
  assert.match(p1.note ?? '', /后台跑起来了/)
  assert.notEqual(p1.taskId, p2.taskId, '两个 taskId 独立（真并行连派）')
  // 列表概览：两个 running
  const list = await tools.runTool('sub_status', {})
  assert.equal(list.count, 2)
  // 放行完成（两个都 resolve）→ sub_status 查到 done + 报告
  resolvers.forEach((fn) => fn())
  await new Promise((r) => setTimeout(r, 30))
  const s1 = await tools.runTool('sub_status', { taskId: p1.taskId })
  assert.equal(s1.status, 'done')
  assert.match(s1.report ?? '', /并行活一 干完了/, '报告全文带回')
  // 未知 taskId → 真话
  const miss = await tools.runTool('sub_status', { taskId: 'sub-999' })
  assert.equal(miss.ok, false)
})


/* ---------------- Phase 8-B/C 子任务持久化钉（v4.0 Phase 8）---------------- */

test('8-B/C subtask-store：持久化 ID / 幂等 upsert / 终态不被覆盖 / 重启恢复 running→interrupted', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { createSubtaskStore } = await import('../subtask-store.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'substore-'))
  const file = join(dir, 'subtasks.json')
  try {
    // ① 分配 ID：持久化 seq（重开文件不重置）
    const s1 = createSubtaskStore(file, () => {})
    const id1 = s1.allocId()
    const id2 = s1.allocId()
    assert.equal(id1, 'sub-1'); assert.equal(id2, 'sub-2')
    const s2 = createSubtaskStore(file, () => {})
    assert.equal(s2.allocId(), 'sub-3', '重启后 seq 续上（不复用旧 ID）')
    // ② 幂等 upsert + 终态保护
    s2.upsert({ id: 'sub-3', status: 'running', goal: 'g' })
    s2.upsert({ id: 'sub-3', status: 'completed', report: 'r', rounds: 2 })
    s2.upsert({ id: 'sub-3', status: 'running', goal: 'g2' }) // 迟到 running 不覆盖终态
    assert.equal(s2.get('sub-3').status, 'completed', '终态不被 running 覆盖')
    assert.equal(s2.get('sub-3').report, 'r', 'report 保留')
    // ③ 重启恢复：running → interrupted
    s2.upsert({ id: 'sub-4', status: 'running', goal: 'still running' })
    const s3 = createSubtaskStore(file, () => {})
    const rec = s3.recoverOnStart()
    assert.equal(rec, 1, '一条 running 被恢复')
    assert.equal(s3.get('sub-4').status, 'interrupted', '不伪装成完成')
    assert.equal(s3.get('sub-3').status, 'completed', '终态不被恢复逻辑改写')
    // ④ 统计
    const st = s3.stats()
    assert.equal(st.completed, 1); assert.equal(st.interrupted, 1)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('2026-12-07 钉：toolCall 无 id 时 assistant 与 tool 的 id 必须一致（她实测 INVALID_REQUEST 实案根因）', async () => {
  const ch = mockChannel([
    { text: '查。', toolCalls: [{ name: 'recall', args: { q: 'Y' } }] }, // 无 id——模型真实形态之一
    { text: '完了。' },
  ])
  const tools = mockTools(() => ({ ok: true }))
  const r = await runSubLoop({ channel: ch, tools, userText: '查 Y' })
  assert.equal(r.ok, true)
  const round2 = ch.seen[1].history
  const asst = round2.find((m) => m.role === 'assistant' && m.toolCalls)
  const toolMsg = round2.find((m) => m.role === 'tool_result')
  assert.ok(asst && toolMsg, 'assistant + tool 都在')
  assert.equal(toolMsg.toolCallId, asst.toolCalls[0].id, '两侧 id 一致（此前 undefined vs call-* 不匹配致 API 拒）')
})

test('多智能体岗位工具白名单：测试角色只能看到并调用验证工具', async () => {
  const ch = mockChannel([
    { text: '尝试写文件', toolCalls: [{ id: 'r1', name: 'writeFile', args: { path: 'x', content: 'no' } }] },
    { text: '权限限制已确认。' },
  ])
  let writes = 0
  const tools = {
    listTools: () => [
      { name: 'readFile', parameters: {} },
      { name: 'runCmd', parameters: {} },
      { name: 'writeFile', parameters: {} },
    ],
    runTool: async (name) => { if (name === 'writeFile') writes += 1; return { ok: true } },
  }
  const r = await runSubLoop({ channel: ch, tools, userText: '只做测试', allowedTools: ['readFile', 'runCmd'] })
  assert.equal(r.ok, true)
  assert.deepEqual(ch.seen[0].tools.map(x => x.name), ['readFile', 'runCmd'], '模型看见的工具 schema 已按角色过滤')
  assert.equal(writes, 0, '即便模型越权请求，执行口也会二次拒绝')
  assert.match(ch.seen[1].history.at(-1).content, /工具权限不包含 writeFile/)
})


test('岗位二次授权在工具执行前生效：白名单允许但路径策略拒绝时不写盘', async () => {
  const ch = mockChannel([
    { text: '尝试写入保护目录。', toolCalls: [{ id: 'c1', name: 'writeFile', args: { path: 'data/memory.json', content: '{}' } }] },
    { text: '写入被岗位权限拒绝。' },
  ])
  let toolRan = false
  const tools = mockTools(() => { toolRan = true; return { ok: true } })
  const r = await runSubLoop({
    channel: ch,
    tools,
    userText: '执行任务',
    allowedTools: ['writeFile'],
    toolGuard: (name, args) => ({ ok: name === 'writeFile' && args.path === 'shell/web/index.html', note: '岗位权限拒绝保护路径。' }),
  })
  assert.equal(toolRan, false)
  assert.match(String(ch.seen[1].history[2].content), /岗位权限拒绝保护路径/)
  assert.match(r.text, /被岗位权限拒绝/)
})
