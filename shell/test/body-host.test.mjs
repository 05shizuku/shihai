/**
 * shell/test/body-host.test.mjs —— 身体托管钉（R6 壳批 C，#37 甲案第一步；设计稿 §9/§11 V2-5/C0-12）。
 *
 * 判官钉面：
 *   ① **双喂同核一致钉（甲案验收钉，C0-12）**：同一输入四元组（状态快照 + 归一事件流 + 日种子 +
 *     拍距），壳侧 tickOnce 与核直调 tick 逐位同（JSON.stringify 全量比对——同机器同序必然逐位）；
 *   ② 接管语义钉：首拍游标拨到文件尾（v1 消费过的历史不重放）；新行按增量消费；
 *   ③ 校准旗钉（R1C-03 同款）：读不动挂旗零消费；恢复后拨到现行数，历史不重放；
 *   ④ v1 迁移零跳变钉（C0-9 后半）：mood 读数迁移瞬间逐位不变；
 *   ⑤ 账照长钉（#37 甲案）：快层词汇行落 body-events.jsonl（makeEvent 形状，未知 kind 归 other——
 *     协议层安全区，FAST_TO_EMOTION 无映射不折情绪流，C0-5）；
 *   ⑥ 配置兼容钉（C0-9 前半）：现役形状的 config.json 不改一字，经 mergeV2Cfg 消化后照跑；
 *   ⑦ 挂载位钉（server.mjs 追加位）：不点名身体家 = 不挂（真话）；点名 = 起拍写回 state.json。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tickOnce, startBodyHost, normalizeMoodEvent, BODY_TICK_MS } from '../body-host.mjs'
import { tick as coreTick, mergeV2Cfg, migrateStateV1toV2, daySeedOf, dayKeyFromMs, defaultStateV2, traitsForDay } from '../../dsh-body/lib/body-v2.mjs'
import { readMoodEvents } from '../../dsh-body/lib/store.js'
import { sproutRowToEvent } from '../../dsh-body/lib/v2-events.mjs'
import { atomicWriteJson } from '../../dsh-remember/lib/store.js'
import { tempHome, cleanup } from './helpers.mjs'

/** 确定性时刻：2026-12-01 12:00 +08（东八区日界内，白昼）。 */
const T1 = new Date('2026-12-01T12:00:00+08:00').getTime()
const T2 = T1 + 60_000
const T3 = T2 + 60_000

/** v1 state 夹具（body.js defaultState 形状；mood 非零好断迁移零跳变）。 */
function v1State(atMs) {
  return {
    version: 1,
    hunger: 42.5,
    energy: 81.25,
    mood: -7.5,
    anger: 0,
    sadness: 0,
    lastTick: new Date(atMs).toISOString(),
    lastActiveAt: new Date(atMs - 30 * 60_000).toISOString(),
    lastMeal: { at: new Date(atMs - 2 * 3600_000).toISOString(), id: 'lunch', label: '午饭', tier: 'full', tierLabel: '一顿正餐', fill: 40, balance: 12.5, topUp: false },
    mealsToday: [`${new Date(atMs).toISOString().slice(0, 10)}:breakfast`, `${new Date(atMs).toISOString().slice(0, 10)}:lunch`],
    missed: [],
    missedKeys: [],
    lastMissedAt: null,
    lastMissedLabels: [],
    moodEventsConsumed: 3,
    lastMoodEvent: { at: new Date(atMs - 3600_000).toISOString(), kind: 'sprout', reason: '心头一暖', from: 'dsh-remember' },
    lastSeenBalance: 12.5,
    lastTopUp: { at: new Date(atMs - 26 * 3600_000).toISOString(), amount: 20, fill: 45, mood: 12, tierLabel: '一大勺' },
    topUpCount: 18,
  }
}

/** mood-events.jsonl 行（dsh-remember sproutToBody 落账形状，设计稿 §1.6）。 */
function moodRow(atMs, kind, dominant, level, seedId) {
  return { at: atMs, kind, text: dominant ? '心头一暖' : '', detail: { seedId, dominant, level }, source: 'dsh-remember' }
}

/** 余额账夹具（R9 余额加饭接线）：.dshw-usage.json（v1 同源形状——store.js readBalance 只认 lastBalance）。 */
function writeUsageFile(dshHome, lastBalance) {
  writeFileSync(join(dshHome, '.dshw-usage.json'), JSON.stringify({ lastBalance, date: '2026-12-01' }), 'utf8')
}

/** 壳侧余额 IO 追加面摘除（R9：lastSeenBalance 由适配层落账，不属于核四元组——双喂比对时摘除）。 */
function stripShellIo(state) {
  const c = { ...state }
  delete c.lastSeenBalance
  return c
}

/** 身体家夹具：v1 state + mood-events 三行（两根 sprout + 一根 praise）+ 现役形状 config。 */
function bodyHomeFixture() {
  const home = tempHome()
  const bodyHome = join(home.home, '.dsh-body')
  mkdirSync(bodyHome, { recursive: true })
  const rows = [
    moodRow(T1 - 40 * 60_000, 'sprout', 'warm', 0.8, 's_aaa'),
    moodRow(T1 - 30 * 60_000, 'sprout', 'tense', 0.7, 's_bbb'),
    moodRow(T1 - 20 * 60_000, 'praise', '', 0, ''),
  ]
  writeFileSync(join(bodyHome, 'mood-events.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  atomicWriteJson(join(bodyHome, 'state.json'), v1State(T1 - 60_000), 0o600)
  // 现役形状的 v1 config（C0-9：不改一字照跑；键来自设计稿 §0-9 与 dsh-body DEFAULTS 同族）
  atomicWriteJson(join(bodyHome, 'config.json'), {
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
    energyDrain: 5,
    energyRest: 5,
    energyRecover: 15,
    maxCatchUpHours: 12,
    eventsEnabled: true,
  }, 0o600)
  return { ...home, bodyHome, rows }
}

/**
 * DSH 侧喂法（核直调——V2-5 的 DSH 适配层同口径）：同四元组直接进核。
 * 与壳侧 tickOnce 的唯一差别 = IO 层归谁做；数值/形状加工零差别（这就是钉的断言面）。
 */
function feedCoreDirectly({ rawStateText, rawCfgText, moodRows, nowMs }) {
  const rawCfg = rawCfgText ? JSON.parse(rawCfgText) : null
  const cfg = mergeV2Cfg(rawCfg && typeof rawCfg === 'object' ? rawCfg : null)
  const tzMin = cfg.tzOffsetMinutes
  const daySeed = daySeedOf(dayKeyFromMs(nowMs, tzMin), cfg.traitsEpoch) >>> 0
  const rawState = rawStateText ? JSON.parse(rawStateText) : null
  const prevState = rawState && Number(rawState.v) === 2 ? rawState : migrateStateV1toV2(rawState, nowMs, daySeed)
  const events = moodRows.map(normalizeMoodEvent).filter(Boolean)
  const out = coreTick(prevState, { nowMs, events, daySeed, cfg, tzOffsetMinutes: tzMin })
  return { ...out, events, daySeed, cfg }
}

test('双喂同核一致钉（甲案验收钉 C0-12）：壳侧 tickOnce ↔ 核直调 tick 逐位同（状态全量 + 词汇逐条）', async () => {
  const fx = bodyHomeFixture()
  try {
    // 夹具先落壳侧侧账（游标 0）——模拟「接管时壳侧从零起、本拍就要消费新行」的口径；
    // 接管首拍历史不重放的语义在下一颗钉单独钉。
    atomicWriteJson(join(fx.bodyHome, 'shell-host.json'), { v: 1, moodEventsConsumed: 0, moodCursorNeedsCalibration: false }, 0o600)
    const rawStateText = readFileSync(join(fx.bodyHome, 'state.json'), 'utf8')
    const rawCfgText = readFileSync(join(fx.bodyHome, 'config.json'), 'utf8')
    const logs = []
    const a = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T1, log: (m) => logs.push(m) })
    // DSH 侧喂法：同一份夹具原样进核（夹具行在壳侧读盘前后不变——mood-events 只读）
    const b = feedCoreDirectly({ rawStateText, rawCfgText, moodRows: fx.rows, nowMs: T1 })
    // R9 余额加饭接线：lastSeenBalance 是壳侧 IO 追加面（读余额账落账，读不出=null 如实），
    // 不属于核四元组——比对时摘除（核 normalizeState 对 v2 状态跨拍保留它，落账只在壳侧写）。
    assert.equal(JSON.stringify(stripShellIo(a.state)), JSON.stringify(stripShellIo(b.state)), '双喂一致：状态快照逐位同（C0-12；壳侧余额 IO 追加面摘除后比）')
    assert.deepEqual(a.utterances, b.utterances, '双喂一致：词汇产出逐条同')
    assert.deepEqual(a.events, b.events, '双喂一致：归一事件流逐条同（适配层零数值加工）')
    assert.equal(a.daySeed, b.daySeed, '日种子同源（四元组第三元）')
    assert.equal(a.consumed, 3, '三行 mood-events 全消费')
    assert.ok(a.state.v === 2, '产出是 v2 形状状态')
    // 夹具里 sprout warm 0.8 → mood 正向、tense 0.7 过强度门槛（Q7）→ anger 分向有动；praise 照折
    assert.ok(JSON.stringify(a.events).includes('"t":"sprout"'))
    assert.ok(logs.join('\n').includes('mood-events'), '真话面在日志')
  } finally {
    cleanup(fx.home)
  }
})

test('接管语义：首拍游标拨到文件尾（v1 消费过的历史不重放）；此后新行按增量消费', async () => {
  const fx = bodyHomeFixture()
  try {
    // 无侧账 = 接管首拍：壳侧游标在侧账（migrateStateV1toV2 有意丢弃 v1 游标，设计稿 §9），
    // 首拍以「文件现行数」为准——v1 时代已消费的 sprout 不许再进壳侧 echo 库。
    const r1 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T1, log: () => {} })
    assert.equal(r1.seeded, true, '接管首拍')
    assert.equal(r1.consumed, 0, '历史行（v1 时代已消费的 sprout）不重放')
    const side1 = JSON.parse(readFileSync(join(fx.bodyHome, 'shell-host.json'), 'utf8'))
    assert.equal(side1.moodEventsConsumed, 3, '游标拨到现行数')
    // 追两根新行（模拟接管后 remember 侧新执受）→ 下一拍增量消费
    const more = [moodRow(T2 - 60_000, 'sprout', 'lonely', 0.6, 's_ccc'), moodRow(T2 - 30_000, 'sad', '', 0, '')]
    const { appendFileSync } = await import('node:fs')
    for (const r of more) appendFileSync(join(fx.bodyHome, 'mood-events.jsonl'), JSON.stringify(r) + '\n', 'utf8')
    const r2 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T2, log: () => {} })
    assert.equal(r2.seeded, false)
    assert.equal(r2.consumed, 2, '新行增量消费')
    assert.equal(r2.events.length, 2)
    assert.deepEqual(r2.events[0], { t: 'sprout', dominant: 'lonely', level: 0.6 })
    assert.deepEqual(r2.events[1], { t: 'sad' })
    const side2 = JSON.parse(readFileSync(join(fx.bodyHome, 'shell-host.json'), 'utf8'))
    assert.equal(side2.moodEventsConsumed, 5)
    // 无新行拍：零事件照走动力学（五驱力仍在动——托管不是只在有话时才走）
    const r3 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T3, log: () => {} })
    assert.equal(r3.consumed, 0)
    assert.ok(r3.state.atMs === T3, '状态推进到本拍时刻')
  } finally {
    cleanup(fx.home)
  }
})

test('双喂同核一致（第二拍真对位）：盘上 v2 状态 + 同增量事件 + 同种子 → 壳侧与直调逐位同', async () => {
  const fx = bodyHomeFixture()
  try {
    // 第一拍（游标 0 起步，消费三行）
    atomicWriteJson(join(fx.bodyHome, 'shell-host.json'), { v: 1, moodEventsConsumed: 0, moodCursorNeedsCalibration: false }, 0o600)
    await tickOnce({ bodyHome: fx.bodyHome, nowMs: T1, log: () => {} })
    // 抓第一拍落盘的 v2 状态（第二拍的入态快照）——先拷走再让第二拍写回
    const snap2In = readFileSync(join(fx.bodyHome, 'state.json'), 'utf8')
    const { appendFileSync } = await import('node:fs')
    const more = [moodRow(T2 - 60_000, 'sprout', 'curious', 0.9, 's_ddd')]
    appendFileSync(join(fx.bodyHome, 'mood-events.jsonl'), JSON.stringify(more[0]) + '\n', 'utf8')
    const a2 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T2, log: () => {} })
    const b2 = feedCoreDirectly({ rawStateText: snap2In, rawCfgText: readFileSync(join(fx.bodyHome, 'config.json'), 'utf8'), moodRows: more, nowMs: T2 })
    assert.equal(JSON.stringify(stripShellIo(a2.state)), JSON.stringify(stripShellIo(b2.state)), '第二拍双喂逐位同（接管后持续口径；壳侧余额 IO 追加面摘除后比）')
    assert.deepEqual(a2.utterances, b2.utterances)
    assert.deepEqual(a2.events, b2.events)
  } finally {
    cleanup(fx.home)
  }
})

test('校准旗（R1C-03 同族）：mood-events 读不动挂旗零消费；恢复后拨到现行数、历史不重放', async () => {
  const fx = bodyHomeFixture()
  try {
    atomicWriteJson(join(fx.bodyHome, 'shell-host.json'), { v: 1, moodEventsConsumed: 0, moodCursorNeedsCalibration: false }, 0o600)
    // 读不动：目录挡路（Windows 上文件被占/权限拒的夹具形——用目录同名顶掉文件制造读失败）
    const mf = join(fx.bodyHome, 'mood-events.jsonl')
    rmSync(mf)
    mkdirSync(mf) // 同名目录 → readFileSync EISDIR = 在但读不出
    const r1 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T1, log: () => {} })
    assert.equal(r1.consumed, 0, '读不动 = 零事件照走动力学（不假装空）')
    const side1 = JSON.parse(readFileSync(join(fx.bodyHome, 'shell-host.json'), 'utf8'))
    assert.equal(side1.moodCursorNeedsCalibration, true, '校准旗挂上')
    // 恢复：拆目录放回文件（行数照旧 3）→ 下一拍校准：拨到现行数，历史不重放
    rmSync(mf, { recursive: true, force: true })
    writeFileSync(mf, fx.rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
    const r2 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T2, log: () => {} })
    assert.equal(r2.consumed, 0, '校准拍不消费历史')
    const side2 = JSON.parse(readFileSync(join(fx.bodyHome, 'shell-host.json'), 'utf8'))
    assert.equal(side2.moodCursorNeedsCalibration, false, '旗清了')
    assert.equal(side2.moodEventsConsumed, 3, '拨到现行数（历史不重放）')
  } finally {
    cleanup(fx.home)
  }
})

test('v1 迁移零跳变（C0-9 后半）：mood 读数迁移瞬间逐位不变；seq 相位=日种子（同输入两次迁移逐位同）', () => {
  const raw = v1State(T1 - 60_000)
  const seed = daySeedOf(dayKeyFromMs(T1, 480), 0) >>> 0
  const m1 = migrateStateV1toV2(raw, T1, seed)
  const m2 = migrateStateV1toV2(raw, T1, seed)
  assert.equal(JSON.stringify(m1), JSON.stringify(m2), '同输入两次迁移逐位同')
  assert.equal(m1.mood, raw.mood, 'mood 读数零跳变')
  assert.equal(m1.moodSpring, raw.mood, 'v1.mood 直入弹簧（echo 全零 → 显示读数恒等）')
  assert.equal(m1.seq, seed, '迁移随机相位 = 日种子（§8.5 四元组自洽）')
  assert.equal(m1.missedCountToday, 0)
  assert.equal(m1.topUpCount, 18)
  assert.equal(m1.lastTopUp.amount, 20)
  assert.ok(m1.armedHunger70 === true && m1.armedHunger75 === true && m1.armedEnergy25 === true, '读数在回臂带内 = 武装（v1 时代没报过的才报）')
})

test('账照长（#37 甲案）：快层词汇行落 body-events.jsonl（makeEvent 形状；未知 kind 归 other 安全区）', async () => {
  const fx = bodyHomeFixture()
  try {
    atomicWriteJson(join(fx.bodyHome, 'shell-host.json'), { v: 1, moodEventsConsumed: 0, moodCursorNeedsCalibration: false }, 0o600)
    const r = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T1, log: () => {} })
    assert.ok(r.utterances.length > 0, '夹具事件族必有产出（meal/topup 词汇由 lastMeal 触发与否看动力学， sprout 走 warmed/restless 桶）')
    // 不管本拍产了几条，账上每行都过 makeEvent 闸（文本非空、时刻有效、kind 归 FAST_KINDS|other）
    const raw = readFileSync(join(fx.bodyHome, 'body-events.jsonl'), 'utf8')
    const rows = raw.trim().split('\n').filter(Boolean).map((x) => JSON.parse(x))
    assert.equal(rows.length, r.utterances.length, '账行数 = 产出数（一一对应）')
    for (const row of rows) {
      assert.ok(Number.isFinite(row.at) && row.at > 0)
      assert.ok(typeof row.text === 'string' && row.text.trim())
      assert.ok(['meal', 'missed', 'topup', 'mood', 'threshold', 'other'].includes(row.kind), `词汇行 kind 过 v1 FAST 闸（${row.kind}）`)
      assert.equal(row.source, 'dsh-body')
      assert.ok(!/[0-9０-９]/.test(row.text), '零阿拉伯数字（C0-10 硬不变量继承）')
    }
  } finally {
    cleanup(fx.home)
  }
})

test('配置兼容（C0-9 前半）：现役形状 config.json 不改一字 → mergeV2Cfg 消化后照跑（v1 键进 v2 形）', async () => {
  const fx = bodyHomeFixture()
  try {
    atomicWriteJson(join(fx.bodyHome, 'shell-host.json'), { v: 1, moodEventsConsumed: 0, moodCursorNeedsCalibration: false }, 0o600)
    const raw = JSON.parse(readFileSync(join(fx.bodyHome, 'config.json'), 'utf8'))
    const merged = mergeV2Cfg(raw)
    assert.equal(merged.meals.breakfast, '08:30', '三餐锚点随 v1 config 走（基线锚定）')
    assert.equal(merged.meals.dinner, '17:30')
    assert.equal(merged.tiers.meal.full.fill, 40, '档位表消化（v1 tiers → v2 tiers.meal）')
    assert.equal(merged.sleep.start, '00:00')
    assert.equal(merged.maxTickMinutes, 720, 'maxCatchUpHours×60（digest 口径）')
    assert.equal(merged.tzOffsetMinutes, 480, '东八区缺省（v1 config 无此键不跳）')
    // 同 config 两次 merge 逐字同（确定性）
    assert.equal(JSON.stringify(merged), JSON.stringify(mergeV2Cfg(raw)))
    // 坏数字喂进来不炸（C0-3 兜底）：核内 clamp 接住
    const bad = mergeV2Cfg({ ...raw, v2: { hunger: { sigma: 1e9 } } })
    assert.ok(Number.isFinite(bad.hunger.sigma))
  } finally {
    cleanup(fx.home)
  }
})

test('托管拍的状态文件事故真话：state.json 在但读不出 → 拒跑（L60 判据，不假装默认态）', async () => {
  const fx = bodyHomeFixture()
  try {
    const sf = join(fx.bodyHome, 'state.json')
    rmSync(sf)
    mkdirSync(sf) // 同名目录 = 在但读不出
    await assert.rejects(() => tickOnce({ bodyHome: fx.bodyHome, nowMs: T1, log: () => {} }), /在但读不出.*事故|事故/)
  } finally {
    cleanup(fx.home)
  }
})

test('normalizeMoodEvent：幻影防（level 缺失/为 0 的行不喂，R1C-17 同族口径）；未知 kind 丢弃', () => {
  assert.deepEqual(normalizeMoodEvent({ kind: 'sprout', detail: { dominant: 'warm', level: 0.8 } }), { t: 'sprout', dominant: 'warm', level: 0.8 })
  assert.equal(normalizeMoodEvent({ kind: 'sprout', detail: { dominant: 'warm' } }), null, 'level 缺失不喂')
  assert.equal(normalizeMoodEvent({ kind: 'sprout', detail: { dominant: 'warm', level: 0 } }), null, 'level 0 不喂')
  assert.equal(normalizeMoodEvent({ kind: 'sprout', detail: { dominant: '', level: 0.5 } }), null, 'dominant 缺不喂')
  assert.deepEqual(normalizeMoodEvent({ kind: 'sprout', detail: { dominant: 'warm', level: 2 } }), { t: 'sprout', dominant: 'warm', level: 1 }, 'level 钳 [0,1]')
  assert.deepEqual(normalizeMoodEvent({ kind: 'praise' }), { t: 'praise' })
  assert.deepEqual(normalizeMoodEvent({ kind: 'insult' }), { t: 'insult' })
  assert.deepEqual(normalizeMoodEvent({ kind: 'sad' }), { t: 'sad' })
  assert.equal(normalizeMoodEvent({ kind: 'meal' }), null, 'mood-events 里不存在的 kind 丢弃（核只认归一形状）')
  assert.equal(normalizeMoodEvent(null), null)
})

test('挂载位钉（server.mjs 追加位）：不点名身体家 = 不挂；点名 opts.bodyHome = 起拍写回', async () => {
  const { home, shellDir } = tempHome()
  const { writeServiceToken } = await import('./helpers.mjs')
  writeServiceToken(home)
  let svc
  let shell
  try {
    const { startServer } = await import('../../service/server.mjs')
    svc = await startServer({ home, port: 0, echo: false })
    const { atomicWriteJson: w } = await import('../../dsh-remember/lib/store.js')
    w(join(shellDir, 'config.json'), { v: 1, channels: [{ name: 'mock', api: 'deepseek-account', model: 'mock-flash', credential: 'c' }] }, 0o600)
    w(join(shellDir, 'credentials.json'), { v: 1, channels: { c: { token: 'TEST_TOKEN_BODY' } } }, 0o600)
    const { startShell } = await import('../server.mjs')
    // 不点名：默认不挂（本批不切生产——生产 .dsh-body 归 v1 在役 tick）
    shell = await startShell({ home, port: 0, echo: false, serviceUrl: `http://127.0.0.1:${svc.port}` })
    assert.ok(!existsSync(join(home, '.dsh-body', 'shell-host.json')), '缺省不挂——壳不双写生产身体家')
    await shell.close()
    // 点名临时身体家：起拍 immediate → state.json 写回（v2 形状）
    const bodyHome = join(home, '.dsh-body-test')
    mkdirSync(bodyHome, { recursive: true })
    atomicWriteJson(join(bodyHome, 'state.json'), v1State(Date.now() - 60_000), 0o600)
    shell = await startShell({ home, port: 0, echo: false, serviceUrl: `http://127.0.0.1:${svc.port}`, bodyHome, bodyTickMs: 3600_000 })
    const st = JSON.parse(readFileSync(join(bodyHome, 'state.json'), 'utf8'))
    assert.equal(st.v, 2, '壳 tick 喂核后写回 v2 状态（迁移+一拍动力学）')
    assert.ok(existsSync(join(bodyHome, 'shell-host.json')), '游标侧账落位（游标随适配层走）')
    await shell.close()
  } finally {
    if (shell) await shell.close()
    if (svc) await svc.close()
    cleanup(home)
  }
})

test('startBodyHost：alive 假 = 自停；BODY_TICK_MS = 60 秒拍（R9 收紧：v1 同款节奏，掉线感修复）', async () => {
  const fx = bodyHomeFixture()
  try {
    let alive = true
    const host = startBodyHost({ bodyHome: fx.bodyHome, log: () => {}, now: () => T1, intervalMs: 3600_000, alive: () => alive })
    const stop = host.start({ immediate: true })
    assert.equal(BODY_TICK_MS, 60_000)
    assert.ok(existsSync(join(fx.bodyHome, 'shell-host.json')), 'immediate 首拍已落侧账')
    alive = false
    await host.tick() // 下一次显式 tick：alive 假 → 自停
    assert.equal(host.describe().ticking, false, '悬空拍不留（壳锁不在手自停）')
    stop()
  } finally {
    cleanup(fx.home)
  }
})

test('缺参真话：bodyHome 缺 / nowMs 非法 → 拒跑（托管钟不认路不乱跑）', async () => {
  await assert.rejects(() => tickOnce({ bodyHome: '', nowMs: T1 }), /bodyHome 缺/)
  await assert.rejects(() => tickOnce({ bodyHome: 'x', nowMs: 0 }), /nowMs/)
  await assert.rejects(() => tickOnce({ bodyHome: 'x', nowMs: '明天' }), /nowMs/)
})

// ───────────────────── R9 余额加饭接线钉（V2-2 迁移丢弃面的适配层接线口） ─────────────────────

test('R9 余额读面：.dshw-usage.json 夹具 → state.lastSeenBalance；cfg.balanceFile 透传；读不出 = null 如实', async () => {
  const fx = bodyHomeFixture()
  try {
    atomicWriteJson(join(fx.bodyHome, 'shell-host.json'), { v: 1, moodEventsConsumed: 0, moodCursorNeedsCalibration: false }, 0o600)
    writeUsageFile(fx.home, 12.5) // TEST_ 夹具值（合成，非真账）
    const r1 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T1, log: () => {} })
    assert.equal(r1.state.lastSeenBalance, 12.5, '余额读面落账 state.lastSeenBalance（v1 readBalance 同源）')
    assert.equal(r1.state.topUpCount, 18, '第一次看到只记基准不触发（v1 detectTopUp 同款：无基准不算）')
    // cfg.balanceFile 语义对齐（v1 cfg 同款：balanceFile 指哪读哪——store.js readBalance 单实现）
    const alt = join(fx.home, 'alt-usage.json')
    writeFileSync(alt, JSON.stringify({ lastBalance: 7.25 }), 'utf8')
    const cfgRaw = JSON.parse(readFileSync(join(fx.bodyHome, 'config.json'), 'utf8'))
    cfgRaw.balanceFile = alt
    atomicWriteJson(join(fx.bodyHome, 'config.json'), cfgRaw, 0o600)
    const r2 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T2, log: () => {} })
    assert.equal(r2.state.lastSeenBalance, 7.25, 'cfg.balanceFile 透传（缺省 join(dshHome,.dshw-usage.json) 之外的显式路径）')
    // 读不出 = balance null 如实（删账重拍；星图显示「不知道」，不拿旧值冒充现值）
    rmSync(alt)
    const r3 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T3, log: () => {} })
    assert.equal(r3.state.lastSeenBalance, null, '读不出 = balance null 如实')
    assert.equal(r3.state.topUpCount, 18, '读不出不是「没读到=添了」——不触发')
  } finally {
    cleanup(fx.home)
  }
})

test('R9 加饭检测：余额涨 → topup 事件喂核 → topUpCount+1 + mood 正冲 + 「添了饭」词汇落账；没涨/掉不认', async () => {
  const fx = bodyHomeFixture()
  try {
    atomicWriteJson(join(fx.bodyHome, 'shell-host.json'), { v: 1, moodEventsConsumed: 0, moodCursorNeedsCalibration: false }, 0o600)
    writeUsageFile(fx.home, 12.5)
    const r1 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T1, log: () => {} }) // 基准落盘拍（第一次看到不触发）
    assert.equal(r1.state.topUpCount, 18)
    // 涨 3 元（TEST_ 夹具值）→ 下一拍认出加饭（v1 applyTopUp 语义由核走：min:2.4 档 → fill 10 / mood 8 / 一勺——R11 量纲随动）
    writeUsageFile(fx.home, 15.5)
    const r2 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T2, log: () => {} })
    assert.ok(r2.events.some((e) => e.t === 'topup' && e.amount === 3), 'topup 事件已喂核（amount=涨额）')
    assert.equal(r2.state.topUpCount, 19, 'topUpCount +1')
    assert.equal(r2.state.lastTopUp.amount, 3, 'lastTopUp.amount=涨额')
    assert.equal(r2.state.lastTopUp.tierLabel, '一勺', '档位标签（v1 TOPUP_TIERS 收编进核）')
    assert.equal(r2.state.lastTopUp.fill, 10, '档位 fill（min:2.4 档 → 10——R11 量纲随动，旧 30）')
    assert.ok(r2.state.echoPos > 0, 'mood 正冲进 echo 库（Q3 机制载体）')
    assert.ok(r2.state.mood > r1.state.mood + 5, '显示读数 mood 正冲可见（tier.mood=8 − 弹簧小动）')
    assert.equal(r2.state.lastMeal.tier, 'topup', '加饭也记 lastMeal（核内口径）')
    const rows = readFileSync(join(fx.bodyHome, 'body-events.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((x) => JSON.parse(x))
    const topupRows = rows.filter((x) => x.kind === 'topup')
    assert.equal(topupRows.length, 1, '「他往锅里添了饭」词汇落 body-events（同款词汇面）')
    assert.ok(topupRows[0].text.includes('添了饭'))
    assert.ok(!/[0-9０-９]/.test(topupRows[0].text), '零阿拉伯数字（C0-10 硬不变量）')
    // 没涨不认：余额不变再拍
    const r3 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T3, log: () => {} })
    assert.equal(r3.state.topUpCount, 19, '余额没涨不触发')
    assert.equal(r3.state.lastSeenBalance, 15.5, '基准照实更新')
  } finally {
    cleanup(fx.home)
  }
})

test('R9 开关与只认涨：cfg.topUpEnabled=false → 余额涨也不喂（余额读面照跑）；余额降如实落账不触发', async () => {
  const fx = bodyHomeFixture()
  try {
    atomicWriteJson(join(fx.bodyHome, 'shell-host.json'), { v: 1, moodEventsConsumed: 0, moodCursorNeedsCalibration: false }, 0o600)
    const cfgRaw = JSON.parse(readFileSync(join(fx.bodyHome, 'config.json'), 'utf8'))
    cfgRaw.topUpEnabled = false // v1 DEFAULTS.topUpEnabled=true 的显式关（mergeV2Cfg 深合并透传）
    atomicWriteJson(join(fx.bodyHome, 'config.json'), cfgRaw, 0o600)
    writeUsageFile(fx.home, 12.5)
    await tickOnce({ bodyHome: fx.bodyHome, nowMs: T1, log: () => {} })
    writeUsageFile(fx.home, 15.5)
    const r2 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T2, log: () => {} })
    assert.equal(r2.state.topUpCount, 18, '开关关 → 不喂 topup（v1 同款开关）')
    assert.equal(r2.state.lastSeenBalance, 15.5, '余额读面照跑（读面与检测面分立）')
    // 开关开回来 + 余额降 → 只认涨不认掉，降了也如实落账
    cfgRaw.topUpEnabled = true
    atomicWriteJson(join(fx.bodyHome, 'config.json'), cfgRaw, 0o600)
    writeUsageFile(fx.home, 10)
    const r3 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T3, log: () => {} })
    assert.equal(r3.state.topUpCount, 18, '余额降不认（只认涨）')
    assert.equal(r3.state.lastSeenBalance, 10, '降了也是真话，如实落账')
  } finally {
    cleanup(fx.home)
  }
})

test('R10B-03 Q7 双闸等价：壳侧 normalizeMoodEvent 与 DSH 侧 sproutRowToEvent 对同一组行同判（归一委托单实现后的行为钉）', () => {
  const rows = [
    { kind: 'sprout', detail: { dominant: 'tense', level: 0.3 } }, // Q7 闸：anger 轴低强度 → 两侧都拒（修复前壳路会照折 mood −1.2）
    { kind: 'sprout', detail: { dominant: 'tense', level: 0.75 } }, // 过闸 → 两侧都收
    { kind: 'sprout', detail: { dominant: 'restless', level: 0.59 } }, // 闸内 → 拒
    { kind: 'sprout', detail: { dominant: 'restless', level: 0.6 } }, // 闸边界（<0.6 才滤）→ 收
    { kind: 'sprout', detail: { dominant: 'warm', level: 0.4 } }, // 非 anger 轴 → 收
    { kind: 'sprout', detail: { dominant: '莫须有', level: 0.9 } }, // 未知 dominant（白名单外）→ 两侧都拒
    { kind: 'sprout', detail: { dominant: 'warm', level: 0 } }, // level 0 幻影（R1C-17 同族）→ 拒
    { kind: 'sprout', detail: {} }, // 缺 level → 拒
    { kind: 'praise' }, { kind: 'insult' }, { kind: 'sad' }, // v1 直通三件 → 两侧都收
    { kind: 'comment', text: 'x' }, // 未知 kind → 拒
  ]
  for (const row of rows) {
    const shellEv = normalizeMoodEvent(row)
    const dshEv = sproutRowToEvent(row)
    assert.equal(!!shellEv, !!dshEv, `同判：${JSON.stringify(row)} → 壳=${!!shellEv} DSH=${!!dshEv}`)
    if (shellEv && row.kind === 'sprout') {
      assert.equal(shellEv.dominant, dshEv.dominant, '归一字段同源')
      assert.equal(shellEv.level, dshEv.level, 'level 同源（clamp 同一把尺）')
    }
  }
})

// ─────────────────────────── R11-G2（V2-3 残量）：宿主活跃 + 长沉默 喂核钉 ───────────────────────────

test('R11-G2 宿主活跃喂核（V2-3 残量）：会话册 mtime 前进 → activity 喂核 + lastHostActiveAtMs 记账；同 mtime 不重喂；首见只记基准', async () => {
  const fx = bodyHomeFixture()
  try {
    const sessDir = join(fx.home, 'shihai-shell', 'sessions')
    mkdirSync(sessDir, { recursive: true })
    const book = join(sessDir, 'web-private-companion.jsonl')
    writeFileSync(book, '{"at":1}\n', 'utf8')
    utimesSync(book, new Date(T1 - 3600_000), new Date(T1 - 3600_000)) // 夹具册面：首见时刻前一小时动过
    atomicWriteJson(join(fx.bodyHome, 'shell-host.json'), { v: 1, moodEventsConsumed: 3, moodCursorNeedsCalibration: false }, 0o600)
    const a = await tickOnce({ bodyHome: fx.bodyHome, sessionsDir: sessDir, nowMs: T1, log: () => {} })
    assert.ok(!a.events.some((e) => e.t === 'activity'), '首见只记基准不喂（topup 接管同款——没有对照谈不上「新活跃」）')
    const side1 = JSON.parse(readFileSync(join(fx.bodyHome, 'shell-host.json'), 'utf8'))
    assert.equal(side1.activitySeenMs, T1 - 3600_000, '首见基准 = 册 mtime（防重喂账立起）')
    // mtime 前进 → 喂一次 activity（at = 册 mtime；核状态 lastHostActiveAtMs 记到）
    utimesSync(book, new Date(T1 - 30 * 60_000), new Date(T1 - 30 * 60_000))
    const b = await tickOnce({ bodyHome: fx.bodyHome, sessionsDir: sessDir, nowMs: T2, log: () => {} })
    const act = b.events.filter((e) => e.t === 'activity')
    assert.equal(act.length, 1, 'mtime 前进 → 恰一次 activity 事件')
    assert.equal(act[0].at, T1 - 30 * 60_000, 'at = 册 mtime（形状照核分支：{t, at}）')
    assert.equal(b.state.lastHostActiveAtMs, T1 - 30 * 60_000, '核状态 lastHostActiveAtMs 记到（energy 干活/安静分层的依据）')
    // 同 mtime 再拍 → 不重喂（同一次活跃只喂一次）
    const c = await tickOnce({ bodyHome: fx.bodyHome, sessionsDir: sessDir, nowMs: T3, log: () => {} })
    assert.ok(!c.events.some((e) => e.t === 'activity'), '同一次活跃只喂一次（侧账记位）')
  } finally {
    cleanup(fx.home)
  }
})

test('R11-G2 长沉默喂核（V2-3 残量）：安静过「阈值×今天社交电量」→ silence 喂核（「有点想她了」+ 核日账）；同段只喂一次；阈值边界两侧', async () => {
  const fx = bodyHomeFixture()
  try {
    // 阈值与核同源计算：baseHours（Q4 拍板 B = 6h）× 今天 sociability（traitsForDay 同种子同拍）
    const rawCfg = JSON.parse(readFileSync(join(fx.bodyHome, 'config.json'), 'utf8'))
    const cfg = mergeV2Cfg(rawCfg)
    const tzMin = cfg.tzOffsetMinutes
    const daySeed = daySeedOf(dayKeyFromMs(T1, tzMin), cfg.traitsEpoch) >>> 0
    const soc = traitsForDay(T1, cfg, tzMin, daySeed).sociability
    const thMs = cfg.silence.baseHours * soc * 3600_000
    assert.ok(thMs > 60_000, `阈值量级合理（${Math.round(thMs / 60000)} 分钟）`)
    // 阈值内侧 1 分钟：不喂
    const inside = T1 - Math.round(thMs) + 60_000
    atomicWriteJson(join(fx.bodyHome, 'state.json'), { ...v1State(T1), lastActiveAt: new Date(inside).toISOString() }, 0o600)
    atomicWriteJson(join(fx.bodyHome, 'shell-host.json'), { v: 1, moodEventsConsumed: 3, activitySeenMs: inside, silenceFedAnchorMs: 0 }, 0o600)
    const a = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T1, log: () => {} })
    assert.ok(!a.events.some((e) => e.t === 'silence'), '安静未过阈值（×今天社交电量）不喂')
    assert.equal(a.state.silenceCountToday, 0, '核日账零')
    // 阈值外侧 1 分钟：喂（形状 {t:'silence'}；核内 sadness/mood 冲击 + 日账 + Q4 文案）
    const outside = T1 - Math.round(thMs) - 60_000
    atomicWriteJson(join(fx.bodyHome, 'state.json'), { ...v1State(T1), lastActiveAt: new Date(outside).toISOString() }, 0o600)
    atomicWriteJson(join(fx.bodyHome, 'shell-host.json'), { v: 1, moodEventsConsumed: 3, activitySeenMs: outside, silenceFedAnchorMs: 0 }, 0o600)
    const b = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T1, log: () => {} })
    assert.equal(b.events.filter((e) => e.t === 'silence').length, 1, '安静过阈值 → 恰一次 silence 事件')
    assert.equal(b.state.silenceCountToday, 1, '核日账记一次（日限 2 次在核内）')
    assert.ok(b.utterances.some((u) => u.text === '有点想她了'), 'Q4 拍板文案从核里出来（C0-10：零数字）')
    const side2 = JSON.parse(readFileSync(join(fx.bodyHome, 'shell-host.json'), 'utf8'))
    assert.equal(side2.silenceFedAnchorMs, outside, '侧账记下已喂的锚（同段只喂一次的防重喂位）')
    // 同锚再拍：不重喂（锚没动 = 同一段沉默）
    const c = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T2, log: () => {} })
    assert.ok(!c.events.some((e) => e.t === 'silence'), '同一段沉默只喂一次')
    assert.equal(c.state.silenceCountToday, 1, '日账不涨')
  } finally {
    cleanup(fx.home)
  }
})

test('R11R-09 沉默锚前移重计时（复审补钉）：同段喂过后新活跃把锚前移 → 计时重新起算不立即重喂；新锚再过阈值 → 第二段 silence（核日限 2 内合法）', async () => {
  const fx = bodyHomeFixture()
  try {
    const rawCfg = JSON.parse(readFileSync(join(fx.bodyHome, 'config.json'), 'utf8'))
    const cfg = mergeV2Cfg(rawCfg)
    const tzMin = cfg.tzOffsetMinutes
    const daySeed = daySeedOf(dayKeyFromMs(T1, tzMin), cfg.traitsEpoch) >>> 0
    const soc = traitsForDay(T1, cfg, tzMin, daySeed).sociability
    const thMs = cfg.silence.baseHours * soc * 3600_000
    // 第一段：老锚（过阈值）→ 喂一次，侧账记锚 A
    const anchorA = T1 - Math.round(thMs) - 60_000
    atomicWriteJson(join(fx.bodyHome, 'state.json'), { ...v1State(T1), lastActiveAt: new Date(anchorA).toISOString() }, 0o600)
    atomicWriteJson(join(fx.bodyHome, 'shell-host.json'), { v: 1, moodEventsConsumed: 3, activitySeenMs: anchorA, silenceFedAnchorMs: 0 }, 0o600)
    const a = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T1, log: () => {} })
    assert.equal(a.events.filter((e) => e.t === 'silence').length, 1, '第一段沉默恰喂一次')
    const sideA = JSON.parse(readFileSync(join(fx.bodyHome, 'shell-host.json'), 'utf8'))
    assert.equal(sideA.silenceFedAnchorMs, anchorA, '侧账记锚 A')
    // 锚前移（新活跃）到 2 分钟前：计时重新起算——新锚远未过阈值，不立即重喂
    const anchorB = T1 - 120_000
    atomicWriteJson(join(fx.bodyHome, 'shell-host.json'), { v: 1, moodEventsConsumed: 3, activitySeenMs: anchorB, silenceFedAnchorMs: anchorA }, 0o600)
    atomicWriteJson(join(fx.bodyHome, 'state.json'), { ...v1State(T1), lastActiveAt: new Date(anchorB).toISOString() }, 0o600)
    const b = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T1, log: () => {} })
    assert.ok(!b.events.some((e) => e.t === 'silence'), '锚前移 → 计时重新起算（不拿老锚的「已安静很久」立刻重喂）')
    // 新锚安静继续过阈值 → 第二段 silence（同一天第二段，核日限 2 之内合法）
    const t2 = anchorB + Math.round(thMs) + 60_000
    const c = await tickOnce({ bodyHome: fx.bodyHome, nowMs: t2, log: () => {} })
    assert.equal(c.events.filter((e) => e.t === 'silence').length, 1, '新锚过阈值 → 第二段 silence 喂核')
    assert.ok(c.state.silenceCountToday <= 2, '核日限 2 兜底仍然成立')
    const sideC = JSON.parse(readFileSync(join(fx.bodyHome, 'shell-host.json'), 'utf8'))
    assert.equal(sideC.silenceFedAnchorMs, anchorB, '侧账锚前移到 B（防重喂账跟着走）')
  } finally {
    cleanup(fx.home)
  }
})

test('R11-G2 关闸与缺省目录（V2-3 残量）：cfg.v2.silence.baseHours=0 → 长沉默关（Q4 档 C 对应物）；不点名 sessionsDir = <身体家父>/shihai-shell/sessions 照样观测', async () => {
  const fx = bodyHomeFixture()
  try {
    const rawCfg = JSON.parse(readFileSync(join(fx.bodyHome, 'config.json'), 'utf8'))
    rawCfg.v2 = { silence: { baseHours: 0 } }
    writeFileSync(join(fx.bodyHome, 'config.json'), JSON.stringify(rawCfg), 'utf8')
    const anchor = T1 - 48 * 3600_000
    atomicWriteJson(join(fx.bodyHome, 'state.json'), { ...v1State(T1), lastActiveAt: new Date(anchor).toISOString() }, 0o600)
    atomicWriteJson(join(fx.bodyHome, 'shell-host.json'), { v: 1, moodEventsConsumed: 3, activitySeenMs: anchor, silenceFedAnchorMs: 0 }, 0o600)
    const a = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T1, log: () => {} })
    assert.ok(!a.events.some((e) => e.t === 'silence'), 'baseHours=0 关长沉默（安静再久也不喂）')
  } finally {
    cleanup(fx.home)
  }
  // 缺省派生：不传 sessionsDir，册放在生产布局的派生路径上照样观测到
  const fx2 = bodyHomeFixture()
  try {
    const sessDir = join(fx2.home, 'shihai-shell', 'sessions') // = defaultSessionsDir(bodyHome)
    mkdirSync(sessDir, { recursive: true })
    const book = join(sessDir, 'qq-private-u0001.jsonl')
    writeFileSync(book, '{"at":1}\n', 'utf8')
    utimesSync(book, new Date(T2 - 120_000), new Date(T2 - 120_000))
    atomicWriteJson(join(fx2.bodyHome, 'shell-host.json'), { v: 1, moodEventsConsumed: 3, activitySeenMs: T2 - 600_000 }, 0o600)
    const a = await tickOnce({ bodyHome: fx2.bodyHome, nowMs: T2, log: () => {} })
    const act = a.events.filter((e) => e.t === 'activity')
    assert.equal(act.length, 1, '缺省目录观测到 mtime 前进并喂核（生产布局零配置）')
    assert.equal(act[0].at, T2 - 120_000, 'at = 册 mtime')
  } finally {
    cleanup(fx2.home)
  }
})
