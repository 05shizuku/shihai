/**
 * r5-batch-e.test.mjs —— R5 批 E 小债清偿的钉（批 E 四件）。
 *
 *   · wakeSessionId 旧债清（施工稿批 C 审旗③）：叫醒缺省目标判定按会话自己的 updatedAt
 *     挑「最近活跃的非子代理会话」，不再吃列表顺序（bb00f425 时代 plain[0] 的旧形状）。
 *   · R4A-005：service 自起布局不符 → fail-closed 拒绝（原状警告后照跑，账写进默认布局家）；
 *     布局相符的自起照常起服务、账进默认布局家；teardown 摘锁（R4A-002 收口顺带盖到）。
 *   · R4A-004：service 模式 apply 期预拉 /sections——首拍渲染不再必空一轮（自起路径）。
 *   · R1D-05：inline 读面残余——命令层镜像读面注入（lib/runtime-init.mjs 单实现），
 *     镜像读面与整读旧路行为等价（fastRaw=源裸行、intentRaw=归一化事件，R3A-001 形状纪律）。
 *
 * 假宿主骨架照 dual-mode.e2e.test.mjs 的 makeHarness，另加 disposers 收集（teardown）
 * 与 fireCreated 开关（R4A-004 的钉要在 attach 之前等预拉落地）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { DEFAULTS, apply, pickWakeTarget } from '../index.js'
import { startServer } from '../../service/server.mjs'
import { createBook } from '../../core/protocol/book.js'
import { createRuntimeInit } from '../lib/runtime-init.mjs'
import { createEmotionCommands } from '../commands/emotion.mjs'

/** 假宿主：effects 立即注册并收下 disposer；agent/created 处理器留给测试手动触发。 */
function makeHarness(home, extraCfg = {}, opts = {}) {
  const { fireCreated = true } = opts
  const tools = new Map()
  const sections = []
  const created = []
  const disposers = []
  const ctx = {
    tools: {
      register(def) {
        tools.set(def.name, def)
        return () => {}
      },
    },
    effect(fn) {
      // 注意语义：fn() 是「注册」，返回值是卸载器——只存不调（dual-mode 骨架的 fn()?.()
      // 会把 service teardown 的清理器立即触发，svcClosed 提前立旗，自起落地即收）。
      let d
      try {
        d = fn()
      } catch {
        /* 注册面立即跑（e2e 同款） */
      }
      if (typeof d === 'function') disposers.push(d)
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
      return () => {}
    },
    get(key) {
      if (key === 'webServer') return { register() { return () => {} } }
      if (key === 'connection') return { requestRejection: () => null }
      return null
    },
  }
  const returned = apply(ctx, { dataDir: join(home, '.dsh-remember'), targetRoot: join(home, 'house'), ...extraCfg }) ?? {}
  const agent = {
    session: { header: { id: 'session-r5', cwd: join(home, 'house') } },
    ctx: {
      systemPrompt: {
        section(spec) {
          sections.push(spec)
          return () => {}
        },
      },
      effect() {},
      get() {
        return null
      },
    },
  }
  const fireCreatedHandlers = () => {
    for (const fn of created) fn({ agent })
  }
  if (fireCreated) fireCreatedHandlers()
  const teardown = () => {
    for (const d of disposers.splice(0)) {
      try {
        d()
      } catch {
        /* ignore */
      }
    }
  }
  return { tools, sections, agent, returned, fireCreated: fireCreatedHandlers, teardown }
}

// ---------------------------------------------------------------- pickWakeTarget（wakeSessionId 旧债）

test('pickWakeTarget：最近活跃按 updatedAt 判，不吃列表顺序（wakeSessionId 旧债清）', () => {
  const stale = { sessionId: 's-stale', blank: false, origin: 'user', updatedAt: 1 }
  const fresh = { sessionId: 's-fresh', blank: false, origin: 'user', updatedAt: 50 }
  const sub = { sessionId: 's-sub', blank: false, origin: 'subagent', updatedAt: 99 }
  const blanked = { sessionId: 's-blank', blank: true, origin: 'user', updatedAt: 98 }
  assert.equal(pickWakeTarget([stale, fresh, sub, blanked]), 's-fresh', '挑 updatedAt 最新的非子代理非空会话')
  assert.equal(pickWakeTarget([stale, { sessionId: 's-old', blank: false, origin: 'user' }]), 's-stale', '没有 updatedAt 的条目当最老')
  assert.equal(pickWakeTarget([{ sessionId: 's-only', blank: false, origin: 'user' }]), 's-only', '单条列表行为不变（旧形状夹具兼容）')
  assert.equal(pickWakeTarget([{ id: 'legacy', blank: false, origin: 'user' }]), 'legacy', '旧形状 id 兜底仍在')
  assert.equal(pickWakeTarget([sub, blanked]), null, '全是子代理/空会话就没有目标')
  assert.equal(pickWakeTarget(null), null, '列表拉不到就没有目标')
  assert.equal(pickWakeTarget([]), null, '空列表没有目标')
})

// ---------------------------------------------------------------- R4A-005 fail-closed

test('R4A-005：自起布局不符 → 拒绝并给真话（fail-closed），账不写进默认布局家', async () => {
  const home = mkdtempSync(join(tmpdir(), 'shihai-r5-mismatch-'))
  const prevDshHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const customDataDir = join(home, 'nested', 'mybook')
    const h = makeHarness(home, { mode: 'service', dataDir: customDataDir }) // 无 serviceUrl → 走自起 → 布局不符
    for (let i = 0; i < 2; i += 1) {
      const rc = await h.tools.get('remember').execute(
        { text: `布局不符第 ${i + 1} 拍`, kind: 'fact', weight: 0.5, changes: 'x' },
        { agent: h.agent },
      )
      assert.equal(rc.ok, false, `第 ${i + 1} 拍拒绝（fail-closed 不写错家）`)
      assert.match(String(rc.note), /自起拒绝/, `回执说真话（${String(rc.note).slice(0, 80)}）`)
      assert.match(String(rc.note), /serviceUrl/, '回执指出路：自定义 dataDir 请用 serviceUrl')
    }
    assert.equal(existsSync(join(home, 'nested', '.dsh-remember')), false, '默认布局家没被自起建出来（服务真没起）')
    assert.equal(existsSync(join(customDataDir, 'service-token.json')), false, 'token 没落到自定义 dataDir（哪都没起服务）')
  } finally {
    if (prevDshHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevDshHome
    try {
      rmSync(home, { recursive: true, force: true })
    } catch {
      /* 清不掉就让临时目录自己散 */
    }
  }
})

test('R4A-005 正面 + R4A-002：布局相符的自起真起服务、账进默认布局家；teardown 后锁摘干净', async () => {
  const home = mkdtempSync(join(tmpdir(), 'shihai-r5-selfstart-'))
  const prevDshHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const h = makeHarness(home, { mode: 'service' }) // dataDir = <home>/.dsh-remember，无 serviceUrl → 自起（布局相符）
    const rc = await h.tools.get('remember').execute(
      { text: '自起把账写进默认布局家', kind: 'fact', weight: 0.5, changes: '记账的位置对上了' },
      { agent: h.agent },
    )
    assert.equal(rc.ok, true, `自起服务上 remember 成功（${String(rc.note).slice(0, 80)}）`)
    assert.ok(existsSync(join(home, '.dsh-remember', 'service-token.json')), '自起服务的 token 落在默认布局家')
    const mem = readFileSync(join(home, '.dsh-remember', 'memory.json'), 'utf8')
    assert.ok(mem.includes('自起把账写进默认布局家'), '账真的进了 <home>/.dsh-remember（不是别家）')
    // teardown（R4A-002 的收口）：非接管锁摘干净——新服务能立刻按同一布局家再起。
    // 摘锁在 close() 内部异步完成，这里轮询重试 claim（上限 2 秒，摘不了才是真红）。
    h.teardown()
    let svc2 = null
    for (let i = 0; i < 20 && !svc2; i += 1) {
      try {
        svc2 = await startServer({ home, port: 0 })
      } catch {
        await new Promise((r) => setTimeout(r, 100))
      }
    }
    assert.ok(svc2, 'teardown 后锁已摘：新服务能按同一布局家 claim 成功')
    try {
      await svc2.close()
    } catch {
      /* 已停就算了 */
    }
  } finally {
    if (prevDshHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevDshHome
    try {
      rmSync(home, { recursive: true, force: true })
    } catch {
      /* 清不掉就让临时目录自己散 */
    }
  }
})

// ---------------------------------------------------------------- R4A-004 首拍预拉

test('R4A-004：service 模式 apply 期预拉——attach 前段缓存已热，首拍渲染不空', async () => {
  const homeA = mkdtempSync(join(tmpdir(), 'shihai-r5-prepull-inline-'))
  const homeB = mkdtempSync(join(tmpdir(), 'shihai-r5-prepull-svc-'))
  const prevDshHome = process.env.DSH_HOME
  process.env.DSH_HOME = homeB
  let svc = null
  try {
    // 先 inline 跑一笔（产出真实形状的 memory.json——主池段必有内容），随后挪进服务家
    process.env.DSH_HOME = homeA
    const hA = makeHarness(homeA)
    const rc = await hA.tools.get('remember').execute(
      { text: '预拉钉：这段要出现在 service 首轮', kind: 'fact', weight: 0.8, changes: '有这条在', will_do: '首轮就该看见' },
      { agent: hA.agent },
    )
    assert.equal(rc.ok, true, `inline 先写一笔（${String(rc.note).slice(0, 60)}）`)
    hA.teardown()
    const dataB = join(homeB, '.dsh-remember')
    mkdirSync(dataB, { recursive: true })
    copyFileSync(join(homeA, '.dsh-remember', 'memory.json'), join(dataB, 'memory.json'))

    // service 模式：外壳 apply 时不 fire agent/created——等预拉落地才挂 agent
    process.env.DSH_HOME = homeB
    svc = await startServer({ home: homeB, port: 0 })
    const hB = makeHarness(homeB, { mode: 'service', serviceUrl: `http://127.0.0.1:${svc.port}` }, { fireCreated: false })
    await new Promise((r) => setTimeout(r, 250)) // apply 期预拉：loopback 往返富余
    hB.fireCreated()
    const main = hB.sections.find((d) => d.name === 'dsh-remember')
    assert.ok(main, '外壳挂了主池段')
    assert.ok(hB.sections.length >= 7, `段都挂上了（${hB.sections.length} 段）`)
    assert.ok(String(main.text()).includes('预拉钉'), '首拍 render 就有内容（apply 期预拉到位，不是空一轮）')
  } finally {
    if (svc) {
      try {
        await svc.close()
      } catch {
        /* 已停就算了 */
      }
    }
    if (prevDshHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevDshHome
    for (const dir of [homeA, homeB]) {
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch {
        /* 清不掉就让临时目录自己散 */
      }
    }
  }
})

// ---------------------------------------------------------------- R1D-05 inline 读面残余

test('R1D-05：inline 命令层吃镜像读面——副本文件整读退役（读面不每拍整读副本文件）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shihai-r5-mirror-'))
  const prevDshHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    const bodyEvents = join(dir, 'body-events.jsonl')
    writeFileSync(bodyEvents, JSON.stringify({ at: Date.now() - 60_000, kind: 'meal', text: '吃了一口热乎的', source: 'dsh-body' }) + '\n', 'utf8')
    const h = makeHarness(dir, { fastSource: bodyEvents })
    // 启动拍已把副本抄进镜像；此后删掉副本文件——镜像读面照样翻得到（整读旧路会翻空）
    rmSync(join(dir, '.dsh-remember', 'fast.jsonl'), { force: true })
    const rc = await h.tools.get('recall').execute({ query: '吃了一口热乎的', limit: 3 }, { agent: h.agent })
    assert.equal(rc.ok, true, `recall 通（${String(rc.note).slice(0, 60)}）`)
    assert.ok(
      rc.items.some((x) => x.includes('吃了一口热乎的')),
      `副本文件删了，镜像读面还翻得到（${rc.items.join(' ┃ ').slice(0, 80)}）`,
    )
  } finally {
    if (prevDshHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevDshHome
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      /* 清不掉就让临时目录自己散 */
    }
  }
})

test('R1D-05：镜像读面 == 整读旧路（fastRaw=源裸行、intentRaw=归一化事件，R3A-001 形状保真）+ 注入优先', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shihai-r5-readface-'))
  const T0 = Date.parse('2026-01-29T12:00:00.000Z')
  try {
    const bookDir = join(dir, 'book')
    mkdirSync(bookDir, { recursive: true })
    mkdirSync(join(dir, '.dsh-body'), { recursive: true })
    mkdirSync(join(dir, '.dsh-qq-bridge'), { recursive: true })
    const book = createBook({
      dataDir: bookDir,
      log: () => {},
      dshHome: dir,
      bodyHome: join(dir, '.dsh-body'),
      rememberTag: 'dsh-remember',
      bodySourceTag: 'dsh-body',
    })
    // 源：快层=身体事件裸行；意图层=桥消息裸行（真拉取路径产出副本与镜像）
    writeFileSync(
      join(dir, '.dsh-body', 'body-events.jsonl'),
      [
        { at: T0 - 60_000, kind: 'meal', text: '吃过饭了，胃里踏实', source: 'dsh-body' },
        { at: T0 - 30_000, kind: 'mood', text: '心里亮了一下', source: 'dsh-body' },
      ]
        .map((r) => JSON.stringify(r))
        .join('\n') + '\n',
      'utf8',
    )
    writeFileSync(
      join(dir, '.dsh-qq-bridge', 'messages.jsonl'),
      [
        { at: T0 - 20_000, chatType: 'private', userId: 'user-r5', nickname: '好友甲', text: '晚上想吃火锅', mid: 'm-r5-1' },
        { at: T0 - 10_000, chatType: 'private', userId: 'user-r5', nickname: '好友甲', text: '周末去爬山吗', mid: 'm-r5-2' },
      ]
        .map((r) => JSON.stringify(r))
        .join('\n') + '\n',
      'utf8',
    )
    const cfg = () => ({ ...DEFAULTS, enabled: true })
    // 未注入（整读旧路）的命令层：真拉取把副本与镜像都写好
    const emo = createEmotionCommands({ book, log: () => {}, cfg, now: () => T0, resolveDshHome: () => dir })
    assert.ok(emo.pullFast(T0) >= 1, '快层抄进了')
    assert.ok(emo.pullIntent(T0) >= 1, '意图层抄进了')
    // 共享实现：启动读装填镜像 → 读面
    const runtime = createRuntimeInit({ defaults: DEFAULTS, book, configFile: join(bookDir, 'config.json'), log: () => {} })
    runtime.loadFastIndex(T0)
    runtime.loadIntentIndex(T0)
    assert.deepEqual(emo.fastAllEvents(T0), runtime.fastAllEvents(T0), '快层：镜像读面与整读逐事件一致')
    assert.deepEqual(emo.intentAllEvents(T0), runtime.intentAllEvents(T0), '意图层：镜像读面与整读逐事件一致')
    assert.equal(runtime.fastAllEvents(T0).length, 2, '快层两件都在（行形状没变形）')
    assert.equal(runtime.intentAllEvents(T0).length, 2, '意图层两件都在（归一化行再归一不变形，R3A-001）')
    // 注入优先：喂了共享读面就不再走整读旧路
    const injected = createEmotionCommands({
      book,
      log: () => {},
      cfg,
      now: () => T0,
      resolveDshHome: () => dir,
      fastAllEvents: () => [{ marker: 'injected-fast' }],
      intentAllEvents: () => [],
    })
    assert.deepEqual(injected.fastAllEvents(T0), [{ marker: 'injected-fast' }], '注入的读面优先于整读旧路')
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      /* 清不掉就让临时目录自己散 */
    }
  }
})


test('2026-12-07 回归钉：意图镜像裁旧后读面必须返回最新事件（WeakMap 修复——曾按位缓存错位永久返回旧事件；缺声明曾 intentEvCache is not defined 打停 12741 情绪流）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shihai-intent-trim-'))
  const T0 = Date.parse('2026-01-29T12:00:00.000Z')
  try {
    const bookDir = join(dir, 'book')
    mkdirSync(bookDir, { recursive: true })
    mkdirSync(join(dir, '.dsh-body'), { recursive: true })
    mkdirSync(join(dir, '.dsh-qq-bridge'), { recursive: true })
    const book = createBook({
      dataDir: bookDir,
      log: () => {},
      dshHome: dir,
      bodyHome: join(dir, '.dsh-body'),
      rememberTag: 'dsh-remember',
      bodySourceTag: 'dsh-body',
    })
    writeFileSync(join(dir, '.dsh-qq-bridge', 'messages.jsonl'), [
      { at: T0 - 20_000, chatType: 'private', userId: 'u', nickname: '甲', text: '旧消息一', mid: 'm-old-1' },
      { at: T0 - 10_000, chatType: 'private', userId: 'u', nickname: '甲', text: '旧消息二', mid: 'm-old-2' },
    ].map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
    const cfg = () => ({ ...DEFAULTS, enabled: true })
    const emo = createEmotionCommands({ book, log: () => {}, cfg, now: () => T0, resolveDshHome: () => dir })
    assert.ok(emo.pullIntent(T0) >= 1, '意图层抄进了')
    const runtime = createRuntimeInit({ defaults: DEFAULTS, book, configFile: join(bookDir, 'config.json'), log: () => {} })
    runtime.loadIntentIndex(T0)
    const before = runtime.intentAllEvents(T0)
    assert.equal(before.length, 2, '初读两件')
    // 模拟 append+trim（book.js:497 同构）：三行新事件进镜像 → 裁到只剩最新两行
    const fresh = [
      { at: T0 + 10_000, chatType: 'private', userId: 'u', nickname: '甲', text: '新消息一', mid: 'm-new-1' },
      { at: T0 + 20_000, chatType: 'private', userId: 'u', nickname: '甲', text: '新消息二', mid: 'm-new-2' },
      { at: T0 + 30_000, chatType: 'private', userId: 'u', nickname: '甲', text: '新消息三', mid: 'm-new-3' },
    ].map((r) => { const ev = { v: 1, id: r.mid, at: r.at, kind: 'other', channel: 'qq', scene: 'group:trim', from: r.nickname, text: r.text, origin: 'group' }; return ev })
    for (const ev of fresh) book.intentRaw.push(ev)
    book.intentRaw = book.intentRaw.slice(-2) // 裁旧（同构 book.js trim）
    const after = runtime.intentAllEvents(T0)
    assert.equal(after.length, 2, '裁旧后读面两件（不抛、不空、不返回旧事件）')
    const texts = after.map((e) => e.text || '')
    assert.ok(texts.some((x) => x.includes('新消息')), '读面返回的是裁旧后的新事件（按位缓存错位时这里会拿到旧消息）')
    assert.ok(!texts.some((x) => x.includes('旧消息')), '旧事件不再出现（错位即此断言挂）')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
