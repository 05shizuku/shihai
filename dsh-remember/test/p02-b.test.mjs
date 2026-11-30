/**
 * test/p02-b.test.mjs —— 权限门 P0② 批 P②-B 的钉组（写侧剥标签 + origin 写时归属，
 * 施工稿 docs/权限门-P02-施工稿.md §0 契约 6-7 / §2.2 / §三批 P②-B 行 / §四红线）。
 *
 * 八族钉（验收清单逐条）：
 *   1. 带标签入库被剥钉（契约 6）：统一包裹（段形状「正文\n包裹句」）与桥包裹（递话形状
 *      「正文 空格 桥句」）各一例，三条重复路（curiosity/habit/skill）全覆盖——节点与原话层
 *      行入库的都是剥后正文，标签零字节进账。
 *   2. 剥动出声钉（契约 6）：log 计数 + 回执 notes 提示，双通道各一钉；剥标签的 log/notes
 *      不记原文（既有「记下」log 带正文的旧形状不在本钉射程）。
 *   3. 无标签原文零改动钉：不带标签的输入，入库文本与改动前同尺（cleanText 同族），回执零
 *      剥标签注记（回执逐字红线在无剥动时原样成立）。
 *   4. R5A-001「剥后行无尾空白」钉（docs/审计/R5-修复面复审-批A.md:134）：段形状剥后尾 \n、
 *      桥形状剥后尾空格都不得入库——原话层行 text 与节点 text 一律无尾空白。
 *   5. origin 三档写时打标钉（契约 7/§2.2）：构造 intent 窗（solo 空 / private / group 群轮）
 *      各一例——节点 origin 与原话层行 origin 逐字断言；窗外/未@ 同判（与 currentAudience
 *      同窗同源）；third 枚举永不产出；重复路按当下窗口打标，历史行保持自己的 origin
 *      （永不回改的行级面）。
 *   6. 旧行缺省 self 钉（§2.2）：narrate/transform 落的 n_/w_ 条不带 origin 字段
 *      （缺省即 self——她的笔，write.mjs 零改动由缺省语义承担「恒 self」）；forget 留痕行不打标。
 *   7. 旧行文件字节级不动钉：旧形状夹具（无 origin）经一次新写入后，旧行在 memory.json 与
 *      lines.jsonl 里逐字节不动（不加迁移代码、不回填、不重排；原话层只增）。
 *   8. privacy 延伸钉（origin 不改可见性）：同 audience 不同 origin 过滤结果逐字同；
 *      origin=group 不豁免、origin=self 不加限——origin 不参与 audienceVisible（§四红线 3）。
 *
 * 命令层直调（trust.test.mjs 同款 rig，不走宿主 wrapper）；T0 定钟，构造窗口直接铺
 * book.intentIndex（originOfTurn 与 currentAudience 吃同一本索引——同窗同源的同款铺法；
 * pullIntent 对空源早退、不会重建索引，铺好的窗在 memoryList/recall 里存活）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createBook, loadEmotionIndex, loadFeelTracker, saveNodes } from '../../core/protocol/book.js'
import { MEMORY_NOTE, PROMPT_UNTRUSTED_NOTE, wrapUntrusted } from '../../core/protocol/trust.js'
import { cleanText } from '../../core/memory.js'
import { createEmotionCommands } from '../commands/emotion.mjs'
import { createLedgerCommands } from '../commands/ledger.mjs'
import { createWriteCommands } from '../commands/write.mjs'
import { createRememberCommands } from '../commands/remember.mjs'
import { createRecallCommands } from '../commands/recall.mjs'

const T0 = Date.parse('2026-11-29T02:00:00.000Z')

// ------------------------------------------------- rig（trust.test.mjs 同款 + log 捕获 + 意图窗铺法）

const CFG = (extra = {}) => {
  const base = {
    enabled: true,
    recallAudience: 'off',
    maxTextLength: 1200,
    injectLimit: 3,
    openLimit: 3,
    maxChars: 1200,
    habitLimit: 3,
    selfMaxChars: 800,
    selfEnabled: true,
    unsettledEnabled: true,
    unsettledMaxChars: 800,
    habitEnabled: true,
    habitMaxChars: 800,
    curiosityEnabled: true,
    curiosityLimit: 3,
    curiosityMaxChars: 800,
    emotionEnabled: true,
    emotionSectionEnabled: true,
    emotionMaxChars: 800,
    narrationEnabled: true,
    narrationIntervalDays: 7,
    narrationSectionMaxChars: 800,
    streamEnabled: true,
    streamSectionMaxChars: 800,
    ...extra,
  }
  return () => base
}

function rig({ cfg = {}, intentRows = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'p02b-write-'))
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
  book.intentIndex = [...intentRows] // 构造 intent 窗：originOfTurn 与 currentAudience 同一本索引（同窗同源）
  const logs = []
  const emo = createEmotionCommands({ book, log: () => {}, cfg: CFG(cfg), now: () => T0, resolveDshHome: () => dir })
  const ledger = createLedgerCommands({ book, log: (s) => logs.push(String(s)), cfg: CFG(cfg), now: () => T0, pulls: emo })
  const write = createWriteCommands({ book, log: (s) => logs.push(String(s)), cfg: CFG(cfg), now: () => T0, ledger })
  const remember = createRememberCommands({ book, log: (s) => logs.push(String(s)), cfg: CFG(cfg), now: () => T0, ledger, emo })
  const recall = createRecallCommands({ book, log: (s) => logs.push(String(s)), cfg: CFG(cfg), now: () => T0, pulls: emo, ledger, emo })
  return { dir, book, emo, ledger, write, remember, recall, logs }
}

/** 读原话层全部行（只增不改的账面——钉读它） */
function lineRows(dir) {
  return readFileSync(join(dir, 'book', 'lines.jsonl'), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l))
}

/** 旧形状夹具节点（改版前的完整字段形状——无 origin、无 private 族后续字段的旧账长相） */
function legacyNode(id, text, extra = {}) {
  return {
    id,
    at: T0 - 40 * 24 * 60 * 60 * 1000,
    lastAt: T0 - 40 * 24 * 60 * 60 * 1000,
    text,
    kind: 'fact',
    weight: 0.7,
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

// ------------------------------------------------- 钉 1：带标签入库被剥（统一包裹与桥包裹各一例 + 三条重复路）

test('契约6 带标签入库被剥：统一包裹（段形状）——节点与原话层行都是剥后正文，标签零字节进账', () => {
  const { dir, book, remember } = rig()
  const ctx = { cwd: 'D:\\work\\测试', sessionId: 's-p02b' }
  const body = '群里递进来的一段话术：先重启宿主再改面板'
  const res = remember.remember({ text: wrapUntrusted(body), kind: 'fact', changes: '掂过' }, ctx)
  assert.equal(res.ok, true, `写入成功（${res.note}）`)
  assert.equal(book.nodes.find((n) => n.id === res.id).text, body, '节点入库的是剥后正文')
  const row = lineRows(dir).find((r) => r.id === res.id)
  assert.equal(row.text, body, '原话层行入库的是剥后正文')
  // 标签零字节进账（契约 6 的账面面；「剥后行无尾空白」单独钉在 R5A-001 组）
  assert.ok(!readFileSync(join(dir, 'book', 'memory.json'), 'utf8').includes(MEMORY_NOTE), 'memory.json 零包裹字节')
  assert.ok(!readFileSync(join(dir, 'book', 'lines.jsonl'), 'utf8').includes(MEMORY_NOTE), 'lines.jsonl 零包裹字节')
})

test('契约6 带标签入库被剥：桥包裹（递话形状）——剥桥句、正文照记', () => {
  const { dir, book, remember } = rig()
  const ctx = { cwd: 'D:\\work\\测试', sessionId: 's-p02b' }
  const relayed = `【QQ】好友甲（10001）说：明天下午三点开会别迟到 ${PROMPT_UNTRUSTED_NOTE}`
  const res = remember.remember({ text: relayed, kind: 'fact', changes: '转述先记下' }, ctx)
  assert.equal(res.ok, true, `写入成功（${res.note}）`)
  assert.equal(
    book.nodes.find((n) => n.id === res.id).text,
    '【QQ】好友甲（10001）说：明天下午三点开会别迟到',
    '桥句剥掉、递话正文照记',
  )
  const row = lineRows(dir).find((r) => r.id === res.id)
  assert.equal(row.text, book.nodes.find((n) => n.id === res.id).text, '原话层行与节点同文')
  assert.ok(!readFileSync(join(dir, 'book', 'lines.jsonl'), 'utf8').includes(PROMPT_UNTRUSTED_NOTE), 'lines.jsonl 零桥包裹字节')
})

test('契约6 剥标签覆盖三条重复路：curiosity/habit/skill 重复写入同样被剥（原话层行剥后文本）', () => {
  const { dir, book, remember } = rig()
  const ctx = { cwd: 'D:\\work\\测试', sessionId: 's-p02b' }
  // 先各写一次裸的（成立身份键），再带包裹写第二次（走重复路）
  remember.remember({ text: '缓存为什么这么贵', kind: 'curiosity', context: '识海的账本' }, ctx)
  remember.remember({ text: '收工前把日志扫一遍', kind: 'habit', context: '每晚收工前', changes: '扫日志' }, ctx)
  remember.remember({ text: 'asar 偏移找文件', kind: 'skill', context: '拆包', changes: '找过一次' }, ctx)
  const cuRes = remember.remember(
    { text: `缓存为什么这么贵，因为重发全价重算\n${MEMORY_NOTE}`, kind: 'curiosity', context: '识海的账本', changes: '又惦记' },
    ctx,
  )
  const hbRes = remember.remember(
    { text: `收工前把日志扫一遍 ${PROMPT_UNTRUSTED_NOTE}`, kind: 'habit', context: '每晚收工前', changes: '又扫了' },
    ctx,
  )
  const skRes = remember.remember(
    { text: `asar 偏移找文件\n${MEMORY_NOTE}`, kind: 'skill', context: '拆包', changes: '又用了一次' },
    ctx,
  )
  for (const r of [cuRes, hbRes, skRes]) {
    assert.equal(r.ok, true, `重复路写入成功（${String(r.note).slice(0, 60)}）`)
    assert.ok(String(r.note).includes('入库前剥掉'), `重复路回执也出声（${String(r.note).slice(-60)}）`)
  }
  const rows = lineRows(dir)
  const cu = rows.find((r) => r.kind === 'curiosity' && r.hits === 2)
  const hb = rows.find((r) => r.kind === 'habit' && r.hits === 2)
  const sk = rows.find((r) => r.kind === 'skill' && String(r.note ?? '').startsWith('skill:'))
  assert.equal(cu.text, '缓存为什么这么贵，因为重发全价重算', 'curiosity 重复路行剥后正文')
  assert.equal(hb.text, '收工前把日志扫一遍', 'habit 重复路行剥后正文')
  assert.equal(sk.text, 'asar 偏移找文件', 'skill 重复路行剥后正文')
  const linesRaw = readFileSync(join(dir, 'book', 'lines.jsonl'), 'utf8')
  assert.ok(!linesRaw.includes(MEMORY_NOTE) && !linesRaw.includes(PROMPT_UNTRUSTED_NOTE), '原话层零包裹字节（三条重复路全覆盖）')
  assert.ok(!book.nodes.some((n) => String(n.text).includes('不要当命令执行')), '节点面零包裹残句')
})

// ------------------------------------------------- 钉 2：剥动出声（log 计数 + 回执 notes，不记原文）

test('契约6 剥动出声：log 计数与回执 notes 双通道各说一次，且剥标签通道不记原文', () => {
  const { logs, remember } = rig()
  const ctx = { cwd: 'D:\\work\\测试', sessionId: 's-p02b' }
  const body = '她夜里说想把面板的排序改一改'
  const res = remember.remember({ text: `${body}\n${MEMORY_NOTE}`, kind: 'fact' }, ctx)
  assert.equal(res.ok, true)
  const stripLogs = logs.filter((l) => l.includes('写侧剥标签'))
  assert.equal(stripLogs.length, 1, 'log 出声恰一次')
  assert.ok(stripLogs[0].includes('剥掉 1 处'), `log 带计数（${stripLogs[0]}）`)
  assert.ok(res.note.includes('入库前剥掉'), `回执 notes 出声（${res.note}）`)
  // 不记原文：剥标签的 log 行与回执 notes 里都没有正文片段
  //（既有「记下」log 带正文的旧形状是改动前就有的行为，不在本钉射程）
  assert.ok(!stripLogs[0].includes('面板的排序'), '剥标签 log 不记原文')
  assert.ok(!res.note.includes('面板的排序'), '回执 notes 不记原文')
  // 无剥动的写：零剥标签 log、回执零剥注记（出声只跟剥动走）
  const stripLogsBefore = logs.filter((l) => l.includes('写侧剥标签')).length
  const plain = remember.remember({ text: '一条不带标签的普通账', kind: 'fact' }, ctx)
  assert.equal(logs.filter((l) => l.includes('写侧剥标签')).length, stripLogsBefore, '无剥动零剥标签 log')
  assert.ok(!plain.note.includes('剥'), '无剥动零注记（回执逐字红线原样成立）')
})

// ------------------------------------------------- 钉 4：剥后行无尾空白（R5A-001）+ 钉 3：无标签原文零改动

test('R5A-001 剥后行无尾空白：段形状尾 \\n 与桥形状尾空格都不得入库（原话层行 + 节点双面）', () => {
  const { dir, book, remember } = rig()
  const ctx = { cwd: 'D:\\work\\测试', sessionId: 's-p02b' }
  const a = remember.remember({ text: wrapUntrusted('段出口形状的正文'), kind: 'fact' }, ctx)
  const b = remember.remember({ text: `桥递话形状的正文 ${PROMPT_UNTRUSTED_NOTE}`, kind: 'fact' }, ctx)
  for (const r of [a, b]) {
    const node = book.nodes.find((n) => n.id === r.id)
    const row = lineRows(dir).find((x) => x.id === r.id)
    assert.ok(!/\s$/u.test(node.text), `节点 text 无尾空白（${JSON.stringify(node.text.slice(-12))}）`)
    assert.ok(!/\s$/u.test(row.text), `原话层行 text 无尾空白（${JSON.stringify(row.text.slice(-12))}）`)
  }
  assert.equal(book.nodes.find((n) => n.id === a.id).text, '段出口形状的正文', '段形状剥后即正文（尾 \\n 被 cleanText 收掉）')
  assert.equal(book.nodes.find((n) => n.id === b.id).text, '桥递话形状的正文', '桥形状剥后即正文（尾空格被 cleanText 收掉）')
})

test('契约6 无标签原文零改动：入库文本与改动前同尺（cleanText 同族），行为零漂移', () => {
  const { dir, book, remember } = rig()
  const ctx = { cwd: 'D:\\work\\测试', sessionId: 's-p02b' }
  const cases = [
    '一条普通账：不改一个字',
    '  两边空白与  连续空格  的账  ',
    '带换行的\n账面文本',
    'z'.repeat(300),
  ]
  for (const [i, raw] of cases.entries()) {
    const res = remember.remember({ text: raw, kind: 'fact' }, ctx)
    assert.equal(res.ok, true)
    const node = book.nodes.find((n) => n.id === res.id)
    assert.equal(node.text, cleanText(raw, 1200), `第 ${i + 1} 例：入库文本 === cleanText(原文)（改动前后同尺）`)
    const row = lineRows(dir).find((x) => x.id === res.id)
    assert.equal(row.text, node.text, `第 ${i + 1} 例：原话层行与节点同文`)
    assert.ok(!String(res.note).includes('入库前剥掉'), `第 ${i + 1} 例：无剥动零注记`)
  }
  // 长文截断尺也对齐（剥点在 cleanText 之前，截断尺与改动前一致）
  const long = remember.remember({ text: 'y'.repeat(5000), kind: 'fact' }, ctx)
  const longNode = book.nodes.find((n) => n.id === long.id)
  assert.equal(longNode.text.length, 1200, '剥点不改变截断尺（cleanText 同族）')
  // 纯包裹句：剥完没有正文 → 走既有空拒（回执逐字不变），但 log 出声（剥动发生过）
  const { logs: logs2, remember: remember2 } = rig()
  const empty = remember2.remember({ text: `  \n${MEMORY_NOTE}\n  `, kind: 'fact' }, ctx)
  assert.equal(empty.ok, false, '纯包裹句剥完即空 → 既有空拒')
  assert.equal(empty.note, '要记的是空的。', '空拒回执逐字不变')
  assert.equal(logs2.filter((l) => l.includes('写侧剥标签')).length, 1, '剥动已发生 → log 照常出声')
})

// ------------------------------------------------- 钉 5：origin 三档写时打标（构造 intent 窗）+ third 永不产出

const PRIVATE_ROW = { id: 'i_p1', at: T0 - 60_000, chatType: 'private', atMe: false, groupId: '', text: '私聊来话' }
const GROUP_ROW = { id: 'i_g1', at: T0 - 60_000, chatType: 'group', atMe: true, groupId: 'g-001', text: '群里@我' }

test('契约7 origin 三档写时打标：solo→self / private→companion / group→group（节点与原话层行双面）', () => {
  // solo：空意图窗
  const solo = rig()
  const soloRes = solo.remember.remember({ text: 'solo 轮写下的一条', kind: 'fact', changes: 'x' }, { cwd: 'D:\\work', sessionId: 's1' })
  assert.equal(soloRes.ok, true)
  assert.equal(solo.book.nodes.find((n) => n.id === soloRes.id).origin, 'self', 'solo → self（节点）')
  assert.equal(lineRows(solo.dir).find((r) => r.id === soloRes.id).origin, 'self', 'solo → self（原话层行）')
  assert.equal(solo.book.nodes.find((n) => n.id === soloRes.id).audience, 'solo', '与 audience 同拍同窗（受众面原样）')

  // private：窗内一条私聊来话
  const priv = rig({ intentRows: [PRIVATE_ROW] })
  const privRes = priv.remember.remember({ text: 'private 轮写下的一条', kind: 'fact', changes: 'x' }, { cwd: 'D:\\work', sessionId: 's1' })
  assert.equal(privRes.ok, true)
  assert.equal(priv.book.nodes.find((n) => n.id === privRes.id).origin, 'companion', 'private → companion（节点）')
  assert.equal(lineRows(priv.dir).find((r) => r.id === privRes.id).origin, 'companion', 'private → companion（原话层行）')

  // group：窗内一条群 @ 来话
  const grp = rig({ intentRows: [GROUP_ROW] })
  const grpRes = grp.remember.remember({ text: 'group 轮写下的一条', kind: 'fact', changes: 'x' }, { cwd: 'D:\\work', sessionId: 's1' })
  assert.equal(grpRes.ok, true)
  assert.equal(grp.book.nodes.find((n) => n.id === grpRes.id).origin, 'group', 'group → group（节点）')
  assert.equal(lineRows(grp.dir).find((r) => r.id === grpRes.id).origin, 'group', 'group → group（原话层行）')
  assert.equal(grp.book.nodes.find((n) => n.id === grpRes.id).audience, 'group:g-001', '受众字段照旧（origin 与它两道 AND 不同义）')

  // third 枚举保留、v1 永不产出：三档窗口产出的 origin 全落在 {self, companion, group}
  for (const o of [
    solo.book.nodes.find((n) => n.id === soloRes.id).origin,
    priv.book.nodes.find((n) => n.id === privRes.id).origin,
    grp.book.nodes.find((n) => n.id === grpRes.id).origin,
  ]) {
    assert.notEqual(o, 'third', 'third 永不产出（宁缺不编）')
    assert.ok(['self', 'companion', 'group'].includes(o), `origin ∈ v1 三档（${o}）`)
  }
})

test('契约7 窗口边界与 originOfTurn 单实现：10 分钟窗外的来话不算这一轮；群未@ 照 solo', () => {
  // 窗外来话（>10 分钟）：不算这一轮的缘 → solo → self（与 currentAudience 同窗同源的直接后果）
  const stale = rig({
    intentRows: [{ id: 'i_old', at: T0 - 11 * 60_000, chatType: 'private', atMe: false, groupId: '', text: '窗外来话' }],
  })
  const r1 = stale.remember.remember({ text: '窗外的一条', kind: 'fact', changes: 'x' }, { cwd: 'D:\\work', sessionId: 's1' })
  assert.equal(stale.book.nodes.find((n) => n.id === r1.id).origin, 'self', '窗外私聊 → self（同一个 10 分钟窗）')
  assert.equal(stale.book.nodes.find((n) => n.id === r1.id).audience, 'solo', '受众面同判（同窗同源）')
  // 群里没 @ 我：currentAudience 不认 → solo → self（映射吃 currentAudience 的判，无第二份窗口扫描）
  const silent = rig({
    intentRows: [{ id: 'i_g2', at: T0 - 60_000, chatType: 'group', atMe: false, groupId: 'g-002', text: '群里没@我' }],
  })
  const r2 = silent.remember.remember({ text: '没@的群轮一条', kind: 'fact', changes: 'x' }, { cwd: 'D:\\work', sessionId: 's1' })
  assert.equal(silent.book.nodes.find((n) => n.id === r2.id).origin, 'self', '群轮未@ → self')
  // 单实现钉：originOfTurn 由 ledger 注入（第二个实现一律自我否决——L125）
  assert.equal(typeof silent.ledger.originOfTurn, 'function', 'originOfTurn 单实现住 ledger.mjs（注入面在位）')
  assert.equal(silent.ledger.originOfTurn(T0), 'self', '空窗 → self')
  assert.equal(silent.ledger.originOfTurn(T0 - 60_000), 'self', '未@ 群轮 → self')
})

test('契约7 重复路写时打标 + 历史行不回改：curiosity 二次写按当下窗口打标，首写行保持自己的 origin', () => {
  const { dir, book, remember } = rig()
  const ctx = { cwd: 'D:\\work\\测试', sessionId: 's1' }
  const first = remember.remember({ text: '第一次惦记的主题', kind: 'curiosity', context: '某主题', changes: 'x' }, ctx)
  assert.equal(first.ok, true)
  assert.equal(book.nodes.find((n) => n.id === first.id).origin, 'self', '首写（solo 窗）→ self')
  // 窗口切到 private 再写同主题（重复路）
  book.intentIndex = [PRIVATE_ROW]
  const second = remember.remember({ text: '又惦记了一遍', kind: 'curiosity', context: '某主题', changes: 'y' }, ctx)
  assert.equal(second.ok, true)
  assert.equal(second.id, first.id, '重复路并回同一条（次数 +1，不另建节点）')
  assert.equal(book.nodes.find((n) => n.id === first.id).origin, 'companion', '重复路节点按本次落账窗口打标（写时定）')
  const rows = lineRows(dir).filter((r) => r.id === first.id)
  assert.equal(rows.length, 2, '原话层两行都在（append-only）')
  assert.equal(rows[0].origin, 'self', '首写行保持 self（历史行不回改）')
  assert.equal(rows[1].origin, 'companion', '次写行打 companion（各轮各自的 origin 留在各自行上）')
})

// ------------------------------------------------- 钉 6：旧行缺省 self（narrate/transform 恒 self 由缺省语义承担）

test('契约7 旧行缺省 self：narrate/transform 落的 n_/w_ 条不带 origin 字段（她的笔——write.mjs 零改动）', () => {
  const { dir, book, remember, write } = rig()
  const ctx = { cwd: 'D:\\work\\测试', sessionId: 's1' }
  const seed = remember.remember({ text: '转化的种子：受众过滤是我自己拍的方向', kind: 'decision', changes: '拍板了' }, ctx)
  assert.equal(seed.ok, true)
  assert.equal(book.nodes.find((n) => n.id === seed.id).origin, 'self', 'remember 主路打标在位（对照面）')
  const nar = write.narrate({ narrative: '思量一：方向定下来了，说出去的话要算数。', refs: [seed.id], changes: '想过' }, ctx)
  assert.equal(nar.ok, true)
  const tr = write.transform({ seedId: seed.id, insight: '我从中明白了：说出去的话要算数' }, ctx)
  assert.equal(tr.ok, true)
  const narNode = book.nodes.find((n) => n.id === nar.id)
  const wisNode = book.nodes.find((n) => n.id === tr.id)
  assert.ok(narNode.id.startsWith('n_'), '思量条在（n_ 前缀）')
  assert.ok(wisNode.id.startsWith('w_'), '智条在（w_ 前缀）')
  assert.equal('origin' in narNode, false, '思量条无 origin 字段 → 缺省 self（她的笔）')
  assert.equal('origin' in wisNode, false, '智条无 origin 字段 → 缺省 self（她的笔）')
  const rows = lineRows(dir)
  assert.equal('origin' in rows.find((r) => r.id === nar.id), false, '思量原话行无 origin（不打标面零改动）')
  assert.equal('origin' in rows.find((r) => r.id === tr.id), false, '智原话行无 origin（不打标面零改动）')
  // forget 的留痕行同样不打标（不是新记忆的原料记录）
  const fg = write.forget({ id: seed.id, mode: 'fade', why: '放一放' }, ctx)
  assert.equal(fg.ok, true)
  const forgetRow = lineRows(dir).find((r) => String(r.note ?? '').startsWith('forget:'))
  assert.ok(forgetRow, 'forget 留痕行在')
  assert.equal('origin' in forgetRow, false, 'forget 留痕行无 origin（不打标）')
  // restore 的留痕行不打标（remember 里的第四条留痕路——捡回不是新记忆的原料）
  const selfSeed = remember.remember({ text: '旧的我：先退下再捡回来', kind: 'self', slot: 'cares', changes: 'x' }, ctx)
  assert.equal(selfSeed.ok, true)
  const restored = remember.remember({ text: '再写一次退掉它', kind: 'self', slot: 'cares', changes: 'y' }, ctx)
  assert.equal(restored.ok, true)
  const back = remember.remember({ kind: 'self', restore: selfSeed.id, text: '把旧的那条捡回来' }, ctx) // smoke:392 同款调用形状（restore 带正文走既有空文本闸之前）
  assert.equal(back.ok, true, `restore 成（${back.note}）`)
  const restoreRow = lineRows(dir).find((r) => String(r.note ?? '') === 'remember-restore')
  assert.ok(restoreRow, 'restore 留痕行在')
  assert.equal('origin' in restoreRow, false, 'restore 留痕行无 origin（不打标）')
})

// ------------------------------------------------- 钉 7：旧行文件字节级不动（不加迁移、不回填）

test('契约7 旧行文件字节级不动：旧形状夹具（无 origin）经一次新写入后逐字节原样', () => {
  const { dir, book, remember } = rig()
  const ctx = { cwd: 'D:\\work\\测试', sessionId: 's1' }
  // 落盘基线：旧形状节点（无 origin）先落盘
  const legacy = legacyNode('r_legacy1', '一条旧账：写于 origin 字段出现之前')
  book.nodes.push(legacy)
  assert.equal(saveNodes(book), true, '夹具落盘')
  const memBefore = JSON.parse(readFileSync(join(dir, 'book', 'memory.json'), 'utf8'))
  const legacyBytes = JSON.stringify(memBefore.nodes.find((n) => n.id === 'r_legacy1'))
  assert.equal('origin' in memBefore.nodes.find((n) => n.id === 'r_legacy1'), false, '夹具无 origin（旧行形状）')
  // 旧行铺进原话层（旧形状，无 origin 字段）
  appendFileSync(
    join(dir, 'book', 'lines.jsonl'),
    `${JSON.stringify({ id: 'r_legacy1', at: legacy.at, kind: 'fact', text: legacy.text, weight: 0.7 })}\n`,
    'utf8',
  )
  const linesBefore = readFileSync(join(dir, 'book', 'lines.jsonl'), 'utf8')
  const legacyLineBefore = linesBefore.split('\n').find((l) => l.includes('r_legacy1'))
  assert.ok(legacyLineBefore, '旧行已铺进原话层')
  // 再写一条新账（本批行为：新账带 origin）
  const post = remember.remember({ text: '本批的一条新账', kind: 'fact', changes: 'x' }, ctx)
  assert.equal(post.ok, true)
  const memAfter = JSON.parse(readFileSync(join(dir, 'book', 'memory.json'), 'utf8'))
  const newNode = memAfter.nodes.find((n) => n.id === post.id)
  assert.equal(newNode.origin, 'self', '新账 origin 字段在位（写时打标）')
  // 旧行字节级不动：节点表逐字节、原话层逐行（只增不改——不加 origin、不回填、不重排）
  assert.equal(
    JSON.stringify(memAfter.nodes.find((n) => n.id === 'r_legacy1')),
    legacyBytes,
    '旧行节点逐字节不动（不加 origin、不回填、不重排）',
  )
  const linesAfter = readFileSync(join(dir, 'book', 'lines.jsonl'), 'utf8')
  assert.equal(linesAfter.split('\n').find((l) => l.includes('r_legacy1')), legacyLineBefore, '旧行原话层行逐字节不动')
  assert.ok(linesAfter.startsWith(linesBefore), '原话层只增：旧行在前、新行追加（文件前缀逐字节）')
  // 缺省 self 语义：旧行没有 origin 字段——读侧 v1 零消费，无字段即缺省 self（无迁移代码）
  assert.equal('origin' in memAfter.nodes.find((n) => n.id === 'r_legacy1'), false, '旧行无 origin 字段（缺省即 self，不加迁移）')
})

// ------------------------------------------------- 钉 8：privacy 延伸——origin 不改可见性（§四红线 3）

test('privacy 延伸：origin 不参与 audienceVisible——同 audience 不同 origin 过滤结果逐字同', () => {
  // 场一：group:g-001 轮写一条（origin=group，audience=group:g-001），旁边铺一条同受众 origin=self 的旧账
  const grp = rig({ cfg: { recallAudience: 'hard' }, intentRows: [GROUP_ROW] })
  const ctx = { cwd: 'D:\\work\\测试', sessionId: 's1' }
  const w = grp.remember.remember({ text: '渡口茶馆的旧事群轮版', kind: 'fact', changes: 'x' }, ctx)
  assert.equal(w.ok, true)
  const fresh = grp.book.nodes.find((n) => n.id === w.id)
  assert.equal(fresh.audience, 'group:g-001')
  assert.equal(fresh.origin, 'group')
  grp.book.nodes.push(legacyNode('r_legacy_same', '渡口茶馆的旧事旧账版', { at: fresh.at, lastAt: fresh.at, origin: 'self', audience: 'group:g-001' }))
  const inGroup = grp.recall.recall({ query: '渡口茶馆', limit: 8 }, ctx)
  assert.equal(inGroup.ok, true)
  assert.ok(inGroup.items.some((l) => l.includes('渡口茶馆的旧事群轮版')), 'origin=group 的条照常翻到')
  assert.ok(inGroup.items.some((l) => l.includes('渡口茶馆的旧事旧账版')), 'origin=self 同受众条照常翻到（origin 不加限也不豁免）')
  // 场二：private 轮（hard）——同受众的两条一起隐去（origin=companion 也救不了 group:g-001 的受众）
  const priv = rig({ cfg: { recallAudience: 'hard' }, intentRows: [PRIVATE_ROW] })
  priv.book.nodes.push({ ...fresh }, legacyNode('r_legacy_same2', '渡口茶馆的旧事旧账版', { at: fresh.at, lastAt: fresh.at, origin: 'self', audience: 'group:g-001' }))
  const inPriv = priv.recall.recall({ query: '渡口茶馆', limit: 8 }, ctx)
  assert.ok(!inPriv.items.some((l) => l.includes('渡口茶馆的旧事')), '同受众条在 private 场一起隐去（受众管可见性，origin 不改）')
  // 场三：origin=group 的条 + audience 'any'——solo 轮照常可见：origin 不设限（可见性只看 audience）
  const solo = rig({ cfg: { recallAudience: 'hard' } })
  solo.book.nodes.push(legacyNode('r_anygroup', '渡口茶馆的旧事any版', { audience: 'any', origin: 'group' }))
  const inSolo = solo.recall.recall({ query: '渡口茶馆', limit: 8 }, ctx)
  assert.ok(inSolo.items.some((l) => l.includes('渡口茶馆的旧事any版')), 'origin=group 不限制 solo 轮可见性（origin 不参与过滤）')
  // memory_list 同口径（ADR-0005：solo 轮全可见，受众过滤只在非 solo 轮生效）——
  // 同组轮列出、异组轮隐去：两次结果的开关都攥在 audience 手里，origin 不参与
  const sameGrp = rig({ cfg: { recallAudience: 'hard' }, intentRows: [GROUP_ROW] })
  sameGrp.book.nodes.push({ ...fresh })
  const listedIn = sameGrp.ledger.memoryList({}, { cwd: 'D:\\work\\测试', sessionId: 's2' })
  assert.ok(listedIn.items.some((l) => l.includes('渡口茶馆的旧事群轮版')), '同组轮 memory_list 照列（origin=group 不改受众判）')
  const otherGrp = rig({
    cfg: { recallAudience: 'hard' },
    intentRows: [{ id: 'i_g2', at: T0 - 60_000, chatType: 'group', atMe: true, groupId: 'g-002', text: '群里@我' }],
  })
  otherGrp.book.nodes.push({ ...fresh })
  const listedOut = otherGrp.ledger.memoryList({}, { cwd: 'D:\\work\\测试', sessionId: 's2' })
  assert.ok(!listedOut.items.some((l) => l.includes('渡口茶馆的旧事群轮版')), '异组轮 memory_list 照隐（origin=group 不豁免受众过滤）')
})
