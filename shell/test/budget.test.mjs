/**
 * shell/test/budget.test.mjs —— M2.5 双维熔断闸钉（budget.mjs 纯逻辑，零依赖零壳）：
 *   · 回放钉：usage.jsonl 当日行求和（usageIn+usageOut）为初始累计，坏行真话跳过；
 *   · 放行钉：未达限 preflight ok；
 *   · 熔断钉：达 100% preflight 拒（code=BUDGET_TRIPPED，truth 人话含「熔断」与限额）；
 *     调用后触顶 → 下一次 preflight 拒；
 *   · 跨日钉：dayKey 翻转 → 累计清零 + 解锁 + warned/tripped 复位；
 *   · 预警钉：达 warnPct 一次性预警（warned 置位，不重复）；
 *   · 关闭钉：enabled=false 全放行；
 *   · CNY 维度：dailyBudgetCny 配置可进（v1 不参与判定——不造假闸）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBudget } from '../budget.mjs'
import { testShellConfig } from './helpers.mjs'

function fixture({ usageLines = [], dayOffsetMs = 0, budget = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'shihai-budget-'))
  if (usageLines.length) writeFileSync(join(dir, 'usage.jsonl'), usageLines.join('\n') + '\n', 'utf8')
  const base = Date.now() + dayOffsetMs
  const now = () => base
  const logs = []
  // M-B 拍板后缺省 dailyEnabled:false——但**旧单日闸行为测试**要测的就是单日闸启用语义：
  // fixture 层缺省 dailyEnabled:true（测试显式传的优先），直传 cfg 的测试（拍板钉等）不受影响。
  const budgetGate = createBudget({ cfg: { dailyEnabled: true, ...budget }, shellDir: dir, log: (m) => logs.push(m), now })
  return { budgetGate, logs, dir, now, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

const dayMs = () => { const d = new Date(); d.setHours(12, 0, 0, 0); return d.getTime() }
const line = (tokIn, tokOut, at) => JSON.stringify({ at: at ?? dayMs(), sid: 's1', channel: 'c', model: 'm', usageIn: tokIn, usageOut: tokOut })

test('预算闸：当日回放求和 + 未达限放行', async () => {
  const f = fixture({ usageLines: [line(1_000_000, 50_000), line(2_000_000, 80_000), '{bad json line'] , budget: { dailyTokenLimit: 25_000_000 } })
  try {
    const pf = f.budgetGate.preflight(f.now())
    assert.equal(pf.ok, true)
    const st = f.budgetGate.status(f.now())
    assert.equal(st.used, 3_130_000) // 1,050,000 + 2,080,000（坏行不计——真话跳过）
    assert.equal(st.pct, Math.round((3_130_000 / 25_000_000) * 100))
    assert.equal(st.tripped, false)
  } finally { f.cleanup() }
})

test('预算闸：回放即超限 → 启动即熔断（tripped）', async () => {
  const f = fixture({ usageLines: [line(12_000_000, 400_000)], budget: { dailyTokenLimit: 10_000_000 } })
  try {
    const pf = f.budgetGate.preflight(f.now())
    assert.equal(pf.ok, false)
    assert.equal(pf.code, 'BUDGET_TRIPPED')
    assert.match(pf.truth, /熔断/)
    assert.match(pf.truth, /10,000,000/)
    assert.equal(f.budgetGate.status(f.now()).tripped, true)
  } finally { f.cleanup() }
})

test('预算闸：record 累加 + 调用后触顶 → 下一次 preflight 拒', async () => {
  const f = fixture({ usageLines: [], budget: { dailyTokenLimit: 1_000_000 } })
  try {
    assert.equal(f.budgetGate.preflight(f.now()).ok, true)
    f.budgetGate.record(600_000, 300_000, f.now())
    assert.equal(f.budgetGate.status(f.now()).used, 900_000)
    assert.equal(f.budgetGate.preflight(f.now()).ok, true) // 90% < 100%
    f.budgetGate.record(200_000, 50_000, f.now())
    assert.equal(f.budgetGate.status(f.now()).used, 1_150_000)
    const pf = f.budgetGate.preflight(f.now())
    assert.equal(pf.ok, false)
    assert.equal(pf.code, 'BUDGET_TRIPPED')
  } finally { f.cleanup() }
})

test('预算闸：跨日自动重置（累计清零 + 解锁 + 预警/熔断复位）', async () => {
  const f = fixture({ usageLines: [line(12_000_000, 0)], budget: { dailyTokenLimit: 10_000_000 } })
  try {
    assert.equal(f.budgetGate.preflight(f.now()).ok, false) // 今日已熔断
    const tomorrow = f.now() + 24 * 3600 * 1000
    const pf = f.budgetGate.preflight(tomorrow)
    assert.equal(pf.ok, true, '跨日解锁——昨日累计清零')
    const st = f.budgetGate.status(tomorrow)
    assert.equal(st.used, 0)
    assert.equal(st.tripped, false)
    assert.equal(st.warned, false)
  } finally { f.cleanup() }
})

test('预算闸：warnPct 预警一次性（warned 置位不重复）', async () => {
  const f = fixture({ usageLines: [line(7_500_000, 0)], budget: { dailyTokenLimit: 10_000_000, warnPct: 70 } })
  try {
    const st1 = f.budgetGate.status(f.now())
    assert.equal(st1.warned, true) // 75% ≥ 70%
    f.budgetGate.preflight(f.now()) // 第一次 preflight：发预警
    const warns1 = f.logs.filter((m) => m.includes('%（')).length
    assert.equal(warns1, 1, '首拍恰发一条预警')
    f.budgetGate.preflight(f.now()) // 第二次：不应再发
    const warns2 = f.logs.filter((m) => m.includes('%（')).length
    assert.equal(warns2, warns1, '预警只发一次（不重复刷）')
  } finally { f.cleanup() }
})

test('预算闸：enabled=false 全放行（即使爆量）', async () => {
  const f = fixture({ usageLines: [line(99_000_000, 0)], budget: { enabled: false, dailyTokenLimit: 10_000_000 } })
  try {
    assert.equal(f.budgetGate.preflight(f.now()).ok, true)
    assert.equal(f.budgetGate.status(f.now()).enabled, false)
  } finally { f.cleanup() }
})

test('预算闸：CNY 维度配置可进、v1 不参与判定（不造假闸）', async () => {
  const f = fixture({ usageLines: [line(99_000_000, 0)], budget: { dailyTokenLimit: 10_000_000, dailyBudgetCny: 5 } })
  try {
    const st = f.budgetGate.status(f.now())
    assert.equal(st.tripped, true) // token 维度独立判定
    assert.equal(typeof f.budgetGate.preflight(f.now()).truth, 'string')
  } finally { f.cleanup() }
})

test('预算闸：无参调用（status/record 缺省 now）不误判跨日——NaN dayKey 回归钉（2026-12-06 实案：used 被 NaN 重置清零）', async () => {
  const f = fixture({ usageLines: [line(7_500_000, 0)], budget: { dailyTokenLimit: 25_000_000 } })
  try {
    const st1 = f.budgetGate.status() // server 侧 budgetStatus() 无参调用——曾致 rollIfNeeded(undefined) → NaN 跨日误清零
    assert.equal(st1.used, 7_500_000, '回放累计不得被 NaN dayKey 清零')
    assert.equal(st1.dayKey.includes('NaN'), false)
    f.budgetGate.record(100_000, 0) // 无参 record 同理
    assert.equal(f.budgetGate.status().used, 7_600_000)
    assert.equal(f.budgetGate.preflight().ok, true)
  } finally { f.cleanup() }
})

test('M2.5 双定义一致性：config.BUDGET_DEFAULTS 与 budget.mjs 导出同值（漂移护栏——复审遗留⑥）', async () => {
  const cfgMod = await import('../config.mjs')
  const budMod = await import('../budget.mjs')
  assert.deepEqual(cfgMod.BUDGET_DEFAULTS, budMod.BUDGET_DEFAULTS)
  assert.equal(cfgMod.BUDGET_DEFAULTS.dailyTokenLimit, 25_000_000)
})

test('M2.5 端到端钉：server 接线形状（完整 sanitized cfg → cfg.budget 段生效——复审 P1 回归钉）', async () => {
  const { sanitizeConfig } = await import('../config.mjs')
  const cfg = sanitizeConfig({ ...testShellConfig({}), budget: { enabled: true, dailyTokenLimit: 5_000_000, warnPct: 50 } })
  const f = fixture({ usageLines: [line(4_800_000, 0)] })
  try {
    // server.mjs 的真实接线形状：createBudget({ cfg: cfg.budget, ... })——自定义限额必须生效
    const g = createBudget({ cfg: cfg.budget, shellDir: f.dir, log: () => {}, now: f.now })
    const st = g.status(f.now())
    assert.equal(st.limit, 5_000_000, 'cfg.budget.dailyTokenLimit 必须生效（P1：传整个 cfg 曾整段失效）')
    assert.equal(st.pct, 96)
    assert.equal(g.preflight(f.now()).ok, true) // 96% < 100% 放行（预警态）
    // enabled:false 关闸路径（P1 的「无法关闸」半边）
    const cfgOff = sanitizeConfig({ ...testShellConfig({}), budget: { enabled: false } })
    const g2 = createBudget({ cfg: cfgOff.budget, shellDir: f.dir, log: () => {}, now: f.now })
    assert.equal(g2.preflight(f.now()).ok, true)
    assert.equal(g2.status(f.now()).enabled, false)
  } finally { f.cleanup() }
})

test('M-B-1 单轮硬闸：checkTurn 超 maxTurnTokens 拒绝（单日闸之外的单轮闸）', async () => {
  const f = fixture({ usageLines: [] })
  try {
    const g = createBudget({ cfg: { enabled: true, dailyEnabled: true, dailyTokenLimit: 25_000_000, warnPct: 80, maxTurnTokens: 50_000 }, shellDir: f.dir, log: () => {}, now: f.now })
    assert.equal(g.checkTurn(30_000).ok, true)
    assert.equal(g.checkTurn(30_000).pct, 60)
    const over = g.checkTurn(60_000)
    assert.equal(over.ok, false)
    assert.equal(over.code, 'BUDGET_TRIPPED')
    assert.match(over.truth, /单轮用量已超限/)
    // 关闸时 checkTurn 恒放行（enabled:false）
    const g2 = createBudget({ cfg: { enabled: false }, shellDir: f.dir, log: () => {}, now: f.now })
    assert.equal(g2.checkTurn(9_999_999).ok, true)
    // sanitize 边界：maxTurnTokens 下限 20k / 上限 500k
    const { sanitizeConfig } = await import('../config.mjs')
    const cfgLo = sanitizeConfig({ ...testShellConfig({}), budget: { maxTurnTokens: 1000 } })
    assert.equal(cfgLo.budget.maxTurnTokens, 20_000)
    const cfgHi = sanitizeConfig({ ...testShellConfig({}), budget: { maxTurnTokens: 9_999_999 } })
    assert.equal(cfgHi.budget.maxTurnTokens, 5_000_000)
  } finally { f.cleanup() }
})

test('M-B-1 缺省量测钉：maxTurnTokens 缺省 2M（维护者拍板：群友图纸/长文档场景；此前 80k 拍脑袋缺省曾误伤日常群聊——常数必须有量测依据）', async () => {
  const cfgMod = await import('../config.mjs')
  assert.equal(cfgMod.BUDGET_DEFAULTS.maxTurnTokens, 2_000_000)
  const { sanitizeConfig } = await import('../config.mjs')
  const cfg = sanitizeConfig({ ...testShellConfig({}) })
  assert.equal(cfg.budget.maxTurnTokens, 2_000_000, '未配置时走缺省 2M（群友图纸/长文档场景——维护者拍板）')
  // 她的真实形态回放：144k 单轮在新缺省下放行
  const f = fixture({ usageLines: [] })
  try {
    const g = createBudget({ cfg: cfg.budget, shellDir: f.dir, log: () => {}, now: f.now })
    assert.equal(g.checkTurn(144_346).ok, true, '实测 144k 单轮放行（生产实案回归钉）')
    assert.equal(g.checkTurn(450_000).ok, true, '450k 放行（2M 缺省内——群友图纸/长文档场景）')
    assert.equal(g.checkTurn(2_500_000).ok, false, '2.5M 仍刹（失控保护在）')
  } finally { f.cleanup() }
})


test('M-B 维护者拍板钉：单日总闸缺省停用（dailyEnabled:false——只记不闸），单轮闸 2M 在岗', async () => {
  const f = fixture({ usageLines: [line(20_000_000, 0)] }) // 当日已 20M（若单日闸在早已熔断）
  try {
    const g = createBudget({ cfg: { enabled: true, dailyEnabled: false, dailyTokenLimit: 25_000_000 }, shellDir: f.dir, log: () => {}, now: f.now })
    const pf = g.preflight(f.now())
    assert.equal(pf.ok, true, '单日闸停用：20M 累计照放行（只记不闸）')
    assert.equal(g.checkTurn(1_500_000).ok, true, '单轮 1.5M 放行（2M 缺省内——群友图纸场景）')
    assert.equal(g.checkTurn(2_500_000).ok, false, '单轮 2.5M 仍刹（失控保护在）')
    const st = g.status(f.now())
    assert.equal(st.dailyEnabled, false, 'status 透传 dailyEnabled（底栏灯隐藏熔断态）')
    assert.equal(st.tripped, false, 'tripped 恒 false（单日闸停用语义）')
    assert.ok(st.used >= 20_000_000, '累计照记（可见当日总量）')
  } finally { f.cleanup() }
})

