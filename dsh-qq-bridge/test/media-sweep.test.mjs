import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sweepMedia } from '../lib/photos.js'

const mk = (dir, name, size, ageDays) => {
  const p = join(dir, name)
  writeFileSync(p, Buffer.alloc(size, 1))
  const t = Date.now() - ageDays * 86_400_000
  utimesSync(p, new Date(t), new Date(t))
}

test('时间闸：超龄文件删，新鲜保留；0=逃生门永不清理', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sweep-'))
  try {
    mk(dir, 'old.jpg', 100, 60)
    mk(dir, 'new.jpg', 100, 1)
    const r = sweepMedia(dir, { retentionDays: 45 })
    assert.equal(r.deleted, 1)
    assert.ok(!existsSync(join(dir, 'old.jpg')), '超龄删')
    assert.ok(existsSync(join(dir, 'new.jpg')), '新鲜留')
    const r2 = sweepMedia(dir, { retentionDays: 0 })
    assert.equal(r2.deleted, 0, '0=逃生门（永不清理）')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('体量闸：超上限从最老删到线下', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sweep-'))
  try {
    mk(dir, 'a.jpg', 600, 1)  // 最老 1 天
    mk(dir, 'b.jpg', 600, 2)  // 更老 2 天
    mk(dir, 'c.jpg', 100, 3)  // 最老但小
    const r = sweepMedia(dir, { retentionDays: 45, maxBytes: 1000 })
    // 总 1300 > 1000 → 最老优先：c(100, 3天) → b(600, 2天) → 总 600 ≤ 1000 停
    assert.ok(!existsSync(join(dir, 'c.jpg')), '最老的先删')
    assert.ok(!existsSync(join(dir, 'b.jpg')), '次老的再删')
    assert.ok(existsSync(join(dir, 'a.jpg')), '最新的留')
    assert.equal(r.deleted, 2)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})