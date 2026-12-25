/**
 * test/p02-c.test.mjs —— 权限门 P0② 批 P②-C 的钉组（挡下契约化与收口，
 * 施工稿 docs/权限门-P02-施工稿.md §0 契约 8-9 / §2.3 挡下精确语义全文 / §三批 P②-C 行 / §四红线）。
 *
 * 六族钉（验收清单逐条，对应 ADR-0011「挡下事件四类枚举」追加节）：
 *   1. 范围闸钉（四类之①）：构造范围外会话——九段全空（范围外零段注册 + 范围内九段在挂作对照；
 *      2026-12-09 起「九段」= 八账段 + 说话的分寸段 dsh-remember:note，分寸段同受范围闸管辖）；
 *      九工具全部回 OUT_OF_SCOPE_NOTE 同文案（REJECTS 形状表六工具 + 兜底形状三工具逐类断言，
 *      缺必填会被宿主校验层当坏结果——形状合规也是契约）。
 *   2. denyRoots 三层钉（四类之②）：restrict 挂 deny 九名 + guard 固定话逐字 + execute 第三层
 *      再查一次同文案；名单非空时认不出目录的会话也按隔离处理；名单内会话零打扰（先隔离、后放行）。
 *   3. 单例闸让位回执钉（四类之③）：锁被新实例接管后，范围内会话的调用回让位固定话
 *      （REJECTS 形状不变、note 覆盖为单例闸文案——形状仍合规；与范围外固定话是两句不同真话）。
 *   4. attachOk 复用 scopeOk 单判定结构钉（契约 9）：attachOk 函数体逐行断言（无第二判定路径——
 *      不含 denyRoots/allowRoots/isUnder/scopeRoots/agentCwd 任何一套）+ 单判定声明注释在位 +
 *      inline/service 两处挂段闸与 sweepAgents 重判锚点在位（注入面会话级、松紧即时生效）。
 *   5. service 模式同钉（四类之①在双模式的另一半）：mode:'service' 外壳 + 进程内 startServer
 *      随机口——范围外九工具同文案、段零挂（dual-mode 套件的最小延伸，不动原字节级钉）。
 *   6. service 让位 503 固定话钉（四类之④）：锁被接管后 /health 带正确 token 也 503，error 逐字。
 *
 * 命令层/插件壳直调（dual-mode.e2e.test.mjs 同款假宿主 rig）；账本落临时目录，跑完就删。
 * 「挡下现状已成立，本批只契约化 + 钉死」——core\、commands\、index.js 零改动。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { apply } from '../index.js'
import { claimInstance } from '../lib/store.js'
import { startServer } from '../../service/server.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))

// ---------------------------------------------------------------- 固定真话冻结（与实现逐字同源，三方冻结同款）

/** 范围闸固定真话（index.js 注册壳 REJECTS/OUT_OF_SCOPE_NOTE 的逐字同源字面量）。 */
const OUT_OF_SCOPE_NOTE = '这条会话不在允许读写账本的目录里（设置里的 targetRoot／allowRoots）。'
/** 单例闸让位回执（index.js 注册壳 instanceYielded 分支的逐字同源字面量）。 */
const YIELD_NOTE = '单例闸：这本账已由新实例接管，本实例只读（HMR/双开窗口）。'
/** denyRoots guard 固定话（index.js isolateAgent guard 层的逐字同源字面量）。 */
const DENY_GUARD_NOTE = '这本账不在这条会话的目录里（设置页里的「隔离目录」／denyRoots）。'
/** service 让位 503 固定话（service/server.mjs 让位闸的逐字同源字面量）。 */
const SERVICE_YIELD_503 = '单例闸：账本已由别的实例接管，本服务让位（§0.7 不许同 dataDir 同跑）。'

const NINE = ['remember', 'recall', 'forget', 'memory_list', 'emotion_state', 'emotion_tune', 'vikarma', 'narrate', 'transform']
/** 十五段（情绪段显式打开，与 DEFAULTS 的关档区分开——枚举里的段按渲染器全数计；2026-12-09 起加第九段「说话的分寸」dsh-remember:note，随账本段尾挂，order = 账本段 + 1；2026-12-18 WP3 加第十段「群里这位」dsh-remember:person，order = 账本段 + 2，紧跟分寸段；同日 G1 加第十一段「预告」dsh-remember:anticipate，order = 账本段 + 3，紧跟群里这位；2026-12-19 三期 A 加第十二段「接续卡」dsh-remember:continuity，order = 账本段 + 4，紧跟预告段；同日四期 G4 加第十三段「骨气」dsh-remember:principles，order = 账本段 + 5，紧跟接续卡；2026-12-25 加第十四段「知识」dsh-remember:knowledge，order 8676，夹在好奇 8670 与习惯 8680 之间）。 */
const SECTION_NAMES = [
  'dsh-remember:time', 'dsh-remember:self',
  'dsh-remember:narration',
  'dsh-remember:unsettled',
  'dsh-remember:obsession',
  'dsh-remember:wishes',
  'dsh-remember:curiosity',
  'dsh-remember:knowledge',
  'dsh-remember:habit',
  'dsh-remember:stream',
  'dsh-remember:emotion',
  'dsh-remember',
  'dsh-remember:note',
  'dsh-remember:person',
  'dsh-remember:anticipate',
  'dsh-remember:continuity',
  'dsh-remember:principles',
]

// ---------------------------------------------------------------- rig（dual-mode.e2e.test.mjs 同款假宿主）

function makeHarness(dataDir, extraCfg = {}) {
  const tools = new Map()
  const created = []
  const disposed = []
  const ctx = {
    tools: {
      register(def) {
        tools.set(def.name, def)
        return () => {}
      },
    },
    effect(fn) {
      let d
      try {
        d = fn()?.()
      } catch {
        /* 立即收掉（dual-mode 同款：注册壳要走完，定时器不留） */
      }
      return () => {
        try {
          d?.()
        } catch {
          /* ignore */
        }
      }
    },
    on(event, handler) {
      if (event === 'agent/created') created.push(handler)
      if (event === 'agent/disposed') disposed.push(handler)
      return () => {}
    },
    get(key) {
      if (key === 'webServer') return { register() { return () => {} } }
      if (key === 'connection') return { requestRejection: () => null }
      return null
    },
  }
  apply(ctx, { dataDir, ...extraCfg })

  // 每个 agent 自己那一层 ctx：段收在自己的 sections 里，restrict/guard 各自记账
  //（隔离 = 在它自己那层挂 deny/guard，真机上 restrict 对插件 scope 注册名无效，guard 才可靠）。
  const makeAgentCtx = (ownSections) => {
    const ownGuards = []
    const ownRestrictions = []
    const c = {
      systemPrompt: {
        section(spec) {
          ownSections.push(spec)
          return () => {}
        },
      },
      effect(fn) {
        fn()
      },
      get(key) {
        if (key === 'tools') {
          return {
            restrict(filter) {
              ownRestrictions.push(filter)
              return () => {}
            },
            guard(fn) {
              ownGuards.push(fn)
              return () => {}
            },
          }
        }
        return null
      },
    }
    c.__guards = ownGuards
    c.__restrictions = ownRestrictions
    return c
  }
  const makeAgent = (id, cwd, ownSections) => {
    const agent = { session: { header: { id, cwd } }, ctx: makeAgentCtx(ownSections) }
    for (const fn of created) fn({ agent })
    return agent
  }
  return { tools, created, disposed, makeAgentCtx, makeAgent }
}

// ---------------------------------------------------------------- 钉 1：范围闸（四类之①）

test('挡下钉①：范围外会话九段全空 + 九工具全部回 OUT_OF_SCOPE_NOTE 同文案（形状表+兜底逐类）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'p02c-scope-'))
  const dataDir = join(dir, 'book-home')
  mkdirSync(dataDir, { recursive: true })
  try {
    const h = makeHarness(dataDir, { targetRoot: join(dir, 'house'), emotionSectionEnabled: true })

    // 范围内对照：照常记账、九段全在挂——证明范围外的「空」是真被挡，不是插件没挂段
    const inscopeSections = []
    const me = h.makeAgent('session-in', join(dir, 'house'), inscopeSections)
    const got = await h.tools.get('remember').execute(
      { text: '范围钉用的一条账', kind: 'fact', weight: 0.8, changes: '范围钉写下的一眼' },
      { agent: me },
    )
    assert.equal(got.ok, true, '范围内会话照常记账（对照面）')
    assert.deepEqual(
      inscopeSections.map((s) => s.name),
      SECTION_NAMES,
      '范围内九段全在挂（对照面，含说话的分寸段）',
    )
    const mainSpec = inscopeSections.find((s) => s.name === 'dsh-remember')
    assert.ok(mainSpec.text().includes('范围钉用的一条账'), '范围内主池段有货')

    // 被挡会话：九段全不挂（零注册——分寸段也在挂载闸之内，范围外一个都不出现）
    const outsiderSections = []
    const outsider = h.makeAgent('session-out', join(dir, '别处'), outsiderSections)
    assert.equal(outsiderSections.length, 0, '被挡会话九段全不挂（零注册）')
    assert.equal(outsider.ctx.__restrictions.length, 1, '范围外会话在自己那层被 restrict 一次')
    assert.equal(outsider.ctx.__guards.length, 1, '范围外会话在自己那层挂了 guard')

    // 九工具九连拒：全部回同一句固定真话（回话面被挡轮次 = 固定真话即该轮工具面全部）
    for (const name of NINE) {
      const r = await h.tools.get(name).execute({}, { agent: outsider })
      assert.equal(r.ok, false, `${name} 拒绝`)
      assert.equal(r.note, OUT_OF_SCOPE_NOTE, `${name} 回固定真话（九工具同文案）`)
    }

    // REJECTS 形状表 + 兜底形状逐类（缺必填会被宿主校验层当坏结果——形状合规也是契约）
    const list = await h.tools.get('memory_list').execute({}, { agent: outsider })
    assert.deepEqual(
      list,
      { ok: false, summary: '', items: [], note: OUT_OF_SCOPE_NOTE },
      'memory_list 拒绝形状合规（summary 必填）',
    )
    const emo = await h.tools.get('emotion_state').execute({}, { agent: outsider })
    assert.deepEqual(
      emo,
      { ok: false, dominant: '', label: '', level: 0, levels: {}, coefficients: {}, items: [], note: OUT_OF_SCOPE_NOTE },
      'emotion_state 拒绝形状合规',
    )
    const tune = await h.tools.get('emotion_tune').execute({}, { agent: outsider })
    assert.deepEqual(
      tune,
      { ok: false, id: '', emotion: '', from: 0, to: 0, note: OUT_OF_SCOPE_NOTE },
      'emotion_tune 拒绝形状合规',
    )
    const vik = await h.tools.get('vikarma').execute({}, { agent: outsider })
    assert.deepEqual(vik, { ok: false, id: '', note: OUT_OF_SCOPE_NOTE }, 'vikarma 拒绝形状')
    for (const name of ['narrate', 'transform']) {
      const r = await h.tools.get(name).execute({}, { agent: outsider })
      assert.deepEqual(r, { ok: false, id: '', note: OUT_OF_SCOPE_NOTE }, `${name} 拒绝形状`)
    }
    for (const name of ['remember', 'recall', 'forget']) {
      const r = await h.tools.get(name).execute({}, { agent: outsider })
      assert.deepEqual(
        r,
        { ok: false, id: '', items: [], note: OUT_OF_SCOPE_NOTE },
        `${name} 走兜底形状（REJECTS 表外的三工具，同文案）`,
      )
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------- 钉 2：denyRoots 三层（四类之②）

test('挡下钉②：denyRoots 三层（restrict/guard/execute）+ 认不出目录按隔离 + 名单内零打扰', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'p02c-deny-'))
  const dataDir = join(dir, 'book-home')
  mkdirSync(dataDir, { recursive: true })
  try {
    const h = makeHarness(dataDir, {
      targetRoot: join(dir, 'house'),
      denyRoots: [join(dir, '禁区')],
      emotionSectionEnabled: true,
    })

    // 先隔离、后放行：名单外的范围内会话零打扰
    const inscopeSections = []
    const me = h.makeAgent('session-in', join(dir, 'house'), inscopeSections)
    const got = await h.tools.get('remember').execute(
      { text: '隔离名单不误伤自己人', kind: 'fact', weight: 0.7 },
      { agent: me },
    )
    assert.equal(got.ok, true, 'denyRoots 名单外的范围内会话零打扰')

    // 隔离会话：三层全落
    const outsiderSections = []
    const outsider = h.makeAgent('session-out', join(dir, '禁区', '里屋'), outsiderSections)
    assert.equal(outsiderSections.length, 0, '隔离会话九段全不挂')
    assert.equal(outsider.ctx.__restrictions.length, 1, '第一层 restrict：agent 自己那层 deny 一次')
    assert.deepEqual(
      (outsider.ctx.__restrictions[0]?.deny ?? []).join(','),
      NINE.join(','),
      'deny 的正是九个工具（账本四个 + 情绪流两个 + 违熏 + 思量 + 转识成智）',
    )
    assert.equal(outsider.ctx.__guards.length, 1, '第二层 guard：可靠的那层')
    const guardFn = outsider.ctx.__guards[0]
    assert.equal(guardFn({ name: 'recall' }), DENY_GUARD_NOTE, 'guard 固定话逐字')
    assert.equal(guardFn({ name: '别的工具' }), undefined, 'guard 不拦别的工具')

    // 第三层：execute 里再查一次（就算绕过前两层直接调）
    for (const name of NINE) {
      const r = await h.tools.get(name).execute({}, { agent: outsider })
      assert.equal(r.note, OUT_OF_SCOPE_NOTE, `${name} 第三层同文案拒绝`)
    }

    // 名单非空时，认不出目录的会话也按隔离处理（denied 先于 allowRoots）
    const noCwdSections = []
    const ghost = h.makeAgent('session-ghost', '', noCwdSections)
    assert.equal(noCwdSections.length, 0, '认不出目录 + 名单非空 → 按隔离（段不挂）')
    const gr = await h.tools.get('recall').execute({}, { agent: ghost })
    assert.equal(gr.note, OUT_OF_SCOPE_NOTE, '认不出目录 → execute 层也拒')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------- 钉 3：单例闸让位回执（四类之③）

test('挡下钉③：单例闸让位回执——锁被新实例接管，范围内会话调用回让位固定话（形状仍合规）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'p02c-yield-'))
  const dataDir = join(dir, 'book-home')
  mkdirSync(dataDir, { recursive: true })
  try {
    const h = makeHarness(dataDir, { targetRoot: join(dir, 'house') })
    const me = h.makeAgent('session-in', join(dir, 'house'), [])

    // 接管前照常
    const ok1 = await h.tools.get('remember').execute(
      { text: '接管前的一条', kind: 'fact', weight: 0.6 },
      { agent: me },
    )
    assert.equal(ok1.ok, true, '接管前照常记账')

    // 新实例接管（claim 默认 takeover —— HMR/双开窗口的真实路径）
    claimInstance(dataDir)

    const list = await h.tools.get('memory_list').execute({}, { agent: me })
    assert.deepEqual(
      list,
      { ok: false, summary: '', items: [], note: YIELD_NOTE },
      '让位回执：REJECTS 形状不变 + note 覆盖为单例闸固定话',
    )
    for (const name of NINE) {
      const r = await h.tools.get(name).execute({}, { agent: me })
      assert.equal(r.ok, false, `${name} 让位`)
      assert.equal(r.note, YIELD_NOTE, `${name} 让位固定话`)
      assert.notEqual(r.note, OUT_OF_SCOPE_NOTE, '让位话与范围外话是两句不同的固定真话（不混用）')
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------- 钉 4：attachOk 单判定结构钉（契约 9）

test('挡下钉④：attachOk 复用 scopeOk 单判定（无第二判定路径）+ 两处挂段闸与 sweepAgents 重判锚点', () => {
  const src = readFileSync(join(HERE, '..', 'index.js'), 'utf8')

  // attachOk 函数体：恰为「enabled 总闸 + return scopeOk(agent)」两步，别无分叉
  const m = src.match(/function attachOk\(agent\) \{\s*\n\s*if \(!getCfg\(\)\.enabled\) return false\s*\n\s*return scopeOk\(agent\)\s*\n\s*\}/)
  assert.ok(m, 'attachOk 函数体恰为「enabled 闸 + scopeOk 单判定」两步')
  const body = m?.[0] ?? ''
  for (const banned of ['denyRoots', 'allowRoots', 'isUnder', 'scopeRoots', 'agentCwd']) {
    assert.ok(!body.includes(banned), `attachOk 内无第二判定路径（不含 ${banned}）`)
  }

  // 单判定声明注释在位（工具、记账、挂段走同一个判断——说明书 L125 的现状实例）
  assert.ok(
    src.includes('这本账认不认这条会话：工具、记账、挂段都走这一个判断。'),
    'scopeOk 单判定声明注释在位',
  )

  // inline 挂段闸：范围外先隔离不挂段；活着 agent 追挂走 attachOk
  assert.ok(src.includes('if (!scopeOk(agent)) {'), 'inline agent/created 挂段闸以 scopeOk 为门')
  assert.ok(src.includes('if (attachOk(agent)) attachSection(agent)'), '活着 agent 追挂走 attachOk（复用单判定）')

  // service 挂段闸：同口径「范围外不挂段」
  assert.ok(
    src.includes('if (!scopeOk(agent)) return // 范围外：工具闸在注册壳（REJECTS），段不挂'),
    'service 挂段闸同口径（范围外不挂段）',
  )
  assert.ok(
    src.includes('if (getCfg().enabled && scopeOk(agent)) attachServiceSections(agent)'),
    'service 活着 agent 追挂同走 scopeOk',
  )

  // 持续时长：注入面会话级——配置变更由 sweepAgents 重判，松紧即时生效
  assert.ok(src.includes('function sweepAgents()'), 'sweepAgents 在位')
  assert.ok(src.includes('if (scopeOk(agent)) releaseAgent(agent)'), 'sweepAgents：范围里的松开（重判即时生效）')
  assert.ok(src.includes('else isolateAgent(agent)'), 'sweepAgents：范围外的隔开')
})

// ---------------------------------------------------------------- 钉 5+6：service 模式同钉 + 让位 503（四类之①④）

test('挡下钉⑤⑥：service 模式同钉（范围外九工具同文案+段零挂）+ service 让位 503 固定话', async () => {
  const home = mkdtempSync(join(tmpdir(), 'p02c-svc-'))
  mkdirSync(join(home, '.dsh-remember'), { recursive: true })
  let svc = null
  try {
    svc = await startServer({ home, port: 0 })
    const h = makeHarness(join(home, '.dsh-remember'), {
      targetRoot: join(home, 'house'),
      mode: 'service',
      serviceUrl: `http://127.0.0.1:${svc.port}`,
    })

    // service 模式范围内照常（走 HTTP）
    const me = h.makeAgent('session-in', join(home, 'house'), [])
    const got = await h.tools.get('remember').execute(
      { text: '服务模式范围内的一条', kind: 'fact', weight: 0.6 },
      { agent: me },
    )
    assert.equal(got.ok, true, 'service 模式范围内照常记账（走 HTTP）')

    // ⑤ 范围外：九工具同文案 + 段零挂（inline 与 service 共享注册壳——R4 复审结论的钉）
    const outsiderSections = []
    const outsider = h.makeAgent('session-out', join(home, '别处'), outsiderSections)
    assert.equal(outsiderSections.length, 0, 'service 模式：被挡会话九段全不挂')
    for (const name of NINE) {
      const r = await h.tools.get(name).execute({}, { agent: outsider })
      assert.equal(r.ok, false, `service 模式 ${name} 拒绝`)
      assert.equal(r.note, OUT_OF_SCOPE_NOTE, `service 模式 ${name} 同文案（单实现结构性保证的钉）`)
    }

    // ⑥ service 让位：锁被接管 → 全路由 503 固定话（带正确 token 也一样；§0.7 不许同 dataDir 同跑）
    claimInstance(join(home, '.dsh-remember'))
    const res = await fetch(`http://127.0.0.1:${svc.port}/health`, { headers: { 'X-Shihai-Token': svc.token } })
    assert.equal(res.status, 503, '让位 = 503')
    const body = await res.json()
    assert.equal(body.ok, false, '503 体 ok=false')
    assert.equal(body.error, SERVICE_YIELD_503, '503 固定话逐字')
  } finally {
    if (svc) {
      try {
        await svc.close()
      } catch {
        /* 已停就算了 */
      }
    }
    rmSync(home, { recursive: true, force: true })
  }
})
