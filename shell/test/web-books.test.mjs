/**
 * shell/test/web-books.test.mjs —— R9 D-4 验收钉（册删除安全族 + 导出 TXT + 册搜索 + 测试册一键清）：
 *   · 导出钉：GET /web/export?sid= → [HH:MM] 谁：内容（工具行只 name+ok、多行压 ⏎）、行数对、
 *     RFC 5987 文件名（filename*=UTF-8'' + ASCII 兜底）、鉴权闸 401 / 坏 sid 400 / 册不在 404；
 *   · 搜索钉：GET /web/books?q= → 大小写不敏感扫 text（tool 无 text 不扫）→ hits 命中行数；
 *     无 q hits=0 形状稳定；行带 firstAt/test 字段；
 *   · 软删除钉：POST /web/books/delete → jsonl 原样移入 sessions/.trash（目录自动建；撞名加
 *     .1 序号不覆盖历史）→ 审计行 action='book.delete' 记 sid+行数**零内容**；无挂起面 →
 *     urgeCheck 记档 skipped；
 *   · 双不可删钉（D0-10）：①sid=当前活跃册（壳侧唯一可判的「活跃」= 聊天页默认册）400 人话；
 *     ②灯亮且票未消费 → 落点册（最新 qq-private 册，urge-hook.resolveScene 同款解析）400——
 *     夜里灯窗不接时语义与 urge-hook 同款（无未消费挂起 → 放行）；票消费后放行；
 *   · 标记钉：POST /web/books/mark → sessions/books-meta.json {sid:{test:true,markedAt}}；
 *     摘标删键；不在盘上 404；
 *   · 一键清钉：POST /web/books/purge-test {export:true} → 逐册导出 TXT 落 .trash/export/ +
 *     批量软删 + 审计（per-book via='purge-test' + 汇总）；活跃册跳过不炸批；再跑无事可做；
 *   · 30 天清扫钉：GET /web/books 顺手扫 .trash——mtime 超期件真删并记审计行 book.trash.purge；
 *   · 页面钉：搜索框 / 导出 a 链 / 删除 / 标测试 / 清理测试册 + 双声明两行都在 + 零依赖不变。
 * 绝不碰真账/生产：一切在 mkdtemp 临时目录；直写 sessions/<sid>.jsonl 当册（不走模型）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import http from 'node:http'
import { startShell } from '../server.mjs'
import { tempHome, testShellConfig, writeServiceToken, cleanup, join as joinPath } from './helpers.mjs'

/* ---------------- 夹具（轻装壳：不走 /chat 就不需要服务与模型；直写账当册） ---------------- */

async function startShellOnly(extraCfg = {}) {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
  atomicWriteJson(join(shellDir, 'config.json'), { v: 1, ...testShellConfig({}), ...extraCfg }, 0o600)
  atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: { 'deepseek-account': { token: 'TEST_TOKEN_E2E' } } }, 0o600)
  const shell = await startShell({ home, port: 0, echo: false })
  return { home, shellDir, shell }
}

function request(port, method, path, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8')
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path,
        method,
        headers: { ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}), ...headers },
      },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8')
          let json = null
          try { json = JSON.parse(raw || 'null') } catch { json = null }
          resolve({ status: res.statusCode, headers: res.headers, raw, json })
        })
      },
    )
    req.on('error', reject)
    if (data) req.end(data)
    else req.end()
  })
}

const webTokenOf = (shellDir) => JSON.parse(readFileSync(join(shellDir, 'web-token.json'), 'utf8')).token

async function login(port, token) {
  const res = await request(port, 'GET', `/web?token=${encodeURIComponent(token)}`)
  assert.equal(res.status, 200)
  const line = (res.headers['set-cookie'] ?? []).join('\n')
  return line.split('\n')[0].split(';')[0]
}

async function stopStack(stack) {
  if (stack.shell) await stack.shell.close()
  if (stack.home) cleanup(stack.home)
}

/** 直写一册（不走模型——D-4 的四件都以「册已在盘上」为输入）。 */
function seedBook(shellDir, sid, rows) {
  const dir = join(shellDir, 'sessions')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${sid}.jsonl`)
  appendFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  return file
}

/** 审计账直读（audit.jsonl 每行 JSON）。 */
function readAudit(shellDir) {
  const f = join(shellDir, 'audit.jsonl')
  if (!existsSync(f)) return []
  return readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
}

/* ---------------- 行夹具（固定本地时刻 → HH:MM 断言用同一套 Date 逻辑算） ---------------- */

const T0 = new Date(2026, 11, 2, 10, 30, 0).getTime() // 本地 2026-12-02 10:30:00
const hhmm = (ms) => {
  const d = new Date(ms)
  const p = (x) => String(x).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}
const rowUser = { at: T0, kind: 'user', text: '你好，今天天气如何', event: { id: 'e1', channel: 'web', scene: 'private:companion', from: '维护者', origin: 'companion' } }
const rowUserPlain = { at: T0, kind: 'user', text: '没有 from 的一句', event: { id: 'e2', channel: 'web', scene: 'private:companion', from: '', origin: '' } }
const rowAssistantMulti = { at: T0 + 60_000, kind: 'assistant', text: '第一行\n第二行' }
const rowToolOk = { at: T0 + 120_000, kind: 'tool', name: 'remember', toolCallId: 'tu_1', receipt: { ok: true, code: 'OK', note: '内部回执不进导出' } }
const rowToolFail = { at: T0 + 180_000, kind: 'tool', name: 'get_memory', toolCallId: 'tu_2', receipt: { ok: false, code: 'AUTH' } }
const rowSystem = { at: T0 + 240_000, kind: 'system', sub: 'note', text: '系统收尾真话' }

/* ---------------- ① 导出 TXT 钉 ---------------- */

test('导出 TXT 钉（R9 D-4）：格式 [HH:MM] 谁：内容（user 带 from/assistant 原文/多行压 ⏎/工具行只 name+ok/system text）、行数对、RFC 5987 文件名、401/400/404', async () => {
  const stack = await startShellOnly()
  try {
    const token = webTokenOf(stack.shellDir)
    const cookie = await login(stack.shell.port, token)
    const sid = 'web-d4exp-private-companion'
    seedBook(stack.shellDir, sid, [rowUser, rowAssistantMulti, rowToolOk, rowToolFail, rowSystem])
    // 无凭 401（fail-closed 同闸）
    const bare = await request(stack.shell.port, 'GET', `/web/export?sid=${sid}`)
    assert.equal(bare.status, 401)
    const res = await request(stack.shell.port, 'GET', `/web/export?sid=${sid}`, { headers: { cookie } })
    assert.equal(res.status, 200)
    assert.match(res.headers['content-type'], /text\/plain/, '纯文本')
    assert.match(res.headers['content-disposition'], /^attachment; filename="/, 'attachment 形状')
    assert.match(res.headers['content-disposition'], /filename\*=UTF-8''/, 'RFC 5987 filename* 在场')
    // 行数对：5 行账行 = 5 行 TXT（尾换行在内；x-book-lines 随手对账）
    const lines = res.raw.split('\n')
    assert.equal(lines[lines.length - 1], '', '尾换行')
    const body = lines.slice(0, -1)
    assert.equal(body.length, 5, '行数对：一行账行 = 一行 TXT')
    assert.equal(res.headers['x-book-lines'], '5')
    // 格式钉（判官件①）
    assert.equal(body[0], `[${hhmm(T0)}] 维护者：你好，今天天气如何`, 'user 行带 from')
    assert.equal(body[1], `[${hhmm(T0 + 60_000)}] assistant：第一行 ⏎ 第二行`, 'assistant 原文 + 多行压 ⏎')
    assert.equal(body[2], `[${hhmm(T0 + 120_000)}] tool remember：ok`, '工具行只 name+ok')
    assert.equal(body[3], `[${hhmm(T0 + 180_000)}] tool get_memory：fail`, '失败工具行只 name+fail')
    assert.equal(body[4], `[${hhmm(T0 + 240_000)}] system：系统收尾真话`, 'system 行 text 如实')
    // 隐私钉：回执/args/toolCallId 不进导出面
    assert.ok(!res.raw.includes('内部回执'), '回执 note 不进导出')
    assert.ok(!res.raw.includes('tu_1'), 'toolCallId 不进导出')
    // 文件名：册名（首句截断）+ -YYYYMMDD.txt；中文走 filename* 百分号编码，ASCII 兜底无裸中文
    const p2 = (x) => String(x).padStart(2, '0')
    const now = new Date()
    const ymd = `${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}`
    const fname = `你好，今天天气如何-${ymd}.txt`
    assert.ok(res.headers['content-disposition'].includes(`filename*=UTF-8''${encodeURIComponent(fname)}`), 'filename* = UTF-8 百分号编码的 册名-YYYYMMDD.txt')
    assert.ok(res.headers['content-disposition'].includes(`filename="${'_'.repeat(9)}-${ymd}.txt"`), 'ASCII 兜底 filename（非 ASCII 转 _）')
    // 坏 sid 400 / 册不在 404
    const badSid = await request(stack.shell.port, 'GET', '/web/export?sid=..%2Fetc', { headers: { cookie } })
    assert.equal(badSid.status, 400)
    const missing = await request(stack.shell.port, 'GET', '/web/export?sid=web-ghost-private-companion', { headers: { cookie } })
    assert.equal(missing.status, 404)
  } finally {
    await stopStack(stack)
  }
})

/* ---------------- ② 册搜索钉 ---------------- */

test('册搜索钉（R9 D-4）：q 大小写不敏感扫 text（tool 无 text 不扫、system summary 也算）→ hits 命中行数；无 q hits=0 形状稳定；行带 firstAt/test', async () => {
  const stack = await startShellOnly()
  try {
    const token = webTokenOf(stack.shellDir)
    const cookie = await login(stack.shell.port, token)
    seedBook(stack.shellDir, 'web-d4s1-private-companion', [
      { at: T0, kind: 'user', text: 'AbC 测试词在这里', event: { id: 'a1', channel: 'web', scene: 'private:companion', from: '维护者', origin: '' } },
      { at: T0 + 1, kind: 'assistant', text: '第二处 abc 也在' },
      { at: T0 + 2, kind: 'tool', name: 'remember', toolCallId: 'tu_x', receipt: { ok: true, note: 'abc 在回执里不算' } },
    ])
    seedBook(stack.shellDir, 'web-d4s2-private-companion', [
      { at: T0, kind: 'user', text: '完全无关的一册', event: { id: 'a2', channel: 'web', scene: 'private:companion', from: '维护者', origin: '' } },
      { at: T0 + 1, kind: 'system', sub: 'compaction', summary: '摘要里提到 AbC', coversAt: 0, keepTail: 0 },
    ])
    const res = await request(stack.shell.port, 'GET', '/web/books?q=ABC', { headers: { cookie } })
    assert.equal(res.status, 200)
    const s1 = res.json.books.find((b) => b.sid === 'web-d4s1-private-companion')
    const s2 = res.json.books.find((b) => b.sid === 'web-d4s2-private-companion')
    assert.equal(s1.hits, 2, 'user+assistant 各命中 1（回执里的 abc 不算——tool 无 text）')
    assert.equal(s2.hits, 1, 'system 的 summary 也算 text 面')
    // 无 q：hits 字段在且为 0（形状稳定），firstAt/test 在场
    const res2 = await request(stack.shell.port, 'GET', '/web/books', { headers: { cookie } })
    assert.equal(res2.status, 200)
    assert.ok(res2.json.books.every((b) => b.hits === 0), '无 q → hits=0（字段仍在）')
    assert.ok(res2.json.books.every((b) => 'firstAt' in b && typeof b.test === 'boolean'), 'firstAt/test 字段在场')
    const s1b = res2.json.books.find((b) => b.sid === 'web-d4s1-private-companion')
    assert.equal(s1b.firstAt, T0, 'firstAt = 首行 at')
  } finally {
    await stopStack(stack)
  }
})

/* ---------------- ③ 软删除钉（含撞名序号 + 审计零内容 + 挂起检查记档） ---------------- */

test('册软删除钉（R9 D-4）：POST /web/books/delete → jsonl 原样移入 sessions/.trash（目录自动建）、审计行记 sid+行数零内容、urgeCheck 记档 skipped、撞名加 .1 序号不覆盖、坏 sid 400/册不在 404', async () => {
  const stack = await startShellOnly()
  try {
    const token = webTokenOf(stack.shellDir)
    const cookie = await login(stack.shell.port, token)
    const sid = 'web-d4del-private-companion'
    const file = seedBook(stack.shellDir, sid, [rowUser, rowAssistantMulti])
    const rawBefore = readFileSync(file, 'utf8')
    const res = await request(stack.shell.port, 'POST', '/web/books/delete', { headers: { cookie }, body: { sid } })
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, true)
    assert.equal(res.json.lines, 2, '回执带行数')
    assert.ok(!existsSync(file), '原册文件移走')
    const trashFile = join(stack.shellDir, 'sessions', '.trash', `${sid}.jsonl`)
    assert.ok(existsSync(trashFile), '.trash 自动建 + 册躺里面')
    assert.equal(readFileSync(trashFile, 'utf8'), rawBefore, '移动是原样（字节不差）')
    // 审计行：action/sid/lines 在，零内容；无挂起面 → urgeCheck 记档 skipped
    const row = readAudit(stack.shellDir).find((a) => a.action === 'book.delete')
    assert.ok(row, '审计行在')
    assert.equal(row.sid, sid)
    assert.equal(row.lines, 2)
    assert.ok(!JSON.stringify(row).includes('你好'), '审计零内容（正文一个字都不进）')
    assert.match(row.urgeCheck, /skipped/, '无挂起面 → 检查跳过并记档')
    // 撞名序号：同名册重建再删 → .trash/<sid>.1.jsonl（第一份不被覆盖）
    seedBook(stack.shellDir, sid, [rowUser])
    const res2 = await request(stack.shell.port, 'POST', '/web/books/delete', { headers: { cookie }, body: { sid } })
    assert.equal(res2.status, 200)
    assert.equal(res2.json.trash, `${sid}.1.jsonl`, '撞名加 .1 序号')
    assert.ok(existsSync(trashFile), '第一份 trash 还在（不覆盖历史）')
    // 坏 sid 400 / 册不在 404
    const bad = await request(stack.shell.port, 'POST', '/web/books/delete', { headers: { cookie }, body: { sid: '../etc' } })
    assert.equal(bad.status, 400)
    const missing = await request(stack.shell.port, 'POST', '/web/books/delete', { headers: { cookie }, body: { sid: 'web-ghost-private-companion' } })
    assert.equal(missing.status, 404)
  } finally {
    await stopStack(stack)
  }
})

/* ---------------- ④ 双不可删钉（D0-10 ①②） ---------------- */

test('双不可删钉（R9 D-4/D0-10）：①sid=当前活跃册（聊天页默认册——壳侧唯一可判的活跃）400 人话且册不动；②灯亮+票未消费 → 落点册（最新 qq-private 册）400，票消费后放行（夜里灯窗不接时与 urge-hook 同款语义放行）', async () => {
  // ① 活跃册闸（缺省配置 = 无挂起面）
  const stack = await startShellOnly()
  try {
    const token = webTokenOf(stack.shellDir)
    const cookie = await login(stack.shell.port, token)
    const def = 'web-private-companion'
    seedBook(stack.shellDir, def, [rowUser])
    const res = await request(stack.shell.port, 'POST', '/web/books/delete', { headers: { cookie }, body: { sid: def } })
    assert.equal(res.status, 400)
    assert.match(res.json.error, /活跃册|默认册/, '400 人话点名活跃册')
    assert.ok(existsSync(join(stack.shellDir, 'sessions', `${def}.jsonl`)), '活跃册没动')
  } finally {
    await stopStack(stack)
  }
  // ② 挂起闸（灯亮且票未消费）
  const home = tempHome().home
  const lampPath = join(home, 'state', 'urge.json')
  mkdirSync(dirname(lampPath), { recursive: true })
  const stack2 = await startShellOnly({ urgeStatePath: lampPath })
  try {
    const token = webTokenOf(stack2.shellDir)
    const cookie = await login(stack2.shell.port, token)
    writeFileSync(lampPath, JSON.stringify({ active: true, at: Date.now(), token: 'TEST_URGE_TOKEN_D4', impulse: 3, threshold: 2, hint: 'x', reasons: [] }), 'utf8')
    const qqSid = 'qq-private-10001'
    seedBook(stack2.shellDir, qqSid, [{ at: Date.now(), kind: 'user', text: '挂起落点册', event: { id: 'q9', channel: 'qq', scene: 'private:10001', from: 'u', origin: '' } }])
    const d = new Date()
    const minuteOfDay = d.getHours() * 60 + d.getMinutes()
    const inWindow = minuteOfDay >= 7.5 * 60 && minuteOfDay < 23.5 * 60 // parseUrge 灯窗缺省 07:30–23:30（与 urge-hook 同款）
    const res = await request(stack2.shell.port, 'POST', '/web/books/delete', { headers: { cookie }, body: { sid: qqSid } })
    if (inWindow) {
      assert.equal(res.status, 400)
      assert.match(res.json.error, /挂起/, '400 人话点名未消费挂起')
      assert.ok(existsSync(join(stack2.shellDir, 'sessions', `${qqSid}.jsonl`)), '落点册没动')
      // 票消费后放行（urge-consumed.json 记同票）
      const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
      atomicWriteJson(join(stack2.shellDir, 'urge-consumed.json'), { v: 1, tokens: { TEST_URGE_TOKEN_D4: Date.now() } }, 0o600)
      const res2 = await request(stack2.shell.port, 'POST', '/web/books/delete', { headers: { cookie }, body: { sid: qqSid } })
      assert.equal(res2.status, 200, '票已消费 → 无未消费挂起 → 放行')
      assert.ok(!existsSync(join(stack2.shellDir, 'sessions', `${qqSid}.jsonl`)), '放行后册真的走了')
    } else {
      // 夜里灯窗闸不接（parseUrge「不在灯时段里」= 无未消费挂起）——删得动：闸②与 urge-hook 同一套裁决器，语义一致
      assert.equal(res.status, 200, '夜里灯窗不接 = 无未消费挂起（与 urge-hook 同款语义）')
    }
  } finally {
    await stopStack(stack2)
    cleanup(home)
  }
})

/* ---------------- ⑤ 测试册标记钉 ---------------- */

test('测试册标记钉（R9 D-4）：POST /web/books/mark → sessions/books-meta.json {sid:{test:true,markedAt}}；/web/books 行 test 字段同步；摘标删键；无凭 401；不在盘上 404', async () => {
  const stack = await startShellOnly()
  try {
    const token = webTokenOf(stack.shellDir)
    const cookie = await login(stack.shell.port, token)
    const sid = 'web-d4mark-private-companion'
    seedBook(stack.shellDir, sid, [rowUser])
    const res = await request(stack.shell.port, 'POST', '/web/books/mark', { headers: { cookie }, body: { sid, test: true } })
    assert.equal(res.status, 200)
    const metaFile = join(stack.shellDir, 'sessions', 'books-meta.json')
    const meta = JSON.parse(readFileSync(metaFile, 'utf8'))
    assert.equal(meta[sid].test, true, '元数据落盘形状 {sid:{test:true,markedAt}}')
    assert.ok(meta[sid].markedAt, 'markedAt 在场')
    const list = await request(stack.shell.port, 'GET', '/web/books', { headers: { cookie } })
    assert.equal(list.json.books.find((b) => b.sid === sid).test, true, '列表行 test 字段同步')
    // 摘标 = 删键
    const res2 = await request(stack.shell.port, 'POST', '/web/books/mark', { headers: { cookie }, body: { sid, test: false } })
    assert.equal(res2.status, 200)
    const meta2 = JSON.parse(readFileSync(metaFile, 'utf8'))
    assert.ok(!(sid in meta2), '摘标删键')
    // 无凭 401 / 不在盘上 404
    const bare = await request(stack.shell.port, 'POST', '/web/books/mark', { body: { sid, test: true } })
    assert.equal(bare.status, 401)
    const ghost = await request(stack.shell.port, 'POST', '/web/books/mark', { headers: { cookie }, body: { sid: 'web-ghost-private-companion', test: true } })
    assert.equal(ghost.status, 404)
  } finally {
    await stopStack(stack)
  }
})

/* ---------------- ⑥ 测试册一键清钉 ---------------- */

test('测试册一键清钉（R9 D-4）：purge-test {export:true} → 逐册导出 TXT 落 .trash/export/ + 批量软删 + 审计（per-book via=purge-test + 汇总）；活跃册跳过不炸批；再跑无事可做', async () => {
  const stack = await startShellOnly()
  try {
    const token = webTokenOf(stack.shellDir)
    const cookie = await login(stack.shell.port, token)
    const s1 = 'web-d4t1-private-companion'
    const s2 = 'web-d4t2-private-companion'
    const sn = 'web-d4normal-private-companion'
    seedBook(stack.shellDir, s1, [rowUser, rowToolOk])
    seedBook(stack.shellDir, s2, [rowUser])
    seedBook(stack.shellDir, sn, [rowUser])
    seedBook(stack.shellDir, 'web-private-companion', [rowUser]) // 默认册也标上测试——安全闸①批量面跳过
    for (const s of [s1, s2, 'web-private-companion']) {
      const r = await request(stack.shell.port, 'POST', '/web/books/mark', { headers: { cookie }, body: { sid: s, test: true } })
      assert.equal(r.status, 200)
    }
    const res = await request(stack.shell.port, 'POST', '/web/books/purge-test', { headers: { cookie }, body: { export: true } })
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, true)
    assert.equal(res.json.purged.length, 2, '两册清掉')
    const p1 = res.json.purged.find((p) => p.sid === s1)
    assert.equal(p1.lines, 2, '回执带行数')
    assert.match(p1.export, /\.txt$/, '回执只带导出文件名（零内容）')
    // trash 在：两册躺 .trash；export 目录两份 TXT（导出逻辑与单册导出同源）
    assert.ok(existsSync(join(stack.shellDir, 'sessions', '.trash', `${s1}.jsonl`)), '软删册在 trash')
    assert.ok(existsSync(join(stack.shellDir, 'sessions', '.trash', `${s2}.jsonl`)), '软删册在 trash')
    const expDir = join(stack.shellDir, 'sessions', '.trash', 'export')
    assert.equal(readdirSync(expDir).length, 2, 'export 目录两份 TXT')
    const expRaw = readFileSync(join(expDir, p1.export), 'utf8')
    assert.match(expRaw, /tool remember：ok/, '导出格式与单册导出同源（工具行只 name+ok）')
    // 未标记册不动；活跃册跳过且真话进 skipped
    assert.ok(existsSync(join(stack.shellDir, 'sessions', `${sn}.jsonl`)), '未标记册不动')
    assert.ok(existsSync(join(stack.shellDir, 'sessions', 'web-private-companion.jsonl')), '活跃册跳过不删')
    assert.ok(res.json.skipped.some((s) => s.sid === 'web-private-companion' && /活跃册/.test(s.why)), '跳过清单真话')
    // 审计：两条 book.delete（via=purge-test）+ 一条汇总 book.purge-test
    const audit = readAudit(stack.shellDir)
    assert.equal(audit.filter((a) => a.action === 'book.delete' && a.via === 'purge-test').length, 2, 'per-book 审计行')
    const summary = audit.find((a) => a.action === 'book.purge-test')
    assert.ok(summary, '汇总审计行在')
    assert.equal(summary.count, 2)
    // 元数据：清掉的摘键，跳过的保留
    const meta = JSON.parse(readFileSync(join(stack.shellDir, 'sessions', 'books-meta.json'), 'utf8'))
    assert.ok(!(s1 in meta) && !(s2 in meta), '清掉的册摘键')
    assert.ok('web-private-companion' in meta, '跳过的册标记保留')
    // 再跑：只剩活跃册标记 → purged 空 + skipped 一条，无事可做
    const res2 = await request(stack.shell.port, 'POST', '/web/books/purge-test', { headers: { cookie }, body: { export: false } })
    assert.equal(res2.status, 200)
    assert.equal(res2.json.purged.length, 0)
    assert.equal(res2.json.skipped.length, 1)
    assert.ok(existsSync(join(stack.shellDir, 'sessions', 'web-private-companion.jsonl')), '还是不动活跃册')
  } finally {
    await stopStack(stack)
  }
})

/* ---------------- ⑦ 30 天自动真删钉 ---------------- */

test('30 天自动真删钉（R9 D-4）：GET /web/books 顺手扫 .trash——mtime 超 30 天的真删并记审计行 book.trash.purge（记文件名不记内容）；新鲜件不动', async () => {
  const stack = await startShellOnly()
  try {
    const token = webTokenOf(stack.shellDir)
    const cookie = await login(stack.shell.port, token)
    const trashDir = join(stack.shellDir, 'sessions', '.trash')
    mkdirSync(trashDir, { recursive: true })
    const oldF = join(trashDir, 'web-old-private-companion.jsonl')
    const newF = join(trashDir, 'web-new-private-companion.jsonl')
    writeFileSync(oldF, 'old book\n', 'utf8')
    writeFileSync(newF, 'new book\n', 'utf8')
    const oldMs = Date.now() - 40 * 24 * 60 * 60 * 1000
    utimesSync(oldF, new Date(oldMs), new Date(oldMs)) // 40 天前
    const res = await request(stack.shell.port, 'GET', '/web/books', { headers: { cookie } })
    assert.equal(res.status, 200)
    assert.ok(!existsSync(oldF), '超期件真删')
    assert.ok(existsSync(newF), '新鲜件不动')
    const row = readAudit(stack.shellDir).find((a) => a.action === 'book.trash.purge')
    assert.ok(row, '审计行在')
    assert.equal(row.file, 'web-old-private-companion.jsonl')
    assert.equal(row.ttlDays, 30)
    assert.ok(!JSON.stringify(row).includes('old book'), '审计零内容')
  } finally {
    await stopStack(stack)
  }
})

/* ---------------- ⑧ 页面钉 ---------------- */

test('页面钉（R9 D-4）：搜索框（输入即过滤）+ 导出 a 链 + 删除/标测试/清理测试册 + 双声明两行都在 + 零依赖零硬编码 URL 零令牌头不变', () => {
  const shellRoot = joinPath(dirname(fileURLToPath(import.meta.url)), '..')
  const html = readFileSync(join(shellRoot, 'web', 'index.html'), 'utf8')
  // ② 搜索框：输入即过滤（防抖 + q 编码 + 命中数显示）；无 q 分支保留 fetch('/web/books') 字面（基线钉不破）
  assert.match(html, /el\('input', 'bsearch'\)/, '搜索框在场（className 由 el() 构造）')
  assert.match(html, /if \(bookQuery\) res = await fetch\(`\/web\/books\?q=\$\{encodeURIComponent\(bookQuery\)\}`\)/, '带 q 请求 /web/books')
  assert.match(html, /else res = await fetch\('\/web\/books'\)/, '无 q 走原字面（web.test.mjs 基线钉不破）')
  assert.match(html, /encodeURIComponent\(bookQuery\)/, 'q 走编码')
  assert.match(html, /\$\{b\.hits\} 命中/, '命中数显示')
  assert.match(html, /b\.hits > 0/, '搜索时只显命中的册')
  // ① 导出：a 标签 href 直链
  assert.match(html, /'a', 'bmini', '导出'/, '导出小钮是 a 标签')
  assert.match(html, /\/web\/export\?sid=' \+ encodeURIComponent\(b\.sid\)/, 'href 带 sid 编码')
  // ③ 删除：小钮 + 双声明两行都在（缺一发不出的构建闸在场）
  assert.match(html, /'\/web\/books\/delete'/, '删除 POST')
  assert.match(html, /将删除对话历史 \$\{b\.total\} 行/, '双声明①：N 行（时间范围）')
  assert.match(html, /账本不受影响（工具后果都在账本层）/, '双声明②：账本不受影响')
  assert.match(html, /if \(!line1 \|\| !line2\) return/, '缺一发不出的构建闸在场')
  // ④ 标记 + 一键清
  assert.match(html, /'\/web\/books\/mark'/, '标测试 POST')
  assert.match(html, /标测试/, '标记小钮')
  assert.match(html, /'\/web\/books\/purge-test'/, '清理测试册 POST')
  assert.match(html, /清理测试册/, '批量钮')
  assert.match(html, /pexport/, '顺手导出 TXT 留底勾选（R10A-07）')
  assert.match(html, /export: doExport/, 'purge-test body 按勾选位（写死 export:false 已清）')
  assert.match(html, /将删除 \$\{testBooks\.length\} 册共 \$\{n\} 行对话历史/, '批量双声明同款（N 册共 N 行）')
  // 家族钉：零外链 / 零硬编码 URL / 零令牌头（本增量不加新依赖）
  assert.doesNotMatch(html, /<script\s+src=/i)
  assert.doesNotMatch(html, /https?:\/\//, '无任何硬编码 URL')
  assert.doesNotMatch(html, /x-shihai-token/i, '页面上没有令牌头')
})

/* ---------------- ⑦ R10/R11 修复钉（挂起闸按册拦 R10A-02 + 换轴后读面全家族） ---------------- */

test('换轴后读面全家族（R11 追记，R10A-03 边界随现实更新）：QQ 对话册经 /hook/qq 住在壳里=壳原生会话账——/web/books 全家族列出、/web/session 与 /web/export 对 qq 册 200（旧 web-only 闸随换轴退役）', async () => {
  const stack = await startShellOnly()
  try {
    const token = webTokenOf(stack.shellDir)
    const cookie = await login(stack.shell.port, token)
    seedBook(stack.shellDir, 'qq-private-10001', [rowUser])
    const s1 = await request(stack.shell.port, 'GET', '/web/session?sid=qq-private-10001', { headers: { cookie } })
    assert.equal(s1.status, 200, 'QQ 册回放可达（壳原生会话账，R10A-03 的旧边界随换轴退役）')
    const e1 = await request(stack.shell.port, 'GET', '/web/export?sid=qq-private-10001', { headers: { cookie } })
    assert.equal(e1.status, 200, 'QQ 册导出可达')
    const w1 = await request(stack.shell.port, 'GET', '/web/session?sid=web-private-companion', { headers: { cookie } })
    assert.equal(w1.status, 200, 'web 家族册照常回放（形状零变化）')
    // 全家族列出：qq 册进 /web/books（R11 换轴后册列表不再过滤家族）
    const bl = await request(stack.shell.port, 'GET', '/web/books', { headers: { cookie } })
    assert.equal(bl.status, 200)
    const sids = (bl.json.books || []).map((b) => b.sid)
    assert.ok(sids.includes('qq-private-10001'), 'QQ 册进册列表（维护者要在面板看到 QQ 对话）')
    // 坏 sid 照旧 400（charset 闸仍在——退役的只是家族闸）
    const bad = await request(stack.shell.port, 'GET', '/web/session?sid=' + encodeURIComponent('../x'), { headers: { cookie } })
    assert.equal(bad.status, 400, '路径穿越闸仍在')
  } finally {
    await stopStack(stack)
  }
})

test('挂起闸按册拦（R10A-02）：灯亮+票未消费期间，落点册 400 不变；无关 web 册放行且审计 urgeCheck 注明「落点非此册」', async () => {
  const home = tempHome().home
  const lampPath = join(home, 'state', 'urge.json')
  mkdirSync(dirname(lampPath), { recursive: true })
  const stack = await startShellOnly({ urgeStatePath: lampPath })
  try {
    const token = webTokenOf(stack.shellDir)
    const cookie = await login(stack.shell.port, token)
    writeFileSync(lampPath, JSON.stringify({ active: true, at: Date.now(), token: 'TEST_URGE_TOKEN_R10', impulse: 3, threshold: 2, hint: 'x', reasons: [] }), 'utf8')
    const qqSid = 'qq-private-10001'
    seedBook(stack.shellDir, qqSid, [{ at: Date.now(), kind: 'user', text: '挂起落点册', event: { id: 'q9', channel: 'qq', scene: 'private:10001', from: 'u', origin: '' } }])
    const webSid = 'web-d4r02-private-companion'
    seedBook(stack.shellDir, webSid, [rowUser])
    const d = new Date()
    const minuteOfDay = d.getHours() * 60 + d.getMinutes()
    const inWindow = minuteOfDay >= 7.5 * 60 && minuteOfDay < 23.5 * 60 // parseUrge 灯窗缺省 07:30–23:30（与既有双不可删钉同款）
    const res = await request(stack.shell.port, 'POST', '/web/books/delete', { headers: { cookie }, body: { sid: webSid } })
    if (inWindow) {
      assert.equal(res.status, 200, '挂起在途但落点非此册 → 放行（修复前任何册都被 400）')
      assert.ok(!existsSync(join(stack.shellDir, 'sessions', `${webSid}.jsonl`)), '无关册真的走了')
      assert.ok(existsSync(join(stack.shellDir, 'sessions', `${qqSid}.jsonl`)), '落点册没动（闸保护对象不变）')
      const audit = readAudit(stack.shellDir).filter((a) => a.action === 'book.delete' && a.sid === webSid)
      assert.equal(audit.length, 1, '删除审计一行')
      assert.match(String(audit[0].urgeCheck), /落点非此册/, 'urgeCheck 如实注明落点非此册')
      const res2 = await request(stack.shell.port, 'POST', '/web/books/delete', { headers: { cookie }, body: { sid: qqSid } })
      assert.equal(res2.status, 400, '落点册照旧 400（闸②保护面零变化）')
    } else {
      assert.equal(res.status, 200, '夜里灯窗不接 = 无未消费挂起 → 放行（与既有双不可删钉同口径）')
    }
  } finally {
    await stopStack(stack)
    cleanup(home)
  }
})
