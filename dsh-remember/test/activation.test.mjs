import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  ACTIVATION_AXES,
  DAWN_END_H,
  DAWN_START_H,
  DEEP_NIGHT_END_H,
  DEEP_NIGHT_START_H,
  ECHO_TAU_MS,
  ECHO_WINDOW_MS,
  RECENT_RECALL_MS,
  RECENCY_TAU_BASE_MIN,
  RECENCY_TAU_SPAN_MIN,
  REPEAT_FULL,
  RISE,
  activationOf,
  conditionMatches,
  conditionRise,
  isDeepNight,
  isEarlyMorning,
  recencyAxis,
  recencyTauMinutes,
  repeatAxis,
  repeatCounts,
  textHitsBody,
  themeKey,
  weightAxis,
} from '../../core/activation.js'
import { rankNodes, renderSection, searchNodes, summaryOf } from '../../core/memory.js'
import { fitAxis } from '../../core/activation.js'
import { createBook } from '../../core/protocol/book.js'
import { createLedgerCommands } from '../commands/ledger.mjs'

const MIN = 60 * 1000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const NOW = Date.parse('2026-11-01T02:00:00.000Z')

test('四路权重和为 1，新近的钟是分钟级的', () => {
  const sum = ACTIVATION_AXES.weight + ACTIVATION_AXES.recency + ACTIVATION_AXES.fit + ACTIVATION_AXES.repeat
  assert.ok(Math.abs(sum - 1) < 1e-9, `凸组合权重和应为 1，实际 ${sum}`)
  // 分量占大头 —— 分量是我写下的判断
  assert.ok(ACTIVATION_AXES.weight > ACTIVATION_AXES.recency, '分量这一路得比新近重')
  assert.equal(RECENCY_TAU_BASE_MIN, 30)
  assert.equal(RECENCY_TAU_SPAN_MIN, 90)
  assert.equal(REPEAT_FULL, 4)
})

test('两把钟：新近按分钟到小时，自我按月，分量淡按天', () => {
  assert.equal(recencyTauMinutes(0), 30) // 轻：半小时就凉了一半
  assert.equal(recencyTauMinutes(1), 120) // 重：两个小时才凉一半
  // 自我不吃分钟这一套：weight 0.5 → (30 + 135) 天，换算成分钟
  const month = (30 + 270 * 0.5) * 24 * 60
  assert.equal(recencyTauMinutes(0.5, 'self'), month)
  // 思量也在「我」的层（2026-11-18 定案 A）：按月淡，不按天
  assert.equal(recencyTauMinutes(0.5, 'narration'), month)
  // 「SELF」大小写无所谓
  assert.equal(recencyTauMinutes(0.5, 'Self'), month)
})

test('新近：刚写下的≈1，两小时前的轻条已经凉了大半，自我隔天还很热', () => {
  const fresh = { weight: 0.5, at: NOW, lastAt: NOW, kind: 'fact' }
  assert.ok(recencyAxis(fresh, NOW) > 0.999)
  const twoHours = { weight: 0.5, at: NOW - 2 * HOUR, lastAt: NOW - 2 * HOUR, kind: 'fact' }
  const r = recencyAxis(twoHours, NOW)
  assert.ok(r > 0 && r < 0.3, `两小时的轻条新近应很小，实际 ${r}`)
  const self = { weight: 0.5, at: NOW - 1 * DAY, lastAt: NOW - 1 * DAY, kind: 'self' }
  assert.ok(recencyAxis(self, NOW) > 0.99, '自我隔一天的新近应还接近 1（按月淡）')
  // 没时间的、坏时间的 → 0
  assert.equal(recencyAxis({}, NOW), 0)
  assert.equal(recencyAxis(null, NOW), 0)
})

test('分量淡：就是我写下的分量按天淡（跟老 score 那一层同口径）', () => {
  const fresh = { weight: 0.8, at: NOW, lastAt: NOW, kind: 'fact' }
  assert.ok(Math.abs(weightAxis(fresh, NOW) - 0.8) < 1e-9)
  const twoMonths = { weight: 0.8, at: NOW - 60 * DAY, lastAt: NOW - 60 * DAY, kind: 'fact' }
  const w = weightAxis(twoMonths, NOW)
  assert.ok(w > 0.3 && w < 0.55, `两个月后的分量轴应明显缩水，实际 ${w}`)
})

test('主题键：同一组标签算同一主题，标签的顺序和大小写不算身份', () => {
  assert.equal(themeKey({ tags: ['快层', '身体'] }), '快层|身体')
  assert.equal(themeKey({ tags: ['身体', '快层'] }), '快层|身体')
  assert.equal(themeKey({ tags: ['  身体 ', '快层'] }), '快层|身体')
  assert.equal(themeKey({ tags: [] }), '')
  assert.equal(themeKey({}), '')
})

test('复现计数：只数活着的同主题条，按住的、被顶掉的不算', () => {
  const nodes = [
    { id: 'a', tags: ['x'], sealed: false },
    { id: 'b', tags: ['X'], sealed: false },
    { id: 'c', tags: ['x'], sealed: true },
    { id: 'd', tags: ['x'], superseded: true },
    { id: 'e', tags: [] },
  ]
  const counts = repeatCounts(nodes)
  assert.equal(counts.get('x'), 2)
  assert.equal(counts.has(''), false)
})

test('复现轴：hits + 被碰 + 同主题同伴，攒满 4 次算 1', () => {
  const counts = new Map([['x', 3]])
  const n = { hits: 1, touches: [{ at: NOW }, { at: NOW }], tags: ['x'] }
  // 1 hit + 2 touches + 2 peers = 5 → 封顶 1
  assert.equal(repeatAxis(n, counts), 1)
  const lonely = { hits: 0, touches: [], tags: [] }
  assert.equal(repeatAxis(lonely, counts), 0)
  const half = { hits: 2, touches: [], tags: ['x'] } // 2 hits + 2 peers = 4 → 1
  assert.equal(repeatAxis(half, counts), 1)
  const quarter = { hits: 1, touches: [], tags: ['x'] } // 1 + 2 = 3 → 0.75
  assert.equal(repeatAxis(quarter, counts), 0.75)
})

test('契合：真的刚发生过的事（事件池）对得上就高；自己那条要从池里摘掉', () => {
  const node = { id: 'r_1', text: '快层事件要用游标增量抄', tags: ['快层'] }
  // 别的条刚说过同一件事 → topic 命中
  const withPeer = fitAxis(node, { events: [{ id: 'r_2', text: '快层事件要用游标增量抄进中层' }] })
  const withoutAny = fitAxis(node, { events: [{ id: 'r_3', text: '今天吃了饭' }] })
  assert.ok(withPeer > withoutAny, `命中事件应比不相关高：${withPeer} vs ${withoutAny}`)
  // 自己那条在池里 → 必须摘掉，不然恒满
  const withSelf = fitAxis(node, { events: [{ id: 'r_1', text: '快层事件要用游标增量抄' }] })
  const withNothing = fitAxis(node, { events: [] })
  assert.equal(withSelf, withNothing, '事件池里自己的那条不该抬自己的契合')
  // 事件池里有内容但都不沾边，比空池还低（空池是中性的 0.5）
  assert.ok(withNothing > withoutAny || withoutAny < 0.5, '不相关事件不该比空池更抬高')
})

test('契合：当前目录对得上（scope）、文件真的在（path）都算数', () => {
  const node = { id: 'r_2', text: '去看 E:\\shihai-fixtures\\Plugin\\dsh-remember\\index.js 的接缝', tags: [] }
  const cwd = 'E:\\shihai-fixtures\\Plugin\\dsh-remember'
  const inScope = fitAxis(node, { cwd, roots: [cwd], events: [] })
  const nowhere = fitAxis(node, { cwd: '', roots: [], events: [] })
  assert.ok(inScope > nowhere, `目录对得上应更高：${inScope} vs ${nowhere}`)
  // 文件真的在 —— exists 注入
  const withFile = fitAxis(node, { cwd, roots: [cwd], events: [], exists: (p) => p.includes('index.js') })
  assert.ok(withFile >= inScope, '文件真的在只会加分或持平')
  // 范围外的文件不查
  const outside = { id: 'r_3', text: 'C:\\Windows\\system32\\config.sys 写着什么', tags: [] }
  const outVal = fitAxis(outside, { cwd, roots: [cwd], events: [], exists: () => true })
  assert.ok(outVal < 1, '范围外的文件不该因为 exists 被查而拿满分')
})

test('激活度：凸组合落在 [0,1]，按住的直接 -1，刚写的重条稳居第一', () => {
  const freshHeavy = { id: 'a', kind: 'decision', weight: 0.9, at: NOW, lastAt: NOW, tags: ['重要'], text: '先做地基', changes: 'x' }
  const oldHeavy = { id: 'b', kind: 'decision', weight: 0.9, at: NOW - 3 * DAY, lastAt: NOW - 3 * DAY, tags: ['重要'], text: '三天前定的方向', changes: 'x' }
  const freshLight = { id: 'c', kind: 'fact', weight: 0.5, at: NOW, lastAt: NOW, tags: [], text: '随手记的', changes: 'x' }
  const sealed = { id: 'd', kind: 'fact', weight: 1, at: NOW, lastAt: NOW, tags: [], text: '被按住的', sealed: true }
  const ctx = { events: [], repeatCounts: repeatCounts([freshHeavy, oldHeavy, freshLight, sealed]) }
  const a = activationOf(freshHeavy, NOW, ctx)
  const b = activationOf(oldHeavy, NOW, ctx)
  const c = activationOf(freshLight, NOW, ctx)
  const d = activationOf(sealed, NOW, ctx)
  assert.ok(a.activation > 0.5 && a.activation <= 1, `刚写的重条应最高：${a.activation}`)
  assert.ok(b.activation > c.activation, `三天前的重要决定（${b.activation}）不该被刚写的小事（${c.activation}）压过`)
  assert.ok(b.activation > 0.3 && b.activation < a.activation)
  assert.equal(d.activation, -1)
  assert.ok(a.axes.weight > 0 && a.axes.recency > 0.9)
  // 各路都拆得开
  for (const k of ['weight', 'recency', 'fit', 'repeat']) {
    assert.ok(typeof a.axes[k] === 'number' && a.axes[k] >= 0 && a.axes[k] <= 1)
  }
})

test('rankNodes 吃 scoreOf：换成分数函数排名就跟着换，不给就用老 score', () => {
  const nodes = [
    // R13.1：old=verified（有证据的重条）、new=unchecked（刚写的未核验轻条）——
    // 设计核心场景：verified 压过 unchecked，即使后者更新（这正是验证乘子的意义）
    { id: 'old', kind: 'fact', weight: 0.9, at: NOW, lastAt: NOW, tags: [], text: '老的重的', changes: 'x', verificationStatus: 'verified' },
    { id: 'new', kind: 'fact', weight: 0.5, at: NOW, lastAt: NOW, tags: [], text: '新的轻的', changes: 'x', verificationStatus: 'unchecked' },
  ]
  const legacy = rankNodes(nodes, NOW, { limit: 2 })
  assert.equal(legacy[0].node.id, 'old') // 老 score：分量主导
  // 倒过来打分 → 排名跟着倒
  const reversed = rankNodes(nodes, NOW, { limit: 2, scoreOf: (n, t) => -rankNodes([n], t)[0].score })
  assert.equal(reversed[0].node.id, 'new')
  // 激活度注入：verified 重条压过 unchecked 轻条（验证乘子的设计意图——unchecked 0.9 分量只算 0.63）
  const act = rankNodes(nodes, NOW, {
    limit: 2,
    scoreOf: (n, t) => activationOf(n, t, { events: [] }).activation,
  })
  assert.equal(act[0].node.id, 'old')
})

test('renderSection / searchNodes / summaryOf 都吃同一个 scoreOf', () => {
  const nodes = [
    { id: 'r1', kind: 'open', weight: 0.9, at: NOW - 10 * DAY, lastAt: NOW - 10 * DAY, tags: [], text: '很重的没结的事', changes: 'x', conflicts: 'y', willDo: 'z' },
    { id: 'r2', kind: 'fact', weight: 0.6, at: NOW, lastAt: NOW, tags: [], text: '刚写下的带判断的条', changes: 'x', conflicts: 'y', willDo: 'z' },
    { id: 'r3', kind: 'fact', weight: 0.5, at: NOW - DAY, lastAt: NOW - DAY, tags: [], text: '昨天的事', changes: 'x', conflicts: 'y', willDo: 'z' },
  ]
  // 渲染段落：注入「永远选 r2」的分数函数，r2 必须排在正文第一行
  const section = renderSection(nodes, {
    now: NOW,
    limit: 2,
    scoreOf: (n) => (n.id === 'r2' ? 1 : 0),
  })
  const firstLine = section.split('\n')[1] ?? ''
  assert.ok(firstLine.includes('刚写下的带判断的条'), `注入后 r2 应排最前：${section}`)
  // 按词翻：命中数优先，同命中再按注入的分数
  const hits = searchNodes(nodes, '带判断', { now: NOW, limit: 3, scoreOf: (n) => (n.id === 'r3' ? 1 : 0) })
  assert.equal(hits[0].node.id, 'r2') // 只有 r2 命中
  // 空词走 rankNodes：注入谁就翻谁
  const none = searchNodes(nodes, '', { now: NOW, limit: 3, scoreOf: (n) => (n.id === 'r2' ? 1 : 0) })
  assert.equal(none[0].node.id, 'r2')
  // summaryOf 的 top 分数也跟着注入走
  const s = summaryOf(nodes, NOW, { scoreOf: () => 0.42 })
  assert.ok(Math.abs(s.topScore - 0.42) < 1e-9, `topScore 应为注入值：${s.topScore}`)
  // 不注入 → 老 score 照旧
  const s2 = summaryOf(nodes, NOW)
  assert.ok(s2.topScore > 0)
})

test('唤醒回弹：回声按熏习势力抬复现轴（现行熏种子，2026-11-16）', () => {
  // 窗口 = 3τ：衰减由指数（τ = 14 天）负责，窗口只挡极端老数据（边缘 ≈5%，无悬崖）
  assert.equal(ECHO_WINDOW_MS, 3 * ECHO_TAU_MS, '回声窗口 = 3τ = 42 天')
  assert.equal(ECHO_TAU_MS, 14 * DAY, '熏习半衰期 14 天：比新近的分钟级慢、比分量的天级快')
  const n = { id: 'r1', hits: 0, touches: [], tags: [] }
  // 没回声 = 0
  assert.equal(repeatAxis(n, new Map(), 0), 0)
  // 熏习势力是小数：刚熏的一次 ≈1 份 → 1/4 = 0.25
  assert.equal(repeatAxis(n, new Map(), 1), 0.25)
  // 陈年回声的势力（30 天前 ≈0.118）照样按比例计入，不丢也不虚增
  assert.ok(Math.abs(repeatAxis(n, new Map(), 0.118) - 0.118 / 4) < 1e-9, '小数势力按比例进复现轴')
  // 负数、坏值当 0
  assert.equal(repeatAxis(n, new Map(), -3), 0)
  assert.equal(repeatAxis(n, new Map(), NaN), 0)
  // 封顶：回声势力再大也只算满一路
  assert.equal(repeatAxis(n, new Map(), 99), 1)
  // activationOf 从 ctx.echoes（Map）里拿
  const echoes = new Map([['r1', 3], ['r2', 1]])
  const withEcho = activationOf(n, NOW, { events: [], echoes })
  const noEcho = activationOf(n, NOW, { events: [] })
  assert.ok(withEcho.activation > noEcho.activation, `被想起的该更热：${withEcho.activation} vs ${noEcho.activation}`)
  assert.ok(Math.abs(withEcho.axes.repeat - 0.75) < 1e-9, `势力 3 份 → 复现 0.75，实际 ${withEcho.axes.repeat}`)
  // 别的条的回声不串门
  const other = activationOf({ id: 'r9', hits: 0, touches: [], tags: [] }, NOW, { events: [], echoes })
  assert.equal(other.axes.repeat, 0, '没有回声的条不该被别人的回声抬高')
})

test('违熏不进复现轴：activationOf 的 ctx 里没有违熏，激活度不知道它存在（2026-11-16）', () => {
  // 违熏是「校正质量」的账 —— 拿它扣现行倾向就把逻辑搞反了；
  // 这条钉住「违熏不在激活度的任何一路里」，谁想把接进去先过这一关
  const n = { id: 'r1', hits: 0, touches: [], tags: [], text: 'x', weight: 0.5, at: NOW, lastAt: NOW }
  const a = activationOf(n, NOW, { events: [] })
  assert.equal(a.axes.repeat, 0)
  // R13.1：验证系数进 weight 贡献（缺字段=unchecked→×0.7）——违熏依然不在任何一路里
  assert.ok(Math.abs(a.activation - (0.45 * a.axes.weight * 0.7 + 0.15 * a.axes.recency + 0.25 * a.axes.fit)) < 1e-9,
    '激活度 = 三路和×验证系数（repeat 为 0）—— 违熏不参与')
})

test('违熏不进 repeatAxis：repeatAxis 只吃 hits/touches/peers/echoes 四样（2026-11-16）', () => {
  // 签名钉死：第三个参数是熏习势力（数字），没有第五个「违熏」参数
  assert.equal(repeatAxis({ id: 'r1', hits: 0, touches: [], tags: [] }, new Map(), 0), 0)
  assert.equal(repeatAxis({ id: 'r1', hits: 2, touches: [], tags: [] }, new Map(), 1), 0.75)
})

// ---------------------------------------------------------------- 待众缘（识海路线图五，2026-11-28）

test('待众缘：无 conditions 的 ctx 与旧结果逐位一致（底座不动的钉）', () => {
  // 染色都在场的节点：缺省路径照旧走纯凸组合，一分不多
  const node = { id: 'a', kind: 'decision', weight: 0.9, at: NOW, lastAt: NOW, tags: ['重要'], text: '先做地基', changes: 'x', moodAt: { dominant: 'warm' } }
  const without = activationOf(node, NOW, { events: [] })
  const withUndefined = activationOf(node, NOW, { events: [], conditions: undefined })
  const bare = activationOf(node, NOW)
  assert.equal(withUndefined.activation, without.activation, 'ctx.conditions 显式 undefined 与不给逐位一致')
  assert.equal(bare.activation, without.activation, '连 ctx 都不给也一样')
  // 逐位 = 就是 ADR-0002 那笔凸组合 ×R13.1 验证系数（缺字段=unchecked→weight 贡献 ×0.7）
  const convex =
    ACTIVATION_AXES.weight * without.axes.weight * 0.7 +
    ACTIVATION_AXES.recency * without.axes.recency +
    ACTIVATION_AXES.fit * without.axes.fit +
    ACTIVATION_AXES.repeat * without.axes.repeat
  assert.ok(Math.abs(without.activation - Math.max(0, Math.min(1, convex))) < 1e-12, `结果就是凸组合×验证系数：${without.activation} vs ${convex}`)
  // conditions 在场但一条缘都不中 → 同样不动底座
  const empty = activationOf(node, NOW, { events: [], conditions: { tone: 'calm', deepnight: false, recentRecalls: new Map(), bodyWords: [] } })
  assert.equal(empty.activation, without.activation)
})

test('待众缘：单缘不加、两缘 +0.08、三缘 +0.18（众缘和合非线性钉）', () => {
  assert.equal(RISE.two, 0.08)
  assert.equal(RISE.three, 0.18)
  assert.ok(RISE.three > 2 * RISE.two, '三缘大跃比两个小跃高——条件聚合，不是线性翻倍')
  const node = { id: 'm', kind: 'fact', weight: 0.5, at: NOW, lastAt: NOW, tags: [], text: '肚子有点饿', changes: 'x', moodAt: { dominant: 'warm' } }
  const toneWarm = { tone: 'warm' }
  const bodyHit = { bodyWords: ['此刻有点饿'] }
  const justRecalled = { recentRecalls: new Map([['m', NOW - 5 * MIN]]) }
  // 单缘：众缘和合，不是单缘起意——一条缘不加
  assert.equal(conditionRise(node, toneWarm), 0)
  assert.equal(conditionRise(node, bodyHit), 0)
  assert.equal(conditionRise(node, justRecalled), 0)
  // 两缘：小跃
  assert.equal(conditionRise(node, { ...toneWarm, ...bodyHit }), RISE.two)
  // 三缘：大跃
  const three = { ...toneWarm, ...bodyHit, ...justRecalled }
  assert.equal(conditionRise(node, three), RISE.three)
  // 端到端：activationOf = 底座 + 跃升，且四路 axes 一动不动（跃升不进任何一路）
  const base = activationOf(node, NOW, { events: [] })
  const risen = activationOf(node, NOW, { events: [], conditions: three })
  assert.ok(Math.abs(risen.activation - (base.activation + RISE.three)) < 1e-9, `跃升应恰好 +0.18：${risen.activation} - ${base.activation}`)
  assert.ok(Math.abs(activationOf(node, NOW, { events: [], conditions: { ...toneWarm, ...bodyHit } }).activation - (base.activation + RISE.two)) < 1e-9, '两缘应恰好 +0.08')
  assert.deepEqual(risen.axes, base.axes)
})

test('待众缘：sealed 直接 -1，不吃跃升', () => {
  // 三条缘全中的按住条：要是吃跃升早就翻倍了——sealed 早退在最前，一分不加
  const sealed = { id: 's', kind: 'fact', weight: 1, at: NOW, lastAt: NOW, tags: [], text: '肚子有点饿', changes: 'x', sealed: true, moodAt: { dominant: 'warm' } }
  const conditions = { tone: 'warm', bodyWords: ['此刻有点饿'], recentRecalls: new Map([['s', NOW - MIN]]) }
  assert.equal(conditionMatches(sealed, conditions), 3, '三条缘在场——早退不是缘不够')
  const d = activationOf(sealed, NOW, { events: [], conditions })
  assert.equal(d.activation, -1)
  assert.deepEqual(d.axes, { weight: 0, recency: 0, fit: 0, repeat: 0 })
})

test('待众缘：clamp [0,1]——底座顶格时跃升不越界', () => {
  // 刚写下的重条 + 4 次 hits + 事件池同题：底座顶格（verified 才能顶到 1——unchecked×0.7 顶不上去），
  // 三缘再跃 +0.18 越过 1，必须被 clamp 回 1
  const hot = { id: 'h', kind: 'decision', weight: 1, at: NOW, lastAt: NOW, tags: [], text: '肚子有点饿', changes: 'x', hits: 4, moodAt: { dominant: 'warm' }, verificationStatus: 'verified' }
  const conditions = { tone: 'warm', bodyWords: ['此刻有点饿'], recentRecalls: new Map([['h', NOW - MIN]]) }
  const base = activationOf(hot, NOW, { events: [{ id: 'e1', text: '肚子有点饿' }] })
  assert.ok(base.activation < 1, `底座未封死：${base.activation}`)
  const risen = activationOf(hot, NOW, { events: [{ id: 'e1', text: '肚子有点饿' }], conditions })
  assert.equal(risen.activation, 1, '底座 + 跃升越过 1 时必须被 clamp 回 1')
  assert.ok(risen.activation >= base.activation)
})

test('待众缘：tone=calm 不算情绪缘；等无间缘 30 分钟窗外不算', () => {
  assert.equal(RECENT_RECALL_MS, 30 * MIN)
  // tone=calm：calm 是底色不是缘，谁都不该靠平静白拿跃升
  const calmNode = { id: 'c1', kind: 'fact', weight: 0.5, at: NOW, lastAt: NOW, tags: [], text: 'x', changes: 'x', moodAt: { dominant: 'calm' } }
  assert.equal(conditionMatches(calmNode, { tone: 'calm' }), 0)
  assert.equal(conditionRise(calmNode, { tone: 'calm' }), 0)
  // 节点染着色，但当下 tone=calm → 同样不算
  const warmNode = { ...calmNode, id: 'c2', moodAt: { dominant: 'warm' } }
  assert.equal(conditionMatches(warmNode, { tone: 'calm' }), 0)
  // 等无间缘的窗在快照侧收口（conditionMatches 没有时钟，只认收口过的图）：
  // 过期 at / 正好压线（= 窗长，严格小于）/ 未来的现行都进不了 recentRecalls。
  const book = { nodes: [], echoAt: new Map(), echoStatsCache: { at: 0, stats: new Map() } }
  book.echoAt.set('fresh', [NOW - 5 * MIN])
  book.echoAt.set('stale', [NOW - 31 * MIN])
  book.echoAt.set('edge', [NOW - RECENT_RECALL_MS])
  book.echoAt.set('future', [NOW + MIN])
  const ledger = createLedgerCommands({
    book,
    log: () => {},
    cfg: () => ({ enabled: true }),
    now: () => NOW,
    pulls: { pullFast() {}, pullIntent() {}, fastAllEvents: () => [], intentAllEvents: () => [] },
  })
  const actx = ledger.activationCtx({ cwd: '' }, NOW)
  const seed = (id) => ({ id, kind: 'fact', weight: 0.5, at: NOW, lastAt: NOW, tags: [], text: 'x', changes: 'x' })
  assert.equal(actx.conditions.recentRecalls.has('fresh'), true, '窗内的现行在图上')
  assert.equal(actx.conditions.recentRecalls.has('stale'), false, '31 分钟前过期——窗外不算')
  assert.equal(actx.conditions.recentRecalls.has('edge'), false, '正好压线不算（严格小于）')
  assert.equal(actx.conditions.recentRecalls.has('future'), false, '未来的不算现行')
  assert.equal(conditionMatches(seed('stale'), actx.conditions), 0, '过期 at 不抬缘')
  assert.equal(conditionMatches(seed('fresh'), actx.conditions), 1, '窗内现行抬一缘')
  // conditionMatches 本身没时钟：图里有什么算什么——别人的 id 不串门；坏入参不炸
  assert.equal(conditionMatches(seed('c3'), { recentRecalls: new Map([['别人', NOW - MIN]]) }), 0)
  assert.equal(conditionMatches(null, { tone: 'warm' }), 0)
  assert.equal(conditionMatches(seed('c3'), null), 0)
  assert.equal(conditionMatches(seed('c3')), 0)
})

test('待众缘：深夜旗只在 lonely/down 色上算命中；白天不算', () => {
  assert.equal(DEEP_NIGHT_START_H, 23)
  assert.equal(DEEP_NIGHT_END_H, 6)
  // 用本地钟点构造时刻——不赌测试机时区
  const atLocal = (h) => {
    const d = new Date(NOW)
    d.setHours(h, 0, 0, 0)
    return d.getTime()
  }
  assert.equal(isDeepNight(atLocal(23)), true, '23 点入深夜')
  assert.equal(isDeepNight(atLocal(0)), true, '0 点算深夜')
  assert.equal(isDeepNight(atLocal(5)), true, '5 点还算深夜')
  assert.equal(isDeepNight(atLocal(6)), false, '6 点整出深夜')
  assert.equal(isDeepNight(atLocal(12)), false, '白天不算深夜')
  assert.equal(isDeepNight(Number.NaN), false, '坏时间不炸，答不算')
  // 深夜旗只对低色（lonely/down）算命中
  const lonely = { id: 'n1', kind: 'fact', weight: 0.5, at: NOW, lastAt: NOW, tags: [], text: 'x', changes: 'x', moodAt: { dominant: 'lonely' } }
  const down = { ...lonely, id: 'n2', moodAt: { dominant: 'down' } }
  const warm = { ...lonely, id: 'n3', moodAt: { dominant: 'warm' } }
  assert.equal(conditionMatches(lonely, { deepnight: true }), 1)
  assert.equal(conditionMatches(down, { deepnight: true }), 1)
  assert.equal(conditionMatches(warm, { deepnight: true }), 0, '暖色不吃深夜共鸣')
  // 白天（deepnight=false）：同样的低色不算
  assert.equal(conditionMatches(lonely, { deepnight: false }), 0)
  // 深夜共鸣单独在场也只是 1 缘——单缘不加
  assert.equal(conditionRise(lonely, { deepnight: true }), 0)
})

test('待众缘：清晨旗只在 warm/pleased/curious 色上算命中；时段与深夜互斥（2026-12-10，识海.txt:57 的清晨半个字面）', () => {
  assert.equal(DAWN_START_H, 6, '清晨起点与深夜终点接续（06:00）')
  assert.equal(DAWN_END_H, 9, '清晨终点 09:00（裁量，复核=两周观测）')
  // 用本地钟点构造时刻——不赌测试机时区（深夜组同款）
  const atLocal = (h) => {
    const d = new Date(NOW)
    d.setHours(h, 0, 0, 0)
    return d.getTime()
  }
  assert.equal(isEarlyMorning(atLocal(6)), true, '6 点整入清晨')
  assert.equal(isEarlyMorning(atLocal(7)), true, '7 点算清晨')
  assert.equal(isEarlyMorning(atLocal(8)), true, '8 点还算清晨')
  assert.equal(isEarlyMorning(atLocal(9)), false, '9 点整出清晨')
  assert.equal(isEarlyMorning(atLocal(12)), false, '白天不算清晨')
  assert.equal(isEarlyMorning(Number.NaN), false, '坏时间不炸，答不算')
  // 时段互斥：任何整点 isDeepNight 与 isEarlyMorning 不同时为真（DEEP_NIGHT 止于 6、DAWN 起于 6）
  for (let h = 0; h < 24; h++) {
    assert.ok(!(isDeepNight(atLocal(h)) && isEarlyMorning(atLocal(h))), `${h} 点不得同时算深夜与清晨`)
  }
  // 晨缘只对亮色（warm/pleased/curious）算命中
  const warmNode = { id: 'd1', kind: 'fact', weight: 0.5, at: NOW, lastAt: NOW, tags: [], text: 'x', changes: 'x', moodAt: { dominant: 'warm' } }
  const pleased = { ...warmNode, id: 'd2', moodAt: { dominant: 'pleased' } }
  const curious = { ...warmNode, id: 'd3', moodAt: { dominant: 'curious' } }
  const lonely = { ...warmNode, id: 'd4', moodAt: { dominant: 'lonely' } }
  const calmNode = { ...warmNode, id: 'd5', moodAt: { dominant: 'calm' } }
  assert.equal(conditionMatches(warmNode, { dawn: true }), 1)
  assert.equal(conditionMatches(pleased, { dawn: true }), 1)
  assert.equal(conditionMatches(curious, { dawn: true }), 1)
  assert.equal(conditionMatches(lonely, { dawn: true }), 0, '低色不吃清晨共鸣（深夜的镜像面）')
  assert.equal(conditionMatches(calmNode, { dawn: true }), 0, 'calm 无色不共鸣')
  // 白天（dawn=false）与旧快照缺键（undefined）：同样的亮色都不算（零迁移钉——旧快照无 dawn 键 = 恒 false）
  assert.equal(conditionMatches(warmNode, { dawn: false }), 0)
  assert.equal(conditionMatches(warmNode, {}), 0)
  // 坏/缺染色不炸
  assert.equal(conditionMatches({ ...warmNode, moodAt: undefined }, { dawn: true }), 0)
  // 清晨共鸣单独在场也只是 1 缘——单缘不加；两缘照常小跃（聚合逻辑不变，只是可数的缘多了一族）
  assert.equal(conditionRise(warmNode, { dawn: true }), 0)
  assert.equal(conditionRise(warmNode, { dawn: true, tone: 'warm' }), RISE.two, '晨缘+基调缘 = 两缘小跃')
})

test('textHitsBody：剥脚手架后命中/不命中/空串不炸（2026-11-28 审核改：泛化双字不再白送身体缘）', () => {
  assert.equal(textHitsBody('肚子有点饿，想吃口热的', '此刻有点饿'), true, '剥掉「有点/此刻」后靠实字「饿」命中')
  assert.equal(textHitsBody('今天去了趟图书馆', '图书馆闭馆了'), true, '三字词拆双字滑窗也能中')
  assert.equal(textHitsBody('今天天气不错', '食堂开饭了'), false, '没有共享双字不算命中')
  assert.equal(textHitsBody('项目排期有点紧', '此刻有点饿'), false, '泛化双字「有点」不再命中（审核抓的误命中）')
  assert.equal(textHitsBody('中午吃过了，味道还行', '此刻刚吃过'), true, '「刚吃/吃过」实词照常命中')
  assert.equal(textHitsBody('今天心里挺高兴', '心里不平静'), false, '剥掉「心里」后无共享实词不硬凑（否定词不剥——粗粒度是声明取舍，复核看误命中分布）')
  assert.equal(textHitsBody('meeting at noon', 'coffee break'), false, '非 CJK 不命中')
  // 空串/坏值不炸，一律答不命中
  assert.equal(textHitsBody('', '有点饿'), false)
  assert.equal(textHitsBody('正文', ''), false)
  assert.equal(textHitsBody(null, '有点饿'), false)
  assert.equal(textHitsBody(undefined, undefined), false)
})

// 生产闸（2026-11-28 审核补钉）：conditionsEnabled=false 时 ctx 不带 conditions——
// 底座回到纯凸组合，跃升零触发。
test('待众缘生产闸：conditionsEnabled=false 关掉跃升，true 时快照挂 book（2026-11-28 回归钉）', () => {
  const NOW2 = Date.parse('2026-11-01T02:00:00.000Z')
  const mkBook = (conditionsEnabled) => {
    const dir = mkdtempSync(join(tmpdir(), 'cond-gate-'))
    const book = createBook({ dataDir: join(dir, 'book'), log: () => {}, dshHome: dir })
    const cfg = () => ({ enabled: true, conditionsEnabled, recallAudience: 'off' })
    const ledger = createLedgerCommands({ book, log: () => {}, cfg, now: () => NOW2, pulls: { pullFast: () => 0, pullIntent: () => 0, fastAllEvents: () => [], intentAllEvents: () => [] } })
    return { book, ledger, dir }
  }
  const off = mkBook(false)
  try {
    const ctxOff = off.ledger.activationCtx({}, NOW2)
    assert.equal(ctxOff.conditions, undefined, '关闸 → ctx 不带 conditions（底座回纯凸组合）')
  } finally {
    rmSync(off.dir, { recursive: true, force: true })
  }
  const on = mkBook(true)
  try {
    const ctxOn = on.ledger.activationCtx({}, NOW2)
    assert.ok(ctxOn.conditions && typeof ctxOn.conditions === 'object', '开闸 → ctx 带 conditions')
    assert.equal(ctxOn.conditions.dawn, isEarlyMorning(NOW2), '快照带 dawn 键，与 isEarlyMorning 同源（2026-12-10 晨缘⑤）')
    assert.equal(on.book.conditionsCache?.at, NOW2, '快照缓存挂 book（5 秒 TTL，ADR-0006 同族）')
    const ctxOn2 = on.ledger.activationCtx({}, NOW2 + 1000)
    assert.equal(on.book.conditionsCache.at, NOW2, '5 秒窗内复用缓存不重算')
  } finally {
    rmSync(on.dir, { recursive: true, force: true })
  }
})
