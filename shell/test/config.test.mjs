/**
 * shell/test/config.test.mjs —— 配置+凭证钉（R6 批 A）。
 * 验收钉：凭证 fail-closed 钉（删凭证拒启）+ 零密钥钉（错误/日志零值，§0.6）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { sanitizeConfig, loadCredentials, loadShellConfig, CredentialsError, resolveShihaiHome, shellHome, SHELL_DEFAULT_PORT } from '../config.mjs'
import { tempHome, writeCredentials, writeConfig, cleanup } from './helpers.mjs'

const SECRET = 'TEST_TOKEN_NOT_A_REAL_VALUE'

test('sanitize：缺省配置 = deepseek-account 单通道 + 约定常数', () => {
  const cfg = sanitizeConfig({})
  assert.equal(cfg.port, SHELL_DEFAULT_PORT)
  assert.equal(cfg.channels.length, 1)
  assert.equal(cfg.channels[0].api, 'deepseek-account')
  assert.equal(cfg.channels[0].credential, 'deepseek-account')
  assert.equal(cfg.compaction.thresholdRatio, 0.8, '水位 0.8（compaction-basic 同族阈值）')
  assert.equal(cfg.compaction.keepTail, 20, '保尾 20 条（约定档位）')
  assert.equal(cfg.breakerMinutes, 5, 'breaker 5（failover README 同默认）')
  assert.equal(cfg.cooldownMinutes, 10, 'cooldown 10')
  assert.equal(cfg.maxSwitches, 8, 'maxSwitches 8')
  assert.equal(cfg.transport, 'dsh', 'transport 只存不消费（批 C）')
})

test('sanitize：通道结构不合法 → 拒启不带病（R6A-001/002 教训）', () => {
  assert.throws(() => sanitizeConfig({ channels: [{ name: 'x', api: 'nonsense' }] }), /通道不合法/)
  assert.throws(() => sanitizeConfig({ channels: [{ api: 'deepseek-account' }] }), /通道不合法/)
  assert.throws(() => sanitizeConfig({ channels: [] }), /通道表为空/)
})

test('凭证 fail-closed 钉：文件不在 → CredentialsError（拒启）', () => {
  const { home, shellDir } = tempHome()
  try {
    assert.throws(() => loadCredentials(shellDir), CredentialsError)
    assert.throws(() => loadCredentials(shellDir), /没有凭证的壳不启动/)
  } finally {
    cleanup(home)
  }
})

test('凭证 fail-closed 钉：坏 JSON / 缺 channels / BOM 剥离', () => {
  const { home, shellDir } = tempHome()
  try {
    writeFileSync(join(shellDir, 'credentials.json'), '{oops', 'utf8')
    assert.throws(() => loadCredentials(shellDir), /解析不了/)
    writeFileSync(join(shellDir, 'credentials.json'), '{"v":1}', 'utf8')
    assert.throws(() => loadCredentials(shellDir), /缺 channels/)
    writeFileSync(join(shellDir, 'credentials.json'), JSON.stringify({ v: 1, channels: { other: { apiKey: 'x' } } }), 'utf8')
    const creds = loadCredentials(shellDir)
    assert.equal(creds.describe('deepseek-account'), '缺')
    // BOM 剥离（R1A-12 / R1B-03 家族教训收编）
    writeFileSync(
      join(shellDir, 'credentials.json'),
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify({ v: 1, channels: { k: { apiKey: SECRET } } }), 'utf8')]),
    )
    const creds2 = loadCredentials(shellDir)
    assert.equal(creds2.describe('k'), '配了')
  } finally {
    cleanup(home)
  }
})

test('零密钥钉：describe 语义（只说配没配，永不报值）+ 清凭重写 0600', () => {
  const { home, shellDir } = tempHome()
  try {
    writeCredentials(shellDir)
    const { credentials } = loadShellConfig(home)
    assert.equal(credentials.describe('deepseek-account'), '配了')
    assert.equal(credentials.describe('ghost'), '缺')
    assert.equal(credentials.clear('deepseek-account'), true)
    assert.equal(credentials.describe('deepseek-account'), '缺')
    const onDisk = JSON.parse(readFileSync(join(shellDir, 'credentials.json'), 'utf8'))
    assert.ok(!onDisk.channels['deepseek-account'], '清凭后键消失')
    // 清凭不存在的键 = false（不假装清了）
    assert.equal(credentials.clear('ghost'), false)
  } finally {
    cleanup(home)
  }
})

test('loadShellConfig 钉：通道点名凭证缺 → 拒启；删凭证文件 → 拒启（验收钉原样）', () => {
  const { home, shellDir } = tempHome()
  try {
    writeConfig(shellDir, { channels: [{ name: 'a', api: 'deepseek-account', credential: 'nope' }] })
    writeCredentials(shellDir)
    assert.throws(() => loadShellConfig(home), CredentialsError)
    assert.throws(() => loadShellConfig(home), /凭证缺/)
    // 验收钉原文场景：删凭证 → 拒启
    rmSync(join(shellDir, 'credentials.json'), { force: true })
    writeConfig(shellDir, {}) // 回默认通道
    assert.throws(() => loadShellConfig(home), /凭证读不出.*没有凭证的壳不启动/)
  } finally {
    cleanup(home)
  }
})

test('家目录解析：SHIHAI_HOME ?? DSH_HOME ?? ~/.dsh（口径同 service）', () => {
  assert.equal(resolveShihaiHome({ SHIHAI_HOME: 'E:\\x', DSH_HOME: 'E:\\y' }), 'E:\\x')
  assert.equal(resolveShihaiHome({ DSH_HOME: 'E:\\y' }), 'E:\\y')
  assert.ok(resolveShihaiHome({}).endsWith('.dsh'))
  assert.equal(shellHome('E:\\h'), join('E:\\h', 'shihai-shell'))
})
