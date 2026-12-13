/**
 * shell/test/session-identity.test.mjs —— 会话身份契约钉（R13-E1，2026-12-13，工程审查包 A1/A3）：
 *
 * 审查包结论：清洗式 sidFor 非单射（非法字符→'_'、':'→'-'、超 120 截断都可能让不同
 * (channel,scene) 落同一册）——跨会话历史混合风险。修复采用「损毁检测+消歧后缀」：
 *   · 无损输入（ASCII 值域冻结族）：sid 逐字节不变——现有生产册零迁移、旧断言全保；
 *   · 有损输入（清洗丢信息）：尾部追 16hex 消歧后缀（sha256(channel+NUL+scene)）——
 *     同一清洗名下不同原始身份必有不同 sid（碰撞根治）。
 * 已知残余（现实域构造性不可达）与四条无损判定的理由见 sessions.mjs sidFor 头注。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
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

/** 旧算法（R13-E1 前的行为）——对照钉：无损族必须逐字节等于它。 */
function legacySidFor({ channel, scene }) {
  const raw = `${String(channel ?? '')}-${String(scene ?? '').replace(/:/g, '-')}`
  return raw.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120)
}

test('无损族零变化钉：ASCII 值域冻结身份的 sid 与旧算法逐字节一致（生产册零迁移）', () => {
  const identities = [
    { channel: 'qq', scene: 'private:u123' },
    { channel: 'qq', scene: 'private:10001' },
    { channel: 'qq', scene: 'group:123456' },
    { channel: 'web', scene: 'private:companion' },
    { channel: 'web', scene: 'solo' },
    { channel: 'web-r9d1', scene: 'private:companion' },
    { channel: 'web-my_book.2', scene: 'private:companion' },
  ]
  for (const id of identities) {
    assert.equal(sidFor(id), legacySidFor(id), `无损身份必须零变化：${JSON.stringify(id)}`)
  }
})

test('消歧钉：中文册名清洗同名但原始身份不同 → sid 必不同（R13-E1 根治 A1 可达碰撞）', () => {
  const a = sidFor({ channel: 'web-日记', scene: 'private:companion' })
  const b = sidFor({ channel: 'web-哲学', scene: 'private:companion' })
  // 两者清洗后都是 web-__-private-companion（旧算法会碰撞成同一册）
  assert.equal(legacySidFor({ channel: 'web-日记', scene: 'private:companion' }), 'web-__-private-companion')
  assert.equal(legacySidFor({ channel: 'web-哲学', scene: 'private:companion' }), 'web-__-private-companion')
  assert.notEqual(a, b, '同一清洗名下不同身份必须不同 sid')
  assert.match(a, /^web-__-private-companion-[0-9a-f]{16}$/)
  assert.match(b, /^web-__-private-companion-[0-9a-f]{16}$/)
})

test('消歧钉：`:` 歧义——scene 两个 `:`（非冻结形态）与一个 `:` 的近亲身份分得开', () => {
  const one = sidFor({ channel: 'qq', scene: 'private:a-b' })
  const two = sidFor({ channel: 'qq', scene: 'private:a:b' })
  assert.match(one, /^qq-private-a-b$/, '单 `:`（前缀形态）= 无损族，零变化')
  assert.match(two, /^qq-private-a-b-[0-9a-f]{16}$/, '双 `:` 超出冻结值域 → 消歧，不与单 `:` 撞')
})

test('消歧钉：超长截断——两个 >120 字符的 scene 截断同名但 sid 必不同', () => {
  const s1 = 'x'.repeat(120) + 'a'
  const s2 = 'x'.repeat(120) + 'b'
  assert.equal(legacySidFor({ channel: 'qq', scene: s1 }), legacySidFor({ channel: 'qq', scene: s2 }), '旧算法确实碰撞（审查包反例）')
  assert.notEqual(sidFor({ channel: 'qq', scene: s1 }), sidFor({ channel: 'qq', scene: s2 }), 'R13-E1 后分得开')
  for (const s of [s1, s2]) {
    assert.ok(sidFor({ channel: 'qq', scene: s }).length <= 120, `消歧后仍守 120 文件名长度上限：${sidFor({ channel: 'qq', scene: s }).length}`)
  }
})

test('消歧钉：channel 带 `:`（结构分隔符越界）→ 消歧，不与 scene 侧拼法撞', () => {
  const a = sidFor({ channel: 'a:b', scene: 'c' })
  const b = sidFor({ channel: 'a', scene: 'b:c' })
  assert.notEqual(a, b)
  assert.match(a, /-[0-9a-f]{16}$/)
  assert.match(b, /-[0-9a-f]{16}$/)
})

test('拒收不变钉：全空身份照旧 throw（宁拒不带病）', () => {
  assert.throws(() => sidFor({ channel: '', scene: '' }), /sid 不合法/)
})

test('hasEventId 钉：原始账命中/未入账/空 id 三态分清（R13-E1 A2）', () => {
  const { home } = tempHome()
  try {
    const { s } = makeSessions(home)
    const sid = 'web-solo'
    s.append(sid, { kind: 'user', text: '第一句', event: { id: 'evt-1' } })
    s.append(sid, { kind: 'assistant', text: '应了' })
    assert.equal(s.hasEventId(sid, 'evt-1'), true, '在账')
    assert.equal(s.hasEventId(sid, 'evt-2'), false, '不在账')
    assert.equal(s.hasEventId(sid, ''), false, '空 id 不判重（事件校验层另有闸）')
    assert.equal(s.hasEventId(sid, null), false)
  } finally {
    cleanup(home)
  }
})

test('hasEventId 压缩钉：折叠遮蔽后投影看不见的 user 行，原始账照样命中（A2 主病灶）', () => {
  const { home } = tempHome()
  try {
    const { s } = makeSessions(home)
    const sid = 'web-solo'
    s.append(sid, { kind: 'user', text: '被压缩前的老话', event: { id: 'evt-old' } })
    for (let i = 0; i < 10; i++) s.append(sid, { kind: 'user', text: ` filler ${i}` })
    const h0 = s.open(sid)
    s.markFold(sid, { summary: '前面的都折了', coversAt: h0.rows[h0.rows.length - 1].at, keepTail: 0 })
    // 投影：旧 user 行已被遮（fold coversAt 之后无行）
    const { rows } = s.deriveRows(sid)
    assert.equal(rows.some((r) => r.kind === 'user' && r.event?.id === 'evt-old'), false, '投影确实看不见（复现 A2 现场）')
    // 原始账：照样命中
    assert.equal(s.hasEventId(sid, 'evt-old'), true, '压缩后重投必须判重（遮蔽不删除，append-only 是幂等真源）')
  } finally {
    cleanup(home)
  }
})

test('hasEventId 重启钉：新实例从磁盘恢复后照样命中（幂等不靠内存 Map）', () => {
  const { home } = tempHome()
  try {
    const sid = 'web-solo'
    {
      const { s } = makeSessions(home)
      s.append(sid, { kind: 'user', text: '重启前落账', event: { id: 'evt-crash' } })
    }
    {
      const { s: s2 } = makeSessions(home)
      assert.equal(s2.hasEventId(sid, 'evt-crash'), true, '重启后从盘恢复判重（审查包 A2 验收第 3 条）')
    }
  } finally {
    cleanup(home)
  }
})

test('hasEventId 与 sidFor 消歧联动：中文册的 event 照样判重', () => {
  const { home } = tempHome()
  try {
    const { s } = makeSessions(home)
    const sid = sidFor({ channel: 'web-日记', scene: 'private:companion' })
    s.append(sid, { kind: 'user', text: '中文册的第一句', event: { id: 'evt-diary-1' } })
    assert.equal(s.hasEventId(sid, 'evt-diary-1'), true)
    assert.ok(existsSync(join(home, 'shihai-shell', 'sessions', `${sid}.jsonl`)), '消歧 sid 照常落盘成册')
  } finally {
    cleanup(home)
  }
})
