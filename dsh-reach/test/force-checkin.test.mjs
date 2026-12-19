/**
 * force-checkin.test.mjs —— 工作收尾例外（2026-12-19 猫猫拍板的主动性修复之一）。
 *
 * 诊断：check-in 的安静门把「他在忙」当成「别打扰」——他在 QQ 桥连轴递话两小时，
 * 会话的 updatedAt 一直新鲜，安静门全程拦截，空手回合一次也来不了（越忙越沉默）。
 * 悖论修法：桥判定「工作批次结束」（连续递话 2h+ 后安静 5 分钟、无挂起未认领，
 * 4 小时一顶帽）落 force-checkin.json；reach 心跳这拍看到新鲜旗标（30 分钟内）
 * → 无视安静门强制来一条空手回合（现有 check-in 模板），触发后删旗标。
 *
 * 两层钉：
 *   · 纯逻辑（lib/reach.js parseForceCheckIn）：形状/新鲜度/坏形不抛；
 *   · 整链（apply + 假宿主，smoke.mjs 同款）：旗标新鲜时安静门让位真的叫了
 *     （连两小时静默窗也让位——批中她留的到点话会续窗，不豁免例外就白修）、
 *     递话文本就是现有 check-in 模板、触发后旗标删掉、prompt 失败旗标也删
 *     （失败有退避不刷屏）、无旗标照旧安静门、过期旗标不消费。
 *
 * 跑法：node --test test/force-checkin.test.mjs
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply } from '../index.js'
import { FORCE_CHECKIN_FRESH_MS, parseForceCheckIn, renderCheckInPrompt, TRIGGER_CHECKIN } from '../lib/reach.js'

const MIN = 60 * 1000
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---------------------------------------------------------------- 纯逻辑

test('parseForceCheckIn：新鲜旗标认下（reason 缺省回落「工作批次结束」）', () => {
  const now = 1_800_000_000_000
  const r = parseForceCheckIn({ at: now - 5 * MIN, reason: '工作批次结束' }, now)
  assert.equal(r.ok, true)
  assert.equal(r.at, now - 5 * MIN)
  assert.equal(r.reason, '工作批次结束')
  assert.equal(parseForceCheckIn({ at: now - 5 * MIN }, now).reason, '工作批次结束', 'reason 缺省回落')
  assert.equal(parseForceCheckIn({ at: now - 5 * MIN, reason: '自定义理由' }, now).reason, '自定义理由')
  assert.equal(FORCE_CHECKIN_FRESH_MS, 30 * MIN, '保鲜期就是 30 分钟（设计原话：30 分钟内）')
})

test('parseForceCheckIn：过期旗标不认（>30 分钟）', () => {
  const now = 1_800_000_000_000
  const r = parseForceCheckIn({ at: now - 31 * MIN, reason: '工作批次结束' }, now)
  assert.equal(r.ok, false)
  assert.match(r.why, /过期/)
  assert.equal(parseForceCheckIn({ at: now - FORCE_CHECKIN_FRESH_MS }, now).ok, true, '恰好 30 分钟算新鲜（边界含）')
})

test('parseForceCheckIn：坏形/坏 at 不认、不抛', () => {
  const now = Date.now()
  assert.equal(parseForceCheckIn(null, now).ok, false)
  assert.equal(parseForceCheckIn('旗标', now).ok, false)
  assert.equal(parseForceCheckIn([], now).ok, false)
  assert.equal(parseForceCheckIn({}, now).ok, false, '没 at 不认')
  assert.equal(parseForceCheckIn({ at: '昨天' }, now).ok, false)
  assert.equal(parseForceCheckIn({ at: 0 }, now).ok, false)
  assert.equal(parseForceCheckIn({ at: -5 }, now).ok, false)
})

// ---------------------------------------------------------------- 整链（假宿主）

const SID = 'session-workbatch-1'
const WORKSPACE = 'E:\\shihai-fixtures\\Plugin'

/** 假宿主（smoke.mjs 同款最小面）：list 给一条**不安静**的会话（1 分钟前刚说话） */
function makeHarness({ promptImpl } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-reach-force-checkin-'))
  const prompts = []
  const handlers = new Map()
  const fakeAgent = {
    session: { header: { id: SID, cwd: WORKSPACE } },
    ctx: {
      systemPrompt: { section() { return () => {} } },
      on() { return () => {} },
      effect() { return () => {} },
    },
  }
  const services = {
    sessionController: {
      async list() {
        return {
          items: [
            { sessionId: SID, updatedAt: Date.now() - 1 * MIN, running: false, blank: false, cwd: WORKSPACE },
          ],
        }
      },
      async prompt(request) {
        prompts.push(request)
        if (promptImpl) return promptImpl(request)
        for (const fn of handlers.get('agent/created') ?? []) fn({ agent: fakeAgent })
        return { accepted: true }
      },
    },
    webServer: { register() { return () => {} } },
    connection: { requestRejection() { return null } },
  }
  const ctx = {
    get(key) { return services[key] ?? null },
    effect(fn) { const d = fn(); return () => { try { d?.() } catch { /* ignore */ } } },
    on(event, fn) { (handlers.get(event) ?? handlers.set(event, []).get(event)).push(fn); return () => {} },
    tools: { register() { return () => {} } },
  }
  const flagFile = join(dir, 'force-checkin.json')
  const writeFlag = (ageMs = 0) =>
    writeFileSync(flagFile, JSON.stringify({ at: Date.now() - ageMs, reason: '工作批次结束' }))
  const seedState = (over = {}) =>
    writeFileSync(join(dir, 'state.json'), JSON.stringify({
      version: 1, entries: [], wakeDay: '', wakeCount: 0, lastWakeAt: 0,
      lastCheckInAt: 0, lastUrgeAt: 0, lastUrgeToken: '', shareDone: {}, lastActivity: {},
      ...over,
    }))
  return { dir, ctx, prompts, flagFile, writeFlag, seedState }
}

/** 起一个 200ms 心跳的 reach（checkIn 窗拉满 24h，把「正常路径到点」与例外分开） */
function startReach(ctx, dir) {
  apply(ctx, {
    dataDir: dir,
    tickMs: 200,
    enabled: true,
    checkInEnabled: true,
    checkInMinQuietMinutes: 90, // 安静门：90 分钟——会话 1 分钟前刚说话，正常路径必拦
    checkInEveryMinutes: 15, // 间隔闸故意放到最小，让正常路径只输给安静门（钉的就是它）
    checkInWindowStart: '00:00',
    checkInWindowEnd: '23:59',
    urgeEnabled: false,
  })
}

test('整链：旗标新鲜 + 会话不安静 → 无视安静门触发 check-in，文本是现有模板，触发后旗标删掉', async () => {
  const h = makeHarness()
  h.writeFlag(0) // 刚落的旗标
  // 两小时静默窗也钉住：批中她留的到点话会续窗（lastWakeAt 刚刚），例外照来——
  // 不豁免这道窗，工作批中只要递送过一次，修复就白修了
  h.seedState({ lastWakeAt: Date.now() - 3 * MIN })
  startReach(h.ctx, h.dir)
  await sleep(900)
  assert.equal(h.prompts.length, 1, '正好叫了这一次（下一拍旗标已删、安静门照旧拦）', JSON.stringify(h.prompts.map((p) => p.requestId)))
  const p = h.prompts[0]
  assert.ok(String(p.requestId).startsWith('dsh-reach-checkin-'), '走的是 check-in 通路', p.requestId)
  assert.equal(p.content[0].text, renderCheckInPrompt(), '递话文本就是现有 check-in 模板（触发句+自标记+问安灯正文）')
  assert.ok(p.content[0].text.startsWith(TRIGGER_CHECKIN), '触发句开头')
  assert.equal(existsSync(h.flagFile), false, '触发后旗标删掉')
})

test('整链：没有旗标 → 照旧安静门（间隔/时段窗都放行也拦得住）', async () => {
  const h = makeHarness() // 不写旗标、不种 state（lastWakeAt=0，正常路径的其他闸全放行）
  startReach(h.ctx, h.dir)
  await sleep(900)
  assert.equal(h.prompts.length, 0, '安静门拦住了：一拍都没叫')
  assert.equal(existsSync(h.flagFile), false)
})

test('整链：过期旗标（>30 分钟）不消费、不触发，旗标留在盘上', async () => {
  const h = makeHarness()
  h.writeFlag(31 * MIN)
  startReach(h.ctx, h.dir)
  await sleep(900)
  assert.equal(h.prompts.length, 0, '过期旗标不当新鲜货')
  assert.equal(existsSync(h.flagFile), true, '没消费就不删（留给下个判定拍看到「过期」自己略过）')
})

test('整链：触发失败（宿主 prompt 炸）旗标也删——失败有 10 分钟退避，不刷屏', async () => {
  const h = makeHarness({ promptImpl: () => { throw new Error('宿主正在重启') } })
  h.writeFlag(0)
  startReach(h.ctx, h.dir)
  await sleep(900)
  assert.equal(h.prompts.length, 1, '试过一次')
  assert.equal(existsSync(h.flagFile), false, '触发即删（成败都删；桥 4 小时一顶帽不会立刻补第二张）')
})
