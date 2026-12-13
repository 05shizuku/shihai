/**
 * shell/test/sessions.test.mjs —— 会话账协议钉（R6 批 A，§0.9）：
 * append-only / 崩溃收尾 / 坏行隔离大声告警 / BOM 剥离 / L60 判据 / 折叠遮蔽不删除 / usage / spill。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createSessions, sidFor } from '../sessions.mjs'
import { tempHome, cleanup } from './helpers.mjs'

function makeSessions(home) {
  const logs = []
  const errors = []
  const s = createSessions({
    shellDir: join(home, 'shihai-shell'),
    log: (m) => logs.push(m),
    error: (m) => errors.push(m),
  })
  return { s, logs, errors }
}

test('sidFor：channel-scene 合成 + 文件名安全集 + 不合法拒收', () => {
  assert.equal(sidFor({ channel: 'qq', scene: 'private:u123' }), 'qq-private-u123')
  // R13-E1（工程审查包 A1）：非安全字符 → 下划线 + 16hex 消歧后缀——清洗丢信息的身份
  // 必须与其它同清洗名身份分得开（真 id 判定在账本侧，sid 只是册名；无损族零变化）。
  assert.match(sidFor({ channel: 'qq', scene: 'group:群A' }), /^qq-group-_A-[0-9a-f]{16}$/, '非安全字符 → 下划线化原名保留 + 16hex 消歧后缀（有损族）')
  assert.equal(sidFor({ channel: 'web', scene: 'solo' }), 'web-solo')
  assert.throws(() => sidFor({ channel: '', scene: '' }), /sid 不合法/)
})

test('文件不存在 = 合法首次启动（L60 判据）；append-only：行只加不改、落盘即读回', () => {
  const { home } = tempHome()
  try {
    const { s } = makeSessions(home)
    const sid = 'web-solo'
    const a = s.append(sid, { kind: 'user', text: '早' })
    const b = s.append(sid, { kind: 'assistant', text: '早。' })
    assert.ok(a.at && b.at >= a.at)
    const file = join(home, 'shihai-shell', 'sessions', `${sid}.jsonl`)
    assert.ok(existsSync(file))
    const raw = readFileSync(file, 'utf8')
    assert.match(raw, /"kind":"user"/)
    assert.match(raw, /"kind":"assistant"/)
    assert.equal(raw.split('\n').filter(Boolean).length, 2, '一行一条')
    // 重开 = 读回同一本账（append-only 续写）
    const { s: s2 } = makeSessions(home)
    const h = s2.open(sid)
    assert.equal(h.rows.length, 2)
    s2.append(sid, { kind: 'user', text: '第三行' })
    assert.equal(s2.open(sid).rows.length, 3)
  } finally {
    cleanup(home)
  }
})

test('崩溃收尾钉：账尾停在 user/tool → open 补 interrupted_turn 行（只补一次）', () => {
  const { home } = tempHome()
  try {
    const { s } = makeSessions(home)
    const sid = 'web-solo'
    s.append(sid, { kind: 'user', text: '在吗' })
    s.append(sid, { kind: 'assistant', text: '在。' })
    s.append(sid, { kind: 'user', text: '帮我看下——' }) // 回合中途死
    s.append(sid, { kind: 'tool', name: 'remember', toolCallId: 't1', args: {}, receipt: { ok: true, id: 'r_1', note: '' } })
    const { s: s2, logs } = makeSessions(home)
    const h = s2.open(sid)
    const last = h.rows[h.rows.length - 1]
    assert.equal(last.kind, 'system')
    assert.equal(last.sub, 'interrupted_turn', '不假装没发生（dsh-agent-loop interruptedTurnClosers 同款）')
    assert.ok(logs.some((l) => l.includes('崩溃收尾')))
    // 再开：不再补（收尾行是 system，账尾不再是 user/tool）
    const { s: s3 } = makeSessions(home)
    const h3 = s3.open(sid)
    assert.equal(h3.rows[h3.rows.length - 1].sub, 'interrupted_turn')
    assert.equal(h3.rows.filter((r) => r.sub === 'interrupted_turn').length, 1)
  } finally {
    cleanup(home)
  }
})

test('坏行隔离钉：解析不了的行搬 .bad + 双向出声，好行照读（残行 = 中断回合 → 收尾行补上）', () => {
  const { home } = tempHome()
  try {
    const { s, errors, logs } = makeSessions(home)
    const sid = 'web-solo'
    s.append(sid, { kind: 'user', text: '好行' })
    const file = join(home, 'shihai-shell', 'sessions', `${sid}.jsonl`)
    appendFileSync(file, '{"kind":"user","tex\n', 'utf8') // 写一半断电的残行
    const t2 = makeSessions(home)
    const h = t2.s.open(sid)
    assert.equal(h.rows[0].text, '好行', '好行照读')
    assert.equal(h.badOnLoad, 1, '坏行计数出声')
    assert.ok(existsSync(`${file}.bad`), '坏行进隔离档')
    const bad = JSON.parse(readFileSync(`${file}.bad`, 'utf8'))
    assert.ok(bad.quarantined[0].includes('{"kind":"user"'))
    assert.ok(t2.errors.some((m) => m.includes('坏行隔离')), '大声告警（console 面）')
    assert.ok(t2.logs.some((m) => m.includes('坏行隔离')), '大声告警（log 面）')
    // 残行被隔离后账尾停在 user = 中断回合 → 收尾行补上（不假装没发生）
    assert.equal(h.rows[h.rows.length - 1].sub, 'interrupted_turn')
  } finally {
    cleanup(home)
  }
})

test('BOM 钉：记事本存过一次的账照读（R1A-12 家族）', () => {
  const { home } = tempHome()
  try {
    mkdirSync(join(home, 'shihai-shell', 'sessions'), { recursive: true })
    const file = join(home, 'shihai-shell', 'sessions', 'web-solo.jsonl')
    writeFileSync(file, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{"at":1,"kind":"assistant","text":"BOM 行"}\n', 'utf8')]))
    const { s } = makeSessions(home)
    const h = s.open('web-solo')
    assert.equal(h.rows.length, 1)
    assert.equal(h.rows[0].text, 'BOM 行')
  } finally {
    cleanup(home)
  }
})

test('L60 判据：文件在但读不出 = 事故必须响（throw，不吞成空账）', async () => {
  const { home } = tempHome()
  try {
    const { s } = makeSessions(home)
    const sid = 'locked-sid'
    s.append(sid, { kind: 'user', text: 'x' })
    const file = join(home, 'shihai-shell', 'sessions', `${sid}.jsonl`)
    // Windows 上 chmod 拦不住读——用「同路径换成目录」制造 readFileSync 必炸的现场（EISDIR），
    // 语义等价：路径在、读不出 = 事故（〇-B L60）。fresh 实例绕开 open_ 内存缓存。
    rmSync(file, { force: true })
    mkdirSync(file)
    const { s: s2 } = makeSessions(home)
    assert.throws(() => s2.open(sid), /文件在但读不出是事故/, '〇-B L60：读不出必须响')
  } finally {
    cleanup(home)
  }
})

test('折叠遮蔽不删除：coversAt 前缀被遮，保尾窗可见；原行都在账上', () => {
  const { home } = tempHome()
  try {
    const { s } = makeSessions(home)
    const sid = 'web-solo'
    for (let i = 0; i < 10; i++) s.append(sid, { kind: 'user', text: `第${i}句` })
    const h0 = s.open(sid)
    const coveredLast = h0.rows[5] // 折到第 6 句（含），保尾 4 句（第 6..9 句，0 起）
    const fold = s.markFold(sid, { summary: '前六句在聊数数', coversAt: coveredLast.at, keepTail: 4 })
    assert.equal(fold.sub, 'compaction')
    const { rows, fold: f } = s.deriveRows(sid)
    assert.equal(f.summary, '前六句在聊数数')
    assert.equal(rows.length, 4, '可见 = 保尾窗内的行')
    assert.equal(rows[0].text, '第6句')
    // 不删除：账上 11 行原样
    const h = s.open(sid)
    assert.equal(h.rows.length, 11)
    assert.ok(h.rows.some((r) => r.text === '第0句'), '原行永远在账上（隐藏不删）')
    // 折叠后追加的新行照常可见
    s.append(sid, { kind: 'user', text: '折叠后的新话' })
    const { rows: rows2 } = s.deriveRows(sid)
    assert.equal(rows2[rows2.length - 1].text, '折叠后的新话')
    assert.equal(rows2.length, 5)
  } finally {
    cleanup(home)
  }
})

test('usage 与 spill：usage.jsonl 一行一账；spill 全文落证返回指针', () => {
  const { home, shellDir } = tempHome()
  try {
    const { s } = makeSessions(home)
    s.appendUsage({ sid: 'web-solo', channel: 'mock', model: 'm', estTok: 12, water: 0.1, usageIn: 10, usageOut: 2, latencyMs: 5, note: 'round=0' })
    const raw = readFileSync(join(shellDir, 'usage.jsonl'), 'utf8')
    const row = JSON.parse(raw.trim().split('\n').pop())
    assert.equal(row.usageIn, 10)
    assert.ok(Number.isFinite(row.water), '水位字段进账（§七风险 2 观测口径）')
    const p = s.spill('A'.repeat(40))
    assert.match(p, /^spill\/[0-9a-f]{16}\.txt$/)
    assert.equal(readFileSync(join(shellDir, p), 'utf8').length, 40, '全文留证')
  } finally {
    cleanup(home)
  }
})


test('同毫秒边界钉（外部评审 P0·R11 批 F 修复）：连续 append 的 at 单调递增，fold 保尾窗不再被同毫秒吞行', () => {
  const { home } = tempHome()
  try {
    const { s } = makeSessions(home)
    const sid = 'web-solo'
    // 10 连 append（快机器上曾同毫秒——at 现在单调递增，构造上不可能碰撞）
    for (let i = 0; i < 10; i++) s.append(sid, { kind: 'user', text: `第${i}句` })
    const h0 = s.open(sid)
    // 断言单调：任意相邻行 at 严格递增
    for (let i = 1; i < h0.rows.length; i++) {
      assert.ok(Number(h0.rows[i].at) > Number(h0.rows[i - 1].at), `行 ${i} 的 at 非严格递增（同毫秒碰撞复活）`)
    }
    const coveredLast = h0.rows[5]
    s.markFold(sid, { summary: '前六句', coversAt: coveredLast.at, keepTail: 4 })
    const { rows } = s.deriveRows(sid)
    assert.equal(rows.length, 4, `保尾窗应 4 条（评审环境曾只显 3 条）——实际 ${rows.length}`)
    assert.equal(rows[0].text, '第6句', '保尾窗首行=第6句（不被同毫秒吞）')
  } finally {
    cleanup(home)
  }
})
