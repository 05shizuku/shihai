/**
 * curiosity-capture.test.mjs —— R12 终审钉（独立审核员建议）：A+ 好奇自动捕获的集成测试。
 *
 * 背景：捕获写入面曾两次幻影修复（提交说明声称修复、diff 里没有 / 脚本静默失败）——
 * 根因之一是这条链路零测试覆盖且 catch 吞 ReferenceError 伪装网络失败。本钉用
 * mock 记忆服务（/recall + /remember）+ startShell 真管线，断言：
 *   ①她自己的话里冒出「我想知道X」→ 管线扫描后向记忆服务 POST /remember（kind=curiosity）
 *   ②context 非空（recordCuriosity 合并语义的前提）
 *   ③审计账记「捕获写入」（ReferenceError 无法再伪装成网络失败——吞错会表现为 POST 从未发生，断言直接红）
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import { join } from 'node:path'
import { startShell } from '../server.mjs'
import { tempHome, writeCredentials, writeConfig, writeServiceToken, cleanup } from './helpers.mjs'

/** mock 记忆服务：/recall（kind=open 返回空数组）+ /remember（记下收到的 body）。 */
function mockMemoryService() {
  const hits = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      const url = req.url ?? ''
      if (url.startsWith('/recall')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ v: 1, ok: true, items: [] }))
      } else if (url.startsWith('/remember')) {
        hits.push({ url, body: body ? JSON.parse(body) : {} })
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ v: 1, ok: true, id: 'r_testcurio', note: '记下了' }))
      } else {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ v: 1, ok: true }))
      }
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, hits, url: `http://127.0.0.1:${server.address().port}` }))
  })
}

test('A+ 好奇自动捕获：她的话里冒出「我想知道」→ 管线向记忆服务 POST /remember（kind=curiosity）', async (t) => {
  const svc = await mockMemoryService()
  t.after(() => svc.server.close())
  const { home, shellDir, cleanup: clean } = tempHome()
  t.after(() => cleanup(home))
  writeCredentials(shellDir)
  writeServiceToken(home, 'TEST_SVC_TOKEN')
  // 观察模式开 + 扫描间隔拉长（测试手动触发 scanOnce，不吃定时器）
  writeConfig(shellDir, {
    ...testShellConfigBase(),
    proactive: { enabled: true, mode: 'observe', deliveryEnabled: false, curiosityCaptureMax: 2, scanIntervalMs: 600000 },
  })
  const shell = await startShell({ home, port: 0, echo: false, serviceUrl: svc.url })
  t.after(() => shell.close())
  assert.ok(shell.proactive, '主动子系统已挂载（proactive.enabled=true）')
  // 种一条她自己的话（assistant 行——含「我想知道」的未解之问）
  const bookDir = join(shellDir, 'sessions')
  fs.mkdirSync(bookDir, { recursive: true })
  const bookPath = join(bookDir, 'qq-private-10001.jsonl')
  fs.writeFileSync(bookPath, JSON.stringify({ kind: 'assistant', at: Date.now(), text: '我想知道他今天过得好不好，要不要问问。' }) + '\n', 'utf8')
  // 手动触发一轮扫描
  await shell.proactive.scanOnce()
  // 断言：/remember 被 POST，kind=curiosity，context 非空
  assert.ok(svc.hits.length >= 1, `记忆服务收到 /remember（实收 ${svc.hits.length} 次）`)
  const body = svc.hits[0].body
  assert.equal(body.kind, 'curiosity', 'kind=curiosity（不是 fact）')
  assert.ok(String(body.context ?? '').trim().length > 0, 'context 非空（recordCuriosity 合并语义的前提）')
  assert.ok(String(body.text ?? '').includes('我想知道'), '正文来自她自己的话')
  // 审计账：捕获留痕（不是被 catch 吞掉的「写入失败」）
  const auditPath = join(shellDir, 'proactive', 'decisions.jsonl')
  const audit = fs.readFileSync(auditPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const captureRows = audit.filter((r) => r.source === 'curiosity-capture')
  assert.ok(captureRows.some((r) => String(r.why).includes('捕获写入')), '审计记「捕获写入」（不是写入失败——ReferenceError 无法再伪装）')
})

function testShellConfigBase() {
  return {
    channels: [{ name: 'mock-primary', api: 'deepseek-account', model: 'mock-flash', credential: 'deepseek-account', contextWindow: 128000, maxTokens: 8192 }],
  }
}
