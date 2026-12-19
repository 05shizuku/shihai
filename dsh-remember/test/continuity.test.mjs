/**
 * test/continuity.test.mjs —— 接续卡（生命内核三期 A）钉组。
 *
 * 五族钉：
 *   1. doing 提炼：意图层最近一小时 → 一句（0 件不编 / 单件带引号 / 多件带计数 / 超窗不算）
 *   2. onMind 拣选：status=open 按分量取前 2；superseded/private/sealed/resolved/无 status 不上卡；
 *      每条只留 id + 一句话（码点截断）
 *   3. 卡形状与渲染：buildCard 全字段；renderContinuitySection 新鲜窗（5 分钟内才出字，
 *      陈旧/未来时刻 → 空段）；空字段不占行；空卡 → ''
 *   4. 邻居读面：channelSnapshotOf（v2 有通道 → 七读数；v1 无通道 → null）；owedFromReachState
 *      （只认 pending，封顶截短）；readBodyMoodBase（stateFile 覆盖跟 body 的 config.json 走）
 *   5. 段渲染接线：status.currentContinuitySection——新卡出字 + 出口包裹；旧卡/关档/无文件 → ''
 *
 * 隐私：合成口径——占位文本，零真名零号。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createBook, loadEmotionIndex, loadFeelTracker } from '../../core/protocol/book.js'
import {
  buildCard,
  channelSnapshotOf,
  CONTINUITY_FILE,
  distillDoing,
  owedFromReachState,
  pickOnMind,
  readBodyMoodBase,
  readCard,
  renderContinuitySection,
  writeCard,
} from '../lib/continuity.js'
import { createEmotionCommands } from '../commands/emotion.mjs'
import { createLedgerCommands } from '../commands/ledger.mjs'
import { createStatusCommands } from '../commands/status.mjs'
import { MEMORY_NOTE } from '../../core/protocol/trust.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const T0 = new Date(2026, 11, 19, 12, 0, 0).getTime()
const MIN = 60_000

// ------------------------------------------------- 纯函数：doing 提炼

const ev = (at, text, over = {}) => ({ id: `i_${at}_${text.length}`, at, text, source: 'qq-bridge', ...over })

test('T-1 doing 提炼：0 件不编；超窗不算；单件带引号；多件带计数且最新句在头', () => {
  assert.equal(distillDoing([], T0), '', '没事件 → 空（不编）')
  assert.equal(distillDoing([ev(T0 - 61 * MIN, '一小时前的话')], T0), '', '只有超窗的 → 空')
  assert.equal(distillDoing([ev(T0 - 5 * MIN, '在群里聊记忆架构')], T0), '「在群里聊记忆架构」')
  assert.equal(
    distillDoing([ev(T0 - 30 * MIN, '早先的事'), ev(T0 - 5 * MIN, '最新这句')], T0),
    '「最新这句」等 2 件事',
    '多件：最新句 + 计数（at 大的是最新）',
  )
  const long = distillDoing([ev(T0 - 5 * MIN, 'x'.repeat(80))], T0)
  assert.ok(long.length <= 30, '最新句有码点截断（不整段搬进卡）')
})

// ------------------------------------------------- 纯函数：onMind 拣选

const node = (id, weight, over = {}) => ({ id, text: `挂念 ${id}`, weight, at: T0 - MIN, kind: 'fact', ...over })

test('T-2 onMind：status=open 按分量取前 2；别的状态/被顶下/按住/深观层不上卡', () => {
  const nodes = [
    node('r_a', 0.3, { status: 'open' }),
    node('r_b', 0.9, { status: 'open' }),
    node('r_c', 0.6, { status: 'open' }),
    node('r_d', 0.99, { status: 'resolved' }), // 已闭环 → 不挂念
    node('r_e', 0.95, { superseded: true, status: 'open' }), // 被顶下 → 不算现在的认识
    node('r_f', 0.95, { private: true, status: 'open' }), // 深观层 → 不摊开
    node('r_g', 0.95, { sealed: true, status: 'open' }), // 被按住 → 不冒出来
    node('r_h', 0.5), // 无 status（中性）→ 不上卡
  ]
  const got = pickOnMind(nodes, T0)
  assert.deepEqual(got.map((m) => m.id), ['r_b', 'r_c'], '只留活的 open，按分量前 2')
  for (const m of got) {
    assert.equal(typeof m.id, 'string')
    assert.ok(m.text.length > 0 && m.text.length <= 30, '每条只留 id + 一句话')
  }
  assert.deepEqual(pickOnMind([], T0), [], '空账 → 空')
  // 同分量：更新的在前
  const tied = pickOnMind(
    [node('r_old', 0.5, { status: 'open', at: T0 - 10 * MIN }), node('r_new', 0.5, { status: 'open', at: T0 - 1 * MIN })],
    T0,
  )
  assert.deepEqual(tied.map((m) => m.id), ['r_new', 'r_old'])
})

// ------------------------------------------------- 纯函数：卡形状与渲染

test('T-3 buildCard：全字段齐；owed/moodBase 原样带；lastSeen 缺省 = at', () => {
  const card = buildCard({
    now: T0,
    intentEvents: [ev(T0 - 5 * MIN, '在群里聊记忆架构')],
    nodes: [node('r_a', 0.9, { status: 'open' })],
    moodBase: { dopamine: 60, energy: 70 },
    owed: [{ to: 'session-1', text: '还欠一句' }],
  })
  assert.equal(card.at, T0)
  assert.equal(card.lastSeen, T0, '周期卡 lastSeen = at')
  assert.equal(card.doing, '「在群里聊记忆架构」')
  assert.deepEqual(card.owed, [{ to: 'session-1', text: '还欠一句' }])
  assert.deepEqual(card.moodBase, { dopamine: 60, energy: 70 })
  assert.deepEqual(card.onMind, [{ id: 'r_a', text: '挂念 r_a' }])
  const card2 = buildCard({ now: T0, lastSeen: T0 - 5 * MIN, intentEvents: [], nodes: [] })
  assert.equal(card2.lastSeen, T0 - 5 * MIN, '停机卡 lastSeen = 传进来的停机时刻')
})

test('T-4 渲染：5 分钟内的新卡才出字；空字段不占行；全空/旧卡/未来卡 → 空段', () => {
  const fresh = buildCard({ now: T0, intentEvents: [ev(T0 - 5 * MIN, '在群里聊记忆架构')], nodes: [node('r_a', 0.9, { status: 'open' })] })
  const text = renderContinuitySection(fresh, T0 + 2 * MIN)
  assert.ok(text.includes('接续：上次 12:00 在 「在群里聊记忆架构」'), `实接续行（实际：${text}）`)
  assert.ok(text.includes('挂念：挂念 r_a'))
  assert.ok(text.indexOf('接续') < text.indexOf('挂念'), '接续行在前，挂念行在后')
  assert.equal(renderContinuitySection(fresh, T0 + 6 * MIN), '', '6 分钟后 → 陈旧，宁可空段不刷存在感')
  assert.equal(renderContinuitySection(fresh, T0 - 1), '', '未来时刻（钟没对上）→ 空段')
  const onlyMind = buildCard({ now: T0, intentEvents: [], nodes: [node('r_a', 0.9, { status: 'open' })] })
  const t2 = renderContinuitySection(onlyMind, T0)
  assert.ok(!t2.includes('接续：'), 'doing 空 → 接续行不占行')
  assert.ok(t2.startsWith('挂念：'))
  const onlyDoing = buildCard({ now: T0, intentEvents: [ev(T0 - 5 * MIN, '忙着呢')], nodes: [] })
  const t3 = renderContinuitySection(onlyDoing, T0)
  assert.ok(t3.startsWith('接续：'), 'onMind 空 → 挂念行不占行')
  assert.ok(!t3.includes('挂念'))
  assert.equal(renderContinuitySection(buildCard({ now: T0, intentEvents: [], nodes: [] }), T0), '', '全空 → 空段')
  assert.equal(renderContinuitySection(null, T0), '', '没卡 → 空段')
  assert.equal(renderContinuitySection('垃圾', T0), '', '坏卡 → 空段')
})

// ------------------------------------------------- 邻居读面（body / reach）

test('T-5 channelSnapshotOf：v2 状态 → 七读数钳位；v1 无通道 → null；垃圾 → null', () => {
  const v2 = {
    channels: { dopamine: 65, norepinephrine: '坏值', cortisol: -5, endorphin: 40, serotonin: 300, oxytocin: 55 },
    energy: 72,
  }
  assert.deepEqual(channelSnapshotOf(v2), {
    dopamine: 65,
    norepinephrine: 30, // 坏值兜常态基线
    cortisol: 0, // 越下界钳 0
    endorphin: 40,
    serotonin: 100, // 越上界钳 100
    oxytocin: 55,
    energy: 72,
  })
  assert.equal(channelSnapshotOf({ hunger: 30, energy: 78, mood: 5 }), null, 'v1 旧状态无 channels → null')
  assert.equal(channelSnapshotOf(null), null)
  assert.equal(channelSnapshotOf('垃圾'), null)
})

test('T-6 owed：只认 pending；封顶截短；坏账 → 空数组（查不到不编）', () => {
  const rows = []
  for (let i = 0; i < 8; i++) rows.push({ id: `rc_${i}`, status: 'pending', sessionId: `session-${i}`, text: 'y'.repeat(60) })
  rows.push({ id: 'rc_sent', status: 'sent', sessionId: 'session-x', text: '已说过' })
  const got = owedFromReachState({ entries: rows })
  assert.equal(got.length, 5, '极轻的卡最多带 5 条')
  assert.ok(got.every((o) => o.to && o.text.length <= 24), '每条只留给谁 + 话头截短')
  assert.deepEqual(owedFromReachState(null), [])
  assert.deepEqual(owedFromReachState({ entries: '垃圾' }), [])
  assert.deepEqual(owedFromReachState({}), [])
})

test('T-7 readBodyMoodBase：stateFile 覆盖跟 body 的 config.json 走；读不到 → null', () => {
  const dir = mkdtempSync(join(tmpdir(), 'continuity-body-'))
  try {
    mkdirSync(join(dir, '.dsh-body'), { recursive: true })
    writeFileSync(
      join(dir, '.dsh-body', 'state.json'),
      JSON.stringify({ channels: { dopamine: 65, norepinephrine: 30, cortisol: 20, endorphin: 35, serotonin: 55, oxytocin: 55 }, energy: 70 }),
      'utf8',
    )
    const snap = readBodyMoodBase({ bodyHome: join(dir, '.dsh-body') })
    assert.equal(snap.dopamine, 65)
    assert.equal(snap.energy, 70)
    // 身体 config.json 自定义 stateFile：跟自定义走（同 fastSourcePath 的找法）
    writeFileSync(
      join(dir, '.dsh-body', 'config.json'),
      JSON.stringify({ stateFile: join(dir, 'custom-state.json') }),
      'utf8',
    )
    writeFileSync(
      join(dir, 'custom-state.json'),
      JSON.stringify({ channels: { dopamine: 10, norepinephrine: 30, cortisol: 20, endorphin: 35, serotonin: 55, oxytocin: 30 }, energy: 50 }),
      'utf8',
    )
    assert.equal(readBodyMoodBase({ bodyHome: join(dir, '.dsh-body') }).dopamine, 10, 'stateFile 覆盖生效')
    assert.equal(readBodyMoodBase({ bodyHome: join(dir, '不在的家') }), null, '身体没装 → null（读不到留空）')
    assert.equal(readBodyMoodBase({}), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('T-8 写卡读卡回路：原子覆盖，读回来的卡就是写下的卡', () => {
  const dir = mkdtempSync(join(tmpdir(), 'continuity-io-'))
  try {
    const file = join(dir, 'book', CONTINUITY_FILE)
    const card = buildCard({ now: T0, intentEvents: [ev(T0 - 5 * MIN, '忙着呢')], nodes: [] })
    writeCard(file, card)
    assert.deepEqual(readCard(file), card)
    const card2 = buildCard({ now: T0 + MIN, intentEvents: [], nodes: [] })
    writeCard(file, card2)
    assert.deepEqual(readCard(file), card2, '单槽覆盖：新卡顶旧卡')
    assert.equal(readCard(join(dir, '没有这张卡.json')), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ------------------------------------------------- 段渲染接线（status.mjs）

const CFG = (extra = {}) => {
  const base = {
    enabled: true,
    recallAudience: 'off',
    maxTextLength: 1200,
    injectLimit: 3,
    openLimit: 3,
    maxChars: 1200,
    continuityEnabled: true,
    ...extra,
  }
  return () => base
}

function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'continuity-sec-'))
  const bookDir = join(dir, 'book')
  mkdirSync(bookDir, { recursive: true })
  const book = createBook({
    dataDir: bookDir,
    log: () => {},
    dshHome: dir,
    bodyHome: join(dir, '.dsh-body'),
    rememberTag: 'dsh-remember',
    bodySourceTag: 'dsh-body',
  })
  loadFeelTracker(book)
  loadEmotionIndex(book)
  const emo = createEmotionCommands({ book, log: () => {}, cfg: CFG(), now: () => T0, resolveDshHome: () => dir })
  const ledger = createLedgerCommands({ book, log: () => {}, cfg: CFG(), now: () => T0, pulls: emo })
  const status = createStatusCommands({
    book, log: () => {}, cfg: CFG(), now: () => T0, pulls: emo, ledger, emo,
    identity: { name: 'dsh-remember', version: '0.0.0', dataDir: dir },
    editable: {},
    env: { wakeSnapshot: () => ({}), listWorkspaces: () => [] },
  })
  return { dir, book, status }
}

test('T-9 段接线：新鲜卡出字并过出口包裹；旧卡/关档/无文件 → 空段', () => {
  const { dir, book, status } = rig()
  const cardFile = join(book.dataDir, CONTINUITY_FILE)
  assert.equal(status.currentContinuitySection(T0), '', '没卡 → 空段（懒创建前的常态）')
  const card = buildCard({
    now: T0 - 2 * MIN,
    intentEvents: [ev(T0 - 10 * MIN, '在群里聊记忆架构')],
    nodes: [node('r_a', 0.9, { status: 'open' })],
  })
  writeCard(cardFile, card)
  const sec = status.currentContinuitySection(T0)
  assert.ok(sec.includes('接续：上次'), `新卡（2 分钟前写的）出字（实际：${sec.slice(0, 80)}）`)
  assert.ok(sec.includes('挂念：'))
  assert.ok(sec.includes(MEMORY_NOTE), '出口 wrapUntrusted——doing 是桥递进来的外部字')
  assert.equal(status.currentContinuitySection(T0 + 4 * MIN), '', '卡过了 5 分钟新鲜窗 → 空段')
  writeCard(cardFile, buildCard({ now: T0 - 10 * MIN, intentEvents: [], nodes: [] }))
  assert.equal(status.currentContinuitySection(T0), '', '盘上的卡旧了 → 空段')
  const offStatus = createStatusCommands({
    book, log: () => {}, cfg: CFG({ continuityEnabled: false }), now: () => T0, pulls: emoOf(book, dir), ledger: ledgerOf(book, dir), emo: emoOf(book, dir),
    identity: { name: 'dsh-remember', version: '0.0.0', dataDir: dir },
    editable: {},
    env: { wakeSnapshot: () => ({}), listWorkspaces: () => [] },
  })
  writeCard(cardFile, buildCard({ now: T0, intentEvents: [ev(T0 - MIN, '新鲜着')], nodes: [] }))
  assert.equal(offStatus.currentContinuitySection(T0), '', 'continuityEnabled=false → 空段（关档）')
  const offAll = createStatusCommands({
    book, log: () => {}, cfg: CFG({ enabled: false }), now: () => T0, pulls: emoOf(book, dir), ledger: ledgerOf(book, dir), emo: emoOf(book, dir),
    identity: { name: 'dsh-remember', version: '0.0.0', dataDir: dir },
    editable: {},
    env: { wakeSnapshot: () => ({}), listWorkspaces: () => [] },
  })
  assert.equal(offAll.currentContinuitySection(T0), '', 'enabled=false（总闸）→ 空段')
  rmSync(dir, { recursive: true, force: true })
})

/* rig 里的命令层实例不好跨断言复用（闭包各自 book）——关档分支用同形状重建 */
function emoOf(book, dir) {
  return createEmotionCommands({ book, log: () => {}, cfg: CFG(), now: () => T0, resolveDshHome: () => dir })
}
function ledgerOf(book, dir) {
  return createLedgerCommands({ book, log: () => {}, cfg: CFG(), now: () => T0, pulls: emoOf(book, dir) })
}
