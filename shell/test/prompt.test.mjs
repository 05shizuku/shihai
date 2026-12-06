/**
 * shell/test/prompt.test.mjs —— OS 组装器钉（M-B-4 SOUL/MEMORY 注入 + 既有契约回看）：
 *   ① SOUL/MEMORY 有界文档注入（身份根最锚——system 含【她的灵魂】/【核心记忆索引】，used 记 soul/memory）；
 *   ② 超限截断（不删减——截断 + 提示原文超长，完整文件在盘上）；
 *   ③ 无文件/空目录不挂段（契约 3「空面不挂」同款）；
 *   ④ 账本段/情绪段照旧（既有段序不被 SOUL/MEMORY 挤掉——OS 段仍在 SOUL 之后）。
 * /sections 用 mock fetchImpl（形状照契约：{ ok, at, sections, os }）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPrompt } from '../prompt.mjs'
import { rowsToHistory } from '../agent-loop.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function mockSections(overrides = {}) {
  return async (url) => ({
    status: 200,
    json: () => Promise.resolve({
      ok: true,
      at: new Date().toISOString(),
      sections: { emotion: '心情 平静', main: '账本主段测试', ...overrides.sections },
      os: { text: 'OS 段测试文本', used: ['os'], dropped: [], ...(overrides.os ?? {}) },
    }),
  })
}

function fixture(files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'shihai-soul-'))
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content, 'utf8')
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

test('M-B-4 ①（纠偏版）：MEMORY 索引注入 + **SOUL 不注入**（人格不设档案——她的性格从账本长出来）', async () => {
  const f = fixture({
    'SOUL.md': '# 她是谁\n\n你是 Amikar。维护者（称呼见账本 identity 条目）。',
    'MEMORY.md': '# 核心记忆索引\n\n- 维护者（同一人，称呼见账本 identity 条目）。',
  })
  try {
    const prompt = createPrompt({ serviceUrl: 'http://127.0.0.1:12741', token: 'TEST', fetchImpl: mockSections(), soulDir: f.dir })
    const r = await prompt.assemble({ scene: 'private:companion' })
    const memAt = r.system.indexOf('【核心记忆索引】')
    const osAt = r.system.indexOf('OS 段测试文本')
    assert.ok(memAt >= 0, 'system 含【核心记忆索引】段（纯事实导航）')
    assert.ok(osAt > memAt, 'OS 段在 MEMORY 之后')
    assert.equal(r.system.includes('【她的灵魂】'), false, 'SOUL 不注入（人格不设档案——2026-12-06 纠偏）')
    assert.equal(r.system.includes('你是 Amikar。维护者'), false, 'SOUL 的人格内容不进 prompt（她的性格由账本长出）')
    assert.equal(r.used.includes('soul'), false, 'used 不记 soul（撤出注入）')
    assert.equal(r.used[0], 'memory', 'used 首位 = memory')
    assert.ok(r.used.includes('os') && r.used.includes('main'), '既有段不丢（os/账本段照挂）')
  } finally { f.cleanup() }
})

test('M-B-4 ②：超限截断——不删减原文，截断 + 提示（完整文件在盘上）', async () => {
  const f = fixture({ 'MEMORY.md': '长'.repeat(4_000) })
  try {
    const prompt = createPrompt({ serviceUrl: 'http://127.0.0.1:12741', token: 'TEST', fetchImpl: mockSections(), soulDir: f.dir })
    const r = await prompt.assemble({ scene: 'solo' })
    assert.ok(r.system.includes('已截断'), '截断提示在场')
    assert.ok(r.system.includes('4000 字符超上限 3000'), '报告原文长度与上限')
    assert.equal(r.system.indexOf('长'.repeat(3_000)) >= 0, true, '截断体在场（3000 字符）')
    assert.equal(readFileSync(join(f.dir, 'MEMORY.md'), 'utf8').length, 4_000, '原文件一字不动（超限不删减）')
  } finally { f.cleanup() }
})

test('M-B-4 ③：无 SOUL/MEMORY 文件不挂段（空面不挂——契约 3 同款）', async () => {
  const f = fixture({})
  try {
    const prompt = createPrompt({ serviceUrl: 'http://127.0.0.1:12741', token: 'TEST', fetchImpl: mockSections(), soulDir: f.dir })
    const r = await prompt.assemble({ scene: 'solo' })
    assert.equal(r.used.includes('soul'), false, '无 SOUL 文件 → 不挂 soul 段')
    assert.equal(r.used.includes('memory'), false, '无 MEMORY 文件 → 不挂 memory 段')
    assert.ok(r.used.includes('os'), '其余段照常')
    assert.ok(existsSync(f.dir), 'soulDir 本身可以不存在文件（目录由 server ensure）')
  } finally { f.cleanup() }
})

test('M-B-4 ④：soulDir 缺省 null（旧调用面零破坏——不传就不挂段）', async () => {
  const prompt = createPrompt({ serviceUrl: 'http://127.0.0.1:12741', token: 'TEST', fetchImpl: mockSections() })
  const r = await prompt.assemble({ scene: 'solo' })
  assert.equal(r.used.includes('soul'), false)
  assert.ok(r.system.includes('OS 段测试文本'), '段序主体照旧')
})


test('rowsToHistory 断裂历史补全钉（她实测 INVALID_REQUEST 实案）：assistant(toolCalls) 缺回执 → 读取侧补中断占位 tool 行（账本不动）', () => {
  // 断裂：assistant 带 toolCalls 但后面没有对应 tool_result（中断/失败轮的真实形态）
  const rows = [
    { kind: 'user', text: '干活' },
    { kind: 'assistant', text: '', toolCalls: [{ id: 'call-1', name: 'look', args: {} }] },
    { kind: 'user', text: '再来' },
  ]
  const h = rowsToHistory(rows)
  assert.equal(h.length, 4, 'user + assistant + 补 tool_result + user')
  assert.equal(h[2].role, 'tool_result')
  assert.equal(h[2].toolCallId, 'call-1')
  assert.match(String(h[2].content), /中断/, '占位文案标明中断（真话）')
  // 正常配对：零插入（防过度补全）
  const rows2 = [
    { kind: 'user', text: 'a' },
    { kind: 'assistant', text: '', toolCalls: [{ id: 'c1', name: 'look' }] },
    { kind: 'tool', toolCallId: 'c1', name: 'look', receipt: { ok: true } },
  ]
  assert.equal(rowsToHistory(rows2).length, 3, '正常配对零插入')
})
