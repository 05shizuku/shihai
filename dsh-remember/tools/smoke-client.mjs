/**
 * tools/smoke-client.mjs —— 假浏览器里把 client.js 跑一遍
 *
 * 不联网、不装依赖：假的 window.__ModuleLoader__、假的 react（createElement 返回普通对象、
 * hooks 返回初值），只验证这几件事（定案 E，2026-11-19；R1D-03 重钉 2026-11-29，
 * 对准「识海星图」重设计后的现役形状）：
 *   · 槽位退役：只注册识海（order 9.0）一个槽，dsh-remember 槽不再注册、label「记得」零出现；
 *   · 键集对表：formFrom/formToPatch 键集 == config.js EDITABLE 全集 1:1
 *     （R2（R1D-08）已修：conditionsEnabled 补进表单三件套 + 设置页开关行，留证钉撤回）；
 *   · 五组齐（身心之间/感/记/我与思/界）+ 组头白话 + 新键 hint 抽样（含 companionName / unsettled 三键）；
 *   · 星图 HUD（旧「总览卡」的继任）：组件元素挂载 + status.stars 数据通路 + 顶栏健康行/总开关/自检；
 *   · 灯纪律：诚实化四分支（正在读…/在跑响应慢/没起来）、AbortSignal.timeout(8000)、5 秒自刷；
 *   · 回归：CustomEvent 保存流、numOrClear、rootsOf/toggleRoot、总开关在顶栏、密钥不回显；
 *   · 总览活性行：narration / wisdom / sprout 数据源字段在（宿主侧 status.sprout）。
 *
 * 钩子种子纪律：假 react 里只有 useState 占种子（useEffect/useCallback 不计数）；每次给
 * client.js 加/挪 useState 都要同步本文件种子数组——位序注释见 withData / fullSeed 两处。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { EDITABLE } from '../lib/config.js'

/** config.js 的 EDITABLE 是 {键: 类型} 映射——对表用键集。 */
const EDITABLE_KEYS = Object.keys(EDITABLE).sort()

const HERE = dirname(fileURLToPath(import.meta.url))
const code = readFileSync(join(HERE, '..', 'client.js'), 'utf8')

let failures = 0
const ok = (cond, label) => {
  if (cond) {
    console.log(`  ok  ${label}`)
  } else {
    failures += 1
    console.error(`  !!  ${label}`)
  }
}

// ---------------------------------------------------------------- 假浏览器
let spec = null
const fakeWindow = { __ModuleLoader__: { load: (s) => { spec = s } } }

function createElement(type, props, ...children) {
  return { type, props: props ?? {}, children: children.flat(Infinity).filter((c) => c != null) }
}

/** 想给某个 hook 喂值就把它塞进 seed（按调用顺序）；不塞就按初值来。 */
let hookSeed = null
let hookCalls = 0

const reactStub = {
  createElement,
  useState: (initial) => {
    const i = hookCalls++
    const seeded = hookSeed && i < hookSeed.length ? hookSeed[i] : undefined
    return [seeded !== undefined ? seeded : typeof initial === 'function' ? initial() : initial, () => {}]
  },
  useEffect: () => {},
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
}

/** 跑一次渲染；seed 是给 useState 按顺序喂的值。 */
function render(seed = null) {
  hookSeed = seed
  hookCalls = 0
  return mod.RememberSection()
}

/** 五组开合的种子：全开（观测台断言用），喂进 RememberSection 第 8 个 useState（folds）。
 * R1D-03 重钉（2026-11-29）：旧 DEFAULT_FOLDS（组一/组三默认开）退役——现役初始 folds 全收
 * （client.js:986 useState 初值，星图 HUD 不折叠、就是首屏），默认态断言改为不喂 folds 种子、
 * 直接用 client.js 自己的初值（见「默认开合」块），夹具不跟实现双写。 */
const ALL_OPEN = { body: true, sense: true, memory: true, self: true, bounds: true, observatory: true }

const requireStub = (name) => {
  if (name !== 'react') throw new Error(`unexpected require(${JSON.stringify(name)})`)
  return reactStub
}

// ---------------------------------------------------------------- 加载
new Function('window', 'require', code)(fakeWindow, requireStub)
ok(spec && spec.id === 'dsh-remember', 'load({ id: "dsh-remember" }) 被调用')

const mod = spec.factory(requireStub)
ok(typeof mod.apply === 'function', 'exports.apply 是函数')
ok(Array.isArray(mod.inject) && mod.inject.includes('slots'), 'exports.inject 里带 slots')

// ---------------------------------------------------------------- 槽位（定案 E：识海是唯一入口，9.6 退役）
const registered = []
let slotName = ''
const fakeCtx = {
  slots: {
    inject: (name, fn) => {
      slotName = name
      return fn()
    },
    register: (opts, component) => {
      registered.push({ slot: slotName, opts, component })
      return () => {}
    },
  },
  effect: (fn) => fn(),
}
mod.apply(fakeCtx)
const hubSlot = registered.find((r) => r.opts?.id === 'dsh-shihai-hub')
const rememberSlot = registered.find((r) => r.opts?.id === 'dsh-remember')
ok(rememberSlot === undefined, 'dsh-remember 槽已退役（不再注册）')
ok(registered.length === 1, 'apply 只注册一个槽（识海，唯一入口）')
ok(hubSlot?.slot === 'settings.section' && hubSlot?.opts?.order === 9.0, '识海槽 order 9.0')
ok(hubSlot?.opts?.label?.() === '识海', "识海槽 label 是「识海」")
ok(hubSlot?.component === mod.HubSection, '识海槽组件就是 HubSection')

// ---------------------------------------------------------------- 表单（EDITABLE 全集 1:1 对表）
const status = {
  ok: true,
  plugin: { name: 'dsh-remember', version: '0.24.0', startedAt: new Date().toISOString(), uptimeMs: 1000, dataDir: 'C:\\tmp\\remember' },
  injection: { enabled: true, targetRoot: '', allowRoots: [], count: 0, lastAt: null, lastError: null, section: '', selfEnabled: true, selfSection: '', curiosityEnabled: true, curiositySection: '', knowledgeEnabled: true, knowledgeSection: '', habitEnabled: true, habitSection: '' },
  self: { slots: [], seeds: [{ key: 'identity', label: '我是谁' }, { key: 'cares', label: '我在意' }, { key: 'refuses', label: '我不做' }] },
  habits: { fast: [], candidates: [], limit: 3 },
  curiosity: { active: 0, thinking: 1, answered: 0, total: 1, limit: 3, list: [] },
  narration: { count: 3, lastAt: '2026-11-19T01:00:00.000Z', due: false, latest: { id: 'n_x1', at: '2026-11-19T01:00:00.000Z', refsCount: 2 } },
  wisdom: { count: 2, latest: { id: 'w_x1', at: '2026-11-19T01:10:00.000Z', seedId: 'r_x1' } },
  sprout: { today: 2, total: 7 },
  fast: {
    enabled: true,
    source: 'C:\\Users\\x\\.dsh-body\\body-events.jsonl',
    copied: 2,
    total: 2,
    pending: 1,
    byKind: { meal: 1, mood: 1 },
    recent: [
      { id: 'f_abc1234', kind: 'meal', text: '吃过中饭了，胃里踏实一点', at: '2026-11-03T01:00:00.000Z', when: '不久前', weighed: false },
      { id: 'f_def5678', kind: 'mood', text: '心里亮了一下', at: '2026-11-03T00:30:00.000Z', when: '一会儿前', weighed: true },
    ],
  },
  intent: {
    enabled: true,
    source: 'C:\\Users\\x\\.dsh-qq-bridge\\messages.jsonl',
    copied: 4,
    total: 3,
    byKind: { praise: 1, ask: 1, other: 1 },
    avgIntensity: 3.2,
    recent: [
      { id: 'i_abc1234', kind: 'praise', label: '夸', intensity: 4, text: '你真棒', at: '2026-11-06T02:00:00.000Z', when: '刚刚' },
      { id: 'i_def5678', kind: 'ask', label: '问', intensity: 3, text: '你醒着吗', at: '2026-11-06T01:50:00.000Z', when: '十分钟前' },
    ],
  },
  emotion: {
    enabled: true,
    dominant: 'warm',
    label: '被暖到',
    level: 0.402,
    levels: { warm: 0.402 },
    total: 2,
    lastAt: '2026-11-06T02:10:00.000Z',
    coefficients: {},
    events: 2,
    tunes: 1,
    note: '（上次的笔记）此刻我心里大概是：被暖到 0.40',
    recent: [
      { id: 'e_abc1234', emotion: 'warm', label: '被暖到', delta: 0.35, intensity: 3, source: 'intent', ref: 'i_abc1234', text: '他说了句暖心的话', at: '2026-11-06T02:10:00.000Z', when: '刚刚', weighed: false },
    ],
  },
  wake: {
    enabled: true,
    sessionId: 'session-bb00f425',
    cooldownMinutes: 30,
    kinds: ['threshold', 'missed'],
    beats: 42,
    lastWakeAt: '2026-11-05T05:25:52.000Z',
    lastText: '【身体】（演示铃）身体叫我醒，我醒了',
  },
  summary: { total: 1, alive: 1, sealed: 0, thought: 1, kinds: { fact: 1 }, topScore: 1 },
  nodes: [{ id: 'r_1', kind: 'fact', weight: 0.55, score: 0.9, at: new Date().toISOString(), when: '刚写下', text: '一条', thought: true }],
  // R1D-03 重钉（2026-11-29）：星图数据走 status.stars（服务端最小字段集，client.js:17/1050/1092）——
  // 占位星一条（无正文、无真实语料），钉「星图喂到数据」这条通路。
  stars: [{ id: 'r_1', kind: 'fact', weight: 0.55, activation: 0.9, sealed: false, private: false }],
  sealed: [],
  rawLines: 1,
  workspaces: [
    { id: 'w1', path: 'E:\\shihai-fixtures\\Plugin', title: 'Plugin', sessions: 2, isolated: false },
    { id: 'w2', path: 'E:\\shihai-fixtures\\dsh-fish\\home', title: '识海的家', sessions: 3, isolated: true },
  ],
  config: {
    effective: {
      enabled: true,
      targetRoot: 'E:\\shihai-fixtures\\Plugin',
      allowRoots: ['E:\\shihai-fixtures\\Plugin'],
      denyRoots: ['E:\\shihai-fixtures\\dsh-fish\\home'],
      injectLimit: 3,
      openLimit: 2,
      maxChars: 900,
      sectionOrder: 8720,
      maxTextLength: 2000,
      recallMaxChars: 8000,
      recallItemMax: 400,
      streamEnabled: true,
      streamSectionOrder: 8715,
      streamSectionMaxChars: 360,
      recallOrigin: true,
      sproutBodyEnabled: true,
      sproutBodyMinLevel: 0.5,
      sproutBodyCooldownMinutes: 10,
      sproutBodyDailyCap: 3,
      narrationEnabled: true,
      narrationIntervalDays: 7,
      narrationSectionOrder: 8662,
      narrationSectionMaxChars: 320,
      recallAudience: 'off',
      conditionsEnabled: true, // R2（R1D-08）：待众缘生产闸进夹具（新接表单，占位布尔）
      // R1D-03 重钉（2026-11-29）：新键进夹具（占位值，隐私纪律用「同伴」），守 formFrom/
      // formToPatch 对这批键的回落与可改（client.js:644/648-650/710/714-716）。
      companionName: '同伴',
      unsettledEnabled: true,
      unsettledSectionOrder: 8665,
      unsettledMaxChars: 240,
      selfEnabled: true,
      selfSectionOrder: 8660,
      selfMaxChars: 400,
      curiosityEnabled: true,
      curiositySectionOrder: 8670,
      curiosityMaxChars: 320,
      curiosityLimit: 3,
      knowledgeEnabled: true,
      knowledgeSectionOrder: 8676,
      knowledgeMaxChars: 480,
      knowledgeSectionLimit: 8,
      fastEnabled: true,
      fastSource: '',
      fastMaxEvents: 500,
      intentEnabled: true,
      intentSource: '',
      intentMaxEvents: 2000,
      wakeEnabled: true,
      wakeSessionId: 'session-bb00f425',
      wakeCooldownMinutes: 30,
      emotionEnabled: true,
      emotionTickMinutes: 1,
      emotionSectionEnabled: false,
      emotionSectionOrder: 8710,
      emotionMaxChars: 200,
      habitEnabled: true,
      habitSectionOrder: 8680,
      habitMaxChars: 320,
      habitLimit: 3,
      debug: false,
    },
    editable: Object.keys(EDITABLE),
  },
  paths: { config: 'C:\\tmp\\remember\\config.json', memory: 'C:\\tmp\\remember\\memory.json', lines: 'C:\\tmp\\remember\\lines.jsonl', log: 'C:\\tmp\\remember\\dsh-remember.log' },
  logs: ['启动'],
}

const form = mod.formFrom(status)
// R2（R1D-08）已修（2026-11-29）：留证钉撤回——conditionsEnabled（待众缘生产闸，
// lib/config.js:64，识别海路线图五）已补进 formFrom/formToPatch/emptyForm 三件套与
// 设置页开关行（组三 记，recallOrigin 之后照 unsettledEnabled 同族 toggle 样式），
// 面板改得动了。口径改回 1:1 对表：formFrom 键集 == EDITABLE 全集（无缺无凭空），
// formToPatch 与 formFrom 1:1——今后再漂（加键漏接/撤键残留）本断言即红。
const editableKeys = EDITABLE_KEYS
const formKeys = Object.keys(form).sort()
const missingFromForm = editableKeys.filter((k) => !formKeys.includes(k))
const inventedByForm = formKeys.filter((k) => !editableKeys.includes(k))
ok(missingFromForm.length === 0 && inventedByForm.length === 0,
  `formFrom 键集 == EDITABLE 全集 1:1（${editableKeys.length} 键，无缺无凭空；R1D-08 已修，留证钉撤回）`)
const patchKeys = Object.keys(mod.formToPatch(form)).sort()
ok(JSON.stringify(patchKeys) === JSON.stringify(formKeys), 'formToPatch 键集与 formFrom 1:1（保存不打折不增税，== EDITABLE 全集）')

ok(form.enabled === true, 'formFrom: enabled')
ok(form.targetRoot === 'E:\\shihai-fixtures\\Plugin', 'formFrom: targetRoot')
ok(form.injectLimit === '3' && form.openLimit === '2', 'formFrom: 数字变字符串')
const patch = mod.formToPatch(form)
ok(patch.enabled === true && patch.targetRoot === 'E:\\shihai-fixtures\\Plugin', 'formToPatch: 基础键')
ok(Array.isArray(patch.allowRoots) && patch.allowRoots.length === 1, 'formToPatch: allowRoots 变数组')
ok(mod.formToPatch({ ...form, allowRoots: '  \n , ', injectLimit: '' }).injectLimit === '', 'numOrClear: 清空数字 = 回默认')

// 新四套键的回落与可改
ok(form.streamEnabled === true && form.streamSectionOrder === '8715' && form.streamSectionMaxChars === '360', 'formFrom: 瀑流三键')
const streamPatch = mod.formToPatch({ ...form, streamEnabled: false, streamSectionOrder: '8700', streamSectionMaxChars: '500' })
ok(streamPatch.streamEnabled === false && streamPatch.streamSectionOrder === '8700' && streamPatch.streamSectionMaxChars === '500', 'formToPatch: 瀑流能关、顺序字数能改')
ok(form.sproutBodyEnabled === true && form.sproutBodyMinLevel === '0.5' && form.sproutBodyCooldownMinutes === '10' && form.sproutBodyDailyCap === '3', 'formFrom: 执受四键')
ok(form.sproutBodyFeelCooldownMinutes === '30' && form.sproutBodyDailyTotalCap === '12', 'formFrom: 同感冷却/全局日帽（C-amend）')
const sproutAmendPatch = mod.formToPatch({ ...form, sproutBodyFeelCooldownMinutes: '60', sproutBodyDailyTotalCap: '20' })
ok(sproutAmendPatch.sproutBodyFeelCooldownMinutes === '60' && sproutAmendPatch.sproutBodyDailyTotalCap === '20', 'formToPatch: 同感冷却/全局日帽能改')
const sproutPatch = mod.formToPatch({ ...form, sproutBodyEnabled: false, sproutBodyMinLevel: '0.7', sproutBodyCooldownMinutes: '30', sproutBodyDailyCap: '5' })
ok(sproutPatch.sproutBodyEnabled === false && sproutPatch.sproutBodyMinLevel === '0.7' && sproutPatch.sproutBodyCooldownMinutes === '30' && sproutPatch.sproutBodyDailyCap === '5', 'formToPatch: 执受四键能改')
ok(form.narrationEnabled === true && form.narrationIntervalDays === '7' && form.narrationSectionOrder === '8662' && form.narrationSectionMaxChars === '320', 'formFrom: 思量四键')
ok(form.recallOrigin === true && form.recallAudience === 'off', 'formFrom: 缘起链默认开、谁在听默认 off')
ok(mod.formToPatch({ ...form, recallAudience: 'hard' }).recallAudience === 'hard', 'formToPatch: 谁在听能改 hard')

// R1D-03 重钉（2026-11-29）：新键 companionName（同伴名，占位「同伴」）与 unsettled 三键
// 已进 EDITABLE 且表单已接（client.js:559/563-565/644/648-650/710/714-716）——补上与
// 瀑流/执受同款的回落与可改断言（原 smoke 停在这批键之前）。
ok(form.companionName === '同伴', 'formFrom: 同伴名键（占位「同伴」，隐私纪律）')
ok(form.unsettledEnabled === true && form.unsettledSectionOrder === '8665' && form.unsettledMaxChars === '240', 'formFrom: 还没定三键')
const unsettledPatch = mod.formToPatch({ ...form, companionName: '  同伴  ', unsettledEnabled: false, unsettledSectionOrder: '8675', unsettledMaxChars: '260' })
ok(unsettledPatch.companionName === '同伴' && unsettledPatch.unsettledEnabled === false && unsettledPatch.unsettledSectionOrder === '8675' && unsettledPatch.unsettledMaxChars === '260', 'formToPatch: 还没定三键能改、同伴名去空白')

// R2（R1D-08）：待众缘生产闸键的回落与可改（新接表单三件套）
ok(form.conditionsEnabled === true, 'formFrom: 待众缘生产闸默认开（R1D-08 补读，与 index.js 默认同口径）')
ok(mod.formToPatch({ ...form, conditionsEnabled: false }).conditionsEnabled === false, 'formToPatch: 待众缘生产闸能关（R1D-08 补写）')
ok(mod.emptyForm().conditionsEnabled === true, 'emptyForm: 待众缘生产闸默认在位（R1D-08）')

// 既有键回归（抽查）
ok(form.selfEnabled === true && form.selfSectionOrder === '8660', 'formFrom: 自我层键')
ok(form.habitLimit === '3' && form.curiosityLimit === '3', 'formFrom: 习惯/好奇上限')
ok(form.knowledgeEnabled === true && form.knowledgeSectionOrder === '8676' && form.knowledgeMaxChars === '480' && form.knowledgeSectionLimit === '8', 'formFrom: 知识四键')
ok(mod.formToPatch({ ...form, knowledgeEnabled: false, knowledgeSectionLimit: '12' }).knowledgeSectionLimit === '12', 'formToPatch: 知识四键能改')
ok(form.fastEnabled === true && form.fastMaxEvents === '500', 'formFrom: 快层键')
ok(form.intentMaxEvents === '2000' && form.emotionTickMinutes === '1' && form.wakeCooldownMinutes === '30', 'formFrom: 意图/情绪/叫醒键')
const fastPatch = mod.formToPatch({ ...form, fastSource: '  D:\\x\\events.jsonl  ' })
ok(fastPatch.fastSource === 'D:\\x\\events.jsonl', 'formToPatch: 路径去空白')
ok(mod.formToPatch({ ...form, wakeSessionId: null }).wakeSessionId === '', 'formToPatch: 会话空着就是空字符串')

// roots 回归
ok(form.denyRoots === 'E:\\shihai-fixtures\\dsh-fish\\home', 'formFrom: denyRoots 一行一个')
ok(JSON.stringify(mod.rootsOf(form)) === JSON.stringify(['E:\\shihai-fixtures\\dsh-fish\\home']), 'rootsOf: 读出隔离目录')
const added = mod.toggleRoot(form.denyRoots, 'D:\\work\\测试')
ok(added.split('\n').length === 2 && added.endsWith('D:\\work\\测试'), 'toggleRoot: 没勾的路径会加上')
ok(mod.toggleRoot(added, 'E:\\shihai-fixtures\\dsh-fish\\home') === 'D:\\work\\测试', 'toggleRoot: 再点一次就取消')

// ---------------------------------------------------------------- 记得段渲染
const flat = (node) => {
  if (node == null) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(flat).join('')
  const own = typeof node.children?.length === 'number' ? node.children : []
  return (node.props?.children ? [node.props.children] : []).map(flat).join('') + own.map(flat).join('')
}
const walk = (node, out = []) => {
  if (node == null || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    node.forEach((n) => walk(n, out))
    return out
  }
  out.push(node)
  for (const c of node.children ?? []) walk(c, out)
  if (node.props?.children) walk(node.props.children, out)
  return out
}

const tree = render()
ok(flat(tree).includes('正在读…'), '还没有数据时显示「正在读…」')

// 有数据、全折开：星图 HUD + 五组 + 观测台
// R1D-03 重钉（2026-11-29）：种子按现役 useState 序对位（client.js:916-925/986-989）——
// 星图重设计把 selectedId/showPrivate 顶进 5/6 位，folds 落到第 8 位；旧 8 连数组把
// fold 种子喂给了 selectedId，folds 恒 false，「全折开」从未发生（30 红的主因）。
// 位序：0=status 1=error 2=form 3=busy 4=note 5=selectedId 6=showPrivate 7=folds 8=test 9=testBusy。
const withData = render([status, '', form, false, '', '', false, ALL_OPEN, null, false])
const text2 = flat(withData)

// 退役断言：standalone 的「记得」文本节点零出现（「我记得的」不算——那是段的正文）
const standaloneRemember = walk(withData).filter((n) => typeof n === 'string' && n.trim() === '记得')
ok(standaloneRemember.length === 0, 'label「记得」零出现（退役；「我记得的」等正文不算）')

// R1D-03 重钉（2026-11-29）：旧「总览卡」升维成识海星图 HUD（client.js:1046-1141）——Canvas 星海
// + 四周面板（身体/账本/时间线/星档案），总开关/保存/自检上顶栏。防的回归类型不变：
// 首屏总览在场、版本/账本用 status 现有字段、活性行四机制、总开关显著可勾、深观层默认隐。
ok(text2.includes('星档案') && text2.includes('时间线') && text2.includes('悬停看是谁、点击看档案'), '星图 HUD 在首屏（星档案/时间线/悬停说明三锚点；旧「总览」卡退役）')
ok(text2.includes('识海开着，一切正常'), '健康行：开着一切正常（hudBlock 顶栏口径，原「● 开着」版退役，client.js:1077-1078）')
ok(text2.includes('dsh-remember 0.24.0 · 挂载 0 次'), '版本行用 status.plugin.version + injection.count（顶栏，client.js:1079）')
ok(text2.includes('总 1') && text2.includes('活着 1') && text2.includes('按住 0') && text2.includes('原话 1 行'), '账本行：HUD 徽章用 summary.total/alive/sealed + rawLines（client.js:1105-1108）')
ok(/思量 3 条（链头 \d{2}-\d{2} \d{2}:\d{2}）/.test(text2), '活性行：思量链头时间（fmtWhen 本地时区格式，client.js:1031；id 形态归观测台思量链行）')
ok(text2.includes('思量 3 条'), '活性行：思量计数（status.narration）')
ok(text2.includes('智 2 条'), '活性行：智计数（status.wisdom）')
ok(text2.includes('执受今日 2 次'), '活性行：执受今日次数（status.sprout，宿主新字段）')
ok(text2.includes('瀑流段 挂'), '活性行：瀑流段挂/关')
ok(text2.includes('总开关'), '总开关提升到顶栏（hudBlock Switch，原「总开关：账本开着」退役，client.js:1081）')
ok(walk(withData).some((n) => typeof n.type === 'function' && n.props?.stars?.length === 1), '星图以组件元素挂载（自有钩子作用域——白屏二修的钉，client.js:1088-1092）且喂到 status.stars')
const checkboxes = walk(withData).filter((n) => n.type === 'input' && n.props?.type === 'checkbox')
ok(checkboxes.length >= 1 && checkboxes[0]?.props?.checked === true, '总开关复选框在顶栏（首个 checkbox，checked 随 form.enabled，client.js:1081/211-218）')
ok(text2.includes('自检'), '「自检」在顶栏（原「测一下：读写通不通」退役，client.js:1083）')
ok(text2.includes('深观层：隐') && !text2.includes('深观层：显形中') && !text2.includes('同伴的钥匙'), '深观层默认隐入背景（showPrivate=false，提示文案不出现，client.js:1113-1115）')

// 五组齐 + 组头白话
for (const t of ['组一 身心之间', '组二 感', '组三 记', '组四 我与思', '组五 界']) {
  ok(text2.includes(t), `五组齐：${t}`)
}
ok(text2.includes('身体和识之间的三根线：抄送、叫醒、心头一动。'), '组一組头白话')
ok(text2.includes('机器从真事里认情绪、认事——认出来的只是笔记，不接管嘴。'), '组二组头白话')
ok(text2.includes('账本的旋钮：挂几条、给多少字、截在哪。'), '组三组头白话')
ok(text2.includes('我是谁、我在想什么、我明白了什么——这些的旋钮都在这。'), '组四组头白话')
ok(text2.includes('谁在听、谁能进——信任的边界。'), '组五组头白话')

// 新键 hint 抽样（四套）
ok(text2.includes('执受反射弧——带情绪的现行通知身体（心头一动）'), '组一：执受 toggle hint')
ok(text2.includes('染色门浓度线'), '组一：染色门浓度线 hint')
ok(text2.includes('同一种感觉两次播报的最小间隔——「心头一暖」说一次就够了'), '组一：同感冷却 hint（C-amend）')
ok(text2.includes('所有种子合计的全局日帽'), '组一：全局日帽 hint（C-amend）')
ok(text2.includes('挂「思量」段（恒审思量是我的动作，系统只给时机）'), '组四：思量 toggle hint')
// R1D-03 重钉（2026-11-29）：companionName / unsettled 三键的表单行抽样（新键已接 UI，
// client.js:1400/1404-1406；原 smoke 停在这批键之前）。
ok(text2.includes('她的名字') && text2.includes('挂「还没定的」这一段（doubt＋open 合一个摊位，固定晒一条）'), '组四：同伴名/还没定 新键表单行在场')
ok(text2.includes('挂「昨日之流」段（读侧聚合，同 UTC 日缓存）'), '组三：瀑流 toggle hint')
ok(text2.includes('待众缘生产闸：关掉即回纯凸组合'), '组三：待众缘生产闸开关行在场（R1D-08）')
ok(text2.includes('recall 行尾带缘起链（x 前因「…」想起 + 机读 origins）'), '组三：缘起链 hint')
ok(text2.includes('off（全可见，现状）'), '组五：谁在听三选一（off）')
ok(text2.includes('hard（别的场不翻出来）'), '组五：谁在听三选一（hard）')

// 默认开合（R1D-03 重钉 2026-11-29）：两层现役变化一起钉——
// ① 开合用 className 表达：foldSection 恒渲染 '▶'，开 = 'shihai-card shihai-fold open'
//    （CSS 旋转，client.js:535-544/122-123）；'▾/▸' 字形退役。
// ② 初始 folds 全收（client.js:986 useState 初值）：星图 HUD（不折叠）就是首屏，
//    五组与观测台初始全收；旧「组一/组三默认开」退役。
//    不喂 folds 种子（第 8 位缺省）→ 直接用 client.js 的初始值，夹具不跟实现双写。
const foldNodes = (tree) => walk(tree).filter((n) => typeof n?.props?.className === 'string' && n.props.className.startsWith('shihai-card shihai-fold'))
const foldOpen = (tree, title) => {
  const n = foldNodes(tree).find((f) => flat(f.children?.[0]?.children?.[1] ?? '') === title)
  return !!n && String(n.props.className).split(' ').includes('open')
}
const defaultTree = render([status, '', form, false, '', '', false])
ok(foldOpen(defaultTree, '组一 身心之间') === false, '组一默认收（初始全收，星图 HUD 是首屏）')
ok(foldOpen(defaultTree, '组二 感') === false, '组二默认收')
ok(foldOpen(defaultTree, '组三 记') === false, '组三默认收（初始全收，星图 HUD 是首屏）')
ok(foldOpen(defaultTree, '组四 我与思') === false, '组四默认收')
ok(foldOpen(defaultTree, '组五 界') === false, '组五默认收')
ok(!flat(defaultTree).includes('快层还是空的'), '观测台收着的时候卡片不渲染')

// 观测台三行（定案 E 增补）
ok(text2.includes('思量链'), '观测台：思量链行')
ok(text2.includes('链长 3'), '观测台：思量链带链长')
ok(text2.includes('从 r_x1 提炼'), '观测台：智行带 latest.seedId')
ok(text2.includes('今日 2 次 · 累计 7 次'), '观测台：执受行今日/累计（status.sprout）')

// 观测台既有卡（抽查回归）
ok(text2.includes('习惯与快通路'), '观测台：习惯卡还在')
ok(text2.includes('快层（身体那边秒级发生的事）'), '观测台：快层卡还在')
ok(text2.includes('意图层（机器从聊天里认出来的事）'), '观测台：意图卡还在')
ok(text2.includes('情绪流（上次的笔记，不是现在必须摆出的样子）'), '观测台：情绪卡还在')
ok(text2.includes('叫醒（身体越过线自动叫醒）'), '观测台：叫醒卡还在')
ok(text2.includes('账本损坏时') === false && !text2.includes('账本读不出能认的账'), '账本健康时不亮红灯')
// 种子对位同 withData（R1D-03 重钉 2026-11-29）；账本红灯卡在 hudBlock，折叠态无关。
const brokenLedger = render([{ ...status, ledger: { broken: true, backupOk: true } }, '', form, false, '', '', false, ALL_OPEN, null, false])
ok(flat(brokenLedger).includes('账本读不出能认的账'), '账本损坏时总览亮红灯')

// ---------------------------------------------------------------- 灯纪律（HubSection 纯函数）
const hubStatuses = {
  remember: { j: { ok: true, plugin: { version: '0.24.0' }, summary: { total: 42 } } },
  bridge: { j: { ok: true, plugin: { version: '0.9.1' }, running: true } },
  body: { error: 'HTTP 503' },
  family: { j: { ok: true, family: { at: new Date().toISOString(), children: [{ name: 'S1', mode: 'owned', alive: true }, { name: 'S2', mode: 'owned', alive: true }] } } },
}
const pills = mod.hubPills(hubStatuses)
ok(pills.length === 4, 'hubPills: 四盏灯（R11 批 F 二批：家族心跳徽章入列）')
ok(pills[0].ok === true && pills[0].note === '账本 42 条', 'hubPills: 记忆灯看账本条数')
ok(pills[1].ok === true && pills[1].note === '桥接着', 'hubPills: 桥灯看 running')
ok(pills[2].ok === false && pills[2].note === '在 DSH 侧跑（状态面过渡期 503）', 'hubPills: 503 过渡期=器官在宿主侧跑（R11 换轴注记），不连坐')
ok(pills[3].ok === true && pills[3].note.includes('S1 ✓') && pills[3].note.includes('S2 ✓'), 'hubPills: 家族灯看监督器心跳（children 逐件）')
// R1D-03 重钉（2026-11-29）：空结果口径诚实化——没读到过这一路（面板刚挂载、首拍未回）
// 说「正在读…」，不再冤枉成「没起来」（client.js:1510-1512）。原「diag 三分支」回归钉
// 保留并补全：error（超时→在跑响应慢 / 其余→没起来，client.js:1517-1521）、
// ok:false（client.js:1523）三分支各有钉。
const emptyPill = mod.hubPills({})[0]
ok(emptyPill.ok === false && emptyPill.note === '正在读…', 'hubPills: 什么都没有=正在读（诚实化，没读到≠没起来）')
ok(/在跑，状态响应慢/.test(mod.hubPills({ remember: { error: 'signal timed out' } })[0].note), 'hubPills: 超时=在跑响应慢（不冤枉插件）')
ok(mod.hubPills({ remember: { j: { ok: false, error: 'boom' } } })[0].note.startsWith('没起来（ok:false'), 'hubPills: ok:false=没起来（三分支之 ok:false）')

const hubEff = {
  enabled: true,
  httpToken: '已配置（不回显）',
  meals: [{ at: 1 }],
  allowRoots: ['E:\\a', 'E:\\b'],
  replyMaxChars: 900,
  staleSeconds: 3600,
}
const { rows: hubR, hidden: hubHidden } = mod.hubRows(hubEff, { staleSeconds: 300 }, null)
ok(hubR.length === 4 && hubHidden === 2, 'hubRows: 密钥和复杂值不搬进来（HUB_SENSITIVE 不回显）')
ok(hubR.find((r) => r.key === 'staleSeconds')?.overridden === true, 'hubRows: overrides 里改过的标记「已改」')
const hubForm = mod.hubFormFrom(hubR)
ok(hubForm.allowRoots === 'E:\\a，E:\\b', 'hubFormFrom: 列表摊平成逗号串')
const hubP = mod.hubPatch(hubR, { ...hubForm, enabled: false, allowRoots: 'E:\\a、E:\\c、' })
ok(hubP.enabled === false, 'hubPatch: 布尔翻转收进 patch')
ok(JSON.stringify(hubP.allowRoots) === JSON.stringify(['E:\\a', 'E:\\c']), 'hubPatch: 顿号拆回去')
ok(Object.keys(mod.hubPatch(hubR, hubForm)).length === 0, 'hubPatch: 原样表单 = 空 patch（改哪存哪）')

// ---------------------------------------------------------------- 识海整页渲染（15 个 useState：hub×5 + 记得段×10）
// R1D-03 重钉（2026-11-29）：按现役 useState 序对位（假 react 里只有 useState 占种子）——
//   HubSection（client.js:1585-1592）：0=res 1=skyOpen 2=flip 3=cfgs 4=open；
//   RememberSection 续挂（client.js:916-925/986-989，client.js:1795 直调续挂）：
//     5=status 6=error 7=form 8=busy 9=note 10=selectedId 11=showPrivate
//     12=folds（缺省=初始全收）13=test 14=testBusy。
// skyOpen 钉 false：全屏 iframe 覆盖层不进冒烟树；folds 缺省 → 记得段按初始全收渲染。
hubStatuses.family = { j: { ok: true, family: { at: new Date().toISOString(), children: [{ name: '识海服务(12741)', mode: 'owned', alive: true }, { name: '壳(12742+身体托管)', mode: 'owned', alive: true }] } } }
const fullSeed = [hubStatuses, false, {}, {}, {}, status, '', form, false, '', '', false]
hookSeed = fullSeed
hookCalls = 0
const hubText = flat(mod.HubSection())
ok(hubText.includes('识海'), '识海标题（唯一入口）')
ok(hubText.includes('状态灯每 5 秒自刷'), '状态灯行（5 秒纪律）')
ok(hubText.includes('在 DSH 侧跑（状态面过渡期 503）'), '身体的灯 503 过渡期如实给原因（R11 换轴注记）')
ok(hubText.includes('总开关'), '桥/身的总开关块还在（bridge/body 部分不动）')
ok(hubText.includes('饭钱到线自动添饭'), '身体的总开关是 topUpEnabled')
// R1D-03 重钉（2026-11-29）：「总览在场」加钉顶栏健康锚点——证明内嵌 RememberSection 真渲染出了
// 数据态而不是早退（dryrun-client 那条「内嵌段早退」路径的防回归锚，client.js:1795）。
ok(hubText.includes('总览') && hubText.includes('识海开着，一切正常'), '识海整页里记得段的总览在场（合并完成；顶栏健康锚点证内嵌段真渲染）')
ok(hubText.includes('组一 身心之间'), '识海整页里五组在场')
ok(!hubText.includes('识海总控'), '旧「识海总控」标题退役')
ok(!hubText.includes('总开关（每次开头挂几行记忆）'), 'HUB_MASTER 的 remember 键映射退役（单一事实源）')
// R1D-03 重钉（2026-11-29）：白屏双雷的负向钉补全——既不在「正在读…」早退、也不在
// 「连不上」早退（error 槽被污染就是白屏二的形状，client.js:921-925/1004-1012）。
ok(hubText.includes('正在读') === false && !hubText.includes('连不上'), '整页渲染不缺数据（不早退：既不在读也没连不上）')

// 代码纪律：轮询/超时/保存流的字符串还在源码里
// R1D-03 重钉（2026-11-29）：闸 4s→8s——三路 /status 串行错峰热修，旧 4 秒在宿主单线程
// 排队时成片超时（client.js:1596-1605）。正反双向钉：8 秒在场、4 秒绝迹。
ok(!code.includes('AbortSignal.timeout(4000)') && code.includes('AbortSignal.timeout(8000)'), '灯轮询带 8 秒超时（AbortSignal.timeout(8000)，旧 4 秒退役）')
ok(code.includes('setInterval(poll, 5000)'), '灯 5 秒自刷（setInterval(poll, 5000)）')
ok(code.includes('setInterval(load, 5000)'), '记得段 5 秒自刷（setInterval(load, 5000)）')
ok(code.includes('dsh-shihai:config-changed'), 'CustomEvent 保存流还在（改哪存哪同步）')
ok(code.includes("HUB_SENSITIVE = /token|secret|password/i"), '密钥不回显的口径还在')
ok(!code.includes("order: 9.6"), 'order 9.6 的注册代码已删除')

// ---------------------------------------------------------------- 收尾
if (failures) {
  console.error(`\n${failures} 项没过`)
  process.exit(1)
}
console.log('\nclient smoke: 全过')
