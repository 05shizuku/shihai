/**
 * report.js 的单测：设置页那两种输入（读数、配置补丁）不许把插件带崩
 *   node --test test/
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'

import { applyConfigPatch, tailLines } from '../lib/report.js'

const MEALS = [
  { id: 'breakfast', label: '早饭', at: '08:30', windowMinutes: 90 },
  { id: 'lunch', label: '中饭', at: '12:30', windowMinutes: 90 },
  { id: 'dinner', label: '晚饭', at: '18:30', windowMinutes: 120 },
]

test('睡眠窗：合法时间收下，写坏的拒绝', () => {
  const ok = applyConfigPatch({
    overrides: {},
    effective: { meals: MEALS },
    patch: { sleep: { start: '22:15', end: '7:5' } },
  })
  assert.equal(ok.ok, true)
  assert.deepEqual(ok.overrides.sleep, { start: '22:15', end: '07:05' })
  assert.deepEqual(ok.rejected, [])

  const bad = applyConfigPatch({ overrides: {}, effective: { meals: MEALS }, patch: { sleep: { start: '25:00' } } })
  assert.equal(bad.ok, false)
  assert.equal(bad.rejected[0].key, 'sleep.start')
})

test('三餐：按 id 改时间，不认识的 id 拒绝；没改到就不写回', () => {
  const r = applyConfigPatch({
    overrides: {},
    effective: { meals: MEALS },
    patch: { meals: [{ id: 'lunch', at: '12:45' }, { id: 'supper', at: '20:00' }] },
  })
  assert.equal(r.overrides.meals.length, 3)
  assert.equal(r.overrides.meals.find((m) => m.id === 'lunch').at, '12:45')
  assert.ok(r.rejected.some((x) => x.key === 'meals.supper'))
  // 原来那三条不能被就地改掉
  assert.equal(MEALS[1].at, '12:30')
})

test('三餐：窗口分钟数与标签也校验', () => {
  const r = applyConfigPatch({
    overrides: {},
    effective: { meals: MEALS },
    patch: { meals: [{ id: 'dinner', windowMinutes: 999 }, { id: 'lunch', windowMinutes: 45 }] },
  })
  assert.ok(r.rejected.some((x) => x.key === 'meals.dinner.windowMinutes'))
  assert.equal(r.overrides.meals.find((m) => m.id === 'lunch').windowMinutes, 45)
})

// 回归钉（2026-11-28 审核）：餐名是配置里来的字符串，带数字的名字（「加班餐9点」）
// 曾直达 system prompt——「身体段不报数字」是硬不变量，这里当场拒。
test('餐名带数字当场拒（2026-11-28 回归钉）', () => {
  const bad = applyConfigPatch({
    overrides: {},
    effective: { meals: MEALS },
    patch: { meals: [{ id: 'lunch', label: '加班餐9点' }] },
  })
  assert.ok(bad.rejected.some((x) => x.key === 'meals.lunch.label'), `带数字的餐名拒（${JSON.stringify(bad.rejected)}）`)
  const ok = applyConfigPatch({
    overrides: {},
    effective: { meals: MEALS },
    patch: { meals: [{ id: 'lunch', label: '加班餐' }] },
  })
  assert.equal(ok.rejected.length, 0, '不带数字照常收')
})

test('标量：超范围拒绝，布尔只收 true/false', () => {
  const r = applyConfigPatch({
    overrides: {},
    effective: { meals: MEALS },
    patch: { maxCatchUpHours: 100, debug: 'yes', applyToAll: true, sectionOrder: 9000 },
  })
  assert.equal(r.overrides.applyToAll, true)
  assert.equal(r.overrides.sectionOrder, 9000)
  assert.ok(r.rejected.some((x) => x.key === 'maxCatchUpHours'))
  assert.ok(r.rejected.some((x) => x.key === 'debug'))
})

test('目标会话：数组里夹空串会被清掉', () => {
  const r = applyConfigPatch({
    overrides: {},
    effective: { meals: MEALS },
    patch: { targetSessionIds: [' session-a ', '', 'session-b'] },
  })
  assert.deepEqual(r.overrides.targetSessionIds, ['session-a', 'session-b'])
})

test('隔离工作区：allowRoots/denyRoots 数组清洗；非数组拒绝', () => {
  const ok = applyConfigPatch({
    overrides: {},
    effective: { meals: MEALS },
    patch: { allowRoots: [' E:\\a ', ''], denyRoots: ['E:\\b'] },
  })
  assert.deepEqual(ok.overrides.allowRoots, ['E:\\a'])
  assert.deepEqual(ok.overrides.denyRoots, ['E:\\b'])
  assert.ok(ok.accepted.includes('allowRoots') && ok.accepted.includes('denyRoots'))

  const bad = applyConfigPatch({ overrides: {}, effective: { meals: MEALS }, patch: { denyRoots: 'E:\\b' } })
  assert.ok(bad.rejected.some((x) => x.key === 'denyRoots'))
})

test('段名：非法字符拒绝；什么都没改返回 ok=false', () => {
  const bad = applyConfigPatch({ overrides: {}, effective: { meals: MEALS }, patch: { sectionName: 'has space' } })
  assert.equal(bad.ok, false)
  assert.ok(bad.rejected.length > 0)

  const empty = applyConfigPatch({ overrides: {}, effective: { meals: MEALS }, patch: {} })
  assert.equal(empty.ok, false)
  assert.deepEqual(empty.overrides, {})
})

test('覆盖层是叠加的，不是替换的', () => {
  const r = applyConfigPatch({
    overrides: { debug: true, sleep: { start: '23:30', end: '08:30' } },
    effective: { meals: MEALS },
    patch: { sleep: { end: '09:00' } },
  })
  assert.deepEqual(r.overrides.sleep, { start: '23:30', end: '09:00' })
  assert.equal(r.overrides.debug, true)
})

test('tailLines：取最后几行；文件不在就是空数组', () => {
  const dir = join(tmpdir(), 'dsh-body-report-test')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'a.log')
  writeFileSync(file, ['1', '2', '3', '4', '5'].join('\n'), 'utf8')
  assert.deepEqual(tailLines(file, 2), ['4', '5'])
  assert.deepEqual(tailLines(join(dir, 'nope.log'), 3), [])
  rmSync(dir, { recursive: true, force: true })
})


// ───────────────────── 身体 v2 · 配置台重设计的 PATCH 面（2026-12-10 部署日批） ─────────────────────

test('V2-P1 v2 翻牌 + 合法参数：深合并落位、accepted 带 v2. 前缀、数值类型归一', () => {
  const r = applyConfigPatch({
    overrides: {},
    effective: { meals: MEALS },
    patch: { v2: { enabled: true, hunger: { theta: '0.9', sigma: 6 }, mood: { kappa: 0.2 } } },
  })
  assert.equal(r.ok, true, JSON.stringify(r.rejected))
  assert.equal(r.overrides.v2.enabled, true)
  assert.equal(r.overrides.v2.hunger.theta, 0.9, '字符串数字归一化')
  assert.equal(r.overrides.v2.hunger.sigma, 6)
  assert.equal(r.overrides.v2.mood.kappa, 0.2)
  assert.ok(r.accepted.includes('v2.enabled') && r.accepted.includes('v2.hunger.theta'))
})

test('V2-P2 越界逐键拒，合法键照常收；空串是「没填」不是 0（Number 空串陷阱挡死）', () => {
  const r = applyConfigPatch({
    overrides: { v2: { hunger: { theta: 0.8 } } },
    effective: { meals: MEALS },
    patch: { v2: { hunger: { theta: 99, sigma: '' }, mood: { kappa: 0.3 } } },
  })
  assert.equal(r.ok, false, '有拒绝就不算 ok')
  assert.equal(r.overrides.v2.mood.kappa, 0.3, '合法键收下')
  assert.equal(r.overrides.v2.hunger.theta, 0.8, '越界键不动旧值（深合并只写合法路径）')
  assert.equal(r.overrides.v2.hunger.sigma, undefined, '空串不落盘')
  assert.ok(r.rejected.some((x) => x.key === 'v2.hunger.theta'), '越界明确拒')
  assert.ok(r.rejected.some((x) => x.key === 'v2.hunger.sigma'), '空串明确拒（不是静默写 0）')
})

test('V2-P3 未知路径明确拒；v2 非对象拒', () => {
  const r1 = applyConfigPatch({ overrides: {}, effective: { meals: MEALS }, patch: { v2: { foo: { bar: 1 } } } })
  assert.equal(r1.ok, false)
  assert.ok(r1.rejected.some((x) => x.key === 'v2.foo.bar'))
  const r2 = applyConfigPatch({ overrides: {}, effective: { meals: MEALS }, patch: { v2: '开着' } })
  assert.equal(r2.ok, false)
  assert.ok(r2.rejected.some((x) => x.key === 'v2'))
})

test('V2-P4 深合并保旧键：先改 mood.kappa，再改 hunger.theta，两个都在', () => {
  const step1 = applyConfigPatch({ overrides: {}, effective: { meals: MEALS }, patch: { v2: { mood: { kappa: 0.25 } } } })
  const step2 = applyConfigPatch({ overrides: step1.overrides, effective: { meals: MEALS }, patch: { v2: { hunger: { theta: 0.7 } } } })
  assert.equal(step2.overrides.v2.mood.kappa, 0.25, '第一次改的还在')
  assert.equal(step2.overrides.v2.hunger.theta, 0.7, '第二次改的落位')
})

test('V2-P5 加饭档数组：合法整体替换；label 带数字拒；空数组拒', () => {
  const rows = [
    { min: 8, fill: 14, mood: 12, label: '一大勺' },
    { min: 2.4, fill: 10, mood: 8, label: '一勺' },
  ]
  const ok = applyConfigPatch({ overrides: {}, effective: { meals: MEALS }, patch: { v2: { tiers: { topup: rows } } } })
  assert.equal(ok.ok, true, JSON.stringify(ok.rejected))
  assert.deepEqual(ok.overrides.v2.tiers.topup, rows)
  const badLabel = applyConfigPatch({ overrides: {}, effective: { meals: MEALS }, patch: { v2: { tiers: { topup: [{ min: 1, fill: 5, mood: 0, label: '档3号' }] } } } })
  assert.equal(badLabel.ok, false)
  assert.ok(badLabel.rejected.some((x) => x.key === 'v2.tiers.topup'), 'label 带数字拒')
  const empty = applyConfigPatch({ overrides: {}, effective: { meals: MEALS }, patch: { v2: { tiers: { topup: [] } } } })
  assert.equal(empty.ok, false, '空数组拒（防手滑把加饭打没）')
})

test('V2-P6 深夜布尔与小时档：night.enabled 布尔收、fromHour 越界拒', () => {
  const ok = applyConfigPatch({ overrides: {}, effective: { meals: MEALS }, patch: { v2: { night: { enabled: false, fromHour: 22 } } } })
  assert.equal(ok.ok, true)
  assert.equal(ok.overrides.v2.night.enabled, false)
  assert.equal(ok.overrides.v2.night.fromHour, 22)
  const bad = applyConfigPatch({ overrides: {}, effective: { meals: MEALS }, patch: { v2: { night: { fromHour: 25 } } } })
  assert.equal(bad.ok, false)
  assert.ok(bad.rejected.some((x) => x.key === 'v2.night.fromHour'))
})
