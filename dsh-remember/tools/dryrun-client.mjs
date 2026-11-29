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
// 钩子布局（定案 E：RememberSection 以函数直调并入 HubSection，钩子续挂同一作用域）：
//   HubSection 自身：0=res 1=flip 2=cfgs 3=open 4=poll 5=loadCfg 6/7=effect 8=save 9=flipMaster
//   RememberSection 续挂：10=status 11=error 12=form 13=busy 14=note 15=selectedId
//     16=showPrivate 17=load 18/19=effect 20=save 21=folds 22=toggleFold 23=test 24=testBusy 25=runSelfTest
// 2026-11-29 修钉：旧版注入 0/2 是并入前「RememberSection 独立挂槽」的旧布局——假数据
// 从来没到过 RememberSection 的 status，「数据到位全量渲染」这条路径失照，星图重设计的
// TDZ 雷（fasts/intents/emotions）由此漏网，真机白屏。这里喂 10/12，独立三遍在文末另钉。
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
  narrationSectionMaxChars: '320', recallAudience: 'off', debug: false,
}
hubStates[10] = fakeStatus
hubStates[12] = hubForm

const r2 = renderComp(loaded.HubSection, {}, 'HubSection')
report.hookCounts['HubSection#pass2'] = r2.used
if (r2.renderErr) report.crashes.push({ path: 'HubSection pass2', err: r2.renderErr })
walk(r2.out, 0, 'HubSection#pass2', report)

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
const rsStates = store.get(RS_KEY)
rsStates[0] = fakeStatus
rsStates[12] = hubForm
const rp2 = renderComp(loaded.RememberSection, { bodyJ: BODY_J }, RS_KEY)
report.hookCounts['RememberSection#pass2'] = rp2.used
if (rp2.renderErr) report.crashes.push({ path: 'RememberSection pass2（数据到位全量）', err: rp2.renderErr })
walk(rp2.out, 0, 'RememberSection#pass2', report)
const rp3s = renderComp(loaded.RememberSection, { bodyJ: BODY_J }, RS_KEY)
report.hookCounts['RememberSection#pass3'] = rp3s.used
if (rp3s.renderErr) report.crashes.push({ path: 'RememberSection pass3（重渲染）', err: rp3s.renderErr })
walk(rp3s.out, 0, 'RememberSection#pass3', report)

console.log('钩子数：', JSON.stringify(report.hookCounts))
// 钩子序恒定按组件分组比：HubSection 与 RememberSection 各三遍一组——两组的钩子数
// 本就不同（26 vs 16），混在一组比会永远红（2026-11-29 补独立干跑时一并改）。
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
