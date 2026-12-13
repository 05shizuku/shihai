/**
 * service/data-home.mjs —— 数据家单一解析入口（R13-E5，2026-12-13，工程审查包 A9/阶段 5）。
 *
 * 病灶（A9）：supervisor 直跑分支硬编码缺省 `E:\大肥鱼\数据`——部署机特定路径住进了代码。
 * 本机语义是真拍板（R11 批 F 维护者「数据别堆系统盘」），但以**代码字面量**存在 = 不可移植、
 * 换机即漂移。修复：三层解析 + 部署声明文件——
 *   ① env.SHIHAI_DATA_HOME（显式点名，最高优先——运行时改家走这里）；
 *   ② service/data-home.json 的 dataHome 字段（部署声明——本机拍板住在配置里，不住在代码里）；
 *   ③ 平台通用缺省（win32 → %LOCALAPPDATA%\ShihaiData；其余 → XDG data home）——新机器
 *      不带任何声明也能起，且绝不猜盘符。
 * 配套 ensureDataHome：目录可创建、可写校验（fail-fast——数据家不可写时**停止启动**，
 * 不偷偷回退到另一个家制造两份分叉记忆，v2 底稿「两个家差点分裂」的教训）。
 * 磁盘剩余空间为可选探针（statfsSync 平台差异大，读不出就跳过，不挡启动）。
 */

import { homedir } from 'node:os'
import { join, resolve, isAbsolute } from 'node:path'
import { accessSync, constants, existsSync, mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs'

/** 平台通用缺省（不猜盘符——用户数据目录是各平台的标准家）。 */
export function defaultDataHome(env = process.env, platform = process.platform) {
  if (platform === 'win32') {
    return join(env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'ShihaiData')
  }
  return join(env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'shihai')
}

/**
 * 读部署声明（service/data-home.json）。形状：{ version:1, dataHome, note? }。
 * 文件不在/读不出/形状不对 = 无声明（回落下一层）——声明是配置不是代码，坏了不炸。
 */
export function readDataHomeDeclaration(configDir) {
  if (!configDir) return null
  const file = join(configDir, 'data-home.json')
  if (!existsSync(file)) return null
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (parsed && typeof parsed === 'object' && typeof parsed.dataHome === 'string' && parsed.dataHome.trim()) {
      return { dataHome: parsed.dataHome.trim(), note: typeof parsed.note === 'string' ? parsed.note : '', file }
    }
  } catch { /* 声明坏了当没写——回落下一层，不挡启动（log 由调用方出） */ }
  return null
}

/**
 * 数据家解析（三层）。返回绝对路径字符串。env 显式 > 部署声明 > 平台缺省。
 * @param {{ env?: object, platform?: string, configDir?: string }} opts
 *   configDir = service/ 目录（data-home.json 的家）。env 缺省 process.env。
 */
export function resolveDataHome({ env = process.env, platform = process.platform, configDir = null } = {}) {
  const explicit = String(env.SHIHAI_DATA_HOME ?? '').trim()
  const chosen = explicit
    || readDataHomeDeclaration(configDir)?.dataHome
    || defaultDataHome(env, platform)
  const absolute = resolve(chosen)
  if (!isAbsolute(absolute)) throw new Error(`数据家必须解析为绝对路径：${chosen}`)
  return absolute
}

/** 数据家就位校验：可创建、可写；返回 { ok, why? }——fail-fast 用，不自动换家。 */
export function ensureDataHome(path) {
  try {
    mkdirSync(path, { recursive: true })
  } catch (err) {
    return { ok: false, why: `数据家创建失败（${path}）：${String(err?.code ?? err?.message ?? err)}——不自动换家（两份分叉记忆比启动失败更糟）。` }
  }
  try {
    accessSync(path, constants.R_OK | constants.W_OK)
  } catch (err) {
    return { ok: false, why: `数据家不可写（${path}）：${String(err?.code ?? err?.message ?? err)}——检查盘符/权限后再启动。` }
  }
  return { ok: true }
}

/** 磁盘剩余空间探针（可选——读不出=平台不支持，返回 null 不挡启动）。 */
export function dataHomeFreeBytes(path) {
  try {
    const s = statfsSync(path)
    return Number(s.bavail) * Number(s.bsize)
  } catch {
    return null
  }
}

/** 部署声明脚手架（首次部署用——写入声明文件；已存在则不动）。 */
export function writeDataHomeDeclaration(configDir, dataHome, note = '') {
  const file = join(configDir, 'data-home.json')
  if (existsSync(file)) return { written: false, file }
  writeFileSync(file, JSON.stringify({ version: 1, dataHome, note }, null, 2) + '\n', 'utf8')
  return { written: true, file }
}
