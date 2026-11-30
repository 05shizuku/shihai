/**
 * shell/test/helpers.mjs —— 测试夹具（R6 批 A）。临时 home + 凭证/配置写入 + 服务/壳起停。
 * 绝不碰真账：一切都在 mkdtemp 临时目录；生产服务（12741）与真账零接触。
 */

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { atomicWriteJson } from '../../dsh-remember/lib/store.js'

export function tempHome() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-shell-test-'))
  const shellDir = join(home, 'shihai-shell')
  mkdirSync(shellDir, { recursive: true })
  return { home, shellDir }
}

/** 凭证夹具（结构不写真值——测试值是明显的假串）。 */
export function writeCredentials(shellDir, channels = { 'deepseek-account': { token: 'TEST_TOKEN_NOT_A_REAL_VALUE' } }) {
  atomicWriteJson(join(shellDir, 'credentials.json'), { v: 1, channels }, 0o600)
}

export function writeConfig(shellDir, cfg) {
  atomicWriteJson(join(shellDir, 'config.json'), { v: 1, ...cfg }, 0o600)
}

/** 假模型通道（夹具 HTTP mock）的临时壳配置：baseURL 指向 mock，窗口缩小便于水位测试。 */
export function testShellConfig({ modelBaseURL, contextWindow = 128_000, maxTokens = 8_192, thresholdRatio = 0.8, keepTail = 4 } = {}) {
  return {
    channels: [
      {
        name: 'mock-primary',
        api: 'deepseek-account',
        model: 'mock-flash',
        credential: 'deepseek-account',
        ...(modelBaseURL ? { baseURL: modelBaseURL } : {}),
        contextWindow,
        maxTokens,
      },
    ],
    compaction: { thresholdRatio, keepTail },
    syncTimeoutMs: 10_000,
  }
}

export function cleanup(dir) {
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch { /* Windows 句柄延迟——尽力清 */ }
}

export function writeServiceToken(home, token = 'TEST_SVC_TOKEN') {
  const dataDir = join(home, '.dsh-remember')
  mkdirSync(dataDir, { recursive: true })
  atomicWriteJson(join(dataDir, 'service-token.json'), { token, createdAt: '2026-11-30T00:00:00.000Z' }, 0o600)
  return join(dataDir, 'service-token.json')
}

export { writeFileSync, join }
