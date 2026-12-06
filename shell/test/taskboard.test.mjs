/**
 * shell/test/taskboard.test.mjs —— 识海任务卡系统钉（M2.5/M3）：
 *   建卡/CAS 乐观锁/状态机流转/blockedBy 依赖闸/原子持久化/字段截断。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { createTaskboard } from '../taskboard.mjs'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'shihai-tasks-'))
  const tb = createTaskboard({ shellDir: dir, log: () => {} })
  return { tb, dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

test('任务卡：建卡 → 列表 → 字段完整（CAS revision 1 起）', async () => {
  const f = fixture()
  try {
    const t = f.tb.create({ subject: 'Watchdog 增强', description: '重启风暴熔断 + 内存阈值', acceptance: 'supervisor.test 新增两钉全绿', scopePaths: ['shell/supervisor.mjs'], forbidden: ['不许动 prod'], owner: '维护者' })
    assert.equal(t.id, 'task-1')
    assert.equal(t.revision, 1)
    assert.equal(t.status, 'pending')
    assert.equal(t.owner, '维护者')
    const list = f.tb.list()
    assert.equal(list.length, 1)
    assert.equal(list[0].scopePaths[0], 'shell/supervisor.mjs')
  } finally { f.cleanup() }
})

test('任务卡：CAS 乐观锁——过期 revision 被拒（TASK_STALE）', async () => {
  const f = fixture()
  try {
    const t = f.tb.create({ subject: 'A' })
    const fresh = f.tb.update({ id: t.id, expectedRevision: 1, action: 'edit', patch: { subject: 'A2' } })
    assert.equal(fresh.revision, 2)
    assert.throws(() => f.tb.update({ id: t.id, expectedRevision: 1, action: 'edit', patch: { subject: 'A3' } }), (e) => e.code === 'TASK_STALE')
  } finally { f.cleanup() }
})

test('任务卡：状态机流转（pending→in_progress→done；reopen 回 pending）', async () => {
  const f = fixture()
  try {
    const t = f.tb.create({ subject: 'B' })
    const claimed = f.tb.update({ id: t.id, expectedRevision: 1, action: 'claim', owner: 'amikar' })
    assert.equal(claimed.status, 'in_progress')
    assert.equal(claimed.owner, 'amikar')
    assert.throws(() => f.tb.update({ id: t.id, expectedRevision: 2, action: 'cancel' }), /状态不匹配/) // in_progress 不能直接 cancel
    const done = f.tb.update({ id: t.id, expectedRevision: 2, action: 'done' })
    assert.equal(done.status, 'done')
    const reopened = f.tb.update({ id: t.id, expectedRevision: 3, action: 'reopen' })
    assert.equal(reopened.status, 'pending')
  } finally { f.cleanup() }
})

test('任务卡：blockedBy 依赖闸——依赖未完成不可认领，全 done 放行', async () => {
  const f = fixture()
  try {
    const dep = f.tb.create({ subject: '前置任务' })
    const main = f.tb.create({ subject: '主任务', blockedBy: [dep.id] })
    assert.throws(() => f.tb.update({ id: main.id, expectedRevision: 1, action: 'claim' }), /依赖未完成/)
    f.tb.update({ id: dep.id, expectedRevision: 1, action: 'claim', owner: 'amikar' })
    f.tb.update({ id: dep.id, expectedRevision: 2, action: 'done' })
    const claimed = f.tb.update({ id: main.id, expectedRevision: 1, action: 'claim', owner: '维护者' })
    assert.equal(claimed.status, 'in_progress')
  } finally { f.cleanup() }
})

test('任务卡：原子持久化——tasks.json 落盘且跨实例可见（重启不丢）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shihai-tasks-'))
  try {
    const tb1 = createTaskboard({ shellDir: dir, log: () => {} })
    tb1.create({ subject: '持久化验证' })
    const tb2 = createTaskboard({ shellDir: dir, log: () => {} }) // 新实例（模拟重启）
    const list = tb2.list()
    assert.equal(list.length, 1)
    assert.equal(list[0].subject, '持久化验证')
    const raw = JSON.parse(readFileSync(join(dir, 'tasks.json'), 'utf8'))
    assert.equal(raw.v, 1)
    assert.ok(raw.nextId >= 2)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('任务卡：subject 缺 → 拒（目标是最小可执行单元第一要素）', async () => {
  const f = fixture()
  try {
    assert.throws(() => f.tb.create({}), /subject 缺/)
    assert.equal(f.tb.list().length, 0)
  } finally { f.cleanup() }
})

test('任务卡：中文 subject 全链保真（UTF-8 语义——PS5.1 Invoke-RestMethod 客户端曾按 Latin-1 发送致 ??? 实案）', async () => {
  const f = fixture()
  try {
    const t = f.tb.create({ subject: '连接器可插拔（M2.5 第三件）', description: '飞书/TG 适配器骨架——手机端审批卡片与汇报。' })
    assert.equal(t.subject, '连接器可插拔（M2.5 第三件）')
    const list = f.tb.list()
    assert.equal(list[0].description.includes('飞书/TG'), true)
  } finally { f.cleanup() }
})

test('任务卡：remove 真删（列表移除 + 文件落盘）+ 不存在的 id 报错', async () => {
  const f = fixture()
  try {
    const t = f.tb.create({ subject: '待删除的卡' })
    assert.equal(f.tb.list().length, 1)
    const removed = f.tb.remove(t.id)
    assert.equal(removed.id, t.id)
    assert.equal(f.tb.list().length, 0)
    assert.throws(() => f.tb.remove(t.id), /任务卡不在/)
    const raw = JSON.parse(readFileSync(join(f.dir, 'tasks.json'), 'utf8'))
    assert.equal(raw.tasks.length, 0)
  } finally { f.cleanup() }
})

test('M-C-4 报告回卡：done 附报告（execution.report 落卡 + revision 推进）', async () => {
  const f = fixture()
  try {
    const t = f.tb.create({ subject: '带报告的活' })
    const claimed = f.tb.update({ id: t.id, expectedRevision: 1, action: 'claim', owner: 'amikar' })
    const done = f.tb.update({ id: t.id, expectedRevision: 2, action: 'done', report: '跑完了：测试全绿，改动 3 文件。' })
    assert.equal(done.status, 'done')
    assert.equal(done.execution.report, '跑完了：测试全绿，改动 3 文件。')
    assert.ok(done.execution.finishedAt, '完成时刻落档')
    const list = f.tb.list()
    assert.equal(list[0].execution.report.includes('全绿'), true, '报告随卡持久化')
  } finally { f.cleanup() }
})

test('M-C-3 证据门禁：evidence 卡无报告拒 done / 报告带 [证据:路径] 自动算 SHA-256 / 缺文件驳回', async () => {
  const f = fixture()
  try {
    const tb = createTaskboard({ shellDir: f.dir, log: () => {} })
    const evFile = join(f.dir, 'evidence.txt')
    writeFileSync(evFile, '这是证据文件的内容', 'utf8')
    const t = tb.create({ subject: '要证据的活', evidence: true })
    tb.update({ id: t.id, expectedRevision: 1, action: 'claim', owner: 'amikar' })
    // ① 无报告 → EVIDENCE_REQUIRED
    assert.throws(() => tb.update({ id: t.id, expectedRevision: 2, action: 'done' }), (e) => e.code === 'EVIDENCE_REQUIRED')
    // ② 报告带 [证据: 存在的文件] → SHA-256 自动算附卡
    const done = tb.update({ id: t.id, expectedRevision: 2, action: 'done', report: `干完了。结论：通过。\n[证据: ${evFile}]` })
    assert.equal(done.status, 'done')
    assert.equal(done.execution.evidence.length, 1)
    assert.equal(done.execution.evidence[0].path, evFile)
    assert.equal(done.execution.evidence[0].sha256, createHash('sha256').update(readFileSync(evFile)).digest('hex'), 'SHA-256 与文件实算一致')
    // ③ 缺文件驳回（EVIDENCE_MISSING）
    const t2 = tb.create({ subject: '证据缺文件的卡', evidence: true })
    tb.update({ id: t2.id, expectedRevision: 1, action: 'claim', owner: 'amikar' })
    assert.throws(() => tb.update({ id: t2.id, expectedRevision: 2, action: 'done', report: '[证据: 不存在的文件.txt]' }), (e) => e.code === 'EVIDENCE_MISSING')
    // ④ 非证据卡不受限（查账/汇报类不误伤）
    const t3 = tb.create({ subject: '普通卡' })
    tb.update({ id: t3.id, expectedRevision: 1, action: 'claim', owner: 'amikar' })
    const d3 = tb.update({ id: t3.id, expectedRevision: 2, action: 'done' })
    assert.equal(d3.status, 'done', '非证据卡无报告也放行（不误伤日常）')
  } finally { f.cleanup() }
})
