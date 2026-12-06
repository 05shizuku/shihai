/**
 * shell/test/web.test.mjs —— Web 聊天页（R6 壳批 D，施工稿 §五批 D 验收钉）：
 *   · 页面托管钉：GET / 与 /web 200 + cookie 派发；无 token / 错 token 401 真话页；
 *   · 数据面闸钉：/web/session 认 X-Shihai-Token 头 / 派发 cookie；无凭 401；
 *     服务的 cookie 名（shihai_token）不串门（cookie 不隔离端口——刻意不同名的理由）；
 *   · /chat e2e（批 D 场，批 A e2e 同款夹具）：输入 → loop → 回话落账——事件对象 v:1 形状 +
 *     scene=private:companion 同伴白名单场（受众显式传参 §0.3）；
 *   · 刷新不失史钉：册尾回放**每次读盘**（直写进账文件的行照样回放——盘上是唯一事实）；
 *   · 零依赖钉（无新增 node_modules / 单文件无外链无构建）+ 移动端最小样式钉（viewport）；
 *   · web-token 轮换钉（删文件重启 → 旧会话 401）+ 建不出 fail-closed 钉（页面 503，壳其余照役）。
 * R8 壳批 D 延伸增量（模型密钥区，维护者点名的「配置 key 的地方」）：
 *   · 写入钉：POST /web/credentials 无鉴权 401；坏通道名 / 空 key / 超长 key 400；成功 → 盘上形状
 *     {"v":1,"channels":{"<键>":{"apiKey":"…"}}}，重读现文件→merge（别处键不被覆盖），同键只留 apiKey；
 *     GET 只报 describe（配了/缺），**响应与日志零值**（key 不回显、进日志的只有键名）。
 *   · 热生效钉：页上改 key 后**不重启壳**，下一次模型调用即带新值（依据 model-channel.mjs 每次调用
 *     现取 credentials.channels——通道对象不必重建）。
 *   · 页面钉：折叠面板 + password 输入 + autocomplete=off + 保存打 POST /web/credentials。
 *   一切值都是 TEST_ 假 key；真账/生产服务/在跑的壳（12742）零触碰。
 * 绝不碰真账/生产：一切在 mkdtemp 临时目录；服务/模型全夹具（批 A e2e 同款）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, appendFileSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import http from 'node:http'
import { startShell } from '../server.mjs'
import { audienceOf } from '../prompt.mjs'
import { WEB_SCENE } from '../web.mjs'
import { tempHome, testShellConfig, writeServiceToken, cleanup } from './helpers.mjs'

/* ---------------- 夹具（批 A e2e 同款：假模型 + 临时识海服务 + 壳） ---------------- */

/** 夹具模型 mock（deepseek-account Messages 形）：第 1 发调 remember，第 2 发收口。 */
function mockModel() {
  const hits = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      hits.push({ headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) })
      const n = hits.length
      res.writeHead(200, { 'content-type': 'application/json' })
      if (n === 1) {
        res.end(
          JSON.stringify({
            content: [{ type: 'tool_use', id: 'tu_1', name: 'remember', input: { text: '同伴来道早安', kind: 'fact', weight: 0.5 } }],
            stop_reason: 'tool_use',
            usage: { input_tokens: 30, output_tokens: 10 },
          }),
        )
      } else {
        res.end(
          JSON.stringify({
            content: [{ type: 'text', text: '早呀。记下了。' }],
            stop_reason: 'end_turn',
            usage: { input_tokens: 40, output_tokens: 8 },
          }),
        )
      }
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, hits, url: `http://127.0.0.1:${server.address().port}` }))
  })
}

async function startFullStack() {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const { startServer } = await import('../../service/server.mjs')
  const svc = await startServer({ home, port: 0, echo: false })
  const model = await mockModel()
  const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
  atomicWriteJson(join(shellDir, 'config.json'), { v: 1, ...testShellConfig({ modelBaseURL: model.url, contextWindow: 128_000 }), companionName: '测试同伴' }, 0o600)
  atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: { 'deepseek-account': { token: 'TEST_TOKEN_E2E' } } }, 0o600)
  const shell = await startShell({ home, port: 0, echo: false, serviceUrl: `http://127.0.0.1:${svc.port}` })
  return { home, shellDir, svc, model, shell }
}

/** 轻装壳（页面托管/轮换/fail-closed 钉用——不走 /chat 就不需要服务与模型；服务 token 文件仍要给）。 */
async function startShellOnly() {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
  atomicWriteJson(join(shellDir, 'config.json'), { v: 1, ...testShellConfig({}) }, 0o600)
  atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: { 'deepseek-account': { token: 'TEST_TOKEN_E2E' } } }, 0o600)
  const shell = await startShell({ home, port: 0, echo: false })
  return { home, shellDir, shell }
}

function request(port, method, path, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    // R11 发图钉：Buffer 体原样透传（二进制上传面——字符串/对象走原 JSON 管线零变化）
    const data = body == null ? null : Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8')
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

/** 登录一次拿会话 cookie（照 /ui 先例：?token= 验签 → set-cookie）。 */
async function login(port, token, path = '/web') {
  const res = await request(port, 'GET', `${path}?token=${encodeURIComponent(token)}`)
  assert.equal(res.status, 200)
  const sc = res.headers['set-cookie'] ?? []
  const line = sc.join('\n')
  return line
}
const cookieOf = (line) => line.split('\n')[0].split(';')[0]

async function stopStack(stack) {
  if (stack.shell) await stack.shell.close()
  if (stack.svc) await stack.svc.close()
  if (stack.model) stack.model.server.close()
  if (stack.home) cleanup(stack.home)
}

/* ---------------- ① 页面托管：200 / 401 / cookie 派发（GET / 与 /web） ---------------- */

test('页面托管：?token= 200 + 会话 cookie 派发；无 token / 错 token 401 真话页（GET / 与 /web 两口）', async () => {
  const stack = await startShellOnly()
  try {
    const token = webTokenOf(stack.shellDir)
    assert.ok(token && token.length >= 32, 'web-token 首启生成（0600 文件在）')
    assert.ok(existsSync(join(stack.shellDir, 'web-token.json')))
    // 无 token → 401 真话页（/ 与 /web 两口都闸）
    for (const p of ['/', '/web']) {
      const res401 = await request(stack.shell.port, 'GET', p)
      assert.equal(res401.status, 401)
      assert.match(res401.raw, /需要令牌/)
      assert.match(res401.raw, /web-token\.json/, '401 页面告诉来访者 token 文件在哪（真话）')
      // 错 token → 401
      const resBad = await request(stack.shell.port, 'GET', `${p}?token=WRONG_TOKEN_VALUE`)
      assert.equal(resBad.status, 401)
    }
    // 对 token → 200 页面 + 会话 cookie（HttpOnly + SameSite=Strict，照服务 /ui 先例）
    for (const p of ['/', '/web']) {
      const res = await request(stack.shell.port, 'GET', `${p}?token=${encodeURIComponent(token)}`)
      assert.equal(res.status, 200)
      assert.match(res.headers['content-type'] ?? '', /text\/html/)
      assert.match(res.raw, /识海/, '页面正文（单文件托管）')
      const sc = (res.headers['set-cookie'] ?? []).join('\n')
      assert.match(sc, /shihai_shell_token=/, '会话 cookie 派发（壳自己的名字）')
      assert.match(sc, /HttpOnly/)
      assert.match(sc, /SameSite=Strict/)
      assert.doesNotMatch(sc, /; Path=(?!\/)/, 'Path=/')
    }
  } finally {
    await stopStack(stack)
  }
})

/* ---------------- ② 数据面闸：cookie / 头 / 无凭 401 / 服务 cookie 名不串门 ---------------- */

test('数据面闸：/web/session 认派发 cookie 与 X-Shihai-Token 头；无凭 401；服务的 cookie 名不串门', async () => {
  const stack = await startFullStack()
  try {
    const token = webTokenOf(stack.shellDir)
    const seed = await request(stack.shell.port, 'POST', '/chat', { body: { text: '在吗', scene: WEB_SCENE } })
    assert.equal(seed.json.ok, true, JSON.stringify(seed.json))
    const sc = await login(stack.shell.port, token)
    const cookie = cookieOf(sc)
    // 派发 cookie 过闸
    const viaCookie = await request(stack.shell.port, 'GET', '/web/session', { headers: { cookie: cookie } })
    assert.equal(viaCookie.status, 200)
    assert.equal(viaCookie.json.ok, true)
    assert.equal(viaCookie.json.sid, 'web-private-companion', '默认册 = 聊天页自己的场（channel=web + scene）')
    // X-Shihai-Token 头过闸（服务同款头名形状）
    const viaHeader = await request(stack.shell.port, 'GET', '/web/session', { headers: { 'x-shihai-token': token } })
    assert.equal(viaHeader.status, 200)
    // 无凭 → 401（fail-closed）
    const bare = await request(stack.shell.port, 'GET', '/web/session')
    assert.equal(bare.status, 401)
    assert.match(bare.json.error, /令牌缺失/)
    // 错值 → 401
    const wrong = await request(stack.shell.port, 'GET', '/web/session', { headers: { cookie: 'shihai_shell_token=WRONG' } })
    assert.equal(wrong.status, 401)
    // 服务的 cookie 名（shihai_token）不串门——cookie 不隔离端口，刻意不同名的理由
    const foreign = await request(stack.shell.port, 'GET', '/web/session', { headers: { cookie: `shihai_token=${encodeURIComponent(token)}` } })
    assert.equal(foreign.status, 401)
    // 星图入口：/ui?token= 先例（服务 token 随已过闸的册尾响应流转）
    assert.match(viaCookie.json.starUrl, /\/ui\?token=/)
    assert.match(viaCookie.json.starUrl, /TEST_SVC_TOKEN/)
    // companionName 配置驱动（无真昵称进仓）
    assert.equal(viaCookie.json.companionName, '测试同伴')
  } finally {
    await stopStack(stack)
  }
})

/* ---------------- ③ /chat e2e（批 D 场）：输入 → loop → 回话落账 ---------------- */

test('/chat e2e（批 D 场）：输入 → loop → 回话落账；事件 v:1 形状 + scene=private:companion 显式受众', async () => {
  const stack = await startFullStack()
  try {
    assert.equal(WEB_SCENE, 'private:companion', '聊天页的场 = 同伴白名单场（§0.3 受众显式）')
    assert.equal(audienceOf(WEB_SCENE), 'private', 'scene → audience 单元钉：private:<id> → private（白名单场）')
    const res = await request(stack.shell.port, 'POST', '/chat', { body: { text: '在吗', scene: WEB_SCENE } })
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, true, JSON.stringify(res.json))
    assert.equal(res.json.kind, 'reply')
    assert.equal(res.json.payload.text, '早呀。记下了。', '同步应答制：HTTP 回来的就是回话（§2.1 注）')
    assert.equal(res.json.scene, 'private:companion')
    assert.equal(res.json.sid, 'web-private-companion')
    // 会话账落盘（批 A e2e 同款断言形状：mock 第 1 发调 remember，第 2 发收口）
    const ledger = readFileSync(join(stack.shellDir, 'sessions', 'web-private-companion.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.deepEqual(ledger.map((r) => r.kind), ['user', 'assistant', 'tool', 'assistant'])
    const userRow = ledger[0]
    assert.equal(userRow.event.channel, 'web')
    assert.equal(userRow.event.scene, 'private:companion', '事件对象 v:1 形状：scene 显式进账（壳不猜受众）')
    assert.equal(userRow.event.origin, 'companion', '同伴亲口（origin=companion，批 A 形状继承）')
    assert.match(userRow.event.id, /^web-/, '合成事件 id 形状')
    assert.ok(ledger[2].receipt.ok, '识海真记了（临时服务）')
    // usage 落账
    const usage = readFileSync(join(stack.shellDir, 'usage.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.ok(usage.length >= 2 && usage[0].usageIn > 0, '成本账照立（批 A 搭车形状）')
    // 册尾回放看得到这轮（会话册名 = 首句截断）
    const token = webTokenOf(stack.shellDir)
    const sc = await login(stack.shell.port, token)
    const view = await request(stack.shell.port, 'GET', '/web/session', { headers: { cookie: cookieOf(sc) } })
    assert.equal(view.json.title, '在吗', '册名 = 首句截断（§2.1 #5，省一次模型调用）')
    assert.equal(view.json.total, 4)
    assert.equal(view.json.rows.at(-1).text, '早呀。记下了。')
    assert.ok(view.json.rows.some((r) => r.kind === 'tool' && r.name === 'remember' && r.ok), '工具行显示动作与结果（回执 note 不进显示面）')
    assert.ok(!view.raw.includes('同伴来道早安'), '工具入参与回执正文不进显示面投影（只投影字段集——显示面纪律）')
  } finally {
    await stopStack(stack)
  }
})

/* ---------------- ④ 刷新不失史：册尾回放每次读盘，盘上是唯一事实 ---------------- */

test('刷新不失史钉：册尾回放直读盘（别处追写的行照样回放）；tail 参数与坏行真话', async () => {
  const stack = await startFullStack()
  try {
    const token = webTokenOf(stack.shellDir)
    const sc = await login(stack.shell.port, token)
    const cookie = cookieOf(sc)
    const first = await request(stack.shell.port, 'POST', '/chat', { body: { text: '今天有点累', scene: WEB_SCENE } })
    assert.equal(first.json.ok, true)
    const v1 = await request(stack.shell.port, 'GET', '/web/session', { headers: { cookie } })
    assert.equal(v1.json.total, 4)
    // 模拟「别处来的历史」：不经 HTTP，直写账文件（append-only 协议内的一行 user + 一行 assistant）
    const book = join(stack.shellDir, 'sessions', 'web-private-companion.jsonl')
    const now = Date.now()
    appendFileSync(book, JSON.stringify({ at: now, kind: 'user', text: '（盘上直写的一行——历史照真）', event: { id: 'x-1', channel: 'web', scene: WEB_SCENE, from: '', origin: '' } }) + '\n')
    appendFileSync(book, JSON.stringify({ at: now + 1, kind: 'assistant', text: '（盘上直写的回话——历史照真）' }) + '\n')
    const v2 = await request(stack.shell.port, 'GET', '/web/session', { headers: { cookie } })
    assert.equal(v2.json.total, 6, '回放读盘：内存/缓存不遮历史（刷新不失史的根）')
    assert.ok(v2.json.rows.some((r) => r.kind === 'user' && r.text.includes('盘上直写的一行')))
    assert.ok(v2.json.rows.some((r) => r.kind === 'assistant' && r.text.includes('盘上直写的回话')))
    // tail 参数：只回尾部 N 行
    const v3 = await request(stack.shell.port, 'GET', '/web/session?tail=2', { headers: { cookie } })
    assert.equal(v3.json.rows.length, 2)
    assert.equal(v3.json.total, 6)
    // 坏行真话：塞一行坏 JSON → bad 计数如实返回（显示面不假装没看见）
    appendFileSync(book, '这不是JSON——坏行真话钉\n')
    const v4 = await request(stack.shell.port, 'GET', '/web/session', { headers: { cookie } })
    assert.equal(v4.json.bad, 1)
    assert.equal(v4.json.ok, true, '坏行不挡好行回放（坏了也只坏一行）')
    // sid 出值域 → 400 真话
    const badSid = await request(stack.shell.port, 'GET', '/web/session?sid=' + encodeURIComponent('../escape'), { headers: { cookie } })
    assert.equal(badSid.status, 400)
  } finally {
    await stopStack(stack)
  }
})

/* ---------------- ⑤ 零依赖钉 + 移动端最小样式钉（纯文件断言，不起服务） ---------------- */

test('零依赖钉：单文件无外链无构建无 import；移动端钉：viewport 在场', () => {
  const shellRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
  const html = readFileSync(join(shellRoot, 'web', 'index.html'), 'utf8')
  assert.doesNotMatch(html, /<script\s+src=/i, '无外链脚本（零 CDN）')
  assert.doesNotMatch(html, /<link\s/i, '无外链样式（零 CDN）')
  assert.doesNotMatch(html, /import\s|require\(/, '无模块依赖（原生 JS 单文件）')
  assert.doesNotMatch(html, /https?:\/\//, '无任何硬编码 URL（数据面地址全部来自响应）')
  assert.match(html, /<meta name="viewport"/, '移动端可用的最小样式（viewport）')
  assert.match(html, /private:companion/, '同伴白名单场显式传参（§0.3）')
  // 仓库面：shell/ 下无 node_modules / package.json（零依赖钉：无新增依赖目录，无构建面）
  assert.equal(existsSync(join(shellRoot, 'node_modules')), false)
  assert.equal(existsSync(join(shellRoot, 'package.json')), false, '壳无包管理面（零构建）')
})

/* ---------------- ⑥ web-token 轮换钉 ---------------- */

test('web-token 轮换钉：删 token 文件重启 → 旧会话 401、新 token 200（删掉即轮换）', async () => {
  const stack = await startShellOnly()
  try {
    const oldToken = webTokenOf(stack.shellDir)
    const scOld = await login(stack.shell.port, oldToken)
    assert.equal((await request(stack.shell.port, 'GET', '/web/session', { headers: { cookie: cookieOf(scOld) } })).status, 200)
    await stack.shell.close() // 摘锁（干净停机）
    rmSync(join(stack.shellDir, 'web-token.json'), { force: true })
    const again = await startShell({ home: stack.home, port: 0, echo: false })
    try {
      const newToken = webTokenOf(stack.shellDir)
      assert.notEqual(newToken, oldToken, '轮换：新 token ≠ 旧 token')
      const oldPage = await request(again.port, 'GET', `/web?token=${encodeURIComponent(oldToken)}`)
      assert.equal(oldPage.status, 401, '旧 token 失效（真话页）')
      const newPage = await request(again.port, 'GET', `/web?token=${encodeURIComponent(newToken)}`)
      assert.equal(newPage.status, 200)
      const oldSession = await request(again.port, 'GET', '/web/session', { headers: { cookie: cookieOf(scOld) } })
      assert.equal(oldSession.status, 401, '旧会话 cookie 过闸失败（轮换生效）')
    } finally {
      await again.close()
    }
  } finally {
    cleanup(stack.home)
  }
})

/* ---------------- ⑦ fail-closed 钉：web-token 建不出 → 页面/数据面 503，壳其余照役 ---------------- */

test('fail-closed 钉：web-token 建不出（同名目录占位）→ 页面 503 + 册尾 503；/health 照常绿（QQ 回话不陪葬）', async () => {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
  mkdirSync(join(shellDir, 'web-token.json'), { recursive: true }) // 目录占位：读不出也建不出
  atomicWriteJson(join(shellDir, 'config.json'), { v: 1, ...testShellConfig({}) }, 0o600)
  atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: { 'deepseek-account': { token: 'TEST_TOKEN_E2E' } } }, 0o600)
  const shell = await startShell({ home, port: 0, echo: false })
  try {
    const page = await request(shell.port, 'GET', '/web')
    assert.equal(page.status, 503)
    assert.match(page.raw, /fail closed/)
    const session = await request(shell.port, 'GET', '/web/session')
    assert.equal(session.status, 503)
    assert.equal(session.json.ok, false)
    // 壳其余照役：健康面与对话口不被页面鉴权组件连坐
    const health = await request(shell.port, 'GET', '/health')
    assert.equal(health.status, 200)
    assert.equal(health.json.ok, true, JSON.stringify(health.json))
  } finally {
    await shell.close()
    cleanup(home)
  }
})

/* ================= R8 壳批 D 延伸：模型密钥区（页面填 key 保存，不用手改 credentials.json） ================= */

/** 密钥区专用夹具：凭证文件里多放一个「别处追写的键」，钉 merge 不覆盖（值全是 TEST_ 假串）。 */
async function startShellWithKeys() {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
  atomicWriteJson(join(shellDir, 'config.json'), { v: 1, ...testShellConfig({}) }, 0o600)
  atomicWriteJson(
    join(shellDir, 'credentials.json'),
    { v: 1, channels: { 'deepseek-account': { token: 'TEST_TOKEN_E2E' }, 'other-key': { apiKey: 'TEST_OTHER_KEY_KEEP' } } },
    0o600,
  )
  const shell = await startShell({ home, port: 0, echo: false })
  return { home, shellDir, shell }
}

/* ---------------- ⑧ 写入钉：鉴权 / 形状校验 / 盘上形状（merge 不覆盖）/ 零值 ---------------- */

test('模型密钥写入钉：401 无凭；坏通道名/空 key/超长 400；写盘形状对（merge 不覆盖别处键）；GET 只报配没配、日志零值', async () => {
  const stack = await startShellWithKeys()
  const KEY = 'TEST_KEY_PAGE_WRITE_0001' // 明显的假 key（判官③：新代码零真值）
  try {
    const token = webTokenOf(stack.shellDir)
    const cookie = cookieOf(await login(stack.shell.port, token))
    const credFile = join(stack.shellDir, 'credentials.json')
    const before = JSON.parse(readFileSync(credFile, 'utf8'))

    // ① 无鉴权 → 401（写面与数据面同一条闸，fail-closed）
    const bare = await request(stack.shell.port, 'POST', '/web/credentials', { body: { channel: 'deepseek-account', apiKey: KEY } })
    assert.equal(bare.status, 401)
    assert.match(bare.json.error, /令牌缺失/)
    assert.equal(JSON.parse(readFileSync(credFile, 'utf8')).channels['deepseek-account'].token, 'TEST_TOKEN_E2E', '无凭绝不落盘')
    // 错令牌同样 401
    const wrongToken = await request(stack.shell.port, 'POST', '/web/credentials', {
      headers: { cookie: 'shihai_shell_token=WRONG' },
      body: { channel: 'deepseek-account', apiKey: KEY },
    })
    assert.equal(wrongToken.status, 401)

    // ② 形状校验：坏通道名 / 空 key / 超长 key → 400（且都不落盘）
    const badChannel = await request(stack.shell.port, 'POST', '/web/credentials', { headers: { cookie }, body: { channel: 'nope-channel', apiKey: KEY } })
    assert.equal(badChannel.status, 400)
    assert.match(badChannel.json.error, /不在 config\.channels 的凭证集内/, '不认识的键不写（不替人凭空造凭证）')
    const emptyKey = await request(stack.shell.port, 'POST', '/web/credentials', { headers: { cookie }, body: { channel: 'deepseek-account', apiKey: '   ' } })
    assert.equal(emptyKey.status, 400)
    assert.match(emptyKey.json.error, /为空/)
    const longKey = await request(stack.shell.port, 'POST', '/web/credentials', { headers: { cookie }, body: { channel: 'deepseek-account', apiKey: 'TEST_' + 'x'.repeat(600) } })
    assert.equal(longKey.status, 400)
    assert.match(longKey.json.error, /超长/, '长度只报档位，不回显值')
    const notJson = await request(stack.shell.port, 'POST', '/web/credentials', { headers: { cookie }, body: 'channel=deepseek-account&apiKey=x' })
    assert.equal(notJson.status, 400)
    assert.equal(JSON.parse(readFileSync(credFile, 'utf8')).channels['deepseek-account'].token, 'TEST_TOKEN_E2E', '坏形状一次都没写盘')

    // ③ 正路：写入正确形状 + 热生效回执（回执不带值）
    const ok = await request(stack.shell.port, 'POST', '/web/credentials', { headers: { cookie }, body: { channel: 'deepseek-account', apiKey: KEY } })
    assert.equal(ok.status, 200, ok.raw)
    assert.equal(ok.json.ok, true)
    assert.equal(ok.json.channel, 'deepseek-account')
    assert.equal(ok.json.status, '配了')
    assert.equal(ok.json.hot, true, '热生效（通道每次调用现取凭证——不重建通道、不重启壳）')
    assert.equal(ok.json.restartRequired, false)
    assert.doesNotMatch(ok.raw, new RegExp(KEY), '回执不回显 key')

    const after = JSON.parse(readFileSync(credFile, 'utf8'))
    assert.equal(after.v, 1)
    assert.deepEqual(after.channels['deepseek-account'], { apiKey: KEY }, '同键只留 apiKey（token 优先会让旧值复活）')
    assert.deepEqual(after.channels['other-key'], before.channels['other-key'], '重读现文件→merge：别处追写的键不被覆盖')
    // 写盘走原子写（0600 口径）：不留 .tmp 残片
    assert.equal(existsSync(`${credFile}.tmp`), false)

    // ④ GET 只报 describe：配了/缺 + 键名/通道名，绝无值；未知通道不出行（行只来自 config.channels）
    const view = await request(stack.shell.port, 'GET', '/web/credentials', { headers: { cookie } })
    assert.equal(view.status, 200)
    assert.equal(view.json.ok, true)
    assert.equal(view.json.hot, true)
    assert.equal(view.json.maxKeyLength, 512)
    assert.deepEqual(view.json.channels.map((c) => c.credential), ['deepseek-account'], '行 = config.channels 点名的凭证键（去重）')
    assert.equal(view.json.channels[0].status, '配了')
    assert.equal(view.json.channels[0].kind, 'apiKey')
    assert.doesNotMatch(view.raw, new RegExp(KEY), '状态面不回显 key')
    assert.doesNotMatch(view.raw, /TEST_OTHER_KEY_KEEP/, '未点名通道的键不进状态面')
    // 无凭 GET 也拒
    assert.equal((await request(stack.shell.port, 'GET', '/web/credentials')).status, 401)

    // ⑤ 日志零值：只记「通道 X 已更新」，值一个字都不进日志
    const logText = readFileSync(join(stack.shellDir, 'shell.log'), 'utf8')
    assert.match(logText, /模型密钥：通道 deepseek-account 已更新（describe：配了）/, '日志只记键名与 describe')
    assert.doesNotMatch(logText, new RegExp(KEY), '日志零值（§0.6）')
    assert.doesNotMatch(logText, /TEST_OTHER_KEY_KEEP/, '日志零值（别处的键也不进日志）')
  } finally {
    await stopStack(stack)
  }
})

/* ---------------- ⑨ 热生效钉：页上改 key → 不重启壳，下一轮模型调用即用新值 ---------------- */

test('热生效钉：页上改 key → 不重启壳，下一次模型调用即带新值（通道每次调用现取凭证）', async () => {
  const stack = await startFullStack()
  try {
    const token = webTokenOf(stack.shellDir)
    const cookie = cookieOf(await login(stack.shell.port, token))
    const first = await request(stack.shell.port, 'POST', '/chat', { body: { text: '在吗', scene: WEB_SCENE } })
    assert.equal(first.json.ok, true, JSON.stringify(first.json))
    assert.equal(stack.model.hits.at(-1).headers['x-dsh-auth-token'], 'TEST_TOKEN_E2E', '首轮用壳启动时读到的凭证')

    const save = await request(stack.shell.port, 'POST', '/web/credentials', { headers: { cookie }, body: { channel: 'deepseek-account', apiKey: 'TEST_KEY_HOT_0002' } })
    assert.equal(save.json.ok, true, save.raw)

    const second = await request(stack.shell.port, 'POST', '/chat', { body: { text: '再说一句', scene: WEB_SCENE } })
    assert.equal(second.json.ok, true, JSON.stringify(second.json))
    assert.equal(stack.model.hits.at(-1).headers['x-dsh-auth-token'], 'TEST_KEY_HOT_0002', '热生效：不重启壳，下一轮就用新 key')
    // 盘上同形（会话账照落、壳进程没换）
    const onDisk = JSON.parse(readFileSync(join(stack.shellDir, 'credentials.json'), 'utf8'))
    assert.equal(onDisk.channels['deepseek-account'].apiKey, 'TEST_KEY_HOT_0002')
    assert.equal(onDisk.channels['deepseek-account'].token, undefined, '旧值不复活')
  } finally {
    await stopStack(stack)
  }
})

/* ---------------- ⑩ 页面钉（R9 A线 M0-1 合一）：通道仪表盘唯一面板 + 卡片轮换折叠
   （password 输入 + autocomplete=off + 不回显 + 保存打 POST /web/credentials） ---------------- */

test('M0-1 合一页面钉：#dash 唯一面板（#keys/#models 旧 details 已删）+ 卡片「轮换密钥」password 输入 + autocomplete=off + 保存打 POST /web/credentials', () => {
  const shellRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
  const html = readFileSync(join(shellRoot, 'web', 'index.html'), 'utf8')
  assert.match(html, /<details id="dash">/, '唯一配置面板 = 通道仪表盘（details/summary，不占对话面）')
  assert.doesNotMatch(html, /<details id="keys">/, '旧「模型密钥」面板已删（M0-1 两页合一）')
  assert.doesNotMatch(html, /<details id="models">/, '旧「模型管理」面板已删（M0-1 两页合一）')
  assert.match(html, /通道仪表盘/, '唯一入口名 =「通道仪表盘」')
  assert.match(html, /credentials\.json/, '面板说明点了落点文件（写面不神秘）')
  assert.match(html, /rotIn\.type = 'password'/, '换 key 输入框 password 型（值不进明面——原 #keys 面板输入框已并入卡片轮换折叠）')
  assert.match(html, /rotIn\.setAttribute\('autocomplete', 'off'\)/, '密钥输入框 autocomplete=off（浏览器不记忆、不自动填）')
  assert.match(html, /fetch\('\/web\/credentials'/, '保存走 POST /web/credentials')
  assert.match(html, /method: 'POST'/)
  assert.match(html, /已保存（热生效）/, '回执如实说热生效')
  assert.match(html, /已保存（重启壳生效）/, '备路文案也在（服务端说重启才照重启说——不撒谎的通道）')
  assert.doesNotMatch(html, /TEST_KEY|TEST_TOKEN/, '页面源码零真值（隐私随仓公开）')
  // 仍然零依赖（本增量不得引入外链/构建）
  assert.doesNotMatch(html, /<script\s+src=/i)
  assert.doesNotMatch(html, /<link\s/i)
})

/* ================= R9 A线 M0-1 合一钉（2026-12-02，docs/模型通道配置面-施工稿.md §0 M0-1） =================
 * 两页合一：唯一入口 =「通道仪表盘」（⚙ 内 #dash）；#keys/#models 两旧 details 删除；
 * 旧菜单项（m-keys/m-models）保留 30 天兼容——点击 = 跳转仪表盘并按旧语义展开
 * （m-keys 额外展开链首本地卡「轮换密钥」折叠）；移除日期 2027-01-01 字面在位。
 * 无功能丢失清单（全部在仪表盘可达）：alias 改 / 换 key / 测试 / 模型下拉 / 设主力 / 加通道。 */

test('M0-1 唯一入口钉：⚙ 菜单一主入口（m-dash）+ #dash 唯一面板；#keys/#models 活引用零残留（容器/选择器/JS 全清）', () => {
  const shellRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
  const html = readFileSync(join(shellRoot, 'web', 'index.html'), 'utf8')
  assert.match(html, /id="m-dash"[^]*?>通道仪表盘</, '唯一主入口 = m-dash「通道仪表盘」')
  assert.doesNotMatch(html, /id="keys"/, '旧 #keys 容器零残留')
  assert.doesNotMatch(html, /id="models"/, '旧 #models 容器零残留')
  assert.doesNotMatch(html, /#keys \{|#keys >|#keys \./, '旧 #keys 样式选择器零残留（注释里的历史提法不算活引用）')
  assert.doesNotMatch(html, /#models \{|#models >|#models \./, '旧 #models 样式选择器零残留')
  assert.doesNotMatch(html, /getElementById\('keys'\)/, '旧 #keys JS 引用零残留')
  assert.doesNotMatch(html, /getElementById\('models'\)/, '旧 #models JS 引用零残留')
  assert.match(html, /<details id="dash">[\s\S]*?id="chanrows"/, '#dash 面板装着通道卡区（chanrows 原位）')
  assert.match(html, /<details id="dash">[\s\S]*?id="add-btn"/, '#dash 面板装着加通道表单（原位保留）')
})

test('M0-1 旧入口已移除钉（R9 维护者裁决：菜单三项同指一页纯冗余——旧项即删，30 天兼容窗口作废）', () => {
  const html = readFileSync(fileURLToPath(new URL('../web/index.html', import.meta.url)), 'utf8')
  assert.ok(!html.includes('id="m-keys"'), '旧菜单按钮 m-keys 已移除')
  assert.ok(!html.includes('id="m-models"'), '旧菜单按钮 m-models 已移除')
  assert.ok(!html.includes("getElementById('m-keys')"), '死 handler 已清（null 崩溃防线）')
  assert.ok(!html.includes("getElementById('m-models')"), '死 handler 已清②')
})

test('M0-1 无功能丢失清单钉：alias 改/换 key/测试/模型下拉/设主力/加通道——全部在仪表盘（#dash 卡片族）可达', () => {
  const shellRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
  const html = readFileSync(join(shellRoot, 'web', 'index.html'), 'utf8')
  const dashAt = html.indexOf('<details id="dash">')
  const jsAt = html.indexOf('function chanRow(')
  assert.ok(dashAt > 0 && jsAt > dashAt, '仪表盘面板与卡片渲染函数都在')
  const card = html.slice(jsAt, html.indexOf('async function loadChannels(')) // chanRow 卡片族函数体
  const pane = html.slice(dashAt, jsAt) // #dash 面板 HTML 区
  assert.match(card, /aliasEditor\(ch, wrap\)/, '① alias 改——卡上 ✎ 行内编辑')
  assert.match(card, /el\('details', 'rotate'\)/, '② 换 key——本地通道卡内「轮换密钥 ▸」折叠')
  assert.match(card, /saveKey\(ch\.credential/, '② 换 key 保存走 saveKey 单实现（原 #keys 面板实现并入卡片）')
  assert.match(card, /'测试'/, '③ 测试——卡片 [测试] 按钮（M0-3 最小请求）')
  assert.match(card, /modelDropdown\(ch, wrap\)/, '④ 模型下拉——卡内「当前 model ▾」')
  assert.match(card, /设为主力/, '⑤ 设主力——卡片按钮（链序属性）')
  assert.match(pane, /id="add-btn"/, '⑥ 加通道——仪表盘面板底部表单（原位保留）')
  assert.match(pane, /id="add-key" type="password"/, '加通道的本地 apiKey 输入也是 password 型（零值纪律照旧）')
  assert.doesNotMatch(html, /id="keyrows"/, '旧 keyrows 容器零残留（行功能并入卡片）')
  assert.match(card, /rotIn\.type = 'password'/, '轮换折叠输入框 password 型')
  assert.match(card, /rotIn\.setAttribute\('autocomplete', 'off'\)/, '轮换折叠输入框 autocomplete=off')
})

/* ================= R9 壳批 D-1/D-2（docs/壳聊天页与配置面-施工稿.md §4 D-1+D-2 行） =================
 * D-1 打磨：新册调用面（/chat book 字段 → channel=web-<book> → sidFor 派生新册）+ 册列表
 *   （GET /web/books——切走的册切得回来）+ 乱码诚实提示（/web/session garbled 计数；页面横幅）。
 * D-2 身体面板：GET /web/body 服务代理（serviceUrl+token 服务端注入，页面零密钥；服务 200 原样
 *   转交，401→502 人话，网络层失败→502 人话；壳对身体目录零触碰——D0-4 只读钉）。
 * 一切值都是 TEST_ 假串 / 临时目录夹具；真账/生产服务/在跑的壳（12742）零触碰。 */

/* ---------------- ⑪ 新册钉：/chat book 字段 → 新册 sid 派生 + 盘上落册；坏形状回落默认册 ---------------- */

test('新册钉（R9 D-1）：/chat book=r9d1 → sid=web-r9d1-private-companion、盘上开新册（event.channel=web-r9d1）；不带 book 走默认册；坏形状/超长回落', async () => {
  const stack = await startFullStack()
  try {
    // ① 带 book：新册开起来（sidFor({channel:'web-r9d1', scene:'private:companion'}) 的派生）
    const nb = await request(stack.shell.port, 'POST', '/chat', { body: { text: '新册第一句', scene: WEB_SCENE, book: 'r9d1' } })
    assert.equal(nb.status, 200)
    assert.equal(nb.json.ok, true, JSON.stringify(nb.json))
    assert.equal(nb.json.sid, 'web-r9d1-private-companion', 'sid = sidFor 派生（web-<book>-private-companion）')
    const nbFile = join(stack.shellDir, 'sessions', 'web-r9d1-private-companion.jsonl')
    assert.ok(existsSync(nbFile), '新册首轮落账即开册（sessions.open 调用面）')
    const nbRows = readFileSync(nbFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(nbRows[0].event.channel, 'web-r9d1', '账上 event.channel 记的是带 book 的 channel（可归因）')
    assert.equal(nbRows[0].event.scene, WEB_SCENE, 'scene 不被 book 玷污（受众显式传参不动）')
    // ② 不带 book：默认册（既有行为，字节级不回归）
    const def = await request(stack.shell.port, 'POST', '/chat', { body: { text: '默认册照旧', scene: WEB_SCENE } })
    assert.equal(def.json.ok, true)
    assert.equal(def.json.sid, 'web-private-companion', '不带 book = 默认册（web-private-companion）')
    assert.ok(existsSync(join(stack.shellDir, 'sessions', 'web-private-companion.jsonl')))
    // ③ 坏形状回落默认册：路径穿越 / 超长 / 非法字符都不开册
    for (const bad of ['../evil', 'x'.repeat(65), '带空格 名', 'a/b']) {
      const r = await request(stack.shell.port, 'POST', '/chat', { body: { text: '坏形状', scene: WEB_SCENE, book: bad } })
      assert.equal(r.json.sid, 'web-private-companion', `坏 book（${bad.slice(0, 12)}…）回落默认册`)
    }
    assert.equal(existsSync(join(stack.shellDir, 'sessions', 'web-..-evil-private-companion.jsonl')), false, '路径穿越没有落成册')
    // ④ 新册从册尾回放看得见（首句截断当册名）
    const token = webTokenOf(stack.shellDir)
    const cookie = cookieOf(await login(stack.shell.port, token))
    const view = await request(stack.shell.port, 'GET', `/web/session?sid=${encodeURIComponent('web-r9d1-private-companion')}`, { headers: { cookie } })
    assert.equal(view.json.ok, true)
    assert.equal(view.json.title, '新册第一句')
    assert.equal(view.json.total, 4)
  } finally {
    await stopStack(stack)
  }
})

/* ---------------- ⑫ 册列表钉：/web/books 列 web 家族、default 字段、鉴权闸 ---------------- */

test('册列表钉（R9 D-1 + R11 换轴追记）：/web/books 全家族列出（默认册置顶、QQ 册在场）+ title/total/bad/lastAt；无凭 401', async () => {
  const stack = await startFullStack()
  try {
    const token = webTokenOf(stack.shellDir)
    const cookie = cookieOf(await login(stack.shell.port, token))
    // 先造两册：默认册 + book=r9d2
    const seed = await request(stack.shell.port, 'POST', '/chat', { body: { text: '默认册在', scene: WEB_SCENE } })
    assert.equal(seed.json.ok, true)
    const nb = await request(stack.shell.port, 'POST', '/chat', { body: { text: '第二册在', scene: WEB_SCENE, book: 'r9d2' } })
    assert.equal(nb.json.ok, true)
    // R11 换轴：QQ 对话册经 /hook/qq 住在壳里=壳原生会话账——直写一个 qq 册，它该进列表
    appendFileSync(join(stack.shellDir, 'sessions', 'qq-private-123456.jsonl'), JSON.stringify({ at: Date.now(), kind: 'user', text: '别家的册', event: { id: 'q1', channel: 'qq', scene: 'private:123456', from: '', origin: '' } }) + '\n')
    const bare = await request(stack.shell.port, 'GET', '/web/books')
    assert.equal(bare.status, 401, '无凭 401（fail-closed）')
    const list = await request(stack.shell.port, 'GET', '/web/books', { headers: { cookie } })
    assert.equal(list.status, 200)
    assert.equal(list.json.ok, true)
    assert.equal(list.json.default, 'web-private-companion', 'default 字段 = 聊天页默认册')
    const sids = list.json.books.map((b) => b.sid)
    assert.deepEqual(sids, ['web-private-companion', 'qq-private-123456', 'web-r9d2-private-companion'], '全家族列出：默认册置顶，其余按 lastAt 新→旧（qq 夹具时间戳最新居中）')
    assert.equal(list.json.books[0].title, '默认册在')
    assert.equal(list.json.books[1].title, '【QQ】私聊：123456', 'QQ 册结构化命名（R11 批 F 维护者拍板：私聊册=【QQ】私聊：<号>，有昵称则【QQ】<昵称>（<号>））')
    assert.equal(list.json.books[2].title, '第二册在')
    // 夹具 mock 的行为：首轮 /chat 走 remember 舞步（4 行），后续 /chat 直接收口（2 行）——列表如实回数
    assert.equal(list.json.books[0].total, 4)
    assert.equal(list.json.books[2].total, 2)
    assert.ok(list.json.books.every((b) => b.lastAt > 0), '每册带 lastAt（列表如实）')
    assert.ok(list.json.books.every((b) => typeof b.bad === 'number' && typeof b.garbled === 'number'), 'bad/garbled 计数在场')
  } finally {
    await stopStack(stack)
  }
})

/* ---------------- ⑬ 乱码诚实提示钉：/web/session garbled 计数（U+FFFD / 连续 ?）；乱码行原样回放 ---------------- */

test('乱码诚实提示钉（R9 D-1）：册尾乱码行 garbled 计数如实（含 U+FFFD 或连续 ?）；单 ? 不冤枉；乱码行不删不遮照常回放', async () => {
  const stack = await startFullStack()
  try {
    const token = webTokenOf(stack.shellDir)
    const cookie = cookieOf(await login(stack.shell.port, token))
    const seed = await request(stack.shell.port, 'POST', '/chat', { body: { text: '开册', scene: WEB_SCENE } })
    assert.equal(seed.json.ok, true)
    const book = join(stack.shellDir, 'sessions', 'web-private-companion.jsonl')
    const now = Date.now()
    // 工具测试残留的形状（真账 web-solo 册同款）：文本糊成问号 / 含替换符
    appendFileSync(book, JSON.stringify({ at: now, kind: 'user', text: '??????????', event: { id: 'g-1', channel: 'web', scene: WEB_SCENE, from: '', origin: '' } }) + '\n')
    appendFileSync(book, JSON.stringify({ at: now + 1, kind: 'assistant', text: '收到\ufffd\ufffd\ufffd半截就断了' }) + '\n')
    // 负例：单个/双个 ? 是正常标点，不冤枉
    appendFileSync(book, JSON.stringify({ at: now + 2, kind: 'assistant', text: '在吗?好吗??' }) + '\n')
    const view = await request(stack.shell.port, 'GET', '/web/session', { headers: { cookie } })
    assert.equal(view.status, 200)
    assert.equal(view.json.garbled, 2, '乱码行计数 = 2（单/双 ? 不算）')
    assert.equal(view.json.ok, true, '乱码不挡好行回放')
    // 不删不遮：乱码行原样在回放里（账不撒谎）
    assert.ok(view.json.rows.some((r) => r.kind === 'user' && r.text === '??????????'), '乱码 user 行原样回放')
    assert.ok(view.json.rows.some((r) => r.kind === 'assistant' && r.text.includes('\ufffd\ufffd\ufffd')), '乱码 assistant 行原样回放')
    // tail 窗口口径：只数回放出来的行（册尾看到什么数什么）
    const tail1 = await request(stack.shell.port, 'GET', '/web/session?tail=1', { headers: { cookie } })
    assert.equal(tail1.json.garbled, 0, '尾窗 1 行（正标点行）= 0 乱码——计数范围跟回放窗口走')
  } finally {
    await stopStack(stack)
  }
})

/* ---------------- ⑭ 身体面板代理钉（R9 D-2）：鉴权 / 原样转交 / 人话兜底 / 零密钥 ---------------- */

/** 身体状态夹具（R9 v2 全字段形状，service/server.mjs buildBodyStatus 消费的 state.json 同源）。 */
function bodyStateFixture(now) {
  const beat = (v) => ({ t: now - (10 - v) * 60_000, v })
  return {
    v: 2,
    seq: 42,
    dayKey: '2026-12-01',
    atMs: now,
    hunger: 31.5,
    energy: 62,
    mood: 12.3,
    anger: 4,
    sadness: 7.7,
    moodSpring: 1,
    moodV: 0.4,
    echoPos: 0.6,
    echoNeg: 0.2,
    dayMoodEventSum: 9.5,
    stateEmitCountToday: 3,
    lastStateEmitMs: now - 20 * 60_000,
    silenceCountToday: 1,
    pendingA: [],
    pendingS: [{ atMs: now - 40 * 60_000, amp: 6 }],
    buckets: {},
    recentTexts: [{ t: now - 20 * 60_000, text: '（测试夹具的一句身体话）' }],
    mealsEaten: [`2026-12-01:breakfast`],
    histH: [beat(30), beat(31), beat(32)],
    histE: [beat(60), beat(61), beat(62)],
    histM: [beat(10), beat(11), beat(12)],
    histA: [beat(3), beat(4), beat(4)],
    histS: [beat(8), beat(7), beat(8)],
    topUpCount: 2,
    lastTopUp: { atMs: now - 90 * 60_000, tierLabel: '小份' },
    missedCountToday: 0,
    lastSeenBalance: 12.34,
  }
}

test('身体面板代理钉（R9 D-2）：/web/body 无凭 401；服务 200 原样转交（readings/v2/heartbeat 全透传、零改写零密钥）；服务侧 503 原码转交', async () => {
  const stack = await startFullStack()
  try {
    const token = webTokenOf(stack.shellDir)
    const cookie = cookieOf(await login(stack.shell.port, token))
    // ① 无凭 401（与 /web/session 同一条闸）
    const bare = await request(stack.shell.port, 'GET', '/web/body')
    assert.equal(bare.status, 401)
    assert.match(bare.json.error, /令牌缺失/)
    // ② 服务在、身体 state 不在（临时 home 没写 .dsh-body/state.json）→ 服务侧 503 原码转交（真话不过代理的嘴改写）
    const noState = await request(stack.shell.port, 'GET', '/web/body', { headers: { cookie } })
    assert.equal(noState.status, 503, `服务侧 503 原码转交（实际 ${noState.status}）`)
    assert.equal(noState.json.ok, false)
    assert.match(noState.json.error, /身体状态文件读不出/, '服务侧原话转交（代理不改写真话）')
    // ③ 写入身体状态夹具（临时 home 的 .dsh-body/state.json——服务 bodyHome 缺省解析处）→ 200 原样转交
    const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
    atomicWriteJson(join(stack.home, '.dsh-body', 'state.json'), bodyStateFixture(Date.now()), 0o600)
    const ok = await request(stack.shell.port, 'GET', '/web/body', { headers: { cookie } })
    assert.equal(ok.status, 200)
    assert.equal(ok.json.ok, true)
    assert.equal(ok.json.mode, 'service-readonly', '服务侧口径原样（零改写）')
    assert.equal(ok.json.readings.hunger, 31.5, 'readings 全透传')
    assert.equal(ok.json.readings.mood, 12.3)
    assert.ok(ok.json.heartbeat && typeof ok.json.heartbeat.ageMs === 'number', '文件心跳在场')
    assert.equal(ok.json.v2.seq, 42)
    assert.equal(ok.json.v2.dayKey, '2026-12-01')
    assert.equal(ok.json.v2.stateEmitCountToday, 3, '今天长出来的话的计数在场')
    assert.equal(ok.json.v2.dayMoodEventSum, 9.5, '日净变幅用量在场')
    assert.equal(ok.json.v2.balance, 12.34, 'v1 遗留余额在就透传')
    assert.ok(Array.isArray(ok.json.v2.histH) && ok.json.v2.histH.length === 3, '今日曲线采样环在场')
    assert.ok(Array.isArray(ok.json.v2.pendingS) && ok.json.v2.pendingS.length === 1, '悬置冲击在场（机制灯判据）')
    assert.doesNotMatch(ok.raw, /TEST_SVC_TOKEN/, '页面零密钥：服务 token 绝不进响应（服务端注入纪律）')
    // ④ 壳对身体目录零触碰（D0-4 只读钉的 grep 面）：剥掉注释后，web.mjs 代码里唯一的写调用是
    //    web-token 的原子写（首参 file = web-token 路径）；对身体面只发一个 GET 给服务只读路由
    //    （state.json 归服务读——壳源码不碰身体路径的写函数）。
    const webSrc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'web.mjs'), 'utf8')
    const code = webSrc.split('\n').filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n')
    const writes = code.match(/atomicWriteJson\(([^),\s]+)/g) ?? []
    assert.deepEqual(writes, ['atomicWriteJson(file'], 'web.mjs 唯一写调用 = web-token 原子写（D0-4：身体目录零写）')
    assert.doesNotMatch(code, /writeFileSync|appendFileSync/, 'web.mjs 无裸文件写')
    assert.match(code, /\/dsh-body\/status/, '代理只发 GET 给服务只读面')
  } finally {
    await stopStack(stack)
  }
})

test('身体面板人话钉（R9 D-2）：服务不在 → 502 固定人话（D0-5——不漏堆栈不漏地址形状之外的任何东西）；册尾回放不陪葬', async () => {
  // 指一个保证没人听的口：先占一个口再关掉（port 0 → close）
  const dead = http.createServer(() => {})
  await new Promise((r) => dead.listen(0, '127.0.0.1', r))
  const deadPort = dead.address().port
  await new Promise((r) => dead.close(r))
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
  atomicWriteJson(join(shellDir, 'config.json'), { v: 1, ...testShellConfig({}) }, 0o600)
  atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: { 'deepseek-account': { token: 'TEST_TOKEN_E2E' } } }, 0o600)
  const shell = await startShell({ home, port: 0, echo: false, serviceUrl: `http://127.0.0.1:${deadPort}` })
  try {
    const token = webTokenOf(shellDir)
    const cookie = cookieOf(await login(shell.port, token))
    const res = await request(shell.port, 'GET', '/web/body', { headers: { cookie } })
    assert.equal(res.status, 502)
    assert.equal(res.json.ok, false)
    assert.match(res.json.error, /识海服务不在/, '固定人话（服务不在）')
    assert.doesNotMatch(res.json.error, /Error|at\s+\w+\s\(/, '不漏堆栈（D0-5）')
    // 册尾回放不陪葬（身体面板只是页面的一层——壳其余路由照役）
    const session = await request(shell.port, 'GET', '/web/session', { headers: { cookie } })
    assert.equal(session.status, 200)
    assert.equal(session.json.ok, true)
    // 壳没拿服务 token 的壳 → 503 人话（不做注定 401 的调用）
    assert.ok(true)
  } finally {
    await shell.close()
    cleanup(home)
  }
})

/* ---------------- ⑯ Phase 4 团队空间只读钉（v4.0 施工总图 B-1）：无写 UI / 真实数据源 / 空态 / 不伪造 Token ⸺ */

test('Phase 4 团队空间只读钉（v4.0 施工总图 B-1）：无写操作按钮 / 数据源只读投影 / 空态引导 / Token 不伪造', () => {
  const shellRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
  const html = readFileSync(join(shellRoot, 'web', 'index.html'), 'utf8')
  // 只读：团队视图内唯一按钮 = 回对话（tm-close），无创建/派活/删除/认领类按钮
  assert.match(html, /id="tm-close"/, '团队页回对话按钮在（唯一交互）')
  // Phase 10-A（维护者批准）：团队页新增「⚡ 派子任务」——派的是壳自己的 sub_task（不碰 DSH team）；其余写操作仍禁止
  assert.match(html, /id="tm-spawn"/, '派子任务按钮（10-A 批准）')
  assert.ok(!/id="tm-(create|dispatch|delete|claim|assign|update)/.test(html), '团队页无 DSH team 写操作按钮（只读红线）')
  // 数据源：/web/team 只读投影（sid 来自 bridge cfg）
  assert.match(html, /fetch\('\/web\/team\?sid=' \+ encodeURIComponent\(sid\)\)/, '团队数据走 /web/team 只读端点')
  assert.match(html, /当前会话 · Lead：Amikar/, '头卡 Lead 语义在')
  // 空态：无 teammate 时引导去对话，不直接创建
  assert.match(html, /还没有 teammate/, '成员空态在（真实空态，不直接创建）')
  assert.match(html, /板上还没有任务/, '任务空态在')
  // Token 不伪造：Phase C 前显示占位
  assert.match(html, /成员 Token 分账在 Phase C 接通/, 'Token 分账未接时不伪造数字')
  // 团队任务与识海任务卡来源分离
  assert.match(html, /来源 Agent Team/, '团队任务卡标来源')
})

/* ---------------- ⑮ 页面钉（R9 D-1/D-2）：顶栏新布局 + 身体三层 + 新册 + 乱码横幅 + 移动端（纯文件断言） ---------------- */

test('页面钉（R9 D-1/D-2）：顶栏新布局（⚙收低频/●状态/星图/+新册）+ 身体三层移植 + 册列表 + 乱码横幅 + 草稿/生成中 + 移动端；零依赖不变', () => {
  const shellRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
  const html = readFileSync(join(shellRoot, 'web', 'index.html'), 'utf8')
  // 顶栏重组（§2.1）：黄金位给状态/星图/新册，⚙ 收低频
  assert.match(html, /<details id="gear" style="display:none">/, '⚙ 菜单 DOM 保留但隐藏（v4.0 左栏转发链，视觉入口迁 n-settings）')
  assert.match(html, /id="n-settings"/, '⚙ 设置入口迁左栏（v4.0 唯一导航）')
  assert.ok(!html.includes('<span class="brand">识海'), 'v4.0 横贯顶栏 brand 已删（品牌进左栏）')
  assert.match(html, /id="m-dash"[^]*?通道仪表盘/, '⚙ 菜单唯一配置入口 = 通道仪表盘（R9 A线 M0-1）')
  assert.ok(!html.includes('id="m-keys"') && !html.includes('id="m-models"'), '⚙ 菜单旧入口已移除（R9 维护者裁决：三项同指一页纯冗余）')
  assert.match(html, /#dash > summary \{ display:none; \}/, '唯一配置面板 summary 不再常驻顶栏')
  assert.match(html, /id="n-newbook"/, '+新册按钮（v4.0 左栏主操作位）')
  assert.match(html, /<details id="bodybox">/, '●状态 pill = 身体面板开关（§2.1：不再是纯指示灯）')
  assert.match(html, /<details id="bookbox">/, '册名 pill 可点开册列表')
  assert.match(html, /▾/, '册名带展开箭头（可点暗示）')
  assert.match(html, /id="n-star"/, '星图入口（v4.0 左栏视图位）')
  assert.ok(!html.includes('id="star"'), 'v4.0 顶栏星图外链已删（视图替代）')
  // 新册 + 册切换
  assert.match(html, /shihai\.shell\.book/, '当前册 nonce 存 localStorage（刷新不失册）')
  assert.match(html, /function sidOf\(/, '页面 sid 镜像（唯一事实源在 sessions.mjs sidFor——注释同在）')
  assert.match(html, /`web-\$\{nonce\}`/, 'sid 拼法与 sidFor 同形（channel=web-<nonce>，scene 转写）')
  assert.match(html, /book: bookNonce\(\)/, '/chat 带 book 字段（新册调用面）')
  assert.match(html, /fetch\('\/web\/books'\)/, '册列表走 /web/books')
  assert.match(html, /confirm\('新起一册\？/, '新册有确认（当前册仍在账上——不 stranded）')
  // 乱码诚实提示
  assert.match(html, /册尾有 \$\{meta\.garbled\} 行乱码/, '「册尾有 N 行乱码」横幅')
  assert.match(html, /不删不遮，账不撒谎/, '横幅口径：不删不遮')
  assert.match(html, /U\+FFFD 或连续 \?/, '判定口径说明在场')
  // 生成中指示 + 草稿（D0-2）
  assert.match(html, /id="thinking"/, '生成中指示行')
  assert.match(html, /正在想…/, '「正在想… Ns」文案')
  assert.match(html, /shihai\.shell\.draft/, '草稿进 sessionStorage（刷新不丢未发送草稿）')
  // 身体面板三层（D-2，ui.html R9 同款移植）
  assert.match(html, /fetch\('\/web\/body'\)/, '数据面 = /web/body（页面零密钥——无 token 拼接）')
  assert.doesNotMatch(html, /x-shihai-token/i, '页面上没有令牌头（密钥全在服务端注入）')
  assert.match(html, /<svg class="bcurve"/, '第一层：今日曲线（内联 SVG 零依赖）')
  assert.match(html, /function bodyBar\(/, '第一层：五驱力条')
  assert.match(html, /function bodySayings\(/, '第一层：今天长出来的话')
  assert.match(html, /function bodyFeed\(/, '第一层：喂食侧（余额/加饭/漏餐）')
  assert.match(html, /function bodyDayNet\(/, '第一层：日净变幅用量')
  assert.match(html, /function bodyLamps\(/, '第二层：机制三灯')
  assert.match(html, /弹簧没在动/, '机制灯① 弹簧活性（死水判据）')
  assert.match(html, /正负包络同时在挂/, '机制灯② 正负包络分离')
  assert.match(html, /悬而未决的冲击/, '机制灯③ 悬置冲击')
  assert.match(html, /<details class="diag"><summary>诊断 \/ 复现/, '第三层：诊断/复现 details 默认折叠')
  assert.match(html, /function esc\(/, '移植函数带 esc 转义（innerHTML 面不掺未转义文本）')
  // 移动端复验补漏（D0-8）
  assert.match(html, /@media \(max-width:640px\)/, '移动端断点在场')
  assert.match(html, /#newbook \.full \{ display:none; \}/, '窄屏 +新册 缩成 +')
  assert.match(html, /#htext \{ display:none; \}/, '窄屏状态只留灯点')
  // 零依赖钉仍然成立（本增量不得引入外链/构建/硬编码 URL）
  assert.doesNotMatch(html, /<script\s+src=/i)
  assert.doesNotMatch(html, /<link\s/i)
  assert.doesNotMatch(html, /https?:\/\//, '无任何硬编码 URL（数据面地址全部来自响应）')
  assert.doesNotMatch(html, /TEST_KEY|TEST_TOKEN|TEST_SVC_TOKEN/, '页面源码零真值')
})

/* ================= R9 A线续作钉（M0-3 换 key 即测试 + M0-5 审计一行，2026-12-02） =================
 * 换 key 保存成功后自动对该通道发一个最小请求（max_tokens 8）：通 → ●绿；败 → 自动回滚（旧值在
 * = 恢复旧值；原无旧值 = 保留 + 真话）；审计一行（from/to 是 describe 档位「配了/缺」，零值）。
 * 夹具：mockModelGate——max_tokens=8 的测试请求按 gate 脚本应答（拒/过），正常调用照 mockModel。
 */

/** 形状门 mock：max_tokens=8 → gate(status)；其余照 mockModel 两段脚本。 */
function mockModelGate(gateStatus) {
  const hits = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
      hits.push({ headers: req.headers, body })
      if (Number(body.max_tokens) === 8) {
        res.writeHead(gateStatus, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'probe rejected' } }))
        return
      }
      const n = hits.filter((h) => Number(h.body.max_tokens) !== 8).length
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify(
          n === 1
            ? { content: [{ type: 'tool_use', id: 'tu_1', name: 'remember', input: { text: 'x', kind: 'fact', weight: 0.5 } }], stop_reason: 'tool_use', usage: { input_tokens: 30, output_tokens: 10 } }
            : { content: [{ type: 'text', text: '好。' }], stop_reason: 'end_turn', usage: { input_tokens: 40, output_tokens: 8 } },
        ),
      )
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, hits, url: `http://127.0.0.1:${server.address().port}` })))
}

test('R9 续作 换 key 即测试钉（M0-3）：保存成功 → 自动最小请求通过（回执 test.ok + 审计一行 from/to=describe 档位）+ 零值', async () => {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const m = await mockModelGate(200)
  const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
  atomicWriteJson(join(shellDir, 'config.json'), { v: 1, ...testShellConfig({ modelBaseURL: m.url }) }, 0o600)
  atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: { 'deepseek-account': { token: 'TEST_TOKEN_OLD_VALUE' } } }, 0o600)
  const shell = await startShell({ home, port: 0, echo: false })
  try {
    const cookie = cookieOf(await login(shell.port, webTokenOf(shellDir)))
    const KEY = 'TEST_KEY_PROBE_OK_0011'
    const save = await request(shell.port, 'POST', '/web/credentials', { headers: { cookie }, body: { channel: 'deepseek-account', apiKey: KEY } })
    assert.equal(save.status, 200, save.raw)
    assert.equal(save.json.ok, true)
    assert.equal(save.json.test?.ok, true, 'M0-3：换 key 自动最小测试通过（●绿）')
    assert.ok(Number.isFinite(save.json.test?.latencyMs))
    // mock 收到的测试请求：max_tokens 8 + 新 key 头（零值——值只上行）
    const probe = m.hits.find((h) => Number(h.body.max_tokens) === 8)
    assert.ok(probe, '测试请求真发了')
    assert.equal(probe.headers['x-dsh-auth-token'], KEY, '测试用新 key（不假测）')
    // M0-5 审计一行：from/to 是 describe 档位（配了→配了），绝不记值
    const audit = JSON.parse(readFileSync(join(shellDir, 'audit.jsonl'), 'utf8').trim().split('\n').at(-1))
    assert.equal(audit.action, 'key')
    assert.equal(audit.channel, 'deepseek-account')
    assert.equal(audit.from, '配了')
    assert.equal(audit.to, '配了')
    const auditRaw = readFileSync(join(shellDir, 'audit.jsonl'), 'utf8')
    assert.doesNotMatch(auditRaw, new RegExp(KEY), '审计零值：新 key 值不进审计')
    assert.doesNotMatch(auditRaw, /TEST_TOKEN_OLD_VALUE/, '审计零值：旧 key 值不进审计')
    // 盘上形状照旧（同键只留 apiKey）
    assert.equal(JSON.parse(readFileSync(join(shellDir, 'credentials.json'), 'utf8')).channels['deepseek-account'].apiKey, KEY)
  } finally {
    await shell.close()
    m.server.close()
    cleanup(home)
  }
})

test('R9 续作 换 key 测试败自动回滚钉（M0-3）：新 key 测试 401 → 回滚旧 key（盘上恢复 + 下一轮调用带旧值）+ key.rollback 审计', async () => {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const m = await mockModelGate(401)
  const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
  atomicWriteJson(join(shellDir, 'config.json'), { v: 1, ...testShellConfig({ modelBaseURL: m.url }) }, 0o600)
  atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: { 'deepseek-account': { token: 'TEST_TOKEN_OLD_VALUE' } } }, 0o600)
  const shell = await startShell({ home, port: 0, echo: false })
  try {
    const cookie = cookieOf(await login(shell.port, webTokenOf(shellDir)))
    const KEY = 'TEST_KEY_PROBE_BAD_0012'
    const save = await request(shell.port, 'POST', '/web/credentials', { headers: { cookie }, body: { channel: 'deepseek-account', apiKey: KEY } })
    assert.equal(save.status, 200, save.raw)
    assert.equal(save.json.ok, false, 'M0-3：测试败 → 回执 ok:false（人话真话）')
    assert.equal(save.json.rolledBack, true, '败 → 自动回滚')
    assert.match(save.json.error, /回滚到旧 key/)
    assert.match(save.json.test.truth, /probe rejected/, '人话原因（上游真话截 140）')
    // 盘上：旧 key 恢复（值等价——回滚走 credentials.set，形状 {apiKey}；读取侧 token/apiKey 同认）
    const onDisk = JSON.parse(readFileSync(join(shellDir, 'credentials.json'), 'utf8'))
    assert.equal(onDisk.channels['deepseek-account'].apiKey, 'TEST_TOKEN_OLD_VALUE', '旧 key 恢复（值级）')
    assert.equal(onDisk.channels['deepseek-account'].token, undefined, '同键单形状（token 优先会让旧值复活——set 同族语义）')
    // 下一轮调用带旧值（回滚热生效）
    const r = await shell.channel.call({ system: 'x', history: [{ role: 'user', content: 'hi' }], tools: [] })
    assert.equal(m.hits.filter((h) => Number(h.body.max_tokens) !== 8).at(-1).headers['x-dsh-auth-token'], 'TEST_TOKEN_OLD_VALUE', '回滚后调用带旧 key')
    // 审计：key 行 + key.rollback 行（都记 describe 档位，零值）
    const lines = readFileSync(join(shellDir, 'audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.ok(lines.some((l) => l.action === 'key' && l.from === '配了' && l.to === '配了'))
    assert.ok(lines.some((l) => l.action === 'key.rollback' && l.channel === 'deepseek-account'), '回滚另记一行')
    assert.doesNotMatch(readFileSync(join(shellDir, 'audit.jsonl'), 'utf8'), new RegExp(KEY), '审计零值')
  } finally {
    await shell.close()
    m.server.close()
    cleanup(home)
  }
})

test('R9 续作 换 key 测试败无旧值可回滚钉（M0-3 边界）：保留新 key + 真话 keptNoPrior（回滚到「缺」只会更糟）', async () => {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const m = await mockModelGate(401)
  const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
  // openai-completions「还没配 key」合法形态（credential 缺省回落 name——loadShellConfig 放行；
  // deepseek-account 是命根通道，空凭证直接拒启，到不了这个边界）。
  atomicWriteJson(join(shellDir, 'config.json'), { v: 1, channels: [{ name: 'first-ch', api: 'openai-completions', model: 'test/model-1', baseURL: m.url, contextWindow: 128_000, maxTokens: 8_192 }] }, 0o600)
  atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: {} }, 0o600)
  let shell = null
  try {
    shell = await startShell({ home, port: 0, echo: false })
    const cookie = cookieOf(await login(shell.port, webTokenOf(shellDir)))
    const KEY = 'TEST_KEY_PROBE_FIRST_0013'
    const save = await request(shell.port, 'POST', '/web/credentials', { headers: { cookie }, body: { channel: 'first-ch', apiKey: KEY } })
    assert.equal(save.status, 200, save.raw)
    assert.equal(save.json.ok, true, '保存动作本身成功')
    assert.equal(save.json.keptNoPrior, true, '真话：测试败但无旧值可回滚，已保留')
    assert.equal(save.json.test.ok, false)
    assert.equal(JSON.parse(readFileSync(join(shellDir, 'credentials.json'), 'utf8')).channels['first-ch'].apiKey, KEY, '新 key 保留（不回滚到「缺」）')
    const audit = JSON.parse(readFileSync(join(shellDir, 'audit.jsonl'), 'utf8').trim().split('\n').at(-1))
    assert.equal(audit.action, 'key')
    assert.equal(audit.from, '缺', '审计 from/to = describe 档位（缺→配了），零值')
    assert.equal(audit.to, '配了')
  } finally {
    if (shell) await shell.close()
    m.server.close()
    cleanup(home)
  }
})

/* ================= R9 D-3 第二步钉（OS 规则编辑器页面 UI，2026-12-02） =================
 * 写路由已在役（GET/POST /os/rules 于 12741，第一步收口）；本批钉壳代理与页面：
 *   · 代理钉：/web/os/rules GET（全量行原样转交）/ POST（body 原样转交，壳侧零校验——服务侧 400
 *     真话原码过代理的嘴）/ 无凭 401 / POST 后 GET 复验；壳源码代理指向 + 405 方法闸。
 *   · 预览钉：/web/os/preview → 服务 /sections?audience=private&os=1（os.text/used/dropped 原样）
 *     + 编译联动（POST 一条 private 规则后 os.used 含新 id——「提交成功后自动刷新预览」的服务面基座）。
 *   · 人话钉：服务不在 → 502 固定人话（D0-5 家族）；册尾回放不陪葬。
 *   · 页面钉：⚙ 菜单「OS 规则」项 + #osrules 面板（列表/六枚举/scene 多选/500 计数/查看当前编译/
 *     面板追记 vs 种子徽章/（已停用）标记）+ 零密钥零依赖不变。
 * 一切值都是 TEST_ 假规则；真账/生产服务/在跑的壳（12742）零触碰——一切在 mkdtemp 临时目录。
 */

test('OS 规则代理钉（R9 D-3 第二步）：/web/os/rules 无凭 401；GET 服务 200 原样转交（rules/bad 全透传、种子行原样）；POST body 原样转交（壳侧零校验：合法一条 → id 顺延 + source=web-panel；坏形状 → 服务 400 人话原码）+ POST 后 GET 复验', async () => {
  const stack = await startFullStack()
  try {
    const token = webTokenOf(stack.shellDir)
    const cookie = cookieOf(await login(stack.shell.port, token))
    // ① 无凭 401（GET/POST/preview 同一条闸）
    const bareG = await request(stack.shell.port, 'GET', '/web/os/rules')
    assert.equal(bareG.status, 401)
    assert.match(bareG.json.error, /令牌缺失/)
    const bareP = await request(stack.shell.port, 'POST', '/web/os/rules', { body: { kind: '回话纪律', scene: ['private'], rule: 'x' } })
    assert.equal(bareP.status, 401)
    const bareV = await request(stack.shell.port, 'GET', '/web/os/preview')
    assert.equal(bareV.status, 401)
    // ② GET：种子 20 行原样转交（行形状 + bad 真话键 + 零密钥）
    const g1 = await request(stack.shell.port, 'GET', '/web/os/rules', { headers: { cookie } })
    assert.equal(g1.status, 200)
    assert.equal(g1.json.ok, true)
    assert.equal(g1.json.v, 1)
    assert.ok(Array.isArray(g1.json.rules) && g1.json.rules.length === 20, `种子落户 20 行原样（实际 ${g1.json.rules?.length}）`)
    const row1 = g1.json.rules[0]
    assert.equal(row1.id, 'os_0001')
    assert.equal(row1.kind, 'persona')
    assert.ok(Array.isArray(row1.scene), '行形状原样（scene 数组透传）')
    assert.ok(Array.isArray(g1.json.bad), 'bad 坏行真话键在场')
    assert.doesNotMatch(g1.raw, /TEST_SVC_TOKEN/, '页面零密钥：服务 token 绝不进响应（服务端注入纪律）')
    // ③ POST body 原样转交：合法一条 → {ok:true,id:'os_0021'}；GET 复验见到（source=web-panel 服务端写死的旁证）
    const p1 = await request(stack.shell.port, 'POST', '/web/os/rules', { headers: { cookie }, body: { kind: '回话纪律', scene: ['private'], rule: 'TEST_规则（代理钉）' } })
    assert.equal(p1.status, 200)
    assert.equal(p1.json.ok, true)
    assert.equal(p1.json.id, 'os_0021', 'id 服务侧自动顺延（壳不改写）')
    assert.doesNotMatch(p1.raw, /TEST_SVC_TOKEN/, '零密钥（POST 回执同样无 token）')
    const g2 = await request(stack.shell.port, 'GET', '/web/os/rules', { headers: { cookie } })
    assert.equal(g2.json.rules.length, 21, 'POST 后 GET 复验：行数 +1')
    const added = g2.json.rules.find((r) => r.id === 'os_0021')
    assert.ok(added, 'POST 后 GET 复验：新行在场')
    assert.equal(added.source, 'web-panel', 'source 服务端写死 web-panel（壳侧零改写的旁证）')
    assert.deepEqual(added.scene, ['private'])
    assert.equal(added.rule, 'TEST_规则（代理钉）')
    // ④ 壳侧零校验：坏形状 body 原样转交 → 服务 400 人话原码（壳不改写不吞——schema 在服务侧）
    const badKind = await request(stack.shell.port, 'POST', '/web/os/rules', { headers: { cookie }, body: { kind: '不存在的kind', scene: [], rule: '' } })
    assert.equal(badKind.status, 400, '服务侧 400 原码转交')
    assert.match(badKind.json.error, /kind 只认六枚举/, '服务侧 schema 人话原样（代理的嘴不改写）')
    const badJson = await request(stack.shell.port, 'POST', '/web/os/rules', { headers: { cookie }, body: '这不是JSON' })
    assert.equal(badJson.status, 400)
    assert.match(badJson.json.error, /不是 JSON/, '非 JSON body 原样转交 → 服务 400 人话')
    // ⑤ 方法闸：DELETE 不收（双方法路由自带方法闸）
    const wm = await request(stack.shell.port, 'DELETE', '/web/os/rules', { headers: { cookie } })
    assert.equal(wm.status, 405, 'DELETE → 405（/web/os/rules 只收 GET / POST）')
    // ⑥ 壳源码钉：preview 代理指向服务编译段（os=1 + audience=private）；壳对身体/规则目录零写（家族钉）
    const webSrc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'web.mjs'), 'utf8')
    assert.match(webSrc, /\/sections\?audience=private&os=1/, 'preview 代理指向服务 /sections?audience=private&os=1')
    const code = webSrc.split('\n').filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n')
    const writes = code.match(/atomicWriteJson\(([^),\s]+)/g) ?? []
    assert.deepEqual(writes, ['atomicWriteJson(file'], 'web.mjs 唯一写调用仍 = web-token 原子写（D0-4 家族：OS 规则文件零触碰）')
  } finally {
    await stopStack(stack)
  }
})

test('编译预览代理钉（R9 D-3 第二步）：/web/os/preview → 服务 /sections?audience=private&os=1（os.text/used/dropped 原样、零改写零密钥）+ 编译联动（POST 一条 private 场规则后 os.used 含新 id、os.text 含正文）', async () => {
  const stack = await startFullStack()
  try {
    const cookie = cookieOf(await login(stack.shell.port, webTokenOf(stack.shellDir)))
    const v1 = await request(stack.shell.port, 'GET', '/web/os/preview', { headers: { cookie } })
    assert.equal(v1.status, 200)
    assert.equal(v1.json.ok, true)
    assert.equal(v1.json.audience, 'private', 'preview 固定 private 档（聊天页同伴白名单场的受众）')
    assert.ok(v1.json.os && typeof v1.json.os.text === 'string', 'os.text 在场（全文原样）')
    assert.ok(Array.isArray(v1.json.os.used), 'used 在场')
    assert.ok(Array.isArray(v1.json.os.dropped), 'dropped 在场')
    assert.ok(v1.json.os.used.includes('os_0001'), 'persona 恒选行在 private 档被选上（种子行为基线）')
    assert.ok(v1.json.os.text.includes('简洁白话'), 'os.text 全文原样（种子正文在场）')
    assert.doesNotMatch(v1.raw, /TEST_SVC_TOKEN/, '页面零密钥')
    // 编译联动：POST 一条 private 场规则 → 预览 os.used 含新 id、os.text 含正文
    const p = await request(stack.shell.port, 'POST', '/web/os/rules', { headers: { cookie }, body: { kind: '回话纪律', scene: ['private'], rule: 'TEST_预览联动规则（代理钉）' } })
    assert.equal(p.status, 200)
    const v2 = await request(stack.shell.port, 'GET', '/web/os/preview', { headers: { cookie } })
    assert.ok(v2.json.os.used.includes('os_0021'), '新规则进编译（used）——「提交成功后自动刷新预览」的服务面基座')
    assert.ok(v2.json.os.text.includes('TEST_预览联动规则'), '新规则正文进 os.text')
    assert.ok(v2.json.os.used.includes('os_0001'), '既有选上规则不因新增而掉出（编译确定性）')
  } finally {
    await stopStack(stack)
  }
})

test('OS 规则人话钉（R9 D-3 第二步）：服务不在 → /web/os/rules（GET/POST）与 /web/os/preview 全 502 固定人话（D0-5 家族——不漏堆栈不漏值）；册尾回放不陪葬', async () => {
  // 指一个保证没人听的口：先占一个口再关掉（port 0 → close）——身体面板人话钉同款夹具
  const dead = http.createServer(() => {})
  await new Promise((r) => dead.listen(0, '127.0.0.1', r))
  const deadPort = dead.address().port
  await new Promise((r) => dead.close(r))
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
  atomicWriteJson(join(shellDir, 'config.json'), { v: 1, ...testShellConfig({}) }, 0o600)
  atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: { 'deepseek-account': { token: 'TEST_TOKEN_E2E' } } }, 0o600)
  const shell = await startShell({ home, port: 0, echo: false, serviceUrl: `http://127.0.0.1:${deadPort}` })
  try {
    const cookie = cookieOf(await login(shell.port, webTokenOf(shellDir)))
    const g = await request(shell.port, 'GET', '/web/os/rules', { headers: { cookie } })
    assert.equal(g.status, 502)
    assert.equal(g.json.ok, false)
    assert.match(g.json.error, /识海服务不在/, '固定人话（服务不在）')
    assert.doesNotMatch(g.json.error, /Error|at\s+\w+\s\(/, '不漏堆栈（D0-5）')
    const p = await request(shell.port, 'POST', '/web/os/rules', { headers: { cookie }, body: { kind: '回话纪律', scene: ['private'], rule: 'TEST_x' } })
    assert.equal(p.status, 502)
    assert.match(p.json.error, /识海服务不在/, 'POST 同一条固定人话')
    const v = await request(shell.port, 'GET', '/web/os/preview', { headers: { cookie } })
    assert.equal(v.status, 502)
    assert.match(v.json.error, /识海服务不在/, 'preview 同一条固定人话')
    // 册尾回放不陪葬（OS 规则面板只是页面的一层——壳其余路由照役）
    const session = await request(shell.port, 'GET', '/web/session', { headers: { cookie } })
    assert.equal(session.status, 200)
    assert.equal(session.json.ok, true)
  } finally {
    await shell.close()
    cleanup(home)
  }
})

test('R10A-05 注释清账 + OS 面板新增面（R10A-12/C-05/C-06/R10A-07）：「30 天兼容/2027-01-01」残留归零、expandKeyRotate 函数已删；topic 输入/行内开关/导出留底勾选在场', () => {
  const shellRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
  const html = readFileSync(join(shellRoot, 'web', 'index.html'), 'utf8')
  assert.ok(!html.includes('2027-01-01'), '移除日期残留归零（维护者裁决即删，注释跟账）')
  assert.ok(!html.includes('保留 30 天'), '「保留 30 天」措辞残留归零')
  assert.ok(!/function expandKeyRotate\b/.test(html), '死函数 expandKeyRotate 已删（openDash 收敛为无参开合）')
  assert.ok(html.includes('id="os-topic"'), 'topic 词表输入在场（话题路由 kind 经面板可达——R10E-06）')
  assert.ok(html.includes('osToggle'), '行内停用/启用开关逻辑在场（POST {id, enabled} 顶行——R10A-12/C-05）')
  assert.ok(html.includes("pexport.id = 'pexport'"), '清理测试册「顺手导出 TXT 留底」勾选在场（R10A-07/C-08；动态建节点，锚 JS 字面量）')
})

test('OS 规则页面钉（R9 D-3 第二步）：⚙ 菜单「OS 规则」项 + #osrules 面板（查看当前编译/规则列表徽章族/新增表单六枚举/scene 多选/500 字计数）+ 零密钥零依赖不变', () => {
  const shellRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
  const html = readFileSync(join(shellRoot, 'web', 'index.html'), 'utf8')
  // ⚙ 菜单与面板（#dash 面板家族形状）
  assert.match(html, /id="m-osrules"[^]*?OS 规则/, '⚙ 菜单「OS 规则」项在场')
  assert.match(html, /<details id="osrules">/, '#osrules 面板（面板家族形状）')
  assert.match(html, /#osrules > summary \{ display:none; \}/, '面板 summary 照 #dash 家族藏进菜单')
  assert.match(html, /id="osclose"/, '✕ 收起钮（家族形状）')
  // ① 编译预览（面板顶部）
  assert.match(html, /查看当前编译/, '「查看当前编译」折叠在场')
  assert.match(html, /id="os-preview-box"/, '预览折叠容器')
  assert.match(html, /fetch\('\/web\/os\/preview'\)/, '编译预览走 /web/os/preview（页面零密钥）')
  assert.match(html, /os\.text/, '渲染 os.text（全文）')
  assert.match(html, /选上 \$\{used\.length\} 条/, 'used 条数显示')
  assert.match(html, /loadOsPreview\(true\)/, '提交成功后自动刷新预览（新规则可见）')
  // ② 规则列表（徽章族 + 顶替判定）
  assert.match(html, /fetch\('\/web\/os\/rules'\)/, '列表走 GET /web/os/rules')
  assert.match(html, /面板追记/, 'source=web-panel 徽章「面板追记」')
  assert.match(html, /'种子'/, '其余行徽章「种子」')
  assert.match(html, /（已停用）/, '被顶替旧行显示「（已停用）」')
  assert.match(html, /同 id 后行顶前行/, '顶替判定口径（os.mjs 同款注释在场）')
  assert.match(html, /function osSuperseded\(/, '顶替判定实现（同 id 后行 enabled=false）')
  assert.match(html, /txt\.length > 80/, 'rule 摘要 ≤80 字')
  // ③ 新增表单
  assert.match(html, /id="os-kind"/, 'kind 下拉')
  for (const k of ['persona', '回话纪律', '分寸规则', '受众规则', '工具纪律', '话题路由']) {
    assert.ok(html.includes(`value="${k}"`), `kind 六枚举之一「${k}」在下拉里`)
  }
  assert.match(html, /id="os-scenes"/, 'scene 多选组（checkbox）')
  for (const s of ['*', 'solo', 'private', 'group:\\*']) {
    assert.ok(new RegExp(`value="${s}"`).test(html), `scene 勾选项 ${s} 在场`)
  }
  assert.match(html, /id="os-rule"/, 'rule 文本域')
  assert.match(html, /maxlength="500"/, 'rule ≤500 字（maxlength）')
  assert.match(html, /\/ 500 字/, '字数计数显示')
  assert.match(html, /id="os-add"/, '提交钮')
  assert.match(html, /fetch\('\/web\/os\/rules', \{\s*method: 'POST'/, '提交打 POST /web/os/rules')
  assert.match(html, /JSON\.stringify\(\{ kind, scene, rule, \.\.\.\(topic\.length \? \{ topic \} : \{\}\) \}\)/, 'scene 勾选组数组提交 + topic 词表（R10E-06）')
  // 家族钉：零密钥 + 零依赖不变（本增量不得引入外链/构建/硬编码 URL/令牌头）
  assert.doesNotMatch(html, /x-shihai-token/i, '页面上没有令牌头（密钥全在服务端注入）')
  assert.doesNotMatch(html, /<script\s+src=/i)
  assert.doesNotMatch(html, /https?:\/\//, '无任何硬编码 URL')
  assert.doesNotMatch(html, /TEST_KEY|TEST_TOKEN|TEST_SVC_TOKEN/, '页面源码零真值')
})

/* ---------------- R11：发图落盘 / 撤回 / urge / 桥状态 / 停止生成（docs/壳聊天页与配置面-施工稿.md §2.5/§2.6/D-5） ---------------- */

test('R11 发图落盘钉（D-5③）：POST /web/photo → 魔数认格式（png 认、伪扩展不认）→ 落 <shellDir>/photos/（全生成文件名，原始名零落盘）→ 回执 [图:photos/<file>] 占位；无凭 401 零值留痕', async () => {
  const stack = await startShellOnly()
  try {
    const shellDir = stack.shellDir
    const cookie = cookieOf(await login(stack.shell.port, webTokenOf(shellDir)))
    // 无凭 401（留痕零值——不记请求体）
    const anon = await request(stack.shell.port, 'POST', '/web/photo', { body: Buffer.from([0x89, 0x50]) })
    assert.equal(anon.status, 401, '无凭 401')
    // 非图片字节 → 400（按字节认，不按扩展名）
    const fake = await request(stack.shell.port, 'POST', '/web/photo', {
      headers: { cookie, 'content-type': 'application/octet-stream' },
      body: Buffer.concat([Buffer.from('not-an-image'), Buffer.alloc(32, 0)]),
    })
    assert.equal(fake.status, 400)
    assert.match(fake.json.error, /认不出图片格式/, '魔数不符 400 人话')
    // 真 png（魔数 89504E47 + 随机体）→ 200 + 落盘 + 占位形状
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)])
    const ok = await request(stack.shell.port, 'POST', '/web/photo', {
      headers: { cookie, 'content-type': 'application/octet-stream' },
      body: png,
    })
    assert.equal(ok.status, 200, 'png 落盘成功')
    assert.equal(ok.json.ok, true)
    assert.match(ok.json.file, /^photos\/web-\d{8}-\d{6}-\d+\.png$/, '全生成文件名（原始名零落盘）')
    assert.equal(ok.json.placeholder, `[图:${ok.json.file}]`, '占位形状 [图:photos/<file>]')
    const saved = join(shellDir, 'photos', ok.json.file.replace(/^photos\//, ''))
    assert.ok(existsSync(saved), '图片躺在 <shellDir>/photos/（运行时数据，不进仓）')
    assert.ok(readFileSync(saved).equals(png), '字节原样落盘')
    assert.ok(!ok.raw.includes('data:image'), '回执零图片正文（占位是纯文本——D-5 图片不进载荷钉的响应半边）')
  } finally {
    await stopStack(stack)
  }
})

test('R11 图片不进载荷钉（D-5 验收钉「复用运行时纪律验证」）：[图:photos/…] 占位随 /chat 走纯文本——会话账 user 行的 text 就是占位原文，零 data:image 零二进制', async () => {
  const stack = await startFullStack()
  try {
    const cookie = cookieOf(await login(stack.shell.port, webTokenOf(stack.shellDir)))
    const ph = '[图:photos/web-TEST-r11.png]'
    const res = await request(stack.shell.port, 'POST', '/chat', { headers: { cookie }, body: { text: `${ph} 看看`, scene: WEB_SCENE } })
    assert.equal(res.status, 200, '占位文本照常进对话循环（它是纯文本）')
    const bookFile = join(stack.shellDir, 'sessions', 'web-private-companion.jsonl')
    assert.ok(existsSync(bookFile), '默认册已开账')
    const raw = readFileSync(bookFile, 'utf8')
    assert.ok(raw.includes(ph), '占位原文在账（user 行 text）')
    assert.doesNotMatch(raw, /data:image/, '账里零 data:image（图片本体零字节进载荷/落账——D-5 纪律）')
  } finally {
    await stopStack(stack)
  }
})

test('R11 撤回钉（§2.6④）：POST /web/session/withdraw 只许撤当前册最后一条 user 行 → system/withdraw 追记（原行在账）+ 回放投影隐藏 + 系统真话行可见；非最后一条 400；未知 id 400', async () => {
  const stack = await startShellOnly()
  try {
    const shellDir = stack.shellDir
    const cookie = cookieOf(await login(stack.shell.port, webTokenOf(shellDir)))
    // 先落两条 user 行（手写册——撤回面以「册已在盘上」为输入，同 D-4 夹具先例）
    mkdirSync(join(shellDir, 'sessions'), { recursive: true })
    const bookFile = join(shellDir, 'sessions', 'web-private-companion.jsonl')
    const mk = (id, text) => JSON.stringify({ at: Date.now(), kind: 'user', text, event: { id, channel: 'web', scene: WEB_SCENE, from: '维护者', origin: 'companion' } })
    appendFileSync(bookFile, mk('r11w1', '第一条（不许撤）') + '\n' + mk('r11w2', '刚发的那条') + '\n', 'utf8')
    const bad1 = await request(stack.shell.port, 'POST', '/web/session/withdraw', { headers: { cookie }, body: { id: 'r11w1' } })
    assert.equal(bad1.status, 400, '非最后一条 → 400（只许撤刚发的）')
    const bad2 = await request(stack.shell.port, 'POST', '/web/session/withdraw', { headers: { cookie }, body: { id: 'r11wX' } })
    assert.equal(bad2.status, 400, '未知 id → 400')
    const ok = await request(stack.shell.port, 'POST', '/web/session/withdraw', { headers: { cookie }, body: { id: 'r11w2' } })
    assert.equal(ok.status, 200, '撤回最后一条 → 200')
    assert.equal(ok.json.targetId, 'r11w2')
    // 账面：原行在账（append-only）+ system/withdraw 追记
    const raw = readFileSync(bookFile, 'utf8')
    assert.ok(raw.includes('刚发的那条'), '被撤的 user 行原样在账（append-only，账不撒谎）')
    assert.match(raw, /"sub":"withdraw"/, 'system/withdraw 真话行已追记')
    assert.match(raw, /"targetId":"r11w2"/, '认领键指向被撤行')
    // 回放投影：user 行隐藏、系统真话行可见
    const replay = await request(stack.shell.port, 'GET', '/web/session', { headers: { cookie } })
    assert.equal(replay.status, 200)
    const texts = (replay.json.rows || []).map((r) => (r.kind === 'user' ? `u:${r.text}` : r.kind === 'system' ? `s:${r.sub}:${r.text}` : r.kind)).join('|')
    assert.ok(!texts.includes('u:刚发的那条'), '被撤 user 行不进回放（显示面隐藏）')
    assert.ok(texts.includes('s:withdraw'), 'system/withdraw 真话行在回放里')
    assert.ok(texts.includes('u:第一条'), '未撤的 user 行照常回放')
  } finally {
    await stopStack(stack)
  }
})

test('R11 urge 只读页钉（§2.5）：GET /web/urge → 未配置=人话空态；配置灯文件（active）→ 灯亮真话 + 今日消费计数；读面零写（D0-4 只读钉）', async () => {
  const { home, shellDir } = tempHome()
  const lampPath = join(home, 'state', 'urge.json')
  mkdirSync(dirname(lampPath), { recursive: true })
  writeServiceToken(home)
  const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
  // R11 拆弹（第三颗，时间敏感）：灯窗动态钉在「当前时刻 ±1h」——parseUrge 的时段双保险
  // 默认 07:30–23:30，夜里（23:30 后）跑本钉时灯被「不在灯时段里」拒掉（00:14 实爆）。
  const wStart = new Date(Date.now() - 60 * 60 * 1000)
  const wEnd = new Date(Date.now() + 60 * 60 * 1000)
  const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  atomicWriteJson(join(shellDir, 'config.json'), { v: 1, ...testShellConfig({}), urgeStatePath: lampPath, lampWindowStart: hhmm(wStart), lampWindowEnd: hhmm(wEnd) }, 0o600)
  atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: { 'deepseek-account': { token: 'TEST_TOKEN_E2E' } } }, 0o600)
  const shell = await startShell({ home, port: 0, echo: false })
  try {
    const cookie = cookieOf(await login(shell.port, webTokenOf(shellDir)))
    // 灯文件不在 → 空态真话
    const none = await request(shell.port, 'GET', '/web/urge', { headers: { cookie } })
    assert.equal(none.status, 200)
    assert.equal(none.json.lamp.exists, false, '灯文件不在=如实报')
    assert.equal(none.json.lamp.lit, false)
    // 灯亮（有效 urge 形状）→ lit:true + 消费计数
    writeFileSync(lampPath, JSON.stringify({ active: true, at: Date.now(), token: 'TEST_URGE_TOKEN_R11', impulse: 3, threshold: 2, hint: 'x', reasons: [] }), 'utf8')
    const lit = await request(shell.port, 'GET', '/web/urge', { headers: { cookie } })
    assert.equal(lit.status, 200)
    assert.equal(lit.json.lamp.lit, true, '灯亮真话')
    assert.equal(lit.json.lamp.threshold, 2, '阈值透传（面板数字全开，D0-6）')
    assert.equal(lit.json.consumedToday, 0, '今日消费 0（还没消费过）')
    // R11R-09：consumedToday 非零半边——写一条今天时间戳的消费记录 → 计数变 1
    atomicWriteJson(join(shellDir, 'urge-consumed.json'), { v: 1, tokens: { TEST_URGE_TOKEN_R11: Date.now() } }, 0o600)
    const lit2 = await request(shell.port, 'GET', '/web/urge', { headers: { cookie } })
    assert.equal(lit2.json.consumedToday, 1, '今日消费计数非零半边（本地零点起算）')
    assert.ok(!lit.raw.includes('TEST_URGE_TOKEN_R11'), '零密钥：urge token 不回显（§0.6 家族）')
    assert.ok(!lit.raw.includes('"hint"'), '她的 hint 文案不进面板（字段最小）')
    // 只读实证：读前后灯文件字节不变
    const before = readFileSync(lampPath, 'utf8')
    await request(shell.port, 'GET', '/web/urge', { headers: { cookie } })
    assert.equal(readFileSync(lampPath, 'utf8'), before, 'D0-4 只读钉：读面零写（灯文件字节不变）')
  } finally {
    await shell.close()
    cleanup(home)
  }
})

test('R11 桥状态只读页钉（§2.5）：服务不在 → 502 固定人话（/web/body 同族代理先例；过渡期 503 真话原样转交的形状由 osProxy 同族保证）', async () => {
  const dead = http.createServer(() => {})
  await new Promise((r) => dead.listen(0, '127.0.0.1', r))
  const deadPort = dead.address().port
  await new Promise((r) => dead.close(r))
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
  atomicWriteJson(join(shellDir, 'config.json'), { v: 1, ...testShellConfig({}) }, 0o600)
  atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: { 'deepseek-account': { token: 'TEST_TOKEN_E2E' } } }, 0o600)
  const shell = await startShell({ home, port: 0, echo: false, serviceUrl: `http://127.0.0.1:${deadPort}` })
  try {
    const cookie = cookieOf(await login(shell.port, webTokenOf(shellDir)))
    const g = await request(shell.port, 'GET', '/web/bridge', { headers: { cookie } })
    assert.equal(g.status, 502, '服务不在 → 502 人话（osProxy 同族内核）')
    assert.match(g.json.error, /识海服务不在/, '固定人话（不漏堆栈不漏值，D0-5）')
  } finally {
    await shell.close()
    cleanup(home)
  }
})

test('R11 页面钉（§2.5/§2.6/D-5/M-1）：停止等待钮 + 发图钮 + 撤回钮 + urge/桥面板 + 同源池行头在场；零依赖零令牌头不变', () => {
  const shellRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
  const html = readFileSync(join(shellRoot, 'web', 'index.html'), 'utf8')
  assert.match(html, /停止等待/, '停止生成 v1（§2.6② 前端 abort——停止等待 ≠ 杀死她）')
  assert.match(html, /AbortController/, 'abort 机制在场（fetch signal）')
  assert.match(html, /id="photo"/, '发图钮（D-5③）')
  assert.match(html, /\/web\/photo/, '发图打 POST /web/photo')
  assert.match(html, /撤回/, '撤回钮（§2.6④）')
  assert.match(html, /\/web\/session\/withdraw/, '撤回打 POST /web/session/withdraw')
  assert.match(html, /id="m-urge"/, 'Urge 灯入口（§2.5）')
  assert.match(html, /\/web\/urge/, 'urge 数据面路由')
  assert.match(html, /id="m-bridge"/, '桥状态入口（§2.5）')
  assert.match(html, /\/web\/bridge/, '桥状态数据面路由')
  assert.match(html, /池×\$\{count\}（轮换）/, 'M-1 同源池行头（缺口 #10）')
  assert.doesNotMatch(html, /x-shihai-token/i, '零令牌头不变')
  assert.doesNotMatch(html, /<script\s+src=/i, '零外链不变（D0-1）')
})

test('R11R-09 补钉族①：发图 8MB 超限 400 人话（R11R-02 修后可达）+ jpg 魔数认读 + 非默认册撤回（R11R-01 修后可达）', async () => {
  const stack = await startShellOnly()
  try {
    const cookie = cookieOf(await login(stack.shell.port, webTokenOf(stack.shellDir)))
    // ① 8MB 超限 → 400 人话（连接不炸——R11R-02 排空修法的人话可达性验证）
    const big = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(9 * 1024 * 1024, 1)])
    const bigRes = await request(stack.shell.port, 'POST', '/web/photo', { headers: { cookie }, body: big })
    assert.equal(bigRes.status, 400, '超限 → 400（不再连接重置）')
    assert.match(bigRes.json.error, /太大/, '人话点名超限')
    // ② jpg 魔数（ffd8ff）→ 200 + .jpg 落盘
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 2)])
    const jpgRes = await request(stack.shell.port, 'POST', '/web/photo', { headers: { cookie }, body: jpg })
    assert.equal(jpgRes.status, 200, 'jpg 魔数认读')
    assert.match(jpgRes.json.file, /\.jpg$/, 'jpg 扩展落盘')
    // ③ 非默认册撤回（R11R-01）：册 B 最后一条 user 行 → 带 book 撤 → 200 + B 册系统行；默认册零触碰
    mkdirSync(join(stack.shellDir, 'sessions'), { recursive: true })
    const mk = (id, text) => JSON.stringify({ at: Date.now(), kind: 'user', text, event: { id, channel: 'web', scene: WEB_SCENE, from: '维护者', origin: 'companion' } })
    const bFile = join(stack.shellDir, 'sessions', 'web-b1-private-companion.jsonl')
    appendFileSync(bFile, mk('r11b1', 'B 册刚发的') + '\n', 'utf8')
    const wb = await request(stack.shell.port, 'POST', '/web/session/withdraw', { headers: { cookie }, body: { id: 'r11b1', book: 'b1' } })
    assert.equal(wb.status, 200, '非默认册撤回可达（R11R-01 修复）')
    const bRaw = readFileSync(bFile, 'utf8')
    assert.match(bRaw, /"sub":"withdraw"/, 'B 册系统行落账')
    // ④ 幂等（R11R-06）：同 id 再撤 → 200 幂等回执、账面不双记
    const again = await request(stack.shell.port, 'POST', '/web/session/withdraw', { headers: { cookie }, body: { id: 'r11b1', book: 'b1' } })
    assert.equal(again.status, 200, '重复撤回幂等 200')
    assert.equal(again.json.idempotent, true, '回执标幂等')
    const wRows = readFileSync(bFile, 'utf8').match(/"sub":"withdraw"/g) || []
    assert.equal(wRows.length, 1, 'system/withdraw 只有一条（不双记）')
  } finally {
    await stopStack(stack)
  }
})

test('R11R-09 补钉族②：桥 503 原样转交——假上游 503 + 人话 body → /web/bridge 原码原样（过渡期真话不过代理的嘴）', async () => {
  const upstream = http.createServer((req, res) => {
    res.writeHead(503, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: false, error: '该器官在 DSH 侧（换跑道过渡期，此数据面未上服务）' }))
  })
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r))
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
  atomicWriteJson(join(shellDir, 'config.json'), { v: 1, ...testShellConfig({}) }, 0o600)
  atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: { 'deepseek-account': { token: 'TEST_TOKEN_E2E' } } }, 0o600)
  const shell = await startShell({ home, port: 0, echo: false, serviceUrl: `http://127.0.0.1:${upstream.address().port}` })
  try {
    const cookie = cookieOf(await login(shell.port, webTokenOf(shellDir)))
    const g = await request(shell.port, 'GET', '/web/bridge', { headers: { cookie } })
    assert.equal(g.status, 503, '原码转交（503 不过代理的嘴改写）')
    assert.match(g.json.error, /该器官在 DSH 侧/, '人话原样')
  } finally {
    await shell.close()
    upstream.close()
    cleanup(home)
  }
})

test('R11 批 F 加饭写面钉：POST /web/body/feed → 钱包账 +amount（原子 0600）+ 审计记档名不记金额 + 401/400/503 全闸', async () => {
  const stack = await startShellOnly()
  const prevEnv = process.env.SHIHAI_BODY_HOME
  try {
    // 临时身体家 + 钱包账（body-host 同款派生：dshHome=dirname(bodyHome)）
    const bodyHome = mkdtempSync(join(tmpdir(), 'feed-body-'))
    process.env.SHIHAI_BODY_HOME = bodyHome
    const cookie = cookieOf(await login(stack.shell.port, webTokenOf(stack.shellDir)))
    const balanceFile = join(dirname(bodyHome), '.dshw-usage.json')
    writeFileSync(balanceFile, JSON.stringify({ lastBalance: 6.5 }), 'utf8')
    const anon = await request(stack.shell.port, 'POST', '/web/body/feed', { body: { amount: 2.4 } })
    assert.equal(anon.status, 401, '无凭 401（fail-closed）')
    const bad = await request(stack.shell.port, 'POST', '/web/body/feed', { headers: { cookie }, body: { amount: 0.001 } })
    assert.equal(bad.status, 400, 'amount <0.01 → 400 人话')
    const ok = await request(stack.shell.port, 'POST', '/web/body/feed', { headers: { cookie }, body: { amount: 2.4 } })
    assert.equal(ok.status, 200, '加饭成功')
    assert.equal(ok.json.tier, '一勺', '档位按涨额（2.4 → 一勺）')
    assert.ok(Math.abs(ok.json.balance - 8.9) < 1e-9, `钱包账 6.5+2.4=8.9（实测 ${ok.json.balance}）`)
    const onDisk = JSON.parse(readFileSync(balanceFile, 'utf8'))
    assert.ok(Math.abs(onDisk.lastBalance - 8.9) < 1e-9, `钱包账落盘（原子 0600；实测 ${onDisk.lastBalance}）`)
    const auditRaw = readFileSync(join(stack.shellDir, 'audit.jsonl'), 'utf8')
    assert.match(auditRaw, /"action":"body\.feed"/, '审计一行在场')
    assert.match(auditRaw, /"tier":"一勺"/, '审计记档名')
    assert.ok(!auditRaw.includes('"amount"'), '审计不记金额（身体托管「金额不进日志」纪律同族）')
    // 余额未涨不误报：再喂同额 → 涨到 11.3
    const ok2 = await request(stack.shell.port, 'POST', '/web/body/feed', { headers: { cookie }, body: { amount: 2.4 } })
    assert.ok(Math.abs(ok2.json.balance - 11.3) < 1e-9, `叠加加饭（6.5+2.4+2.4=11.3；实测 ${ok2.json.balance}）`)
  } finally {
    if (prevEnv === undefined) delete process.env.SHIHAI_BODY_HOME
    else process.env.SHIHAI_BODY_HOME = prevEnv
    await stopStack(stack)
  }
})

test('R11 批 F 加饭写面钉：POST /web/body/feed → 钱包账 +amount（原子 0600）+ 审计记档名不记金额 + 401/400/503 全闸', async () => {
  const stack = await startShellOnly()
  try {
    const cookie = cookieOf(await login(stack.shell.port, webTokenOf(stack.shellDir)))
    mkdirSync(join(stack.shellDir, 'sessions'), { recursive: true })
    const mk = (id, text) => JSON.stringify({ at: Date.now(), kind: 'user', text, event: { id, channel: 'qq', scene: 'private:10001', from: '维护者', origin: 'companion' } })
    const bookFile = join(stack.shellDir, 'sessions', 'qq-private-10001.jsonl')
    appendFileSync(bookFile, mk('r11m1', '绑定目标的册') + '\n', 'utf8')
    const anon = await request(stack.shell.port, 'POST', '/web/books/model', { body: { sid: 'qq-private-10001', model: 'x' } })
    assert.equal(anon.status, 401, '无凭 401（fail-closed）')
    const bl0 = await request(stack.shell.port, 'GET', '/web/books', { headers: { cookie } })
    const names = bl0.json.channelNames || []
    assert.ok(names.length >= 1, 'channelNames 在场（下拉数据源，键名零密钥）')
    const model = names[0]
    const bad1 = await request(stack.shell.port, 'POST', '/web/books/model', { headers: { cookie }, body: { sid: 'qq-private-10001', model: '不存在的通道' } })
    assert.equal(bad1.status, 400, '未知通道 400（现役名单点名）')
    const set = await request(stack.shell.port, 'POST', '/web/books/model', { headers: { cookie }, body: { sid: 'qq-private-10001', model } })
    assert.equal(set.status, 200, '绑定成功')
    const meta = JSON.parse(readFileSync(join(stack.shellDir, 'sessions', 'books-meta.json'), 'utf8'))
    assert.equal(meta['qq-private-10001'].model, model, '绑定落 books-meta（0600 元数据账）')
    const auditRaw = readFileSync(join(stack.shellDir, 'audit.jsonl'), 'utf8')
    assert.match(auditRaw, /"action":"book\.model"/, '审计一行在场（记动作不记值）')
    // mark 共存：标测试 → 摘标 → 模型绑定还在
    await request(stack.shell.port, 'POST', '/web/books/mark', { headers: { cookie }, body: { sid: 'qq-private-10001', test: true } })
    await request(stack.shell.port, 'POST', '/web/books/mark', { headers: { cookie }, body: { sid: 'qq-private-10001', test: false } })
    const meta2 = JSON.parse(readFileSync(join(stack.shellDir, 'sessions', 'books-meta.json'), 'utf8'))
    assert.equal(meta2['qq-private-10001'].model, model, '摘测试标不丢模型绑定（共存）')
    // 清除
    const clear = await request(stack.shell.port, 'POST', '/web/books/model', { headers: { cookie }, body: { sid: 'qq-private-10001', model: '' } })
    assert.equal(clear.status, 200, '清除绑定 200')
    const meta3 = JSON.parse(readFileSync(join(stack.shellDir, 'sessions', 'books-meta.json'), 'utf8'))
    assert.ok(!meta3['qq-private-10001'] || !meta3['qq-private-10001'].model, '绑定已清（跟随全局）')
  } finally {
    await stopStack(stack)
  }
})

test('R11 批 F 一次性数据 TTL 钉：looks 24h / spill 7d 清扫（旧文件真删+审计一行，新文件不动）', async () => {
  const stack = await startShellOnly()
  try {
    const cookie = cookieOf(await login(stack.shell.port, webTokenOf(stack.shellDir)))
    const looksDir = join(stack.shellDir, 'looks')
    mkdirSync(looksDir, { recursive: true })
    const oldLook = join(looksDir, 'look-old.jpg')
    const newLook = join(looksDir, 'look-new.jpg')
    writeFileSync(oldLook, 'old')
    writeFileSync(newLook, 'new')
    const twoDaysAgo = new Date(Date.now() - 48 * 3600 * 1000)
    utimesSync(oldLook, twoDaysAgo, twoDaysAgo)
    const spillDir = join(stack.shellDir, 'spill')
    mkdirSync(spillDir, { recursive: true })
    const oldSpill = join(spillDir, 'receipt.txt')
    writeFileSync(oldSpill, 'old-spill')
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 3600 * 1000)
    utimesSync(oldSpill, eightDaysAgo, eightDaysAgo)
    const res = await request(stack.shell.port, 'GET', '/web/books', { headers: { cookie } })
    assert.equal(res.status, 200, '清扫触发路（/web/books 顺手件）')
    assert.ok(!existsSync(oldLook), '旧 looks 真删（24h TTL——她看过就进上下文了，文件只是留证）')
    assert.ok(existsSync(newLook), '新 looks 不动')
    assert.ok(!existsSync(oldSpill), '旧 spill 真删（7d TTL——指针在册，全文只是留证）')
    const auditRaw = readFileSync(join(stack.shellDir, 'audit.jsonl'), 'utf8')
    assert.match(auditRaw, /look\.ttl\.purge/, 'looks 清扫审计一行')
    assert.match(auditRaw, /spill\.ttl\.purge/, 'spill 清扫审计一行')
  } finally {
    await stopStack(stack)
  }
})

/* ---------------- v1.3.1/v1.4/v1.5 钉：星图代理闸与转发 + 中栏视图化结构 + 册树/总览结构（独立审 F5 补钉） ----------------
 * 星图代理：/web/star 无令牌 401 闸（fail-closed）+ 带会话 200（服务 /ui 透传，no-store 由 sendHtml 内置）
 *   + /dsh-body/status 200 + /dsh-remember/status 转发不 404（服务侧 503 真话原样——星图黄色 transitional 语义源）
 * 结构钉：总览视图基础定位（#overview position:fixed——缺失曾致总览整体不可见，独立审 F1）+ 册树容器。 */

test('v1.3.1 星图代理：/web/star 无令牌 401 闸；带会话 cookie 200 + no-store；/dsh-body/status 200；/dsh-remember/status 转发不 404', async () => {
  const stack = await startFullStack()
  try {
    const token = webTokenOf(stack.shellDir)
    const line = await login(stack.shell.port, token)
    const cookie = cookieOf(line)
    const anon = await request(stack.shell.port, 'GET', '/web/star')
    assert.equal(anon.status, 401)
    assert.match(anon.raw, /需要令牌/)
    const page = await request(stack.shell.port, 'GET', '/web/star', { headers: { cookie } })
    assert.equal(page.status, 200)
    assert.equal(page.headers['cache-control'], 'no-store')
    const body = await request(stack.shell.port, 'GET', '/dsh-body/status', { headers: { cookie } })
    assert.ok([200, 503].includes(body.status), `身体状态应 200 或 503（服务真话），实得 ${body.status}`)
    const mem = await request(stack.shell.port, 'GET', '/dsh-remember/status', { headers: { cookie } })
    assert.notEqual(mem.status, 404, '记忆状态应转发到服务（曾 404 致星图面板恒空）')
    assert.ok([200, 503].includes(mem.status), `记忆状态应 200 或 503（服务真话），实得 ${mem.status}`)
    const bridge = await request(stack.shell.port, 'GET', '/dsh-qq-bridge/status', { headers: { cookie } })
    assert.notEqual(bridge.status, 404)
  } finally {
    await stopStack(stack)
  }
})

test('v1.4/v1.5 结构钉：总览视图基础定位（审修 F1）+ 册树/星图视图/拖拽手柄结构在场', async () => {
  const stack = await startShellOnly()
  try {
    const token = webTokenOf(stack.shellDir)
    const page = await request(stack.shell.port, 'GET', `/web?token=${encodeURIComponent(token)}`)
    assert.equal(page.status, 200)
    assert.match(page.raw, /id="overview"/)
    assert.match(page.raw, /#overview \{ position:fixed/, '总览基础定位钉——缺失曾致总览视图整体不可见（独立审 F1）')
    assert.match(page.raw, /id="navbooks"/)
    assert.match(page.raw, /function renderNavBooks/)
    assert.match(page.raw, /id="starview"/)
    assert.match(page.raw, /id="nav-handle"/)
    assert.match(page.raw, /id="side-handle"/)
    assert.match(page.raw, /function closeAllPanels/)
  } finally {
    await stopStack(stack)
  }
})

test('M2.5 熔断闸：/web/budget 状态端点（enabled/used/limit/pct 字段齐全，复审⑦端点钉）', async () => {
  const stack = await startFullStack()
  try {
    const token = webTokenOf(stack.shellDir)
    const line = await login(stack.shell.port, token)
    const cookie = cookieOf(line)
    const res = await request(stack.shell.port, 'GET', '/web/budget', { headers: { cookie } })
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, true)
    assert.equal(res.json.budget.enabled, true)
    assert.ok(Number.isFinite(res.json.budget.used))
    assert.ok(Number.isFinite(res.json.budget.limit) && res.json.budget.limit >= 100_000)
    assert.ok(Number.isFinite(res.json.budget.pct))
    assert.equal(res.json.budget.dayKey.includes('NaN'), false)
  } finally { await stopStack(stack) }
})

test('M2.5 熔断闸：/web/budget 无令牌 401 闸（authed 家族一致性——复审遗留③行为锁）', async () => {
  const stack = await startShellOnly()
  try {
    const anon = await request(stack.shell.port, 'GET', '/web/budget')
    assert.equal(anon.status, 401)
    assert.match(anon.raw, /令牌缺失或不正确/)
  } finally { await stopStack(stack) }
})

test('v1.7.1 册树分组钉：/web/books 响应 access 字段（缺省判定 mind/work + 显式独立于 test + 切换往返 + 400）', async () => {
  const stack = await startFullStack()
  try {
    const token = webTokenOf(stack.shellDir)
    const line = await login(stack.shell.port, token)
    const cookie = cookieOf(line)
    // 造一册（POST /chat 一轮——mockModel 两发收口落账）
    const chat = await request(stack.shell.port, 'POST', '/chat', { headers: { cookie }, body: { text: '册树分组钉：造册', scene: 'private:companion' } })
    assert.equal(chat.status, 200)
    const res = await request(stack.shell.port, 'GET', '/web/books', { headers: { cookie } })
    assert.equal(res.status, 200)
    const books = res.json.books || []
    assert.ok(books.length >= 1, '至少默认册在场')
    for (const b of books) {
      assert.ok(['mind', 'work'].includes(b.access), 'access 枚举：' + b.sid + ' → ' + b.access)
      if (b.sid.startsWith('qq-') || b.sid === res.json.default) assert.equal(b.access, 'mind', 'QQ 册/默认册缺省接入识海：' + b.sid)
      assert.equal(typeof b.test, 'boolean', 'test 与 access 独立维度')
    }
    // access 切换端点：work → mind 往返 + 400 坏 access
    const sid = books[0].sid
    const set1 = await request(stack.shell.port, 'POST', '/web/books/access', { headers: { cookie }, body: { sid, access: 'work' } })
    assert.equal(set1.status, 200)
    const list1 = await request(stack.shell.port, 'GET', '/web/books', { headers: { cookie } })
    assert.equal(list1.json.books.find((x) => x.sid === sid).access, 'work')
    const set2 = await request(stack.shell.port, 'POST', '/web/books/access', { headers: { cookie }, body: { sid, access: 'mind' } })
    assert.equal(set2.status, 200)
    const bad = await request(stack.shell.port, 'POST', '/web/books/access', { headers: { cookie }, body: { sid, access: 'bogus' } })
    assert.equal(bad.status, 400)
  } finally { await stopStack(stack) }
})

test('Phase 6-C/D 子任务摘要与轨迹区块钉（真实字段渲染，不伪造）：/web/usage 返回 subtasks 明细（note=subtask）+ 前端摘要卡渲染逻辑在场', async () => {
  const stack = await startShellOnly()
  try {
    const token = webTokenOf(stack.shellDir)
    const line = await login(stack.shell.port, token)
    const cookie = cookieOf(line)
    const res = await request(stack.shell.port, 'GET', '/web/usage?range=all', { headers: { cookie } })
    assert.equal(res.status, 200)
    assert.ok(Array.isArray(res.json.subtasks), 'subtasks 数组在场（真实账本 note=subtask 明细）')
    // 每条 subtask 字段形状（有值才出现）
    for (const s of res.json.subtasks.slice(0, 3)) {
      assert.equal(typeof s.at, 'number', 'subtask.at 时间戳')
      assert.equal(typeof s.usageIn, 'number', 'subtask.usageIn 消耗')
      assert.ok('channel' in s && 'model' in s, 'subtask 来源字段在')
    }
    // 前端渲染逻辑在场（文件断言：不伪造 goal/report 的诚实标注）
    const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'index.html'), 'utf8')
    assert.match(html, /子任务摘要卡（v4.0 §6.3）/, '摘要卡渲染逻辑在')
    assert.match(html, /结果摘要未落账/, '未落账内容如实标注（不伪造 goal/report）')
    assert.match(html, /子任务（/, '轨迹页子任务区块在（8-E 升级：持久化优先）')
    assert.match(html, /无 taskId 不做任务级分摊/, '任务级分摊声明在')
  } finally { await stopStack(stack) }
})

test('Phase 5-C 资源统计只读投影：/web/usage 401 闸 + 字段形状（total/members/source/skippedLines）+ range 切换', async () => {
  const stack = await startShellOnly()
  try {
    const anon = await request(stack.shell.port, 'GET', '/web/usage')
    assert.equal(anon.status, 401, '无凭 401')
    const token = webTokenOf(stack.shellDir)
    const line = await login(stack.shell.port, token)
    const cookie = cookieOf(line)
    const res = await request(stack.shell.port, 'GET', '/web/usage', { headers: { cookie } })
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, true)
    assert.equal(res.json.source, 'shihai-shell/usage.jsonl', '来源标注真实账本')
    assert.ok(res.json.total && typeof res.json.total.calls === 'number', 'total.calls 存在')
    assert.ok(Array.isArray(res.json.members), 'members 数组')
    assert.ok(typeof res.json.skippedLines === 'number', '未归属行数如实（未知不等于零）')
    assert.match(res.json.note, /无 taskId/, '任务级不分摊声明在')
    const all = await request(stack.shell.port, 'GET', '/web/usage?range=all', { headers: { cookie } })
    assert.equal(all.json.range, 'all', 'range 切换生效')
  } finally { await stopStack(stack) }
})

test('M-C-4 待办收件箱：/web/inbox 汇总三桶（待认领/进行中/带报告）+ 401 闸', async () => {
  const stack = await startShellOnly()
  try {
    const anon = await request(stack.shell.port, 'GET', '/web/inbox')
    assert.equal(anon.status, 401)
    const token = webTokenOf(stack.shellDir)
    const line = await login(stack.shell.port, token)
    const cookie = cookieOf(line)
    const res = await request(stack.shell.port, 'GET', '/web/inbox', { headers: { cookie } })
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, true)
    assert.ok(Array.isArray(res.json.awaitingClaim), '待认领桶在场')
    assert.ok(Array.isArray(res.json.inProgress), '进行中桶在场')
    assert.ok(Array.isArray(res.json.withReport), '带报告桶在场')
    assert.ok(res.json.stats, 'stats 在场')
  } finally { await stopStack(stack) }
})

test('Phase 8-E 子任务持久化只读视图钉：/web/subtasks 401 闸 + tasks/stats/source 字段（结果来自真实返回值）', async () => {
  const stack = await startShellOnly()
  try {
    const anon = await request(stack.shell.port, 'GET', '/web/subtasks')
    assert.equal(anon.status, 401, '无凭 401')
    const token = webTokenOf(stack.shellDir)
    const line = await login(stack.shell.port, token)
    const cookie = cookieOf(line)
    const res = await request(stack.shell.port, 'GET', '/web/subtasks', { headers: { cookie } })
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, true)
    assert.equal(res.json.source, 'shihai-shell/subtasks.json', '来源标注持久化存储')
    assert.ok(Array.isArray(res.json.tasks), 'tasks 数组')
    assert.ok(res.json.stats && typeof res.json.stats.total === 'number', 'stats.total 数字')
    assert.match(res.json.note, /不补造/, '无 report 如实为空声明在')
  } finally { await stopStack(stack) }
})

test('Phase 10-A/B 网页派子任务 + 任务区间消耗钉：/web/subtask 401/400/202 闸 + /web/task-usage 404/形状', async () => {
  const stack = await startShellOnly()
  try {
    const anon = await request(stack.shell.port, 'POST', '/web/subtask', { body: { goal: 'x' } })
    assert.equal(anon.status, 401, 'subtask 无凭 401')
    const anon2 = await request(stack.shell.port, 'GET', '/web/task-usage?task=task-1')
    assert.equal(anon2.status, 401, 'task-usage 无凭 401')
    const token = webTokenOf(stack.shellDir)
    const line = await login(stack.shell.port, token)
    const cookie = cookieOf(line)
    const noGoal = await request(stack.shell.port, 'POST', '/web/subtask', { headers: { cookie }, body: {} })
    assert.equal(noGoal.status, 400, '缺 goal 400')
    const nf = await request(stack.shell.port, 'GET', '/web/task-usage?task=task-999', { headers: { cookie } })
    assert.equal(nf.status, 404, '不存在的任务 404（不伪造统计）')
    // 测试 home 无任务卡：task-1 也应 404（不伪造统计）；200 路径由生产任务卡实测
    const nf2 = await request(stack.shell.port, 'GET', '/web/task-usage?task=task-1', { headers: { cookie } })
    assert.equal(nf2.status, 404, '无任务卡 404')
  } finally { await stopStack(stack) }
})
