/**
 * life-kernel-8-overview-card.test.mjs —— 生命内核八期「来龙去脉总卡」钉组。
 *
 *   · lib/overview-card.js：沿 refs 双向拉链（复用 collectChain）、按时间排、每环一行
 *     「日期 + 一句」、红线（private/sealed/superseded 不上链、总卡不当一环）；
 *   · 读侧：链上有总卡时链尾标「（总卡 r_xxx）」，没有总卡照旧（伏笔照提）；
 *   · 写侧：tools/overview-card.mjs --write 走现有 remember 记账路——【来龙去脉】开头、
 *     refs 指全链（>8 环也不截）、weight 默认 0.6、source review；已有总卡不重复写。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createBook, loadEmotionIndex, loadFeelTracker, saveNodes } from '../../core/protocol/book.js'
import { createEmotionCommands } from '../commands/emotion.mjs'
import { createLedgerCommands } from '../commands/ledger.mjs'
import { createRecallCommands } from '../commands/recall.mjs'
import { localDayKey } from '../lib/anticipate.js'
import {
  OVERVIEW_CARD_PREFIX,
  OVERVIEW_CARD_SENTENCE_MAX,
  OVERVIEW_CARD_SOURCE,
  OVERVIEW_CARD_WEIGHT,
  buildOverviewCardText,
  collectOverviewChain,
  isOverviewCard,
  oneSentence,
  overviewCardArgs,
} from '../lib/overview-card.js'

const T0 = new Date(2026, 11, 26, 10, 0, 0).getTime()
const DAY = 86_400_000
const TOOL = fileURLToPath(new URL('../tools/overview-card.mjs', import.meta.url))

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

function recallRig() {
  const dir = mkdtempSync(join(tmpdir(), 'lk8-recall-'))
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
  const cfg = () => ({ enabled: true, recallAudience: 'off' })
  const emo = createEmotionCommands({ book, log: () => {}, cfg, now: () => T0, resolveDshHome: () => dir })
  const ledger = createLedgerCommands({ book, log: () => {}, cfg, now: () => T0, pulls: emo })
  const recall = createRecallCommands({ book, log: () => {}, cfg, now: () => T0, pulls: emo, ledger, emo })
  return { dir, book, recall }
}

test('总卡草稿：一句只取第一句，长了按码点截；每环一行「日期+一句」', () => {
  assert.equal(oneSentence('今天跟同事吵了一架。晚上吃了火锅解气。'), '今天跟同事吵了一架。')
  assert.equal(oneSentence('没有句号的普通一句话'), '没有句号的普通一句话')
  const long = '很长'.repeat(OVERVIEW_CARD_SENTENCE_MAX)
  const cut = oneSentence(long)
  assert.equal(Array.from(cut).length, OVERVIEW_CARD_SENTENCE_MAX + 1, '截到上限 + 省略号')
  assert.ok(cut.endsWith('…'))

  const nodes = [
    nodeOf('r_1', '猫猫跟同事吵了一架。吃了顿好的解气', { at: T0 - 3 * DAY }),
    nodeOf('r_2', '两周后她说那个同事又甩锅了。', { at: T0 - 2 * DAY, refs: ['r_1'] }),
    nodeOf('r_3', '两年后那个同事被开除了', { at: T0 - DAY, refs: ['r_2'], status: 'resolved' }),
  ]
  const draft = buildOverviewCardText(nodes)
  const lines = draft.split('\n')
  assert.ok(draft.startsWith(OVERVIEW_CARD_PREFIX), `开头是【来龙去脉】（${lines[0]}）`)
  assert.equal(lines.length, 4, '表头 + 每环一行')
  assert.equal(lines[1], `· ${localDayKey(T0 - 3 * DAY)} 猫猫跟同事吵了一架。`)
  assert.equal(lines[3], `· ${localDayKey(T0 - DAY)} 两年后那个同事被开除了（已闭环）`)
})

test('沿 refs 拉整条链：命中中段两头拽、按时间排；private/sealed/superseded 不上链；总卡不当一环', () => {
  const nodes = [
    nodeOf('r_1', '埋下子弹', { at: T0 - 4 * DAY }),
    nodeOf('r_2', '有后续', { at: T0 - 3 * DAY, refs: ['r_1'] }),
    nodeOf('r_3', '闭环', { at: T0 - 2 * DAY, refs: ['r_2'], status: 'resolved' }),
    nodeOf('r_4', '被按住的后续', { at: T0 - DAY, refs: ['r_3'], sealed: true }),
    nodeOf('r_p', '深观层后续', { at: T0 - DAY, refs: ['r_3'], private: true }),
    nodeOf('r_x', '退下的旧值', { at: T0 - DAY, refs: ['r_3'], superseded: true }),
  ]
  const got = collectOverviewChain(nodes, 'r_2', { now: T0 })
  assert.equal(got.ok, true)
  assert.deepEqual(got.ids, ['r_1', 'r_2', 'r_3'], '中段两头拽、时间升序；红线断藤')
  assert.equal(got.size, 3)
  assert.equal(got.card, null)

  const card = nodeOf('r_card', `${OVERVIEW_CARD_PREFIX}共 3 环\n· 旧事`, {
    at: T0 + 1000,
    refs: ['r_1', 'r_2', 'r_3'],
    weight: OVERVIEW_CARD_WEIGHT,
    source: OVERVIEW_CARD_SOURCE,
  })
  const withCard = collectOverviewChain([...nodes, card], 'r_1', { now: T0 })
  assert.deepEqual(withCard.ids, ['r_1', 'r_2', 'r_3'], '总卡自己不算环')
  assert.equal(withCard.card?.id, 'r_card', '认出这条链已有的总卡')
  const fromCard = collectOverviewChain([...nodes, card], 'r_card', { now: T0 })
  assert.deepEqual(fromCard.ids, ['r_1', 'r_2', 'r_3'], '给种子是总卡 → 从它的 refs 找回故事链')

  assert.equal(collectOverviewChain([...nodes, nodeOf('r_priv', '私账', { private: true })], 'r_priv', { now: T0 }).why, 'private-seed')
  assert.equal(collectOverviewChain(nodes, 'r_gone', { now: T0 }).why, 'seed-not-found')
  assert.equal(isOverviewCard(card), true)
  assert.equal(isOverviewCard(nodes[0]), false)
})

test('读侧：链上有总卡 → 链尾标（总卡 r_xxx）；不再催写总卡、总卡不算环；没有总卡照旧', () => {
  const { dir, book, recall } = recallRig()
  try {
    book.nodes.push(
      nodeOf('r_bullet', '猫猫跟同事吵了一架，吃了顿好的解气', { at: T0 - 3 * DAY, lastAt: T0 - 3 * DAY }),
      nodeOf('r_followup', '两周后她说那个同事又甩锅了', { at: T0 - 2 * DAY, lastAt: T0 - 2 * DAY, refs: ['r_bullet'] }),
      nodeOf('r_close', '两年后那个同事被开除了，这事算了了', {
        at: T0 - DAY,
        lastAt: T0 - DAY,
        refs: ['r_followup'],
        status: 'resolved',
      }),
    )
    // 还没有总卡：老行为——链尾标已闭环，note 提「可以考虑写一张来龙去脉总卡」
    const before = recall.recall({ query: '甩锅' }, { cwd: 'D:\\work', sessionId: 's-lk8' })
    assert.ok(before.note.includes('这条链有 3 环了，可以考虑写一张来龙去脉总卡'), `无总卡时伏笔照旧（${before.note}）`)
    assert.ok(!before.items.some((l) => l.includes('（总卡 ')), '没有总卡就不标')

    book.nodes.push(
      nodeOf('r_card', `${OVERVIEW_CARD_PREFIX}共 3 环（某天 → 某天）\n· 旧事一句话`, {
        at: T0,
        lastAt: T0,
        refs: ['r_bullet', 'r_followup', 'r_close'],
        weight: 0.6,
        source: 'review',
      }),
    )
    const out = recall.recall({ query: '甩锅' }, { cwd: 'D:\\work', sessionId: 's-lk8' })
    const iHit = out.items.findIndex((l) => l.startsWith('r_followup '))
    assert.ok(iHit >= 0, `命中中段（${out.items.join(' / ')}）`)
    assert.ok(out.items.some((l) => l.startsWith('r_bullet ') && l.endsWith('（链·第1环）')), '第1环照旧（总卡不算环、不把环号往后挤）')
    const tail = out.items.find((l) => l.startsWith('r_close '))
    assert.ok(tail && tail.endsWith('（链·第3环）（已闭环）（总卡 r_card）'), `链尾标总卡（${tail}）`)
    assert.ok(!out.note.includes('可以考虑写一张来龙去脉总卡'), `已有总卡不再催写（${out.note}）`)
    assert.ok(!out.items.some((l) => l.startsWith('r_card ')), '总卡不做链行再带一遍（查询没命中它）')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('写侧：overview-card.mjs --write 走 remember 记账路；refs 指全链（10 环不截）；weight 0.6/source review；已有总卡不重复写', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lk8-write-'))
  try {
    const bookDir = join(dir, 'book')
    mkdirSync(bookDir, { recursive: true })
    const book = createBook({ dataDir: bookDir, log: () => {}, dshHome: dir, bodyHome: '' })
    const nodes = []
    for (let i = 0; i < 10; i += 1) {
      nodes.push(
        nodeOf(`r_c${i + 1}`, `第 ${i + 1} 段：老店换招牌的故事第 ${i + 1} 回`, {
          at: T0 - (10 - i) * DAY,
          lastAt: T0 - (10 - i) * DAY,
          refs: i ? [`r_c${i}`] : [],
        }),
      )
    }
    book.nodes = nodes
    assert.equal(saveNodes(book), true)
    const before = readFileSync(join(bookDir, 'memory.json'), 'utf8')

    // 只看不写：草稿打印，账本一字不动
    const dry = spawnSync(process.execPath, [TOOL, 'r_c5', '--data-dir', bookDir], { encoding: 'utf8' })
    assert.equal(dry.status, 0, `干跑要成功（stderr: ${dry.stderr}）`)
    assert.ok(dry.stdout.includes(`${OVERVIEW_CARD_PREFIX}共 10 环`), `草稿开头与环数（${dry.stdout.slice(0, 120)}）`)
    assert.equal(readFileSync(join(bookDir, 'memory.json'), 'utf8'), before, '不带 --write 不写账本')

    const w = spawnSync(process.execPath, [TOOL, 'r_c5', '--data-dir', bookDir, '--write'], { encoding: 'utf8' })
    assert.equal(w.status, 0, `--write 要成功（stderr: ${w.stderr}\nstdout: ${w.stdout}）`)
    assert.match(w.stdout, /总卡记下了：r_/)

    const afterBook = createBook({ dataDir: bookDir, log: () => {}, dshHome: dir, bodyHome: '' })
    const saved = JSON.parse(readFileSync(join(bookDir, 'memory.json'), 'utf8'))
    afterBook.nodes = saved.nodes
    const card = afterBook.nodes.find((n) => isOverviewCard(n))
    assert.ok(card, '账本里多了一张总卡')
    assert.equal(card.kind, 'fact')
    assert.equal(card.weight, 0.6, 'weight 默认 0.6')
    assert.equal(card.source, 'review', 'source review')
    assert.deepEqual(card.refs, nodes.map((n) => n.id), 'refs 指全链（10 环，不按 8 条截）')
    assert.equal(card.text.split('；').length, 11, '表头 + 10 环各一段（存入现有记账路，换行折成「；」）')
    assert.equal((card.text.match(/· \d{4}-\d{2}-\d{2} /g) ?? []).length, 10, '每环一行（日期+一句）')
    const lines = readFileSync(join(bookDir, 'lines.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(lines[lines.length - 1].id, card.id, '原话层也留了一行（走的是 remember 同一条路）')

    const args = overviewCardArgs(collectOverviewChain(afterBook.nodes, 'r_c1', { now: T0 }), {})
    assert.equal(args.source, OVERVIEW_CARD_SOURCE)
    assert.equal(args.weight, OVERVIEW_CARD_WEIGHT)
    assert.deepEqual(args.refs, nodes.map((n) => n.id))

    // 已有总卡：默认不重复写
    const again = spawnSync(process.execPath, [TOOL, 'r_c5', '--data-dir', bookDir, '--write'], { encoding: 'utf8' })
    assert.notEqual(again.status, 0, '已有总卡不重复写')
    assert.match(again.stdout, new RegExp(`已经有总卡 ${card.id}`))
    assert.equal(JSON.parse(readFileSync(join(bookDir, 'memory.json'), 'utf8')).nodes.filter((n) => isOverviewCard(n)).length, 1)

    // --weight 可覆盖
    const w2 = spawnSync(process.execPath, [TOOL, 'r_c5', '--data-dir', bookDir, '--write', '--force', '--weight', '0.7'], {
      encoding: 'utf8',
    })
    assert.equal(w2.status, 0, `--force --weight 要成功（${w2.stderr}${w2.stdout}）`)
    const cards = JSON.parse(readFileSync(join(bookDir, 'memory.json'), 'utf8')).nodes.filter((n) => isOverviewCard(n))
    assert.equal(cards.length, 2)
    assert.equal(cards.sort((a, b) => b.at - a.at)[0].weight, 0.7, '--weight 覆盖默认')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
