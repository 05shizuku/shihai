/**
 * test/obsession.test.mjs —— 五期 · 执念（读侧派生）钉组。
 * 1. 准入：open/status=open 的老账算；新的/轻的/resolved/封存/private/self 不算
 * 2. 排序：weight × (1 + 天数/30)，又重又久的最靠前
 * 3. 渲染：空段 ''、限条数、溢出数个数、段文案「还挂着 N 天」
 * 4. 状态读侧：currentObsessionSection 同源、开关关掉为空
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createBook } from '../../core/protocol/book.js'
import { createStatusCommands } from '../commands/status.mjs'
import {
  OBSESSION_MIN_WEIGHT,
  activeObsessions,
  isOpenMatter,
  obsessionAgeDays,
  obsessionStrength,
  renderObsessionSection,
} from '../lib/obsession.js'

const T0 = new Date(2026, 11, 25, 12, 0, 0).getTime()
const DAY = 24 * 60 * 60 * 1000
const node = (id, extra = {}) => ({
  id,
  kind: 'fact',
  at: T0 - 30 * DAY,
  weight: 0.6,
  changes: '想过',
  text: `旧事 ${id}`,
  refs: [],
  ...extra,
})

const STUB_CFG = (extra = {}) => () => ({ enabled: true, recallAudience: 'off', ...extra })

function statusFor(book, cfg = STUB_CFG()) {
  const noop = () => {}
  return createStatusCommands({
    book,
    log: noop,
    cfg,
    now: () => T0,
    pulls: {
      pullFast: noop,
      pullIntent: noop,
      pullEmotion: noop,
      fastAllEvents: () => [],
      intentAllEvents: () => [],
      fastSourcePath: () => '',
      intentSourcePaths: () => [],
      weighedEmotionIds: () => new Set(),
    },
    ledger: {
      activationScorer: () => () => 0,
      currentAudience: () => 'solo',
      echoStats: () => ({}),
      echoCounts: () => new Map(),
      intentEventAudience: () => 'solo',
    },
    emo: {
      emotionStateRaw: () => ({ lines: [], dominant: '', label: '', level: 0, levels: {}, coefficients: {}, lastAt: 0 }),
    },
    identity: { name: 'dsh-remember', version: '0.0.0', dataDir: book.dataDir },
    editable: {},
    env: { wakeSnapshot: () => ({}), listWorkspaces: () => [] },
  })
}

test('准入：open 老账算；新的/轻的/resolved/封存/private/self 不算', () => {
  const nodes = [
    node('r_open', { kind: 'open' }),
    node('r_status', { kind: 'fact', status: 'open' }),
    node('r_new', { kind: 'open', at: T0 - 2 * DAY }),
    node('r_light', { kind: 'open', weight: OBSESSION_MIN_WEIGHT - 0.05 }),
    node('r_resolved', { kind: 'open', status: 'resolved' }),
    node('r_sealed', { kind: 'open', sealed: true }),
    node('r_private', { kind: 'open', private: true }),
    node('r_self', { kind: 'self', status: 'open', slot: 'identity' }),
    node('r_fact', { kind: 'fact' }),
  ]
  const ids = activeObsessions(nodes, T0).map((n) => n.id).sort()
  assert.deepEqual(ids, ['r_open', 'r_status'])
  assert.equal(isOpenMatter(node('x'), T0), false, '普通 fact 没标 open 不算')
  assert.equal(isOpenMatter(nodes[0], T0), true)
})

test('排序：weight×(1+天数/30)——又重又久的最靠前，平手取更早', () => {
  const oldMid = node('r_old_mid', { kind: 'open', weight: 0.5, at: T0 - 60 * DAY }) // 0.5×3=1.5
  const newHeavy = node('r_new_heavy', { kind: 'open', weight: 0.9, at: T0 - 10 * DAY }) // 0.9×1.33=1.2
  const olderLight = node('r_older_light', { kind: 'open', weight: 0.5, at: T0 - 60 * DAY }) // 同分、同天
  const list = activeObsessions([newHeavy, olderLight, oldMid], T0).map((n) => n.id)
  assert.equal(list[0], 'r_old_mid')
  assert.equal(list[2], 'r_new_heavy')
  assert.ok(obsessionStrength(oldMid, T0) > obsessionStrength(newHeavy, T0))
  assert.equal(obsessionAgeDays(oldMid, T0), 60)
})

test('渲染：空段不占位；限条数并报溢出；文案是「还挂着 N 天」', () => {
  assert.equal(renderObsessionSection([], { now: T0 }), '')
  assert.equal(renderObsessionSection([node('r_new', { kind: 'open', at: T0 - DAY })], { now: T0 }), '')
  const a = node('r_a', { kind: 'open', weight: 0.9, at: T0 - 40 * DAY, text: '一直没问出口的那件事' })
  const b = node('r_b', { kind: 'open', weight: 0.8, at: T0 - 20 * DAY, text: '欠着的一顿饭' })
  const c = node('r_c', { kind: 'open', weight: 0.7, at: T0 - 10 * DAY, text: '搁着的计划' })
  const sec = renderObsessionSection([c, b, a], { now: T0, limit: 2 })
  assert.ok(sec.includes('【执念】'))
  assert.ok(sec.includes('还挂着 40 天'))
  assert.ok(sec.includes('一直没问出口的那件事'))
  assert.ok(!sec.includes('搁着的计划'), 'limit=2 时第三条不上段')
  assert.ok(sec.includes('还有 1 件还挂着'), '溢出只数个数')
  assert.equal(renderObsessionSection([a], { now: T0, limit: 0 }), '', 'limit=0 → 空段')
})

test('状态读侧：currentObsessionSection 与 lib 同源；开关/总闸关掉为空', () => {
  const dir = mkdtempSync(join(tmpdir(), 'obsession-'))
  try {
    const book = createBook({ dataDir: join(dir, 'book'), log: () => {}, dshHome: dir, bodyHome: '' })
    book.nodes = [
      node('r_open', { kind: 'open', at: T0 - 30 * DAY, text: '挂着的旧事' }),
      node('r_private', { kind: 'open', private: true, at: T0 - 30 * DAY, text: '藏起来的旧事' }),
    ]
    const status = statusFor(book)
    const sec = status.currentObsessionSection(T0)
    assert.ok(sec.includes('【执念】') && sec.includes('挂着的旧事'))
    assert.ok(!sec.includes('藏起来的旧事'), 'private 不上段')
    const off = statusFor(book, STUB_CFG({ obsessionEnabled: false }))
    assert.equal(off.currentObsessionSection(T0), '', '开关关掉 → 空段')
    const dis = statusFor(book, STUB_CFG({ enabled: false }))
    assert.equal(dis.currentObsessionSection(T0), '', '总闸关掉 → 空段')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
