/**
 * service/test/server.test.mjs —— 服务壳批 B 测试（node --test）。
 *
 * 纪律：临时 home + 随机端口（port: 0），绝不碰真 home；lead 在跑判官，真账零接触。
 * 覆盖（施工稿批 B 测试行 + 验收注脚）：token 0600 与重启复用 · 十路由 happy path ·
 * 坏/无 token 401 · 双实例第二次 claim 拒启 + EADDRINUSE 真话 · /health 三项 ·
 * /events since 过滤 · /sections 受众参数（hard 档过滤）· 深观层 private 不进
 * /status 的 her 面（§0.10 的钉）。
 *
 * R3 批 B（G-2 施工稿 §批 B）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer } from '../server.mjs'

/** 临时 home（测试结束连账带 token 一起清掉；真家永不入场） */
function tmpHome(t) {
  const dir = mkdtempSync(join(tmpdir(), 'shihai-svc-test-'))
  t.after(() => {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      /* 清不掉就让临时目录自己散 */
    }
  })
  return dir
}

/** 起服务（随机端口）并挂关闭钩 */
async function boot(t, home, opts = {}) {
  const svc = await startServer({ home, port: 0, ...opts })
  t.after(async () => {
    try {
      await svc.close()
    } catch {
      /* 已停就算了 */
    }
  })
  return svc
}

const authed = (svc) => ({ 'X-Shihai-Token': svc.token })
const base = (svc) => `http://127.0.0.1:${svc.port}`
/** 带 token 的 JSON 请求 */
async function call(svc, path, { method = 'GET', body } = {}) {
  const res = await fetch(base(svc) + path, {
    method,
    headers: body ? { ...authed(svc), 'content-type': 'application/json' } : authed(svc),
    body: body ? JSON.stringify(body) : undefined,
  })
  return { code: res.status, body: await res.json() }
}

const PUB_TEXT = '公开的话：服务面的过滤要过钉'
const SECRET_TEXT = '深观密语：只留给自己的那一句'

test('token：首启生成 0600 文件，重启同 home 复用同一枚', async (t) => {
  const home = tmpHome(t)
  const svc = await boot(t, home)
  const tokenFile = join(home, '.dsh-remember', 'service-token.json')
  assert.equal(existsSync(tokenFile), true, 'token 文件存在')
  const raw = JSON.parse(readFileSync(tokenFile, 'utf8'))
  assert.equal(raw.token, svc.token, '文件里的就是返回的那枚')
  assert.ok(typeof raw.createdAt === 'string' && raw.createdAt, '带 createdAt')
  assert.match(raw.token, /^[0-9a-f]{64}$/, 'randomBytes(32) hex')
  // 0600 断言（验收注脚）：Windows 的 0600 由 NTFS ACL 承担、POSIX 位不生效——位断言只在 POSIX 上跑
  const st = statSync(tokenFile)
  if (process.platform === 'win32') {
    assert.ok(st.mode & 0o200, 'Windows：文件可写、落在用户临时目录（0600 位语义由 ACL 承担）')
  } else {
    assert.equal(st.mode & 0o777, 0o600, 'token 文件 0600')
  }
  const firstToken = svc.token
  await svc.close()
  const svc2 = await startServer({ home, port: 0 })
  try {
    assert.equal(svc2.token, firstToken, '重启后 token 复用（不重生成）')
  } finally {
    await svc2.close()
  }
})

test('十路由 happy path：health/status/remember/narrate/transform/vikarma/forget/recall/sections/events', async (t) => {
  const home = tmpHome(t)
  const svc = await boot(t, home)
  // /health
  const h = await call(svc, '/health')
  assert.equal(h.code, 200)
  assert.equal(h.body.ok, true)
  // /remember（答三问才进段；带 will_do 给 vikarma/transform 用）
  const m1 = await call(svc, '/remember', {
    method: 'POST',
    body: { text: PUB_TEXT, weight: 0.9, changes: '多了一条公开账', will_do: '下次直接用服务壳' },
  })
  assert.equal(m1.body.ok, true)
  assert.match(m1.body.id, /^r_/)
  assert.ok(m1.body.v === 1, '任务对象带 v:1（§0.1）')
  const seedId = m1.body.id
  // /narrate
  const n1 = await call(svc, '/narrate', {
    method: 'POST',
    body: { narrative: '我看最近的自己：壳子立住了', refs: [seedId], changes: '更稳了' },
  })
  assert.equal(n1.body.ok, true)
  // /transform
  const tr = await call(svc, '/transform', {
    method: 'POST',
    body: { seedId, insight: '从中明白：独立进程并不可怕' },
  })
  assert.equal(tr.body.ok, true)
  assert.match(tr.body.id, /^w_/)
  // /vikarma
  const vk = await call(svc, '/vikarma', {
    method: 'POST',
    body: { seedId, reason: '未触发', actual: '这轮没做' },
  })
  assert.equal(vk.body.ok, true)
  // /forget
  const fg = await call(svc, '/forget', { method: 'POST', body: { id: seedId, mode: 'fade' } })
  assert.equal(fg.body.ok, true)
  // /recall（按词）
  const rc = await call(svc, `/recall?q=${encodeURIComponent('公开的话')}&limit=3`)
  assert.equal(rc.body.ok, true)
  assert.ok(rc.body.items.some((s) => s.includes(seedId)), '翻到刚写的那条')
  // /recall（不带 q：按分量）
  const rc2 = await call(svc, '/recall?limit=2')
  assert.equal(rc2.body.ok, true)
  // /sections（种子已被 transform 盖旗退出竞争池——命令层语义；另写一条新的进段）
  const m2 = await call(svc, '/remember', {
    method: 'POST',
    body: { text: '段挂载验证条：批 C 的注入面从这里拿', weight: 0.8, changes: 'x', known: 'y' },
  })
  assert.equal(m2.body.ok, true)
  const sc = await call(svc, '/sections')
  assert.equal(sc.body.ok, true)
  assert.ok(sc.body.v === 1)
  assert.equal(sc.body.audience, 'solo', '缺省按账本现算（临时家没有来话 = solo）')
  assert.ok(sc.body.sections.main.includes('段挂载验证条'), '主池段带答过三问的公开条')
  // /status
  const st = await call(svc, '/status')
  assert.equal(st.body.ok, true)
  assert.equal(st.body.plugin.name, 'dsh-remember-service')
  assert.ok(Array.isArray(st.body.stars) && st.body.stars.length >= 1)
  assert.equal(st.body.wake.enabled, false, '唤醒编排不在服务（真话）')
  // /events（无 since = 从头；事件对象全带 v:1）
  const e1 = await call(svc, '/events')
  assert.ok(e1.body.v === 1)
  assert.ok(e1.body.count >= 1)
  assert.ok(e1.body.events.every((e) => e.v === 1), '事件对象全带 v:1（§0.1）')
  assert.ok(e1.body.events.every((e) => ['lines', 'echo', 'vikarma'].includes(e.src)))
  assert.ok(typeof e1.body.next === 'string' && e1.body.next)
  // /events?since= 只给增量
  await call(svc, '/remember', { method: 'POST', body: { text: '第二条：增量验证', changes: 'x' } })
  const e2 = await call(svc, `/events?since=${encodeURIComponent(e1.body.next)}`)
  assert.ok(e2.body.count >= 1, '游标之后有新行')
  assert.ok(e2.body.events.every((e) => e.src === 'lines'), '增量只来自新写的行')
  assert.notEqual(e2.body.next, e1.body.next, '游标推进')
})

test('鉴权：无 token 401、坏 token 401、错方法 405、未知路径 404', async (t) => {
  const home = tmpHome(t)
  const svc = await boot(t, home)
  const b = base(svc)
  const noTok = await fetch(`${b}/health`)
  assert.equal(noTok.status, 401, '缺失 → 401（fail-closed）')
  const badTok = await fetch(`${b}/status`, { headers: { 'X-Shihai-Token': 'deadbeef'.repeat(8) } })
  assert.equal(badTok.status, 401, '错误 → 401')
  const shortTok = await fetch(`${b}/status`, { headers: { 'X-Shihai-Token': 'short' } })
  assert.equal(shortTok.status, 401, '长度不对也 401（不泄漏长度差）')
  const wm = await fetch(`${b}/health`, { method: 'POST', headers: authed(svc) })
  assert.equal(wm.status, 405)
  const wm2 = await fetch(`${b}/remember`, { headers: authed(svc) })
  assert.equal(wm2.status, 405)
  const nf = await call(svc, '/nope')
  assert.equal(nf.code, 404)
})

test('/health 三项自检：三组都有、逐项带数、全新临时家整体 ok', async (t) => {
  const home = tmpHome(t)
  const svc = await boot(t, home)
  const h = await call(svc, '/health')
  const c = h.body.checks
  assert.equal(c.process.ok, true)
  assert.equal(c.process.pid, process.pid)
  assert.ok(Number.isFinite(c.process.uptimeMs))
  assert.equal(c.ledgerWritable.ok, true, '账本可写（探针写删）')
  assert.ok(Number.isFinite(c.ledgerWritable.ms))
  assert.equal(c.cursor.fast.ok, true, '无源内容不算病')
  assert.equal(c.cursor.intent.ok, true)
  assert.equal(h.body.ok, true)
  // 探针不残留
  assert.equal(existsSync(join(home, '.dsh-remember', `.health-probe-${process.pid}.json`)), false)
})

test('单实例：第二次 claim 拒启（绝不偷锁）+ EADDRINUSE 真话 + 干净停机摘锁', async (t) => {
  const home = tmpHome(t)
  const svc = await boot(t, home)
  // 同 home（同 dataDir）第二次起 → InstanceLockedError
  await assert.rejects(
    () => startServer({ home, port: 0 }),
    (err) => err.name === 'InstanceLockedError' && err.message.includes('拒绝偷锁'),
    '非接管式 claim：锁有人占着就拒启',
  )
  // 不同 home、同端口 → EADDRINUSE（真话，不吞）
  const otherHome = tmpHome(t)
  await assert.rejects(
    () => startServer({ home: otherHome, port: svc.port }),
    (err) => err?.code === 'EADDRINUSE',
  )
  // 干净停机：锁是自己的就摘（下一扇门不堵）
  const lockFile = join(home, '.dsh-remember', 'instance.lock')
  assert.equal(existsSync(lockFile), true, '在役期间锁在')
  await svc.close()
  assert.equal(existsSync(lockFile), false, '停机摘锁')
})

test('/events：since 过滤、坏游标从头重放、字节游标推进', async (t) => {
  const home = tmpHome(t)
  const svc = await boot(t, home)
  await call(svc, '/remember', { method: 'POST', body: { text: '第一条', changes: 'x' } })
  const e1 = await call(svc, '/events')
  const firstCount = e1.body.count
  assert.ok(firstCount >= 1)
  await call(svc, '/remember', { method: 'POST', body: { text: '第二条', changes: 'x' } })
  const e2 = await call(svc, `/events?since=${encodeURIComponent(e1.body.next)}`)
  assert.equal(e2.body.count, 1, '只给新行')
  assert.ok(e2.body.events[0].row.text.includes('第二条'))
  // 坏游标 = 从头重放（reset 真话）
  const e3 = await call(svc, '/events?since=not-a-cursor')
  assert.ok(e3.body.count >= firstCount + 1, '坏游标从头重放')
  // since 显式空 = 基线从头
  const e4 = await call(svc, '/events?since=')
  assert.equal(e4.body.count, e3.body.count)
})

test('/sections 受众参数：hard 档下 group 轮不翻 solo 场的条 + 非法值 400', async (t) => {
  const home = tmpHome(t)
  const dataDir = join(home, '.dsh-remember')
  mkdirSync(dataDir, { recursive: true })
  writeFileSync(join(dataDir, 'config.json'), JSON.stringify({ recallAudience: 'hard' }), 'utf8')
  const svc = await boot(t, home)
  await call(svc, '/remember', {
    method: 'POST',
    body: { text: PUB_TEXT, weight: 0.9, changes: 'x' }, // 写下这一刻 solo 在听 → 盖 solo 受众
  })
  // solo 轮（缺省）：hard 档对 solo 全可见
  const sc1 = await call(svc, '/sections')
  assert.ok(sc1.body.sections.main.includes(PUB_TEXT), 'solo 轮照常挂')
  // group 轮：别的场不翻出来
  const sc2 = await call(svc, '/sections?audience=group:123456')
  assert.equal(sc2.body.audience, 'group:123456')
  assert.ok(!sc2.body.sections.main.includes(PUB_TEXT), 'hard 档：群轮不挂别的场的条')
  assert.ok(!sc2.body.sections.self.includes(PUB_TEXT))
  // private 轮同理
  const sc3 = await call(svc, '/sections?audience=private')
  assert.ok(!sc3.body.sections.main.includes(PUB_TEXT))
  // 非法值
  const bad = await call(svc, '/sections?audience=bogus')
  assert.equal(bad.code, 400)
  const bad2 = await call(svc, `/recall?audience=bogus&q=${encodeURIComponent('x')}`)
  assert.equal(bad2.code, 400)
})

test('深观层（§0.10 钉）：private 不进 /status 的 her 面、不进 /recall 与 /sections；deep 才见；/events 出门前打码', async (t) => {
  const home = tmpHome(t)
  const svc = await boot(t, home)
  // private 自我条（privacy.test.mjs 同款构造：solo 轮早退分支的钉）
  const pm = await call(svc, '/remember', {
    method: 'POST',
    body: { text: SECRET_TEXT, kind: 'self', slot: 'identity', changes: '三年后我也认', private: true, weight: 0.95 },
  })
  assert.equal(pm.body.ok, true)
  assert.ok(pm.body.note.includes('深观层'), '回执说清可见面')
  // 公开条（答三问，进主池段）
  await call(svc, '/remember', {
    method: 'POST',
    body: { text: PUB_TEXT, weight: 0.9, changes: 'x' },
  })
  // /status：her 面没有 private 原文；stars/self.slots（操作者面板，inline 同款全可见）有，旗为 true
  const st = await call(svc, '/status')
  const herFace = JSON.stringify([
    st.body.injection.section,
    st.body.injection.selfSection,
    st.body.injection.unsettledSection,
    st.body.injection.curiositySection,
    st.body.injection.habitSection,
    st.body.narration?.latest ?? null,
  ])
  assert.ok(!herFace.includes(SECRET_TEXT), `her 面不带 private 原文（${herFace.slice(0, 120)}）`)
  assert.ok(herFace.includes(PUB_TEXT), 'her 面照常带公开条')
  const star = st.body.stars.find((s) => s.private === true)
  assert.ok(star && star.text.includes(SECRET_TEXT), 'stars（操作者面）可见、旗 true')
  const slotNode = (st.body.self.slots ?? []).find((s) => s.id === pm.body.id)
  assert.ok(slotNode && slotNode.text.includes(SECRET_TEXT), 'self.slots（操作者面板）与 inline 同口径全可见')
  assert.equal(st.body.privacy.count, 1)
  // /recall：普通不翻；deep 才翻；缘起链/记账照走
  const r1 = await call(svc, `/recall?q=${encodeURIComponent('深观密语')}`)
  assert.ok(!r1.body.items.some((s) => s.includes(SECRET_TEXT)), '普通 recall 不翻 private')
  const r2 = await call(svc, `/recall?q=${encodeURIComponent('深观密语')}&deep=true`)
  assert.ok(r2.body.items.some((s) => s.includes(SECRET_TEXT)), 'deep recall 全见')
  assert.ok(r2.body.note.includes('深观'), 'note 带深观计数')
  // /sections：八个段全无 private 原文
  const sc = await call(svc, '/sections')
  assert.ok(!JSON.stringify(sc.body.sections).includes(SECRET_TEXT), '段不带 private 原文')
  // /events：private 留痕行正文打码「（深观）」（游标照走）
  const ev = await call(svc, '/events')
  assert.ok(!JSON.stringify(ev.body.events).includes(SECRET_TEXT), '/events 出门前打码')
  const masked = ev.body.events.filter((e) => e.row?.text === '（深观）')
  assert.ok(masked.length >= 1, 'private 行在流里，只是正文打码')
  // 深观 echo 行（deep recall 产生）的 query 同样打码
  const ev2 = await call(svc, '/events')
  const deepEcho = ev2.body.events.find((e) => e.src === 'echo' && e.row?.deep === true)
  if (deepEcho) {
    assert.equal(deepEcho.row.query, '', 'deep echo 的 query 打码（§0.9 同款）')
    assert.ok(!String(deepEcho.row.text).includes('深观密语'), 'deep echo 的 text 不带 query 原文')
  }
})

test('批 C 三新路由：memory_list / emotion_state / emotion_tune（回执=命令层原样+v:1 信封）', async (t) => {
  const home = tmpHome(t)
  const svc = await boot(t, home)
  const m = await call(svc, '/remember', {
    method: 'POST',
    body: { text: '三新路由的种子条', weight: 0.8, changes: 'x', will_do: '接着做' },
  })
  assert.equal(m.body.ok, true)
  // /memory_list
  const ml = await call(svc, '/memory_list?limit=5')
  assert.equal(ml.body.ok, true)
  assert.ok(ml.body.v === 1, '任务对象带 v:1（§0.1）')
  assert.ok(Array.isArray(ml.body.items) && ml.body.items.some((s) => s.includes('三新路由的种子条')), '列得到刚写的条')
  // /emotion_state（空情绪流：形状完整照给，认不出不给是命令层的事）
  const es = await call(svc, '/emotion_state')
  assert.ok(es.body.v === 1, 'v:1 信封')
  assert.equal(typeof es.body.ok, 'boolean')
  assert.equal(typeof es.body.dominant, 'string')
  // /emotion_tune（系数我攒的：七类之一 + to 0-3 + reason 必给）
  const et = await call(svc, '/emotion_tune', {
    method: 'POST',
    body: { emotion: 'warm', to: 1.5, reason: '今天的暖比想的多一点，记下来' },
  })
  assert.equal(et.body.ok, true)
  assert.ok(/^t_[0-9a-z]+$/.test(et.body.id ?? ''), '写进了账（t_ id）')
  assert.ok(et.body.v === 1)
  // tune 之后再读状态：路由透传形状仍在（数值口径归命令层自己的测试）
  const es2 = await call(svc, '/emotion_state')
  assert.ok(es2.body.v === 1)
  assert.equal(typeof es2.body.dominant, 'string')
})

/* ---------------- R6 批 B：/sections?os=1 增量（壳-施工稿 §4.2 五钉的服务面落点） ---------------- */

test('/sections?os=1 增量键：响应多一个 os 键（text/used/dropped），前五键序与 sections 内容不变', async (t) => {
  const home = tmpHome(t)
  const svc = await boot(t, home)
  await call(svc, '/remember', {
    method: 'POST',
    body: { text: 'OS 增量钉的主池条', weight: 0.8, changes: 'x', known: 'y' },
  })
  // 同一状态、同参数：缺省响应 vs os=1 响应
  const plain = await fetch(base(svc) + '/sections', { headers: authed(svc) })
  const plainRaw = await plain.text()
  const plainBody = JSON.parse(plainRaw)
  const withOs = await fetch(base(svc) + '/sections?os=1', { headers: authed(svc) })
  const withOsRaw = await withOs.text()
  const osBody = JSON.parse(withOsRaw)
  // 缺省零变化钉：键序精确 = 批 A 字面量序，响应原文不带 "os"
  assert.deepEqual(Object.keys(plainBody), ['v', 'ok', 'audience', 'at', 'sections'])
  assert.ok(!plainRaw.includes('"os"'), '缺省响应零 os 键（字节级：raw 不含 "os"）')
  assert.deepEqual(Object.keys(plainBody.sections), ['main', 'self', 'unsettled', 'curiosity', 'knowledge', 'habit', 'stream', 'narration', 'emotion', 'person', 'anticipate', 'continuity', 'principles', 'obsession', 'wishes'], '十五段键集 = 批 A 形状 + WP3 群里这位段 + G1 预告段 + R14 接续卡 + G4 骨气 + 知识段 + 五期执念/憧憬（2026-12-25）')
  // 增量响应：前五键序不变，os 键排最后（v:1 信封不动，请求驱动增量）
  assert.deepEqual(Object.keys(osBody), ['v', 'ok', 'audience', 'at', 'sections', 'os'])
  // 除 os 键外，增量响应与缺省响应同构（同状态同参数——at 各自取钟，去掉比）
  const { at: at1, ...rest1 } = plainBody
  const { at: at2, os: _os, ...rest2 } = osBody
  assert.deepEqual(rest2, rest1, 'os=1 只是增量：sections/audience/ok/v 与缺省逐字段同')
  // os 键形状（§4.2）：{ text, used, dropped }；used 首位 = persona 行
  assert.deepEqual(Object.keys(osBody.os), ['text', 'used', 'dropped'])
  assert.ok(typeof osBody.os.text === 'string' && osBody.os.text.length > 0, 'OS 段有正文（种子 20 条——R9 os_0020 身份纪律入池）')
  assert.equal(osBody.os.used[0], 'os_0001', 'persona 段最前（§4.4 层位）')
  assert.ok(osBody.os.used.includes('os_0002'), '恒选回话纪律行在段')
  assert.ok(!osBody.os.used.includes('os_0005'), '休眠行不进段（enabled=false）')
  assert.ok(osBody.os.dropped.includes('os_0005:enabled=false'), '停用行进 dropped 记因')
  assert.ok(!osBody.os.text.includes('这是识海账本里的回忆'), 'OS 段不挂回忆包裹句（§4.2 钉⑤）')
  // 编译日志落了账
  const logRaw = readFileSync(join(home, '.dsh-remember', 'os-compile.log.jsonl'), 'utf8').trim().split('\n')
  assert.equal(logRaw.length, 1, 'os=1 一次编译一行账')
  const row = JSON.parse(logRaw[0])
  assert.deepEqual(Object.keys(row), ['at', 'audience', 'topic', 'used', 'dropped', 'rulesMtime'])
  assert.equal(row.audience, osBody.audience)
  // 种子落户：服务首启动把 20 条从仓内种子带进 dataDir（R9 os_0020 追加后）
  const rulesRaw = readFileSync(join(home, '.dsh-remember', 'os-rules.jsonl'), 'utf8')
  assert.equal(rulesRaw.trim().split('\n').length, 20, 'os-rules.jsonl 种子落户 20 条')
})

test('/sections?os=1 受众差钉（服务面）：solo 与 group 的 os.text 差 = 群场行差；topic= 参数走交集', async (t) => {
  const home = tmpHome(t)
  const svc = await boot(t, home)
  const solo = await (await fetch(base(svc) + '/sections?os=1&audience=solo', { headers: authed(svc) })).json()
  const group = await (await fetch(base(svc) + '/sections?os=1&audience=' + encodeURIComponent('group:123456'), { headers: authed(svc) })).json()
  const soloLines = new Set(solo.os.text.split('\n'))
  const groupLines = group.os.text.split('\n')
  const onlyInGroup = groupLines.filter((l) => !soloLines.has(l))
  assert.equal(onlyInGroup.length, 3, '群场差 = 三条群场行（@ 开头/不抢话/模型账号不进群）')
  assert.ok(onlyInGroup.some((l) => l.startsWith('群里回话以 @')), '@ 开头行进群场段')
  assert.ok(!solo.os.used.includes('os_0004') && group.os.used.includes('os_0004'), 'used 差集互证')
  assert.ok(!group.os.used.includes('os_0015') && !solo.os.used.includes('os_0015'), '私聊行两场都不进')
  const priv = await (await fetch(base(svc) + '/sections?os=1&audience=private', { headers: authed(svc) })).json()
  assert.ok(priv.os.used.includes('os_0015'), 'private 场挂私聊应声行')
  // topic= 参数：种子全空词表（恒选），topic 过滤不改变本种子段——参数透传不炸且等价
  const withTopic = await (await fetch(base(svc) + '/sections?os=1&topic=' + encodeURIComponent('游戏,天气'), { headers: authed(svc) })).json()
  assert.equal(withTopic.os.text, solo.os.text, '种子无词表行：topic 参数下文本等价')
  assert.deepEqual(Object.keys(withTopic), ['v', 'ok', 'audience', 'at', 'sections', 'os'])
})
