import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeMessageLog } from '../index.js'

// ============================================================================
// 2026-12-25（r_riakjftdjehc 群消息册按天归档）：裁头不再丢旧行——溢出部分按消息
// 自身 at 的日期滚到 archive/<册名>-<YYYY-MM-DD>.jsonl；活跃册仍是原名原形状、只留
// 最近 maxLines 行（读它的工具不用改）；归档写不动就整批不裁（不丢历史）。
// ============================================================================

const localDay = (ms) => {
  const d = new Date(ms)
  const p2 = (x) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
}

function rowsFor(day, n, base) {
  const d = new Date(`${day}T12:00:00`) // 本地正午，避开时区跨日
  const out = []
  for (let i = 0; i < n; i++) {
    out.push({ at: d.getTime() + i * 1000, chatType: 'group', groupId: '222222222', userId: '20001', nickname: '群友甲', text: `第${i + 1}句-${base}`, mid: `${base}-${i + 1}` })
  }
  return out
}

test('消息册按天归档：溢出旧行进 archive/<册名>-<日期>.jsonl，活跃册只留最近 maxLines 行，全量不丢', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-msglog-archive-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const log = makeMessageLog(dir, 5)
  const all = [...rowsFor('2026-12-23', 3, 'd23'), ...rowsFor('2026-12-24', 4, 'd24'), ...rowsFor('2026-12-25', 4, 'd25')]
  for (const r of all) log.note(r)
  const active = join(dir, 'messages-group-222222222.jsonl')
  log.trim(active)

  const kept = readFileSync(active, 'utf8').split('\n').filter(Boolean)
  assert.equal(kept.length, 5, '活跃册只留最近 5 行')
  assert.equal(JSON.parse(kept[0]).mid, 'd24-4', '留下的是最新 5 行（12-24 最后 1 条 + 12-25 的 4 条）')
  assert.equal(JSON.parse(kept[4]).mid, 'd25-4')

  const arch = join(dir, 'archive')
  const files = readdirSync(arch).sort()
  assert.deepEqual(files, [
    'messages-group-222222222-2026-12-23.jsonl',
    'messages-group-222222222-2026-12-24.jsonl',
  ])
  const readArch = (f) => readFileSync(join(arch, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  assert.deepEqual(readArch(files[0]).map((r) => r.mid), ['d23-1', 'd23-2', 'd23-3'])
  assert.deepEqual(readArch(files[1]).map((r) => r.mid), ['d24-1', 'd24-2', 'd24-3'], '12-24 溢出的前 3 行进 12-24 归档（d24-4 留在活跃册）')

  // 全量守恒：活跃 + 归档 = 原来 11 条，顺序/原文不变
  const total = kept.length + files.reduce((n, f) => n + readArch(f).length, 0)
  assert.equal(total, all.length, '一条不丢')
  const archivedText = readArch(files[0])[0].text
  assert.equal(archivedText, '第1句-d23', '原文照留（不重写字段）')

  // 再裁一次不重复归档
  log.trim(active)
  assert.equal(readdirSync(arch).length, 2)
  assert.equal(readArch(files[0]).length, 3, '没溢出就不动归档')
})

test('消息册归档：note 写到第 100 条自动裁 + 归档（活跃册封顶，历史全在归档）', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-msglog-auto-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const log = makeMessageLog(dir, 10)
  for (let i = 0; i < 105; i++) {
    log.note({ at: 1798500000000 + i * 1000, chatType: 'group', groupId: '222222222', userId: '20001', nickname: '群友甲', text: `t${i}`, mid: `m-${i}` })
  }
  const active = join(dir, 'messages-group-222222222.jsonl')
  const kept = readFileSync(active, 'utf8').split('\n').filter(Boolean)
  // 第 100 条写下时触发 trim（裁到 10 行），之后的 101–105 条再添 5 行 → 15 行
  assert.equal(kept.length, 15, '第 100 条触发裁→10 行，再添 5 条 → 15 行')
  assert.equal(JSON.parse(kept[0]).mid, 'm-90', '活跃册从第 91 条起')
  assert.equal(JSON.parse(kept[14]).mid, 'm-104')
  const archDir = join(dir, 'archive')
  const files = readdirSync(archDir)
  assert.equal(files.length, 1, '同一天的溢出归档进同一个按日文件')
  const archived = readFileSync(join(archDir, files[0]), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  assert.equal(archived.length, 90, '前 90 条都在归档里')
  assert.equal(archived[0].mid, 'm-0')
  assert.equal(archived[89].mid, 'm-89')
  assert.ok(existsSync(join(archDir, files[0])))
})
