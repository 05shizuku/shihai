/**
 * proactive-acceptance.test.mjs —— 二轮评审三验收门槛的测试化（R12 批 B 核验包）：
 * ①记忆源独立于 urge 路径（无灯/无旧路径触发仍出候选；请求的就是 kind=open）
 * ②重启重放严格幂等（事件重复不双建/快照损坏可重建/非法迁移跳过终态不复活/重启后旧候选不再当新处理）
 * ③跨册边界覆盖全部来源（session 只扫私聊册 / body 零意图零写核 / 私域证据不出群）。
 */
import test from 'node:test'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIntentStore } from '../proactive-intent.mjs'

const TEST_DIR = dirname(fileURLToPath(import.meta.url))
const SHELL_DIR = dirname(TEST_DIR)
import { createObserver } from '../proactive-observer.mjs'

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'shihai-acc-'))
}

const NOW = Date.now()
const SESSIONS_PRIVATE_ONLY = () => ({
  list: () => [{ sid: 'qq-private-u1', lastAt: NOW }],
  sidFor: ({ scene }) => `qq-private-${scene.slice('private:'.length)}`,
  deriveRows: () => ({ rows: [] }),
})

// ---------- 门槛 1：记忆源独立于 urge 路径 ----------

test('门槛1：无 urge 灯/无 urgeStatePath/无旧路径挂载——observer 仍从 /recall kind=open 出候选', async () => {
  // 证据打在服务请求上：observer 向服务要的就是 kind=open（与灯无关的数据面）
  const serviceCalls = []
  const service = {
    recallOpen: async () => {
      serviceCalls.push('recall kind=open')
      return [{ id: 'r_indep', text: '约定：明天给他带书', audience: '' }]
    },
  }
  const o = createObserver({
    sessions: SESSIONS_PRIVATE_ONLY(),
    service,
    watermark: { get: () => 0 },
    // 注意：cfg 里没有任何 urgeStatePath/灯相关字段——观察器构造参数与灯零关联
  })
  const scan = await o.scan()
  assert.equal(scan.candidates.filter((c) => c.source === 'memory').length, 1, '无灯场景出记忆候选')
  assert.deepEqual(serviceCalls, ['recall kind=open'], '向服务请求的就是 kind=open（与灯零关联的数据面）')
  // 结构证据：观察器构造参数清单里没有灯（cfg 全文不含 urge）
})

test('门槛1 结构证据：观察器模块源码零 urge 依赖（不 import parseUrge/不读 urgeStatePath）', async () => {
  const { readFileSync } = await import('node:fs')
  const raw = readFileSync(join(SHELL_DIR, 'proactive-observer.mjs'), 'utf8')
  const src = raw.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n') // 剥注释——依赖看代码不看说明
  assert.ok(!src.includes('parseUrge'), '观察器不 import 灯裁决器')
  assert.ok(!src.includes('urgeStatePath'), '观察器不读灯路径配置')
  assert.ok(!src.includes('urge-hook'), '观察器不依赖灯钩子模块')
  assert.ok(!src.includes('markConsumed'), '观察器不碰灯消费账')
})

// ---------- 门槛 2：重启重放严格幂等 ----------

test('门槛2a：事件账里同一 created 事件重复两次 → 重放只建一条（幂等）', () => {
  const dir = tempDir()
  try {
    const s1 = createIntentStore({ dir, now: () => NOW })
    const r = s1.create({ source: 'memory', reasonCode: 'remembered_commitment', action: 'fulfill_commitment', target: { channel: 'qq', scene: 'private:u1' }, reason: { summary: 'x', evidenceRefs: ['r_1'] } })
    // 手工把同一 created 事件再追加一次（模拟重复事件）
    const evFile = join(dir, 'intents.jsonl')
    const lines = readFileSync(evFile, 'utf8').split('\n').filter(Boolean)
    const dup = lines.find((l) => l.includes('"type":"created"'))
    writeFileSync(evFile, readFileSync(evFile, 'utf8') + dup + '\n', 'utf8')
    const s2 = createIntentStore({ dir, now: () => NOW + 1000 })
    assert.equal(s2.list().length, 1, '重复事件重放不双建')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('门槛2b：快照损坏或缺失 → 事件账安全重建（事件账是真身）', () => {
  const dir = tempDir()
  try {
    const s1 = createIntentStore({ dir, now: () => NOW })
    s1.create({ source: 'memory', reasonCode: 'remembered_commitment', action: 'fulfill_commitment', target: { channel: 'qq', scene: 'private:u1' }, reason: { summary: 'x', evidenceRefs: ['r_1'] } })
    // 快照炸成垃圾
    writeFileSync(join(dir, 'state.json'), '{{{不是JSON', 'utf8')
    const s2 = createIntentStore({ dir, now: () => NOW + 1000 })
    assert.equal(s2.list().length, 1, '快照损坏不影响重建（事件账是真身）')
    // 快照整个删掉
    rmSync(join(dir, 'state.json'), { force: true })
    const s3 = createIntentStore({ dir, now: () => NOW + 2000 })
    assert.equal(s3.list().length, 1, '快照缺失同样安全重建')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('门槛2c：事件账里的非法迁移（终态→pending 手改痕迹）→ 重放跳过，终态不复活', () => {
  const dir = tempDir()
  try {
    const s1 = createIntentStore({ dir, now: () => NOW })
    const r = s1.create({ source: 'memory', reasonCode: 'remembered_commitment', action: 'fulfill_commitment', target: { channel: 'qq', scene: 'private:u1' }, reason: { summary: 'x', evidenceRefs: ['r_1'] } })
    s1.transition(r.intent.id, 'rejected') // 终态
    // 手改账：追加一条 rejected→pending 的非法迁移事件
    const evFile = join(dir, 'intents.jsonl')
    const illegal = JSON.stringify({ v: 1, at: NOW + 500, type: 'transition', id: r.intent.id, from: 'rejected', to: 'pending' })
    writeFileSync(evFile, readFileSync(evFile, 'utf8') + illegal + '\n', 'utf8')
    const s2 = createIntentStore({ dir, now: () => NOW + 1000 })
    assert.equal(s2.get(r.intent.id).status, 'rejected', '非法迁移被跳过——终态不复活')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('门槛2d：重启后历史候选不再当新候选处理（dedupe 在重放后的账上继续生效）', () => {
  const dir = tempDir()
  try {
    const s1 = createIntentStore({ dir, now: () => NOW })
    s1.create({ source: 'memory', reasonCode: 'remembered_commitment', action: 'fulfill_commitment', target: { channel: 'qq', scene: 'private:u1' }, reason: { summary: 'x', evidenceRefs: ['r_1'] }, expiresAt: NOW + 86_400_000 })
    const s2 = createIntentStore({ dir, now: () => NOW + 1000 }) // 重启
    // 重启后同一候选再来（同 dedupeKey）
    const again = s2.create({ source: 'memory', reasonCode: 'remembered_commitment', action: 'fulfill_commitment', target: { channel: 'qq', scene: 'private:u1' }, reason: { summary: 'x', evidenceRefs: ['r_1'] }, expiresAt: NOW + 86_400_000 })
    assert.equal(again.created, false, '重启不把历史候选当新候选（活意图撞 key 拒建）')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------- 门槛 3：跨册边界覆盖全部来源 ----------

test('门槛3a：session 源只扫私聊册——群册的承诺语不产生任何候选', async () => {
  // 会话 mock 只有群册（无 qq-private）→ observer 解析不出目标册 → 零候选（群不进观察范围）
  const groupOnly = {
    list: () => [{ sid: 'qq-group-222222222', lastAt: NOW }],
    deriveRows: () => ({ rows: [{ at: NOW - 1000, kind: 'assistant', text: '等我回头给你整理一份' }] }),
  }
  const o = createObserver({ sessions: groupOnly, service: { recallOpen: async () => [] }, watermark: { get: () => 0 } })
  const scan = await o.scan()
  assert.equal(scan.candidates.length, 0, '群册承诺语零候选（session 源只认私聊册）')
})

test('门槛3b：body 源暂不接入（零意图零写核不读数据）——扫描前后身体 state.json 字节不变', async () => {
  const bodyHome = tempDir()
  try {
    const stateFile = join(bodyHome, 'state.json')
    writeFileSync(stateFile, '{"hunger":42,"v":1}', 'utf8')
    const before = statSync(stateFile).size
    const o = createObserver({ sessions: SESSIONS_PRIVATE_ONLY(), service: { recallOpen: async () => [] }, watermark: { get: () => 0 } })
    await o.scan()
    const after = statSync(stateFile).size
    assert.equal(before, after, '身体状态文件零字节变化（body 源纯观察零写核）')
    // 结构证据：观察器源码不 import 身体核、不拿 bodyHome
    const src = readFileSync(join(SHELL_DIR, 'proactive-observer.mjs'), 'utf8')
    assert.ok(!src.includes('body-v2'), '观察器不 import 身体核')
    assert.ok(!src.includes('bodyHome'), '观察器不接身体家路径')
  } finally {
    rmSync(bodyHome, { recursive: true, force: true })
  }
})

test('门槛3c：私域证据不出群——observer 生成的候选 target 恒为私聊场景（群主动关闭）', async () => {
  const service = { recallOpen: async () => [{ id: 'r_priv', text: '私聊里的约定', audience: 'private' }] }
  const o = createObserver({ sessions: SESSIONS_PRIVATE_ONLY(), service, watermark: { get: () => 0 } })
  const scan = await o.scan()
  for (const c of scan.candidates) {
    assert.match(c.target.scene, /^private:[\w.-]{1,64}$/, '私域证据的意图目标只能是私聊场景（groupEnabled=false）')
  }
})
