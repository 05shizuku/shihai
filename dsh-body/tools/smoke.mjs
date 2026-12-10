/**
 * 冒烟：不依赖宿主，用一个假 ctx / 假 agent 把 apply() 真跑一遍。
 *   node tools/smoke.mjs
 * 验三件事：注入文本无阿拉伯数字；心跳把 state.json / status.json 写出来；
 * 到饭点且饭钱够 → 饥饿真的降下来。
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dataDir = join(tmpdir(), 'dsh-body-smoke')
rmSync(dataDir, { recursive: true, force: true })
mkdirSync(dataDir, { recursive: true })

const balanceFile = join(dataDir, 'usage.json')
writeFileSync(balanceFile, JSON.stringify({ lastBalance: 6.5 }), 'utf8')

const now = new Date()
const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

const sections = []
const effects = []
const handlers = {}
const routes = []
const ctx = {
  logger: { info: (m) => console.log('  log>', m) },
  effect(fn, label) {
    const disposer = fn()
    effects.push([label, disposer])
    return () => disposer?.()
  },
  on(event, fn) {
    handlers[event] = fn
    return () => delete handlers[event]
  },
  // 假宿主：webServer 收路由，connection 一律放行
  get(key) {
    if (key === 'webServer') {
      return {
        register(ex) {
          routes.push(ex)
          return () => {}
        },
      }
    }
    if (key === 'connection') return { requestRejection: () => null }
    return null
  },
}

process.env.DSH_HOME = dataDir
const mod = await import('../index.js')
const agent = {
  session: { header: { id: 'session-smoke', cwd: join(dataDir, 'home') } },
  ctx: {
    systemPrompt: {
      section(s) {
        sections.push(s)
        return () => sections.pop()
      },
    },
    effect(fn) {
      effects.push(['agent', fn()])
    },
  },
}

const dispose = mod.apply(ctx, {
  dataDir,
  balanceFile,
  stateFile: join(dataDir, 'state.json'),
  moodFile: join(dataDir, 'mood-events.jsonl'),
  fishHome: join(dataDir, 'fish-home'),
  targetRoot: join(dataDir, 'home'),
  meals: [{ id: 'smoke', label: '试饭', at: hhmm, windowMinutes: 90 }],
})

handlers['agent/created']?.({ agent })
if (!sections.length) throw new Error('没挂上身体段')
const text = sections[0].text()
console.log('--- 注入文本 ---\n' + text + '\n---')
if (/[0-9]/.test(text)) throw new Error('注入文本里出现了阿拉伯数字')
if (!text.includes('<dsh-body>')) throw new Error('缺少包裹标签')

const st = JSON.parse(readFileSync(join(dataDir, 'state.json'), 'utf8'))
const status = JSON.parse(readFileSync(join(dataDir, 'status.json'), 'utf8'))
console.log('state:', { hunger: st.hunger, energy: st.energy, mood: st.mood, lastMeal: st.lastMeal?.label })
console.log('status.balance:', status.balance)
if (st.lastMeal?.label !== '试饭') throw new Error('到饭点没吃上')
if (!(st.hunger < 25)) throw new Error(`吃了饭饥饿没降：${st.hunger}`)
if (status.balance !== 6.5) throw new Error('饭钱没读到')

// ---- 快层：秒级的事要真的写下来，还要有【刚刚】那一段 ----
const eventsFile = join(dataDir, 'body-events.jsonl')
const rawEvents = readFileSync(eventsFile, 'utf8')
const events = rawEvents.split('\n').filter(Boolean).map((l) => JSON.parse(l))
console.log('--- 快层事件 ---\n' + rawEvents.trim() + '\n---')
if (!events.length) throw new Error('心跳跑过一轮，事件流却是空的')
if (!events.some((e) => e.kind === 'meal')) throw new Error('吃了饭却没记成快层事件')
for (const e of events) {
  if (e.source !== 'dsh-body') throw new Error(`事件来源不对：${e.source}`)
  if (e.at <= 0 || !e.text) throw new Error(`事件不完整：${JSON.stringify(e)}`)
}
const fastSection = sections.find((s) => s.name === 'dsh-body:fast')
if (!fastSection) throw new Error(`【刚刚】段没挂上：${sections.map((s) => s.name).join(',')}`)
if (fastSection.order !== 8750) throw new Error(`【刚刚】段顺序不对：${fastSection.order}`)
const fastText = fastSection.text()
console.log('--- 【刚刚】 ---\n' + fastText + '\n---')
if (!fastText.startsWith('【刚刚】')) throw new Error(`【刚刚】段抬头不对：${fastText}`)
if (/[0-9]/.test(fastText)) throw new Error('【刚刚】段里出现了阿拉伯数字')
if (!fastText.includes('试饭')) throw new Error('【刚刚】段里没有刚才那顿饭')

const st2 = JSON.parse(readFileSync(join(dataDir, 'state.json'), 'utf8'))
if ('mealsToday' in st2 && st2.mealsToday.length !== 1) throw new Error('同一天重复吃了同一顿')

// ---- 设置页那两条接口 ----
function fakeRes() {
  return {
    writableEnded: false,
    writeHead(code) {
      this.status = code
    },
    end(body) {
      this.body = body
      this.writableEnded = true
    },
  }
}

function fakeReq(method, body) {
  const listeners = {}
  const req = {
    method,
    on(ev, fn) {
      ;(listeners[ev] ||= []).push(fn)
      return req
    },
    destroy() {},
  }
  queueMicrotask(() => {
    if (body != null) for (const fn of listeners.data ?? []) fn(Buffer.from(body, 'utf8'))
    for (const fn of listeners.end ?? []) fn()
  })
  return req
}

const statusRoute = routes.find((r) => r.path === '/dsh-body/status')
const configRoute = routes.find((r) => r.path === '/dsh-body/config')
if (!statusRoute || !configRoute) throw new Error(`设置页接口没挂上：${routes.map((r) => r.path).join(',') || '(空)'}`)

const sres = fakeRes()
await statusRoute.handler(fakeReq('GET'), sres)
if (sres.status !== 200) throw new Error(`/status 返回 ${sres.status}：${sres.body}`)
const snapshot = JSON.parse(sres.body)
console.log('status:', {
  version: snapshot.plugin.version,
  renderCount: snapshot.injection.renderCount,
  sessions: snapshot.injection.sessions.length,
  hunger: snapshot.readings.hunger,
  tier: snapshot.readings.tier.label,
})
if (snapshot.plugin.name !== 'dsh-body') throw new Error('状态里插件名不对')
if (!(snapshot.injection.renderCount >= 1)) throw new Error('状态里没有注入次数')
if (!snapshot.injection.sessions.length) throw new Error('状态里没有挂着的会话')
if (!snapshot.config.effective?.meals?.length) throw new Error('状态里没有生效配置')
if (!snapshot.logs?.length) throw new Error('状态里没有日志尾巴')
// 快层在状态里也要看得见
if (!snapshot.fast || typeof snapshot.fast !== 'object') throw new Error('状态里没有 fast 块')
if (typeof snapshot.fast.events !== 'number' || snapshot.fast.events < 1) {
  throw new Error(`状态里的事件条数不对：${snapshot.fast.events}`)
}
if (snapshot.fast.sectionOrder !== 8750) throw new Error(`状态里的段顺序不对：${snapshot.fast.sectionOrder}`)
if (snapshot.fast.eventsFile !== eventsFile) throw new Error('状态里的事件文件路径不对')
if (snapshot.paths.eventsFile !== eventsFile) throw new Error('paths 里没有事件文件')

// ---- 隔离工作区：denyRoots 拦、allowRoots 放、名单替换 targetRoot ----
function fakeAgent(id, cwd) {
  return {
    session: { header: { id, cwd } },
    ctx: {
      systemPrompt: { section(s) { sections.push(s); return () => sections.pop() } },
      effect(fn) { effects.push(['agent', fn()]) },
    },
  }
}
const baseSections = sections.length

// denyRoots 命中：一切放行都不算数，段不挂
const d1 = fakeRes()
await configRoute.handler(fakeReq('POST', JSON.stringify({ denyRoots: [join(dataDir, 'home')] })), d1)
if (d1.status !== 200) throw new Error(`denyRoots 写入被拒：${d1.status} ${d1.body}`)
handlers['agent/created']?.({ agent: fakeAgent('session-smoke-deny', join(dataDir, 'home')) })
if (sections.length !== baseSections) throw new Error('denyRoots 命中的会话不该挂身体段')

// allowRoots 放行：名单里的 cwd 照样挂
const d2 = fakeRes()
await configRoute.handler(fakeReq('POST', JSON.stringify({ denyRoots: [], allowRoots: [join(dataDir, 'home')] })), d2)
if (d2.status !== 200) throw new Error(`allowRoots 写入被拒：${d2.status} ${d2.body}`)
const effectsBeforeAllow = effects.filter(([label]) => label === 'agent').length
handlers['agent/created']?.({ agent: fakeAgent('session-smoke-allow', join(dataDir, 'home')) })
// 挂载会同时挂 body 和【刚刚】两段
if (sections.length !== baseSections + 2) throw new Error('allowRoots 命中的会话应该挂上身体段')
// R3A-008 回归钉：挂载必须完整走完到 effect 注册——anonAttachKeys 漏声明时段挂了但 effect 没注册上（ReferenceError 被谎报成「挂载失败」）
if (effects.filter(([label]) => label === 'agent').length !== effectsBeforeAllow + 1) throw new Error('挂载没走到 effect 注册（R3A-008 回归）')

// 名单替换：allowRoots 填了别的目录，targetRoot 不再兼职放行
const d3 = fakeRes()
await configRoute.handler(fakeReq('POST', JSON.stringify({ allowRoots: [join(dataDir, 'other')] })), d3)
if (d3.status !== 200) throw new Error(`allowRoots 替换写入被拒：${d3.status} ${d3.body}`)
handlers['agent/created']?.({ agent: fakeAgent('session-smoke-outside', join(dataDir, 'home')) })
if (sections.length !== baseSections + 2) throw new Error('allowRoots 没命中时不该挂（targetRoot 不再兼职）')
// 还原成跟启动时一样宽，别影响后面的断言
const d4 = fakeRes()
await configRoute.handler(fakeReq('POST', JSON.stringify({ allowRoots: [] })), d4)
if (d4.status !== 200) throw new Error(`allowRoots 清空被拒：${d4.status} ${d4.body}`)

// 状态里要露得出这两份名单
const sres2 = fakeRes()
await statusRoute.handler(fakeReq('GET'), sres2)
const snapshot2 = JSON.parse(sres2.body)
if (!Array.isArray(snapshot2.injection.allowRoots) || !Array.isArray(snapshot2.injection.denyRoots)) {
  throw new Error('状态里没有 allowRoots/denyRoots')
}
// 工作区清单（设置页勾选隔离用）：读不到注册表也得是个数组
if (!Array.isArray(snapshot2.workspaces)) throw new Error('状态里没有 workspaces 清单')

const cres = fakeRes()
await configRoute.handler(fakeReq('POST', JSON.stringify({ sleep: { start: '23:30' }, maxCatchUpHours: 6 })), cres)
if (cres.status !== 200) throw new Error(`/config POST 返回 ${cres.status}：${cres.body}`)
const saved = JSON.parse(readFileSync(join(dataDir, 'config.json'), 'utf8'))
if (saved.sleep?.start !== '23:30') throw new Error(`配置没写进 config.json：${JSON.stringify(saved)}`)
if (saved.maxCatchUpHours !== 6) throw new Error('标量没写进 config.json')
console.log('config 写入:', saved)

const bad = fakeRes()
await configRoute.handler(fakeReq('POST', JSON.stringify({ sleep: { start: '99:99' } })), bad)
if (bad.status !== 400) throw new Error(`坏配置应该被拒，结果 ${bad.status}`)

dispose?.()

// ---- 身体 v2 部署日冒烟：cfg.v2.enabled 翻牌 → 核接线端到端（设计稿 §11 部署日接线批）----
// 验四件事：state 一次性迁移成 v2 形状（v:2）；五驱力落盘；饭点 meal 事件进核后
// 状态生长句/事件句真写进 body-events（kind='meal'）；身体段照挂且零阿拉伯数字。
{
  const v2Dir = join(tmpdir(), 'dsh-body-smoke-v2')
  rmSync(v2Dir, { recursive: true, force: true })
  mkdirSync(v2Dir, { recursive: true })
  const v2Balance = join(v2Dir, 'usage.json')
  writeFileSync(v2Balance, JSON.stringify({ lastBalance: 6.5 }), 'utf8')
  const v2Sections = []
  const v2Routes = []
  const ctx2 = {
    logger: { info: (m) => console.log('  v2 log>', m) },
    effect(fn, label) {
      const disposer = fn()
      return () => disposer?.()
    },
    on(event, fn) {
      handlers[event] = fn
      return () => delete handlers[event]
    },
    get(key) {
      if (key === 'webServer') {
        return { register(ex) { v2Routes.push(ex); return () => {} } }
      }
      if (key === 'connection') return { requestRejection: () => null }
      return null
    },
  }
  const dispose2 = mod.apply(ctx2, {
    dataDir: v2Dir,
    balanceFile: v2Balance,
    stateFile: join(v2Dir, 'state.json'),
    moodFile: join(v2Dir, 'mood-events.jsonl'),
    fishHome: join(v2Dir, 'fish-home'),
    targetRoot: join(v2Dir, 'home'),
    meals: [{ id: 'smoke', label: '试饭', at: hhmm, windowMinutes: 90 }],
    v2: { enabled: true },
  })
  handlers['agent/created']?.({
    agent: {
      session: { header: { id: 'session-smoke-v2', cwd: join(v2Dir, 'home') } },
      ctx: {
        systemPrompt: { section(s) { v2Sections.push(s); return () => v2Sections.pop() } },
        effect(fn) {},
      },
    },
  })
  const stV2 = JSON.parse(readFileSync(join(v2Dir, 'state.json'), 'utf8'))
  console.log('--- v2 state ---', {
    v: stV2.v,
    hunger: stV2.hunger,
    energy: stV2.energy,
    mood: stV2.mood,
    lastMeal: stV2.lastMeal?.label,
  })
  if (Number(stV2.v) !== 2) throw new Error(`v2 翻牌后 state 不是 v2 形状：v=${stV2.v}`)
  for (const k of ['hunger', 'energy', 'mood', 'anger', 'sadness']) {
    if (!Number.isFinite(stV2[k])) throw new Error(`v2 state 缺五驱力字段：${k}`)
  }
  const v2EventsFile = join(v2Dir, 'body-events.jsonl')
  const v2Events = readFileSync(v2EventsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  console.log('--- v2 快层事件 ---\n' + v2EventsFile.replace(/^/, '').length + ' 行\n' + v2Events.map((e) => `${e.kind} · ${e.text}`).join('\n'))
  if (!v2Events.length) throw new Error('v2 路径首拍事件流为空')
  if (!v2Events.some((e) => e.kind === 'meal')) throw new Error('v2 路径到饭点没记 meal 句')
  for (const e of v2Events) {
    if (/[0-9]/.test(String(e.text ?? ''))) throw new Error(`v2 事件句出现阿拉伯数字：${e.text}`)
    if (e.source !== 'dsh-body') throw new Error(`v2 事件来源不对：${e.source}`)
  }
  const v2Text = v2Sections[0]?.text?.() ?? ''
  if (!v2Text.includes('<dsh-body>')) throw new Error('v2 路径身体段没挂上')
  if (/[0-9]/.test(v2Text)) throw new Error('v2 注入文本里出现了阿拉伯数字')
  // ---- v2 配置 PATCH 面：设置页改 v2 参数 → 深合并落盘 → /status 吐核内生效参数 ----
  const v2ConfigRoute = v2Routes.find((r) => r.path === '/dsh-body/config')
  const v2StatusRoute = v2Routes.find((r) => r.path === '/dsh-body/status')
  if (!v2ConfigRoute || !v2StatusRoute) throw new Error(`v2 设置页接口没挂上：${v2Routes.map((r) => r.path).join(',') || '(空)'}`)
  function v2Res() {
    return { writeHead(code) { this.status = code }, end(body) { this.body = body; return body } }
  }
  function v2Req(method, body) {
    const listeners = {}
    const req = { method, on(ev, fn) { (listeners[ev] ||= []).push(fn); return req }, destroy() {} }
    queueMicrotask(() => {
      if (body != null) for (const fn of listeners.data ?? []) fn(Buffer.from(body, 'utf8'))
      for (const fn of listeners.end ?? []) fn()
    })
    return req
  }
  const patchRes = v2Res()
  await v2ConfigRoute.handler(v2Req('POST', JSON.stringify({ v2: { hunger: { theta: '0.9', sigma: '' }, mood: { kappa: 0.2 }, foo: { bar: 1 } } })), patchRes)
  const patchOut = JSON.parse(patchRes.body ?? '{}')
  if (patchRes.status !== 400) throw new Error(`v2 PATCH 有拒绝键应整体 400，结果 ${patchRes.status}`)
  const v2Accepted = (patchOut.accepted ?? []).filter((k) => String(k).startsWith('v2.'))
  const v2RejectedKeys = (patchOut.rejected ?? []).map((x) => x.key)
  if (!v2Accepted.includes('v2.hunger.theta') || !v2Accepted.includes('v2.mood.kappa')) throw new Error(`合法 v2 键没收下：${v2Accepted.join(',')}`)
  if (!v2RejectedKeys.includes('v2.hunger.sigma') || !v2RejectedKeys.includes('v2.foo.bar')) throw new Error(`坏键没拒：${v2RejectedKeys.join(',')}`)
  const cleanPatchRes = v2Res()
  await v2ConfigRoute.handler(v2Req('POST', JSON.stringify({ v2: { hunger: { theta: '0.9' } } })), cleanPatchRes)
  if (cleanPatchRes.status !== 200) throw new Error(`干净 v2 PATCH 应 200，结果 ${cleanPatchRes.status}：${cleanPatchRes.body}`)
  const savedCfg = JSON.parse(readFileSync(join(v2Dir, 'config.json'), 'utf8'))
  if (savedCfg.v2?.hunger?.theta !== 0.9) throw new Error(`v2 参数没写进 config.json：${JSON.stringify(savedCfg.v2 ?? {})}`)
  if (savedCfg.v2?.mood?.kappa !== undefined) throw new Error('没改过的键不该落盘（只发改动面）')
  const stRes = v2Res()
  await v2StatusRoute.handler(v2Req('GET'), stRes)
  const stOut = JSON.parse(stRes.body ?? '{}')
  const v2Eff = stOut.config?.v2 ?? {}
  if (v2Eff.hunger?.theta !== 0.9) throw new Error('/status 没吐核内生效参数面（config.v2）')
  if (v2Eff.hunger?.sigma === undefined) throw new Error('/status 的参数面不完整（缺 DEFAULTS_V2 默认）')
  if (v2Eff.enabled !== true) throw new Error('/status 参数面没带 v2 开关')
  console.log('v2 配置面：PATCH 深合并 ✓ / 只发改动键 ✓ / status 吐生效参数 ✓')
  dispose2?.()
  rmSync(v2Dir, { recursive: true, force: true })
}

console.log('OK：注入、落盘、吃饭、设置页接口、v2 接线端到端都正常')
rmSync(dataDir, { recursive: true, force: true })
