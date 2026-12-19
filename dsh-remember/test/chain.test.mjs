/**
 * lib/chain.js 的钉（生命内核二期）：顺藤摸瓜的纯逻辑。
 *
 * 双向递归（refs 指向的 + 指向种子的）、环号按时间（第 1 环 = 最早的子弹）、
 * isEligible 拦住的条不入链也不穿过（sealed/superseded/private 的红线由调用方
 * 递进来）、scanMax 兜底防爆炸。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import { buildBacklinks, collectChain, ringNumbers, CHAIN_SHOW_MAX, CHAIN_SCAN_MAX } from '../lib/chain.js'

const T0 = Date.parse('2026-12-01T02:00:00.000Z')
const nodeOf = (id, text, at, extra = {}) => ({
  id,
  at,
  text,
  kind: 'fact',
  weight: 0.5,
  refs: [],
  superseded: false,
  sealed: false,
  private: false,
  ...extra,
})

function rig(nodes) {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  return { byId, backlinks: buildBacklinks(nodes) }
}

test('buildBacklinks：谁 refs 了我（反向索引）', () => {
  const nodes = [
    nodeOf('r_1', '埋下子弹', T0 - 3000, { refs: ['f_ev1'] }),
    nodeOf('r_2', '后续', T0 - 2000, { refs: ['r_1'] }),
    nodeOf('r_3', '闭环', T0 - 1000, { refs: ['r_2'] }),
  ]
  const back = buildBacklinks(nodes)
  assert.deepEqual([...back.get('r_1')], ['r_2'])
  assert.deepEqual([...back.get('r_2')], ['r_3'])
  assert.ok(back.get('f_ev1'), '事件 id 也记（建图时无法分辨）——遍历靠 byId 出局')
})

test('collectChain：命中中段也能两头拽（前因 + 后果），环号按时间、第 1 环 = 最早的子弹', () => {
  const nodes = [
    nodeOf('r_1', '埋下子弹：跟同事吵架', T0 - 3000),
    nodeOf('r_2', '有后续：又提起这个同事', T0 - 2000, { refs: ['r_1'] }),
    nodeOf('r_3', '跨年闭环：那同事被开除了', T0 - 1000, { refs: ['r_2'], status: 'resolved' }),
  ]
  const { byId, backlinks } = rig(nodes)
  const g = collectChain({ seeds: [byId.get('r_2')], byId, backlinks, isEligible: () => true })
  assert.equal(g.size, 3)
  assert.deepEqual(g.ids, ['r_1', 'r_2', 'r_3'], '按时间升序')
  assert.equal(g.newest.id, 'r_3')
  const rings = ringNumbers(g.nodes)
  assert.equal(rings.get('r_1'), 1)
  assert.equal(rings.get('r_2'), 2)
  assert.equal(rings.get('r_3'), 3)
})

test('collectChain：命中最早的子弹 → 反向拽出全部后续；refs 指向已删 id 静默跳过', () => {
  const nodes = [
    nodeOf('r_1', '埋下子弹', T0 - 3000),
    nodeOf('r_2', '后续', T0 - 2000, { refs: ['r_gone', 'r_1'] }),
  ]
  const { byId, backlinks } = rig(nodes)
  const g = collectChain({ seeds: [byId.get('r_1')], byId, backlinks, isEligible: () => true })
  assert.deepEqual(g.ids, ['r_1', 'r_2'], 'r_gone 不在（byId 里没有）')
})

test('collectChain：isEligible 拦住的条不入链也不穿过（sealed 断藤）', () => {
  const nodes = [
    nodeOf('r_1', '埋下子弹', T0 - 3000),
    nodeOf('r_2', '被按住的中间一环', T0 - 2000, { refs: ['r_1'], sealed: true }),
    nodeOf('r_3', '闭环', T0 - 1000, { refs: ['r_2'] }),
  ]
  const { byId, backlinks } = rig(nodes)
  const g = collectChain({ seeds: [byId.get('r_1')], byId, backlinks, isEligible: (n) => !n.sealed })
  assert.deepEqual(g.ids, ['r_1'], 'r_2 被拦 → r_3 也到不了（藤在那儿断）')
})

test('collectChain：种子自身无条件入链（它是命中条，可见性调用方已把关）', () => {
  const nodes = [nodeOf('r_1', '被按住的命中条', T0, { sealed: true })]
  const { byId, backlinks } = rig(nodes)
  const g = collectChain({ seeds: [byId.get('r_1')], byId, backlinks, isEligible: (n) => !n.sealed })
  assert.deepEqual(g.ids, ['r_1'])
})

test('collectChain：scanMax 兜底防爆炸（环数到上限就停）', () => {
  const nodes = []
  for (let i = 0; i < 30; i += 1) {
    const id = `r_${String(i).padStart(2, '0')}`
    const prev = i ? [`r_${String(i - 1).padStart(2, '0')}`] : []
    nodes.push(nodeOf(id, `第 ${i} 环`, T0 - (30 - i) * 1000, { refs: prev }))
  }
  const { byId, backlinks } = rig(nodes)
  const g = collectChain({ seeds: [byId.get('r_00')], byId, backlinks, isEligible: () => true })
  assert.equal(g.size, CHAIN_SCAN_MAX)
})

test('collectChain：空种子/无参 → 空链不炸', () => {
  assert.equal(collectChain({}).size, 0)
  assert.deepEqual(collectChain({ seeds: [], byId: new Map(), backlinks: new Map() }).ids, [])
})
