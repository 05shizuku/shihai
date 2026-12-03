/**
 * service/test/os-rules-api.test.mjs —— R9 D-3 第一步：/os/rules 读写路由钉（node --test）。
 *
 * 纪律：临时 home + 随机端口（port: 0），绝不碰真 home；真账零接触。
 * 覆盖：GET 全量行（种子落户 20 条 + 行形状 + 休眠行原样在场 + bad 真话键）/
 * POST 成功（id 顺延 os_0021/os_0022 + source 服务端写死 web-panel + 落盘行数 +1 +
 * enabled 缺省 true + topic/enabled 原样落盘）/ POST 校验败（坏 kind（含账本类 kind
 * 不认）/ 空 scene / 坏 scene 元素 / 空 rule / 超长 rule / 带 source 被拒 / enabled
 * 非布尔 / topic 非数组——拒写后盘上零行进）/ 401（GET/POST 无 token、坏 token）/
 * 405（错方法）/ 编译联动钉（POST 一条 private 场规则 → /sections?audience=private&os=1
 * 的 os.used 含新 id，solo 场不含——编译器 mtime 热跟，链路通）。
 *
 * R9 D-3 第一步（OS 规则写路由，服务侧）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer } from '../server.mjs'
import { OS_KINDS } from '../../dsh-remember/commands/os.mjs'

/** 临时 home（测试结束连账带 token 一起清掉；真家永不入场） */
function tmpHome(t) {
  const dir = mkdtempSync(join(tmpdir(), 'shihai-osrules-test-'))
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

const rulesFileOf = (home) => join(home, '.dsh-remember', 'os-rules.jsonl')

test('/os/rules POST 顶行（R10A-12/C-05）：{id, enabled} 同 id 顶行——append-only 加一行不改旧行、内容照抄现行行、编译面停用生效；坏形状 400 三连', async (t) => {
  const home = tmpHome(t)
  const svc = await boot(t, home)
  const g = await call(svc, '/os/rules')
  assert.equal(g.code, 200)
  const seedCount = g.body.rules.length
  const target = g.body.rules[seedCount - 1] // 种子最后一行（os_0020）
  const bad1 = await call(svc, '/os/rules', { method: 'POST', body: { id: 'os_9999', enabled: false } })
  assert.equal(bad1.code, 400, 'id 不认识 → 400（顶行只对在账的规则）')
  const bad2 = await call(svc, '/os/rules', { method: 'POST', body: { id: target.id, enabled: false, rule: '改内容' } })
  assert.equal(bad2.code, 400, '带 id + 其他字段 → 400（两种形态不混）')
  const bad3 = await call(svc, '/os/rules', { method: 'POST', body: { id: target.id } })
  assert.equal(bad3.code, 400, '缺 enabled → 400（停用/启用要说清楚）')
  const p = await call(svc, '/os/rules', { method: 'POST', body: { id: target.id, enabled: false } })
  assert.equal(p.code, 200, '顶行成功')
  assert.equal(p.body.superseded, true, '回执标 superseded')
  const g2 = await call(svc, '/os/rules')
  assert.equal(g2.body.raw, seedCount + 1, 'append-only：账面只加一行不改旧行（raw 照报）')
  assert.equal(g2.body.rules.length, seedCount, '面板吃物化视图：同 id 收敛现行态（R11 批 F）')
  const last = g2.body.rules[g2.body.rules.length - 1]
  assert.equal(last.id, target.id, '同 id 顶行在尾')
  assert.equal(last.enabled, false, 'enabled=false 落盘')
  assert.equal(last.source, 'web-panel', 'source 仍服务端写死')
  assert.equal(last.rule, target.rule, '内容照抄现行行（现行行是唯一真值）')
  const sec = await call(svc, '/sections?audience=private&os=1')
  assert.equal(sec.code, 200)
  assert.ok(!sec.body.os.used.includes(target.id), '停用后编译 used 不含该 id（面板停用真的生效）')
})

test('/os/rules GET：种子落户 20 条全量行 + 行形状齐 + 休眠行原样在场 + bad 真话键', async (t) => {
  const home = tmpHome(t)
  const svc = await boot(t, home)
  const r = await call(svc, '/os/rules')
  assert.equal(r.code, 200)
  assert.equal(r.body.ok, true)
  assert.ok(r.body.v === 1, 'v:1 信封（路由家族形状）')
  assert.ok(Array.isArray(r.body.rules) && r.body.rules.length === 20, '种子落户 20 条全量行')
  assert.deepEqual(
    r.body.rules.map((x) => x.id),
    Array.from({ length: 20 }, (_, i) => `os_${String(i + 1).padStart(4, '0')}`),
    '文件序全量（os_0001…os_0020，含被顶替行也不滤）',
  )
  for (const row of r.body.rules) {
    for (const k of ['id', 'at', 'source', 'kind', 'scene', 'topic', 'rule', 'enabled']) {
      assert.ok(k in row, `${row.id} 带 ${k}`)
    }
    assert.ok(Number.isFinite(row.at), `${row.id} at 是毫秒数`)
    assert.ok(OS_KINDS.includes(row.kind), `${row.id} kind 在六枚举内`)
    assert.ok(Array.isArray(row.scene) && row.scene.length, `${row.id} scene 非空数组`)
    assert.ok(Array.isArray(row.topic), `${row.id} topic 是数组`)
  }
  assert.ok(r.body.rules.some((x) => x.id === 'os_0005' && x.enabled === false), '休眠行原样在全量行里（GET 全量，编译侧才过滤 enabled）')
  assert.deepEqual(r.body.bad, [], '好账 bad 空数组（坏行真话键在场）')
})

test('/os/rules POST：id 顺延 os_0021 + source 服务端写死 web-panel + 落盘行数 +1 + enabled 缺省 true', async (t) => {
  const home = tmpHome(t)
  const svc = await boot(t, home)
  const rulesFile = rulesFileOf(home)
  const before = readFileSync(rulesFile, 'utf8').trim().split('\n').length
  assert.equal(before, 20, '起步 = 种子 20 条')
  const p1 = await call(svc, '/os/rules', {
    method: 'POST',
    body: { kind: '回话纪律', scene: ['private'], rule: '面板追记的联动验证行。' },
  })
  assert.equal(p1.code, 200)
  assert.equal(p1.body.ok, true)
  assert.ok(p1.body.v === 1, 'v:1 信封')
  assert.equal(p1.body.id, 'os_0021', 'id 顺延 = 现有最大 0020 + 1')
  // 落盘：append-only 行数 +1，末行就是它，source 写死 web-panel，at=毫秒数
  const lines = readFileSync(rulesFile, 'utf8').trim().split('\n')
  assert.equal(lines.length, before + 1, 'append-only 落盘行数 +1')
  const row = JSON.parse(lines[lines.length - 1])
  assert.equal(row.id, 'os_0021')
  assert.equal(row.source, 'web-panel', 'source 服务端写死（客户端没带也写 web-panel）')
  assert.ok(Number.isFinite(row.at) && row.at <= Date.now(), 'at=now（毫秒数）')
  assert.equal(row.kind, '回话纪律')
  assert.deepEqual(row.scene, ['private'])
  assert.deepEqual(row.topic, [], 'topic 缺省空数组（恒选）')
  assert.equal(row.enabled, true, 'enabled 缺省 true')
  assert.equal(row.rule, '面板追记的联动验证行。')
  // 再 POST 一条带 topic/enabled:false：id 继续顺延，字段原样落
  const p2 = await call(svc, '/os/rules', {
    method: 'POST',
    body: { kind: '话题路由', scene: ['group:*'], topic: ['游戏'], rule: '带词表的路由行。', enabled: false },
  })
  assert.equal(p2.body.ok, true)
  assert.equal(p2.body.id, 'os_0022', 'id 继续顺延')
  const lines2 = readFileSync(rulesFile, 'utf8').trim().split('\n')
  assert.equal(lines2.length, before + 2, '再落一行')
  const row2 = JSON.parse(lines2[lines2.length - 1])
  assert.equal(row2.enabled, false, 'enabled:false 原样落（停用 = 追记的软形式）')
  assert.deepEqual(row2.topic, ['游戏'])
  assert.equal(row2.source, 'web-panel')
  // GET 回读：全量行 22 条，末位 = os_0022
  const g = await call(svc, '/os/rules')
  assert.equal(g.body.rules.length, 22)
  assert.equal(g.body.rules[g.body.rules.length - 1].id, 'os_0022')
})

test('/os/rules POST 校验败：坏 kind（含账本类 kind）/空 scene/坏 scene 元素/空 rule/超长 rule/带 source 被拒/enabled 非布尔/topic 非数组——400 人话且盘上零行进', async (t) => {
  const home = tmpHome(t)
  const svc = await boot(t, home)
  const rulesFile = rulesFileOf(home)
  const before = readFileSync(rulesFile, 'utf8').trim().split('\n').length
  const cases = [
    [{ kind: 'fact', scene: ['*'], rule: '账本类 kind 不是 OS 六枚举' }, /kind/, '账本类 kind（fact）被拒——OS 规则只认六枚举'],
    [{ kind: '不存在的类', scene: ['*'], rule: '野 kind' }, /kind/, '野 kind 被拒'],
    [{ scene: ['*'], rule: '缺 kind' }, /kind/, '缺 kind 被拒'],
    [{ kind: 'persona', scene: [], rule: '空 scene' }, /scene/, '空 scene 被拒'],
    [{ kind: 'persona', rule: '缺 scene' }, /scene/, '缺 scene 被拒'],
    [{ kind: 'persona', scene: ['bogus'], rule: '坏 scene 元素' }, /scene/, '坏 scene 元素被拒'],
    [{ kind: 'persona', scene: ['*'], rule: '   ' }, /rule/, '空 rule 被拒'],
    [{ kind: 'persona', scene: ['*'], rule: '长'.repeat(501) }, /500/, '超长 rule（501 字）被拒'],
    [{ kind: 'persona', scene: ['*'], rule: '带了出处', source: '自己编的' }, /source/, '带 source 被拒（服务端写死）'],
    [{ kind: 'persona', scene: ['*'], rule: 'enabled 不是布尔', enabled: 'yes' }, /enabled/, 'enabled 非布尔被拒'],
    [{ kind: 'persona', scene: ['*'], rule: 'topic 不是数组', topic: '游戏' }, /topic/, 'topic 非数组被拒'],
    [{ kind: 'persona', scene: ['*'], rule: 'topic 有空串', topic: ['游戏', '  '] }, /topic/, 'topic 空串元素被拒'],
  ]
  for (const [body, pat, label] of cases) {
    const r = await call(svc, '/os/rules', { method: 'POST', body })
    assert.equal(r.code, 400, `${label} → 400`)
    assert.equal(r.body.ok, false)
    assert.match(String(r.body.error), pat, `${label} 的 400 是人话（点名字段）`)
  }
  assert.equal(readFileSync(rulesFile, 'utf8').trim().split('\n').length, before, '校验败零落盘（append-only 不带脏行）')
  // 非 JSON body 同款 400（路由家族同话术）
  const badJson = await fetch(base(svc) + '/os/rules', {
    method: 'POST',
    headers: { ...authed(svc), 'content-type': 'application/json' },
    body: '{oops',
  })
  assert.equal(badJson.status, 400, '非 JSON body → 400')
})

test('/os/rules 鉴权与方法：无 token 401（GET/POST）、坏 token 401、PUT 405', async (t) => {
  const home = tmpHome(t)
  const svc = await boot(t, home)
  const b = base(svc)
  const g = await fetch(`${b}/os/rules`)
  assert.equal(g.status, 401, 'GET 无 token → 401（fail-closed 照先例）')
  const p = await fetch(`${b}/os/rules`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  assert.equal(p.status, 401, 'POST 无 token → 401')
  const bad = await fetch(`${b}/os/rules`, { headers: { 'X-Shihai-Token': 'deadbeef'.repeat(8) } })
  assert.equal(bad.status, 401, '坏 token → 401')
  const wm = await fetch(`${b}/os/rules`, { method: 'PUT', headers: authed(svc) })
  assert.equal(wm.status, 405, 'PUT → 405（/os/rules 只收 GET / POST）')
})

test('编译联动钉：POST 一条 private 场规则 → /sections?audience=private&os=1 的 os.used 含新 id（solo 场不含）', async (t) => {
  const home = tmpHome(t)
  const svc = await boot(t, home)
  const before = await (await fetch(base(svc) + '/sections?os=1&audience=private', { headers: authed(svc) })).json()
  assert.ok(before.ok === true && Array.isArray(before.os.used), '编译链路先通（种子在场）')
  assert.ok(!before.os.used.includes('os_0021'), '写之前新 id 不在段里')
  const p = await call(svc, '/os/rules', {
    method: 'POST',
    body: { kind: '受众规则', scene: ['private'], rule: '私聊联动验证：这条只该在私聊场出现。', enabled: true },
  })
  assert.equal(p.body.ok, true)
  assert.equal(p.body.id, 'os_0021')
  // POST 之后立刻编译：mtime 热跟，新 id 进 private 场段
  const priv = await (await fetch(base(svc) + '/sections?os=1&audience=private', { headers: authed(svc) })).json()
  assert.ok(priv.os.used.includes('os_0021'), 'private 场 os.used 含新 id（编译器 mtime 热跟）')
  assert.ok(priv.os.text.includes('私聊联动验证：这条只该在私聊场出现。'), '正文进段（逐字 rule 原文）')
  assert.equal(priv.os.used[0], 'os_0001', 'persona 仍居首（定序不受追记扰动）')
  // scene 分场语义全链通：solo 场不含
  const solo = await (await fetch(base(svc) + '/sections?os=1&audience=solo', { headers: authed(svc) })).json()
  assert.ok(!solo.os.used.includes('os_0021'), 'solo 场不含新 id')
})
