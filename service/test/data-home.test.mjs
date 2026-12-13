/**
 * service/test/data-home.test.mjs —— R13-E5 钉（2026-12-13，工程审查包 A9/阶段 5）：
 * 数据家三层解析（env 显式 > 部署声明 > 平台缺省）/ 声明文件形状 / ensureDataHome
 * fail-fast（不可写不换家）/ 磁盘探针不挡启动。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { resolveDataHome, defaultDataHome, readDataHomeDeclaration, ensureDataHome, dataHomeFreeBytes } from '../data-home.mjs'

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'shihai-datahome-'))
}

test('三层解析：env 显式最高 > 部署声明 > 平台缺省', () => {
  const dir = tempDir()
  try {
    writeFileSync(join(dir, 'data-home.json'), JSON.stringify({ version: 1, dataHome: 'D:\\declared-home' }), 'utf8')
    // env 显式压过声明
    assert.equal(resolveDataHome({ env: { SHIHAI_DATA_HOME: 'D:\\env-home' }, configDir: dir }), 'D:\\env-home')
    // 无 env → 声明
    assert.equal(resolveDataHome({ env: {}, configDir: dir }), 'D:\\declared-home')
    // 无 env 无声明 → 平台缺省（win32 = %LOCALAPPDATA%\ShihaiData）
    assert.equal(resolveDataHome({ env: { LOCALAPPDATA: 'C:\\u\\AppData\\Local' }, configDir: tempDir2() , platform: 'win32' }), join('C:\\u\\AppData\\Local', 'ShihaiData'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

function tempDir2() { return mkdtempSync(join(tmpdir(), 'shihai-datahome2-')) }

test('平台缺省不猜盘符：win32 → LOCALAPPDATA\\ShihaiData；非 win32 → XDG', () => {
  assert.equal(defaultDataHome({ LOCALAPPDATA: 'C:\\u\\AppData\\Local' }, 'win32'), join('C:\\u\\AppData\\Local', 'ShihaiData'))
  assert.equal(defaultDataHome({ XDG_DATA_HOME: '/home/u/.local/share' }, 'linux'), join('/home/u/.local/share', 'shihai'))
  assert.equal(defaultDataHome({}, 'linux'), join(homedir(), '.local', 'share', 'shihai'))
})

test('声明文件形状：坏形状/不在 = 无声明（回落，不炸）', () => {
  const dir = tempDir()
  const dir2 = tempDir()
  try {
    writeFileSync(join(dir, 'data-home.json'), '{ broken json', 'utf8')
    assert.equal(readDataHomeDeclaration(dir), null, '坏 JSON 当没写')
    mkdirSync(join(dir2), { recursive: true })
    assert.equal(readDataHomeDeclaration(dir2), null, '文件不在 = 无声明')
    writeFileSync(join(dir2, 'data-home.json'), JSON.stringify({ version: 1, dataHome: '  ' }), 'utf8')
    assert.equal(readDataHomeDeclaration(dir2), null, '空 dataHome = 无声明')
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(dir2, { recursive: true, force: true })
  }
})

test('ensureDataHome fail-fast：不可写 = 明确拒绝，不自动换家', () => {
  // 用「路径是文件」制造 mkdir/access 必败现场（EISDIR/ENOTDIR 语义等价于不可写）
  const dir = tempDir()
  try {
    const filePath = join(dir, 'occupied')
    writeFileSync(filePath, 'not a dir', 'utf8')
    const r = ensureDataHome(join(filePath, 'sub'))
    assert.equal(r.ok, false)
    assert.match(r.why, /不自动换家/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('ensureDataHome 正常路径：可创建可写 → ok', () => {
  const dir = tempDir()
  try {
    const target = join(dir, 'new', 'nested', 'home')
    assert.equal(ensureDataHome(target).ok, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('磁盘探针：读不出返回 null 不炸（平台差异软化）', () => {
  const r = dataHomeFreeBytes(tempDir())
  assert.ok(r === null || (Number.isFinite(r) && r >= 0))
})
