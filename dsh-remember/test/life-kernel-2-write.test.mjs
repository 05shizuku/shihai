/**
 * life-kernel-2-write.test.mjs —— 生命内核二期「记忆红线因果链」写侧钉。
 *
 * 设计文档 life-kernel-design.md 二·3「多年前的子弹正中眉心」（写路径）：
 *   · status 字段：open=埋下的子弹还没完 / resolved=已闭环 / 不填=中性；
 *   · 写前翻旧：落账前翻旧本子，同一件事自动挂 refs（新条指旧条，旧账一字不动）。
 * 纯逻辑的钉在 relate.test.mjs；recall 链行为的钉在 life-kernel-2-recall.test.mjs。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { makeNode } from '../../core/memory.js'
import { createBook, loadEmotionIndex, loadFeelTracker } from '../../core/protocol/book.js'
import { createRememberCommands } from '../commands/remember.mjs'

const T0 = Date.parse('2026-12-19T02:00:00.000Z')

function nodeOf(id, text, extra = {}) {
  return {
    id,
    at: T0 - 600_000,
    lastAt: T0 - 600_000,
    text,
    kind: 'fact',
    weight: 0.8,
    changes: '',
    conflicts: '',
    willDo: '',
    known: '',
    tags: [],
    refs: [],
    touches: [],
    audience: 'any',
    happenedAt: 0,
    prev: '',
    prevSelf: '',
    anchor: false,
    anchorWhy: '',
    restoredAt: 0,
    replaces: [],
    contexts: [],
    hits: 0,
    answered: false,
    moodAt: null,
    sealed: false,
    sealUntil: 0,
    sealCond: '',
    faded: false,
    superseded: false,
    supersededBy: '',
    supersededAt: 0,
    transformed: false,
    transformedBy: '',
    transformedAt: 0,
    slot: '',
    context: '',
    ...extra,
  }
}

/** remember 命令 rig（verification.test.mjs 同款注入口 + 真账本，好查原话层） */
function rememberRig() {
  const dir = mkdtempSync(join(tmpdir(), 'lk2w-'))
  const bookDir = join(dir, 'book')
  mkdirSync(bookDir, { recursive: true })
  const book = createBook({
    dataDir: bookDir,
    log: () => {},
    dshHome: dir,
    bodyHome: join(dir, '.dsh-body'),
    rememberTag: 'dsh-remember',
    bodySourceTag: 'dsh-body',
  })
  loadFeelTracker(book)
  loadEmotionIndex(book)
  const logs = []
  const cmds = createRememberCommands({
    book,
    log: (s) => logs.push(String(s)),
    cfg: () => ({ enabled: true, maxTextLength: 2000 }),
    now: () => T0,
    ledger: { currentAudience: () => 'solo', originOfTurn: () => 'self' },
    emo: { emotionStateRaw: () => null },
  })
  return { dir, book, cmds, logs }
}

function readLines(file) {
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l))
}

/* ---------------- status 字段 ---------------- */

test('makeNode：status 白名单透传——open/resolved 上键，值域外/缺省不上键（加载保真）', () => {
  assert.equal(makeNode({ text: '同事的事翻篇了', status: 'resolved' }, T0).status, 'resolved')
  assert.equal(makeNode({ text: '埋个子弹', status: 'open' }, T0).status, 'open')
  assert.ok(!('status' in makeNode({ text: '状态写错的', status: '乱写的' }, T0)), '值域外不上键（旧行为零变化）')
  assert.ok(!('status' in makeNode({ text: '不标状态' }, T0)), '缺省 = 中性')
})

test('remember：status=resolved 落节点与原话层（写时参数照 anchor/tags 镜像）', () => {
  const { book, cmds } = rememberRig()
  const out = cmds.remember({ text: '那个同事被开除了，这事翻篇了', status: 'resolved' }, { cwd: 'D:\\w', sessionId: 's1' })
  assert.equal(out.ok, true, out.note)
  const node = book.nodes.find((n) => n.id === out.id)
  assert.equal(node.status, 'resolved', '节点盖章')
  const row = readLines(book.files.lines).find((r) => r.id === node.id)
  assert.equal(row.status, 'resolved', '原话层镜像')
  const open = cmds.remember({ text: '欠着一句道歉没说', status: 'open' }, { cwd: 'D:\\w', sessionId: 's1' })
  assert.equal(book.nodes.find((n) => n.id === open.id).status, 'open', 'open=还没完')
})

test('remember：status 非法值出声并按中性落（安全缺省，不挡记账）', () => {
  const { book, cmds, logs } = rememberRig()
  const out = cmds.remember({ text: '一条状态写错的新账', status: '翻篇' }, { cwd: 'D:\\w', sessionId: 's1' })
  assert.equal(out.ok, true)
  const node = book.nodes.find((n) => n.id === out.id)
  assert.ok(!('status' in node), '非法值按中性落')
  assert.ok(logs.some((l) => l.includes('status 非法')), `出声（${logs.join(' | ')}）`)
})

/* ---------------- 写前翻旧（自动挂 refs） ---------------- */

test('写前翻旧：新账与旧账讲同一件事 → 自动挂 refs（新条指旧条），回执出声，旧账一字不动', () => {
  const { book, cmds, logs } = rememberRig()
  const old = nodeOf('r_old', '跟同事吵架了，下班去吃了顿火锅解气', { at: T0 - 86400_000, lastAt: T0 - 86400_000 })
  book.nodes.push(old)
  const out = cmds.remember({ text: '今天跟同事吵架了，下班后去吃了顿火锅解气' }, { cwd: 'D:\\w', sessionId: 's1' })
  assert.equal(out.ok, true, out.note)
  const node = book.nodes.find((n) => n.id === out.id)
  assert.deepEqual(node.refs, ['r_old'], '新条 refs 指旧条')
  assert.ok(out.note.includes('发现可能相关的旧账 r_old，已自动挂 refs'), `回执出声（${out.note}）`)
  assert.ok(logs.some((l) => l.includes('写前翻旧')), 'log 出声')
  const oldNow = book.nodes.find((n) => n.id === 'r_old')
  assert.equal(oldNow.lastAt, old.lastAt, '旧账 lastAt 没动')
  assert.equal((oldNow.touches ?? []).length, 0, '旧账没被 touch（机器牵的线不算「被引用」）')
  assert.deepEqual(oldNow.refs, [], '旧账的 refs 也没动（只拉新线）')
})

test('写前翻旧：换了说法但 ≥2 个实词重合 → 照样挂线（宁松勿严）', () => {
  const { book, cmds } = rememberRig()
  book.nodes.push(nodeOf('r_old2', '项目上线当天服务器崩了，回滚到昨晚的备份', { at: T0 - 3600_000, lastAt: T0 - 3600_000 }))
  const out = cmds.remember({ text: '服务器那次崩了之后，上线流程多了一道检查' }, { cwd: 'D:\\w', sessionId: 's1' })
  const node = book.nodes.find((n) => n.id === out.id)
  assert.deepEqual(node.refs, ['r_old2'], `换了说法也认得是同一件事（refs: ${JSON.stringify(node.refs)}）`)
})

test('写前翻旧：宁松勿严但最多牵 3 根线（RELATE_LINK_MAX）', () => {
  const { book, cmds } = rememberRig()
  for (let i = 1; i <= 5; i += 1) {
    book.nodes.push(nodeOf(`r_o${i}`, `同事吵架第 ${i} 回合：各自甩锅`, { at: T0 - i * 3600_000, lastAt: T0 - i * 3600_000 }))
  }
  const out = cmds.remember({ text: '今天又跟同事吵架了，这次是会议室空调的锅' }, { cwd: 'D:\\w', sessionId: 's1' })
  const node = book.nodes.find((n) => n.id === out.id)
  assert.equal(node.refs.length, 3, `最多 3 条（实际 ${JSON.stringify(node.refs)}）`)
  assert.ok(node.refs.every((r) => /^r_o\d$/.test(r)), '挂的全是相关旧账')
})

test('写前翻旧：全不相关就不挂线（宁松 ≠ 乱挂），回执也不提', () => {
  const { book, cmds } = rememberRig()
  book.nodes.push(nodeOf('r_old3', '桥梁工程验收要注意伸缩缝', { at: T0 - 3600_000, lastAt: T0 - 3600_000 }))
  const out = cmds.remember({ text: '今晚的火锅局定在滨江那家店' }, { cwd: 'D:\\w', sessionId: 's1' })
  const node = book.nodes.find((n) => n.id === out.id)
  assert.deepEqual(node.refs, [])
  assert.ok(!out.note.includes('自动挂 refs'))
})

test('写前翻旧：显式 refs 保留，自动线并入不覆盖、不重复（已挂的不再牵）', () => {
  const { book, cmds } = rememberRig()
  book.nodes.push(
    nodeOf('r_e1', '跟同事吵架了，吃火锅解气', { at: T0 - 7200_000, lastAt: T0 - 7200_000 }),
    nodeOf('r_e2', '项目上线当天服务器崩了', { at: T0 - 3600_000, lastAt: T0 - 3600_000 }),
  )
  const out = cmds.remember(
    { text: '跟同事吵架了，下班吃火锅；服务器崩了的事也还没完', refs: 'r_e2' },
    { cwd: 'D:\\w', sessionId: 's1' },
  )
  const node = book.nodes.find((n) => n.id === out.id)
  assert.ok(node.refs.includes('r_e2'), '显式 refs 保留')
  assert.ok(node.refs.includes('r_e1'), '自动线并入')
  assert.equal(node.refs.filter((r) => r === 'r_e2').length, 1, '不重复')
})
