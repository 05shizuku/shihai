import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { resolveShellRepoRoot } from '../server.mjs'

test('壳仓库根解析：使用 fileURLToPath，POSIX 根斜杠与 Windows 盘符均保留', () => {
  const root = resolveShellRepoRoot()
  assert.equal(isAbsolute(root), true)
  assert.equal(existsSync(join(root, 'shell', 'server.mjs')), true)
})
