/**
 * shell/test/ui-workspace.test.mjs —— v3.0 工作室前端钉（2026-12-07，Amikar-功能界面整体重设计-v3.0）：
 *   维护者交付的界面整体重设计（三区工作室：左路径导航 248 / 中工作画布弹性 / 右上下文检查器 306）。
 *   旧 DOM 结构钉已在 web.test.mjs 退役（[已退役 2026-12-07] 注记处）——本文件是它们的行为语义继承者：
 *   · 三区与 18 入口导航钉（进入/行动/记忆与自我/系统 四组，data-page 值域冻结）；
 *   · 红线语义在新 DOM 里逐条在场：团队空间零 DSH 写、用量诚实（近似区间/无 taskId 不分摊）、
 *     证据门禁、软删除、密钥不回显、停止等待真话（AbortError → 服务端可能仍在继续）；
 *   · 零依赖零硬编码 URL 零密钥形态（承旧零依赖钉纪律）；
 *   · 端点引用 ⊆ 壳已有路由（页面引用的每个 /web/* 端点必须在 web.mjs 源码中存在——防「设计稿写了壳没接」）；
 *   · 内联 JS 语法钉（node --check 抽出 script 块实检）；
 *   · 页面托管钉：GET /web?token= → 200 + cookie + 新品牌在场（继承 web.test 页面托管钉语义）。
 * 一切断言针对静态文件与壳源码（不碰真账/生产服务）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const here = dirname(fileURLToPath(import.meta.url))
const htmlPath = join(here, '..', 'web', 'index.html')
const webMjsPath = join(here, '..', 'web.mjs')
const html = readFileSync(htmlPath, 'utf8')

/* ---------------- ① 三区工作室与 18 入口导航 ---------------- */

test('v3.0 三区工作室钉：topbar 全局搜索 + 左导航 18 入口（四组冻结值域）+ 右检查器 + 模态/吐司/图片域在场', () => {
  assert.match(html, /AMIKAR/, '品牌在场')
  assert.match(html, /PERSONAL INTELLIGENCE/, '副标在场')
  assert.ok(html.includes('id="globalSearch"'), '全局搜索（Ctrl K）在场')
  assert.match(html, /Ctrl K/, '快捷键提示在场')
  // 四组冻结值域：进入/行动/记忆与自我/系统——18 入口
  assert.match(html, /NAV_GROUPS=\[\['进入',\['home','chat','books'\]\]/, '进入组：今天/对话/会话档案')
  assert.match(html, /\['行动',\['inbox','tasks','subtasks','team','activity'\]\]/, '行动组：待处理/任务板/委派执行/团队空间/运行轨迹')
  assert.match(html, /\['记忆与自我',\['recall','memory','star','body','proactive','rules'\]\]/, '记忆与自我组：检索/核心记忆/星图/身体/主动观察/回答规则')
  assert.match(html, /\['系统',\['runtime','channels','usage','settings'\]\]/, '系统组：运行健康/模型通道/资源用量/执行设置')
  // 右检查器 + 模态 + 吐司 + 隐藏图片域
  assert.ok(html.includes('id="rightContent"'), '右检查器容器在场')
  assert.match(html, /右侧内容随当前页面与所选对象变化/, '检查器随对象变化说明在场')
  assert.ok(html.includes('id="modalBackdrop"'), '模态层在场（短流程承接）')
  assert.ok(html.includes('id="toast"'), '吐司在场')
  assert.match(html, /<input type="file" id="photoFile" accept="image\/png,image\/jpeg,image\/gif,image\/webp" hidden>/, '图片域隐藏（发图入口）')
})

/* ---------------- ② 红线语义在新 DOM 逐条在场 ---------------- */

test('红线语义钉：团队零 DSH 写 + 用量诚实（近似/无 taskId 不分摊）+ 证据门禁 + 软删除 + 密钥不回显 + 停止等待真话', () => {
  const webMjs = readFileSync(webMjsPath, 'utf8')
  // 团队空间零 DSH 写：全页面不出现 DSH team 写动作痕迹
  assert.doesNotMatch(html, /spawn_teammate/, '无 DSH spawn 痕迹')
  assert.doesNotMatch(html, /\/web\/team\/(update|create|delete|claim)/, '无 DSH team 写端点引用')
  // 用量诚实：区间近似 + 无 taskId 不分摊声明
  assert.match(html, /近似/, '任务区间消耗声明「近似」在场')
  assert.match(html, /taskId/, 'taskId 缺口声明在场（无 taskId 不做任务级分摊）')
  // 证据门禁 + 软删除 + 导出（会话/册操作语义）
  assert.ok((html.match(/证据/g) || []).length >= 5, '证据门禁语义多处在场（任务检查器）')
  assert.match(html, /软删除/, '删除表达真实后果（软删除）')
  assert.match(html, /\/web\/export/, '导出端点在场')
  // 停止等待真话（AbortError → 服务端可能仍在继续，不承诺中止计算）
  assert.match(html, /AbortError/, '停止等待的 AbortError 处理在场')
  assert.match(html, /服务端任务可能仍在继续/, '不承诺中止服务端计算的真话在场')
  // 密钥不回显
  assert.ok((html.match(/不会回显/g) || []).length >= 2, '密钥不回显语义多处在场')
  // 会话档案：模型偏好留空跟随全局
  assert.match(html, /\/web\/books\/model/, '本册模型偏好端点在场')
  assert.match(html, /\/web\/books\/access/, '本册接入范围端点在场')
  // 多智能体工作台：批次/角色/审批由识海协作引擎提供，DSH team 投影仍只读。
  assert.match(html, /多智能体协作工作台/, '协作工作台标题在场')
  assert.match(html, /collabForm/, '有真实任务创建表单')
  assert.match(html, /collab-heal/, '自愈需要显式操作触发')
  assert.match(html, /AGENT COLLABORATION/, '协作工作台视图在场')
  assert.match(html, /\/web\/collaborations/, '批次真实读取端点在场')
  assert.match(webMjs, /\/web\/collaboration\/heal/, '自愈真实服务端端点在场')
  // 委派执行：派发成功只表示进入后台（不伪造完成）
  assert.match(html, /\/web\/subtask'/, '网页派活端点在场')
  assert.match(html, /\/web\/subtasks/, '子任务持久化视图端点在场')
  assert.match(html, /\/web\/task-usage/, '任务区间用量端点在场')
})

/* ---------------- ③ 零依赖零硬编码 URL 零密钥形态（承旧零依赖钉纪律） ---------------- */

test('零依赖钉：无外链 script/link + 零硬编码 URL + 零密钥形态 + 零测试真值', () => {
  assert.doesNotMatch(html, /<script\s+src=/i, '无外链脚本（零依赖）')
  assert.doesNotMatch(html, /<link\s[^>]*href="(https?:|\/\/)/i, '无外链样式（本地 design-system.css 不算外链）')
  assert.doesNotMatch(html, /https?:\/\//, '零硬编码 URL（数据面地址全部来自响应）')
  assert.doesNotMatch(html, /sk-[a-zA-Z0-9]{8,}/, '零密钥形态')
  assert.doesNotMatch(html, /TEST_KEY|TEST_TOKEN|TEST_SVC_TOKEN/, '页面源码零测试真值')
})

/* ---------------- ④ 端点引用 ⊆ 壳已有路由（防「设计稿写了壳没接」） ---------------- */

test('端点引用钉：页面引用的 /web/* 与 /chat 端点必须在 web.mjs 源码中存在', () => {
  const webMjs = readFileSync(webMjsPath, 'utf8')
  const refs = [...new Set([...html.matchAll(/\/(?:web\/[a-z0-9/_-]+|chat\b)/g)].map((m) => m[0].replace(/\?+$/, '')))]
  assert.ok(refs.length >= 12, '页面引用的端点数合理（实测 ' + refs.length + '）')
  for (const ep of refs) {
    const base = ep.split('?')[0]
    if (webMjs.includes(base)) continue
    // 族内子路由兜底：/web/channels/test 之类按两级前缀查（web.mjs 用族前缀挂载）
    const parts = base.split('/')
    let found = false
    for (let cut = parts.length - 1; cut >= 3 && !found; cut--) {
      const prefix = parts.slice(0, cut).join('/')
      if (prefix.length > 6 && webMjs.includes(prefix)) found = true
    }
    assert.ok(found, '端点在壳路由存在（含族前缀）：' + base)
  }
  // 关键新面必引：今天的工作流三件（派活/区间用量/子任务持久化）
  for (const must of ['/web/subtask', '/web/subtasks', '/web/task-usage', '/web/family', '/web/usage']) {
    assert.ok(refs.some((r) => r === must), '关键端点被页面引用：' + must)
  }
})

/* ---------------- ⑤ 内联 JS 语法钉（抽出 script 块 node --check 实检） ---------------- */

test('内联 JS 语法钉：script 块抽出后 node --check 零错', () => {
  const s = html.indexOf('<script')
  const e = html.indexOf('</script>', s)
  assert.ok(s >= 0 && e > s, '唯一内联 script 块在场')
  const body = html.slice(s + 8, e)
  assert.ok(body.length > 50_000, '运行时体量在场（SPA 逻辑 ' + Math.round(body.length / 1024) + 'KB）')
  const dir = mkdtempSync(join(tmpdir(), 'uiws-'))
  const f = join(dir, 'inline.mjs')
  writeFileSync(f, "'use strict';\n" + body)
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

/* ---------------- ⑥ 页面托管钉（GET /web?token= → 200 + 新品牌 + cookie） ---------------- */

test('页面托管钉：GET /web?token= 200 且服务 v3.0 新页（新品牌 + 三区 + cookie 派发 + 错 token 401）', async () => {
  const { startShell } = await import('../server.mjs')
  const { tempHome, testShellConfig, writeServiceToken, cleanup } = await import('./helpers.mjs')
  const { atomicWriteJson } = await import('../../dsh-remember/lib/store.js')
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  atomicWriteJson(join(shellDir, 'config.json'), { v: 1, ...testShellConfig({}) }, 0o600)
  // 凭证 fail-closed：没有 credentials.json 壳不启动（startShellOnly 同款夹具）
  atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: { 'deepseek-account': { token: 'TEST_TOKEN_E2E' } } }, 0o600)
  const shell = await startShell({ home, port: 0, echo: false })
  try {
    const token = JSON.parse(readFileSync(join(shellDir, 'web-token.json'), 'utf8')).token
    const res = await fetch('http://127.0.0.1:' + shell.port + '/web?token=' + token)
    assert.equal(res.status, 200)
    const body = await res.text()
    assert.match(body, /AMIKAR/, 'v3.0 品牌在场（服务的是新页）')
    assert.match(body, /id="rightContent"/, '右检查器在场')
    assert.match(body, /NAV_GROUPS/, '18 入口导航在场')
    const setCookie = res.headers.get('set-cookie') || ''
    assert.match(setCookie, /shihai_shell_token=/, 'cookie 派发（会话凭据）')
    const bad = await fetch('http://127.0.0.1:' + shell.port + '/web?token=wrong')
    assert.equal(bad.status, 401, '错 token 401 真话页')
  } finally {
    if (shell) await shell.close() // 先关服务（进程退出依赖）
    try { rmSync(home, { recursive: true, force: true }) } catch { /* Windows 句柄延迟尽力清 */ }
  }
})
