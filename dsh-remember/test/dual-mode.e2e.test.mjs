/**
 * dual-mode.e2e.test.mjs —— G-2 批 C 端到端字节级钉（施工稿 §0.5/§0.6 十三③，R4 批 C）。
 *
 * 同一命令序列（remember 带 refs → recall → narrate → transform → vikarma → forget → memory_list）
 * 两跑：inline 直跑 vs service 模式（进程内 startServer 随机口 + mode:'service' 外壳走 HTTP）。
 *
 *   · 字节级钉：memory.json / lines.jsonl / echo.jsonl / vikarma.jsonl 两跑 Buffer 逐位一致；
 *     intent.jsonl / fast.jsonl 按行 hash 一致（副本行带 copiedAt——照 G-1 批①②快照口径，
 *     该字段是运行变量，剥掉后逐行比对）。
 *   · 段挂载钉（审旗②）：service 模式 GET /sections?audience=solo 非空且七段齐全（main + self/
 *     unsettled/curiosity/habit/stream/narration/emotion），且外壳注入的段文本与 /sections
 *     回执逐字一致（外壳只转译不加工）。
 *   · privacy 钉（§0.10）：private 条在 service 模式的 her 面（外壳注入的全部段、普通 recall、
 *     /sections）不出现，deep recall 才见。
 *   · 九工具完整双模式：memory_list / emotion_state / emotion_tune 走批 C 补的三条服务路由。
 *
 * 熵钉法（两跑能谈「字节级」的前提）：makeId（r_/n_/w_ id）带 Math.random，echo/vikarma 的
 * 行 id 带 Date.now，lines 行带 cwd/sessionId——两跑共用同一临时 home（跑间整目录清场重铺）、
 * 钉死 Date.now 与 Math.random，同一序列才有逐位可比的账。判官不放松：除 copiedAt（快照口径）
 * 外不做任何归一化。
 *
 * R4 批 C（G-2 施工稿 §批 C）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

import { apply } from '../index.js'
import { startServer } from '../../service/server.mjs'
import { intentIdFromMessage } from '../../core/intent.js'

/** 两跑共用的「现在」：钉死后 at/lastAt/游标/行 id 全部确定。
 *  （写成 Date.parse——独立数字串会踩 share-check 第①查的号码形，别改成裸 13 位。） */
const FIXED_NOW = Date.parse('2026-01-29T12:00:00.000Z')

function freezeClock() {
  const realNow = Date.now
  const realRandom = Math.random
  Date.now = () => FIXED_NOW
  Math.random = () => 0.424242
  return () => {
    Date.now = realNow
    Math.random = realRandom
  }
}

/** 快层/意图层源（两跑同铺同一份——f_/i_ id 由内容定，同源即同 id）。 */
const BODY_ROWS = [
  { at: FIXED_NOW - 5 * 60 * 1000, kind: 'meal', text: '吃过中饭了，胃里踏实一点', source: 'dsh-body' },
  { at: FIXED_NOW - 60 * 1000, kind: 'mood', text: '心里亮了一下', source: 'dsh-body' },
]
// （时间偏移全用乘式：独立 6 位数字串会踩 share-check 第①查的号码形。）
const BRIDGE_ROWS = [
  { at: FIXED_NOW - 30 * 1000, chatType: 'private', userId: 'user-e2e-1', nickname: '好友甲', text: '晚上想吃火锅', mid: 'm-e2e-1' },
  { at: FIXED_NOW - 10 * 1000, chatType: 'private', userId: 'user-e2e-1', nickname: '好友甲', text: '周末去爬山吗', mid: 'm-e2e-2' },
]

function seedSources(home) {
  const bodyDir = join(home, '.dsh-body')
  const bridgeDir = join(home, '.dsh-qq-bridge')
  const dataDir = join(home, '.dsh-remember')
  mkdirSync(bodyDir, { recursive: true })
  mkdirSync(bridgeDir, { recursive: true })
  mkdirSync(dataDir, { recursive: true })
  writeFileSync(join(bodyDir, 'body-events.jsonl'), BODY_ROWS.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  // 分册命名走 intentSourcePaths 的扫描规则（messages-private-*），label 归 qq-bridge
  writeFileSync(join(bridgeDir, 'messages-private-e2e.jsonl'), BRIDGE_ROWS.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  // 合法空账预置（钉钟的配套件）：loadBook 六连重试里有一拍忙等（book.js「while (Date.now() <
  // until)」）——时钟钉死后永真。首读即成 = 忙等不触发；首个 remember 会整本重写，不留痕。
  writeFileSync(join(dataDir, 'memory.json'), JSON.stringify({ version: 1, updatedAt: FIXED_NOW, nodes: [] }), 'utf8')
  // 游标文件预置 offset 0（两跑同铺）：readJsonSafeSticky（io.js/store.js 的 lastGoodJson 进程内
  // 粘缓存）按「路径」粘上一份好的——两跑复用同一路径时，后跑的游标会粘到前跑留在内存里的
  // 文件尾偏移，开机拉取静默零抄（探针实证）。游标文件在场且可解析 = sticky 走前门拿新鲜值，
  // 两跑都从 offset 0 全量抄，逐位可比。
  writeFileSync(join(dataDir, 'fast.cursor.json'), JSON.stringify({ source: 'body-events.jsonl', offset: 0, copied: 0, at: FIXED_NOW }), 'utf8')
  writeFileSync(join(dataDir, 'intent.cursor.json'), JSON.stringify({ version: 2, at: FIXED_NOW, files: {} }), 'utf8')
}

/** 假宿主：effects 收下立即跑+收（注册壳要走完），agent/created 处理器留给测试手动触发。 */
function makeHarness(home, extraCfg = {}) {
  const tools = new Map()
  const sections = []
  const created = []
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
        /* 立即收掉 */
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
      return () => {}
    },
    get(key) {
      if (key === 'webServer') return { register() { return () => {} } }
      if (key === 'connection') return { requestRejection: () => null }
      return null
    },
  }
  const returned = apply(ctx, {
    dataDir: join(home, '.dsh-remember'),
    targetRoot: join(home, 'house'),
    ...extraCfg,
  }) ?? {}
  const agent = {
    session: { header: { id: 'session-e2e', cwd: join(home, 'house') } },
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
  for (const fn of created) fn({ agent })
  return { tools, sections, agent, returned }
}

/** 同一命令序列：remember 带 refs → recall → narrate → transform → vikarma → forget → memory_list。 */
async function driveSequence(h) {
  const exec = { agent: h.agent }
  const receipts = []
  const remembered = await h.tools.get('remember').execute(
    {
      text: '周末想跟好友甲去爬山，记得带水',
      kind: 'fact',
      weight: 0.8,
      changes: '多了一个想去的地方',
      will_do: '周末之前把水壶备好',
      refs: intentIdFromMessage(BRIDGE_ROWS[1]),
    },
    exec,
  )
  receipts.push(['remember', remembered])
  const recalled = await h.tools.get('recall').execute({ query: '周末想跟好友甲去爬山', limit: 3 }, exec)
  receipts.push(['recall', recalled])
  const narrated = await h.tools
    .get('narrate')
    .execute(
      { narrative: '我看最近的自己：开始盼着周末的山了', changes: '心里多了个盼头', refs: [remembered.id] },
      exec,
    )
  receipts.push(['narrate', narrated])
  const transformed = await h.tools
    .get('transform')
    .execute({ seedId: remembered.id, insight: '我从中明白了：有人陪着去的地方才叫盼头' }, exec)
  receipts.push(['transform', transformed])
  const vikarma = await h.tools
    .get('vikarma')
    .execute({ seedId: remembered.id, reason: '未触发', actual: '这轮没去' }, exec)
  receipts.push(['vikarma', vikarma])
  const forgot = await h.tools.get('forget').execute({ id: remembered.id, mode: 'fade', why: '这轮先放下' }, exec)
  receipts.push(['forget', forgot])
  const listed = await h.tools.get('memory_list').execute({}, exec)
  receipts.push(['memory_list', listed])
  return receipts
}

const LEDGER_FILES = ['memory.json', 'lines.jsonl', 'echo.jsonl', 'vikarma.jsonl']
/** 快照口径（G-1 批①②）：副本行带 copiedAt（运行变量）——剥掉后逐行比对。 */
const SNAPSHOT_FILES = ['intent.jsonl', 'fast.jsonl']

function snapshotLedger(home) {
  const dir = join(home, '.dsh-remember')
  const bytes = {}
  for (const f of LEDGER_FILES) {
    bytes[f] = readFileSync(join(dir, f))
  }
  const hashes = {}
  for (const f of SNAPSHOT_FILES) {
    const lines = readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean)
    hashes[f] = lines.map((l) => {
      const row = JSON.parse(l)
      delete row.copiedAt
      return createHash('sha256').update(JSON.stringify(row)).digest('hex')
    })
  }
  return { bytes, hashes }
}

const SECTION_KEYS = ['main', 'self', 'unsettled', 'curiosity', 'habit', 'stream', 'narration', 'emotion', 'person', 'anticipate']

test('批 C 端到端字节级钉：同一序列两跑（inline vs service），账本逐位一致 + 段挂载 + 深观', async () => {
  const home = mkdtempSync(join(tmpdir(), 'shihai-dual-e2e-'))
  const restoreClock = freezeClock()
  const prevDshHome = process.env.DSH_HOME
  let svc = null
  try {
    // ---------------- 跑 A：inline 直跑 ----------------
    process.env.DSH_HOME = home
    seedSources(home)
    const harnessA = makeHarness(home)
    const receiptsA = await driveSequence(harnessA)
    const snapA = snapshotLedger(home)

    // ---------------- 清场（同一 home 路径复用：lines 行带 cwd，路径必须逐字相同） ----------------
    rmSync(home, { recursive: true, force: true })
    mkdirSync(home, { recursive: true })

    // ---------------- 跑 B：service 模式（进程内 startServer 随机口，外壳走 HTTP） ----------------
    seedSources(home)
    svc = await startServer({ home, port: 0 })
    const harnessB = makeHarness(home, { mode: 'service', serviceUrl: `http://127.0.0.1:${svc.port}` })
    const receiptsB = await driveSequence(harnessB)
    const snapB = snapshotLedger(home)

    // ---------------- 判一：回执逐字（适配层剥 v:1 信封后与 inline 同形） ----------------
    assert.equal(receiptsA.length, receiptsB.length)
    for (let i = 0; i < receiptsA.length; i += 1) {
      const [nameA, rA] = receiptsA[i]
      const [nameB, rB] = receiptsB[i]
      assert.equal(nameA, nameB)
      assert.deepEqual(rB, rA, `回执逐字一致：${nameA}`)
      assert.equal(rB.ok, true, `${nameA} 在 service 模式成功`)
    }
    assert.match(receiptsA[0][1].id, /^r_/)
    assert.match(receiptsA[2][1].id, /^n_/)
    assert.match(receiptsA[3][1].id, /^w_/)
    assert.match(receiptsA[4][1].id, /^vk_/)

    // ---------------- 判二：账本字节级 ----------------
    for (const f of LEDGER_FILES) {
      assert.ok(
        snapA.bytes[f].equals(snapB.bytes[f]),
        `${f} 字节级一致（inline ${snapA.bytes[f].length}B vs service ${snapB.bytes[f].length}B）`,
      )
    }
    for (const f of SNAPSHOT_FILES) {
      assert.deepEqual(snapB.hashes[f], snapA.hashes[f], `${f} 按行 hash 一致（copiedAt 快照口径）`)
      assert.ok(snapA.hashes[f].length >= 2, `${f} 两跑都有实货（${snapA.hashes[f].length} 行）`)
    }

    // ---------------- 判三：段挂载钉（审旗②）——/sections 非空、七段齐全、外壳逐字转译 ----------------
    const authed = { 'X-Shihai-Token': svc.token }
    const soloRes = await fetch(`http://127.0.0.1:${svc.port}/sections?audience=solo`, { headers: authed })
    assert.equal(soloRes.status, 200)
    const solo = await soloRes.json()
    assert.equal(solo.ok, true)
    assert.equal(solo.audience, 'solo')
    for (const key of SECTION_KEYS) {
      assert.ok(Object.hasOwn(solo.sections, key), `/sections 带段 ${key}（七段齐全）`)
      assert.equal(typeof solo.sections[key], 'string')
    }
    assert.ok(solo.sections.main.length > 0, '主池段非空')
    assert.ok(solo.sections.main.includes('有人陪着去的地方'), '主池段带批 C 序列写下的智（答过三问，进段）')

    // 外壳注入：render() 与 /sections（缺省受众，外壳按轮 pull 的那一次）逐字一致——只转译不加工
    await new Promise((r) => setTimeout(r, 120)) // 写路径后的顺手刷新落地
    const mainDef = harnessB.sections.find((d) => d.name === 'dsh-remember')
    assert.ok(mainDef, '外壳挂了主池段')
    const defaultRes = await fetch(`http://127.0.0.1:${svc.port}/sections`, { headers: authed })
    const defSections = (await defaultRes.json()).sections
    const injected = mainDef.text()
    assert.equal(injected, defSections.main, '外壳注入文本 == /sections 回执原文（逐字转译）')
    assert.ok(injected.length > 0, '外壳注入非空（段真的挂进了 system prompt）')
    const shellFace = JSON.stringify(harnessB.sections.map((d) => d.text()))
    assert.ok(shellFace.includes('有人陪着去的地方'), '外壳注入带账本内容（不是空挂）')

    // ---------------- 判四：privacy 钉（§0.10）——private 条在 service 模式的 her 面不出现 ----------------
    const SECRET = '深观密语：这句只留给自己'
    const pm = await harnessB.tools.get('remember').execute(
      { text: SECRET, kind: 'self', slot: 'identity', private: true, changes: '三年后我也认', weight: 0.95 },
      { agent: harnessB.agent },
    )
    assert.equal(pm.ok, true)
    assert.ok(pm.note.includes('深观层'), '回执说清可见面')
    await new Promise((r) => setTimeout(r, 120))
    const herFace = JSON.stringify(harnessB.sections.map((d) => d.text()))
    assert.ok(!herFace.includes(SECRET), 'private 不进外壳注入的任何段（her 面）')
    const rc1 = await harnessB.tools.get('recall').execute({ query: '深观密语', limit: 3 }, { agent: harnessB.agent })
    assert.ok(!rc1.items.some((s) => s.includes(SECRET)), '普通 recall 不翻 private')
    const rc2 = await harnessB.tools.get('recall').execute(
      { query: '深观密语', limit: 3, deep: true },
      { agent: harnessB.agent },
    )
    assert.ok(rc2.items.some((s) => s.includes(SECRET)), 'deep recall 全见')
    const scRes = await fetch(`http://127.0.0.1:${svc.port}/sections?audience=solo`, { headers: authed })
    assert.ok(!JSON.stringify(await scRes.json()).includes(SECRET), '/sections 不带 private 原文')

    // ---------------- 判五：九工具完整双模式（批 C 补的三条服务路由也过一遍） ----------------
    const emo = await harnessB.tools.get('emotion_state').execute({}, { agent: harnessB.agent })
    assert.equal(emo.ok, true, 'emotion_state 走 /emotion_state（批 C 新路由）')
    const tune = await harnessB.tools
      .get('emotion_tune')
      .execute({ emotion: 'warm', to: 1.2, reason: '爬山的盼头让暖意多一点' }, { agent: harnessB.agent })
    assert.equal(tune.ok, true, 'emotion_tune 走 /emotion_tune（批 C 新路由）')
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
    restoreClock()
    try {
      rmSync(home, { recursive: true, force: true })
    } catch {
      /* 清不掉就让临时目录自己散 */
    }
  }
})
