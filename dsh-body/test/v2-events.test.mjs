/**
 * v2-events.test.mjs —— 身体 v2 V2-3 · 事件流桥接层钉（身体 v2 V2-3 批，2026-12-01 落钉）
 * 落盘标记：与 lib/v2-events.mjs 配对（API=resolveV2Switch/readSproutEvents/sproutRowToEvent/mergeEventsByTime）
 *
 * 钉位（任务验收钉 + 设计稿 §9.3/§11 V2-3 行）：
 *   E-1 sprout 行归一化：{at,kind:'sprout',detail:{dominant,level}} → {t:'sprout',atMs,dominant,level}
 *       （v1 兼容面 praise/insult/sad 直通；comment/未知 kind/幻影行不发事件；坏行跳过不挡后行）
 *   E-2 Q7 强度门槛第一道闸在适配器：tense/restless 且 level<0.6 整行过滤（opts.levelGate 可覆盖）；
 *       核 levelGate 兜底第二道（直喂核的低强度紧张不进 anger 仍进 mood）——双层防钉
 *   E-3 字节游标续读：首读→游标；同游标重读空；追加→只出新增；重启（同游标状态）不重放旧账
 *   E-4 撕裂半行：没写完的尾巴不吃（pending 标出、游标原地），写完那拍续上
 *   E-5 截断 reset：源被重写（size<offset）→ 从头重读 + reset 标出 + 游标钉新尾（R1A-03 同款）
 *   E-6 blocked ≠ 空：目录形/读不动 → blocked=true 游标原地（R1C-03 校准旗家族语义）；文件不在=合法空
 *   E-7 BOM 剥离（R1A-12 同款：只在文件头）
 *   E-8 接线开关：cfg.v2.enabled 默认 false（缺省/坏形一律 off）；mergeV2Cfg 出口两条读法等价
 *   E-9 静态零接线：index.js（v1 主路径）零 v2 模块引用——off=全链零行为变化的结构性证明
 *   E-10 on=事件进核：适配器输出喂 V2-1 核，mood/anger 分轴如实落账（含 Q7 双层防的端到端形状）
 *   E-11 mergeEventsByTime：atMs 时序稳定合并、无 atMs 落末、纯函数
 *   E-12 philosophy 修订落点：L92 原文不删 + 修订段带日期与 Q7 出处 + 地盘条款原样（追记纪律钉）
 *
 * 隐私：mood-events 样行全部合成（seedId 形号 s1/s2），随仓公开，无真昵称/号码/聊天原文。
 * 运行：node --test test/v2-events.test.mjs
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defaultStateV2, mergeV2Cfg, tick } from '../lib/body-v2.mjs'
import {
  ANGER_AXIS_DOMINANTS,
  SPROUT_LEVEL_GATE,
  V2_SWITCH_DEFAULT,
  mergeEventsByTime,
  readSproutEvents,
  resolveV2Switch,
  sproutRowToEvent,
} from '../lib/v2-events.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const TZ = 480
const MIN = 60000
const HOUR = 60 * MIN
const T0 = Date.parse('2026-12-01T08:00:00+08:00')

/** 合成 mood-events.jsonl 行（remember sproutToBody 形状：{at, kind:'sprout', text, detail:{seedId,dominant,level}, source}） */
const sproutRow = (dominant, level, at, seedId = 's1') =>
  JSON.stringify({ at, kind: 'sprout', text: '心头一动', detail: { seedId, dominant, level }, source: 'dsh-remember' })

function freshDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'v2-events-'))
  t.after(() => {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      /* 清不掉就算了 */
    }
  })
  return dir
}

// ───────────────────────── E-1 归一化 ─────────────────────────

test('E-1 sprout 行归一化 + v1 兼容面直通 + 幻影防 + 坏行容错', (t) => {
  const at = T0 + 10 * MIN
  // 单行归一（直调）
  const ev = sproutRowToEvent(JSON.parse(sproutRow('warm', 0.8, at)))
  assert.deepEqual(ev, { t: 'sprout', atMs: at, dominant: 'warm', level: 0.8 })
  // at 为 ISO 串也认（防御两形）；at 缺失 → atMs 不造
  assert.equal(sproutRowToEvent(JSON.parse(sproutRow('curious', 0.6, '2026-12-01T08:10:00.000Z'))).atMs, Date.parse('2026-12-01T08:10:00.000Z'))
  assert.equal(sproutRowToEvent({ kind: 'sprout', detail: { dominant: 'warm', level: 0.5 } }).atMs, undefined)
  // 幻影防（R1C-17 同族）：dominant 不认识 / level 缺失或 ≤0 → 不发事件
  assert.equal(sproutRowToEvent({ kind: 'sprout', at, detail: { dominant: 'ecstatic', level: 0.9 } }), null)
  assert.equal(sproutRowToEvent({ kind: 'sprout', at, detail: { dominant: 'warm' } }), null)
  assert.equal(sproutRowToEvent({ kind: 'sprout', at, detail: { dominant: 'warm', level: 0 } }), null)
  assert.equal(sproutRowToEvent({ kind: 'sprout', at, detail: { dominant: 'warm', level: -0.2 } }), null)
  // v1 兼容面：praise/insult/sad 直通（外部手写行常不带 at → atMs 不造）；comment/未知不发
  assert.deepEqual(sproutRowToEvent({ kind: 'praise', text: '夸' }), { t: 'praise' })
  assert.deepEqual(sproutRowToEvent({ kind: 'insult', text: '怼', at }), { t: 'insult', atMs: at })
  assert.deepEqual(sproutRowToEvent({ kind: 'sad', text: '丧', at }), { t: 'sad', atMs: at })
  assert.equal(sproutRowToEvent({ kind: 'comment', text: '这菜咸的什么尬垫，真难吃', at }), null)
  assert.equal(sproutRowToEvent({ kind: 'nonsense', at }), null)
  assert.equal(sproutRowToEvent(null), null)
  assert.equal(sproutRowToEvent('x'), null)
  // 整文件路：坏行夹在中间，后面的好行照发（坏行跳过不算崩）
  const dir = freshDir(t)
  const file = join(dir, 'mood-events.jsonl')
  writeFileSync(
    file,
    [
      sproutRow('warm', 0.8, T0 + 1 * MIN, 's1'),
      '{"kind":"sprout", broken json!!', // 坏行
      sproutRow('curious', 0.2, T0 + 3 * MIN, 's2'), // 非 anger 轴低强度：Q7 不门控，照发
      JSON.stringify({ at: T0 + 4 * MIN, kind: 'praise', text: '夸', source: 'external' }),
      JSON.stringify({ at: T0 + 5 * MIN, kind: 'comment', text: '闲聊', source: 'external' }),
    ].join('\n') + '\n',
    'utf8',
  )
  const got = readSproutEvents(file, null, { nowMs: T0 + 6 * MIN })
  assert.deepEqual(
    got.events,
    [
      { t: 'sprout', atMs: T0 + 1 * MIN, dominant: 'warm', level: 0.8 },
      { t: 'sprout', atMs: T0 + 3 * MIN, dominant: 'curious', level: 0.2 },
      { t: 'praise', atMs: T0 + 4 * MIN },
    ],
    '文件序出事件；坏行/comment 不发',
  )
  assert.equal(got.skipped, 1, '坏行计数在案')
  assert.equal(got.blocked, false)
  assert.equal(got.reset, false)
  assert.equal(got.cursor.copied, 5, 'copied = 消费的非空完整行数（含坏行与不发事件的行——游标照进）')
  assert.ok(got.cursor.offset > 0)
})

// ───────────────────────── E-2 Q7 强度门槛（适配器第一道闸 + 核第二道） ─────────────────────────

test('E-2 Q7 门槛：tense/restless level<0.6 适配器整行过滤；levelGate 可覆盖；边界 0.6 照进', () => {
  const at = T0 + 11 * MIN
  for (const dominant of ANGER_AXIS_DOMINANTS) {
    assert.equal(sproutRowToEvent(JSON.parse(sproutRow(dominant, 0.5, at))), null, `${dominant}@0.5 第一道闸整行过滤`)
    assert.equal(sproutRowToEvent(JSON.parse(sproutRow(dominant, 0.59, at))), null, `${dominant}@0.59 仍过滤`)
    const kept = sproutRowToEvent(JSON.parse(sproutRow(dominant, 0.6, at)))
    assert.ok(kept && kept.level === 0.6, `${dominant}@0.6 贴门槛照进（>= 口径，与核 levelGate 同尺）`)
    assert.ok(sproutRowToEvent(JSON.parse(sproutRow(dominant, 0.8, at))), `${dominant}@0.8 进`)
  }
  // 非分向轴不受门控（curious@0.2 照发——Q7 只门 anger 轴）
  assert.ok(sproutRowToEvent(JSON.parse(sproutRow('curious', 0.2, at))))
  // opts.levelGate 覆盖（部署日从 cfg.shocks.tense.levelGate 传入，单一事实源）
  assert.equal(sproutRowToEvent(JSON.parse(sproutRow('tense', 0.7, at)), { levelGate: 0.8 }), null, '闸值覆盖 0.8 → 0.7 过滤')
  assert.ok(sproutRowToEvent(JSON.parse(sproutRow('tense', 0.85, at)), { levelGate: 0.8 }), '闸值覆盖 0.8 → 0.85 进')
  assert.equal(SPROUT_LEVEL_GATE, 0.6, '默认闸值 = Q7 拍板 0.6')
  // 第二道闸（核内 levelGate 兜底）：绕过适配器直喂核，低强度紧张不进 anger、仍进 mood
  for (const dominant of ANGER_AXIS_DOMINANTS) {
    const st = defaultStateV2(at - MIN)
    const r = tick(st, { nowMs: at, events: [{ t: 'sprout', dominant, level: 0.5 }], cfg: {}, tzOffsetMinutes: TZ })
    assert.ok(!r.shocks.some((x) => x.source === 'sprout' && x.drive === 'anger'), `${dominant}@0.5 直喂核也不进 anger（第二道闸）`)
    assert.ok(r.state.echoNeg > 0, `${dominant}@0.5 直喂核仍进 mood（V2-1 Q7 钉同款，双层防的两层各自成立）`)
  }
})

// ───────────────────────── E-3/E-4/E-5/E-6/E-7 游标纪律 ─────────────────────────

test('E-3 字节游标续读：首读→同游标空→追加只出新增→重启（同游标）不重放旧账', (t) => {
  const dir = freshDir(t)
  const file = join(dir, 'mood-events.jsonl')
  writeFileSync(file, [sproutRow('warm', 0.8, T0 + 1 * MIN), sproutRow('down', 0.6, T0 + 2 * MIN, 's2')].join('\n') + '\n', 'utf8')
  const first = readSproutEvents(file, null, { nowMs: T0 + 3 * MIN })
  assert.equal(first.events.length, 2)
  assert.equal(first.cursor.copied, 2)
  assert.equal(first.cursor.at, T0 + 3 * MIN, '游标 at 戳 = 入参 nowMs（时刻一律入参）')
  // 同游标重读：空增量，游标稳定（最常见路径）
  const again = readSproutEvents(file, first.cursor, { nowMs: T0 + 4 * MIN })
  assert.equal(again.events.length, 0)
  assert.equal(again.cursor.offset, first.cursor.offset)
  assert.equal(again.cursor.copied, 2)
  // 追加两行：只出新增，游标进到新尾
  appendFileSync(file, [sproutRow('tense', 0.7, T0 + 5 * MIN, 's3'), sproutRow('lonely', 0.6, T0 + 6 * MIN, 's4')].join('\n') + '\n', 'utf8')
  const inc = readSproutEvents(file, first.cursor, { nowMs: T0 + 7 * MIN })
  assert.deepEqual(
    inc.events.map((e) => e.dominant ?? e.t),
    ['tense', 'lonely'],
    '只出新行，旧账不重放',
  )
  assert.equal(inc.cursor.copied, 4)
  assert.ok(inc.cursor.offset > first.cursor.offset)
  // 断点续读（「重启」）：游标状态走盘上值（这里以同形 JSON 模拟进程重启），从盘上继续不重摇
  const onDisk = JSON.parse(JSON.stringify(inc.cursor))
  const restarted = readSproutEvents(file, onDisk, { nowMs: T0 + 8 * MIN })
  assert.equal(restarted.events.length, 0)
  assert.equal(restarted.cursor.offset, inc.cursor.offset, '崩溃重启从盘上游标继续（不重放不丢行）')
})

test('E-4 撕裂半行：没写完的尾巴不吃（pending 标出、游标原地），写完那拍续上', (t) => {
  const dir = freshDir(t)
  const file = join(dir, 'mood-events.jsonl')
  writeFileSync(file, sproutRow('warm', 0.8, T0 + 1 * MIN) + '\n', 'utf8')
  const first = readSproutEvents(file, null, { nowMs: T0 + 2 * MIN })
  assert.equal(first.events.length, 1)
  // 追加半行（remember 进程写一半崩了的形状）：不吃、游标不越位
  appendFileSync(file, '{"kind":"sprout","at":' + (T0 + 3 * MIN) + ',"detail":{"domi', 'utf8')
  const torn = readSproutEvents(file, first.cursor, { nowMs: T0 + 4 * MIN })
  assert.equal(torn.events.length, 0, '半行绝不入账')
  assert.equal(torn.pending, true, 'pending 标出')
  assert.equal(torn.cursor.offset, first.cursor.offset, '游标停在最后完整行尾')
  assert.equal(torn.cursor.copied, 1)
  // 写完那拍：整行续上（前缀字节重读一次是偏移读的题中之义）
  appendFileSync(file, 'nant":"warm","level":0.8},"source":"dsh-remember"}\n', 'utf8')
  const done = readSproutEvents(file, first.cursor, { nowMs: T0 + 5 * MIN })
  assert.deepEqual(done.events, [{ t: 'sprout', atMs: T0 + 3 * MIN, dominant: 'warm', level: 0.8 }], '写完后续上且归一化正确')
  assert.equal(done.pending, false)
  assert.equal(done.cursor.copied, 2)
})

test('E-5 截断 reset：源被重写（size<offset）→ 从头重读 + reset 标出 + 游标钉新尾', (t) => {
  const dir = freshDir(t)
  const file = join(dir, 'mood-events.jsonl')
  writeFileSync(file, [sproutRow('warm', 0.8, T0 + 1 * MIN, 's1'), sproutRow('down', 0.6, T0 + 2 * MIN, 's2')].join('\n') + '\n', 'utf8')
  const first = readSproutEvents(file, null, { nowMs: T0 + 3 * MIN })
  assert.equal(first.cursor.copied, 2)
  // 源被裁旧重写（reset）：更短的新文件
  const small = sproutRow('warm', 0.9, T0 + 1 * MIN, 's9') + '\n'
  writeFileSync(file, small, 'utf8')
  const rs = readSproutEvents(file, first.cursor, { nowMs: T0 + 4 * MIN })
  assert.equal(rs.reset, true, 'reset 显式标出（调用方落旗/全量折算）')
  assert.deepEqual(rs.events, [{ t: 'sprout', atMs: T0 + 1 * MIN, dominant: 'warm', level: 0.9 }], '从头重读')
  assert.equal(rs.cursor.offset, Buffer.byteLength(small, 'utf8'), '游标钉到新文件尾（R1A-03 同款：reset 拍照落）')
  assert.equal(rs.cursor.copied, 3, 'copied 是累计消费计数（1 + 本拍 2 行）')
  // reset 后零新增：空增量且游标稳定
  const stable = readSproutEvents(file, rs.cursor, { nowMs: T0 + 5 * MIN })
  assert.equal(stable.events.length, 0)
  assert.equal(stable.reset, false)
  assert.equal(stable.cursor.offset, Buffer.byteLength(small, 'utf8'))
})

test('E-6 blocked ≠ 空：目录形 blocked=true 游标原地；文件不在=合法空游标原地', (t) => {
  const dir = freshDir(t)
  const file = join(dir, 'mood-events.jsonl')
  writeFileSync(file, sproutRow('warm', 0.8, T0 + 1 * MIN) + '\n', 'utf8')
  const first = readSproutEvents(file, null, { nowMs: T0 + 2 * MIN })
  assert.equal(first.events.length, 1)
  // 目录形：stat 成功但读不动 = blocked（R1C-03：挂校准旗，不许无脑拨 0）
  const sub = join(dir, 'subdir')
  mkdirSync(sub)
  const blk = readSproutEvents(sub, first.cursor, { nowMs: T0 + 3 * MIN })
  assert.equal(blk.blocked, true)
  assert.equal(blk.exists, true)
  assert.deepEqual(blk.events, [])
  assert.deepEqual(blk.cursor, first.cursor, 'blocked 拍游标原地（不越位不拨 0）')
  // 文件不在 = 合法空（不是故障）：blocked=false、游标原地
  const missing = readSproutEvents(join(dir, 'nope.jsonl'), first.cursor, { nowMs: T0 + 4 * MIN })
  assert.equal(missing.blocked, false)
  assert.equal(missing.exists, false)
  assert.deepEqual(missing.events, [])
  assert.deepEqual(missing.cursor, first.cursor)
})

test('E-7 BOM 剥离只在文件头（R1A-12 同款）', (t) => {
  const dir = freshDir(t)
  const file = join(dir, 'mood-events.jsonl')
  writeFileSync(file, '\uFEFF' + sproutRow('warm', 0.8, T0 + 1 * MIN) + '\n', 'utf8')
  const got = readSproutEvents(file, null, { nowMs: T0 + 2 * MIN })
  assert.deepEqual(got.events, [{ t: 'sprout', atMs: T0 + 1 * MIN, dominant: 'warm', level: 0.8 }])
  assert.equal(got.cursor.copied, 1)
})

// ───────────────────────── E-8/E-9 接线开关（off=零行为变化 / on=事件进核） ─────────────────────────

test('E-8 接线开关：cfg.v2.enabled 默认 false；缺省/坏形一律 off；mergeV2Cfg 出口读法等价', () => {
  assert.equal(V2_SWITCH_DEFAULT, false, 'V2_SWITCH_DEFAULT = false（本批不翻牌）')
  for (const bad of [undefined, null, 'x', 42, [], { v2: undefined }, { v2: null }, { v2: 'x' }, { v2: 42 }, { v2: [] }, { v2: {} }, { v2: { enabled: false } }, { v2: { enabled: 'yes' } }, { v2: { enabled: 1 } }]) {
    assert.equal(resolveV2Switch(bad), false, `开关默认关：${JSON.stringify(bad) ?? String(bad)}`)
  }
  assert.equal(resolveV2Switch({ v2: { enabled: true } }), true, '只有 v2.enabled === true 才翻牌')
  // mergeV2Cfg 出口两条读法等价（V2-2 深合并把 cfg.v2.enabled 带出）
  const v1Like = { tickMs: 300000, meals: [{ id: 'breakfast', label: '早饭', at: '08:30', windowMinutes: 90 }] }
  assert.equal(resolveV2Switch(mergeV2Cfg(v1Like)), false, '现役 v1 config（无 v2 键）→ off')
  assert.equal(mergeV2Cfg({ v2: { enabled: true } }).enabled, true, 'mergeV2Cfg 把 enabled 带出口')
  assert.equal(resolveV2Switch(mergeV2Cfg({ v2: { enabled: true } })), true, '合并出口读法同判')
  assert.equal(mergeV2Cfg(v1Like).enabled, undefined, '未配置时出口无 enabled 键（缺省即 off）')
})

test('E-9 部署日接线钉：分叉守卫在场 + v2 调用全圈在 tickV2Path 内（off=v1 主路径零行为变化）', () => {
  const raw = readFileSync(join(here, '..', 'index.js'), 'utf8')
  // ① 守卫在场：cfg.v2.enabled（resolveV2Switch）分叉守在 tick 主路径开头——
  //    关闸（off）时 v1 全路径照跑（C0-11 生产闸：一键回 v1，不回滚代码）。
  assert.ok(raw.includes('resolveV2Switch(cfg)'), 'tick 主路径的分叉守卫在场')
  assert.ok(/if \(resolveV2Switch\(cfg\)\) \{[\s\S]*?tickV2Path\(cfg, st, now/.test(raw), 'off 先行：v2 分支由开关把门')
  // ② v2 执行面全部圈在 tickV2Path 函数体内：核 tick/桥接/词汇出口/迁移的调用点行号
  //    都落在「function tickV2Path」与下一个顶层 function 之间——v1 路径零触碰。
  //    （mergeV2Cfg 不在清单：buildStatus 里的读面调用是给设置页吐核内生效参数用的，
  //     不推进核、不改状态——2026-12-10 配置台重设计审核补。）
  const lines = raw.split(/\r?\n/)
  const callers = ['tickV2Core(', 'planLocalEvents(', 'readSproutEvents(', 'rowsFromUtterances(', 'mergeEventsByTime(', 'migrateStateV1toV2(']
  const start = lines.findIndex((l) => l.includes('function tickV2Path'))
  assert.ok(start >= 0, 'tickV2Path 在场（部署日接线形状的执行面）')
  let end = -1
  for (let i = start + 1; i < lines.length; i++) {
    if (/^  function |^  \/\*\*/.test(lines[i])) { end = i; break }
  }
  assert.ok(end > start, 'tickV2Path 有界（下一个函数之前）')
  for (const name of callers) {
    const inside = lines.some((l, i) => i > start && i < end && l.includes(name))
    const outside = lines.some((l, i) => (i <= start || i >= end) && l.includes(name) && !l.trim().startsWith('*') && !l.trim().startsWith('//'))
    assert.ok(inside, `${name} 在 tickV2Path 内调用（接线面）`)
    assert.ok(!outside, `${name} 不在 v1 主路径出现（off=零行为变化的结构性证明）`)
  }
  // ③ 现役插件入口面零变化：包导出不新增 v2 子路径（E-8 保留原判）
  const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'))
  assert.ok(!JSON.stringify(pkg.exports).includes('v2-events'), '包导出面不新增 v2 子路径')
})

// ───────────────────────── E-10 on=事件进核（端到端） ─────────────────────────

test('E-10 on 形状：适配器输出喂 V2-1 核——mood/anger 分轴落账 + Q7 双层防端到端', (t) => {
  const dir = freshDir(t)
  const file = join(dir, 'mood-events.jsonl')
  writeFileSync(
    file,
    [
      sproutRow('warm', 0.8, T0 + 1 * MIN, 's1'),
      sproutRow('tense', 0.5, T0 + 2 * MIN, 's2'), // 第一道闸：整行过滤
      sproutRow('tense', 0.7, T0 + 3 * MIN, 's3'), // 进 anger 轴
      sproutRow('lonely', 0.6, T0 + 4 * MIN, 's4'), // 进 sadness 轴
    ].join('\n') + '\n',
    'utf8',
  )
  const got = readSproutEvents(file, null, { nowMs: T0 + 5 * MIN })
  assert.deepEqual(
    got.events.map((e) => [e.t, e.dominant ?? '', e.level ?? 0]),
    [
      ['sprout', 'warm', 0.8],
      ['sprout', 'tense', 0.7],
      ['sprout', 'lonely', 0.6],
    ],
    'tense@0.5 在适配器就被过滤（第一道闸）',
  )
  let st = defaultStateV2(T0)
  const r = tick(st, { nowMs: T0 + 5 * MIN, events: got.events, cfg: {}, tzOffsetMinutes: TZ })
  st = r.state
  assert.ok(st.echoPos > 0, 'warm@0.8 → mood 正向记忆库入账')
  // warm 同时是双轴的解药（§6 行七：负向冲击），tense/lonely 是分向轴的正向冲击——按量取
  assert.ok(r.shocks.some((x) => x.source === 'sprout' && x.drive === 'anger' && x.amount < 0), 'warm → anger 解药（负向）落账')
  const aShock = r.shocks.find((x) => x.source === 'sprout' && x.drive === 'anger' && x.amount > 0)
  assert.ok(aShock && aShock.amount > 0, 'tense@0.7 → anger 分向轴落账（Q7 拍板）')
  assert.ok(r.shocks.some((x) => x.source === 'sprout' && x.drive === 'sadness' && x.amount < 0), 'warm → sadness 解药（负向）落账')
  const sShock = r.shocks.find((x) => x.source === 'sprout' && x.drive === 'sadness' && x.amount > 0)
  assert.ok(sShock && sShock.amount > 0, 'lonely@0.6 → sadness 分向轴落账')
  assert.ok(st.lastMoodEvent && st.lastMoodEvent.kind === 'sprout', 'lastMoodEvent 照置位（渲染/排查面）')
  // 端到端续读：同游标下一拍空增量，核输出不再有 sprout 冲击
  const next = readSproutEvents(file, got.cursor, { nowMs: T0 + 6 * MIN })
  assert.equal(next.events.length, 0)
  const r2 = tick(st, { nowMs: T0 + 6 * MIN, events: next.events, cfg: {}, tzOffsetMinutes: TZ })
  assert.ok(!r2.shocks.some((x) => x.source === 'sprout'), '游标续读 → 同一批 sprout 不二次折算（不双记）')
})

// ───────────────────────── E-11 时序合并 ─────────────────────────

test('E-11 mergeEventsByTime：atMs 时序稳定合并、无 atMs 落末、纯函数不改入参', () => {
  const sproutStream = [
    { t: 'sprout', atMs: 300, dominant: 'warm', level: 0.8 },
    { t: 'sprout', atMs: 100, dominant: 'down', level: 0.6 },
  ]
  const localStream = [
    { t: 'meal', id: 'lunch', tier: 'full', label: '中饭' }, // 本地现算形：无 atMs
    { t: 'activity', at: 200, atMs: 200 }, // 部署日形状：活动信号带 atMs 进合并面
  ]
  const before = JSON.stringify([sproutStream, localStream])
  const merged = mergeEventsByTime([sproutStream, localStream])
  assert.deepEqual(
    merged.map((e) => e.t),
    ['sprout', 'activity', 'sprout', 'meal'],
    'atMs 升序（100 sprout → 200 activity → 300 sprout）；无 atMs 的 meal 落末',
  )
  assert.equal(JSON.stringify([sproutStream, localStream]), before, '纯函数：入参零改动')
  // 稳定性：同刻按「先给的流在前、流内原序在后」（§8.2 事件序纪律——同输入必同序）
  const tied = mergeEventsByTime([
    [{ t: 'sprout', atMs: 5, dominant: 'warm', level: 0.8 }],
    [{ t: 'praise' }, { t: 'insult' }],
  ])
  assert.deepEqual(tied.map((e) => e.t), ['sprout', 'praise', 'insult'])
  assert.deepEqual(mergeEventsByTime([]), [])
  assert.deepEqual(mergeEventsByTime(null), [])
})

// ───────────────────────── E-12 philosophy 修订落点（说明书追记纪律钉） ─────────────────────────

test('E-12 philosophy L92 修订追记：原文不删 + 修订段带日期与 Q7 出处 + 地盘条款原样', () => {
  const raw = readFileSync(join(here, '..', '..', 'dsh-remember', 'docs', 'philosophy.md'), 'utf8')
  // 原文不删（只增不改纪律——v1 路径的拍板原文必须原样在场）
  assert.ok(raw.includes('回路限幅两道闸'), '原文条款「回路限幅两道闸」在场')
  assert.ok(raw.includes('收方系数极小（mood 标量 ±2 点封顶，不碰 anger/sadness'), '原文「±2 封顶不碰分向轴」在场（原文不删）')
  assert.ok(raw.includes('展示不喂 repeat 的拍板不变'), '原文附句在场')
  // 修订段：带日期 + 拍板出处 + 改写内容（防线从系数压死改为结构钳位 + 强度门槛）
  assert.ok(raw.includes('回路限幅修订（2026-12-01'), '修订段带日期')
  assert.ok(raw.includes('设计稿 §10.1 拍板池 Q7'), '修订段带拍板出处')
  assert.ok(raw.includes('结构钳位'), '修订段写明结构钳位（单事件 ≤18 / 动量 ≤12 / 日净变幅 ≤45）')
  assert.ok(raw.includes('日净变幅\n  ≤45') || raw.includes('日净变幅 ≤45'), '三重钳位字面在场')
  assert.ok(raw.includes('level ≥ 0.6'), '修订段写明强度门槛 0.6')
  assert.ok(raw.includes('v2-events.mjs'), '修订段落点指到适配器文件（第一道闸）')
  assert.ok(raw.includes('levelGate 兜底第二道'), '双层防口径在案')
  assert.ok(raw.includes('原文对 **v1 路径继续成立**'), 'v1 路径原拍板继续成立的边界写明')
  // 地盘条款原样（C0-5：身体永不写回）
  assert.ok(raw.includes('**地盘**：身体永远不写 remember 的账；remember 永不读回自己写的 sprout 行。'), '地盘条款原文照旧')
})
