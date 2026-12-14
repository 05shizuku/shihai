import test from 'node:test'
import assert from 'node:assert/strict'

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { loadSeaConfig } from '../../core/sea-base.mjs'
import { buildSeaConfigFromOlds, migrate } from '../../tools/migrate-sea-config.mjs'

// M6：三份旧 config.json → 一份 sea-config.json 的迁移规则钉（sea-unified-design.md §2.2/§六.6）。
// 每条钉背后是一次「行为保持或从严」的决策——改规则前先想清楚它保护的是什么。

const HER_SESSION = 'session-4e5151cc-1380-4dd7-9632-b654f9ebcf0b'

function makeTmp() {
  return mkdtempSync(join(tmpdir(), 'sea-m6-test-'))
}

test('isolation 并集从严：deny 取三份并集（记忆没配隔离是「没配」不是「刻意不隔离」）', () => {
  const { sea } = buildSeaConfigFromOlds({
    rememberCfg: null,
    bodyCfg: { denyRoots: ['D:\\work\\测试', 'C:\\a\\b'], allowRoots: [] },
    reachCfg: { denyRoots: 'D:\\work\\测试' }, // reach 曾被 PowerShell 写成字符串形态——迁移也要容
  })
  assert.deepEqual(sea.sea.isolation.denyRoots.sort(), ['C:\\a\\b', 'D:\\work\\测试'], '并集去重排序')
  assert.deepEqual(sea.sea.isolation.allowRoots, [])
})

test('targetRoot 不搬：三份旧值全是 session-id 形态怪值（搬了会把另外两个器官弄瘫）', () => {
  const { sea, report } = buildSeaConfigFromOlds({
    bodyCfg: { targetRoot: HER_SESSION }, // id 非目录，cwd 判定恒不中
    reachCfg: { targetRoot: 'session-[removed]' }, // 被脱敏抹掉的失效值
  })
  assert.equal(sea.sea.isolation.targetRoot, '', '共享段置空——真会话钉由 sessions 接管')
  assert.ok(report.some((r) => r.key === 'sea.isolation.targetRoot' && r.decision.includes('不搬')), '决策报告要写明为什么')
})

test('sessions 并集：三器官共用同一份会话目标（body 钉的 Amikar 主会话是唯一有效来源）', () => {
  const { sea } = buildSeaConfigFromOlds({
    bodyCfg: { targetSessionIds: [HER_SESSION] },
    reachCfg: { targetSessionIds: [] },
  })
  assert.deepEqual(sea.sea.sessions.targetSessionIds, [HER_SESSION])
})

test('organs.body：机制键全搬，isolation 四键剔除（organ 键优先级更高，留着会顶回统一配置）', () => {
  const { sea } = buildSeaConfigFromOlds({
    bodyCfg: {
      denyRoots: ['D:\\work\\测试'],
      targetRoot: HER_SESSION,
      targetSessionIds: [HER_SESSION],
      allowRoots: [],
      sectionOrder: 8800,
      applyToAll: false,
      sleep: { start: '23:00', end: '08:00' },
    },
  })
  const organ = sea.organs.body
  assert.equal(organ.sectionOrder, 8800, '机制键（含段序）原样搬——现役段序不悄悄切统一表')
  assert.deepEqual(organ.sleep, { start: '23:00', end: '08:00' }, '对象键透传')
  assert.equal(organ.applyToAll, false)
  for (const k of ['allowRoots', 'denyRoots', 'targetRoot', 'targetSessionIds']) {
    assert.ok(!(k in organ), `isolation 键 ${k} 不进 organ（已进 sea 段）`)
  }
})

test('organs.reach：deny/allow 剔除由并集接管；targetRoot 失效值被自愈清洗（2026-12-13 猫猫拍板「弄成自动恢复」——原钉「原样保留待拍板」的拍板已落地）', () => {
  const { sea, report } = buildSeaConfigFromOlds({
    reachCfg: {
      enabled: true,
      denyRoots: 'D:\\work\\测试', // PowerShell 写过的字符串形态
      allowRoots: null, // PowerShell 的 null 形态
      targetRoot: 'session-[removed]',
      checkInEveryMinutes: 360,
    },
  })
  const organ = sea.organs.reach
  assert.equal(organ.enabled, true)
  assert.equal(organ.targetRoot, '', '失效占位符被自愈清洗（猫猫 2026-12-13 拍板自动恢复；真机实锤：reach 拿着占位符主动性全废）')
  assert.equal(organ.checkInEveryMinutes, 360)
  assert.ok(!('denyRoots' in organ), 'deny 由并集接管（从严：reach 多隔离一项）')
  assert.ok(!('allowRoots' in organ))
  assert.ok(report.some((r) => r.key === 'organs.reach.targetRoot' && r.decision.includes('特例')), '特例决策要写进报告')
})

test('organs.remember：无旧配置 → 出厂默认（audit/evolution/probe 全开）', () => {
  const { sea } = buildSeaConfigFromOlds({ rememberCfg: null, bodyCfg: null, reachCfg: null })
  assert.equal(sea.organs.remember.enabled, true)
  assert.equal(sea.organs.remember.auditEnabled, true)
  assert.equal(sea.organs.remember.evolutionEnabled, true)
  assert.equal(sea.organs.remember.probeEnabled, true)
})

test('migrate 全流程：临时 dshHome 造三份旧配置 → 迁移落盘 → 读回形状一致；幂等（二次跳过，--force 才覆盖）', () => {
  const dir = makeTmp()
  try {
    for (const d of ['.dsh-remember', '.dsh-body', '.dsh-reach']) mkdirSync(join(dir, d), { recursive: true })
    writeFileSync(join(dir, '.dsh-body', 'config.json'), JSON.stringify({ denyRoots: ['D:\\work\\测试'], targetSessionIds: [HER_SESSION], sectionOrder: 8800 }), 'utf8')
    writeFileSync(join(dir, '.dsh-reach', 'config.json'), JSON.stringify({ denyRoots: ['D:\\work\\测试'], targetRoot: 'session-[removed]', enabled: true }), 'utf8')

    const r1 = migrate({ dshHome: dir, log: () => {} })
    assert.equal(r1.done, true)
    assert.ok(existsSync(r1.file), 'sea-config.json 落盘')
    const { cfg } = loadSeaConfig(r1.file)
    assert.deepEqual(cfg.sea.isolation.denyRoots, ['D:\\work\\测试'])
    assert.deepEqual(cfg.sea.sessions.targetSessionIds, [HER_SESSION])
    assert.equal(cfg.sea.version, 1)

    // 旧文件原地保留（回滚底）
    assert.ok(existsSync(join(dir, '.dsh-body', 'config.json')), '旧 body config 不删不改')
    assert.ok(existsSync(join(dir, '.dsh-reach', 'config.json')), '旧 reach config 不删不改')

    // 幂等：二次跑跳过
    const r2 = migrate({ dshHome: dir, log: () => {} })
    assert.equal(r2.skipped, true)
    // --force 覆盖
    const r3 = migrate({ dshHome: dir, force: true, log: () => {} })
    assert.equal(r3.done, true)

    // 回滚：删掉 sea-config.json = 三器官读路自动回旧配置（M2-M4 的「缺省零变化」）
    rmSync(r1.file)
    assert.equal(loadSeaConfig(r1.file).fromDisk, false, '删掉即回滚')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('migrate --dry 不落盘；坏 JSON 旧配置按不存在处理并警告', () => {
  const dir = makeTmp()
  try {
    mkdirSync(join(dir, '.dsh-body'), { recursive: true })
    writeFileSync(join(dir, '.dsh-body', 'config.json'), '{ 坏的', 'utf8')
    const logs = []
    const r = migrate({ dshHome: dir, dry: true, log: (m) => logs.push(m) })
    assert.equal(r.done, false)
    assert.ok(!existsSync(join(dir, 'sea-config.json')), '--dry 不落盘')
    assert.ok(logs.some((m) => m.includes('解析失败')), '坏配置要警告（按不存在处理，该器官旧键不参与迁移）')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
