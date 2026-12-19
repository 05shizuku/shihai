/**
 * lib/relate.js 的钉（生命内核二期）：写前翻旧的尺。
 *
 * 判据三条（宁松勿严：误挂无害，漏挂才是损失）：
 *   近重复（textsim Dice ≥0.55）／关键词重合 ≥2／单个稀有事件词（全账 ≤2 条提过）。
 * 排序确定性（sim 降序 → shared 降序 → 旧账时间升序）、上限 3、excludeIds 也钉死。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import { extractKeywords, keywordDf, relateToOld, RELATE_LINK_MAX, RELATE_RARE_DF_MAX } from '../lib/relate.js'

const AT = Date.parse('2026-12-01T02:00:00.000Z')
const nodeOf = (id, text, extra = {}) => ({ id, at: AT, text, refs: [], ...extra })

test('extractKeywords：CJK 二字组 + 拉丁/数字整词，停用表滤掉，单字不收', () => {
  const kw = extractKeywords('跟同事吵架了，dsh-remember v2.0 记一账')
  assert.ok(kw.has('同事'), '同事 在')
  assert.ok(kw.has('吵架'), '吵架 在')
  assert.ok(kw.has('dsh-remember'), '拉丁整词在')
  assert.ok(kw.has('v2.0'), '数字版本号在')
  assert.ok(!kw.has('我们') && !kw.has('一个') && !kw.has('今天'), '停用表滤掉')
  assert.ok(!kw.has('了'), '单字不成词')
})

test('extractKeywords：标点切断 CJK 连续段（二字窗不跨标点）', () => {
  const kw = extractKeywords('服务器崩了；火锅局照吃')
  assert.ok(kw.has('服务') && kw.has('火锅'), '两段的词都在')
  assert.ok(!kw.has('了火'), '不跨标点')
})

test('keywordDf：按条计数，同条内重复只算一次', () => {
  const df = keywordDf([nodeOf('r_a', '同事 同事 火锅'), nodeOf('r_b', '火锅 好吃')])
  assert.equal(df.get('同事'), 1, '同条重复只算一条')
  assert.equal(df.get('火锅'), 2)
})

test('relateToOld 判据一：近重复（同一句话的改写）→ why=similar', () => {
  const rel = relateToOld({
    text: '今天跟同事吵架了，下班后去吃了顿火锅解气',
    nodes: [nodeOf('r_old', '今天跟同事吵架了，下班去吃了顿火锅解气')],
  })
  assert.equal(rel.length, 1)
  assert.equal(rel[0].why, 'similar')
  assert.equal(rel[0].node.id, 'r_old')
})

test('relateToOld 判据二：换了说法但 ≥2 个实词重合 → why=keywords', () => {
  const rel = relateToOld({
    text: '服务器那次崩了之后，上线流程多了一道检查',
    nodes: [nodeOf('r_old', '项目上线当天服务器崩了，回滚到昨晚的备份')],
  })
  assert.equal(rel.length, 1)
  assert.equal(rel[0].why, 'keywords')
  assert.ok(rel[0].shared >= 2)
})

test('relateToOld 判据三：只重合 1 个词但全账稀有 → why=rare-keyword（同一事件关键词）', () => {
  const rel = relateToOld({
    text: '舒克今天又请假了',
    nodes: [nodeOf('r_a', '舒克上周三请了病假'), nodeOf('r_b', '完全无关的一条，讲的是桥梁验收')],
  })
  assert.equal(rel.length, 1)
  assert.equal(rel[0].why, 'rare-keyword')
  assert.equal(rel[0].rare, '舒克')
  assert.ok((keywordDf([nodeOf('r_a', '舒克上周三请了病假')]).get('舒克') ?? 0) <= RELATE_RARE_DF_MAX, '舒克确实是稀有词')
})

test('relateToOld：完全无关的旧账不挂（宁松勿严 ≠ 乱挂）', () => {
  const rel = relateToOld({
    text: '今晚的火锅局定在滨江那家店',
    nodes: [nodeOf('r_a', '桥梁工程验收要注意伸缩缝的检查')],
  })
  assert.equal(rel.length, 0)
})

test('relateToOld：多旧账全相关 → 按 sim 降序，最多挂 RELATE_LINK_MAX 条', () => {
  const rel = relateToOld({
    text: '同事把方案改得面目全非，当场吵了起来',
    nodes: [
      nodeOf('r_a', '同事改我方案没打招呼，我们吵了一架', { at: AT - 3000 }),
      nodeOf('r_b', '同事吵架那次，方案被改得没法看', { at: AT - 2000 }),
      nodeOf('r_c', '方案被同事改了第三版，忍到极限', { at: AT - 1000 }),
      nodeOf('r_d', '桥梁验收伸缩缝检查记录'),
    ],
  })
  assert.equal(rel.length, RELATE_LINK_MAX, '上限 3')
  assert.ok(rel.every((r) => r.node.id !== 'r_d'), '无关的不入列')
  const sims = rel.map((r) => r.sim)
  assert.deepEqual(sims, [...sims].sort((x, y) => y - x), 'sim 降序')
})

test('relateToOld：excludeIds 排除已显式挂线的旧账（不重复牵线）', () => {
  const rel = relateToOld({
    text: '同事把方案改得面目全非，当场吵了起来',
    nodes: [nodeOf('r_a', '同事改我方案没打招呼，我们吵了一架'), nodeOf('r_b', '跟同事吵架那天回家路上一言不发')],
    excludeIds: ['r_a'],
  })
  assert.equal(rel.length, 1)
  assert.equal(rel[0].node.id, 'r_b')
})

test('relateToOld：空文本/空账本 → 空列表不炸', () => {
  assert.deepEqual(relateToOld({ text: '', nodes: [nodeOf('r_a', '同事吵了一架')] }), [])
  assert.deepEqual(relateToOld({ text: '同事吵了一架', nodes: [] }), [])
  assert.deepEqual(relateToOld({ text: '同事吵了一架' }), [])
})
