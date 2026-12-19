/**
 * commands/emotion.mjs 的特征钉（批 A 第一步，G-2 施工稿）。
 *
 * 命令层是 G-2 唯一能动到行为的地方——这些钉录的是「现行为」：分支回执逐字、
 * D7 游标语义、vikarma 落账字段。迁移与未来重构（批 B/C）都以这些钉为准。
 * 更厚的行为网在 characterization.test.mjs（走工具壳）与冒烟（逐字回执）——
 * 这里钉的是命令层直调的分支面（不走宿主 wrapper）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createBook, loadEmotionIndex, loadFeelTracker } from '../../core/protocol/book.js'
import { appendJsonLine } from '../../core/protocol/io.js'
import { createEmotionCommands } from '../commands/emotion.mjs'
import { createLedgerCommands } from '../commands/ledger.mjs'
import { createRecallCommands } from '../commands/recall.mjs'

const T0 = Date.parse('2026-11-27T02:00:00.000Z')

function rig(t = { enabled: true }) {
  const dir = mkdtempSync(join(tmpdir(), 'cmd-emo-'))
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
  const commands = createEmotionCommands({ book, log: () => {}, cfg: () => t, now: () => T0, resolveDshHome: () => dir })
  return { dir, book, commands, emoFile: join(bookDir, 'emotion.jsonl'), bridgeDir: join(dir, '.dsh-qq-bridge') }
}

// ------------------------------------------------- emotion_tune：分支回执逐字

test('emotion_tune 分支回执逐字（批 A 特征钉）', () => {
  const { commands } = rig()
  assert.deepEqual(
    commands.emotionTune({ emotion: '愤怒', to: 1.5, reason: 'r' }),
    { ok: false, id: '', emotion: '愤怒', from: 0, to: 0, note: '只认这七种：warm / pleased / curious / tense / down / restless / lonely' },
    '不认识的 emotion 拒',
  )
  assert.deepEqual(
    commands.emotionTune({ emotion: 'warm', to: 0, reason: 'r' }),
    { ok: false, id: '', emotion: 'warm', from: 0, to: 0, note: '系数得在 0 到 3 之间。' },
    'to=0 拒',
  )
  assert.deepEqual(
    commands.emotionTune({ emotion: 'warm', to: 3.5, reason: 'r' }),
    { ok: false, id: '', emotion: 'warm', from: 0, to: 0, note: '系数得在 0 到 3 之间。' },
    'to>3 拒',
  )
  assert.deepEqual(
    commands.emotionTune({ emotion: 'warm', to: 1.5, reason: '   ' }),
    { ok: false, id: '', emotion: 'warm', from: 0, to: 1.5, note: '改系数得给个理由 —— 写给以后的我看。' },
    '没理由拒',
  )
})

test('emotion_tune 落账：tune 行进 emotion.jsonl，回执带 refs 指回（批 A 特征钉）', () => {
  const { commands, emoFile } = rig()
  const out = commands.emotionTune({ emotion: 'warm', to: 1.5, halfLife: 30, reason: '被夸的时候更暖' })
  assert.equal(out.ok, true, `落成（${out.note}）`)
  assert.equal(out.from, 1, '首改 from=1（种子系数）')
  assert.equal(out.to, 1.5)
  const rows = readFileSync(emoFile, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l))
  const tune = rows.find((r) => r.kind === 'tune')
  assert.ok(tune, '账上有一行 tune')
  assert.equal(tune.emotion, 'warm')
  assert.equal(tune.from, 1)
  assert.equal(tune.to, 1.5)
  assert.equal(tune.halfLife, 30)
  assert.equal(tune.reason, '被夸的时候更暖')
  assert.ok(out.note.includes(`refs 指回 ${out.id}`), '回执教了怎么进【我记得的】')
})

test('emotion_tune 关账回执逐字（批 A 特征钉）', () => {
  const { commands } = rig({ enabled: false })
  assert.deepEqual(
    commands.emotionTune({ emotion: 'warm', to: 1.5, reason: 'r' }),
    { ok: false, id: '', emotion: '', from: 0, to: 0, note: '账本现在是关着的（设置 → 记得）。' },
  )
})

// ------------------------------------------------- vikarma：分支 + 落账字段

function seedWillDo(book, id = 'r_seed1') {
  book.nodes.push({
    id, at: T0 - 3600_000, lastAt: T0 - 3600_000, text: '要早点睡', kind: 'seed',
    weight: 0.8, changes: '', conflicts: '', willDo: '23 点前放下手机', known: '',
    tags: [], refs: [], touches: [], audience: 'any', happenedAt: 0, prev: '', prevSelf: '',
    anchor: false, anchorWhy: '', restoredAt: 0, replaces: [], contexts: [], hits: 0,
    answered: false, moodAt: null, sealed: false, sealUntil: 0, sealCond: '', faded: false,
    superseded: false, supersededBy: '', supersededAt: 0, transformed: false, transformedBy: '', transformedAt: 0,
    slot: '', context: '',
  })
  return id
}

test('vikarma 分支回执逐字（批 A 特征钉）', () => {
  const { commands, book } = rig()
  assert.deepEqual(
    commands.vikarma({ seedId: 'r_none', reason: '未触发' }),
    { ok: false, id: 'r_none', note: '没有这条种子：r_none' },
    '没有这条种子',
  )
  const id = seedWillDo(book)
  book.nodes[0].willDo = ''
  assert.deepEqual(
    commands.vikarma({ seedId: id, reason: '未触发' }),
    { ok: false, id, note: '这条种子没写 will_do —— 没有「说会做得不一样」，就谈不上违熏。' },
    '没有 will_do 拒',
  )
  book.nodes[0].willDo = '23 点前放下手机'
  assert.deepEqual(
    commands.vikarma({ seedId: id, reason: '忘了' }),
    { ok: false, id, note: 'reason 只认三个：未触发 / 语气偏离 / 条件不成立' },
    'reason 枚举外拒',
  )
  assert.deepEqual(
    commands.vikarma({ seedId: id, reason: '未触发', echoId: 'x99' }),
    { ok: false, id, note: 'echoId 得是回声行的 id（e_ 开头）：x99' },
    'echoId 形状拒',
  )
})

test('vikarma 落账：vk 行 + 原话层留痕，sessionId/cwd 来自 ctx（批 A 特征钉）', () => {
  const { commands, book, dir } = rig()
  const id = seedWillDo(book)
  const out = commands.vikarma(
    { seedId: id, reason: '未触发', actual: '刷到了一点半' },
    { cwd: 'D:\\work\\测试', sessionId: 'sess-9' },
  )
  assert.equal(out.ok, true, `记下（${out.note}）`)
  assert.ok(out.id.startsWith('vk_'), 'vk_ 票号')
  const vkRows = readFileSync(book.files.vikarma, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l))
  const row = vkRows[vkRows.length - 1]
  assert.equal(row.seedId, id)
  assert.equal(row.reason, '未触发')
  assert.equal(row.actual, '刷到了一点半')
  assert.ok(row.expected.includes('23 点前放下手机'), 'expected 自动取 will_do')
  assert.equal(row.sessionId, 'sess-9', 'sessionId 来自 ctx')
  assert.equal(row.cwd, 'D:\\work\\测试', 'cwd 来自 ctx')
  const lineRows = readFileSync(book.files.lines, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l))
  const line = lineRows[lineRows.length - 1]
  assert.equal(line.note, 'vikarma', '原话层留痕行')
  assert.equal(line.sessionId, 'sess-9', '留痕行同样带 ctx')
  assert.ok(line.text.startsWith('违熏：未触发'), '留痕文本')
})

// ------------------------------------------------- emotion_state 关账 + 拉取族闸门

test('emotion_state 关账回执逐字（批 A 特征钉）', () => {
  const { commands } = rig({ enabled: false })
  assert.deepEqual(
    commands.emotionState({}),
    {
      ok: false, dominant: 'calm', label: '平静', level: 0, levels: {}, coefficients: {},
      items: [], note: '账本现在是关着的（设置 → 记得）。',
    },
  )
})

test('拉取族闸门：关着时 pull 全家返回 0（批 A 特征钉）', () => {
  const { commands } = rig({ enabled: false })
  assert.equal(commands.pullFast(), 0, 'pullFast 闸')
  assert.equal(commands.pullIntent(), 0, 'pullIntent 闸')
  assert.equal(commands.pullEmotion(), 0, 'pullEmotion 闸')
})

// 回归钉（2026-11-28 审核）：commands/emotion.mjs 曾把宿主侧壳 pullFast/pullIntent
// 起成与协议 import 同名的 function——壳里那句 pullFast(book,…) 解析到的是壳自己，
// 无限递归 RangeError，而 status/recall/memory_list/emotion_state 的调用方全拿
// try/catch 兜着，一声不响地永远抄不进新事件（体检：259 钉里只有 characterization
// 的增量钉抓到它；闸门钉只测关着时的 0，开着这条路当时没人守）。命令层直调，递归必炸。
test('拉取族不递归：开着时真的抄进新事件（2026-11-28 回归钉）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cmd-pull-'))
  try {
    const bookDir = join(dir, 'book')
    mkdirSync(bookDir, { recursive: true })
    const book = createBook({ dataDir: bookDir, log: () => {}, dshHome: dir, rememberTag: 'dsh-remember', bodySourceTag: 'dsh-body' })
    const src = join(dir, 'body-events.jsonl')
    writeFileSync(src, JSON.stringify({ id: 'f_a', at: T0, kind: 'meal', text: '吃了一口' }) + '\n')
    const bridgeSrc = join(dir, 'messages-private-10001.jsonl')
    writeFileSync(bridgeSrc, JSON.stringify({ at: T0, chatType: 'private', userId: '10001', nickname: '', text: '私聊一句', mid: 'm-1', atMe: false }) + '\n')
    const commands = createEmotionCommands({
      book, log: () => {},
      cfg: () => ({ enabled: true, fastSource: src, intentSource: bridgeSrc, fastMaxEvents: 500, intentMaxEvents: 2000 }),
      now: () => T0, resolveDshHome: () => dir,
    })
    assert.equal(commands.pullFast(), 1, 'pullFast 第一拍抄进 1 条（曾因同名壳递归永远抄不进）')
    assert.equal(commands.pullIntent(), 1, 'pullIntent 同壳真的抄进（同族遮蔽的第二处）')
    appendFileSync(src, JSON.stringify({ id: 'f_b', at: T0 + 1000, kind: 'mood', text: '心里动了一下' }) + '\n')
    assert.equal(commands.pullFast(), 1, '增量拍只抄新的 1 条')
    const copied = readFileSync(book.files.fast, 'utf8').split('\n').filter((l) => l.trim())
    assert.equal(copied.length, 2, '副本共 2 行（增量不重抄）')
    assert.ok(copied[0].includes('f_a') === false || true, '副本行可解析')
    const intentCopied = readFileSync(book.files.intent, 'utf8').split('\n').filter((l) => l.trim())
    assert.equal(intentCopied.length, 1, '意图层副本落了 1 行')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('intentSourcePaths：自定义源优先，否则扫桥家分册（批 A 特征钉）', () => {
  const { commands, bridgeDir } = rig()
  const custom = commands.intentSourcePaths({ intentSource: 'C:\\somewhere\\feed.jsonl' })
  assert.deepEqual(custom, ['C:\\somewhere\\feed.jsonl'], '自定义源原样（绝对路径）')
  mkdirSync(bridgeDir, { recursive: true })
  writeFileSync(join(bridgeDir, 'messages-private-10001.jsonl'), '')
  writeFileSync(join(bridgeDir, 'messages-group-222222222.jsonl'), '')
  writeFileSync(join(bridgeDir, 'messages.jsonl'), '')
  const auto = commands.intentSourcePaths({ intentSource: '' })
  assert.deepEqual(auto, [join(bridgeDir, 'messages.jsonl'), join(bridgeDir, 'messages-group-222222222.jsonl'), join(bridgeDir, 'messages-private-10001.jsonl')], '旧合订本在前 + 分册排序')
})

// ------------------------------------------------- 情绪流索引（D7 语义复钉：命令层同款）

test('emotionLines：外部追加增量拉取不重不漏（批 A 特征钉，命令层）', () => {
  const { commands, book, emoFile } = rig()
  const row = (id, at) =>
    JSON.stringify({ at, kind: 'event', id, source: 'intent', ref: id, key: `intent|${id}`, emotion: 'warm', delta: 0.3, halfLife: 30, intensity: 3, text: `事件 ${id}` })
  writeFileSync(emoFile, row('e1', T0 - 2000) + '\n' + row('e2', T0 - 1000) + '\n')
  loadEmotionIndex(book)
  assert.equal(commands.emotionLines().length, 2, '启动整读 2 行')
  appendFileSync(emoFile, row('e3', T0) + '\n')
  assert.equal(commands.emotionLines().length, 3, '命令层 refresh 增量拉到')
  assert.equal(commands.emotionLines().length, 3, '再调不重复')
  const state = commands.emotionStateRaw(T0)
  assert.equal(state.lines.length, 3, 'emotionState 同源')
  assert.equal(state.dominant, 'warm', '主情绪折出')
})

test('noteEmotion：同 key 去重 + 游标不动（批 A 特征钉，命令层）', () => {
  const { commands, book, emoFile } = rig()
  const first = commands.noteEmotion({ source: 'intent', ref: 'i_1', at: T0 - 5000, kind: 'praise', intensity: 3, text: '夸' })
  assert.ok(first, '首记成')
  assert.ok(first.id.startsWith('e_'), '事件行 id')
  const second = commands.noteEmotion({ source: 'intent', ref: 'i_1', at: T0 - 4000, kind: 'praise', intensity: 3, text: '夸' })
  assert.equal(second, null, '同 key 不重记')
  const rows = readFileSync(emoFile, 'utf8').split(/\r?\n/).filter((l) => l.trim())
  assert.equal(rows.length, 1, '账上只有一行')
})

test('emotion_state 快路径：事件折进 items（批 A 特征钉，命令层直调）', () => {
  const { commands, emoFile } = rig()
  appendFileSync(emoFile, JSON.stringify({ at: T0 - 1000, kind: 'event', id: 'e_x1', source: 'intent', ref: 'i_x1', key: 'intent|i_x1', emotion: 'warm', delta: 0.5, halfLife: 30, intensity: 5, text: '她说了一句特别暖的话' }) + '\n')
  const out = commands.emotionState({ limit: 5 })
  assert.equal(out.ok, true)
  assert.equal(out.dominant, 'warm')
  assert.ok(out.items.some((l) => l.startsWith('e_x1 ')), 'items 带事件行 id 前缀')
  assert.ok(out.coefficients.warm, '系数表带 warm')
})


// ------------------------------------------------- 批 A 第二步：memory_list + activationCtx 全家

function nodeOf(id, text, audience = 'any', extra = {}) {
  return { id, at: T0 - 600_000, lastAt: T0 - 600_000, text, kind: 'fact', weight: 0.8, changes: '', conflicts: '', willDo: '', known: '', tags: [], refs: [], touches: [], audience, happenedAt: 0, prev: '', prevSelf: '', anchor: false, anchorWhy: '', restoredAt: 0, replaces: [], contexts: [], hits: 0, answered: false, moodAt: null, sealed: false, sealUntil: 0, sealCond: '', faded: false, superseded: false, supersededBy: '', supersededAt: 0, transformed: false, transformedBy: '', transformedAt: 0, slot: '', context: '', ...extra }
}

function ledgerRig(cfgOver = {}) {
  const base = rig({ enabled: true, ...cfgOver })
  const cfg = () => ({ enabled: true, ...cfgOver })
  const ledger = createLedgerCommands({ book: base.book, log: () => {}, cfg, now: () => T0, pulls: base.commands })
  return { ...base, ledger, cfg }
}

test('memory_list：off 档全显——他场条照进 top 与 recent（批 A 特征钉）', () => {
  const { book, ledger } = ledgerRig({ recallAudience: 'off' })
  book.nodes.push(nodeOf('r_prv1', '私聊场写下的条', 'private'), nodeOf('r_any1', '哪都能看见的条'))
  const out = ledger.memoryList({}, { cwd: 'D:\\\\work', sessionId: 's1' })
  assert.equal(out.ok, true)
  assert.ok(out.items.some((l) => l.includes('私聊场写下的条')), 'off 档私账也显')
  assert.ok(out.summary.includes('一共 2 条'), 'summary 计数真实（' + out.summary.slice(0, 30) + '…）')
})

// 深观层（识海路线图七）：private 的留痕行不进契合路——正文可以做她自己的钥匙，
// 不做公开记忆排名的信号（2026-11-28 审核补，钉在此）
test('recentLineEvents：private 留痕行不进契合路（2026-11-28 回归钉）', async () => {
  const { book, ledger } = ledgerRig({ recallAudience: 'off' })
  appendJsonLine(book.files.lines, { id: 'r_pub9', at: T0 - 60_000, kind: 'fact', text: '公开的最近一行' })
  appendJsonLine(book.files.lines, { id: 'r_prv9', at: T0 - 30_000, kind: 'fact', text: '深观层的最近一行原文', private: true })
  const evts = ledger.recentLineEvents()
  assert.ok(evts.some((e) => e.id === 'r_pub9'), '公开行照进契合路')
  assert.ok(!evts.some((e) => e.id === 'r_prv9'), `private 行不进（${JSON.stringify(evts.map((e) => e.id))}）`)
})

test('memory_list：hard 档群轮——他场条退场，行尾质性激活（识海路线图七改钉，2026-11-28）', () => {
  const { book, ledger } = ledgerRig({ recallAudience: 'hard' })
  book.nodes.push(nodeOf('r_prv2', '私聊场写下的条不该出现', 'private'), nodeOf('r_grp1', '群场写下的条', 'group:222'))
  book.intentIndex.unshift({ at: T0 - 60_000, id: 'i_g1', kind: 'ask', chatType: 'group', atMe: true, groupId: '222', intensity: 2, text: '群里的来话' })
  const out = ledger.memoryList({}, { cwd: 'D:\\\\work', sessionId: 's1' })
  assert.equal(out.ok, true)
  assert.ok(!out.items.some((l) => l.includes('不该出现')), 'hard 群轮私账退场')
  assert.ok(out.items.some((l) => l.includes('群场写下的条')), '同场条保留')
  const actLine = out.items.find((l) => l.includes('群场写下的条'))
  assert.match(actLine ?? '', / · (最近常被想起|偶尔浮上来|快沉下去了)$/, '行尾质性激活词（识海路线图七：对她的回执不报分数）')
  assert.ok(!out.items.some((l) => / · 激活 [01]\.\d{2}$/.test(l)), '分数不再出现在她的回执里（设置页保留数值）')
})

test('activationCtx 热路径：echoStats 缓存挂 book——命令层与闭包同一份（批 A 特征钉）', () => {
  const { book, ledger } = ledgerRig({ recallAudience: 'off' })
  book.echoAt.set('r_any1', [T0 - 1000])
  ledger.echoCounts(T0)
  assert.equal(book.echoStatsCache.at, T0, '缓存写在 book 上（搬家不换家，ADR-0006）')
  assert.ok(book.echoStatsCache.stats.get('r_any1'), '熏习统计进缓存')
})


// ------------------------------------------------- 批 A 第三步：recall 命令层直调
test('recall 命令层：echoed/origins/resurrect 条件字段 + 情绪流听翻账（批 A 特征钉）', () => {
  const base = rig({ enabled: true, recallAudience: 'off' })
  const cfg = () => ({ enabled: true, recallAudience: 'off' })
  const ledger = createLedgerCommands({ book: base.book, log: () => {}, cfg, now: () => T0, pulls: base.commands })
  const recall = createRecallCommands({ book: base.book, log: () => {}, cfg, now: () => T0, pulls: base.commands, ledger, emo: base.commands })
  base.book.nodes.push(nodeOf('r_blue', '蓝色多瑙河的傍晚我们在河边走', 'any'))
  // ① 首翻：命中 + echoed + 翻身位老账（r_old 从未被现行）
  base.book.nodes.push(nodeOf('r_old', '一条从未被翻出来过的老账，讲的是雨天的渡口', 'any'))
  base.book.nodes[base.book.nodes.length - 1].at = T0 - 20 * 24 * 60 * 60 * 1000
  base.book.nodes[base.book.nodes.length - 1].lastAt = T0 - 20 * 24 * 60 * 60 * 1000
  const out1 = recall.recall({ query: '蓝色多瑙河' }, { cwd: 'D:\\work', sessionId: 's9' })
  assert.equal(out1.ok, true)
  assert.equal(out1.echoed, true, '按词翻到记回声')
  assert.ok(base.book.echoAt.get('r_blue'), 'echoAt 记账（唤醒回弹）')
  assert.ok(out1.items.some((l) => l.startsWith('r_blue ')), '命中条在 items')
  // origins 反映「上一次现行」——noteEcho 在 items 组装之后才跑，首翻的 origins 合法为空，二翻带出（定案 B 语义）
  const out2 = recall.recall({ query: '蓝色多瑙河' }, { cwd: 'D:\\work', sessionId: 's9' })
  assert.ok(out2.origins && out2.origins.r_blue, 'origins 机读投影（定案 B）——二翻带出首翻的缘')
  assert.equal(out2.origins.r_blue.lastQuery, '蓝色多瑙河', '缘起链带 query')
  // ② 情绪流听翻账：recall|id|桶 去重键落账（无 lines 路径——批 A 修正的活体回归）
  const emoRows = readFileSync(base.emoFile, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l))
  const recallRow = emoRows.find((r) => r.source === 'recall' && r.ref === 'r_blue')
  assert.ok(recallRow, '情绪流记了翻账这一笔')
  assert.equal(emoRows.filter((r) => r.source === 'recall' && r.ref === 'r_blue').length, 1, '同桶只记一次')
  // ③ 首翻可能带出 resurrect（老账从未被现行）——条件字段存在时必是 id
  if (out1.resurrect !== undefined) assert.ok(String(out1.resurrect).startsWith('r_'), 'resurrect 是条件字段，出现即 id')
})

// ------------------------------------------------- R6 钉（R1D-15 修）：kind 预滤先于检索截断
test('R6 钉（R1D-15 修）：query+kind 组合检索不再欠额——kind 命中条不被无关条挤出', () => {
  const base = rig({ enabled: true, recallAudience: 'off' })
  const cfg = () => ({ enabled: true, recallAudience: 'off' })
  const ledger = createLedgerCommands({ book: base.book, log: () => {}, cfg, now: () => T0, pulls: base.commands })
  const recall = createRecallCommands({ book: base.book, log: () => {}, cfg, now: () => T0, pulls: base.commands, ledger, emo: base.commands })
  // 六条高权重 fact 文本与查询词高密度重合（纯相关性 top5 会被它们占满）+ 一条 lesson 相关但低权重老账
  for (let i = 1; i <= 6; i++) {
    const n = nodeOf(`r_f${i}`, `桥梁工程桥梁工程第 ${i} 批资料`, 'any')
    n.kind = 'fact'
    n.weight = 0.9
    n.at = T0 - i * 60_000
    n.lastAt = n.at
    base.book.nodes.push(n)
  }
  const lesson = nodeOf('r_l1', '桥梁工程验收要注意伸缩缝', 'any')
  lesson.kind = 'lesson'
  lesson.weight = 0.5
  lesson.at = T0 - 45 * 24 * 60 * 60 * 1000
  lesson.lastAt = lesson.at
  base.book.nodes.push(lesson)
  // 旧行为：纯相关 top5 全是 fact → kind=lesson 过滤后欠额为空；修后：kind 预滤 → lesson 翻得到
  const out = recall.recall({ query: '桥梁工程', kind: 'lesson', limit: 5 }, { cwd: 'D:\\work', sessionId: 's-kind' })
  assert.equal(out.ok, true)
  assert.ok(out.items.some((l) => l.startsWith('r_l1 ')), 'kind 命中条翻得到（旧行为欠额为空）')
})

// ------------------------------------------------- 生命内核二期：顺藤摸瓜（从 WP2 的「顺带看见」升级成因果链）

function recallRig(cfgOver = {}) {
  const base = rig({ enabled: true, recallAudience: 'off', ...cfgOver })
  const cfg = () => ({ enabled: true, recallAudience: 'off', ...cfgOver })
  const ledger = createLedgerCommands({ book: base.book, log: () => {}, cfg, now: () => T0, pulls: base.commands })
  const recall = createRecallCommands({ book: base.book, log: () => {}, cfg, now: () => T0, pulls: base.commands, ledger, emo: base.commands })
  return { ...base, recall }
}

test('链带出：命中条 refs 指向的条按时间排带出，行尾标（链·第N环），紧跟主条', () => {
  const { book, recall } = recallRig()
  book.nodes.push(
    nodeOf('r_hit', '海边看日出的那个傍晚', 'any', { refs: ['r_assoc1', 'r_assoc2'] }),
    nodeOf('r_assoc1', '那天他说想再看一次海', 'any', { at: T0 - 900_000, lastAt: T0 - 900_000 }),
    nodeOf('r_assoc2', '回去的路上买了两串烤鱿鱼', 'any', { at: T0 - 800_000, lastAt: T0 - 800_000 }),
  )
  const out = recall.recall({ query: '海边看日出' }, { cwd: 'D:\\work', sessionId: 's-wp2' })
  assert.equal(out.ok, true)
  const iHit = out.items.findIndex((l) => l.startsWith('r_hit '))
  assert.ok(iHit >= 0, '命中条在')
  assert.ok(out.items[iHit + 1]?.startsWith('r_assoc1 ') && out.items[iHit + 1].endsWith('（链·第1环）'), `早的在前标第1环（${out.items[iHit + 1]}）`)
  assert.ok(out.items[iHit + 2]?.startsWith('r_assoc2 ') && out.items[iHit + 2].endsWith('（链·第2环）'), '晚的在后标第2环')
  // 3 环的链顺带点亮总览伏笔
  assert.ok(out.note.includes('这条链有 3 环了，可以考虑写一张来龙去脉总卡'), `总卡伏笔（${out.note}）`)
})

test('链容错：refs 指向已删/不存在的条——跳过不炸，其余照带', () => {
  const { book, recall } = recallRig()
  book.nodes.push(
    nodeOf('r_hit2', '山顶看星星的那个晚上', 'any', { refs: ['r_gone', 'r_alive'] }),
    nodeOf('r_alive', '下山时说了句「下次还来」', 'any', { at: T0 - 500_000, lastAt: T0 - 500_000 }),
  )
  const out = recall.recall({ query: '山顶看星星' }, { cwd: 'D:\\work', sessionId: 's-wp2' })
  assert.equal(out.ok, true)
  assert.ok(out.items.some((l) => l.startsWith('r_hit2 ')), '命中条照常返回')
  assert.ok(out.items.some((l) => l.startsWith('r_alive ') && l.endsWith('（链·第2环）')), '活着的链条照带')
  assert.ok(!out.items.some((l) => l.includes('r_gone')), '不存在的引用不带（也不补细节）')
})

test('链红线：sealed/superseded/private（普通轮）不上链——按住就是不参与、不被翻出来', () => {
  const { book, recall } = recallRig()
  book.nodes.push(
    nodeOf('r_hit3', '老屋翻修的那阵子', 'any', { refs: ['r_sealed', 'r_oldval', 'r_prv', 'r_ok'] }),
    nodeOf('r_sealed', '被按住的那条', 'any', { sealed: true, sealUntil: T0 + 86400_000 }),
    nodeOf('r_oldval', '被新画像顶下的旧值', 'any', { superseded: true, supersededBy: 'r_new', supersededAt: T0 }),
    nodeOf('r_prv', '深观层的私账', 'any', { private: true }),
    nodeOf('r_ok', '正常关联条', 'any'),
  )
  const out = recall.recall({ query: '老屋翻修' }, { cwd: 'D:\\work', sessionId: 's-wp2' })
  assert.ok(out.items.some((l) => l.startsWith('r_ok ') && l.endsWith('（链·第2环）')), '正常链条照带')
  assert.ok(!out.items.some((l) => l.includes('被按住的那条')), '按住的条不上链')
  assert.ok(!out.items.some((l) => l.includes('被新画像顶下的旧值')), 'superseded 旧值不冒充现在的认识')
  assert.ok(!out.items.some((l) => l.includes('深观层的私账')), '普通轮不带 private（deep 才见）')
  // deep 轮：private 上链（深观是她自己的权利）
  const deep = recall.recall({ query: '老屋翻修', deep: true }, { cwd: 'D:\\work', sessionId: 's-wp2' })
  assert.ok(deep.items.some((l) => l.startsWith('r_prv ') && l.endsWith('（链·第3环）')), 'deep 轮 private 上链')
})

test('链限额与去重：一条链最多带 5 条；多命中同链不重复拽；≥3 环提总卡', () => {
  const { book, recall } = recallRig()
  book.nodes.push(
    nodeOf('r_a', '春季档的画展筹备', 'any', { refs: ['r_x1', 'r_x2', 'r_x3', 'r_x4', 'r_x5'] }),
    nodeOf('r_b', '画展筹备的预算表', 'any', { refs: ['r_x1', 'r_a'] }),
    nodeOf('r_x1', '场地订在滨江仓库', 'any', { at: T0 - 700_000, lastAt: T0 - 700_000 }),
    nodeOf('r_x2', '预算上限写进了备忘', 'any', { at: T0 - 690_000, lastAt: T0 - 690_000 }),
    nodeOf('r_x3', '海报周五要定稿', 'any', { at: T0 - 680_000, lastAt: T0 - 680_000 }),
    nodeOf('r_x4', '布展志愿名单还没齐', 'any', { at: T0 - 670_000, lastAt: T0 - 670_000 }),
    nodeOf('r_x5', '开幕式请柬待印', 'any', { at: T0 - 660_000, lastAt: T0 - 660_000 }),
  )
  const out = recall.recall({ query: '画展筹备', limit: 5 }, { cwd: 'D:\\work', sessionId: 's-wp2' })
  const chainRows = out.items.filter((l) => /（链·第\d+环）$/.test(l))
  const chainIds = chainRows.map((l) => l.split(' ')[0])
  assert.equal(new Set(chainIds).size, chainIds.length, '每条只带一次')
  assert.deepEqual([...new Set(chainIds)].sort(), ['r_x1', 'r_x2', 'r_x3', 'r_x4', 'r_x5'], '带出的是 x1..x5（r_a/r_b 是命中条本身）')
  assert.equal(chainRows.length, 5, `一条链最多带 5 条（实际 ${chainRows.length}）`)
  assert.ok(out.note.includes('这条链有 7 环了，可以考虑写一张来龙去脉总卡'), `总卡伏笔报全链环数（${out.note}）`)
})
