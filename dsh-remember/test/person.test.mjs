/**
 * test/person.test.mjs —— 记忆人物类（kind: person）的钉组（R9 记忆人物类，施工稿 P0-1~P0-6）。
 *
 * 六族钉（判官清单逐条）：
 *   1. 枚举扩展（P0-1）：person 落账成功——KINDS 11→12 类、normKind 归一、KIND_LABEL=人物
 *   2. 同一人顶位（P0-2）：同 context 再记 → 旧画像 superseded 不删、replaces 链记回滚栈、
 *      最新画像代表现在的认识（supersedePerson 与 supersedeSelf 同构）
 *   3. 衰减无差异（P0-3）：person 走通用衰减曲线——tauDays/decayFactor/score 与 fact 同参数
 *      同值，不进慢钟名单（不因为是人就特殊）
 *   4. 锚例外（P0-4）：person 可挂锚照 self 同构（anchor+anchor_why 组成锚；缺三年问不挂；
 *      锚在位的画像不被没挂锚的新值顶掉；换锚 replace_anchor 旧锚退下不删）
 *   5. 工具枚举（P0-1）：remember kind=person 收下——命令层全链路（写路径/原话层/回执）
 *   6. 星图色板（P0-7 截面）：person 色在 ui.html 的 KIND_COLOR（#00cec9）与 KIND_LABEL（人物）
 *
 * 隐私：测试人物全「同伴甲」合成口径——零真名、零号、零聊天原文。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createBook, loadEmotionIndex, loadFeelTracker } from '../../core/protocol/book.js'
import {
  KIND_LABEL,
  KINDS,
  decayFactor,
  makeNode,
  normKind,
  pickResurrect,
  renderLine,
  score,
  supersedePerson,
  tauDays,
} from '../../core/memory.js'
import { weightAxis } from '../../core/activation.js'
import { createEmotionCommands } from '../commands/emotion.mjs'
import { createLedgerCommands } from '../commands/ledger.mjs'
import { createRememberCommands } from '../commands/remember.mjs'
import { createWriteCommands } from '../commands/write.mjs'

const T0 = Date.parse('2026-12-01T02:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse('2026-11-01T02:00:00.000Z')
const NAME = '同伴甲' // 合成口径：测试人物统一用这个占位名

// ------------------------------------------------- rig（p02-b.test.mjs 同款形状，只挂 remember）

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

function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'person-'))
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
  const write = createWriteCommands({ book, log: () => {}, cfg: CFG(), now: () => T0, ledger })
  const cmds = createRememberCommands({ book, log: () => {}, cfg: CFG(), now: () => T0, ledger, emo })
  return { dir, book, remember: cmds.remember, transform: write.transform }
}

function lineRows(dir) {
  return readFileSync(join(dir, 'book', 'lines.jsonl'), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l))
}

// ------------------------------------------------- 1. 枚举扩展（P0-1）

test('枚举扩展（P0-1）：KINDS 旧 10 类 + person，person 归一与标签', () => {
  assert.equal(KINDS.length, 13, '旧 10 类 + person + principle + knowledge（2026-12-25 知识）')
  assert.ok(KINDS.includes('person'), 'person 在 KINDS 里')
  assert.equal(normKind('person'), 'person')
  assert.equal(normKind('  PERSON  '), 'person', '大小写与空白归一')
  assert.equal(KIND_LABEL.person, '人物')
  assert.equal(normKind('companion'), 'fact', '枚举外照旧回退 fact（旧行为零变化）')
})

test('枚举扩展（P0-1）：person 落账成功——节点带人物名，slot 不占', () => {
  const n = makeNode({ kind: 'person', context: NAME, text: `${NAME}：初见，话不多，记性很好`, known: '知道了' }, T0)
  assert.ok(n, 'person 条目组成')
  assert.equal(n.kind, 'person')
  assert.equal(n.context, NAME, 'context=人物名（身份键）')
  assert.equal(n.slot, '', 'person 不占自我槽位')
  assert.equal(n.anchor, false)
  assert.deepEqual(n.replaces, [])
})

// ------------------------------------------------- 2. 同一人顶位（P0-2）

test('同一人顶位（P0-2）：同 context 再记 → 旧画像 superseded 不删，replaces 链记回滚栈', () => {
  const old = makeNode({ kind: 'person', context: NAME, text: `${NAME}：初见画像` }, T0)
  const fresh = makeNode({ kind: 'person', context: NAME, text: `${NAME}：熟了之后的新画像` }, T0 + 1000)
  const res = supersedePerson([old, fresh], NAME, fresh.id, T0 + 1000)
  const oldAfter = res.nodes.find((n) => n.id === old.id)
  const freshAfter = res.nodes.find((n) => n.id === fresh.id)
  assert.equal(oldAfter.superseded, true, '旧画像退下')
  assert.equal(oldAfter.supersededBy, fresh.id)
  assert.equal(oldAfter.supersededAt, T0 + 1000)
  assert.ok(res.nodes.some((n) => n.id === old.id), '旧画像不删——还在账本里')
  assert.deepEqual(freshAfter.replaces, [old.id], '新画像的回滚栈记着退下的旧画像')
  assert.deepEqual(res.superseded, [old.id])
})

test('同一人顶位（P0-2）：不同人互不顶；已退下的不重复顶', () => {
  const a1 = makeNode({ kind: 'person', context: NAME, text: `${NAME}：画像` }, T0)
  const b1 = makeNode({ kind: 'person', context: '同伴乙', text: '同伴乙：画像' }, T0)
  const a2 = makeNode({ kind: 'person', context: NAME, text: `${NAME}：新画像` }, T0 + 1000)
  const res = supersedePerson([a1, b1, a2], NAME, a2.id, T0 + 1000)
  assert.equal(res.nodes.find((n) => n.id === b1.id).superseded, false, '别人的画像不动')
  const again = supersedePerson(res.nodes, NAME, a2.id, T0 + 2000)
  assert.deepEqual(again.superseded, [], '已退下的旧画像不再重复顶')
  // 空白归一：「 同伴甲 」与「同伴甲」是同一个人（contextKey 先 trim 再比较；中间空格另算一个人——确定性优先）
  const a3 = makeNode({ kind: 'person', context: ' 同伴甲 ', text: `${NAME}：又一张新画像` }, T0 + 3000)
  const res3 = supersedePerson(res.nodes, ' 同伴甲 ', a3.id, T0 + 3000)
  assert.ok(res3.superseded.includes(a2.id), '归一后同一人照顶')
})

test('同一人顶位（P0-2）：makeNode 缺 context 的 person 条目不落（照 self 的必填同构）', () => {
  assert.equal(makeNode({ kind: 'person', text: '没有名字的画像' }, T0), null, '缺 context → null')
  assert.equal(makeNode({ kind: 'person', context: '   ', text: '空名字' }, T0), null, '空白 context → null')
  const fact = makeNode({ kind: 'fact', text: '普通事实不需要 context' }, T0)
  assert.ok(fact, 'fact 不受影响（旧行为零变化）')
})

// ------------------------------------------------- 3. 衰减无差异（P0-3）

test('衰减无差异（P0-3）：person 走通用衰减——与 fact 同参数同值，不进慢钟名单', () => {
  for (const w of [0.2, 0.5, 0.8, 1]) {
    assert.equal(tauDays(w, 'person'), tauDays(w, 'fact'), `weight ${w} 的 τ 与 fact 相同`)
  }
  assert.equal(
    decayFactor(0.6, NOW - 10 * DAY, NOW, 'person'),
    decayFactor(0.6, NOW - 10 * DAY, NOW, 'fact'),
    '同放的画像与事实淡得一样快',
  )
  assert.notEqual(tauDays(0.6, 'person'), tauDays(0.6, 'self'), 'person 不走慢钟——不因为是人就特殊')
  const p = { kind: 'person', weight: 0.6, lastAt: NOW - 3 * DAY }
  const f = { kind: 'fact', weight: 0.6, lastAt: NOW - 3 * DAY }
  assert.equal(score(p, NOW), score(f, NOW), '排名分也同尺')
})

// ------------------------------------------------- 4. 锚例外（P0-4）

test('锚例外（P0-4）：person 可挂锚照 self 同构——三年问答了才挂', () => {
  const anchored = makeNode({ kind: 'person', context: NAME, text: `${NAME}：要一直记得的人`, anchor: true, anchorWhy: '三年后我还认：她改了我做事的顺序' }, T0)
  assert.equal(anchored.anchor, true, 'person 挂锚成立')
  assert.equal(anchored.anchorWhy, '三年后我还认：她改了我做事的顺序')
  const noWhy = makeNode({ kind: 'person', context: NAME, text: `${NAME}：想挂锚没答三年问`, anchor: true }, T0)
  assert.equal(noWhy.anchor, false, '没答三年问不给挂（照 self 同构）')
  const plain = makeNode({ kind: 'person', context: NAME, text: `${NAME}：普通画像` }, T0)
  assert.equal(plain.anchor, false, '不挂就是普通画像')
})

test('锚例外（P0-4）：锚在位的画像不被没挂锚的新值顶掉（写路径锚门照 self 同构）', () => {
  const { book, remember } = rig()
  const first = remember({ kind: 'person', context: NAME, text: `${NAME}：锚画像`, anchor: true, anchor_why: '三年后我还认', known: '知道了' })
  assert.equal(first.ok, true, `锚画像落账（${first.note}）`)
  const anchorNode = book.nodes.find((n) => n.kind === 'person' && n.anchor)
  assert.ok(anchorNode, '锚在位')
  const second = remember({ kind: 'person', context: NAME, text: `${NAME}：普通更新`, known: '知道了' })
  assert.equal(second.ok, true, '普通更新照记')
  assert.equal(second.note.includes('有锚在位'), true, '回执说明不顶锚')
  assert.equal(anchorNode.superseded, false, '锚在位不被顶')
  assert.equal(book.nodes.filter((n) => n.kind === 'person' && n.id !== anchorNode.id && !n.superseded).length, 1, '新画像记在旁边')
})

test('锚例外（P0-4）：挂锚缺三年问 → 回执指路、锚不挂；换锚 replace_anchor 旧锚退下不删', () => {
  const { book, remember } = rig()
  const noWhy = remember({ kind: 'person', context: NAME, text: `${NAME}：想挂锚`, anchor: true })
  assert.equal(noWhy.ok, true, '条目照记')
  assert.ok(noWhy.note.includes('三年问'), '回执指路三年问')
  assert.equal(book.nodes.find((n) => n.kind === 'person').anchor, false, '锚没挂上')
  const first = remember({ kind: 'person', context: NAME, text: `${NAME}：锚画像`, anchor: true, anchor_why: '三年后我还认', known: '知道了' })
  const second = remember({
    kind: 'person',
    context: NAME,
    text: `${NAME}：换锚后的新锚`,
    anchor: true,
    anchor_why: '三年后我还认：画像定了型',
    replace_anchor: true,
    known: '知道了',
  })
  assert.equal(second.ok, true, `换锚落账（${second.note}）`)
  const oldAnchor = book.nodes.find((n) => n.id === first.id)
  assert.equal(oldAnchor.superseded, true, '旧锚退下')
  assert.equal(book.nodes.some((n) => n.id === first.id), true, '旧锚不删')
  assert.equal(book.nodes.find((n) => n.id === second.id).anchor, true, '新锚在位')
})

// ------------------------------------------------- 5. 工具枚举（P0-1/P0-2）

test('工具枚举：remember kind=person 收下——命令层全链路（节点/原话层/回执）', () => {
  const { dir, book, remember } = rig()
  const out = remember({ kind: 'person', context: NAME, text: `${NAME}：初见，话不多`, known: '知道了' })
  assert.equal(out.ok, true, `收下（${out.note}）`)
  const node = book.nodes.find((n) => n.kind === 'person')
  assert.ok(node, '节点落账')
  assert.equal(node.context, NAME)
  assert.equal(node.kind, 'person')
  assert.ok(out.note.includes('人物'), '回执分界：人物——画像随相处更新')
  const rows = lineRows(dir)
  const row = rows.find((r) => r.id === out.id)
  assert.ok(row, '原话层有这行')
  assert.equal(row.kind, 'person', '原话层行 kind=person')
  assert.equal(row.context, NAME, '原话层行带人物名')
})

test('工具枚举：person 缺 context 拒——回执说清楚（不落账）', () => {
  const { book, remember } = rig()
  const out = remember({ kind: 'person', text: '没名字的画像' })
  assert.equal(out.ok, false)
  assert.ok(out.note.includes('画像得带上人名'), '回执说清为什么拒')
  assert.equal(book.nodes.filter((n) => n.kind === 'person').length, 0, '零落账')
})

test('工具枚举：同一人再记 → 回执报旧画像退下；最新画像代表现在的认识', () => {
  const { book, remember } = rig()
  const first = remember({ kind: 'person', context: NAME, text: `${NAME}：初见画像`, known: '知道了' })
  const second = remember({ kind: 'person', context: NAME, text: `${NAME}：熟了之后的新画像`, known: '知道了' })
  assert.equal(first.ok, true)
  assert.equal(second.ok, true)
  assert.ok(second.note.includes('旧画像 1 条退下了'), '回执报顶位')
  const alive = book.nodes.filter((n) => n.kind === 'person' && !n.superseded)
  assert.equal(alive.length, 1, '现在的认识只有一条')
  assert.equal(alive[0].id, second.id, '最新画像代表现在的认识')
  assert.equal(alive[0].replaces.includes(first.id), true, 'replaces 链指回旧画像')
  assert.equal(book.nodes.filter((n) => n.kind === 'person').length, 2, '旧画像不删——还在账本里')
})

// ------------------------------------------------- 6. 星图色板（P0-7 截面）

test('星图色板：person 色 #00cec9 与标签「人物」在 ui.html（kindchip 映射追加）', () => {
  const here = join(dirname(fileURLToPath(import.meta.url)), '..')
  const html = readFileSync(join(here, 'ui.html'), 'utf8')
  assert.ok(html.includes("person:'#00cec9'"), 'KIND_COLOR.person = #00cec9（星图新色，青绿）')
  assert.ok(html.includes("person:'人物'"), 'KIND_LABEL.person = 人物')
  assert.ok(html.includes('KIND_COLOR = { fact:'), '色板行本体在（映射追加不破坏既有色）')
})

// ------------------------------------------------- 8. 锚不衰减（P0-4 后半，R10B-02）

test('P0-4 后半（R10B-02）：挂锚 person 不衰减——score/weightAxis 随天数恒定；不挂锚的同参画像照常淡（P0-3 不破）', () => {
  const at = Date.parse('2026-06-01T02:00:00.000Z')
  const anchored = makeNode({ kind: 'person', context: NAME, text: `${NAME}：要一直记得的人`, weight: 0.8, anchor: true, anchorWhy: '三年后我还认' }, at)
  assert.equal(anchored.anchor, true, '锚挂上（三年问已答）')
  const plain = makeNode({ kind: 'person', context: NAME, text: `${NAME}：普通画像`, weight: 0.8 }, at)
  const early = at + DAY
  const late = at + 183 * DAY // 半年后——通用 τ（2+28×0.8≈24.4 天）下普通画像该淡掉一大截
  assert.equal(score(anchored, early), score(anchored, late), '挂锚：排名分随天数恒定（decay=1）')
  assert.equal(weightAxis(anchored, early), weightAxis(anchored, late), '挂锚：分量淡轴不淡（生产激活度同口径）')
  assert.ok(weightAxis(plain, late) < weightAxis(plain, early), '不挂锚：同参画像照常淡（通用衰减曲线不破）')
  assert.ok(score(plain, late) < score(plain, early), '不挂锚：排名分照常淡')
})

test('P0-4/P0-7（R10B-02/09）：renderLine 人物行带人名、行尾亮锚标记（此前标签与锚都只认 self 面）', () => {
  const anchored = makeNode({ kind: 'person', context: NAME, text: `${NAME}：要一直记得的人`, anchor: true, anchorWhy: '三年后我还认' }, T0)
  const line = renderLine(anchored, T0)
  assert.ok(line.includes(`人物·${NAME}`), `人物行带人名标签（得到：${line.slice(0, 24)}…）`)
  assert.ok(line.includes('锚'), '行尾亮锚标记')
  const plain = makeNode({ kind: 'person', context: NAME, text: `${NAME}：普通画像` }, T0)
  const plainLine = renderLine(plain, T0)
  assert.ok(plainLine.includes(`人物·${NAME}`), '普通画像行也带人名')
  assert.ok(!plainLine.includes('锚'), '不挂锚不亮锚标')
})

// ------------------------------------------------- 9. 读取面三小件（R10B-09）

test('R10B-09：transform 拒 person 种子——画像的演化走 supersedePerson（同 context 再记顶位）', () => {
  const { book, remember, transform } = rig()
  const first = remember({ kind: 'person', context: NAME, text: `${NAME}：初见画像`, known: '知道了' })
  assert.equal(first.ok, true)
  const out = transform({ seedId: first.id, insight: '从中明白：人会变，认识要更新' })
  assert.equal(out.ok, false, 'person 种子不收转化')
  assert.ok(out.note.includes('supersedePerson'), `回执指路 supersedePerson（得到：${out.note}）`)
  assert.equal(book.nodes.some((n) => n.kind === 'wisdom'), false, '账上没有智节点产生')
})

test('R10B-09：pickResurrect 白名单收 person——尘封画像可作翻身位候选（「想起这个人」）', () => {
  const old = makeNode({ kind: 'person', context: NAME, text: `${NAME}：很久之前的画像`, weight: 0.7, at: NOW - 3 * DAY }, NOW - 3 * DAY)
  const got = pickResurrect([old], new Map(), NOW)
  assert.ok(got && got.id === old.id, 'person 入翻身位候选（此前四类白名单把它挡在外面）')
})
