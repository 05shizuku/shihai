/**
 * shell/test/tools.test.mjs —— 工具面钉（R6 批 A，§0.7 契约 7-8 / §0.8 / #24）：
 * ① schema 机械对拍钉（tools-specs.mjs 逐字副本 ↔ index.js toolSpecs 源区现抽现评，9/9）；
 * ② REJECTS 族逐字钉（OUT_OF_SCOPE_NOTE 从 index.js 源码抽字面量比）；
 * ③ 临时识海服务（startServer({home: 临时目录})——绝不碰真账，生产 12741 零接触）：
 *    九工具 HTTP 转译 + 信封剥离 + 对拍钉（HTTP 回执 ↔ 命令层直调深比）；
 * ④ HTTP 层错误 fallback（R4A-001 同款）+ 传不到真话 + 截断留证 spill；
 * ⑤ 挡下：九件之外的工具名 → 兜底形状 + 同文案 + 拒绝日志出声。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import http from 'node:http'
import { OUT_OF_SCOPE_NOTE, REJECTS, rejectFallback } from '../tools.mjs'
import { toolSpecs as copySpecs } from '../tools-specs.mjs'
import { createTools } from '../tools.mjs'
import { tempHome, cleanup } from './helpers.mjs'

const REPO = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]+$/, '')
const INDEX_JS = join(REPO, 'dsh-remember', 'index.js')

/* ---------------- ① schema 机械对拍钉 ---------------- */

function extractRegion(lines) {
  const find = (needle, from = 0) => {
    for (let i = from; i < lines.length; i++) if (lines[i].includes(needle)) return i
    throw new Error('not found: ' + needle)
  }
  const s1 = find('const defineTool = (spec) => spec')
  const toJsonEnd = find('additionalProperties: false }', s1)
  const slice1End = toJsonEnd + 1
  if ((lines[slice1End] ?? '').trim() !== '}') throw new Error('toJsonSchema 收尾定位失败')
  const vik = find('const VIKARMA_REASONS')
  const ts = find('function toolSpecs(executes) {')
  const lastExec = find('executes.transform,', ts)
  let arrClose = -1
  for (let i = lastExec; i < lines.length; i++) if (lines[i].trim() === ']' && lines[i].startsWith('  ]')) { arrClose = i; break }
  if (arrClose < 0) throw new Error('toolSpecs 数组收尾定位失败')
  let fnClose = -1
  for (let i = arrClose + 1; i < lines.length; i++) if (lines[i] === '}') { fnClose = i; break }
  if (fnClose < 0) throw new Error('toolSpecs 函数收尾定位失败')
  return {
    slice1: lines.slice(s1, slice1End + 1),
    slice2: lines.slice(vik, fnClose + 1),
  }
}

test('机械对拍钉：index.js 源区现抽现评 ↔ tools-specs.mjs 副本，文本区逐字同 + 规格深比 9/9', async () => {
  // R12 修复（二轮评审环境差异类）：行尾归一——git archive/checkout 的 CRLF 不再绊倒精确比较
  const indexLines = readFileSync(INDEX_JS, 'utf8').replace(/\r/g, '').split('\n')
  const { slice1, slice2 } = extractRegion(indexLines)
  const copyLines = readFileSync(join(REPO, 'shell', 'tools-specs.mjs'), 'utf8').replace(/\r/g, '').split('\n')
  const { slice1: c1, slice2: c2 } = extractRegion(copyLines)
  assert.deepEqual(c1, slice1, '定义区（defineTool/isObj/toJsonSchema）逐字同')
  assert.deepEqual(c2, slice2, '规格区（VIKARMA_REASONS + toolSpecs 九件）逐字同')

  // 现抽现评：把 index.js 源区放进临时模块（stub executes），与副本的 toolSpecs 输出深比。
  const stubMod = [
    `import { KINDS } from ${JSON.stringify(pathToFileURL(join(REPO, 'core', 'memory.js')).href)}`,
    `import { EMOTION_KINDS } from ${JSON.stringify(pathToFileURL(join(REPO, 'core', 'emotion.js')).href)}`,
    ...slice1,
    ...slice2,
    `export const specs = toolSpecs(new Proxy({}, { get: (_t, k) => async () => ({ __exec: String(k) }) }))`,
  ].join('\n')
  const tmpFile = join(tmpdir(), `shihai-specs-pin-${Date.now()}.mjs`)
  writeFileSync(tmpFile, stubMod, 'utf8')
  const { specs: originalSpecs } = await import(pathToFileURL(tmpFile).href)
  const copyOut = copySpecs(new Proxy({}, { get: (_t, k) => async () => ({ __exec: String(k) }) }))
  const pick = (s) => JSON.stringify({ name: s.name, description: s.description, parameters: s.parameters, output: s.output })
  assert.equal(originalSpecs.length, 9, '九件')
  assert.equal(copyOut.length, 9)
  for (let i = 0; i < 9; i++) {
    assert.equal(pick(originalSpecs[i]), pick(copyOut[i]), `第 ${i + 1} 件（${originalSpecs[i].name}）逐字同`)
  }
})

test('REJECTS 逐字钉：OUT_OF_SCOPE_NOTE 与 index.js 源码字面量同文；形状表在场', () => {
  const src = readFileSync(INDEX_JS, 'utf8')
  const m = src.match(/const OUT_OF_SCOPE_NOTE = '(.+)'/)
  assert.ok(m, 'index.js 里抽得到原文')
  assert.equal(OUT_OF_SCOPE_NOTE, m[1], '挡下同文案（P0② 契约 8 继承）——一字不动')
  for (const k of ['memory_list', 'emotion_state', 'emotion_tune', 'vikarma', 'narrate', 'transform']) {
    assert.ok(REJECTS[k], `形状表含 ${k}`)
  }
  const shape = rejectFallback()
  assert.deepEqual(shape, { ok: false, id: '', items: [], note: OUT_OF_SCOPE_NOTE }, '兜底形状同款')
})

/* ---------------- ③ 临时识海服务 + HTTP 转译 ---------------- */

const TOOL_NAMES = ['remember', 'recall', 'forget', 'memory_list', 'emotion_state', 'emotion_tune', 'vikarma', 'narrate', 'transform']

/** 归一化：随机 id（含渲染串内嵌）/ 时刻 → 占位（对拍深比用）。 */
function norm(x) {
  return JSON.parse(
    JSON.stringify(x, (k, v) => {
      if ((k === 'id' || k === 'nodeId') && typeof v === 'string' && /^[a-z]+_[A-Za-z0-9]+$/.test(v)) return 'ID'
      if (k === 'at' && typeof v === 'number') return 'AT'
      if (k === 'at' && typeof v === 'string' && /^\d{4}-/.test(v)) return 'AT'
      if (typeof v === 'string') return v.replace(/\b[rnwvh]_[a-z0-9]{6,}\b/gi, 'ID')
      return v
    }),
  )
}

async function startTestService() {
  const { startServer } = await import('../../service/server.mjs')
  const { home } = tempHome()
  const svc = await startServer({ home, port: 0, echo: false })
  return { svc, home, url: `http://127.0.0.1:${svc.port}`, token: svc.token }
}

test('临时识海服务：九工具转译 + 信封剥离 + 对拍钉（HTTP 回执 ↔ 命令层直调深比）', async () => {
  const { svc, home, url, token } = await startTestService()
  try {
    const tools = createTools({ serviceUrl: url, token, toolTimeoutMs: 10_000, toolReceiptMaxBytes: 1 << 20, log: () => {} })
    const names = tools.names()
    assert.deepEqual(names.sort(), [...TOOL_NAMES].sort(), '九件在册（names 只报九件——本地 look/act 另立规格不进对拍）')
    // schema 面给模型：name/description/parameters 与 toolSpecs 一致（output/schema 不出去）
    // R11 批 F 二批：本地两件 look/act 追加给模型（眼和手）→ 11 = 9 + 2
    const listed = tools.listTools()
    assert.equal(listed.length, 35, '九件 + 本地 look/act 两件（眼和手） + 读文档（docx 直链，R11 批 F） + 锁屏批四件（winRead/winAct/winShot/群记录） + 主动私聊（sendPrivate，R12） + 任务卡（task_card，M2.5/M3） + 子智能体（sub_task，M-C-1） + 子任务状态（sub_status，M-C-v2） + 文件三件（listDir/readFile/writeFile，2026-12-07 维护者批准） + readUrl（2026-12-07 维护者批准） + 扩展六件（webSearch/sendGroup/copyFile/moveFile/deleteFile/fileInfo，2026-12-07 维护者「把能给的都给她安排上」） + readImage（2026-12-07 群图直链修复批） + collab_manage（主控团队方向盘）')
    assert.ok(listed.every((t) => t.name && t.description && t.parameters?.type === 'object'))

    // 对拍钉：命令层直调（service/server.mjs 同一组装式）vs 壳走 HTTP
    const { createBook, loadBook, loadEchoIndex, loadVikarmaIndex, loadFeelTracker, loadEmotionIndex } = await import('../../core/protocol/book.js')
    const { createRuntimeInit } = await import('../../dsh-remember/lib/runtime-init.mjs')
    const { DEFAULTS } = await import('../../dsh-remember/index.js')
    const { createEmotionCommands } = await import('../../dsh-remember/commands/emotion.mjs')
    const { createLedgerCommands } = await import('../../dsh-remember/commands/ledger.mjs')
    const { createRecallCommands } = await import('../../dsh-remember/commands/recall.mjs')
    const { createWriteCommands } = await import('../../dsh-remember/commands/write.mjs')
    const { createRememberCommands } = await import('../../dsh-remember/commands/remember.mjs')
    const { join } = await import('node:path')
    const dataDir = join(home, '.dsh-remember')
    const book = createBook({ dataDir, log: () => {}, dshHome: home, bodyHome: join(home, '.dsh-body'), rememberTag: 'dsh-remember', bodySourceTag: 'dsh-body' })
    loadBook(book)
    const runtime = createRuntimeInit({ defaults: DEFAULTS, book, log: () => {} })
    const { getCfg, loadFastIndex, loadIntentIndex, fastAllEvents, intentAllEvents } = runtime
    loadFastIndex(Date.now())
    loadIntentIndex(Date.now())
    loadEchoIndex(book, Date.now())
    loadVikarmaIndex(book)
    loadFeelTracker(book)
    loadEmotionIndex(book)
    const emotion = createEmotionCommands({ book, log: () => {}, cfg: getCfg, resolveDshHome: () => home })
    const pulls = { ...emotion, fastAllEvents, intentAllEvents }
    const ledger = createLedgerCommands({ book, log: () => {}, cfg: getCfg, pulls, emo: emotion })
    const recallCommands = createRecallCommands({ book, log: () => {}, cfg: getCfg, pulls, ledger, emo: emotion })
    const writeCommands = createWriteCommands({ book, log: () => {}, cfg: getCfg, ledger })
    const rememberCommands = createRememberCommands({ book, log: () => {}, cfg: getCfg, ledger, emo: emotion })
    const ctx = { cwd: '', sessionId: 'sid-pair' }

    const pairs = [
      ['remember', { text: '早起了，记一笔', kind: 'fact', weight: 0.6 }, (args, c) => rememberCommands.remember(args, c)],
      ['narrate', { text: '今天想了很多', }, (args, c) => writeCommands.narrate(args, c)],
      ['forget', { query: '早起了' }, (args, c) => writeCommands.forget(args, c)],
      ['vikarma', { text: '测试违熏', reason: '测试' }, (args, c) => emotion.vikarma(args, c)],
      ['transform', { seedId: 'r_nope', insight: '测试' }, (args, c) => writeCommands.transform(args, c)],
      ['memory_list', {}, (_args, c) => ledger.memoryList({}, c)],
      ['emotion_state', { limit: 3 }, (args) => emotion.emotionState(args)],
      ['emotion_tune', { emotion: '平静', delta: 1 }, (args) => emotion.emotionTune(args)],
      ['recall', { q: '早' }, (args, c) => recallCommands.recall(args, c)],
    ]
    for (const [name, args, direct] of pairs) {
      const viaHttp = await tools.runTool(name, args, ctx)
      const directReceipt = await direct(args, ctx)
      assert.deepEqual(norm(viaHttp), norm(directReceipt), `对拍钉 ${name}：HTTP 回执 = 命令层回执（剥 v:1 信封后逐字同形）`)
    }
  } finally {
    await svc.close()
    cleanup(home)
  }
})

test('HTTP 层真话钉：401/认不出的应答走 fallback 形状装 note（R4A-001 同款）；传不到 = transportError 真话', async () => {
  // 401：token 错
  const { svc, home, url, token } = await startTestService()
  try {
    const tools = createTools({ serviceUrl: url, token: `${token}X`, toolTimeoutMs: 5_000, log: () => {} })
    const r = await tools.runTool('memory_list', {}, {})
    assert.equal(r.ok, false)
    assert.match(r.note, /识海服务拒了这一手（HTTP 401）/, '服务的真话装进 note')
    assert.deepEqual(Object.keys(r).sort(), ['items', 'note', 'ok', 'summary'], 'fallback 形状合规（缺必填会被校验层当坏结果）')
  } finally {
    await svc.close()
    cleanup(home)
  }
  // 传不到
  const tools2 = createTools({ serviceUrl: 'http://127.0.0.1:1', token: 'x', toolTimeoutMs: 2_000, log: () => {} })
  const r2 = await tools2.runTool('remember', { text: 'x' }, {})
  assert.equal(r2.ok, false)
  assert.match(r2.note, /识海服务连不上/, 'transportError 真话，不假装成功')
})

test('截断留证钉：回执超 toolReceiptMaxBytes → 截断 + spill 文件 + note 指针', async () => {
  // mock 服务回一张大回执
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ v: 1, ok: true, id: 'r_big', note: '', blob: 'A'.repeat(5000) }))
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const bigUrl = `http://127.0.0.1:${server.address().port}`
  const { home, shellDir } = tempHome()
  try {
    const spills = []
    const tools = createTools({
      serviceUrl: bigUrl,
      token: 't',
      toolReceiptMaxBytes: 1024,
      spill: (text) => {
        const name = `spill/fake-${spills.length}.txt`
        spills.push(text)
        return name
      },
      log: () => {},
    })
    const r = await tools.runTool('vikarma', {}, {})
    assert.equal(r.ok, true)
    assert.equal(r.truncated, true)
    assert.match(r.note, /回执超长已截断，全文留证 spill\//, '上下文留指针')
    assert.ok(r._raw_head.length <= 1024 + 64)
    assert.equal(spills.length, 1)
  } finally {
    server.close()
    cleanup(home)
    void shellDir
  }
})

test('挡下钉：九件之外的工具名 → 兜底形状 + 同文案 + 拒绝日志出声（被挡不挂内容段，L124）', async () => {
  const { svc, home, url, token } = await startTestService()
  try {
    const logs = []
    const tools = createTools({ serviceUrl: url, token, log: (m) => logs.push(m) })
    for (const bad of ['bash', 'fs', 'web_search', 'subagent']) {
      const r = await tools.runTool(bad, {}, {})
      assert.equal(r.note, OUT_OF_SCOPE_NOTE, `${bad} → REJECTS 同文案`)
      assert.deepEqual(norm(r), norm(rejectFallback()), '兜底形状同款')
    }
    assert.ok(logs.filter((l) => l.includes('拒绝了一次范围外的调用')).length === 4, '拒绝日志出声（轮次级，不进账本——ADR-0011 ①）')
  } finally {
    await svc.close()
    cleanup(home)
  }
})

test('R11 批 F 二批：本地两件（眼/手）——look 真 C# 编译核截屏（确定性）+ 注入执行器验回执链 + act 假执行器验脚本与审计（键入内容不记）', { skip: process.platform === 'win32' ? false : '真实桌面截屏依赖 Windows PowerShell 与屏幕会话' }, async () => {
  const { svc, home, url, token } = await startTestService()
  const realLooksDir = join(home, 'looks-real')
  const audited = []
  try {
    // ① look 真截屏（C# 编译核——真 PS、真屏幕、确定性：SendKeys PRTSC 假阳性退役、
    //    CopyFromScreen 内联 PS 的 AMSI 拦截绕行——lib/screen-capture.cs 源码在仓运行时编译）
    const tools = createTools({
      serviceUrl: url, token, toolTimeoutMs: 30_000, toolReceiptMaxBytes: 1 << 20, log: () => {},
      localTools: { actEnabled: true, looksDir: realLooksDir, audit: (row) => audited.push(row) },
    })
    const look = await tools.runTool('look', {})
    assert.equal(look.ok, true, `look 成功（${look.note ?? ''}）`)
    assert.ok(look.image && look.image.startsWith('looks/'), `回执带 image 相对路径（${look.image}）`)
    const lookFile = join(realLooksDir, look.image.replace(/^looks\//, ''))
    assert.ok(existsSync(lookFile), '截屏文件在场（落盘路径与回执一致）')
    const head = readFileSync(lookFile).subarray(0, 2)
    assert.equal(head[0], 0xff, 'JPEG 魔数 FF')
    assert.equal(head[1], 0xd8, 'JPEG 魔数 D8')
    assert.ok(readFileSync(lookFile).length > 10_000, `截屏体积像样（${Math.round(readFileSync(lookFile).length / 1024)} KB——不是空图）`)
    // ② look 注入执行器：回执链确定性（假执行器按新脚本形状 Shot('…') 写文件）
    const scripts = []
    const toolsInj = createTools({
      serviceUrl: url, token, toolTimeoutMs: 10_000, toolReceiptMaxBytes: 1 << 20, log: () => {},
      localTools: {
        actEnabled: true, looksDir: join(home, 'looks-inj'), audit: () => {},
        psExec: async (script) => {
          scripts.push(script)
          const m = /Shot\('([^']+)'\)/.exec(script)
          if (m) writeFileSync(m[1], Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]))
          return 'OK'
        },
      },
    })
    const inj = await toolsInj.runTool('look', {})
    assert.equal(inj.ok, true, '注入执行器：Shot 路径解析+落盘+回执 OK')
    assert.ok(scripts.some((s) => s.includes('Add-Type -Path') && s.includes('screen-capture.cs')), '脚本在编译仓内 C# 核（lib/screen-capture.cs）')
    // ③ act：假执行器（真注入会动维护者鼠标——测试验脚本与审计，不真动）
    const tools2 = createTools({
      serviceUrl: url, token, toolTimeoutMs: 10_000, toolReceiptMaxBytes: 1 << 20, log: () => {},
      localTools: {
        actEnabled: true, looksDir: realLooksDir,
        audit: (row) => audited.push(row),
        psExec: async (script) => { scripts.push(script); return 'OK' },
      },
    })
    const click = await tools2.runTool('act', { action: 'click', x: 100, y: 200 })
    assert.equal(click.ok, true, 'click 成功（假执行器）')
    assert.ok(scripts.some((s) => s.includes('SetCursorPos(100,200)') && s.includes('mouse_event(2,0,0,0,0)')), 'click 脚本含 SetCursorPos+左键按下')
    const type = await tools2.runTool('act', { action: 'type', text: '密码abc123^' })
    assert.equal(type.ok, true, 'type 成功（假执行器）')
    const typeScript = scripts.find((s) => s.includes('SendKeys'))
    assert.ok(typeScript.includes('{^}'), 'SendKeys 元字符转义（^ → {^}）')
    // 审计：动作/坐标/键长在场，键入内容永不记
    assert.ok(audited.some((a) => a.action === 'act.click' && a.x === 100 && a.y === 200), 'click 审计（动作+坐标）')
    assert.ok(audited.some((a) => a.action === 'act.type' && a.chars === 9), 'type 审计（键长 9）')
    assert.ok(!audited.some((a) => JSON.stringify(a).includes('密码abc')), '键入内容永不进审计（隐私纪律）')
    // 总闸：actEnabled:false → 拒
    const tools3 = createTools({
      serviceUrl: url, token, toolTimeoutMs: 10_000, toolReceiptMaxBytes: 1 << 20, log: () => {},
      localTools: { actEnabled: false, looksDir: realLooksDir, audit: () => {}, psExec: async () => 'OK' },
    })
    const refused = await tools3.runTool('act', { action: 'click', x: 1, y: 1 })
    assert.equal(refused.ok, false, 'actEnabled:false → act 拒（真话点名配置）')
    assert.match(refused.note, /actEnabled/)
  } finally {
    await svc.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('文件三件钉（2026-12-07 维护者批准：她改前端所需 listDir/readFile/writeFile）：schema 在场 + 越界拒绝 + 目录/读/写真实往返', async () => {
  const { createTools } = await import('../tools.mjs')
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const dir = mkdtempSync(join(tmpdir(), 'repo-'))
  try {
    const tools = createTools({ serviceUrl: 'http://127.0.0.1:1', token: 't', repoRoot: dir })
    const names = tools.listTools().map((x) => x.name)
    assert.ok(names.includes('listDir') && names.includes('readFile') && names.includes('writeFile'), '三工具 schema 在场')
    // 越界拒绝
    const out = await tools.runTool('readFile', { path: 'C:/Windows/win.ini' })
    assert.equal(out.ok, false)
    assert.match(out.note, /越界/)
    // 写 → 读 → 列 真实往返
    const target = join(dir, 'a.txt')
    const w = await tools.runTool('writeFile', { path: target, content: 'hello 识海' })
    assert.equal(w.ok, true, '写成功')
    const r = await tools.runTool('readFile', { path: target })
    assert.equal(r.ok, true)
    assert.match(r.text, /hello 识海/)
    const l = await tools.runTool('listDir', { path: dir })
    assert.equal(l.ok, true)
    assert.ok(l.items.some((x) => x.name === 'a.txt'))
    // 禁区
    const bad = await tools.runTool('writeFile', { path: join(dir, '.git', 'x'), content: 'x' })
    assert.equal(bad.ok, false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})


test('子任务终态叫醒钉（2026-12-07 维护者批准·她的缺口提案接法 1）：async 完成/失败都触发 onSubtaskDone（落账后、带真实字段）', async () => {
  const { createTools } = await import('../tools.mjs')
  const seen = []
  const ok = createTools({
    serviceUrl: 'http://127.0.0.1:1', token: 't',
    subTaskRunner: async () => ({ ok: true, text: '报告正文', rounds: 3 }),
    onSubtaskDone: (rec) => { seen.push(rec) },
  })
  const r = await ok.runTool('sub_task', { goal: '干活', mode: 'async' })
  assert.equal(r.ok, true)
  assert.ok(r.taskId, 'async 立刻回 taskId')
  await new Promise((res) => setTimeout(res, 60))
  assert.equal(seen.length, 1, '完成回调恰好一次')
  assert.equal(seen[0].status, 'completed')
  assert.equal(seen[0].report, '报告正文')
  assert.equal(seen[0].rounds, 3)
  const bad = createTools({
    serviceUrl: 'http://127.0.0.1:1', token: 't',
    subTaskRunner: async () => { throw new Error('炸了') },
    onSubtaskDone: (rec) => { seen.push(rec) },
  })
  await bad.runTool('sub_task', { goal: '干活', mode: 'async' })
  await new Promise((res) => setTimeout(res, 60))
  const failedRec = seen.find((x) => x.status === 'failed')
  assert.ok(failedRec, '失败也回调（不静默）')
  assert.match(failedRec.error, /炸了/)
})


test('并发上限钉（评审 M2）：subtaskStore.stats().running >= 6 时 async 派活真话拒绝（不假装排队）', async () => {
  const { createTools } = await import('../tools.mjs')
  const cap = createTools({
    serviceUrl: 'http://127.0.0.1:1', token: 't',
    subtaskStore: { stats: () => ({ running: 6, total: 10 }), allocId: () => 'sub-x', upsert: () => {} },
    subTaskRunner: async () => ({ ok: true, text: 'r' }),
  })
  const r = await cap.runTool('sub_task', { goal: '再派一个', mode: 'async' })
  assert.equal(r.ok, false)
  assert.match(r.note, /并发上限/)
  // 有余量时正常派出
  const ok = createTools({
    serviceUrl: 'http://127.0.0.1:1', token: 't',
    subtaskStore: { stats: () => ({ running: 2 }), allocId: () => 'sub-y', upsert: () => {} },
    subTaskRunner: async () => ({ ok: true, text: 'r' }),
  })
  const r2 = await ok.runTool('sub_task', { goal: '正常派', mode: 'async' })
  assert.equal(r2.ok, true)
})


test('readUrl 钉（维护者批准·她直接读链接信息——不开浏览器）：正常读取/内网拒绝/非 URL 真话', async () => {
  const { createTools } = await import('../tools.mjs')
  const tools = createTools({
    serviceUrl: 'http://127.0.0.1:1', token: 't', repoRoot: REPO,
    fetchImpl: async () => new Response('<html><body>测试页面正文</body></html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }),
  })
  const r1 = await tools.runTool('readUrl', { url: 'https://example.com/page' })
  assert.equal(r1.ok, true, '正常 URL 读取（使用注入 fetch，不依赖外网）')
  assert.match(r1.text, /测试页面正文/, '正文提取正确')
  const r2 = await tools.runTool('readUrl', { url: 'http://127.0.0.1:1/secret' })
  assert.equal(r2.ok, false)
  assert.match(r2.note, /内网|拒绝/, '内网拒绝')
  const r3 = await tools.runTool('readUrl', { url: 'not a url' })
  assert.equal(r3.ok, false)
  assert.match(r3.note, /http/, '非 URL 真话')
  const names = tools.listTools().map((x) => x.name)
  assert.ok(names.includes('readUrl'), 'readUrl schema 在场')
})


test('接入范围闸钉（2026-12-07 维护者问「工作会话可以读取识海的数据，但是不能写入的限制有没有做」）：work 册六个写工具真话拒绝 / mind 册放行走服务面', async () => {
  const { createTools } = await import('../tools.mjs')
  const http = await import('node:http')
  const hits = []
  const srv = http.createServer((req, res) => {
    hits.push(req.url)
    let body = ''
    req.on('data', (ch) => { body += ch })
    req.on('end', () => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ v: 1, ok: true, id: 't1', note: '桩' })) })
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  try {
    const port = srv.address().port
    const tools = createTools({ serviceUrl: 'http://127.0.0.1:' + port, token: 't' })
    for (const tool of ['remember', 'forget', 'emotion_tune', 'vikarma', 'narrate', 'transform']) {
      const r = await tools.runTool(tool, {}, { bookAccess: 'work' })
      assert.equal(r.ok, false, tool + ' 在 work 册应拒绝')
      assert.match(r.note, /工作会话不写识海/, tool + ' 拒绝文案')
    }
    assert.equal(hits.length, 0, 'work 册写调用没到服务面（闸在工具层拦住）')
    const r2 = await tools.runTool('remember', { text: '测试' }, { bookAccess: 'mind' })
    assert.equal(r2.ok, true, 'mind 册 remember 放行')
    assert.equal(hits.length, 1, '服务面收到写调用')
    const r3 = await tools.runTool('remember', { text: '测试' }, {})
    assert.equal(r3.ok, true, '无 access 上下文默认放行')
    const r4 = await tools.runTool('recall', { q: '测试' }, { bookAccess: 'work' })
    assert.equal(r4.ok, true, 'work 册 recall 放行（只读不限）')
  } finally { try { srv.close() } catch { } }
})

test('群图直链修复钉（2026-12-07 维护者「修复一下」·她拉不到小七的图）：groupLog 完整 rkey 直链 + readImage 本地/URL 双路进上下文', async (t) => {
  const { createTools } = await import('../tools.mjs')
  const bridgeHome = process.env.SHIHAI_TEST_BRIDGE_HOME || ''
  if (!bridgeHome || !(await import('node:fs')).existsSync(bridgeHome)) { t.skip('设置 SHIHAI_TEST_BRIDGE_HOME 指向测试桥目录后才运行真实群图数据测试'); return }
  const tools = createTools({ serviceUrl: 'http://127.0.0.1:9', token: 't', repoRoot: REPO, bridgeHome })
  // ① groupLog：图片直链不被 100 字截断（rkey 全程在场）——群号从测试桥家册名自动发现
  const bh2 = bridgeHome
  const groupFile = (await import('node:fs')).readdirSync(bh2).find((f) => /^messages-group-.*\.jsonl$/.test(f))
  const groupId = groupFile ? groupFile.replace('messages-group-', '').replace('.jsonl', '') : ''
  const g = await tools.runTool('groupLog', { group: groupId, limit: 8 })
  assert.equal(g.ok, true)
  assert.match(g.text, /rkey=/, '直链带 rkey 段')
  const urlLine = (g.text.split('\n').find((l) => l.includes('[图片直链]')) ?? '')
  const u = /https?:\/\/\S+/.exec(urlLine)?.[0] ?? ''
  if (u.includes('rkey=')) assert.ok(u.length > 150, 'rkey 直链完整（' + u.length + ' 字 > 150）不被截断')
  // ② readImage 本地（桥照片库相对名）
  const photos = (await import('node:fs')).existsSync(join(bridgeHome, 'photos')) ? (await import('node:fs')).readdirSync(join(bridgeHome, 'photos')).filter((f) => /^g-/.test(f)) : []
  if (photos.length) {
    const r = await tools.runTool('readImage', { path: 'photos/' + photos[photos.length - 1] })
    assert.equal(r.ok, true, 'readImage 本地照片')
    assert.ok(r.image, '回执带 image 引用（图进上下文）')
  }
  // ③ readImage 内网拒（SSRF 红线）
  const r2 = await tools.runTool('readImage', { url: 'http://127.0.0.1:5099/x.jpg' })
  assert.equal(r2.ok, false)
  assert.match(r2.note, /QQ 多媒体域|只认/, '内网/非白名单域拒绝')
  // ④ grepFiles glob 通配（*.html 曾变 *\.html 非法正则）
  const r3 = await tools.runTool('grepFiles', { pattern: 'chatModelSel', glob: '*.html' })
  assert.equal(r3.ok, true, 'glob 通配合法')
})
