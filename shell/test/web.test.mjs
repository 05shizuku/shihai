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
import { existsSync, mkdirSync, readFileSync, rmSync, appendFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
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

/* ---------------- ⑩ 页面钉：模型密钥折叠面板（password 输入 + autocomplete=off + 不回显） ---------------- */

test('模型密钥区页面钉：折叠面板 + 每通道一行 + password 输入 + autocomplete=off + 保存打 POST /web/credentials', () => {
  const shellRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
  const html = readFileSync(join(shellRoot, 'web', 'index.html'), 'utf8')
  assert.match(html, /<details id="keys">/, '折叠面板（details/summary，不占对话面）')
  assert.match(html, /模型密钥/, '面板名 = 维护者点名的「配置 key 的地方」')
  assert.match(html, /credentials\.json/, '面板说明点了落点文件（写面不神秘）')
  assert.match(html, /input\.type = 'password'/, '输入框 password 型（值不进明面）')
  assert.match(html, /input\.setAttribute\('autocomplete', 'off'\)/, '密钥输入框 autocomplete=off')
  assert.match(html, /fetch\('\/web\/credentials'/, '保存走 POST /web/credentials')
  assert.match(html, /method: 'POST'/)
  assert.match(html, /已保存（热生效）/, '回执如实说热生效')
  assert.match(html, /已保存（重启壳生效）/, '备路文案也在（服务端说重启才照重启说——不撒谎的通道）')
  assert.doesNotMatch(html, /TEST_KEY|TEST_TOKEN/, '页面源码零真值（隐私随仓公开）')
  // 仍然零依赖（本增量不得引入外链/构建）
  assert.doesNotMatch(html, /<script\s+src=/i)
  assert.doesNotMatch(html, /<link\s/i)
})
