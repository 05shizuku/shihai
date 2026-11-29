// 设置槽干跑渲染器（2026-11-29 立账）：假 React 钩子 + 元素树遍历——
// 把 client.js 的 HubSection/RememberSection 三遍渲染（首屏 → 数据到位 → 交互后重渲染）
// mechanically 跑一遍，抓「钩子数不匹配」与渲染期 ReferenceError/TypeError。
// 起因：2026-11-29 星图重设计把钩子挂在早退分支之后/组件以函数直调带钩子，
// 真机空白页两次——「修复不配钉 = 没修」的 UI 版：改设置页必须先跑这把尺。
//   node tools/dryrun-client.mjs
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT = join(HERE, '..', 'client.js')

// ---- 假 React：createElement 记树；钩子按「组件实例键 + 序号」存取 ----
const store = new Map() // key → states[]
let cur = null
let instanceSeq = 0

const FakeReact = {
  createElement(type, props, ...kids) {
    return { __el: true, type, props: props || {}, kids }
  },
  useState(init) {
    const c = cur
    const i = c.idx++
    if (!(i in c.states)) c.states[i] = typeof init === 'function' ? init() : init
    const set = (nv) => { c.states[i] = typeof nv === 'function' ? nv(c.states[i]) : nv }
    return [c.states[i], set]
  },
  useRef(init) {
    const c = cur
    const i = c.idx++
    if (!(i in c.states)) c.states[i] = { current: init }
    return c.states[i]
  },
  useCallback(fn) {
    const c = cur
    const i = c.idx++
    if (!(i in c.states)) c.states[i] = fn
    return c.states[i]
  },
  useEffect(fn, deps) {
    const c = cur
    const i = c.idx++
    if (!(i in c.states)) c.states[i] = { fn, deps }
    // 干跑不执行 effect（fetch/定时器不真跑）
  },
}

const fakeRequire = (name) => {
  if (name === 'react') return FakeReact
  throw new Error(`dry-run 不认识的 require：${name}`)
}

// ---- 组件渲染（带钩子作用域与键）----
function renderComp(fn, props, key) {
  if (!store.has(key)) store.set(key, [])
  const prev = cur
  cur = { key, idx: 0, states: store.get(key) }
  let out = null
  let renderErr = null
  try {
    out = fn(props)
  } catch (err) {
    renderErr = String((err && err.stack) || err)
  }
  const used = cur.idx
  cur = prev
  return { out, used, renderErr, key }
}

// ---- 元素树遍历：函数组件递归渲染，深度限 12 ----
function walk(el, depth, path, report) {
  if (depth > 12 || el == null) return
  if (Array.isArray(el)) { el.forEach((x, i) => walk(x, depth, `${path}[${i}]`, report)); return }
  if (typeof el !== 'object' || !el.__el) return
  const { type, props, kids } = el
  if (typeof type === 'function') {
    const r = renderComp(type, props, `${type.name}#${(instanceSeq += 1)}`)
    if (r.renderErr) report.crashes.push({ path: `${path} → ${type.name}`, err: r.renderErr })
    walk(r.out, depth + 1, `${path} → ${type.name}()`, report)
    return
  }
  const kidsFlat = Array.isArray(kids) ? kids.flat(9) : [kids]
  for (const k of kidsFlat) walk(k, depth + 1, path, report)
}

// ---- 元素树摊平成文本（R2（R1D-04）锚点断言用；叶子只认 kids 里的字符串/数字）----
function flatText(el, out = []) {
  if (el == null) return out.join('')
  if (Array.isArray(el)) { el.forEach((x) => flatText(x, out)); return out.join('') }
  if (typeof el !== 'object' || !el.__el) {
    if (typeof el === 'string' || typeof el === 'number') out.push(String(el))
    return out.join('')
  }
  for (const k of el.kids ?? []) flatText(k, out)
  return out.join('')
}

// ---- 装载 client.js：假 window + 假 module loader ----
let loaded = null
const windowStub = {
  __ModuleLoader__: {
    load(def) {
      const module = { exports: {} }
      loaded = def.factory(fakeRequire) || module.exports
      return module.exports
    },
  },
  addEventListener() {},
  dispatchEvent() {},
}
globalThis.window = windowStub
globalThis.CustomEvent = class CustomEvent { constructor(type, opts) { this.type = type; this.detail = opts?.detail } }

const src = readFileSync(CLIENT, 'utf8')
// 用函数包一层执行（模块顶层只有定义与 loader 调用；loaded 由 stub 捕获）
new Function('window', src)(windowStub)
if (!loaded || typeof loaded.HubSection !== 'function') throw new Error('client.js 装载失败或 HubSection 缺失')

const report = { crashes: [], hookCounts: {} }

// ---- 第一遍：首屏（status=null，走「正在读…」早退）----
const r1 = renderComp(loaded.HubSection, {}, 'HubSection')
report.hookCounts['HubSection#pass1'] = r1.used
if (r1.renderErr) report.crashes.push({ path: 'HubSection pass1', err: r1.renderErr })
walk(r1.out, 0, 'HubSection#pass1', report)

// ---- 第二遍：数据到位（status 用 harness 同款形状，走全量渲染）----
const NOW = Date.now()
const fakeStars = []
const kinds = ['fact', 'decision', 'lesson', 'skill', 'open', 'self', 'habit', 'curiosity', 'narration', 'wisdom']
for (let i = 0; i < 42; i++) {
  fakeStars.push({
    id: `r_ui${i}`, kind: kinds[i % kinds.length], weight: 0.25 + (i % 8) * 0.09,
    score: 0.1 + (i % 5) * 0.1, activation: 0.2 + (i % 7) * 0.11,
    at: new Date(NOW - i * 3600e3).toISOString(),
    sealed: i === 9, faded: false, superseded: false, private: i === 7, thought: i % 3 === 0,
  })
}
const fakeStatus = {
  ok: true,
  plugin: { name: 'dsh-remember', version: 'test', startedAt: new Date(NOW - 60000).toISOString(), uptimeMs: 60000, dataDir: 'C:\\test' },
  ledger: { broken: false, backupOk: false },
  injection: { enabled: true, count: 3, lastAt: new Date().toISOString(), lastError: null, selfSection: '', unsettledSection: '', curiositySection: '', habitSection: '', section: '', selfEnabled: true, selfSectionOrder: 8660, unsettledEnabled: true, unsettledSectionOrder: 8665, curiosityEnabled: true, curiositySectionOrder: 8670, habitEnabled: true, habitSectionOrder: 8680, sectionOrder: 8720 },
  summary: { total: 42, alive: 41, sealed: 1, thought: 20, topScore: 0.9, kinds: {} },
  config: { effective: { enabled: true, streamEnabled: true, selfEnabled: true, unsettledEnabled: true, curiosityEnabled: true, habitEnabled: true, recallAudience: 'off', selfSectionOrder: 8660, unsettledSectionOrder: 8665, curiositySectionOrder: 8670, habitSectionOrder: 8680, sectionOrder: 8720 } },
  self: { slots: [{ id: 'r_s1', slot: 'identity', label: '我是谁', text: '测试自我条', weight: 0.8, anchor: false }], seeds: [{ key: 'identity', label: '我是谁' }], unsettled: 0 },
  curiosity: { list: [], active: 0, thinking: 0, answered: 0, total: 0, limit: 3 },
  habits: { fast: [], candidates: [], limit: 3 },
  fast: { enabled: true, recent: [{ id: 'f_1', kind: 'meal', text: '吃了一口', at: new Date().toISOString(), when: '刚刚', weighed: false }], total: 1, pending: 1, copied: 1, source: '' },
  intent: { enabled: true, recent: [{ id: 'i_1', kind: 'ask', intensity: 2, text: '测试来话', at: new Date().toISOString(), when: '刚刚' }], total: 1, copied: 1, source: '', byKind: { ask: 1 }, avgIntensity: 2 },
  emotion: { enabled: true, dominant: 'warm', label: '被暖到', level: 0.2, levels: { warm: 0.2 }, total: 3, events: 3, tunes: 0, note: '', recent: [{ id: 'e_1', emotion: 'warm', text: '被夸了', at: new Date().toISOString(), when: '刚刚', weighed: false, delta: 0.2, intensity: 2, source: 'recall', ref: 'r_ui0' }] },
  wake: { enabled: true, sessionId: '', cooldownMinutes: 30, beats: 5, kinds: ['threshold', 'missed'] },
  narration: { count: 1, latest: { id: 'n_1', at: NOW - 7200e3 } },
  wisdom: { count: 1, latest: { id: 'w_1', seedId: 'r_ui0', at: NOW - 7200e3 } },
  sprout: { today: 1, total: 9 },
  sealed: [{ id: 'r_ui9', text: '被按住的测试条', seal: 'plain', left: '', cond: '' }],
  nodes: fakeStars.slice(0, 8).map((st) => ({ ...st, when: '刚刚', text: '测试条目' + st.id, axes: { weight: 0.4, recency: 0.5, fit: 0.3, repeat: 0.2 } })),
  stars: fakeStars,
  rawLines: 42, logs: ['log line 1', 'log line 2'],
  workspaces: [{ id: 'ws1', path: 'C:\\work', title: '工作区', sessions: 2 }],
  activation: { axes: { weight: 0.45, recency: 0.15, fit: 0.25, repeat: 0.15 } },
}

// 用第一遍留下的 setState 把 status 塞进去——假钩子的 setter 闭包直接改 store。
// 钩子布局（定案 E：RememberSection 以函数直调并入 HubSection，钩子续挂同一作用域；
// 干跑假 React 里 useState/useRef/useCallback/useEffect 都占位）：
//   HubSection 自身：0=res 1=skyOpen 2=flip 3=cfgs 4=open 5=poll 6=loadCfg 7/8=effect
//     9=save 10=flipMaster
//   RememberSection 续挂：11=status 12=error 13=form 14=busy 15=note 16=selectedId
//     17=showPrivate 18=load 19/20=effect 21=save 22=folds 23=toggleFold 24=test
//     25=testBusy 26=runSelfTest
// R2（R1D-04）修钉（2026-11-29）：skyOpen（client.js:1589，插在第 1 位）把旧布局表整体
// 顶后一位——旧注入 10/12 实际命中 flipMaster 与 error 槽：status 恒 null、error 被表单
// 对象污染，内嵌 RememberSection 走「连不上」早退，「数据到位全量渲染」（两次空白页事故
// 那条路径）恰好没被照到，闸假绿（钩子数恒定所以红灯不亮）。修法两半：
//   ① 注入改按现役布局对位（0=三插件 /status 假响应、11=status、13=form），并在 pass2
//     后加锚点机械断言（星图 HUD + 五组 + 顶栏健康行在场、不在早退分支）——布局再漂，
//     早退会被锚点当场抓住，不再依赖钩子数（钩子数对早退不敏感）；
//   ② 布局表注释带 skyOpen 补全，下一个改钩子的人照表对位。
const hubStates = store.get('HubSection')
const hubForm = {
  enabled: true, targetRoot: '', allowRoots: '', denyRoots: '', injectLimit: '3', openLimit: '2',
  maxChars: '900', sectionOrder: '8720', maxTextLength: '2000', recallMaxChars: '8000', recallItemMax: '400',
  selfEnabled: true, selfSectionOrder: '8660', selfMaxChars: '400', unsettledEnabled: true, unsettledSectionOrder: '8665',
  unsettledMaxChars: '240', habitEnabled: true, habitSectionOrder: '8680', habitMaxChars: '320', habitLimit: '3',
  curiosityEnabled: true, curiositySectionOrder: '8670', curiosityMaxChars: '320', curiosityLimit: '3',
  fastEnabled: true, fastSource: '', fastMaxEvents: '500', intentEnabled: true, intentSource: '', intentMaxEvents: '2000',
  emotionEnabled: true, emotionTickMinutes: '1', emotionSectionEnabled: false, emotionSectionOrder: '8710', emotionMaxChars: '200',
  wakeEnabled: true, wakeSessionId: '', wakeCooldownMinutes: '30', streamEnabled: true, streamSectionOrder: '8715',
  streamSectionMaxChars: '360', recallOrigin: true, sproutBodyEnabled: true, sproutBodyMinLevel: '0.5',
  sproutBodyCooldownMinutes: '10', sproutBodyDailyCap: '3', sproutBodyFeelCooldownMinutes: '30',
  sproutBodyDailyTotalCap: '12', narrationEnabled: true, narrationIntervalDays: '7', narrationSectionOrder: '8662',
  narrationSectionMaxChars: '320', recallAudience: 'off', conditionsEnabled: true, debug: false,
}
// R2（R1D-04）：三插件 /status 假响应（HubSection 顶部的三盏灯、桥/身总控块、总开关都吃它）
const hubRes = {
  remember: { j: { ok: true, plugin: { version: 'test' }, summary: { total: 42 }, config: { effective: { enabled: true } } }, diag: 'HTTP 200 application/json 10B 1ms', at: NOW, staleMs: null },
  bridge: { j: { ok: true, plugin: { version: 'test' }, running: true, pendingSize: 0, messageLog: { enabled: false, stats: [] }, config: { effective: { enabled: true } } }, diag: 'HTTP 200 application/json 10B 1ms', at: NOW, staleMs: null },
  body: { j: { ok: true, plugin: { version: 'test' }, heartbeat: { lastError: null, ageMs: 60000, tickMs: 300000 }, readings: { hunger: 42, energy: 80, mood: 10 }, config: { effective: { topUpEnabled: true } } }, diag: 'HTTP 200 application/json 10B 1ms', at: NOW, staleMs: null },
}
hubStates[0] = hubRes
hubStates[11] = fakeStatus
hubStates[13] = hubForm

const r2 = renderComp(loaded.HubSection, {}, 'HubSection')
report.hookCounts['HubSection#pass2'] = r2.used
if (r2.renderErr) report.crashes.push({ path: 'HubSection pass2', err: r2.renderErr })
walk(r2.out, 0, 'HubSection#pass2', report)

// R2（R1D-04）：合并渲染「数据到位全量」的机械锚点——注入错位时内嵌 RememberSection 会
// 静默早退（「正在读…/连不上」），钩子数却恒定、闸照样绿。锚点抓这个：
// 星图 HUD + 五组 + 顶栏健康行必须同时在场，且不在任何早退分支。
const hub2Text = flatText(r2.out)
for (const [name, anchor] of [
  ['星图 HUD 锚（星档案）', '星档案'],
  ['观测台五组锚（组一）', '组一 身心之间'],
  ['顶栏健康行锚', '识海开着，一切正常'],
  ['桥/身总控块锚（饭钱到线自动添饭）', '饭钱到线自动添饭'],
]) {
  if (!hub2Text.includes(anchor)) {
    report.crashes.push({ path: 'HubSection pass2 锚点', err: `合并渲染缺「${name}」——内嵌 RememberSection 早退或数据没喂到（R1D-04 的形状）` })
  }
}
if (hub2Text.includes('正在读') || hub2Text.includes('连不上')) {
  report.crashes.push({ path: 'HubSection pass2 早退', err: '合并渲染落在「正在读…/连不上」早退分支——status/error 槽注入错位（R1D-04 的形状）' })
}

// 第三遍：再来一次（翻折叠等交互后重渲染——钩子序必须恒定）
const r3 = renderComp(loaded.HubSection, {}, 'HubSection')
report.hookCounts['HubSection#pass3'] = r3.used
if (r3.renderErr) report.crashes.push({ path: 'HubSection pass3', err: r3.renderErr })
walk(r3.out, 0, 'HubSection#pass3', report)

// ---- 识海段独立三遍（2026-11-29 补钉）：数据到位的全量渲染路径，独立钩子作用域 ----
// 为什么单独再跑 RememberSection：上面按序号注入受「并入布局」约束（将来再并/拆一次
// 序号就漂），而且直调场景下它崩了会把 HubSection 一起拖崩，path 里看不出是谁。
// RememberSection 是导出——独立 key 渲染，布局漂移弄不瞎这一遍。三遍：早退 → 全量 →
// 重渲染，钩子数必须一致。顺带 walk 全量树，把 ShihaiSky（真元素形态，有自己的钩子
// 作用域）也拉进干跑。
const RS_KEY = 'RememberSection#solo'
const BODY_J = { readings: { hunger: 42, energy: 80, mood: 10 } }
const rp1 = renderComp(loaded.RememberSection, { bodyJ: BODY_J }, RS_KEY)
report.hookCounts['RememberSection#pass1'] = rp1.used
if (rp1.renderErr) report.crashes.push({ path: 'RememberSection pass1（首屏早退）', err: rp1.renderErr })
// 独立作用域布局（0 起）：0=status 1=error 2=form 3=busy 4=note 5=selectedId 6=showPrivate
// 7=load 8/9=effect 10=save 11=folds 12=toggleFold 13=test 14=testBusy 15=runSelfTest。
// R2（R1D-04）修钉：旧版把 form 喂到 12（toggleFold 槽，且当时 form 实际在 2）——form 从来
// 没到过位，solo 的「数据到位全量渲染」也是半照。改喂 0/2 对位。
const rsStates = store.get(RS_KEY)
rsStates[0] = fakeStatus
rsStates[2] = hubForm
const rp2 = renderComp(loaded.RememberSection, { bodyJ: BODY_J }, RS_KEY)
report.hookCounts['RememberSection#pass2'] = rp2.used
if (rp2.renderErr) report.crashes.push({ path: 'RememberSection pass2（数据到位全量）', err: rp2.renderErr })
walk(rp2.out, 0, 'RememberSection#pass2', report)
// R2（R1D-04）：solo 全量渲染同款锚点（独立作用域，早退也抓得住）
const rs2Text = flatText(rp2.out)
if (!rs2Text.includes('组一 身心之间') || !rs2Text.includes('星档案')) {
  report.crashes.push({ path: 'RememberSection pass2 锚点', err: 'solo 全量渲染缺五组/星图锚——早退或数据没喂到（R1D-04 的形状）' })
}
const rp3s = renderComp(loaded.RememberSection, { bodyJ: BODY_J }, RS_KEY)
report.hookCounts['RememberSection#pass3'] = rp3s.used
if (rp3s.renderErr) report.crashes.push({ path: 'RememberSection pass3（重渲染）', err: rp3s.renderErr })
walk(rp3s.out, 0, 'RememberSection#pass3', report)

console.log('钩子数：', JSON.stringify(report.hookCounts))
// 钩子序恒定按组件分组比：HubSection 与 RememberSection 各三遍一组——两组的钩子数
// 本就不同（27 vs 16，R2（R1D-04）按 skyOpen 在位的现役布局勘正），混在一组比会永远红
// （2026-11-29 补独立干跑时一并改）。
for (const [comp, prefix] of [['HubSection', 'HubSection#'], ['RememberSection', 'RememberSection#']]) {
  const group = Object.entries(report.hookCounts).filter(([k]) => k.startsWith(prefix)).map(([, v]) => v)
  if (group.length && new Set(group).size !== 1) {
    report.crashes.push({ path: `${comp} 钩子序`, err: `三次渲染钩子数不一致：${group.join(' / ')}（早退分支钩子序违例）` })
  }
}
if (report.crashes.length) {
  console.log('\n❌ 崩溃/违例：')
  for (const c of report.crashes) console.log(`  [${c.path}]\n    ${c.err.split('\n').slice(0, 4).join('\n    ')}`)
  process.exitCode = 1
} else {
  console.log('✅ 三遍渲染全过：无渲染期异常、钩子序恒定')
}
