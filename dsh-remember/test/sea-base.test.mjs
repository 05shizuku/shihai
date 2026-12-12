import test from 'node:test'
import assert from 'node:assert/strict'

import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  SEA_CONFIG_VERSION,
  SEA_SECTION_ORDER,
  createGuard,
  createInjection,
  createLifecycle,
  createSeaBase,
  defaultSeaConfig,
  isAllowed,
  isUnder,
  loadSeaConfig,
  normPath,
  normalizeRoots,
  normalizeSeaConfig,
  patchSeaConfig,
  saveSeaConfig,
  scopeOk,
  sharedSeaBase,
} from '../../core/sea-base.mjs'

// 临时目录：每个用例自建自清，不碰任何真实数据目录（红线：不写别人家）。
function makeTmp() {
  const dir = mkdtempSync(join(tmpdir(), 'sea-base-test-'))
  return dir
}

// ---------------------------------------------------------------------------
// 统一配置
// ---------------------------------------------------------------------------

test('出厂配置：version=1、统一注入序 12 段、隔离全空、三器官带开关（§2.2）', () => {
  const cfg = defaultSeaConfig()
  assert.equal(cfg.sea.version, SEA_CONFIG_VERSION)
  assert.equal(cfg.sea.version, 1)
  assert.deepEqual(cfg.sea.sessions.targetSessionIds, [], '出厂不钉会话——部署数据由 M6 迁移搬进来')
  assert.deepEqual(cfg.sea.isolation, { allowRoots: [], denyRoots: [], targetRoot: '' }, '出厂不收窄')
  assert.deepEqual(
    cfg.sea.injection.order,
    { time: 1000, self: 1100, narration: 1200, unsettled: 1300, curiosity: 1400, habit: 1500, stream: 1600, emotion: 1700, body: 1800, reach: 1900, ledger: 2000, note: 2001 },
    '统一注入序出厂表（§2.3）：时间最前、分寸在账本后',
  )
  assert.equal(cfg.organs.body.enabled, true)
  assert.equal(cfg.organs.remember.enabled, true)
  assert.equal(cfg.organs.remember.auditEnabled, true, '三器官开关出厂全开（§2.2）')
  assert.equal(cfg.organs.reach.enabled, true)
  // 出厂表是深拷贝：改返回值不污染出厂常量
  cfg.sea.injection.order.time = 9999
  assert.equal(SEA_SECTION_ORDER.time, 1000, '出厂表不被调用方改动污染')
})

test('normalize：手改坏的配置回落默认，不抛、不让整段悄悄关掉（sanitizeCfg 精神）', () => {
  const cfg = normalizeSeaConfig({
    sea: {
      version: 'abc',
      sessions: { targetSessionIds: '不是数组' },
      isolation: { targetRoot: 42, allowRoots: ['E:\\好\\目录', 123, null, '  '], denyRoots: '也不是数组' },
      injection: { order: { time: '2000', self: 'NaN', body: 50000, 乱写的: 7, 坏段名: 'abc' } },
    },
    organs: { remember: { enabled: 'yes' }, 新器官: { enabled: false, 自带键: 1 } },
  })
  assert.equal(cfg.sea.version, 1, 'version 非数字回落')
  assert.deepEqual(cfg.sea.sessions.targetSessionIds, [], '非数组回落')
  assert.equal(cfg.sea.isolation.targetRoot, '', '数字 targetRoot 回落空')
  assert.deepEqual(cfg.sea.isolation.allowRoots, ['E:\\好\\目录'], 'roots 滤掉非字符串和空串')
  assert.deepEqual(cfg.sea.isolation.denyRoots, [], '非数组回落')
  assert.equal(cfg.sea.injection.order.time, 2000, '数字字符串收')
  assert.equal(cfg.sea.injection.order.self, 1100, 'NaN 回落默认')
  assert.equal(cfg.sea.injection.order.body, 9999, '超界 clamp 到 9999（现行段序口径）')
  assert.equal(cfg.sea.injection.order['乱写的'], 1000, '表外段名也守 1000–9999 段序口径（clamp 同一杆秤）')
  assert.ok(!('坏段名' in cfg.sea.injection.order), '表外的非数字段名不收')
  assert.equal(cfg.organs.remember.enabled, true, 'enabled 拿到非布尔回落 true')
  assert.equal(cfg.organs.新器官.enabled, false, '出厂表之外的器官结构保住')
  assert.equal(cfg.organs.新器官.自带键, 1, '新器官私有键透传（先落配置后落代码的窗口期）')
  // 完全的垃圾输入也不抛
  assert.equal(normalizeSeaConfig(null).sea.version, 1)
  assert.equal(normalizeSeaConfig('垃圾').sea.version, 1)
  assert.equal(normalizeSeaConfig(42).organs.remember.enabled, true)
})

test('load/save round-trip + BOM 剥离 + 坏 JSON 粘上一份好的（ADR-0007 病根堵在读口）', async () => {
  const dir = makeTmp()
  try {
    const file = join(dir, 'sea-config.json')
    const logs = []
    // 文件不存在 = 全出厂
    const first = loadSeaConfig(file, { log: (m) => logs.push(m) })
    assert.equal(first.fromDisk, false)
    assert.equal(first.cfg.sea.version, 1)

    // round-trip：存了再读，配置不变形
    const cfg = defaultSeaConfig()
    cfg.sea.isolation.denyRoots = ['D:\\work\\测试']
    cfg.sea.sessions.targetSessionIds = ['session-4e5151cc-1380-4dd7-9632-b654f9ebcf0b']
    cfg.organs.remember.enabled = false
    saveSeaConfig(file, cfg)
    const second = loadSeaConfig(file)
    assert.equal(second.fromDisk, true)
    assert.deepEqual(second.cfg.sea.isolation.denyRoots, ['D:\\work\\测试'])
    assert.deepEqual(second.cfg.sea.sessions.targetSessionIds, ['session-4e5151cc-1380-4dd7-9632-b654f9ebcf0b'])
    assert.equal(second.cfg.organs.remember.enabled, false)

    // BOM 剥离（批 D2 家族）：记事本存一次带 BOM 的配置，隔离名单不能静默放空
    const raw = readFileSync(file, 'utf8')
    writeFileSync(file, '\uFEFF' + raw, 'utf8')
    const bom = loadSeaConfig(file)
    assert.deepEqual(bom.cfg.sea.isolation.denyRoots, ['D:\\work\\测试'], '带 BOM 的配置照常读出 denyRoots')

    // 坏 JSON：亮日志 + 粘住上一份好的
    writeFileSync(file, '{ 坏掉的', 'utf8')
    const broken = loadSeaConfig(file, { log: (m) => logs.push(m) })
    assert.equal(broken.cfg.sea.isolation.denyRoots.length, 1, '坏盘粘上一份好的')
    assert.ok(logs.some((m) => m.includes('sea-config 解析失败')), '解析失败要出声，不静默')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('热读窗口：2 秒内不重读盘，配置 cache 语义与 runtime-init REFRESH_MS 同源', () => {
  const dir = makeTmp()
  try {
    const file = join(dir, 'sea-config.json')
    const cache = { at: 0, value: null }
    const cfg = defaultSeaConfig()
    saveSeaConfig(file, cfg)
    const t0 = 1_000_000
    const a = loadSeaConfig(file, { now: t0, cache })
    assert.equal(a.fromDisk, true)
    assert.equal(cache.value, a.cfg)
    // 窗口内：直接还 cache，不再读盘（盘上被改了也看不见——与现行热读同口径）
    writeFileSync(file, '{"sea":{"version":99}}', 'utf8')
    const b = loadSeaConfig(file, { now: t0 + 1000, cache })
    assert.equal(b.cfg.sea.version, 1, '窗口内吃 cache')
    // 窗口外：重读盘
    const c = loadSeaConfig(file, { now: t0 + 2001, cache })
    assert.equal(c.cfg.sea.version, 99, '窗口外重读盘')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('patchSeaConfig：认识的键收下并给生效值，不认识的当场拒并说为什么（applyConfigPatch 契约）', () => {
  const cfg = defaultSeaConfig()
  const r = patchSeaConfig(cfg, {
    'sea.isolation.targetRoot': 'D:\\work\\测试',
    'sea.isolation.denyRoots': 'E:\\a\\b，E:\\c\\d',
    'sea.sessions.targetSessionIds': ['session-abc'],
    'sea.injection.order.time': 900,
    'organs.reach.enabled': false,
    '我乱写的': 1,
  })
  assert.equal(r.ok, true)
  assert.equal(r.cfg.sea.isolation.targetRoot, 'D:\\work\\测试')
  assert.deepEqual(r.cfg.sea.isolation.denyRoots, ['E:\\a\\b', 'E:\\c\\d'], 'roots 全角分隔符也认（批 D3 同源）')
  assert.deepEqual(r.cfg.sea.sessions.targetSessionIds, ['session-abc'])
  assert.equal(r.cfg.sea.injection.order.time, 1000, '900 低于段序下限 clamp 回 1000')
  assert.equal(r.cfg.organs.reach.enabled, false)
  assert.equal(r.accepted.length, 5)
  assert.equal(r.rejected.length, 1)
  assert.equal(r.rejected[0].key, '我乱写的')
  assert.ok(r.rejected[0].why)
  // 空 patch = 什么都没改，不算成功
  const empty = patchSeaConfig(cfg, {})
  assert.equal(empty.ok, false, '空 patch ok:false（改不动不算成功）')
  // 类型错拒
  const bad = patchSeaConfig(cfg, { 'organs.reach.enabled': '也许' })
  assert.equal(bad.ok, false)
  assert.ok(bad.rejected.some((x) => x.why.includes('true 或 false')))
  // version 不给改
  const ver = patchSeaConfig(cfg, { 'sea.version': 2 })
  assert.equal(ver.ok, false)
  assert.ok(ver.rejected.some((x) => x.key === 'sea.version'))
})

test('patchSeaConfig：organs 私有键走 organSchemas 白名单（M2-M4 迁移时喂 EDITABLE）', () => {
  const cfg = defaultSeaConfig()
  const schemas = { remember: { auditSchedule: 'number', recallAudience: 'enum:off,soft,hard' } }
  const r = patchSeaConfig(cfg, { 'organs.remember.auditSchedule': 7, 'organs.remember.recallAudience': 'soft' }, { organSchemas: schemas })
  assert.equal(r.ok, true)
  assert.equal(r.cfg.organs.remember.auditSchedule, 7)
  assert.equal(r.cfg.organs.remember.recallAudience, 'soft')
  // 白名单外的私有键拒
  const bad = patchSeaConfig(cfg, { 'organs.remember.没进白名单': 1 }, { organSchemas: schemas })
  assert.equal(bad.ok, false)
  assert.ok(bad.rejected.some((x) => x.why === '这个键不让改'))
  // 枚举白名单外的值拒
  const enumBad = patchSeaConfig(cfg, { 'organs.remember.recallAudience': 'always' }, { organSchemas: schemas })
  assert.equal(enumBad.ok, false)
  assert.ok(enumBad.rejected.some((x) => x.why.includes('off / soft / hard')))
})

// ---------------------------------------------------------------------------
// 注入装配器
// ---------------------------------------------------------------------------

test('注入装配：乱序登记按 order 出列，同序按登记先后稳定（挂进 prompt 的顺序要稳定）', () => {
  const inj = createInjection()
  inj.add('c', 3000, () => '丙')
  inj.add('a', 1000, () => '甲')
  inj.add('d', 2000, () => '丁')
  inj.add('b', 2000, () => '乙')
  assert.deepEqual(
    inj.list().map((s) => s.name),
    ['a', 'd', 'b', 'c'],
    'order 升序；同为 2000 时 d 在 b 前（先登记的在前，同序稳定）',
  )
  const out = inj.assemble()
  assert.deepEqual(
    out.map((s) => s.name),
    ['a', 'd', 'b', 'c'],
  )
  assert.deepEqual(
    out.map((s) => s.text),
    ['甲', '丁', '乙', '丙'],
  )
})

test('注入装配：同名覆盖（最后一次登记的赢）+ remove + dispose 闭包真移除', () => {
  const inj = createInjection()
  const off1 = inj.add('dsh-remember:time', 1000, () => '旧时间')
  const off2 = inj.add('dsh-remember:time', 1000, () => '新时间')
  assert.equal(inj.assemble().length, 1, '同名只剩一段')
  assert.equal(inj.assemble()[0].text, '新时间')
  assert.equal(typeof off1, 'function')
  off1() // 旧 dispose 也能摘掉这一段
  assert.equal(inj.get('dsh-remember:time'), null, '旧 dispose 摘掉的是同名段（内容由最后实例负责）')
  assert.equal(inj.list().length, 0)
  // remove 返回有没有
  const off3 = inj.add('x', 1000, () => 'x')
  assert.equal(inj.remove('x'), true)
  assert.equal(inj.remove('x'), false)
  off3() // 摘两次也不炸
})

test('注入装配：attach 对宿主 sp.section 的挂法与现行实现逐条同款（含 already registered 容错）', () => {
  // 正常挂：记录 section 收到的参数，off 全收集
  const calls = []
  const sp = {
    section: (arg) => {
      calls.push(arg)
      return () => calls.pop()
    },
  }
  const logs = []
  const inj = createInjection({ log: (m) => logs.push(m) })
  inj.add('a', 1100, () => '甲')
  inj.add('b', 1000, () => '乙')
  const offs = inj.attach(sp)
  assert.equal(offs.length, 2)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls.map((c) => c.name), ['a', 'b'], 'attach 按登记顺序调宿主（现行 attachSection 同款——挡下钉①盯着调用序）')
  assert.deepEqual(calls.map((c) => c.order), [1100, 1000], 'order 只是随段传给宿主的元数据，不改调用序')
  assert.ok(calls.every((c) => c.interpolate === false), 'interpolate: false（账本原文不插值）')
  assert.equal(typeof calls[0].text, 'function', 'text 是渲染函数，attach 时不执行')

  // already registered：不当失败，整组照挂
  const spBusy = {
    section: ({ name }) => {
      if (name === 'a') throw new Error("section 'a' already registered")
      return () => {}
    },
  }
  calls.length = 0
  logs.length = 0
  const offs2 = inj.attach(spBusy)
  assert.equal(offs2.length, 1, '占名的那段不算失败，不吞掉整组')
  assert.ok(logs.some((m) => m.includes('段名占着')), '残影要出声')

  // { dispose } 形状也收（宿主两种返回都见过）
  const spObj = { section: () => ({ dispose: () => {} }) }
  const offs3 = inj.attach(spObj)
  assert.equal(offs3.length, 2, '函数与 {dispose} 两种 off 都收集')
})

test('注入装配：单段渲染抛错只空掉那一段，不炸整回合（attachSection 精神）', () => {
  const logs = []
  const inj = createInjection({ log: (m) => logs.push(m) })
  inj.add('好段', 1000, () => '正常')
  inj.add('病段', 1100, () => {
    throw new Error('账本读炸了')
  })
  inj.add('空段', 1200, () => '')
  inj.add('怪段', 1300, () => 42, { enabled: true })
  const out = inj.assemble()
  assert.deepEqual(
    out.map((s) => s.name),
    ['好段'],
    '抛错的段空掉、返回非字符串的段丢弃、空串段不进装配',
  )
  assert.ok(logs.some((m) => m.includes('病段')), '段病要出声')
  // attach 路径同样不炸：宿主每回合才调 render，病在回合里空掉
  const sp = { section: (arg) => (calls.push(arg), () => {}) }
  const calls = []
  assert.equal(inj.attach(sp).length, 4, 'attach 时四个段都挂得上（render 还没执行）')
  const texts = sp.section && calls.map((c) => c.text())
  assert.deepEqual(texts.filter(Boolean), ['正常'], '回合里执行：只有好段有字')
})

test('注入装配：enabled=false 的段不挂不渲染（器官关了段就没了）', () => {
  const inj = createInjection()
  inj.add('关段', 1000, () => '不该出现', { enabled: false })
  inj.add('开段', 1100, () => '该出现')
  assert.equal(inj.assemble().length, 1)
  assert.equal(inj.assemble()[0].name, '开段')
  const calls = []
  inj.attach({ section: (arg) => (calls.push(arg.name), () => {}) })
  assert.deepEqual(calls, ['开段'])
  assert.equal(inj.list().length, 2, '清单里看得见（关着也是一段，状态面要全量）')
  // add 参数坏当场炸（编程错误要当场现形，配置错误才容错）
  assert.throws(() => inj.add('', 1000, () => ''), TypeError)
  assert.throws(() => inj.add('x', 500, () => 'x'), TypeError, 'order 低于 1000 拒')
  assert.throws(() => inj.add('x', 1000, '不是函数'), TypeError)
  // 分寸段的「账本段+1」合法越界：账本段手改到 9999 时分寸段 = 10000（现行 clamp+1 产物）
  inj.add('note', 10000, () => '分寸')
  assert.equal(inj.get('note').order, 10000)
  assert.throws(() => inj.add('x', 10001, () => 'x'), TypeError, '超过 10000 拒')
})

// ---------------------------------------------------------------------------
// 隔离模型（三把钥匙，语义红线）
// ---------------------------------------------------------------------------

test('normPath/isUnder：大小写、正反斜杠、尾斜杠都认（io.js 收口版复用，不重新发明）', () => {
  assert.equal(normPath('D:\\Work\\测试\\'), normPath('d:/work/测试'), '大小写与正反斜杠归一')
  assert.ok(isUnder('D:\\work\\测试\\子\\孙', 'D:\\work\\测试'), '子在根下')
  assert.ok(isUnder('D:\\work\\测试', 'D:\\work\\测试'), '根本身也算在内（含相等）')
  assert.ok(!isUnder('D:\\work\\测试2', 'D:\\work\\测试'), '兄弟目录不算（前缀拼接不能骗过）')
  assert.ok(!isUnder('', 'D:\\work\\测试'))
  assert.ok(!isUnder('D:\\x', ''))
})

test('三把钥匙全序：denyRoots 最优先 → allowRoots 白名单 → targetRoot 兜底 → 未收窄放行（§七红线语义）', () => {
  const herDir = 'D:\\work\\测试'
  // ① deny 压一切：allow 名单里有也拦
  assert.equal(scopeOk(herDir, { denyRoots: [herDir], allowRoots: [herDir], targetRoot: herDir }).ok, false, 'deny 最优先（先隔离、后放行）')
  // ② allow 白名单：填了只放名单里的，targetRoot 不再兼职放行
  const allowOnly = { allowRoots: ['E:\\别的'], targetRoot: herDir }
  assert.equal(scopeOk(herDir, allowOnly).ok, false, 'allow 填了 target 不兼职')
  assert.equal(scopeOk('E:\\别的\\会话', allowOnly).ok, true)
  // ③ target 兜底：allow 空、target 非空时按 target 收窄
  assert.equal(scopeOk(herDir, { targetRoot: herDir }).ok, true)
  assert.equal(scopeOk('E:\\别处', { targetRoot: herDir }).ok, false)
  // ④ 全空 = 未收窄放行（出厂状态）
  assert.deepEqual(scopeOk(herDir, {}), { ok: true, why: '未收窄' })
  assert.equal(isAllowed(herDir, {}), true, 'isAllowed 是 scopeOk 的布尔面')
  // deny 里的兄弟目录不误伤（前缀拼接骗不过）
  assert.equal(scopeOk('D:\\work\\测试2', { denyRoots: [herDir] }).ok, true)
  // 没洗过的值照收（数字、null、空串滤掉不炸）
  assert.equal(scopeOk(herDir, { denyRoots: [123, null, '', herDir] }).ok, false)
})

test('normalizeRoots 与 scope.js 同源：非字符串滤掉、trim、不抛', () => {
  assert.deepEqual(normalizeRoots([' a ', 'b', 1, null, '', {}]), ['a', 'b'])
  assert.deepEqual(normalizeRoots('不是数组'), [])
  assert.deepEqual(normalizeRoots(undefined), [])
})

test('createGuard：check 给原因，assert 不 ok 就抛（写口统一过栅栏）', () => {
  const gates = { denyRoots: ['D:\\work\\测试'] }
  const logs = []
  const guard = createGuard(gates, { exemption: [], log: (m) => logs.push(m) })
  assert.equal(guard.check('E:\\别的').ok, true)
  const denied = guard.check('D:\\work\\测试\\账本.json')
  assert.equal(denied.ok, false)
  assert.ok(denied.why.includes('denyRoots 命中'))
  assert.ok(logs.some((m) => m.includes('写守卫拦下')), '拦下要出声')
  assert.throws(() => guard.assert('D:\\work\\测试\\账本.json'), (err) => err.code === 'SEA_SCOPE_DENIED', 'assert 抛带码的错')

  // 豁免：栅栏键自己住的地方不该把自己锁外面（桥的 config.json 豁免精神）
  const exempt = createGuard(gates, { exemption: ['D:\\work\\测试\\config.json'] })
  assert.equal(exempt.check('D:\\work\\测试\\config.json').ok, true, '豁免路径放行')
  assert.equal(exempt.check('D:\\work\\测试\\别的.json').ok, false, '豁免之外的照拦')
})

// ---------------------------------------------------------------------------
// 生命周期（N 盏灯）
// ---------------------------------------------------------------------------

test('生命周期：register → start 幂等 → stop → health 状态机', async () => {
  const lc = createLifecycle()
  let started = 0
  let stopped = 0
  lc.register('body', { start: () => { started += 1 }, stop: () => { stopped += 1 } })
  assert.deepEqual(lc.health(), { ok: true, organs: { body: { state: 'stopped', since: 0, error: '' } } }, '没起也是好灯（stopped 不算坏）')
  const r1 = await lc.start('body')
  assert.equal(r1.ok, true)
  assert.equal(started, 1)
  assert.equal((await lc.start('body')).why, '已经在跑', '幂等')
  assert.equal(started, 1, '重复 start 不重复执行')
  let h = lc.health()
  assert.equal(h.ok, true)
  assert.equal(h.organs.body.state, 'running')
  assert.ok(h.organs.body.since > 0, '起跑时间记下了')
  await lc.stop('body')
  assert.equal(stopped, 1)
  assert.equal(lc.health().organs.body.state, 'stopped')
  assert.equal((await lc.stop('body')).why, '本来就没跑', 'stop 幂等')
  // 没登记过的器官
  assert.equal((await lc.start('没有的')).ok, false)
  assert.equal((await lc.stop('没有的')).ok, false)
})

test('生命周期：start 抛错 → error 灯 + health.ok false + 原因留住（N 盏灯要能指出哪盏坏）', async () => {
  const logs = []
  const lc = createLifecycle({ log: (m) => logs.push(m) })
  lc.register('remember', { start: () => { throw new Error('账本锁被占') } })
  lc.register('reach', { start: async () => {} })
  const r = await lc.start('remember')
  assert.equal(r.ok, false)
  assert.ok(r.why.includes('账本锁被占'))
  const h = lc.health()
  assert.equal(h.ok, false, '有 error 灯整体就不 ok')
  assert.equal(h.organs.remember.state, 'error')
  assert.ok(h.organs.remember.error.includes('账本锁被占'))
  assert.equal(h.organs.reach.state, 'stopped')
  // 修好了重启：error 清掉
  lc.register('remember', { start: () => {} }) // 重新登记（修复后）
  assert.equal((await lc.start('remember')).ok, true)
  assert.equal(lc.health().organs.remember.state, 'running')
  assert.equal(lc.health().organs.remember.error, '')
  assert.ok(logs.some((m) => m.includes('器官起不来')), '起不来要出声')
})

test('生命周期：disabled 器官不算坏灯，start 拒起（organs.X.enabled=false 的语义）', async () => {
  const lc = createLifecycle()
  let started = 0
  lc.register('body', { start: () => { started += 1 }, enabled: false })
  const h = lc.health()
  assert.equal(h.ok, true, 'disabled 不是坏灯')
  assert.equal(h.organs.body.state, 'disabled')
  const r = await lc.start('body')
  assert.equal(r.ok, false)
  assert.ok(r.why.includes('enabled'))
  assert.equal(started, 0, '关着的器官不起')
  // setEnabled 打开后能起
  lc.setEnabled('body', true)
  assert.equal((await lc.start('body')).ok, true)
  // stop 抛错也收（error 灯出声，不让 stop 静默吞）
  const logs = []
  const lc2 = createLifecycle({ log: (m) => logs.push(m) })
  lc2.register('reach', { stop: () => { throw new Error('收不了尾') } })
  await lc2.start('reach')
  const stopped = await lc2.stop('reach')
  assert.equal(stopped.ok, false)
  assert.equal(lc2.health().organs.reach.state, 'error')
  assert.ok(logs.some((m) => m.includes('器官停不干净')))
})

// ---------------------------------------------------------------------------
// 基座总装
// ---------------------------------------------------------------------------

test('createSeaBase：四面一体，配置落盘/补丁/注入/隔离/生命周期互相咬合', async () => {
  const dir = makeTmp()
  try {
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'sea-config.json')
    const logs = []
    const sea = createSeaBase({ configFile: file, log: (m) => logs.push(m) })

    // 配置面：patch 落盘 + 缓存放掉
    const r = sea.config.patch({ 'sea.isolation.denyRoots': 'D:\\work\\测试' })
    assert.equal(r.ok, true)
    assert.deepEqual(r.effective.sea.isolation.denyRoots, ['D:\\work\\测试'], 'patch 返回生效值')
    // 同基座再起一个新实例也能读到（真落盘了）
    const sea2 = createSeaBase({ configFile: file })
    assert.deepEqual(sea2.config.get().sea.isolation.denyRoots, ['D:\\work\\测试'])

    // 隔离面：吃统一配置的 gates
    assert.equal(sea.isolation.isAllowed('D:\\work\\测试\\x.json'), false, 'denyRoots 生效')
    assert.equal(sea.isolation.isAllowed('E:\\别处\\x.json'), true)

    // 注入面：登记三段，assemble 按统一序出
    sea.injection.add('dsh-remember:time', 1000, () => '⏰ 现在：中午')
    sea.injection.add('body', 1800, () => '【身体的此刻】不饿')
    sea.injection.add('dsh-remember:time', 1000, () => '⏰ 现在：下午') // 覆盖
    const out = sea.injection.assemble()
    assert.deepEqual(out.map((s) => s.name), ['dsh-remember:time', 'body'])

    // 生命周期面：三盏灯
    sea.lifecycle.register('body', { start: () => {} })
    sea.lifecycle.register('remember', { start: () => {} })
    sea.lifecycle.register('reach', { start: () => {} })
    await sea.lifecycle.start('body')
    await sea.lifecycle.start('remember')
    await sea.lifecycle.start('reach')
    const h = sea.lifecycle.health()
    assert.equal(h.ok, true)
    assert.deepEqual(Object.keys(h.organs), ['body', 'remember', 'reach'], '三盏灯')

    // 没给 configFile 的基座：配置面纯内存可用，save 拒
    const mem = createSeaBase()
    assert.equal(mem.config.get().sea.version, 1)
    assert.throws(() => mem.config.save(defaultSeaConfig()), /configFile/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('sharedSeaBase 单例：三盏灯同屋（首次调用者定参，后来者 register 到同一 lifecycle）', async () => {
  const dir = makeTmp()
  try {
    const file = join(dir, 'sea-config.json')
    const a = sharedSeaBase({ configFile: file })
    const b = sharedSeaBase() // 后来的不带参也不改家
    assert.equal(a, b, '同一实例（ESM 模块缓存内的模块级单例）')
    b.lifecycle.register('m2-test-organ', { start: () => {} })
    await b.lifecycle.start('m2-test-organ')
    assert.ok(a.lifecycle.health().organs['m2-test-organ'], 'a 看得见 b 登记的灯——同屋')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
