/**
 * 星图页（/ui，ui.html）与 status 档案字段的钉（2026-11-29 可视化大改）。
 *
 * 两部分：
 *   A. status.stars 档案字段——点星看档案的数据源（四路 axes / 四问 / 时间三锚 /
 *      按住三态 / 化智 / 经历 touches / 技能 contexts / 回声计数）。盘上先写好各形状
 *      的节点再 apply，走真路由（同 privacy.test 的 harness 形状）。
 *   B. ui.html 页脚本本体——vm 里跑真脚本（假 DOM/假 canvas），钉核心交互：
 *      连线去重与方向、球心=重要（按排名铺半径）、点星拉近（镜头动画到正面+推近+锁定）、
 *      档案分块内容、关联行跳转、重置视角、Esc、拾取、深观层显隐、模式切换。
 *      这页曾两次白屏（React hooks 的教训）——页面级改动必须有机械钉。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

import { apply } from '../index.js'

/* ---------------- A. status.stars 档案字段 ---------------- */

test('status.stars 带档案明细：四路 axes / 四问 / 时间 / 按住三态 / 化智 / 经历 / 回声', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ui-stars-'))
  const realHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    const dataDir = join(dir, 'book')
    mkdirSync(dataDir, { recursive: true })
    const now = Date.now()
    const base = {
      changes: '', conflicts: '', willDo: '', known: '', tags: [], refs: [], touches: [],
      audience: 'any', happenedAt: 0, prev: '', prevSelf: '', slot: '', anchor: false, anchorWhy: '',
      restoredAt: 0, replaces: [], contexts: [], hits: 0, answered: false, context: '',
      moodAt: null, sealUntil: 0, sealCond: '', faded: false, superseded: false, supersededBy: '',
      supersededAt: 0, transformed: false, transformedBy: '', transformedAt: 0, private: false,
    }
    const nodes = [
      { ...base, id: 'r_full', at: now - 3600e3, lastAt: now - 60e3, text: '档案最全的一条', kind: 'fact',
        weight: 0.8, changes: '改变了我什么', happenedAt: now - 7200e3, refs: ['r_held'],
        touches: [{ at: now - 1800e3, note: '又发生了一次' }, { at: now - 900e3, note: '又惦记了一遍' }] },
      { ...base, id: 'r_held', at: now - 60e3, lastAt: now - 60e3, text: '被按住的一条', kind: 'fact', weight: 0.5, sealed: true },
      { ...base, id: 'r_until', at: now - 60e3, lastAt: now - 60e3, text: '按到点的一条', kind: 'fact', weight: 0.5, sealUntil: now + 3 * 86400e3 },
      { ...base, id: 'r_wise', at: now - 60e3, lastAt: now - 60e3, text: '化成智的原种子', kind: 'lesson', weight: 0.5,
        transformed: true, transformedBy: 'r_w', transformedAt: now - 30e3 },
      { ...base, id: 'r_self', at: now - 60e3, lastAt: now - 60e3, text: '我是那种会留一手的人', kind: 'self', slot: 'identity',
        anchor: true, anchorWhy: '三年后我也认', replaces: ['r_old'], prevSelf: 'r_old' },
    ]
    writeFileSync(join(dataDir, 'memory.json'), JSON.stringify({ version: 1, updatedAt: now, nodes }))
    const tools = new Map()
    const routes = new Map()
    const created = []
    const ctx = {
      tools: { register(def) { tools.set(def.name, def); return () => {} } },
      effect(fn) { try { fn()?.() } catch { /* 忽略 */ } },
      on(event, handler) { if (event === 'agent/created') created.push(handler); return () => {} },
      get(key) {
        if (key === 'webServer') return { register(route) { routes.set(route.path, route); return () => {} } }
        if (key === 'connection') return { requestRejection: () => null }
        return null
      },
    }
    apply(ctx, { dataDir, targetRoot: join(dir, 'house') })
    created.forEach((fn) => fn({ agent: { session: { header: { id: 'char', cwd: join(dir, 'house') } } } }))
    const fakeRes = () => { const r = { statusCode: 0, body: '', setHeader() {}, writeHead() {}, end(s) { this.body = s } }; return r }
    const r = fakeRes()
    await routes.get('/dsh-remember/status').handler({ method: 'GET' }, r)
    const st = JSON.parse(r.body)
    const byId = Object.fromEntries(st.stars.map((s) => [s.id, s]))

    const full = byId.r_full
    assert.ok(full, '全字段那条在 stars 里')
    assert.equal(typeof full.axes.weight, 'number', '四路 axes 在（面板哪一路在起作用）')
    assert.ok(full.axes.weight > 0 && full.axes.weight <= 1, `分量路有值（${full.axes.weight}）`)
    assert.ok(full.activation > 0 && full.activation <= 1, `激活在 0–1（${full.activation}）`)
    assert.equal(full.changes, '改变了我什么', '四问原文给到（档案要摊开）')
    assert.ok(full.lastAt && full.lastAt !== full.at, 'lastAt 与 at 分开（得知 vs 最后被动）')
    assert.ok(full.happenedAt && new Date(full.happenedAt) < new Date(full.at), 'happenedAt（转述的发生时刻）')
    assert.equal(full.touches.length, 2, '经历 touches 给到')
    assert.equal(full.echoes, 0, '回声计数在（给人数）')

    const held = byId.r_held
    assert.equal(held.sealed, true, '手动按住的 sealed 在')
    assert.ok(held.activation < 0, '按住的激活 = -1（不参与排名）')
    assert.equal(held.axes.weight, 0, '按住的四路全 0')

    const until = byId.r_until
    assert.equal(until.sealed, true, '按到点的读时算成 sealed')
    assert.ok(until.sealUntil > now, 'sealUntil 原值给到（档案显示松开时刻）')

    const wise = byId.r_wise
    assert.equal(wise.transformed, true, '化智旗在')
    assert.equal(wise.transformedBy, 'r_w', '智的 id 给到（档案连回去）')

    const self = byId.r_self
    assert.equal(self.anchor, true, '锚在')
    assert.equal(self.anchorWhy, '三年后我也认', '三年问给到')
    assert.deepEqual(self.replaces, ['r_old'], '回滚栈给到（这条顶过谁）')
    assert.equal(self.prev, 'r_old', 'prevSelf 链给到')

    // companionName 往返（2026-11-29）：同伴的名字是配置数据不是常量——POST 过去，status 带出来，
    // 星图中心那颗是谁随部署而异（别人的不叫同一个名字）。
    const postRes = fakeRes()
    const body = Buffer.from(JSON.stringify({ companionName: '试海' }))
    await routes.get('/dsh-remember/config').handler(
      { method: 'POST', on(ev, fn) { if (ev === 'data') setImmediate(() => fn(body)); if (ev === 'end') setImmediate(fn) } },
      postRes,
    )
    const posted = JSON.parse(postRes.body)
    assert.equal(posted.ok, true, `companionName 配置收下了（拒的：${JSON.stringify(posted.rejected ?? [])}）`)
    const st2res = fakeRes()
    await routes.get('/dsh-remember/status').handler({ method: 'GET' }, st2res)
    const st2 = JSON.parse(st2res.body)
    assert.equal(st2.self.name, '试海', 'status.self.name 把名字带出来')
  } finally {
    if (realHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = realHome
    rmSync(dir, { recursive: true, force: true })
  }
})

/* ---------------- B. ui.html 页脚本本体（vm + 假 DOM） ---------------- */

/** 假 2D context：任何方法都是 no-op，渐变构造返回带 addColorStop 的对象。 */
function makeCtx() {
  const grad = { addColorStop() {} }
  return new Proxy({}, {
    get(t, k) {
      if (k === 'createRadialGradient' || k === 'createLinearGradient') return () => grad
      if (k in t) return t[k]
      return () => {}
    },
    set(t, k, v) { t[k] = v; return true },
  })
}

/** 假 DOM 元素：innerHTML/textContent/style/plain props + 事件收集。 */
function makeEl(id, ctxStub) {
  const el = {
    id, innerHTML: '', textContent: '', style: {}, scrollTop: 0, checked: false, className: '',
    clientWidth: 1440, clientHeight: 900, width: 0, height: 0, handlers: {},
    addEventListener(k, fn) { (el.handlers[k] = el.handlers[k] || []).push(fn) },
    appendChild(child) { el.children = el.children || []; el.children.push(child); return child },
    after(child) { el.afterNode = child },
    remove() { el.removed = true },
    setAttribute(k, v) { el[k] = v },
    children: [],
    getBoundingClientRect() { return { left: 0, top: 0, width: 1440, height: 900 } },
  }
  if (id === 'sky') el.getContext = () => ctxStub
  return el
}

/** 把 ui.html 的页脚本跑进 vm：返回 { api, doc, win }。fetch 打桩成拿不到数据（驱动全走 api.setStatus）。 */
function loadPage(statusFail = true, options = {}) {
  const html = readFileSync(fileURLToPath(new URL('../ui.html', import.meta.url)), 'utf8')
  const m = html.match(/<script>([\s\S]*)<\/script>/)
  assert.ok(m, 'ui.html 里有页脚本')
  const ctxStub = makeCtx()
  const els = {}
  let created = 0
  const doc = {
    getElementById(id) { if (!els[id]) els[id] = makeEl(id, ctxStub); return els[id] },
    createElement(tag) { const el = makeEl(`created-${tag}-${++created}`, ctxStub); el.tagName = tag.toUpperCase(); return el },
  }
  const rootAttrs = {}
  const rootEl = options.withRoot ? {
    setAttribute(k, v) { rootAttrs[k] = String(v) },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(rootAttrs, k) ? rootAttrs[k] : null },
    removeAttribute(k) { delete rootAttrs[k] },
  } : undefined
  if (rootEl) doc.documentElement = rootEl
  const winHandlers = {}
  const win = {
    addEventListener(k, fn) { (winHandlers[k] = winHandlers[k] || []).push(fn) },
    innerWidth: options.width || 1440, innerHeight: options.height || 900, devicePixelRatio: 1,
  }
  const sandbox = {
    document: doc,
    window: win,
    requestAnimationFrame() { /* 不自动跑帧——测试用 api.frame 驱动 */ },
    setInterval() { return 0 },
    setTimeout() { return 0 },
    fetch() { return Promise.resolve({ ok: !statusFail, json: async () => (statusFail ? null : {}) }) },
    console,
  }
  vm.createContext(sandbox)
  vm.runInContext(m[1], sandbox, { filename: 'ui.html' })
  const api = sandbox.window.__shihaiDebug
  assert.equal(typeof api, 'function', '页脚本装上了调试口 window.__shihaiDebug')
  return { api, els, winHandlers, sandbox, rootEl, rootAttrs, win }
}

/** 面板喂的数据形状（与 status 的 stars 块同构——字段少一点没关系，页面按缺省吃）。 */
function fakeStatus() {
  const now = Date.now()
  const base = {
    kind: 'fact', weight: 0.5, score: 0.5, activation: 0.5,
    axes: { weight: 0.6, recency: 0.5, fit: 0.3, repeat: 0.2 },
    at: new Date(now - 3600e3).toISOString(), lastAt: new Date(now - 1800e3).toISOString(),
    happenedAt: null, sealed: false, sealUntil: 0, sealCond: '', faded: false, superseded: false,
    supersededAt: null, supersededBy: '', transformed: false, transformedBy: '', transformedAt: null,
    private: false, thought: true, text: '', changes: '', conflicts: '', willDo: '', known: '',
    tags: [], audience: 'any', refs: [], prev: '', moodAt: null, slot: '', anchor: false,
    anchorWhy: '', replaces: [], restoredAt: null, context: '', hits: 0, answered: false,
    contexts: [], touches: [], echoes: 0,
  }
  return {
    ok: true, now: new Date(now).toISOString(),
    summary: { total: 6 }, rawLines: 6, rawEchoes: 0,
    injection: { count: 3 },
    self: { name: '试海', slots: [{ id: 'r_s1', slot: 'identity', label: '我是谁', text: '我是那种会留一手的人', weight: 0.9, anchor: true }] },
    activation: { axes: { weight: 0.45, recency: 0.15, fit: 0.25, repeat: 0.15 } },
    echoes: { windowDays: 7 },
    narration: { count: 1 }, wisdom: { count: 1 }, sprout: { today: 0 },
    config: { effective: { enabled: true } },
    emotion: { recent: [], label: '平静', dominant: 'calm', level: 0.3 },
    logs: [], fast: { recent: [] }, intent: { recent: [] },
    stars: [
      { ...base, id: 'r_a', text: '最重要的一条，沉在球心', weight: 0.9, activation: 0.9, refs: ['r_b'] },
      { ...base, id: 'r_b', text: '被引用的外围一条', weight: 0.3, activation: 0.2 },
      { ...base, id: 'r_c', text: '链上的一条', weight: 0.5, activation: 0.5, prev: 'r_b' },
      { ...base, id: 'r_d', text: '深观层的一条', weight: 0.5, activation: 0.4, private: true,
        changes: '只给自己看的四问', touches: [{ at: new Date(now - 60e3).toISOString(), note: '又发生了一次' }] },
      { ...base, id: 'r_e', text: '按住的', weight: 0.5, activation: -1, sealed: true,
        axes: { weight: 0, recency: 0, fit: 0, repeat: 0 } },
      { ...base, id: 'r_f', text: '化过智的', weight: 0.5, activation: 0.3, transformed: true, transformedBy: 'r_w' },
    ],
  }
}

function drive(api, frames, stepMs = 130) {
  let ts = 1000
  for (let i = 0; i < frames; i++) { api.frame(ts); ts += stepMs }
}

test('ui.html 开机即渲染：连线（去重、双向邻接）、球心=重要、深观层隐着', () => {
  const { api, els } = loadPage()
  api.setStatus(fakeStatus())
  drive(api, 3)
  const d = api()
  assert.equal(d.err, null, `渲染零报错（${d.err}）`)
  assert.equal(d.stars, 6, '喂进 6 条')
  assert.equal(d.projected, 6, '5 条可见 + 同伴本人在中心')
  // 连线：r_a→r_b（引用）、r_c→r_b（链）＝ 2 根，去重后不翻倍
  assert.equal(d.edges, 2, `关系边数（${d.edges}）`)
  // 球心=重要：最重的 r_a 离球心最近
  const layout = api.computeSphereLayout([{ id: 'r_big', weight: 0.95, activation: 0.9 }, { id: 'r_mid', weight: 0.5, activation: 0.5 }, { id: 'r_small', weight: 0.2, activation: 0.1 }])
  const dist = (p) => Math.hypot(p.x, p.y, p.z)
  assert.ok(dist(layout.r_big) < dist(layout.r_mid) && dist(layout.r_mid) < dist(layout.r_small), '越重要越靠球心（按排名铺半径）')
  // 邻接表：引用是双向语义（fwd 引用 / bak 被它引用）
  const rels = api.buildRelations([{ id: 'r_a', refs: ['r_b'] }, { id: 'r_b', refs: [] }])
  assert.equal(rels.edges.length, 1, '一条引用一根线')
  assert.equal(rels.adj.r_a[0].fwd, true, '出边 = 引用')
  assert.equal(rels.adj.r_b[0].fwd, false, '入边 = 被它引用')
  // 同一条关系不因两端的字段都提到而画两根（A refs B + B prev A → 去重）
  const dedupe = api.buildRelations([{ id: 'r_a', refs: ['r_b'] }, { id: 'r_b', prev: 'r_a' }])
  assert.equal(dedupe.edges.length, 1, '同两端一条线（关系种类取先到的）')
})

test('ui.html 点星拉近：镜头转到正面、推近、锁定；档案摊开；Esc/重置退回', () => {
  const { api, winHandlers, els } = loadPage()
  api.setStatus(fakeStatus())
  drive(api, 2)
  api.select('r_a')
  drive(api, 8) // 780ms 动画跑完
  const d = api()
  assert.equal(d.err, null, `拉近零报错（${d.err}）`)
  assert.equal(d.selected, 'r_a', '选中了')
  assert.equal(d.locked, true, '镜头锁定在这颗星（自转让位）')
  assert.equal(d.animating, false, '动画落定')
  assert.ok(Math.abs(d.cam.dist - 620) < 1, `推近到 ${620}（dist=${d.cam.dist}）`)
  assert.ok(Math.abs(d.cam.zoom - 1.9) < 0.01, `放大（zoom=${d.cam.zoom}）`)
  // 星落在画面正中（左右面板之间的空地中心）
  const pos = api.starScreenPos('r_a')
  const vc = api.viewCenter()
  assert.ok(pos && Math.abs(pos.x - vc.x) < 2 && Math.abs(pos.y - vc.y) < 2, `星在空地正中（${JSON.stringify(pos)} vs ${vc.x},${vc.y}）`)
  // 档案摊开：正文 / 四问 / 时间 / 关联
  const detail = api.detailHtml('r_a')
  assert.ok(detail.includes('最重要的一条'), '正文在')
  assert.ok(detail.includes('此刻的激活'), '激活四路块在')
  assert.ok(detail.includes('关联'), '关联块在')
  // 深观层那条的档案：必须先走真实显形开关，调试口不能绕过隐私闸。
  els.reveal.handlers.click[0]({})
  const dDetail = api.detailHtml('r_d')
  assert.ok(dDetail.includes('深观层'), '深观层旗在')
  assert.ok(dDetail.includes('只给自己看的四问'), '四问在')
  assert.ok(dDetail.includes('又发生了一次'), '经历在')
  // Esc 退回（真 keydown 事件路径）
  api.select('r_a'); drive(api, 8)
  assert.equal(api().selected, 'r_a', '先选中')
  winHandlers.keydown[0]({ key: 'Escape' })
  drive(api, 6)
  const after = api()
  assert.equal(after.selected, '', 'Esc 收起档案')
  assert.equal(after.locked, false, '锁解开')
  assert.ok(Math.abs(after.cam.dist - 900) < 1, '镜头退回全景')
})

test('ui.html 点击拾取与关联行跳转（真事件路径：mousedown/mouseup + 事件委托）', () => {
  const { api, els, winHandlers } = loadPage()
  api.setStatus(fakeStatus())
  drive(api, 2)
  // 拾取口：星屏坐标处能点中
  const pos = api.starScreenPos('r_b')
  assert.ok(pos, 'r_b 有屏坐标')
  assert.equal(api.pick(pos.x, pos.y), 'r_b', '拾取命中')
  // 真点击路径：canvas mousedown → window mouseup（没拖）→ 选中
  els.sky.handlers.mousedown[0]({ button: 0, clientX: pos.x, clientY: pos.y })
  winHandlers.mouseup[0]({ clientX: pos.x, clientY: pos.y })
  assert.equal(api().selected, 'r_b', '点星选中')
  // 拖动不算点：mousedown + 大幅移动 + mouseup → 不改选中
  api.reset(); drive(api, 4)
  els.sky.handlers.mousedown[0]({ button: 0, clientX: 400, clientY: 300 })
  winHandlers.mousemove[0]({ clientX: 700, clientY: 500 })
  winHandlers.mouseup[0]({ clientX: 700, clientY: 500 })
  assert.equal(api().selected, '', '拖动不是点（不误选）')
  // 关联行跳转：选中 r_c（链到 r_b）→ 点档案里的关联行 → 跳到 r_b
  api.select('r_c'); drive(api, 8)
  const row = String(els['star-detail'].innerHTML).match(/data-goto="([^"]+)"/)
  assert.ok(row, '档案里有关联行')
  els['star-detail'].handlers.click[0]({ target: { closest: () => ({ getAttribute: () => row[1] }) } })
  drive(api, 8)
  assert.equal(api().selected, row[1], `关联行跳转（跳到 ${row[1]}）`)
  assert.equal(api().err, null, '全程零报错')
})

test('ui.html 同伴本人在球心（名字随数据）：拾取、点开不转镜头只推近、档案是她的自我陈述与账本', () => {
  const { api, els } = loadPage()
  api.setStatus(fakeStatus())
  drive(api, 2)
  const vc = api.viewCenter()
  // 拾取：画面正中点中的是她（内部 id 是中性的 __self__——名字不进 id）
  assert.equal(api.pick(vc.x, vc.y), '__self__', '中心点中的是同伴本人')
  const pos = api.starScreenPos('__self__')
  assert.ok(pos && Math.abs(pos.x - vc.x) < 2 && Math.abs(pos.y - vc.y) < 2, '她的屏坐标就在中心')
  // 名字随数据（status.self.name = companionName 配置）：中心标签与提示都用它
  api.reset(); drive(api, 4)
  assert.ok(String(els['star-detail'].innerHTML).includes('中心是 试海'), '空档提示用配置里的名字')
  // 点她：镜头不转（她永远在正中），只推近锁定
  const rotYBefore = api().cam.rotY
  api.select('__self__')
  drive(api, 8)
  const d = api()
  assert.equal(d.selected, '__self__', '选中了同伴本人')
  assert.equal(d.locked, true, '锁定')
  assert.ok(Math.abs(d.cam.dist - 620) < 1, `推近（dist=${d.cam.dist}）`)
  assert.ok(Math.abs(d.cam.rotY - rotYBefore) < 0.001, '镜头没转（rotY 不动）')
  // 档案：名字 + 自我陈述 + 此刻情绪 + 账本总览
  const detail = els['star-detail'].innerHTML
  assert.ok(detail.includes('试海 · 这片识海自己'), '她的名字在档案头')
  assert.ok(detail.includes('我是谁'), '槽位标签在')
  assert.ok(detail.includes('我是那种会留一手的人'), '自我陈述原文在')
  assert.ok(detail.includes('锚'), '锚旗在')
  assert.ok(detail.includes('平静'), '此刻情绪在')
  assert.ok(detail.includes('账本'), '账本总览在')
  assert.equal(d.err, null, '零报错')
  // 没配名字（companionName 空）→ 回退显示「我」，不写死任何一个名字
  const anon = fakeStatus()
  anon.self = { slots: [] }
  api.reset(); drive(api, 4)
  api.setStatus(anon)
  api.select('__self__'); drive(api, 8)
  const anonDetail = els['star-detail'].innerHTML
  assert.ok(anonDetail.includes('我 · 这片识海自己'), `没配名字回退「我」（${anonDetail.slice(0, 120)}）`)
  assert.ok(anonDetail.includes('还没写过自我陈述'), '没有自我陈述时说明白去哪写')
})

test('ui.html 深观层显隐与模式切换：reveal 后入列、星盘模式照常投影', () => {
  const { api, els } = loadPage()
  api.setStatus(fakeStatus())
  drive(api, 2)
  assert.equal(api().projected, 6, '初始隐着深观层（5 可见 + Amikar）')
  els.reveal.handlers.click[0]()
  drive(api, 2)
  assert.ok(api().projected === 7, `reveal 后深观层入列（${api().projected}）`)
  assert.ok(String(els.reveal.textContent).includes('显形中'), '按钮文案跟着变')
  els.reveal.handlers.click[0]()
  drive(api, 2)
  assert.equal(api().projected, 6, '再按一次收回去')
  // 模式切换：星盘（旋涡盘）照常投影、拾取
  api.setMode('starfield')
  drive(api, 2)
  assert.equal(api().viewMode, 'starfield', '切到星盘')
  assert.ok(api().projected > 0, '星盘照常投影')
  const pos = api.starScreenPos('r_a')
  assert.ok(pos && api.pick(pos.x, pos.y) === 'r_a', '星盘里拾取照常')
  assert.equal(api().err, null, '全程零报错')
})

test('ui.html 轮询不抖：档案内容没变就不重画（滚动位置保住）', () => {
  const { api, els } = loadPage()
  api.setStatus(fakeStatus())
  drive(api, 2)
  api.select('r_a'); drive(api, 8)
  els['p-star'].scrollTop = 120
  const html1 = els['star-detail'].innerHTML
  api.setStatus(fakeStatus()) // 同一份新数据（sig 相同）
  drive(api, 2)
  assert.equal(els['star-detail'].innerHTML, html1, '内容没变不重画')
  assert.equal(els['p-star'].scrollTop, 120, '滚动位置没被动过')
  // 数据变了（正文改了）才重画
  const st2 = fakeStatus()
  st2.stars[0].text = '改过正文的一条'
  api.setStatus(st2)
  drive(api, 2)
  assert.ok(els['star-detail'].innerHTML !== html1, '数据变了重画')
})

// R6 钉（R1A-06，2026-11-30）：bodyDir 配置驱动 bodyHome —— 缺省 <DSH_HOME>/.dsh-body 零变化；
// config.json 配了 bodyDir（相对路径按 DSH_HOME 解析）后身体家目录跟配置走，启动日志点名
// 生效值与来源。sproutMoodFile = <bodyHome>/mood-events.jsonl 由 createBook 派生（book.test 钉），
// 端到端的「执受行落自定义目录」由 tools/smoke.mjs 执受小环境（bodyDir=body-home）盖住。
test('R6（R1A-06）：bodyDir 缺省 = <DSH_HOME>/.dsh-body；配置后身体家目录跟配置走（日志点名来源）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ui-bodydir-'))
  const realHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    const runApply = (name, cfgJson) => {
      const dataDir = join(dir, name)
      mkdirSync(dataDir, { recursive: true })
      if (cfgJson) writeFileSync(join(dataDir, 'config.json'), JSON.stringify(cfgJson), 'utf8')
      const routes = new Map()
      const ctx = {
        tools: { register() { return () => {} } },
        effect(fn) { try { fn()?.() } catch { /* 忽略 */ } },
        on() { return () => {} },
        get(key) {
          if (key === 'webServer') return { register(route) { routes.set(route.path, route); return () => {} } }
          if (key === 'connection') return { requestRejection: () => null }
          return null
        },
      }
      apply(ctx, { dataDir, targetRoot: join(dir, 'house') })
      return readFileSync(join(dataDir, 'dsh-remember.log'), 'utf8')
    }
    const defLine = runApply('def').split('\n').find((l) => l.includes('身体家目录'))
    assert.ok(defLine && defLine.includes(join(dir, '.dsh-body')) && defLine.includes('默认'), `缺省 = <DSH_HOME>/.dsh-body（实际：${defLine ?? '无日志行'}）`)
    const cfgLine = runApply('cfg', { bodyDir: 'custom-body' }).split('\n').find((l) => l.includes('身体家目录'))
    assert.ok(cfgLine && cfgLine.includes(join(dir, 'custom-body')) && cfgLine.includes('bodyDir=custom-body'), `配置后跟 bodyDir 走（实际：${cfgLine ?? '无日志行'}）`)
  } finally {
    process.env.DSH_HOME = realHome
  }
})

/* ---------------- R11-G2：P-2 person 菱形 + P0-4 锚 ≥5 软提醒 ---------------- */

/** P-2 钉（源码断言，照本文件 B 部 vm 钉之外的 web.test 源码断言同族）：星图 person 节点改菱形。 */
test('ui.html P-2 person 菱形（源码断言）：drawNodes 走四顶点菱形（方形 rotate 45° 一族）、旧类圆心照旧、图例 person 标记同形', () => {
  const html = readFileSync(fileURLToPath(new URL('../ui.html', import.meta.url)), 'utf8')
  // person 分支在：四顶点菱形字面（moveTo 上顶点 → 右 → 下 → 左，闭合回填）——形状本身就是断言
  assert.match(html, /p3\.star\.kind === 'person'/, 'drawNodes 里有 person 分支')
  assert.match(
    html,
    /ctx\.moveTo\(p3\.sx, p3\.sy - dr\); ctx\.lineTo\(p3\.sx \+ dr, p3\.sy\); ctx\.lineTo\(p3\.sx, p3\.sy \+ dr\); ctx\.lineTo\(p3\.sx - dr, p3\.sy\); ctx\.closePath\(\); ctx\.fill\(\)/,
    '菱形 = 方形 rotate 45° 一族（四顶点等距，闭合填充）',
  )
  // 旧类零变化（P0-6 回归面）：圆心画法原样在（非 person 走 arc）
  assert.match(html, /ctx\.arc\(p3\.sx, p3\.sy, Math\.max\(0\.7, p3\.size\), 0, Math\.PI \* 2\); ctx\.fill\(\)/, '非 person 仍是圆（旧类显示零变化）')
  // 图例同步：person 的色点转 45° 成菱形（其余类不动）
  assert.match(html, /k === 'person' \? ';border-radius:0;transform:rotate\(45deg\)'/, '图例 person 标记同形（方形 rotate 45°）')
})

/** P0-4 钉（行为 + 源码）：挂锚 person 画像 ≥5 → 面板软提醒一行；<5 或有退下画像不数 → 不亮。 */
test('ui.html P0-4 锚 ≥5 软提醒（行为）：五个在位锚亮一行原话；四个不亮；被顶下的画像不算在位', () => {
  const html = readFileSync(fileURLToPath(new URL('../ui.html', import.meta.url)), 'utf8')
  assert.match(html, /id="anchor-note"/, '面板里有提醒落点（星档案侧栏，纯显示层）')
  assert.match(html, /锚不少了，都还能过三年问吗/, '提醒原话照施工稿 §2.4 字面')
  const person = (id, anchor, extra) => ({ ...fakeStatus().stars[0], id, kind: 'person', anchor, text: `人物画像 ${id}`, ...(extra || {}) })
  // 五个在位锚：亮
  const { api, els } = loadPage()
  const five = fakeStatus()
  five.stars = [1, 2, 3, 4, 5].map((n) => person(`r_p${n}`, true))
  api.setStatus(five)
  drive(api, 2)
  assert.equal(api().err, null, `person 菱形路径跑帧零报错（${api().err}）`)
  assert.equal(els['anchor-note'].style.display, '', '五个在位锚：提醒亮起')
  assert.equal(els['anchor-note'].textContent, '锚不少了，都还能过三年问吗', '提醒原话一字不差')
  // 四个在位锚：不亮
  const four = fakeStatus()
  four.stars = [1, 2, 3, 4].map((n) => person(`r_q${n}`, true))
  api.setStatus(four)
  drive(api, 2)
  assert.equal(els['anchor-note'].style.display, 'none', '四个在位锚：不亮（阈值是 ≥5）')
  assert.equal(els['anchor-note'].textContent, '', '不亮时正文清空')
  // 四个在位 + 一个被顶下（superseded）：退下的旧画像不算在位——仍不亮
  const withOld = fakeStatus()
  withOld.stars = [
    ...[1, 2, 3, 4].map((n) => person(`r_s${n}`, true)),
    person('r_s_old', true, { superseded: true, supersededBy: 'r_s1' }),
  ]
  api.setStatus(withOld)
  drive(api, 2)
  assert.equal(els['anchor-note'].style.display, 'none', '退下画像不数在位锚（新画像代表现在的认识）')
  // 未挂锚的 person 再多也不数
  const noAnchor = fakeStatus()
  noAnchor.stars = [1, 2, 3, 4, 5, 6].map((n) => person(`r_t${n}`, false))
  api.setStatus(noAnchor)
  drive(api, 2)
  assert.equal(els['anchor-note'].style.display, 'none', '没挂锚的画像不数（锚例外通道是 P0-4 的对象）')
})


test('星图深观层：隐藏时不返回私密档案，收起时清除已选中的私密星', () => {
  const { api, els } = loadPage()
  api.setStatus(fakeStatus())
  assert.equal(api.detailHtml('r_d'), '', '隐藏状态下调试档案口也不泄露私密正文')
  els.reveal.handlers.click[0]({})
  api.select('r_d')
  assert.equal(api().selected, 'r_d', '显形后允许选中私密星')
  assert.ok(els['star-detail'].innerHTML.includes('只给自己看的四问'), '显形后可查看私密档案')
  els.reveal.handlers.click[0]({})
  assert.equal(api().selected, '', '收起深观层时自动取消私密星选中')
  assert.equal(api().animating, true, '收起私密星时镜头回到全景，不停在空位置')
  assert.ok(!els['star-detail'].innerHTML.includes('只给自己看的四问'), '收起后档案正文立即清除')
})

test('账本面板：按住数量 chip 有事件接线，可展开与收起', () => {
  const { api, els } = loadPage()
  const st = fakeStatus()
  st.summary.sealed = 1
  st.sealed = []
  api.setStatus(st)
  assert.match(els['ledger-chips'].innerHTML, /data-action="toggle-sealed"/, '按住 chip 声明动作')
  const click = els['ledger-chips'].handlers.click[0]
  click({ target: { closest(selector) { return selector === '[data-action="toggle-sealed"]' ? {} : null } } })
  assert.match(els['ledger-chips'].innerHTML, /aria-expanded="true"/, '点击后进入展开状态')
  click({ target: { closest(selector) { return selector === '[data-action="toggle-sealed"]' ? {} : null } } })
  assert.match(els['ledger-chips'].innerHTML, /aria-expanded="false"/, '再次点击后收起')
})


test('星图球心排名严格使用服务端 activation，不用前端重新混合 weight', () => {
  const { api } = loadPage()
  const layout = api.computeSphereLayout([
    { id: 'heavy-low-activation', weight: 1, activation: 0.2 },
    { id: 'light-high-activation', weight: 0.1, activation: 0.9 },
  ])
  const radius = (p) => Math.hypot(p.x, p.y, p.z)
  assert.ok(radius(layout['light-high-activation']) < radius(layout['heavy-low-activation']),
    '激活度更高的星更靠球心，即使它的原始分量更低')
})


test('身体面板：缺失数值显示破折号，异常数组不打断渲染，滚动位置保留', () => {
  const { api, els } = loadPage()
  const body = {
    readings: { hunger: null, energy: 40, mood: -10, anger: undefined, sadness: 12 },
    heartbeat: { ageMs: 120000 },
    v2: {
      dayKey: '2026-12-07', stateEmitCountToday: 0,
      histH: [null], histE: [], histM: [null, { t: 1, v: -10 }, { t: 2, v: -8 }, { t: 3, v: -7 }, { t: 4, v: -6 }, { t: 5, v: -5 }, { t: 6, v: -4 }, { t: 7, v: -3 }], histA: [], histS: [],
      recentTexts: [null, { t: Date.now(), text: '今天' }], mealsEaten: 'malformed', pendingA: 'bad', pendingS: null,
      topUp: {}, missed: {}, dayMoodEventSum: 0,
    },
  }
  api.setBody(body)
  els['p-body'].scrollTop = 64
  api.setBody(body)
  assert.equal(api().err, null, '异常面板数据不使 Canvas 主脚本报错')
  assert.match(els.bodybars.innerHTML, /饥饿[\s\S]*?—/, '缺失饥饿读数显示未知，不伪装为 0')
  assert.equal(els['p-body'].scrollTop, 64, '5 秒刷新不把身体面板滚回顶部')
  const toggle = els.bodybars.handlers.toggle[0]
  toggle({ target: { matches(selector) { return selector === 'details.diag' }, open: true } })
  api.setBody(body)
  assert.match(els.bodybars.innerHTML, /<details class="diag" open>/, '诊断折叠层展开后不会被轮询自动收起')
})

test('时间线：每条情绪事件使用自己的颜色，非法时间戳不进入列表', () => {
  const { api, els } = loadPage()
  const st = fakeStatus()
  st.emotion.recent = [
    { at: new Date().toISOString(), emotion: 'warm', text: '暖起来' },
    { at: new Date(Date.now() - 1000).toISOString(), emotion: 'curious', text: '想知道' },
    { at: 'not-a-time', emotion: 'down', text: '坏时间' },
  ]
  api.setStatus(st)
  assert.match(els.tlbox.innerHTML, /#e17055/, 'warm 事件用 warm 色')
  assert.match(els.tlbox.innerHTML, /#6c5ce7/, 'curious 事件用 curious 色')
  assert.ok(!els.tlbox.innerHTML.includes('坏时间'), '非法时间戳不污染时间线')
})

test('按住清单：松开动作检查服务端回执并触发状态刷新', async () => {
  const { api, els, sandbox } = loadPage()
  await new Promise((resolve) => setImmediate(resolve))
  const st = fakeStatus()
  st.summary.sealed = 1
  st.sealed = [{ id: 'r_held', text: '被按住的一条', seal: 'plain', left: '', cond: '' }]
  api.setStatus(st)
  const clickChip = els['ledger-chips'].handlers.click[0]
  clickChip({ target: { closest(selector) { return selector === '[data-action="toggle-sealed"]' ? {} : null } } })
  const list = els['ledger-chips'].afterNode
  assert.ok(list && list.children.length === 1, '按住清单渲染一条明细')
  const button = list.children[0].children[1]
  const requests = []
  sandbox.fetch = async (url, options = {}) => {
    requests.push({ url, options })
    return { ok: true, json: async () => ({ ok: true, id: 'r_held', note: '松开了' }) }
  }
  button.handlers.click[0]()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(button.textContent, '✓', '收到 ok:true 才显示成功')
  assert.equal(JSON.parse(requests[0].options.body).mode, 'restore', '使用原有 restore 语义')
  assert.equal(JSON.parse(requests[0].options.body).id, 'r_held', '只恢复当前选中的节点')
  assert.ok(requests.some((r) => r.url === '/dsh-remember/status'), '成功后通过现有 poll 拉新状态')
})


test('星图工作区 v3：数据侧栏与动态信息坞可切换，Canvas 默认精简标签', () => {
  const html = readFileSync(fileURLToPath(new URL('../ui.html', import.meta.url)), 'utf8')
  assert.match(html, /id="left-dock"[\s\S]*?id="left-tab-body"[\s\S]*?id="left-tab-ledger"/,
    '身体与账本合并到同一个数据侧栏')
  assert.match(html, /id="downstrip"[\s\S]*?id="dock-tab-log"[\s\S]*?id="dock-tab-note"[\s\S]*?id="dock-tab-timeline"/,
    '日志、笔记、时间线使用同一个动态信息坞')
  assert.match(html, /#left-dock\[data-active="body"\] #p-body,#left-dock\[data-active="ledger"\] #p-ledger \{ display:block; \}/,
    '左侧通过活动 tab 显示对应面板')
  assert.match(html, /#downstrip\[data-active="log"\] #p-log,#downstrip\[data-active="note"\] #p-note,#downstrip\[data-active="timeline"\] #p-tl \{ display:block; \}/,
    '底部通过活动 tab 显示对应面板')
  assert.match(html, /others >= \(compactCanvas \? 5 : \(expanded \? 72 : 16\)\)/,
    '默认标签上限随窗口密度自动变化，减少星图文字遮挡')
  const { api, els } = loadPage()
  els['left-tab-ledger'].handlers.click[0]()
  assert.equal(els['left-dock']['data-active'], 'ledger', '点击账本 tab 切换到账本面板')
  els['left-tab-body'].handlers.click[0]()
  assert.equal(els['left-dock']['data-active'], 'body', '点击身体 tab 回到身体面板')
  els['dock-tab-log'].handlers.click[0]()
  assert.equal(els.downstrip['data-active'], 'log', '底部可以切换运行日志')
  els['dock-tab-note'].handlers.click[0]()
  assert.equal(els.downstrip['data-active'], 'note', '底部可以切换情绪笔记')
  els['dock-tab-timeline'].handlers.click[0]()
  assert.equal(els.downstrip['data-active'], 'timeline', '底部可以切换时间线')
  els.labelsToggle.handlers.click[0]()
  assert.equal(api().labelMode, 'expanded', '标签密度可切换为展开')
  els.labelsToggle.handlers.click[0]()
  assert.equal(api().labelMode, 'focused', '标签密度可切回精简')
})

test('星图工作区 v4：根据可用视口自动切换展开、平衡、抽屉布局', () => {
  const html = readFileSync(fileURLToPath(new URL('../ui.html', import.meta.url)), 'utf8')
  assert.match(html, /html\[data-layout=\"wide\"\] #left-dock \.dock-panel-wrap[\s\S]*?grid-template-rows/, '大桌面把身体与账本自动纵向展开')
  assert.match(html, /html\[data-layout=\"wide\"\] #dock-content \.dock-panel \{[\s\S]*?display:block !important/, '大桌面同时显示日志、笔记、时间线')
  assert.match(html, /html\[data-layout=\"compact\"\] #left-dock,[\s\S]*?display:none/, '紧凑桌面自动收起两侧面板')
  assert.match(html, /function applyAdaptiveLayout\(\)/, '布局由视口尺寸计算')
  assert.match(html, /function viewCenter\(\)[\s\S]*?getBoundingClientRect/, '星体中心按面板实际边界计算')

  const { api, els, win, winHandlers, rootAttrs, sandbox } = loadPage(true, { withRoot: true, width: 1440, height: 900 })
  assert.equal(rootAttrs['data-layout'], 'balanced', '1440px 进入中等桌面布局')
  win.innerWidth = 1709
  winHandlers.resize[0]()
  assert.equal(rootAttrs['data-layout'], 'wide', '扩宽窗口后自动进入完整面板布局')
  win.innerWidth = 920
  winHandlers.resize[0]()
  assert.equal(rootAttrs['data-layout'], 'compact', '变窄后自动进入抽屉布局')
  els['adaptive-data'].handlers.click[0]()
  assert.equal(rootAttrs['data-drawer'], 'data', '数据入口打开左侧抽屉')
  assert.equal(els['adaptive-data']['aria-pressed'], 'true', '抽屉入口反映打开状态')
  els['adaptive-inspector'].handlers.click[0]()
  assert.equal(rootAttrs['data-drawer'], 'inspector', '切到档案时自动关闭数据抽屉')
  winHandlers.keydown[0]({ key: 'Escape' })
  assert.equal(rootAttrs['data-drawer'], undefined, 'Esc 先关闭抽屉，不误触发镜头重置')
  win.innerWidth = 640
  winHandlers.resize[0]()
  assert.equal(rootAttrs['data-layout'], 'mobile', '窄屏自动进入移动布局')

  // 布局几何不再依赖固定的 326/374/190 偏移；使用真实可见面板的矩形。
  win.innerWidth = 1709
  win.innerHeight = 894
  winHandlers.resize[0]()
  els.sky.clientWidth = 1709
  els.sky.clientHeight = 836
  els.sky.getBoundingClientRect = () => ({ left: 0, right: 1709, top: 58, bottom: 894, width: 1709, height: 836 })
  els['left-dock'] = sandbox.document.getElementById('left-dock')
  els['p-star'] = sandbox.document.getElementById('p-star')
  els.downstrip = sandbox.document.getElementById('downstrip')
  els['left-dock'].getBoundingClientRect = () => ({ left: 16, right: 336, top: 72, bottom: 650, width: 320, height: 578 })
  els['p-star'].getBoundingClientRect = () => ({ left: 1280, right: 1693, top: 72, bottom: 650, width: 413, height: 578 })
  els.downstrip.getBoundingClientRect = () => ({ left: 350, right: 1265, top: 672, bottom: 882, width: 915, height: 210 })
  const measured = api.viewCenter()
  assert.ok(Math.abs(measured.x - 808) < 2, `中心按左右抽屉的实测边界计算（${measured.x}）`)
  assert.ok(Math.abs(measured.y - 307) < 2, `中心按底部信息坞的实测边界计算（${measured.y}）`)
})

test('顶栏状态灯：识海请求错误使用 remember 键显示，桥 503 保持迁移态语义', () => {
  const { api, els } = loadPage()
  api.setNetwork({ remember: 'HTTP 403', bridge: 'HTTP 503' })
  assert.ok(els.pills.innerHTML.includes('HTTP 403'), '识海鉴权错误可见')
  assert.ok(els.pills.innerHTML.includes('桥已迁壳侧'), '桥 503 仍解释为迁移态而不是普通故障')
  assert.match(els.pills.innerHTML, /background:#f0b429/, '迁移态保持琥珀色状态灯')
})

/* ---------------- C. 识海 Sea · 总控卡（M5，sea-unified-design.md §三） ---------------- */

test('识海 Sea 总控卡（M5 源码钉）：三盏灯 + 四折叠 + 统一设置点路径保存全部在位', () => {
  const html = readFileSync(fileURLToPath(new URL('../ui.html', import.meta.url)), 'utf8')
  assert.match(html, /id="sea-lamps"/, '总控卡有三盏灯容器')
  assert.match(html, /<summary>身体<\/summary>[\s\S]*?<summary>记忆<\/summary>[\s\S]*?<summary>主动<\/summary>[\s\S]*?<summary>统一设置<\/summary>/,
    '身体/记忆/主动/统一设置四个折叠区依次在位')
  assert.match(html, /id="sea-goto-body"/, '身体折叠区有去身体面板入口（链现有面板，不重复实现）')
  assert.match(html, /id="sea-audit"/, '记忆折叠区有审计入口')
  assert.match(html, /id="sea-evolution"/, '记忆折叠区有进化入口')
  assert.match(html, /id="sea-probe"/, '记忆折叠区有探针入口')
  assert.match(html, /id="sea-reach-peek"/, '主动折叠区有留话队列入口')
  assert.match(html, /id="sea-targets"/, '统一设置有会话目标多行输入')
  assert.match(html, /id="sea-deny"/, '统一设置有隔离 denyRoots 多行输入')
  assert.match(html, /id="sea-order"/, '注入顺序只读展示位在')
  assert.match(html, /id="sea-save"/, '统一设置有保存按钮')
  assert.match(html, /sea\.sessions\.targetSessionIds/, '保存走 sea.sessions.targetSessionIds 点路径')
  assert.match(html, /sea\.isolation\.denyRoots/, '保存走 sea.isolation.denyRoots 点路径')
  assert.match(html, /setInterval\(refreshSea, 5000\)/, '三盏灯每 5 秒自刷')
})

test('识海 Sea 总控卡（M5 行为钉）：灯四态随 sea/status 渲染，没起来不报错；统一设置填初值', async () => {
  const { els, win, sandbox } = loadPage()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.ok(els['sea-lamps'].innerHTML.includes('没起来'), '开机拿不到 sea/status 时灯区显示没起来（不报错）')
  sandbox.fetch = function () {
    return Promise.resolve({
      ok: true,
      json: async () => ({
        ok: true,
        sea: {
          version: 1, exists: true,
          sessions: { targetSessionIds: ['s-amikar'] },
          isolation: { allowRoots: [], denyRoots: ['E:\\秘密'], targetRoot: '' },
          injection: { order: { stream: 8715, emotion: 8710 } },
        },
        organs: {
          body: { state: 'running', since: 1, error: '' },
          remember: { state: 'stopped', since: 0, error: '' },
          reach: { state: 'error', since: 0, error: '起不来' },
        },
        lampsOk: false,
        injection: [],
      }),
    })
  }
  win.__seaRefresh()
  await new Promise((resolve) => setTimeout(resolve, 0))
  const lamps = els['sea-lamps'].innerHTML
  assert.ok(lamps.includes('身体●'), 'running 显示 ●')
  assert.ok(lamps.includes('sea-ok'), 'running 用绿灯')
  assert.ok(lamps.includes('记忆○'), 'stopped 显示 ○')
  assert.ok(lamps.includes('没起来'), 'stopped 旁标注没起来')
  assert.ok(lamps.includes('主动✕'), 'error 显示 ✕')
  assert.ok(lamps.includes('sea-err'), 'error 用红灯')
  assert.ok(lamps.includes('起不来'), 'error 灯带原因')
  assert.equal(els['sea-note'].textContent, '1/3 盏灯在跑', '总览句统计在跑的灯数')
  assert.equal(els['sea-targets'].value, 's-amikar', '会话目标填进多行框')
  assert.equal(els['sea-deny'].value, 'E:\\秘密', 'denyRoots 填进多行框')
  assert.ok(els['sea-order'].textContent.includes('emotion → 8710'), '注入顺序按序只读展示（emotion 在前）')
  assert.ok(els['sea-order'].textContent.includes('stream → 8715'), '注入顺序按序只读展示（stream 在后）')
  assert.ok(els['sea-cfg-note'].textContent.includes('已接管'), 'exists:true 显示已接管')
})

test('识海 Sea 总控卡（M5 行为钉）：保存统一设置 POST 点路径，回执 accepted/rejected 带原因显示', async () => {
  const { els, sandbox } = loadPage()
  const requests = []
  sandbox.fetch = function (url, options) {
    requests.push({ url, options })
    if (String(url).endsWith('/sea/config') && options && options.method === 'POST') {
      return Promise.resolve({
        ok: true,
        json: async () => ({
          ok: true,
          accepted: [{ key: 'sea.sessions.targetSessionIds', value: ['a'] }],
          rejected: [{ key: 'sea.isolation.denyRoots', why: '要路径数组' }],
        }),
      })
    }
    return Promise.resolve({ ok: false, json: async () => null })
  }
  els['sea-targets'].value = 'a\n b \n'
  els['sea-deny'].value = 'E:\\x'
  els['sea-save'].handlers.click[0]()
  await new Promise((resolve) => setTimeout(resolve, 0))
  const req = requests.find((r) => String(r.url).endsWith('/sea/config'))
  assert.ok(req, '保存打到 /dsh-remember/sea/config')
  assert.equal(req.options.method, 'POST', '保存走 POST')
  const body = JSON.parse(req.options.body)
  assert.deepEqual(body['sea.sessions.targetSessionIds'], ['a', 'b'], '会话目标按行切+去空白')
  assert.deepEqual(body['sea.isolation.denyRoots'], ['E:\\x'], 'denyRoots 按行切')
  const out = els['sea-save-out'].textContent
  assert.ok(out.includes('✓ sea.sessions.targetSessionIds'), 'accepted 显示 ✓')
  assert.ok(out.includes('✗ sea.isolation.denyRoots'), 'rejected 显示 ✗')
  assert.ok(out.includes('要路径数组'), 'rejected 带原因（不能默默吞）')
})
