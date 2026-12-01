/**
 * shell/test/body-host-firstbeat.test.mjs —— R9 接管首拍钳位修复钉（2026-12-01）。
 *
 * 异常实录（维护者+Amikar 联合报告 2026-12-01 19:29–19:33）：壳 body-host 接管首拍后观察面
 * mood 88 → 9.6（「单拍摆幅 78 点，远超 §5.4 三重钳位」）。生产法证收口（只读现场）：
 *   · v2 核全天零事件消费——state.json（v2）dayMoodEventSum=0、echoPos=echoNeg=0、
 *     missedCountToday=0、mealsEaten 仅迁移带入的一条；侧账 shell-host.json moodEventsConsumed=107
 *     = mood-events.jsonl 现行数——**接管首拍拨尾本来就对，v2 侧没有吃积压**；
 *   · 重放发生在 v1 侧：壳迁移写回的纯 v2 形状 state.json 把 v1 的 moodEventsConsumed 从共享账上
 *     剥掉（迁移丢弃面），19:29:58 v1 再被拉起读到无游标的 state → 游标兜 0 → mood-events 全量
 *     106 行一次灌进 v1（dsh-body.log 11:29:58 同秒 103 行重放实录：~100 条「心情事件 sprout」
 *     + 晚饭 + 漏餐），v1.mood 被顶到 88 写回混合形状 state（status.json@19:29:58 mood:88 铁证）；
 *   · 壳下一拍读回混合形状（v:2 透传）按弹簧+echo 重算 → 回到 v2 自己的真实读数 ~9.6
 *     （body-events.jsonl 19:33:45 hollow 句——sadness=16 由 v1 混合态带入，贴地上尾触发，旁证）。
 *   → 「88→9.6 单拍摆幅 78」= 跨引擎读数假象 + v1 侧真实历史重放，**不是 v2 钳位失效**；
 *     核（body-v2.mjs）零改动，本批修全在壳侧游标账（body-host.mjs 两处）。
 *
 * 修法落点（body-host.mjs，R9 接管首拍钳位修复）：
 *   ① 接管首拍拨尾失败（probe.blocked）→ blocked 置真，本拍零事件（旧代码漏置：拨尾静默失效后
 *      仍拿 cursor=0 落进增量读——「探针读不动、同拍增量读得动」的窗口里整文件重放进首拍）；
 *   ② moodEventsConsumed 随拍回写共享 state.json：迁移拍=v1 自带账位（v1 没吃完的行仍是 v1 的），
 *      此后=在役续读位 max(盘上现值, 本拍游标)——v1 再被拉起从账线续读，历史重放事故类结构性关闭。
 *
 * 钉位（五颗，全部临时目录夹具；容差口径承 D-2「首拍漂移 <0.5 = 迁移零跳变容差」家规）：
 *   ① 接管首拍不吃积压事件（10 行积压在场 → 零消费 + |Δmood| ≤ 0.5 + 账面全零 + 双账分立）；
 *   ② 钳位回归（含首拍）：接管首拍 + 负向 sprout 连击拍 + 静默拍逐拍 |dayMoodEventSum| ≤ 45、
 *      |moodV| ≤ 12、单拍读数摆幅 ≤ 45.5（事件面日净 45 + 弹簧一拍自然动 ≤0.5）——
 *      口径注记：§5.4 钉的是「日净变幅」；跨零拍（同拍先正后负穿账）的事件面摆幅界 =
 *      2×dayNet=90，是「反向修正不受阻」的既定语义（§5.4 钉原文 + V2-1 仲裁），不属本批修复面；
 *   ③ 核级对照钉：就算把 10 行积压**全额灌进**迁移态首 tick（假想「灌入」路），三重钳位照样盖住
 *      ——读数摆幅/账面/动量全部 ≤ 界，「78 点单拍摆幅」在核内结构性不可达；
 *   ④ 常规增量照旧吃（不回退）：接管后新行按增量消费、事件形状逐条对、游标随拍推进；
 *   ⑤ 拨尾失败合同钉 + v1 重启不重放钉：首拍 mood-events 读不动 → 只挂一次旗、零消费、共享 state
 *      回写 v1 账位（绝不落 0）；恢复后校准拍拨尾历史不重放；「v1 重启读法」从共享 state 拿到
 *      账位后增量读只吃到 v1 自己没吃完的行（19:29:58 事故类关闭的面相钉）。
 *
 * 运行：node --test test/body-host-firstbeat.test.mjs（shell 套件的一路）
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { tickOnce, normalizeMoodEvent } from '../body-host.mjs'
import { tick as coreTick, mergeV2Cfg, migrateStateV1toV2, daySeedOf, dayKeyFromMs } from '../../dsh-body/lib/body-v2.mjs'
import { readMoodEvents } from '../../dsh-body/lib/store.js'
import { atomicWriteJson } from '../../dsh-remember/lib/store.js'
import { tempHome, cleanup } from './helpers.mjs'

/** 确定性时刻：2026-12-01 12:00 +08（白昼，避开深夜因子；60 秒拍距——生产 BODY_TICK_MS 同款）。 */
const T1 = new Date('2026-12-01T12:00:00+08:00').getTime()
const T2 = T1 + 60_000
const T3 = T2 + 60_000
const T4 = T3 + 60_000
const T5 = T4 + 60_000

/** v1 state 夹具（body.js defaultState 形状）。mood=88 生产镜像（19:29:58 status.json 现值）；
 *  moodEventsConsumed=7 =「v1 自己吃到第 7 行，10 行文件里剩 3 行是 v1 的尾巴」——两本账分立的判别面。 */
function v1State(atMs) {
  const day = new Date(atMs).toISOString().slice(0, 10)
  return {
    version: 1,
    hunger: 42.5,
    energy: 81.25,
    mood: 88,
    anger: 0,
    sadness: 0,
    lastTick: new Date(atMs).toISOString(),
    lastActiveAt: new Date(atMs - 30 * 60_000).toISOString(),
    lastMeal: { at: new Date(atMs - 2 * 3600_000).toISOString(), id: 'lunch', label: '午饭', tier: 'full', tierLabel: '一顿正餐', fill: 40, balance: 12.5, topUp: false },
    mealsToday: [`${day}:breakfast`, `${day}:lunch`],
    missed: [],
    missedKeys: [],
    lastMissedAt: null,
    lastMissedLabels: [],
    moodEventsConsumed: 7,
    lastMoodEvent: { at: new Date(atMs - 3600_000).toISOString(), kind: 'sprout', reason: '心头一暖', from: 'dsh-remember' },
    lastSeenBalance: 12.5,
    lastTopUp: { at: new Date(atMs - 26 * 3600_000).toISOString(), amount: 20, fill: 45, mood: 12, tierLabel: '一大勺' },
    topUpCount: 18,
  }
}

/** mood-events.jsonl 行（dsh-remember sproutToBody 落账形状）。 */
function moodRow(atMs, kind, dominant, level, seedId) {
  return { at: atMs, kind, text: dominant ? '心头一暖' : '', detail: { seedId, dominant, level }, source: 'dsh-remember' }
}

/** 10 行 v1 期间积压（混号：4 warm + 3 tense 0.8 + 2 curious + 1 praise——正负都有，吃进去必挪读数）。 */
function backlogRows() {
  const rows = []
  for (let i = 0; i < 4; i++) rows.push(moodRow(T1 - 3600_000 + i * 60_000, 'sprout', 'warm', 1, `s_w${i}`))
  for (let i = 0; i < 3; i++) rows.push(moodRow(T1 - 3000_000 + i * 60_000, 'sprout', 'tense', 0.8, `s_t${i}`))
  for (let i = 0; i < 2; i++) rows.push(moodRow(T1 - 2400_000 + i * 60_000, 'sprout', 'curious', 1, `s_c${i}`))
  rows.push(moodRow(T1 - 1800_000, 'praise', '', 0, 's_p0'))
  return rows
}

/** 现役形状 v1 config（C0-9 不改一字照跑；topUpEnabled 显式关——本批钉面不混入余额接线）。 */
function v1Config() {
  return {
    tickMs: 60_000,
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
    topUpEnabled: false,
  }
}

/** 身体家夹具：v1 state（游标 7）+ 10 行积压 + config；**无侧账** = 接管首拍形。 */
function firstBeatFixture() {
  const { home } = tempHome()
  const bodyHome = join(home, '.dsh-body')
  mkdirSync(bodyHome, { recursive: true })
  const rows = backlogRows()
  writeFileSync(join(bodyHome, 'mood-events.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  atomicWriteJson(join(bodyHome, 'state.json'), v1State(T1 - 60_000), 0o600)
  atomicWriteJson(join(bodyHome, 'config.json'), v1Config(), 0o600)
  return {
    home,
    bodyHome,
    moodFile: join(bodyHome, 'mood-events.jsonl'),
    stateFile: join(bodyHome, 'state.json'),
    sidecarFile: join(bodyHome, 'shell-host.json'),
    rows,
  }
}

function appendLine(file, row) {
  appendFileSync(file, JSON.stringify(row) + '\n', 'utf8')
}

test('① 接管首拍不吃积压事件：10 行积压在场 → 零消费 + mood 变化 ≤ 迁移零跳变容差 + 账面全零 + 双账分立', async () => {
  const fx = firstBeatFixture()
  try {
    const logs = []
    const r1 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T1, log: (m) => logs.push(m) })
    assert.equal(r1.seeded, true, '接管首拍（侧账不在）')
    assert.equal(r1.consumed, 0, '积压 10 行零消费（历史不重放——v1 期间的账是 v1 模型该消化的）')
    assert.equal(r1.events.length, 0, '事件流为空进首 tick')
    // 迁移零跳变容差（D-2 家规 <0.5；60 秒拍解析上界：|moodV|≤12 → 弹簧一步 ≤0.2，echo 全零）
    assert.ok(Math.abs(r1.state.mood - 88) <= 0.5, `首拍后 |Δmood| ≤ 0.5（实测 ${Math.abs(r1.state.mood - 88).toFixed(4)}）`)
    assert.equal(r1.state.dayMoodEventSum, 0, '事件账面全零（没吃就是没吃）')
    assert.equal(r1.state.echoPos, 0, '正记忆库全零')
    assert.equal(r1.state.echoNeg, 0, '负记忆库全零')
    // 双账分立：侧账（壳的账）拨尾=现行数；共享 state（v1 的账）回写 v1 自带账位
    const side = JSON.parse(readFileSync(fx.sidecarFile, 'utf8'))
    assert.equal(side.moodEventsConsumed, 10, '侧账拨尾 = 现有 10 行（v2 侧历史不重放，§9.3 口径）')
    const stDisk = JSON.parse(readFileSync(fx.stateFile, 'utf8'))
    assert.equal(stDisk.v, 2, 'state 写回 v2 形状')
    assert.equal(stDisk.moodEventsConsumed, 7, '共享 state 回写 v1 自带账位（v1 没吃完的 3 行仍是 v1 的）')
    assert.ok(!('moodEventsConsumed' in r1.state), '返回 state 保持核出口逐位原样（C0-12 双喂钉比对面零变化）')
    assert.ok(logs.join('\n').includes('接管首拍'), '真话面在日志（拨尾记档）')
  } finally {
    cleanup(fx.home)
  }
})

test('② 钳位回归（含首拍）：接管首拍 + 负向连击拍 + 静默拍——|ΣΔ|≤45、|moodV|≤12、单拍读数摆幅≤45.5 逐拍恒真', async () => {
  const fx = firstBeatFixture()
  try {
    const r1 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T1, log: () => {} })
    assert.equal(r1.consumed, 0)
    assert.ok(Math.abs(r1.state.mood - 88) <= 0.5, '首拍（零事件）：摆幅 ≤ 迁移零跳变容差')
    // 负向 sprout 连击 12 行（level 1 tense——生产 remember 连击冲账的形状；同向不跨零）
    for (let i = 0; i < 12; i++) appendLine(fx.moodFile, moodRow(T2 - 30_000 + i, 'sprout', 'tense', 1, `s_burst${i}`))
    const r2 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T2, log: () => {} })
    assert.equal(r2.consumed, 12, '连击 12 行按增量消费（常规拍语义不回退）')
    assert.ok(Math.abs(r2.state.dayMoodEventSum) <= 45 + 1e-9, `日净变幅 ≤45（实测 ${r2.state.dayMoodEventSum.toFixed(4)}）`)
    assert.ok(Math.abs(r2.state.moodV) <= 12 + 1e-9, `动量钳位 |moodV| ≤12（实测 ${r2.state.moodV.toFixed(4)}）`)
    const swing2 = Math.abs(r2.state.mood - r1.state.mood)
    assert.ok(swing2 <= 45.5, `单拍读数摆幅 ≤45.5（事件面日净 45 + 弹簧一拍 ≤0.5；实测 ${swing2.toFixed(4)}）——78 点摆幅不可达`)
    // 静默拍 ×3：账面不动、动量在钳内、读数只做自然回摆（不越界）
    let prev = r2
    for (const [i, t] of [[3, T3], [4, T4], [5, T5]]) {
      const r = await tickOnce({ bodyHome: fx.bodyHome, nowMs: t, log: () => {} })
      assert.equal(r.consumed, 0, `静默拍${i}零事件`)
      assert.ok(Math.abs(r.state.dayMoodEventSum) <= 45 + 1e-9, `静默拍${i}日净仍 ≤45`)
      assert.ok(Math.abs(r.state.moodV) <= 12 + 1e-9, `静默拍${i}动量仍 ≤12`)
      const swing = Math.abs(r.state.mood - prev.state.mood)
      assert.ok(swing <= 1, `静默拍${i}读数只做自然回摆（实测 ${swing.toFixed(4)}）`)
      prev = r
    }
  } finally {
    cleanup(fx.home)
  }
})

test('③ 核级对照钉：就算把 10 行积压全额灌进迁移态首 tick，三重钳位照样盖住（78 点摆幅核内结构性不可达）', () => {
  const fx = firstBeatFixture()
  try {
    const cfg = mergeV2Cfg(v1Config())
    const tzMin = cfg.tzOffsetMinutes
    const seed = daySeedOf(dayKeyFromMs(T1, tzMin), cfg.traitsEpoch) >>> 0
    const migrated = migrateStateV1toV2(JSON.parse(readFileSync(fx.stateFile, 'utf8')), T1, seed)
    assert.equal(migrated.mood, 88, '迁移零跳变（C0-9）：mood 直入弹簧读数恒等')
    const events = fx.rows.map(normalizeMoodEvent).filter(Boolean)
    assert.equal(events.length, 10, '假想「灌入」路：10 行全量归一进核（壳侧修复后不会发生——这是对照面）')
    const r = coreTick(migrated, { nowMs: T1, events, daySeed: seed, cfg, tzOffsetMinutes: tzMin })
    assert.ok(Math.abs(r.state.dayMoodEventSum) <= 45 + 1e-9, `日净变幅 ≤45（实测 ${r.state.dayMoodEventSum.toFixed(4)}）`)
    assert.ok(Math.abs(r.state.moodV) <= 12 + 1e-9, `动量钳位 |moodV| ≤12（实测 ${r.state.moodV.toFixed(4)}）`)
    const swing = Math.abs(r.state.mood - 88)
    assert.ok(swing <= 45.5, `全额灌入的最坏读数摆幅 ≤45.5（实测 ${swing.toFixed(4)}；±100 显示钳内）——「单事件≤18 / 动量≤12 / 日净≤45」盖住首拍路径`)
  } finally {
    cleanup(fx.home)
  }
})

test('④ 常规增量照旧吃（不回退）：接管后新行按增量消费、事件形状逐条对、游标随拍推进', async () => {
  const fx = firstBeatFixture()
  try {
    const r1 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T1, log: () => {} })
    assert.equal(r1.consumed, 0)
    appendLine(fx.moodFile, moodRow(T2 - 30_000, 'sprout', 'warm', 0.9, 's_new1'))
    appendLine(fx.moodFile, moodRow(T2 - 20_000, 'sprout', 'tense', 0.8, 's_new2'))
    const r2 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T2, log: () => {} })
    assert.equal(r2.seeded, false)
    assert.equal(r2.consumed, 2, '新行按增量消费（2 行）')
    assert.deepEqual(r2.events, [{ t: 'sprout', dominant: 'warm', level: 0.9 }, { t: 'sprout', dominant: 'tense', level: 0.8 }], '归一事件逐条对（适配层零数值加工）')
    assert.ok(r2.state.anger > 0, 'tense 0.8 过 Q7 门槛进火气轴')
    assert.ok(r2.state.mood > r1.state.mood, 'warm sprout 顶起读数（增量语义不变）')
    const side = JSON.parse(readFileSync(fx.sidecarFile, 'utf8'))
    assert.equal(side.moodEventsConsumed, 12, '侧账游标随拍推进（10 → 12）')
    const stDisk = JSON.parse(readFileSync(fx.stateFile, 'utf8'))
    assert.equal(stDisk.moodEventsConsumed, 12, '共享 state 续读位随拍推进（在役账线）')
  } finally {
    cleanup(fx.home)
  }
})

test('⑤ 拨尾失败合同钉 + v1 重启不重放钉：读不动只挂一次旗零消费、共享 state 不落 0；恢复校准不重放；v1 读法只吃自己尾巴', async () => {
  // —— 5a 拨尾失败：首拍 mood-events 读不动（同名目录顶掉，校准旗钉同款夹具形）——
  const fx = firstBeatFixture()
  try {
    rmSync(fx.moodFile)
    mkdirSync(fx.moodFile) // 同名目录 → 读不动（blocked）
    const logs = []
    const r1 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T1, log: (m) => logs.push(m) })
    assert.equal(r1.consumed, 0, '拨尾失败 = 本拍零事件（绝不从 0 消费）')
    assert.ok(Math.abs(r1.state.mood - 88) <= 0.5, '零事件拍读数只在迁移零跳变容差内动')
    const side1 = JSON.parse(readFileSync(fx.sidecarFile, 'utf8'))
    assert.equal(side1.moodCursorNeedsCalibration, true, '校准旗挂上')
    const flagLines = logs.filter((m) => m.includes('读不动'))
    assert.equal(flagLines.length, 1, `拨尾失败只挂一次旗（实测 ${flagLines.length} 次——旧代码漏置 blocked 会连读两次、挂两次旗）`)
    const st1 = JSON.parse(readFileSync(fx.stateFile, 'utf8'))
    assert.equal(st1.moodEventsConsumed, 7, '共享 state 回写 v1 自带账位（绝不落 0——v1 再拉起不重放）')
    // —— 5b v1 重启读法（19:29:58 事故类的面相钉）：v1 在壳下一拍之前被拉起、文件已可读 ——
    //    共享 state 游标在账（7）→ v1 增量读只吃自己没吃完的 3 行，绝不是全量 10 行重放
    rmSync(fx.moodFile, { recursive: true, force: true })
    writeFileSync(fx.moodFile, fx.rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
    const stDisk = JSON.parse(readFileSync(fx.stateFile, 'utf8'))
    assert.ok(Number.isFinite(stDisk.moodEventsConsumed) && stDisk.moodEventsConsumed > 0, '共享 state 游标在账（迁移不再剥掉 v1 续读位）')
    const inc = readMoodEvents(fx.moodFile, stDisk.moodEventsConsumed)
    assert.equal(inc.events.length, 3, `v1 从账位续读只吃到自己没吃完的 3 行（实测 ${inc.events.length} 行）——绝不是全量 10 行重放`)
    // —— 5c 恢复：下拍校准拨尾，历史不重放；账线推进后 v1 读法同样零重放 ——
    const r2 = await tickOnce({ bodyHome: fx.bodyHome, nowMs: T2, log: () => {} })
    assert.equal(r2.consumed, 0, '校准拍不消费历史')
    const side2 = JSON.parse(readFileSync(fx.sidecarFile, 'utf8'))
    assert.equal(side2.moodCursorNeedsCalibration, false, '旗清了')
    assert.equal(side2.moodEventsConsumed, 10, '校准拨到现行数（历史不重放）')
    const st2 = JSON.parse(readFileSync(fx.stateFile, 'utf8'))
    assert.equal(st2.moodEventsConsumed, 10, '共享续读位随拍推进（在役账线=max(盘上,本拍游标)）')
    assert.equal(readMoodEvents(fx.moodFile, st2.moodEventsConsumed).events.length, 0, '账线推进后 v1 读法也不重放')
  } finally {
    cleanup(fx.home)
  }
})
