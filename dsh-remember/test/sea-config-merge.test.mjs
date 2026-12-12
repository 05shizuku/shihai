import test from 'node:test'
import assert from 'node:assert/strict'

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { saveSeaConfig, defaultSeaConfig } from '../../core/sea-base.mjs'
import { createRuntimeInit } from '../lib/runtime-init.mjs'

// 识海统一化 M2/M3/M4 的统一配置接入点（sea-unified-design.md §2.2）：
// createRuntimeInit 的 seaConfigFile 参数——「存在即接管，缺省零变化」。
// 这份测试盯着合并语义本身；身体/主动迁移时共用同一个接入点（organName 换名字）。

const DEFAULTS = {
  enabled: true,
  allowRoots: [],
  denyRoots: [],
  targetRoot: '',
  targetSessionIds: [],
  maxChars: 900,
  auditEnabled: false,
}

function makeTmp() {
  return mkdtempSync(join(tmpdir(), 'sea-merge-test-'))
}

test('缺省零变化：不传 seaConfigFile = 统一配置这层不存在（455 基线全走这条路）', () => {
  const dir = makeTmp()
  try {
    const configFile = join(dir, 'config.json')
    writeFileSync(configFile, JSON.stringify({ denyRoots: ['D:\\work\\测试'] }), 'utf8')
    const { getCfg } = createRuntimeInit({ defaults: DEFAULTS, configFile, log: () => {} })
    const cfg = getCfg(true)
    assert.deepEqual(cfg.denyRoots, ['D:\\work\\测试'], 'config.json 照常生效')
    assert.equal(cfg.enabled, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('seaConfigFile 指向的文件不存在 = 同缺省（统一配置未启用）', () => {
  const dir = makeTmp()
  try {
    const configFile = join(dir, 'config.json')
    writeFileSync(configFile, JSON.stringify({ denyRoots: ['D:\\work\\测试'] }), 'utf8')
    const { getCfg } = createRuntimeInit({
      defaults: DEFAULTS,
      configFile,
      seaConfigFile: join(dir, 'sea-config.json'), // 不存在
      log: () => {},
    })
    const cfg = getCfg(true)
    assert.deepEqual(cfg.denyRoots, ['D:\\work\\测试'], '旧配置语义原样')
    assert.deepEqual(cfg.allowRoots, [], '没被统一配置碰过')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('存在即接管：isolation 三把钥匙 + sessions 会话目标 + organs 私有键（优先于 config.json）', () => {
  const dir = makeTmp()
  try {
    const configFile = join(dir, 'config.json')
    writeFileSync(configFile, JSON.stringify({ denyRoots: ['D:\\旧的\\隔离'], maxChars: 900 }), 'utf8')
    const seaFile = join(dir, 'sea-config.json')
    const sea = defaultSeaConfig()
    sea.sea.isolation.denyRoots = ['D:\\work\\测试']
    sea.sea.isolation.targetRoot = 'D:\\work\\测试'
    sea.sea.isolation.allowRoots = []
    sea.sea.sessions.targetSessionIds = ['session-4e5151cc-1380-4dd7-9632-b654f9ebcf0b']
    sea.organs.remember.maxChars = 1200
    sea.organs.remember.auditEnabled = true
    saveSeaConfig(seaFile, sea)

    const { getCfg } = createRuntimeInit({ defaults: DEFAULTS, configFile, seaConfigFile: seaFile, log: () => {} })
    const cfg = getCfg(true)
    assert.deepEqual(cfg.denyRoots, ['D:\\work\\测试'], '统一配置接管 denyRoots（新家是单一事实来源）')
    assert.equal(cfg.targetRoot, 'D:\\work\\测试', '接管 targetRoot')
    assert.deepEqual(cfg.targetSessionIds, ['session-4e5151cc-1380-4dd7-9632-b654f9ebcf0b'], '接管会话目标（三器官共用）')
    assert.equal(cfg.maxChars, 1200, 'organs.remember 私有键优先于 config.json overrides')
    assert.equal(cfg.auditEnabled, true, '私有键布尔也接管')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('organs.<器官>.enabled=false = 关闸从严（器官整个关掉，config.json 的 enabled=true 救不回来）', () => {
  const dir = makeTmp()
  try {
    const configFile = join(dir, 'config.json')
    writeFileSync(configFile, JSON.stringify({ enabled: true }), 'utf8')
    const seaFile = join(dir, 'sea-config.json')
    const sea = defaultSeaConfig()
    sea.organs.remember.enabled = false
    saveSeaConfig(seaFile, sea)
    const { getCfg } = createRuntimeInit({ defaults: DEFAULTS, configFile, seaConfigFile: seaFile, log: () => {} })
    assert.equal(getCfg(true).enabled, false, '统一配置说关就关（关闸从严）')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('不认识的私有键不收（只收默认值表认识的键——M6 迁移检查盯着）', () => {
  const dir = makeTmp()
  try {
    const configFile = join(dir, 'config.json')
    const seaFile = join(dir, 'sea-config.json')
    const sea = defaultSeaConfig()
    sea.organs.remember.乱写的键 = 42
    saveSeaConfig(seaFile, sea)
    const { getCfg } = createRuntimeInit({ defaults: DEFAULTS, configFile, seaConfigFile: seaFile, log: () => {} })
    const cfg = getCfg(true)
    assert.ok(!('乱写的键' in cfg), '表外键不进有效配置')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('坏盘粘读：sea-config.json 坏了沿用上一份好的并出声（ADR-0007 病根堵在读口）', () => {
  const dir = makeTmp()
  try {
    const configFile = join(dir, 'config.json')
    writeFileSync(configFile, '{}', 'utf8')
    const seaFile = join(dir, 'sea-config.json')
    const sea = defaultSeaConfig()
    sea.sea.isolation.denyRoots = ['D:\\work\\测试']
    saveSeaConfig(seaFile, sea)
    const logs = []
    const runtime = createRuntimeInit({ defaults: DEFAULTS, configFile, seaConfigFile: seaFile, log: (m) => logs.push(m) })
    assert.deepEqual(runtime.getCfg(true).denyRoots, ['D:\\work\\测试'])
    // 坏盘（手改坏/写一半）
    writeFileSync(seaFile, '{"sea":{"isolation":', 'utf8')
    const cfg = runtime.getCfg(true)
    assert.deepEqual(cfg.denyRoots, ['D:\\work\\测试'], '坏盘粘上一份好的')
    assert.ok(logs.some((m) => m.includes('sea-config 解析失败')), '要出声，不静默')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// 2026-12-12 挡下钉回归教训的钉：统一配置与测试环境共享 ~/.dsh 家目录——
// baseConfig（部署真相）显式给过且非空的键，统一配置不越权，否则生产 sea-config
// 一落盘就翻转测试 harness 的范围判定（挡下钉①②⑤⑥ / BOM / stars 当场翻红）。
test('baseConfig 显式给过的键不越权：部署真相优先于统一配置（挡下钉回归钉）', () => {
  const dir = makeTmp()
  try {
    const configFile = join(dir, 'config.json')
    const seaFile = join(dir, 'sea-config.json')
    const sea = defaultSeaConfig()
    sea.sea.isolation.denyRoots = ['D:\\统一\\隔离']
    sea.sea.isolation.targetRoot = 'D:\\统一\\目标'
    sea.sea.sessions.targetSessionIds = ['session-统一钉的']
    sea.organs.remember.maxChars = 1234
    saveSeaConfig(seaFile, sea)
    const { getCfg } = createRuntimeInit({
      defaults: DEFAULTS,
      configFile,
      seaConfigFile: seaFile,
      log: () => {},
      // 部署显式给了 denyRoots 与 targetRoot（非空）——统一配置这两键不越权
      baseConfig: { denyRoots: ['D:\\部署\\真相'], targetRoot: 'D:\\部署\\目标' },
    })
    const cfg = getCfg(true)
    assert.deepEqual(cfg.denyRoots, ['D:\\部署\\真相'], 'baseConfig 显式 deny 不被统一配置顶掉')
    assert.equal(cfg.targetRoot, 'D:\\部署\\目标', 'baseConfig 显式 target 不被顶掉')
    // baseConfig 没给 allowRoots（默认 []）→ 统一配置的非空 allow 接管（这里出厂空 = 不接管）
    assert.deepEqual(cfg.allowRoots, [])
    // organ 私有键：baseConfig 没给 maxChars → 统一配置接管
    assert.equal(cfg.maxChars, 1234, 'baseConfig 没表态的私有键照常接管')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('baseConfig 显式空键 = 未表态：统一配置照常接管（空与显式给值不可混同，从宽处理）', () => {
  const dir = makeTmp()
  try {
    const configFile = join(dir, 'config.json')
    const seaFile = join(dir, 'sea-config.json')
    const sea = defaultSeaConfig()
    sea.sea.isolation.denyRoots = ['D:\\统一\\隔离']
    saveSeaConfig(seaFile, sea)
    const { getCfg } = createRuntimeInit({
      defaults: DEFAULTS,
      configFile,
      seaConfigFile: seaFile,
      log: () => {},
      baseConfig: { denyRoots: [], targetRoot: '' }, // 显式空 = 没设（JSON 展开无法区分，从宽）
    })
    assert.deepEqual(getCfg(true).denyRoots, ['D:\\统一\\隔离'], 'baseConfig 空键不挡接管')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
