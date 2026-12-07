import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTools } from '../tools.mjs'

test('grepFiles 默认跳过私人账本、状态、日志、备份和依赖目录', async () => {
  const root = mkdtempSync(join(tmpdir(), 'shihai-grep-scope-'))
  try {
    for (const dir of ['src', 'data', 'state', 'log', 'backup', 'archive', 'node_modules/pkg', 'model', 'gate', 'private']) {
      mkdirSync(join(root, dir), { recursive: true })
    }
    writeFileSync(join(root, 'src', 'safe.mjs'), 'export const marker = "COLLABORATION_SAFE_MARKER"\n')
    for (const dir of ['data', 'state', 'log', 'backup', 'archive', 'node_modules/pkg']) {
      writeFileSync(join(root, dir, 'private.mjs'), 'export const marker = "COLLABORATION_PRIVATE_MARKER"\n')
    }
    writeFileSync(join(root, 'model', 'model.json'), 'COLLABORATION_SECRET_MARKER')
    writeFileSync(join(root, 'gate', 'config.json'), 'COLLABORATION_GATE_MARKER')
    writeFileSync(join(root, '.env.production'), 'COLLABORATION_ENV_MARKER')
    writeFileSync(join(root, 'private', 'access-token.txt'), 'COLLABORATION_TOKEN_MARKER')
    const outside = mkdtempSync(join(tmpdir(), 'shihai-grep-outside-'))
    writeFileSync(join(outside, 'escape.mjs'), 'COLLABORATION_SYMLINK_MARKER')
    try { symlinkSync(outside, join(root, 'linked-outside'), 'dir') } catch { /* Windows runner may lack symlink privilege; other secret guards remain covered. */ }
    const tools = createTools({ serviceUrl: 'http://127.0.0.1:9', token: 'test', repoRoot: root })
    const safe = await tools.runTool('grepFiles', { pattern: 'COLLABORATION_SAFE_MARKER' })
    assert.equal(safe.ok, true)
    assert.equal(safe.count, 1)
    const privateData = await tools.runTool('grepFiles', { pattern: 'COLLABORATION_PRIVATE_MARKER' })
    assert.equal(privateData.ok, true)
    assert.equal(privateData.count, 0, '不应该搜索私人数据目录')
    for (const marker of ['COLLABORATION_SECRET_MARKER', 'COLLABORATION_GATE_MARKER', 'COLLABORATION_ENV_MARKER', 'COLLABORATION_TOKEN_MARKER', 'COLLABORATION_SYMLINK_MARKER']) {
      const result = await tools.runTool('grepFiles', { pattern: marker })
      assert.equal(result.count, 0, `不应搜索敏感文件或仓外 symlink：${marker}`)
    }
    const secret = await tools.runTool('readFile', { path: 'model/model.json' })
    assert.equal(secret.ok, false, '文件读取工具也必须阻止敏感文件')
    const env = await tools.runTool('readFile', { path: '.env.production' })
    assert.equal(env.ok, false, '环境变量文件必须被阻止')
    const gate = await tools.runTool('readFile', { path: 'gate/config.json' })
    assert.equal(gate.ok, false, '桥接配置文件必须被阻止')
    try {
      const linkRead = await tools.runTool('readFile', { path: 'linked-outside/escape.mjs' })
      assert.equal(linkRead.ok, false, '文件读取不能通过仓内 symlink 读仓外文件')
    } catch { /* symlink creation may be unavailable in a restricted Windows runner */ }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
