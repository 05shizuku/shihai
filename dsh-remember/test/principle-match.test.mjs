/**
 * test/principle-match.test.mjs —— 第一原则（生命内核四期 G4「骨气/第一原则」）钉组。
 *
 * 七族钉：
 *   1. 分词尺：中文 2-gram（两个 2-gram 重合 ≈ 四连续字）、英文词（≥2 字符）、
 *      单字段不出词元（虚词天然排除）——「宁严勿松：误标会冤枉普通记忆」
 *   2. 冲突判定：重合 ≥2 命中、恰 1 不命中、空输入不命中、多原则取并
 *   3. 原则库 store：懒创建（读不存在 = 出厂空 []）、写读 roundtrip、坏行剔除、retire 只翻旗不删
 *   4. remember kind=principle 命令层：空 refs 拒「骨气必须长在真事上」（逐字）、
 *      全剔除拒、部分剔除照收带提示、上限 3 拒「骨子里的位置满了…principle retire」、
 *      落库形状 {id,text,sourceRefs,createdAt,active}、不落账本节点
 *   5. retire 路：active→false、text 可空（retire 在 text 闸之前）、不存在拒、幂等提示
 *   6. 注入段渲染：无文件 = 空段不占位；有 active = 「【第一原则】」+「· 原则：…」逐字；
 *      retire 后空段；出口 wrapUntrusted
 *   7. recall 冲突标记：命中的行尾「（⚠ 与我的原则冲突）」（只标记不拦截）、不冲突无标记
 *
 * 隐私：合成口径——占位词，零真名零号。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createBook, loadEmotionIndex, loadFeelTracker } from '../../core/protocol/book.js'
import {
  PRINCIPLE_LIMIT,
  PRINCIPLES_FILE,
  activePrinciples,
  newPrincipleId,
  normPrincipleRow,
  readPrinciples,
  writePrinciples,
} from '../lib/principles.js'
import { PRINCIPLE_MATCH_MIN, conflictWithPrinciples, overlapCount, tokenizeText } from '../lib/principle-match.js'
import { createEmotionCommands } from '../commands/emotion.mjs'
import { createLedgerCommands } from '../commands/ledger.mjs'
import { createRecallCommands } from '../commands/recall.mjs'
import { createRememberCommands } from '../commands/remember.mjs'
import { createStatusCommands } from '../commands/status.mjs'
import { wrapUntrusted } from '../../core/protocol/trust.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const T0 = new Date(2026, 11, 19, 10, 0, 0).getTime()

// ------------------------------------------------- rig（anticipate.test.mjs 同款形状）

const CFG = (extra = {}) => {
  const base = {
    enabled: true,
    recallAudience: 'off',
    maxTextLength: 1200,
    injectLimit: 3,
    openLimit: 3,
    maxChars: 1200,
    selfEnabled: true,
    unsettledEnabled: true,
    habitEnabled: true,
    curiosityEnabled: true,
    emotionEnabled: true,
    emotionSectionEnabled: true,
    narrationEnabled: true,
    streamEnabled: true,
    anticipateEnabled: true,
    ...extra,
  }
  return () => base
}

function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'principle-'))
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
  const emo = createEmotionCommands({ book, log: () => {}, cfg: CFG(), now: () => T0, resolveDshHome: () => dir })
  const ledger = createLedgerCommands({ book, log: () => {}, cfg: CFG(), now: () => T0, pulls: emo })
  const rememberCmds = createRememberCommands({ book, log: () => {}, cfg: CFG(), now: () => T0, ledger, emo })
  const recallCmds = createRecallCommands({ book, log: () => {}, cfg: CFG(), now: () => T0, pulls: emo, ledger, emo })
  const status = createStatusCommands({
    book, log: () => {}, cfg: CFG(), now: () => T0, pulls: emo, ledger, emo,
    identity: { name: 'dsh-remember', version: '0.0.0', dataDir: dir },
    editable: {},
    env: { wakeSnapshot: () => ({}), listWorkspaces: () => [] },
  })
  return { dir, book, remember: rememberCmds.remember, recall: recallCmds.recall, status, bookDir }
}

/** 播两颗种子（供原则挂 refs），返回 ids */
function seedTwo(rigCtx) {
  const a = rigCtx.remember({ text: '那天他熬夜赶工，我在旁边陪着，什么都没催', kind: 'fact' }, {})
  const b = rigCtx.remember({ text: '他说过一句「你不用什么都自己扛」', kind: 'fact' }, {})
  assert.ok(a.ok && b.ok, '种子落账成功')
  return [a.id, b.id]
}

// ------------------------------------------------- 1. 分词尺

test('分词尺：中文 2-gram、英文词、单字段不出词元', () => {
  const zh = [...tokenizeText('不替别人做重大决定')]
  assert.ok(zh.includes('重大') && zh.includes('大决') && zh.includes('决定'), '中文出 2-gram')
  assert.ok(!zh.includes('不'), '单字段不出词元（虚词天然排除）')
  const en = [...tokenizeText('Never say YES to everything')]
  assert.ok(en.includes('never') && en.includes('yes'), '英文小写词元')
  assert.ok(!en.includes('a'), '单字符英文不算实词')
  assert.equal(tokenizeText('').size, 0, '空文本空词元')
  assert.equal(tokenizeText(null).size, 0, 'null 不炸')
})

test('冲突判定：重合 ≥2 命中、恰 1 不命中、空输入、多原则取并', () => {
  assert.equal(PRINCIPLE_MATCH_MIN, 2, '门槛钉在任务书值（≥2 实词）')
  const p = [{ id: 'p_1', text: '不替别人做重大决定', active: true }]
  // 三处 2-gram 重合（重大/大决/决定）
  assert.deepEqual(conflictWithPrinciples('今天帮他做了个重大决定', p), ['p_1'])
  // 恰一个词元重合（只有「决定」）→ 不命中（宁严勿松）
  assert.deepEqual(conflictWithPrinciples('午饭决定吃面', p), [], '单 2-gram 重合不算冲突')
  assert.deepEqual(conflictWithPrinciples('', p), [], '空文本不命中')
  assert.deepEqual(conflictWithPrinciples('随便什么', []), [], '无原则无冲突')
  assert.equal(overlapCount('不替别人做重大决定', '今天帮他做了个重大决定'), 3, '重合数可测（重大/大决/决定）')
  // 多原则：命中的 id 都回来（例句对两条原则各重合 ≥2 词元：重大/大决/决定 与 深夜/拍板）
  const two = [p[0], { id: 'p_2', text: '深夜的事不拍板' }]
  assert.deepEqual(conflictWithPrinciples('凌晨三点他让我深夜替他拍板一个重大决定', two).sort(), ['p_1', 'p_2'])
})

// ------------------------------------------------- 2. 原则库 store

test('原则库 store：懒创建读空、roundtrip、坏行剔除、retire 只翻旗不删', () => {
  const dir = mkdtempSync(join(tmpdir(), 'principle-store-'))
  try {
    const file = join(dir, PRINCIPLES_FILE)
    assert.equal(existsSync(file), false, '出厂文件不存在')
    assert.deepEqual(readPrinciples(file), [], '懒创建的读侧：不在 = 出厂空 []（不建文件）')
    assert.deepEqual(readPrinciples(dir), [], '路径是目录（坏读）→ 空库不炸')
    // roundtrip
    const rows = [
      { id: 'p_a', text: '不替别人做重大决定', sourceRefs: ['r_1', 'r_1', 'r_2'], createdAt: T0, active: true },
      { id: 'p_b', text: '深夜不做重要决定', sourceRefs: [], createdAt: T0, active: true },
    ]
    assert.equal(writePrinciples(file, rows), true, '写成功')
    assert.equal(existsSync(file), true, '落第一条才建文件（懒创建）')
    const back = readPrinciples(file)
    assert.equal(back.length, 2)
    assert.deepEqual(back[0].sourceRefs, ['r_1', 'r_2'], 'sourceRefs 去重保序')
    // 坏行剔除
    writePrinciples(file, [rows[0], null, { id: '', text: 'x' }, { id: 'p_c' }, 42])
    assert.deepEqual(readPrinciples(file).map((r) => r.id), ['p_a'], '坏行剔除（缺 text/缺 id/非对象）')
    // retire 只翻旗不删
    const list = readPrinciples(file)
    list.find((r) => r.id === 'p_a').active = false
    writePrinciples(file, list)
    const after = readPrinciples(file)
    assert.equal(after.length, 1, 'retire 不删——放下的还在库里')
    assert.equal(after[0].active, false)
    assert.deepEqual(activePrinciples(after), [], 'active 表空了')
    // normPrincipleRow 兜底
    assert.equal(normPrincipleRow(null), null)
    assert.equal(normPrincipleRow({ id: 'x' }), null, '缺 text → 整行剔除（原则必须带正文）')
    assert.equal(normPrincipleRow({ id: 'x', text: 'x' }).createdAt, 0, '缺 createdAt → 0（不编时刻）')
    assert.equal(newPrincipleId(T0), `p_${T0.toString(36)}`)
    assert.equal(newPrincipleId(T0, 2), `p_${T0.toString(36)}_2`, '同拍序号区分')
    assert.equal(PRINCIPLE_LIMIT, 3, 'active 上限钉在设计稿口径')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ------------------------------------------------- 3. remember kind=principle 命令层

test('立原则：空 refs 拒（「骨气必须长在真事上」逐字）、全剔除拒、部分剔除照收', () => {
  const r = rig()
  try {
    // 空 refs → 拒（任务书原文逐字）
    const noRefs = r.remember({ text: '不替别人做重大决定', kind: 'principle' }, {})
    assert.equal(noRefs.ok, false)
    assert.ok(noRefs.note.includes('骨气必须长在真事上'), `回执出声：${noRefs.note}`)
    // 全是事件 id（f_ 快层）→ 拒（事件会被裁旧，骨气不挂在会消失的 id 上）
    const evRefs = r.remember({ text: '不替别人做重大决定', kind: 'principle', refs: 'f_nope,i_nope' }, {})
    assert.equal(evRefs.ok, false)
    assert.ok(evRefs.note.includes('骨气必须长在真事上'), '事件不是种子——先 remember 成种子')
    // 不存在的种子 id → 拒（不编）
    const ghostRefs = r.remember({ text: '不替别人做重大决定', kind: 'principle', refs: 'r_ghost' }, {})
    assert.equal(ghostRefs.ok, false)
    // 真种子 → 立下
    const [seedId] = seedTwo(r)
    const ok = r.remember({ text: '不替别人做重大决定', kind: 'principle', refs: seedId }, {})
    assert.equal(ok.ok, true, `真种子立原则成功：${ok.note}`)
    assert.ok(ok.id.startsWith('p_'), '原则 id p_ 前缀（不与账本 r_/n_/w_ 混）')
    // 落库形状 + 不落账本节点
    const rows = readPrinciples(join(r.bookDir, PRINCIPLES_FILE))
    assert.equal(rows.length, 1)
    assert.deepEqual(rows[0], { id: ok.id, text: '不替别人做重大决定', sourceRefs: [seedId], createdAt: T0, active: true })
    assert.ok(!r.book.nodes.some((n) => n.kind === 'principle'), '原则不进账本节点（不参加淡忘与排名）')
    // 部分剔除照收 + 回执提示
    const partial = r.remember({ text: '深夜不做重要决定', kind: 'principle', refs: `${seedId},f_nope` }, {})
    assert.equal(partial.ok, true)
    assert.ok(partial.note.includes('剔除了'), `剔除出声：${partial.note}`)
    assert.deepEqual(readPrinciples(join(r.bookDir, PRINCIPLES_FILE))[1].sourceRefs, [seedId])
  } finally {
    rmSync(r.dir, { recursive: true, force: true })
  }
})

test('上限三条：满了拒并提示 principle retire；retire 后又能立', () => {
  const r = rig()
  try {
    const [a, b] = seedTwo(r)
    for (const text of ['不替别人做重大决定', '深夜不做重要决定', '答应的事就做到']) {
      const w = r.remember({ text, kind: 'principle', refs: a }, {})
      assert.equal(w.ok, true, `立「${text}」`)
    }
    assert.equal(activePrinciples(readPrinciples(join(r.bookDir, PRINCIPLES_FILE))).length, 3)
    // 第四条 → 拒（任务书文案逐字）
    const fourth = r.remember({ text: '再难也不撒谎', kind: 'principle', refs: b }, {})
    assert.equal(fourth.ok, false)
    assert.ok(fourth.note.includes('骨子里的位置满了'), `回执出声：${fourth.note}`)
    assert.ok(fourth.note.includes('principle retire'), `提示 retire 通路：${fourth.note}`)
    // retire 一条（text 可空——retire 路在 text 闸之前）
    const rows = readPrinciples(join(r.bookDir, PRINCIPLES_FILE))
    const victim = rows.find((x) => x.text === '深夜不做重要决定')
    const drop = r.remember({ kind: 'principle', retire: victim.id }, {})
    assert.equal(drop.ok, true, `放下不要求 text：${drop.note}`)
    assert.ok(drop.note.includes('放下了'))
    // 放下的还在库里（不删）——库里 3 条（第四条被拒没落库），retire 只翻旗
    const after = readPrinciples(join(r.bookDir, PRINCIPLES_FILE))
    assert.equal(after.length, 3, 'retire 不删')
    assert.equal(after.find((x) => x.id === victim.id).active, false, '只翻 active 旗')
    assert.equal(activePrinciples(after).length, 2, 'active 空出一个')
    // 空位出来了，能再立
    const fifth = r.remember({ text: '再难也不撒谎', kind: 'principle', refs: b }, {})
    assert.equal(fifth.ok, true, 'retire 后空位可再立')
    // 幂等：再放同一条 → 提示已放下
    const again = r.remember({ kind: 'principle', retire: victim.id }, {})
    assert.equal(again.ok, true)
    assert.ok(again.note.includes('已经放下了'))
    // 不存在的原则拒
    const ghost = r.remember({ kind: 'principle', retire: 'p_nope' }, {})
    assert.equal(ghost.ok, false)
    assert.ok(ghost.note.includes('没有这条原则'))
  } finally {
    rmSync(r.dir, { recursive: true, force: true })
  }
})

// ------------------------------------------------- 4. 注入段渲染

test('注入段：无文件空段不占位；active 逐字渲染；retire 后空段；出口 wrapUntrusted', () => {
  const r = rig()
  try {
    // 出厂空：空段不占位
    assert.equal(r.status.currentPrinciplesSection(T0), '', '出厂 0 条 = 空段（不编）')
    // 立两条 → 段逐字
    const [a] = seedTwo(r)
    r.remember({ text: '不替别人做重大决定', kind: 'principle', refs: a }, {})
    r.remember({ text: '答应的事就做到', kind: 'principle', refs: a }, {})
    const sect = r.status.currentPrinciplesSection(T0)
    const raw = ['【第一原则】', '· 原则：不替别人做重大决定', '· 原则：答应的事就做到'].join('\n')
    assert.equal(sect, wrapUntrusted(raw), '段形状逐字（标题 + 每条一行）+ 出口包裹')
    // retire 一条 → 只剩现行
    const rows = readPrinciples(join(r.bookDir, PRINCIPLES_FILE))
    r.remember({ kind: 'principle', retire: rows[0].id }, {})
    const sect2 = r.status.currentPrinciplesSection(T0)
    assert.ok(sect2.includes('· 原则：答应的事就做到'), 'retire 后只剩现行')
    assert.ok(!sect2.includes('不替别人做重大决定'), '放下的不再进段')
    // 全放光 → 空段
    r.remember({ kind: 'principle', retire: rows[1].id }, {})
    assert.equal(r.status.currentPrinciplesSection(T0), '', '全放下 = 空段不占位')
  } finally {
    rmSync(r.dir, { recursive: true, force: true })
  }
})

// ------------------------------------------------- 5. recall 冲突标记

test('recall 冲突标记：命中行尾「（⚠ 与我的原则冲突）」只标记不拦截；不冲突无标记', () => {
  const r = rig()
  try {
    const [a] = seedTwo(r)
    // 三条种子：一条会撞原则、两条不撞
    const hit = r.remember({ text: '今天帮他拍板了那个重大决定，他说好', kind: 'fact' }, {})
    const miss = r.remember({ text: '中午吃了碗面，热的', kind: 'fact' }, {})
    const miss2 = r.remember({ text: '陪他把代码看完了', kind: 'fact' }, {})
    // 立原则
    r.remember({ text: '不替别人做重大决定', kind: 'principle', refs: a }, {})
    // recall 按词翻：命中的那条行尾带标记
    const out = r.recall({ query: '重大决定' }, {})
    assert.equal(out.ok, true)
    const hitLine = out.items.find((l) => l.startsWith(hit.id))
    assert.ok(hitLine, '撞原则的条被翻出')
    assert.ok(hitLine.includes('（⚠ 与我的原则冲突）'), `行尾标记：${hitLine}`)
    const missLine = out.items.find((l) => l.startsWith(miss.id) || l.startsWith(miss2.id))
    if (missLine) assert.ok(!missLine.includes('与我的原则冲突'), '不撞的条不带标记')
    // 只标记不拦截：条目照常回（ok 且 items 有货），机器没替她闭嘴
    assert.ok(out.items.length >= 1)
    // 放下原则后：标记消失（active 才管用）
    const rows = readPrinciples(join(r.bookDir, PRINCIPLES_FILE))
    r.remember({ kind: 'principle', retire: rows[0].id }, {})
    const out2 = r.recall({ query: '重大决定' }, {})
    const hitLine2 = out2.items.find((l) => l.startsWith(hit.id))
    if (hitLine2) assert.ok(!hitLine2.includes('与我的原则冲突'), 'retire 后不再标记（只有 active 管用）')
  } finally {
    rmSync(r.dir, { recursive: true, force: true })
  }
})
