// 原子写耐久形状钉（批 D5）：fsync 版落盘即完整、无残骸
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { atomicWriteJson, isUnder, normPath } from '../lib/store.js'

test('atomicWriteJson：落盘即完整、二次写覆盖、无 tmp 残骸（批 D5）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reach-atomic-'))
  try {
    const f = join(dir, 'state.json')
    atomicWriteJson(f, { hello: '识海' })
    assert.equal(JSON.parse(readFileSync(f, 'utf8')).hello, '识海', '写成即完整')
    atomicWriteJson(f, { hello: 'again' })
    assert.equal(JSON.parse(readFileSync(f, 'utf8')).hello, 'again', '二次写覆盖')
    const residue = readdirSync(dir).filter((x) => x.endsWith('.tmp'))
    assert.equal(residue.length, 0, `无 tmp 残骸（${residue.join('、')}）`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})


// R1 钉（2026-11-29 · F1 止血批）：normPath 先 resolve 再比对（R1C-07）——
// `..`/相对段此前原样存活，isUnder 的前缀比对可被 `<root>\..\..` 骗过（denyRoots/targetRoot 隔离失效）。
test('R1 钉（R1C-07）：normPath 折叠 .. 与相对段；isUnder 认穿不出隔离墙', () => {
  const root = 'E:\\r1pin\\reach'
  const sneaky = 'E:\\r1pin\\reach\\..\\..\\elsewhere'
  assert.equal(isUnder(sneaky, root), false, '`..` 逃逸不再骗过隔离')
  assert.equal(isUnder('E:\\r1pin\\reach\\sub\\file.txt', root), true, '正常子路径仍在墙内')
  assert.ok(normPath('E:\\r1pin\\reach\\..\\reach\\x').endsWith('r1pin/reach/x'), 'resolve 折叠 ..')
  assert.equal(isUnder('E:\\r1pin\\reach', root), true, '墙本身算在内（口径不变）')
})
