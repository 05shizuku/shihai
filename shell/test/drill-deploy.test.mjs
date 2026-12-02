/**
 * drill-deploy.test.mjs —— R8 部署日彩排的可固化断言（彩排报告为主，测试为辅）。
 *
 * 彩排八步里「值得长期钉住」的部署链形状，四颗：
 *   D-1 OS 编译器部署链：临时 home 起服务 → 种子落户 → /sections?os=1 os.text 非空 + used>0
 *       + 缺省不带 os=1 响应无 os 键（字节级零变化，§0.2）。
 *   D-2 身体托管部署链：v1 形状身体家夹具 → 接管首拍游标拨尾（历史不重放）→ 迁移零跳变
 *       → 新行增量消费 → state 写回 v:2 + 快层词汇落 body-events（#37 甲案，SHIHAI_BODY_HOME 点名后的壳侧行为）。
 *   D-3 开关翻牌链：resolveV2Switch 缺省 false / 只有 ===true 翻牌；接线三行行为 =
 *       sprout 消费 → mood/anger 变化 → 字节游标随 state 落盘断点续读（同游标重跑零重放）。
 *   D-4 桥换轴 deliver 面：transport shell 模式 POST 壳 /hook/qq → 同步任务对象 →
 *       splitBubbles(task.payload.text) 气泡断言（部署日 index.js ③ 的回话即发形状）。
 *
 * 一切夹具在临时目录（绝不碰真账/生产 12741/现役桥配置）；凭证用 TEST_ 形假值。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import http from 'node:http'

import { tempHome, testShellConfig, writeServiceToken, cleanup } from './helpers.mjs'
import { atomicWriteJson } from '../../dsh-remember/lib/store.js'
import { tickOnce } from '../body-host.mjs'
import { mergeV2Cfg, migrateStateV1toV2, tick, daySeedOf, dayKeyFromMs } from '../../dsh-body/lib/body-v2.mjs'
import { resolveV2Switch, readSproutEvents, mergeEventsByTime } from '../../dsh-body/lib/v2-events.mjs'
import { createTransport, buildEvent } from '../../dsh-qq-bridge/lib/transport.js'
import { splitBubbles } from '../../dsh-qq-bridge/lib/bridge.js'

const T0 = new Date('2026-12-01T12:00:00+08:00').getTime()

function moodRow(atMs, kind, dominant, level, seedId) {
  return { at: atMs, kind, text: dominant ? '心头一暖' : '', detail: { seedId, dominant, level }, source: 'dsh-remember' }
}

function v1State(atMs) {
  return {
    version: 1, hunger: 42.5, energy: 81.25, mood: -7.5, anger: 0, sadness: 0,
    lastTick: new Date(atMs).toISOString(),
    lastActiveAt: new Date(atMs - 30 * 60_000).toISOString(),
    lastMeal: { at: new Date(atMs - 2 * 3600_000).toISOString(), id: 'lunch', label: '午饭', tier: 'full', tierLabel: '一顿正餐', fill: 40, balance: 12.5, topUp: false },
    // R9 三餐喂核（2026-12-02）：12:00 正落在中饭窗口里（11:30 + 60min）——夹具让中饭已吃，
    // 本钉只钉「迁移零跳变」（喂核那拍饥饿会真降、心情会真抬，那是真行为，不是漂移）。
    // 三餐喂核的行为钉另见 shell/test/body-host-meal.test.mjs（同口径夹具：已吃的槽不重喂）。
    mealsToday: [`${new Date(atMs).toISOString().slice(0, 10)}:breakfast`, `${new Date(atMs).toISOString().slice(0, 10)}:lunch`],
    missed: [], missedKeys: [], lastMissedAt: null, lastMissedLabels: [],
    moodEventsConsumed: 3,
    lastMoodEvent: { at: new Date(atMs - 3600_000).toISOString(), kind: 'sprout', reason: '心头一暖', from: 'dsh-remember' },
    lastSeenBalance: 12.5,
    lastTopUp: { at: new Date(atMs - 26 * 3600_000).toISOString(), amount: 20, fill: 45, mood: 12, tierLabel: '一大勺' },
    topUpCount: 18,
  }
}

function v1Config() {
  return {
    tickMs: 300000,
    meals: [
      { id: 'breakfast', at: '08:30', windowMinutes: 60 },
      { id: 'lunch', at: '11:30', windowMinutes: 60 },
      { id: 'dinner', at: '17:30', windowMinutes: 90 },
    ],
    tiers: [
      { key: 'full', fill: 40, mood: 6, label: '一顿正餐' },
      { key: 'seven', fill: 30, mood: 4, label: '七分饱' },
      { key: 'three', fill: 15, mood: 2, label: '垫了垫' },
      { key: 'sip', fill: 5, mood: 0, label: '喝了点水' },
    ],
    sleep: { start: '00:00', end: '08:00' },
    energyDrain: 5, energyRest: 5, energyRecover: 15, maxCatchUpHours: 12, eventsEnabled: true,
  }
}

function bodyFixture() {
  const { home } = tempHome()
  const bodyHome = join(home, '.dsh-body')
  mkdirSync(bodyHome, { recursive: true })
  const rows = [
    moodRow(T0 - 40 * 60_000, 'sprout', 'warm', 0.8, 's_aaa'),
    moodRow(T0 - 30 * 60_000, 'sprout', 'tense', 0.7, 's_bbb'),
    moodRow(T0 - 20 * 60_000, 'praise', '', 0, ''),
  ]
  writeFileSync(join(bodyHome, 'mood-events.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  atomicWriteJson(join(bodyHome, 'state.json'), v1State(T0 - 5 * 60_000), 0o600)
  atomicWriteJson(join(bodyHome, 'config.json'), v1Config(), 0o600)
  return { home, bodyHome, moodFile: join(bodyHome, 'mood-events.jsonl') }
}

async function startRehearsalService(home) {
  const { startServer } = await import('../../service/server.mjs')
  return startServer({ home, port: 0, echo: false })
}

async function fetchSections(port, token, query) {
  const res = await fetch(`http://127.0.0.1:${port}/sections?audience=private${query}`, { headers: { 'x-shihai-token': token } })
  return { status: res.status, json: await res.json() }
}

test('D-1 部署链·OS 编译器：种子落户实跑 → /sections?os=1 出段；缺省不带 os=1 无 os 键', async () => {
  const { home } = tempHome()
  writeServiceToken(home)
  const svc = await startRehearsalService(home)
  try {
    assert.ok(existsSync(join(home, '.dsh-remember', 'os-rules.jsonl')), '构造即落户：规则文件在 dataDir（初始语料随仓走）')
    const plain = await fetchSections(svc.port, svc.token, '')
    assert.ok(!('os' in plain.json), '缺省不带 os=1：响应无 os 键（字节级零变化，§0.2 请求驱动增量）')
    const withOs = await fetchSections(svc.port, svc.token, '&os=1')
    assert.ok(withOs.json?.os, 'os=1 响应带 os 键')
    assert.ok(String(withOs.json.os.text).length > 0, 'os.text 非空（规则种子编译实跑）')
    assert.ok(withOs.json.os.used.length > 0, `used 条数 ${withOs.json.os.used.length} > 0`)
    assert.ok(Array.isArray(withOs.json.os.dropped), '编译账三件套 text/used/dropped 形状齐')
    const again = await fetchSections(svc.port, svc.token, '&os=1')
    assert.equal(JSON.stringify(again.json.os), JSON.stringify(withOs.json.os), '同输入两次编译逐字同（确定性，零模型调用）')
  } finally {
    await svc.close()
    cleanup(home)
  }
})

test('D-2 部署链·身体托管：接管首拍拨尾 → 迁移零跳变 → 增量消费 → state 写回 v:2 + 快层词汇', async () => {
  const fx = bodyFixture()
  try {
    // 首拍（壳点名 SHIHAI_BODY_HOME 后的 immediate tick）
    const first = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T0, log: () => {} })
    assert.equal(first.seeded, true, '接管首拍（侧账不在）')
    assert.equal(first.consumed, 0, '首拍零消费：游标拨尾，v1 消费过的 3 行历史不重放')
    const st = JSON.parse(readFileSync(join(fx.bodyHome, 'state.json'), 'utf8'))
    assert.equal(st.v, 2, 'state 写回 v:2 形状')
    const seedDay = daySeedOf(dayKeyFromMs(T0, mergeV2Cfg(v1Config()).tzOffsetMinutes), mergeV2Cfg(v1Config()).traitsEpoch) >>> 0
    assert.equal(migrateStateV1toV2(v1State(T0 - 5 * 60_000), T0, seedDay).mood, -7.5, '迁移零跳变（C0-9）：migrateStateV1toV2 输出 mood ≡ v1.mood 逐位（迁移瞬间）')
    assert.ok(Math.abs(st.mood - -7.5) < 0.5, `首拍含 5 分钟动力学漂移（读数 ${st.mood.toFixed(3)}，漂移 <0.5）——零跳变指迁移瞬间，不是首拍动力学后`)
    const side = JSON.parse(readFileSync(join(fx.bodyHome, 'shell-host.json'), 'utf8'))
    assert.equal(side.moodEventsConsumed, 3, '游标拨到现有 3 行（v1 消费过的账不重进）')
    // 追加新行 → 第二拍增量消费（事件流进核）
    appendFileSyncLine(fx.moodFile, moodRow(T0 + 60_000, 'sprout', 'warm', 0.9, 's_drill_1'))
    appendFileSyncLine(fx.moodFile, moodRow(T0 + 90_000, 'sprout', 'tense', 0.8, 's_drill_2'))
    const second = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T0 + 5 * 60_000, log: () => {} })
    assert.equal(second.consumed, 2, '新行按增量消费（2 行）')
    assert.ok(second.state.anger > 0, 'tense sprout 0.8 进火气轴（anger > 0）')
    assert.ok(second.state.mood > st.mood, 'warm sprout 顶起 mood（读数变化）')
    const side2 = JSON.parse(readFileSync(join(fx.bodyHome, 'shell-host.json'), 'utf8'))
    assert.equal(side2.moodEventsConsumed, 5, '游标随拍推进（3 → 5）')
    const vocab = join(fx.bodyHome, 'body-events.jsonl')
    assert.ok(existsSync(vocab), '快层词汇文件在（账照长，#37 甲案）')
    assert.ok(readFileSync(vocab, 'utf8').trim().length > 0, '词汇行落了（或空节流口径——本拍有事件必有一行）')
  } finally {
    cleanup(fx.home)
  }
})

test('D-3 部署链·开关翻牌：缺省 off / ===true 才翻；接线三行 sprout 消费 + 游标断点续读零重放', async () => {
  const fx = bodyFixture()
  try {
    assert.equal(resolveV2Switch({}), false, '缺省（无 v2 键）= off（v1 全路径照跑，C0-11 生产闸）')
    assert.equal(resolveV2Switch({ v2: { enabled: 'yes' } }), false, '真值戏法不翻牌（只有 ===true）')
    assert.equal(resolveV2Switch({ v2: { enabled: true } }), true, 'cfg.v2.enabled=true 翻牌（部署日一行）')
    // 部署姿势首拍：迁移 → 接管首拍游标拨尾（历史不重放）→ 接线三行
    const rawCfg = { ...v1Config(), v2: { enabled: true } }
    const cfg = mergeV2Cfg(rawCfg)
    const tzMin = cfg.tzOffsetMinutes
    const daySeed = daySeedOf(dayKeyFromMs(T0, tzMin), cfg.traitsEpoch) >>> 0
    const st = migrateStateV1toV2(JSON.parse(readFileSync(join(fx.bodyHome, 'state.json'), 'utf8')), T0, daySeed)
    const probe = readSproutEvents(fx.moodFile, st.v2MoodCursor, { nowMs: T0 })
    st.v2MoodCursor = probe.cursor // 接管首拍拨尾：现有 3 行丢弃不重放（body-host 同款口径）
    assert.equal(probe.events.length, 3, '对照面：不拨尾就会重放 3 行 v1 时代账（部署时必须先播种游标——彩排实录记档）')
    // 追加翻牌后的真来账 → 接线三行实跑
    appendFileSyncLine(fx.moodFile, moodRow(T0 + 60_000, 'sprout', 'warm', 0.9, 's_flip_1'))
    appendFileSyncLine(fx.moodFile, moodRow(T0 + 90_000, 'sprout', 'tense', 0.8, 's_flip_2'))
    const now2 = T0 + 5 * 60_000
    const got = readSproutEvents(fx.moodFile, st.v2MoodCursor, { nowMs: now2, levelGate: cfg.shocks.tense.levelGate })
    st.v2MoodCursor = got.cursor
    const events = mergeEventsByTime([got.events, []])
    assert.equal(events.length, 2, '翻牌后只消费新行（2 行）')
    const r = tick(st, { nowMs: now2, events, cfg, tzOffsetMinutes: tzMin, daySeed })
    assert.ok(r.state.anger > 0, 'tense sprout 进火气轴（翻牌读数变化）')
    assert.ok(r.state.mood > st.mood, 'warm sprout 顶起 mood')
    // 断点续读：同游标重跑 → 零重放
    const got2 = readSproutEvents(fx.moodFile, r.state.v2MoodCursor ?? st.v2MoodCursor, { nowMs: now2 })
    assert.equal(got2.events.length, 0, '同游标重跑零事件（游标随 state 落盘 = 断点续读，不重放旧账）')
  } finally {
    cleanup(fx.home)
  }
})

test('D-4 部署链·桥换轴 deliver 面：transport shell → 壳 /hook/qq → 任务对象 → splitBubbles 气泡断言', async () => {
  const { home, shellDir } = tempHome()
  writeServiceToken(home)
  const svc = await startRehearsalService(home)
  const model = await mockModel()
  try {
    const cfg = testShellConfig({ modelBaseURL: model.url, contextWindow: 128_000 })
    atomicWriteJson(join(shellDir, 'config.json'), { v: 1, ...cfg }, 0o600)
    atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels: { 'deepseek-account': { token: 'TEST_TOKEN_DEPLOY_DRILL' } } }, 0o600)
    const { startShell } = await import('../server.mjs')
    const shell = await startShell({ home, port: 0, echo: false, serviceUrl: `http://127.0.0.1:${svc.port}` })
    try {
      const transport = createTransport({ mode: 'shell', cfg: { shellUrl: `http://127.0.0.1:${shell.port}` }, log: () => {}, registry: new Map() })
      const ev = { time: Math.floor(T0 / 1000), user_id: 10001, sender: { nickname: '同伴' } }
      const event = buildEvent({ ev, line: '今晚吃什么好呢', mid: 'm-deploy-1' })
      const task = await transport.forward({ event })
      assert.equal(task.ok, true, '壳同步应答 ok（同步应答制，§2.1 注）')
      assert.equal(task.kind, 'reply', '回的是任务对象（两张契约唯一接缝）')
      assert.deepEqual(task.originRefs, ['qq-m-deploy-1'], 'originRefs 跟事件 id 走')
      // 部署日 ③ 的回话即发：task.payload.text → splitBubbles → deliver 逐气泡
      const bubbles = splitBubbles(task.payload.text)
      const sent = bubbles.map((b) => ({ chatType: 'private', userId: String(ev.user_id), text: b }))
      assert.equal(sent.length, 2, '两段回话拆两气泡（空行分段口径）')
      assert.deepEqual(sent, [
        { chatType: 'private', userId: '10001', text: '早呀。' },
        { chatType: 'private', userId: '10001', text: '记下了，都在账上。' },
      ])
      // 真话码透传：壳侧 INVALID_EVENT 原样交回桥的补告面
      const bad = await transport.forward({ event: { id: 'x', kind: 'message', text: '?' } })
      assert.equal(bad.ok, false)
      assert.equal(bad.code, 'INVALID_EVENT')
      transport.dispose()
    } finally {
      await shell.close()
    }
  } finally {
    await svc.close()
    model.server.close()
    cleanup(home)
  }
})

/** 夹具模型 mock（e2e 同款；回话固定两段——供气泡断言）。 */
function mockModel() {
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ content: [{ type: 'text', text: '早呀。\n\n记下了，都在账上。' }], stop_reason: 'end_turn', usage: { input_tokens: 30, output_tokens: 9 } }))
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }))
  })
}

function appendFileSyncLine(file, row) {
  appendFileSync(file, JSON.stringify(row) + '\n', 'utf8')
}
