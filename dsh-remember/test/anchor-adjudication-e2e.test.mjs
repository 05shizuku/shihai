/**
 * anchor-adjudication-e2e.test.mjs —— R13.2 全链路钉（锚门→冲突检测→待裁决→三种裁决→约束验证）：
 * 约束1 冲突≠替换授权 / 约束2 验证状态决定权限 / 约束4 重复检测 / 约束5 split 历史可追溯 /
 * 阻塞项 崩溃恢复。规则版启发允许误报（候选≠矛盾）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, appendFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRememberCommands } from '../commands/remember.mjs'

const NOW = Date.now()

function makeHarness() {
  const home = mkdtempSync(join(tmpdir(), 'r132-'))
  const book = {
    nodes: [],
    files: { lines: join(home, 'lines.jsonl'), memory: join(home, 'memory.json') },
    meta: {},
    intentIndex: [],
    fastIndex: [],
    log: () => {},
    homeDir: home,
  }
  const cmds = createRememberCommands({
    book,
    log: () => {},
    cfg: () => ({ enabled: true, maxTextLength: 2000 }),
    ledger: { currentAudience: () => 'solo', originOfTurn: () => 'self' },
    emo: { emotionStateRaw: () => null },
  })
  return { home, book, cmds }
}

test('全链路①：同槽锚在位 + 重叠文本的新记忆 → 冲突候选入待裁决账（节点标记 adjudicationPending）', () => {
  const { home, book, cmds } = makeHarness()
  try {
    // 旧锚（verified，挂槽）
    const r1 = cmds.remember({ text: '用户的生日是三月十七', kind: 'self', slot: 'facts', anchor: true, anchor_why: '三年后我还认', verification_status: 'verified' }, { sessionId: 's', cwd: 'x' })
    assert.equal(r1.ok, true)
    const anchor = book.nodes.find((n) => n.id === r1.id)
    assert.equal(anchor.anchor, true)
    // 挑战者（unchecked，同槽，文本高度重叠 → 规则命中）
    const r2 = cmds.remember({ text: '用户的生日是三月十九', kind: 'self', slot: 'facts' }, { sessionId: 's', cwd: 'x' })
    assert.equal(r2.ok, true)
    const challenger = book.nodes.find((n) => n.id === r2.id)
    assert.ok(challenger.adjudicationPending, '冲突候选入待裁决账（节点带标记）')
    assert.match(challenger.adjudicationPending, /^adj_/)
    // 待裁决期间：锚不动（约束 1——冲突≠替换授权）
    assert.equal(anchor.anchor, true, '待裁决期间锚原位不动')
    assert.equal(challenger.anchor, false, '挑战者未获锚')
    // 裁决账可查
    const rec = cmds.adjudicationLedger.get(challenger.adjudicationPending)
    assert.equal(rec.status, 'pending')
    assert.equal(rec.anchorId, anchor.id)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('全链路②：文本零重叠 → 不产生冲突候选（规则版精度——不同事实并存不进裁决）', () => {
  const { home, book, cmds } = makeHarness()
  try {
    const r1 = cmds.remember({ text: '用户的生日是三月十七', kind: 'self', slot: 'facts', anchor: true, anchor_why: '三年后我还认', verification_status: 'verified' }, { sessionId: 's', cwd: 'x' })
    const r2 = cmds.remember({ text: '今天天气晴朗适合散步', kind: 'self', slot: 'facts' }, { sessionId: 's', cwd: 'x' })
    const challenger = book.nodes.find((n) => n.id === r2.id)
    assert.equal(challenger.adjudicationPending, undefined, '零重叠不出候选')
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('全链路③：keep_anchor——锚保留，挑战证据在裁决账不丢', () => {
  const { home, book, cmds } = makeHarness()
  try {
    const r1 = cmds.remember({ text: '用户的生日是三月十七', kind: 'self', slot: 'facts', anchor: true, anchor_why: '三年后我还认', verification_status: 'verified' }, { sessionId: 's', cwd: 'x' })
    const r2 = cmds.remember({ text: '用户的生日是三月十九', kind: 'self', slot: 'facts' }, { sessionId: 's', cwd: 'x' })
    const challenger = book.nodes.find((n) => n.id === r2.id)
    const a = cmds.remember({ adjudication_id: challenger.adjudicationPending, adjudication_decision: 'keep_anchor', adjudicator: 'maintainer', reason: '挑战者证据不足，三月十七有生日蛋糕照片为证', evidence_refs: ['r_photo1'] }, { sessionId: 's', cwd: 'x' })
    assert.equal(a.ok, true)
    const anchor = book.nodes.find((n) => n.id === r1.id)
    assert.equal(anchor.anchor, true, '锚保留')
    assert.equal(challenger.anchor, false, '挑战者未获锚')
    const rec = cmds.adjudicationLedger.get(challenger.adjudicationPending)
    assert.equal(rec.status, 'adjudicated')
    assert.equal(rec.decision, 'keep_anchor')
    assert.equal(rec.adjudicator, 'maintainer')
    assert.ok(rec.reason.includes('证据不足'), '不替换原因留痕')
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('全链路④：replace_anchor——verified 挑战者可替换（旧锚退下保留历史+挑战者获锚）', () => {
  const { home, book, cmds } = makeHarness()
  try {
    const r1 = cmds.remember({ text: '用户的生日是三月十七', kind: 'self', slot: 'facts', anchor: true, anchor_why: '三年后我还认', verification_status: 'verified' }, { sessionId: 's', cwd: 'x' })
    const r2 = cmds.remember({ text: '用户的生日是三月十九', kind: 'self', slot: 'facts', verification_status: 'verified' }, { sessionId: 's', cwd: 'x' })
    const challenger = book.nodes.find((n) => n.id === r2.id)
    const a = cmds.remember({ adjudication_id: challenger.adjudicationPending, adjudication_decision: 'replace_anchor', adjudicator: 'maintainer', reason: '挑战者有新证据（更换后的证件照），旧锚过时' }, { sessionId: 's', cwd: 'x' })
    assert.equal(a.ok, true)
    const anchor = book.nodes.find((n) => n.id === r1.id)
    assert.equal(anchor.superseded, true, '旧锚退下')
    assert.equal(anchor.supersededBy, challenger.id, '退下原因可追溯')
    assert.equal(challenger.anchor, true, '挑战者获锚')
    assert.equal(anchor.text, '用户的生日是三月十七', '旧锚历史保留（原文不动）')
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('全链路⑤（约束 2）：unchecked 挑战者的 replace 裁决被拒——只有 verified 可替换', () => {
  const { home, book, cmds } = makeHarness()
  try {
    const r1 = cmds.remember({ text: '用户的生日是三月十七', kind: 'self', slot: 'facts', anchor: true, anchor_why: '三年后我还认', verification_status: 'verified' }, { sessionId: 's', cwd: 'x' })
    const r2 = cmds.remember({ text: '用户的生日是三月十九', kind: 'self', slot: 'facts' }, { sessionId: 's', cwd: 'x' })
    const challenger = book.nodes.find((n) => n.id === r2.id)
    const a = cmds.remember({ adjudication_id: challenger.adjudicationPending, adjudication_decision: 'replace_anchor', adjudicator: 'maintainer', reason: '想直接换' }, { sessionId: 's', cwd: 'x' })
    assert.equal(a.ok, false, 'unchecked 挑战者的替换裁决被拒')
    assert.match(a.note, /不得作为替换依据/)
    const anchor = book.nodes.find((n) => n.id === r1.id)
    assert.equal(anchor.anchor, true, '锚原位（未被非法替换）')
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('全链路⑥：split_memory——旧锚退位 + 两条条件化新节点（条件/来源/关联齐备）', () => {
  const { home, book, cmds } = makeHarness()
  try {
    const r1 = cmds.remember({ text: '用户住在东京', kind: 'self', slot: 'facts', anchor: true, anchor_why: '三年后我还认', verification_status: 'verified' }, { sessionId: 's', cwd: 'x' })
    const r2 = cmds.remember({ text: '用户住在大阪', kind: 'self', slot: 'facts' }, { sessionId: 's', cwd: 'x' })
    const challenger = book.nodes.find((n) => n.id === r2.id)
    // 东京/大阪：规则命中候选（文本重叠「用户/住」）——但裁决判为不同时期 → split
    const a = cmds.remember({
      adjudication_id: challenger.adjudicationPending,
      adjudication_decision: 'split_memory',
      adjudicator: 'maintainer',
      reason: '不同时期居住地——2025 东京 2026 大阪，拆成两条条件化事实',
      split_condition_a: '2025 年期间',
      split_condition_b: '2026 年起',
    }, { sessionId: 's', cwd: 'x' })
    assert.equal(a.ok, true, JSON.stringify(a))
    const anchor = book.nodes.find((n) => n.id === r1.id)
    assert.equal(anchor.superseded, true, '旧锚退位（不删除——原文还在）')
    const splits = book.nodes.filter((n) => Array.isArray(n.replaces) && n.replaces.includes(r1.id))
    assert.equal(splits.length, 2, '两条条件化新节点')
    for (const s of splits) {
      assert.ok(s.text.includes('适用条件'), '条件在正文可见')
      assert.equal(s.verificationStatus, 'unchecked', '新节点缺省 unchecked')
    }
    assert.ok(splits[0].text.includes('2025') || splits[1].text.includes('2025'), '旧事实的条件进了节点')
    assert.ok(splits[0].text.includes('2026') || splits[1].text.includes('2026'), '新事实的条件进了节点')
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('全链路⑦：崩溃恢复——裁决 executing 中断后 remember 命令层 recover 续做', () => {
  const { home, book, cmds } = makeHarness()
  try {
    const r1 = cmds.remember({ text: '用户的生日是三月十七', kind: 'self', slot: 'facts', anchor: true, anchor_why: '三年后我还认', verification_status: 'verified' }, { sessionId: 's', cwd: 'x' })
    const r2 = cmds.remember({ text: '用户的生日是三月十九', kind: 'self', slot: 'facts', verification_status: 'verified' }, { sessionId: 's', cwd: 'x' })
    const challenger = book.nodes.find((n) => n.id === r2.id)
    // 直接经 ledger 注入 executing（模拟：意图已落账、节点变更前进程崩溃）
    const rec = cmds.adjudicationLedger.get(challenger.adjudicationPending)
    assert.equal(rec.status, 'pending')
    // 人为把 pending 推到 executing（用底层账——模拟崩溃窗口）
    const recFile = join(home, 'anchor-adjudications.jsonl')
    const lines = readFileSync(recFile, 'utf8').split('\n').filter(Boolean)
    const execEv = JSON.stringify({ v: 1, type: 'executing', eventId: rec.eventId, at: Date.now(), decision: 'replace_anchor', adjudicator: 'amikar', reason: '测试注入' })
    appendFileSync(recFile, execEv + '\n', 'utf8')
    // 恢复（remember 闭包的 ledger 实例共享同目录）
    const rec2 = cmds.adjudicationLedger.recover()
    assert.equal(rec2.recovered.length, 1, '崩溃事务被恢复')
    const after = cmds.adjudicationLedger.get(rec.eventId)
    assert.equal(after.status, 'adjudicated', '恢复后补完成事件')
    const anchor = book.nodes.find((n) => n.id === r1.id)
    assert.equal(anchor.superseded, true, '节点变更已续做（旧锚退下）')
    // 再 recover：无残事务（幂等）
    assert.equal(cmds.adjudicationLedger.recover().recovered.length, 0, '幂等——不再重复执行')
  } finally { rmSync(home, { recursive: true, force: true }) }
})
