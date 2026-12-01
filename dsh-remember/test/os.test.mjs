/**
 * test/os.test.mjs —— OS 编译器测试（R6 批 B，壳-施工稿 §4.2 五钉 + §4.1 schema）。
 *
 * 纪律：临时目录自建规则文件 + 直调编译器（零模型调用零 HTTP），真 home / 真账零接触。
 * 覆盖：
 *   · 确定性钉①：同输入两次编译逐字同（且输出零时钟——时刻入参）；
 *   · 受众差钉②：solo 与 group:<id> 的 os.text 差 = scene 分场行的差；
 *   · 读不出真话钉④：文件在但读不出 → text 空 + dropped 事故口径（〇-B L60）；
 *   · 包裹边界钉⑤：os.text 不挂 untrusted 包裹（MEMORY_NOTE / PROMPT_UNTRUSTED_NOTE）；
 *   · kind 定序 + 同 id 后行顶前行 + enabled 停用 + 坏行容错 + topic 交集 + 种子落户（只增不改）
 *     + 编译日志形状（§4.2 步骤 7）。
 *
 * R6 批 B（壳-施工稿 §五批 B 行）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createOsCompiler, OS_KINDS } from '../commands/os.mjs'
import { MEMORY_NOTE, PROMPT_UNTRUSTED_NOTE } from '../../core/protocol/trust.js'

const REPO_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const SEED = join(REPO_ROOT, 'docs', 'os-rules-初稿.jsonl')
/** 固定时刻入参（零时钟依赖钉的对照值：2026-12-01T00:00:00+08:00）。 */
const T = 1796054400000

function tmpDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'shihai-os-test-'))
  t.after(() => {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      /* 清不掉就让临时目录自己散 */
    }
  })
  return dir
}

function makeRules(t, lines, name = 'os-rules.jsonl') {
  const dir = tmpDir(t)
  const p = join(dir, name)
  writeFileSync(p, lines.join('\n') + '\n', 'utf8')
  return p
}

const logs = []
const quietLog = (line) => logs.push(line)

test('schema 种子自检：20 条起步（R9 os_0020 追加后），UTF-8 无 BOM，字段齐、kind 在六枚举内、id 固定位数', () => {
  const raw = readFileSync(SEED, 'utf8')
  assert.equal(raw.charCodeAt(0) !== 0xfeff, true, '无 BOM（PS 5.1 事故家族纪律）')
  const lines = raw.split(/\r?\n/).filter((s) => s.trim())
  assert.equal(lines.length, 20, '17 条拍板 + 过闸表 D3/E3 + R9 os_0020 = 20 条起步')
  const seen = new Set()
  for (const [i, s] of lines.entries()) {
    const r = JSON.parse(s)
    assert.match(r.id, /^os_\d{4}$/, `第${i + 1}行 id 固定位数`)
    assert.equal(seen.has(r.id), false, `id 唯一：${r.id}`)
    seen.add(r.id)
    assert.ok(Number.isFinite(r.at), 'at 带毫秒')
    assert.ok(typeof r.source === 'string' && r.source.length > 4, 'source 带出处（行号或账目 id）')
    assert.ok(OS_KINDS.includes(r.kind), `kind 在六枚举内：${r.kind}`)
    assert.ok(Array.isArray(r.scene) && r.scene.length, 'scene 数组非空')
    assert.ok(Array.isArray(r.topic), 'topic 数组')
    assert.ok(typeof r.rule === 'string' && r.rule.trim(), 'rule 正文非空')
    assert.equal(typeof r.enabled, 'boolean', 'enabled 布尔')
    // 隐私随仓公开：无 QQ 号形状（5 位以上数字串）与 untrusted 包裹句
    assert.doesNotMatch(r.rule, /\d{5,}/, `规则正文无长数字串：${r.id}`)
    assert.ok(!r.rule.includes('MEMORY_NOTE') && !r.rule.includes(MEMORY_NOTE) && !r.rule.includes(PROMPT_UNTRUSTED_NOTE), '规则正文不携带包裹句')
  }
  assert.equal(seen.has('os_0005'), true, '休眠行 os_0005 在档')
  const dormant = JSON.parse(lines.find((s) => s.includes('"os_0005"')))
  assert.equal(dormant.enabled, false, '#5 先看再点 = 休眠行（§2.7 #33）')
})

test('确定性钉①：同输入两次编译逐字同；输出零时钟（时刻入参 T 不漏进 text/used/dropped）', (t) => {
  const p = makeRules(t, [
    JSON.stringify({ id: 'os_0100', at: T, source: '测试稿:L1', kind: 'persona', scene: ['*'], topic: [], rule: '测试 persona 行。', enabled: true }),
    JSON.stringify({ id: 'os_0101', at: T, source: '测试稿:L2', kind: '话题路由', scene: ['*'], topic: [], rule: '测试路由行。', enabled: true }),
  ])
  const os = createOsCompiler({ rulesPath: p, log: quietLog, now: () => T })
  const a = os.compileOsSection('solo', [], T)
  const b = os.compileOsSection('solo', [], T)
  assert.equal(JSON.stringify(a), JSON.stringify(b), '同输入两次编译逐字同')
  assert.equal(JSON.stringify(a), JSON.stringify(os.compileOsSection('solo', [], T + 987654321)), '换时刻入参输出不变（零时钟依赖）')
  assert.deepEqual(a, { text: '测试 persona 行。\n测试路由行。', used: ['os_0100', 'os_0101'], dropped: [] })
  assert.ok(!JSON.stringify(a).includes(new Date(T).toISOString()), '编译输出不含时刻串')
})

test('受众差钉②：solo 与 group:<id> 的 os.text 差 = scene 分场行的差（种子全量）', (t) => {
  const os = createOsCompiler({ rulesPath: join(tmpDir(t), 'os-rules.jsonl'), seedPath: SEED, log: quietLog, now: () => T })
  const solo = os.compileOsSection('solo', [], T)
  const group = os.compileOsSection('group:123456', [], T)
  const soloLines = solo.text.split('\n')
  const groupLines = group.text.split('\n')
  // 种子里 scene 分场行：os_0004/os_0012/os_0016 群场、os_0015 私聊场、其余恒选
  const onlyInGroup = groupLines.filter((l) => !soloLines.includes(l))
  const onlyInSolo = soloLines.filter((l) => !groupLines.includes(l))
  assert.deepEqual(onlyInSolo, [], 'solo 侧没有群场专有行')
  // 硬钉：差集正好是三条群场行（回话 @ 开头 / 群里不抢话 / 模型账号不进群），逐行逐字 = 规则原文
  const seedRules = new Map(readFileSync(SEED, 'utf8').split(/\r?\n/).filter(Boolean).map((s) => { const r = JSON.parse(s); return [r.id, r.rule] }))
  assert.equal(onlyInGroup.length, 3)
  for (const id of ['os_0004', 'os_0012', 'os_0016']) {
    assert.ok(onlyInGroup.includes(seedRules.get(id)), `群场行 ${id} 只在 group 场出现且逐字同`)
  }
  // 行与 used 一一对应互证：group.text 行集 = group.used 指向的规则原文集合
  assert.deepEqual(
    groupLines,
    group.used.map((id) => seedRules.get(id)),
  )
  // used 差集同构（编译账与文本互证）
  const gUsed = new Set(group.used)
  const sUsed = new Set(solo.used)
  assert.deepEqual([...gUsed].filter((x) => !sUsed.has(x)).sort(), ['os_0004', 'os_0012', 'os_0016'], '受众差 = 受众分场行差')
  // 私聊行两场都不在
  assert.equal(gUsed.has('os_0015'), false)
  assert.equal(sUsed.has('os_0015'), false)
  const priv = os.compileOsSection('private', [], T)
  assert.ok(priv.used.includes('os_0015'), 'private 场挂私聊应声行')
  // dropped 记因：休眠行与不匹配场
  assert.ok(solo.dropped.includes('os_0005:enabled=false'), '停用行进 dropped 记因')
  assert.ok(solo.dropped.includes('os_0015:scene 不匹配'), '私聊行在 solo 场进 dropped')
})

test('kind 定序钉：persona → 回话纪律 → 分寸规则 → 受众规则 → 工具纪律 → 话题路由，kind 内 id 升序', (t) => {
  const lines = []
  const kinds = ['话题路由', '工具纪律', '受众规则', '分寸规则', '回话纪律', 'persona']
  for (let i = 0; i < kinds.length; i++) {
    lines.push(JSON.stringify({ id: `os_02${String(i).padStart(2, '0')}`, at: T, source: '测试稿:L1', kind: kinds[i], scene: ['*'], topic: [], rule: `${kinds[i]}行。`, enabled: true }))
  }
  const os = createOsCompiler({ rulesPath: makeRules(t, lines), log: quietLog, now: () => T })
  const out = os.compileOsSection('solo', [], T)
  assert.deepEqual(out.used, ['os_0205', 'os_0204', 'os_0203', 'os_0202', 'os_0201', 'os_0200'], '按枚举序定序（输入逆序 → 输出正序）')
})

test('同 id 后行顶前行 + enabled:false 停用（append-only 软停用）+ 追加行 mtime 热检', (t) => {
  const p = makeRules(t, [
    JSON.stringify({ id: 'os_0300', at: T, source: '测试稿:L1', kind: '回话纪律', scene: ['*'], topic: [], rule: '旧值。', enabled: true }),
  ])
  const os = createOsCompiler({ rulesPath: p, log: quietLog, now: () => T })
  assert.deepEqual(os.compileOsSection('solo', [], T).used, ['os_0300'])
  assert.ok(os.compileOsSection('solo', [], T).text.includes('旧值。'))
  // 追记同 id（不删旧行——append-only）：新值顶旧值
  appendFileSync(p, JSON.stringify({ id: 'os_0300', at: T + 1, source: '测试稿:L2（改稿）', kind: '回话纪律', scene: ['*'], topic: [], rule: '新值。', enabled: true }) + '\n', 'utf8')
  let out = os.compileOsSection('solo', [], T)
  assert.equal(out.used.length, 1, '同 id 只算一条')
  assert.equal(out.text, '新值。', '后行顶前行')
  // 再追记停用行：从 prompt 段消失，dropped 记因
  appendFileSync(p, JSON.stringify({ id: 'os_0300', at: T + 2, source: '测试稿:L3（停用）', kind: '回话纪律', scene: ['*'], topic: [], rule: '新值。', enabled: false }) + '\n', 'utf8')
  out = os.compileOsSection('solo', [], T)
  assert.deepEqual(out.used, [])
  assert.equal(out.text, '')
  assert.ok(out.dropped.includes('os_0300:enabled=false'), '停用也是账（dropped 记因）')
})

test('坏行容错：垃圾行跳过 + dropped 真话 + 好行照编', (t) => {
  const p = makeRules(t, [
    JSON.stringify({ id: 'os_0400', at: T, source: '测试稿:L1', kind: '分寸规则', scene: ['*'], topic: [], rule: '好行。', enabled: true }),
    '这行不是 JSON',
    '{"id":"os_0401","rule":"缺一半的行"',
    '{"at":1,"kind":"分寸规则","scene":["*"],"topic":[],"rule":"缺 id 也算坏行","enabled":true}',
    JSON.stringify({ id: 'os_0402', at: T, source: '测试稿:L4', kind: '分寸规则', scene: ['*'], topic: [], rule: '第二好行。', enabled: true }),
  ])
  const os = createOsCompiler({ rulesPath: p, log: quietLog, now: () => T })
  const out = os.compileOsSection('solo', [], T)
  assert.deepEqual(out.used, ['os_0400', 'os_0402'], '坏行两侧的好行都编译')
  assert.equal(out.text, '好行。\n第二好行。')
  assert.equal(out.dropped.filter((d) => d.startsWith('第')).length, 3, '三条坏行全部记因')
  assert.ok(out.dropped.some((d) => d.includes('坏行')), 'dropped 带坏行真话')
})

test('读不出真话钉④：文件在但读不出 → text 空 + dropped 事故口径（〇-B L60）', (t) => {
  const dir = tmpDir(t)
  // rulesPath 指向一个目录：statSync 成功、readFileSync 抛 EISDIR——「文件在但读不出」的最短仿真
  const dirAsFile = join(dir, 'os-rules.jsonl')
  mkdirSync(dirAsFile)
  const os = createOsCompiler({ rulesPath: dirAsFile, log: quietLog, now: () => T })
  const out = os.compileOsSection('solo', [], T)
  assert.equal(out.text, '')
  assert.deepEqual(out.used, [])
  assert.equal(out.dropped.length, 1)
  assert.ok(out.dropped[0].includes('读不出（事故口径）'), `dropped 打真话：${out.dropped[0]}`)
  // 编译日志也记了这次事故编译（步骤 7）
  const logRaw = readFileSync(join(dir, 'os-compile.log.jsonl'), 'utf8')
  const last = JSON.parse(logRaw.trim().split('\n').pop())
  assert.deepEqual(last.used, [])
  assert.equal(last.dropped.length, 1)
})

test('种子落户钉：dataDir 无文件 → 从种子复制 20 条；已存在 → 永不覆盖（append-only）', (t) => {
  const dir = tmpDir(t)
  const p = join(dir, 'os-rules.jsonl')
  createOsCompiler({ rulesPath: p, seedPath: SEED, log: quietLog, now: () => T })
  assert.equal(existsSync(p), true, '首启动落户')
  const seeded = readFileSync(p, 'utf8').trim().split('\n')
  assert.equal(seeded.length, 20, '种子 20 条整份落户')
  assert.deepEqual(readFileSync(p, 'utf8'), readFileSync(SEED, 'utf8'), '字节级同种子')
  // 预置自定义账 → 再建编译器：不动已有文件（只增不改的起点语义）
  const dir2 = tmpDir(t)
  const p2 = join(dir2, 'os-rules.jsonl')
  const custom = JSON.stringify({ id: 'os_9001', at: T, source: '她自己的追记', kind: 'persona', scene: ['*'], topic: [], rule: '自定义行。', enabled: true })
  writeFileSync(p2, custom + '\n', 'utf8')
  const before = readFileSync(p2, 'utf8')
  const os2 = createOsCompiler({ rulesPath: p2, seedPath: SEED, log: quietLog, now: () => T })
  assert.equal(readFileSync(p2, 'utf8'), before, '已有规则文件零字节变化')
  assert.deepEqual(os2.compileOsSection('solo', [], T).used, ['os_9001'], '自定义账照编')
})

test('topic 交集钉：规则带词表 → 与请求 topics 有交集才选；空词表恒选；无请求标签时带词表行不选', (t) => {
  const p = makeRules(t, [
    JSON.stringify({ id: 'os_0500', at: T, source: '测试稿:L1', kind: '话题路由', scene: ['*'], topic: [], rule: '恒选行。', enabled: true }),
    JSON.stringify({ id: 'os_0501', at: T, source: '测试稿:L2', kind: '话题路由', scene: ['*'], topic: ['游戏', '原神'], rule: '游戏行。', enabled: true }),
    JSON.stringify({ id: 'os_0502', at: T, source: '测试稿:L3', kind: '话题路由', scene: ['*'], topic: ['天气'], rule: '天气行。', enabled: true }),
  ])
  const os = createOsCompiler({ rulesPath: p, log: quietLog, now: () => T })
  assert.deepEqual(os.compileOsSection('solo', [], T).used, ['os_0500'], '无标签：带词表行全不选')
  assert.deepEqual(os.compileOsSection('solo', ['游戏'], T).used, ['os_0500', 'os_0501'], '交集命中')
  assert.deepEqual(os.compileOsSection('solo', ['游戏', '天气'], T).used, ['os_0500', 'os_0501', 'os_0502'])
  assert.deepEqual(os.compileOsSection('solo', ['股票'], T).used, ['os_0500'], '无交集不选')
})

test('编译日志钉（§4.2 步骤 7）：{at, audience, topic, used, dropped, rulesMtime} 追行；at 取入参', (t) => {
  const dir = tmpDir(t)
  const p = join(dir, 'os-rules.jsonl')
  const os = createOsCompiler({ rulesPath: p, seedPath: SEED, log: quietLog, now: () => T })
  const first = os.compileOsSection('solo', ['游戏'], T)
  const second = os.compileOsSection('group:99', [], T)
  const logPath = join(dir, 'os-compile.log.jsonl')
  assert.equal(existsSync(logPath), true, '日志落在规则文件同目录（dataDir）')
  const rows = readFileSync(logPath, 'utf8').trim().split('\n').map((s) => JSON.parse(s))
  assert.equal(rows.length, 2, '一次编译一行')
  assert.deepEqual(rows[0], {
    at: new Date(T).toISOString(),
    audience: 'solo',
    topic: ['游戏'],
    used: first.used,
    dropped: first.dropped,
    rulesMtime: Math.round(statSync(p).mtimeMs),
  })
  assert.equal(rows[1].audience, 'group:99')
  assert.deepEqual(rows[1].used, second.used)
  assert.ok(Array.isArray(rows[0].used) && rows[0].used[0] === 'os_0001', 'used 首位 = persona 行')
})

test('包裹边界钉⑤：OS 段不挂 untrusted 包裹（规则文本是思路层，origin:self 同族）', (t) => {
  const os = createOsCompiler({ rulesPath: join(tmpDir(t), 'os-rules.jsonl'), seedPath: SEED, log: quietLog, now: () => T })
  const out = os.compileOsSection('group:123456', [], T)
  assert.ok(out.text.length > 0, '有段可断言')
  assert.ok(!out.text.includes(MEMORY_NOTE), '不挂账本回忆包裹句')
  assert.ok(!out.text.includes(PROMPT_UNTRUSTED_NOTE), '不挂 QQ 原话包裹句')
  assert.ok(!out.text.includes('untrusted'), '不挂任何 untrusted 字样')
})

test('scene 档位边界：group:<id> 精确行只在该群生效；audience 缺省只恒选', (t) => {
  const p = makeRules(t, [
    JSON.stringify({ id: 'os_0600', at: T, source: '测试稿:L1', kind: '受众规则', scene: ['group:777'], topic: [], rule: '777 群专属。', enabled: true }),
    JSON.stringify({ id: 'os_0601', at: T, source: '测试稿:L2', kind: '受众规则', scene: ['group:*'], topic: [], rule: '群通用。', enabled: true }),
  ])
  const os = createOsCompiler({ rulesPath: p, log: quietLog, now: () => T })
  assert.deepEqual(os.compileOsSection('group:777', [], T).used, ['os_0600', 'os_0601'])
  assert.deepEqual(os.compileOsSection('group:888', [], T).used, ['os_0601'])
  assert.deepEqual(os.compileOsSection('solo', [], T).used, [], '非群场两行都不选')
  assert.deepEqual(os.compileOsSection(null, [], T).used, [], 'audience 缺省（未知）只认 "*"——本组无恒选行')
})
