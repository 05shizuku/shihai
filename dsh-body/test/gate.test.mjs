/**
 * gate.test.mjs —— 注意门控 v1（生命内核三期）钉组。
 *
 * 九族钉：
 *   1. 四条拍板例逐字命中（任务书口径：皮质醇>60 且 精力<40 / 多巴胺>60 / 催产素>50 / 全中性兜底）
 *   2. 阈值严格性：恰好在阈值上（60/40/60/50）不算命中（gt/lt 严格比较）
 *   3. 规则按序取第一条命中的（特异性高的排前面）
 *   4. 通道缺省/旧状态（snapshot=null）→ ''（不凭空造倾向，不占行）
 *   5. 规则表可配：自定义表整体生效（阈值/文案/兜底都能换）
 *   6. resolveGateRules：坏形回落默认表（坏配置不炸渲染）；坏条目滤掉、好条目保留
 *   7. DEFAULTS_V2.gate ↔ gate.js GATE_RULES 同字面 twin（C0-8 零 import 的代价，双向锁死）
 *   8. renderBody 接线：「· 回复倾向：…」紧跟「· 情绪底色」行之后、兜底句之前；
 *      v1 旧状态不添行；零阿拉伯数字；第 5 参规则表能换
 *   9. cfg.v2.gate 深合并覆盖：mergeV2Cfg 出口的 gate 喂回 gateReplyLine 行为跟着变
 *
 * 硬线钉：只输出提示行，不做任何闸（本模块无拦截面可测——钉「输出只有一句话」即钉住边界）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import { GATE_RULES, gateReplyLine, resolveGateRules } from '../lib/gate.js'
import { DEFAULTS_V2, mergeV2Cfg } from '../lib/body-v2.mjs'
import { renderBody } from '../lib/body.js'

const NOW = new Date(2026, 11, 19, 12, 0, 0).getTime()

/** 中性起点（各通道常态基线附近；energy 60） */
const st = (over = {}) => ({
  channels: {
    dopamine: 45,
    norepinephrine: 30,
    cortisol: 20,
    endorphin: 35,
    serotonin: 55,
    oxytocin: 30,
    ...(over.channels ?? {}),
  },
  energy: 60,
  ...(over.rest ?? {}),
})

test('T-1 四条拍板例逐字命中（任务书口径）', () => {
  const 烦累 = gateReplyLine(channelOf({ cortisol: 65, energy: 35 }))
  assert.equal(烦累, '有点烦又累，别指望秒回', '皮质醇>60 且 精力<40 → 烦又累')
  assert.equal(gateReplyLine(channelOf({ dopamine: 65 })), '兴致高，可能会主动找话说', '多巴胺>60 → 兴致高')
  assert.equal(gateReplyLine(channelOf({ oxytocin: 55 })), '现在很愿意聊', '催产素>50 → 愿意聊')
  assert.equal(gateReplyLine(channelOf({})), '平淡，正常节奏', '全中性 → 平淡，正常节奏（兜底）')
})

/** channelOf：over 平铺覆盖（六通道进 channels，energy 单拎），返回 channelSnapshot 同形读数 */
const channelOf = (over = {}) => {
  const { energy, ...channels } = over
  const s = st({ channels, rest: energy !== undefined ? { energy } : {} })
  return { ...s.channels, energy: s.energy }
}

test('T-2 阈值严格性：恰好在阈值上不算命中（gt/lt 严格比较）', () => {
  assert.equal(gateReplyLine(channelOf({ cortisol: 60, energy: 35 })), '平淡，正常节奏', '皮质醇=60 不>60')
  assert.equal(gateReplyLine(channelOf({ cortisol: 65, energy: 40 })), '平淡，正常节奏', '精力=40 不<40')
  assert.equal(gateReplyLine(channelOf({ dopamine: 60 })), '平淡，正常节奏', '多巴胺=60 不>60')
  assert.equal(gateReplyLine(channelOf({ oxytocin: 50 })), '平淡，正常节奏', '催产素=50 不>50')
  assert.equal(gateReplyLine(channelOf({ cortisol: 61, energy: 39 })), '有点烦又累，别指望秒回', '61/39 过线')
})

test('T-3 规则按序取第一条命中的（排前面的赢）', () => {
  // 同时满足「烦又累」与「兴致高」：烦又累排第一 → 取第一
  assert.equal(gateReplyLine(channelOf({ cortisol: 65, energy: 35, dopamine: 70 })), '有点烦又累，别指望秒回')
  // 只满足第二条：取第二
  assert.equal(gateReplyLine(channelOf({ dopamine: 70 })), '兴致高，可能会主动找话说')
})

test('T-4 通道缺省/旧状态：snapshot=null/undefined → 空串不占行（不凭空造倾向）', () => {
  assert.equal(gateReplyLine(null), '')
  assert.equal(gateReplyLine(undefined), '')
  assert.equal(gateReplyLine('垃圾'), '')
  assert.equal(gateReplyLine({}), '平淡，正常节奏', '对象在但读数缺 → 兜底（不空转不抛错）')
})

test('T-5 规则表可配：自定义阈值/文案/兜底整体生效', () => {
  const custom = {
    rules: [
      { when: { serotonin: { lt: 30 }, norepinephrine: { gt: 70 } }, text: '又慌又虚，先缓缓再说' },
    ],
    fallback: { text: '还好，照常节奏' },
  }
  assert.equal(gateReplyLine(channelOf({ serotonin: 20, norepinephrine: 80 }), custom), '又慌又虚，先缓缓再说')
  assert.equal(gateReplyLine(channelOf({}), custom), '还好，照常节奏', '没命中 → 自定义兜底')
})

test('T-6 resolveGateRules：坏形回落默认表；坏条目滤掉、好条目保留；绝不抛错', () => {
  for (const bad of [null, undefined, '垃圾', 42, {}, { rules: '垃圾' }, { rules: null }]) {
    const got = resolveGateRules(bad)
    assert.deepEqual(got, GATE_RULES, `坏形 ${JSON.stringify(bad) ?? String(bad)} → 默认表`)
  }
  const mixed = resolveGateRules({
    rules: [
      '垃圾条目',
      { when: { dopamine: { gt: 60 } }, text: '兴致高（改过的文案）' },
      { when: '垃圾 when', text: '不该留' },
      { when: { cortisol: { gt: 60 } }, text: '   ' },
    ],
    fallback: { text: '  ' },
  })
  assert.deepEqual(mixed.rules, [{ when: { dopamine: { gt: 60 } }, text: '兴致高（改过的文案）' }], '坏条目滤掉、好条目保留')
  assert.deepEqual(mixed.fallback, GATE_RULES.fallback, '坏兜底回落默认兜底')
})

test('T-7 DEFAULTS_V2.gate ↔ gate.js GATE_RULES 同字面 twin（C0-8 零 import 的代价，双向锁死）', () => {
  assert.deepEqual(DEFAULTS_V2.gate, GATE_RULES, '配置面与实现面一字不差——要改两边一起改')
})

test('T-8 renderBody 接线：回复倾向行紧跟情绪底色行；v1 旧状态不添行；零数字；规则表可换', () => {
  const v2 = st({ channels: { cortisol: 65 }, rest: { energy: 35 } })
  const text = renderBody(v2, NOW, {})
  assert.ok(text.includes('\n· 情绪底色：'), '情绪底色行在场（对照）')
  assert.ok(text.includes('\n· 回复倾向：有点烦又累，别指望秒回\n'), '回复倾向行逐字在场')
  assert.ok(text.indexOf('回复倾向') > text.indexOf('情绪底色'), '情绪底色在前')
  assert.ok(text.indexOf('回复倾向') < text.indexOf('（这些是感觉'), '在兜底句之前')
  const v1 = { hunger: 30, energy: 78, mood: 5, anger: 0, sadness: 0 }
  assert.ok(!renderBody(v1, NOW, {}).includes('回复倾向'), 'v1 旧状态无 channels → 不添行（不占行）')
  const customText = renderBody(v2, NOW, {}, '', {
    rules: [{ when: { energy: { lt: 40 } }, text: '人很累，长话短说' }],
    fallback: { text: '还行' },
  })
  assert.ok(customText.includes('· 回复倾向：人很累，长话短说\n'), '第 5 参规则表生效')
  for (const line of renderBody(v2, NOW, {}).split('\n')) {
    assert.ok(!/[0-9０-９]/.test(line), `注入行零阿拉伯数字（${line}）`)
  }
})

test('T-9 cfg.v2.gate 深合并覆盖：mergeV2Cfg 出口喂回 gateReplyLine 行为跟着变', () => {
  const merged = mergeV2Cfg({ v2: { gate: { rules: [{ when: { serotonin: { lt: 10 } }, text: '蔫着呢，先不吵' }], fallback: { text: '还好' } } } })
  assert.deepEqual(merged.gate.rules, [{ when: { serotonin: { lt: 10 } }, text: '蔫着呢，先不吵' }], 'rules 数组整体替换（deepInto 已知边界）')
  assert.equal(merged.gate.fallback.text, '还好', 'fallback 深合并')
  assert.equal(gateReplyLine(channelOf({ serotonin: 5 }), resolveGateRules(merged.gate)), '蔫着呢，先不吵')
  // 坏覆盖回落默认表（坏配置不炸渲染）
  const bad = mergeV2Cfg({ v2: { gate: '垃圾' } })
  assert.equal(gateReplyLine(channelOf({ cortisol: 65, energy: 35 }), resolveGateRules(bad.gate)), '有点烦又累，别指望秒回')
})
