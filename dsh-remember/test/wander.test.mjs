/**
 * test/wander.test.mjs —— 五期 · DMN 走神钉组。
 * 1. 候选：够老/够分量/还活着/有想法；private/unverified/sealed/新/轻 都不走
 * 2. 抽签：按 weight 加权（rng 注入可钉）
 * 3. 漫步：只沿 refs + 反向引用走，且只经过候选集合；无路就停
 * 4. 调度：enabled/间隔/本地日上限
 * 5. 落回声：走 noteEcho 同一扇门（source='wander'）、不碰节点正文/分量；默认 recall 源不变
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createBook } from '../../core/protocol/book.js'
import { noteEcho } from '../../core/protocol/book.js'
import { localDayKey } from '../lib/anticipate.js'
import {
  WANDER_DEFAULT_DAILY_CAP,
  WANDER_QUERY,
  WANDER_SHARE_MIN_WEIGHT,
  markWander,
  pickWeighted,
  resolveWanderShareQueueFile,
  runWander,
  shareWanderHit,
  wanderCandidates,
  wanderDue,
  wanderShareBlock,
  wanderShareText,
  walkWander,
} from '../lib/wander.js'

const T0 = new Date(2026, 11, 25, 12, 0, 0).getTime()
const HOUR = 60 * 60 * 1000
const node = (id, extra = {}) => ({
  id,
  kind: 'fact',
  at: T0 - 10 * 24 * HOUR,
  weight: 0.6,
  changes: '想过',
  text: `旧账 ${id}`,
  refs: [],
  ...extra,
})

test('候选：够老/够分量/活着/有想法；新的、轻的、private、unverified、sealed 不走', () => {
  const nodes = [
    node('a'),
    node('new', { at: T0 - 2 * HOUR }),
    node('light', { weight: 0.1 }),
    node('prv', { private: true }),
    node('unv', { verificationStatus: 'unverified' }),
    node('sealed', { sealed: true }),
    node('nothought', { changes: '' }),
    node('self', { kind: 'self' }),
    node('cur', { kind: 'curiosity' }),
  ]
  assert.deepEqual(wanderCandidates(nodes, T0).map((n) => n.id), ['a'])
})

test('抽签：按 weight 加权；rng=0 取第一个、rng→1 取最后一个', () => {
  const a = node('a', { weight: 0.2 })
  const b = node('b', { weight: 0.8 })
  assert.equal(pickWeighted([a, b], () => 0).id, 'a')
  assert.equal(pickWeighted([a, b], () => 0.99).id, 'b')
  assert.equal(pickWeighted([], () => 0), null)
})

test('漫步：起点随机；沿 refs 走；只走候选集合；hops 封顶', () => {
  const nodes = [
    node('a', { refs: ['b'] }),
    node('b', { refs: ['c'] }),
    node('c'),
    node('d', { refs: ['x'] }),
    node('x', { private: true }),
  ]
  const walk1 = walkWander(nodes, T0, { rng: () => 0, hops: 1 })
  assert.equal(walk1.start.id, 'a')
  assert.equal(walk1.hit.id, 'b')
  assert.deepEqual(walk1.path.map((n) => n.id), ['a', 'b'])
  assert.equal(walk1.hops, 1)
  const walk2 = walkWander(nodes, T0, { rng: () => 0, hops: 2 })
  assert.deepEqual(walk2.path.map((n) => n.id), ['a', 'b', 'c'])
  // 反向引用也算边（b 被 a 引用）；从 b 出发能走回 a
  const walkBack = walkWander([node('a', { refs: ['b'] }), node('b')], T0, { rng: () => 0.99, hops: 1 })
  assert.equal(walkBack.start.id, 'b')
  assert.equal(walkBack.hit.id, 'a')
  // 没有可走邻居就停在原地
  const lone = walkWander([node('only')], T0, { rng: () => 0, hops: 3 })
  assert.equal(lone.hops, 0)
  assert.equal(lone.hit.id, 'only')
  // 没有候选
  assert.equal(walkWander([node('new', { at: T0 })], T0), null)
})

test('调度：开关/间隔/本地日上限/跨日清零', () => {
  const cfg = { wanderEnabled: true, wanderEveryMinutes: 60, wanderDailyCap: 2 }
  assert.equal(wanderDue({}, T0, { ...cfg, wanderEnabled: false }), false, '默认开关不打开')
  assert.equal(wanderDue({}, T0, cfg), true, '没走过 + 打开 → 到点')
  assert.equal(wanderDue({ lastAt: T0 - 30 * 60_000 }, T0, cfg), false, '间隔没到')
  assert.equal(wanderDue({ lastAt: T0 - 61 * 60_000 }, T0, cfg), true, '间隔到了')
  assert.equal(wanderDue({ lastAt: 0, day: localDayKey(T0), count: 2 }, T0, cfg), false, '当日到上限')
  assert.equal(wanderDue({ lastAt: 0, day: '2000-01-01', count: 99 }, T0, cfg), true, '跨日清零')
  const next = markWander({ lastAt: 0, day: localDayKey(T0), count: 1 }, T0)
  assert.equal(next.day, localDayKey(T0))
  assert.equal(next.count, 2)
  assert.equal(markWander({ day: '2000-01-01', count: 9 }, T0).count, 1)
  assert.equal(WANDER_DEFAULT_DAILY_CAP, 4)
})

test('runWander：关着不跑；到点撞到旧账走 noteEcho 记 source=wander；不动节点；第二拍不重复', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wander-'))
  try {
    const book = createBook({ dataDir: join(dir, 'book'), log: () => {}, dshHome: dir, bodyHome: '' })
    const a = node('r_a', { weight: 0.5, text: '很久以前的一件小事' })
    const b = node('r_b', { weight: 0.5, refs: ['r_a'] })
    book.nodes = [a, b]
    const cfg = {
      wanderEnabled: true,
      wanderEveryMinutes: 60,
      wanderMinAgeHours: 48,
      wanderDailyCap: 2,
      wanderHops: 1,
    }
    const echoFile = book.files.echo

    const off = runWander({ book, cfg: { ...cfg, wanderEnabled: false }, now: T0, state: {} })
    assert.equal(off.ok, false)
    assert.equal(off.why, 'off')
    assert.equal(existsSync(echoFile), false, '关着不写任何东西')

    const got = runWander({ book, cfg, now: T0, state: {}, rng: () => 0 })
    assert.equal(got.ok, true)
    assert.equal(got.walk.start.id, 'r_a', 'rng=0 从候选第一个出发')
    assert.equal(got.node.id, 'r_b', '沿 refs 走了一步撞到 r_b')
    assert.equal(got.why, 'echoed')
    const rows = readFileSync(echoFile, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
    assert.equal(rows.length, 1)
    assert.equal(rows[0].kind, 'echo')
    assert.equal(rows[0].source, 'wander')
    assert.equal(rows[0].query, WANDER_QUERY)
    assert.deepEqual(rows[0].refs, ['r_b'])
    assert.ok(book.echoAt.get('r_b')?.length === 1, '回声进内存索引（熏习势力会看见）')
    assert.equal(a.weight, 0.5, '节点分量不动')
    assert.equal(b.weight, 0.5, '节点分量不动')
    assert.equal(a.text, '很久以前的一件小事', '节点正文不动')
    assert.equal(got.state.count, 1)

    const again = runWander({ book, cfg, now: T0 + 5 * 60_000, state: got.state, rng: () => 0 })
    assert.equal(again.ok, false)
    assert.equal(again.why, 'not-due', '同一拍里不重复走')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('七期·分享门槛：默认关；有目标；分量门槛；private（深观）绝不出去', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wander-share-gate-'))
  try {
    const queue = join(dir, 'share-queue.jsonl')
    const cfg = {
      wanderShareEnabled: true,
      wanderShareMinWeight: 0.45,
      wanderShareDailyCap: 1,
      wanderShareSessionId: 'sess-1',
      wanderShareCwd: 'E:\\workspace',
    }
    const heavy = node('r_heavy', { weight: 0.8, text: '那年夏天在河边捡到一块石头' })
    const light = node('r_light', { weight: 0.3, text: '很轻的一件事' })
    const secret = node('r_secret', { weight: 0.9, private: true, text: '深观里才说的话' })

    assert.equal(WANDER_SHARE_MIN_WEIGHT, 0.45)
    assert.equal(wanderShareBlock(heavy, { ...cfg, wanderShareEnabled: false }, {}, T0), 'off', '默认关')
    assert.equal(wanderShareBlock(heavy, { ...cfg, wanderShareSessionId: '' }, {}, T0), 'no-target', '缺会话不猜')
    assert.equal(wanderShareBlock(heavy, { ...cfg, wanderShareCwd: '  ' }, {}, T0), 'no-target', '缺目录不猜')
    assert.equal(wanderShareBlock(light, cfg, {}, T0), 'light', '分量不够')
    assert.equal(wanderShareBlock(secret, cfg, {}, T0), 'private', 'private/深观层不出门')

    const blocked = shareWanderHit({ node: secret, cfg, state: {}, now: T0, queueFile: queue })
    assert.equal(blocked.ok, false)
    assert.equal(blocked.why, 'private')
    assert.equal(existsSync(queue), false, 'private 一条都不写')

    const ok = shareWanderHit({ node: heavy, cfg, state: {}, now: T0, queueFile: queue })
    assert.equal(ok.ok, true)
    assert.equal(ok.why, 'shared')
    const row = JSON.parse(readFileSync(queue, 'utf8').trim().split('\n')[0])
    assert.match(row.id, /^sh_/)
    assert.equal(row.at, T0)
    assert.equal(row.sessionId, 'sess-1')
    assert.equal(row.cwd, 'E:\\workspace')
    assert.match(row.text, /^我刚刚走神，想起一条旧账：「那年夏天/)
    assert.ok(row.text.includes('——忽然想跟你说一声。'))
    assert.equal(row.note, '走神时想起的旧账（r_heavy）')
    assert.equal(row.text.includes('深观里才说的话'), false, '不夹带别人的 private 正文')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('七期·分享日上限 1 条/天 + 同一 id 不重复（状态丢了也认文件里的旧行）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wander-share-cap-'))
  try {
    const queue = join(dir, 'share-queue.jsonl')
    const cfg = {
      wanderShareEnabled: true,
      wanderShareMinWeight: 0.45,
      wanderShareDailyCap: 1,
      wanderShareSessionId: 'sess-1',
      wanderShareCwd: 'E:\\workspace',
    }
    const a = node('r_a', { weight: 0.8 })
    const b = node('r_b', { weight: 0.8 })
    const first = shareWanderHit({ node: a, cfg, state: {}, now: T0, queueFile: queue })
    assert.equal(first.ok, true)
    assert.equal(first.state.share.count, 1)
    assert.deepEqual(first.state.share.ids, ['r_a'])
    const sameDay = shareWanderHit({ node: b, cfg, state: first.state, now: T0 + HOUR, queueFile: queue })
    assert.equal(sameDay.ok, false)
    assert.equal(sameDay.why, 'cap', '同一天第二条不写')
    const nextDay = shareWanderHit({ node: b, cfg, state: first.state, now: T0 + 24 * HOUR, queueFile: queue })
    assert.equal(nextDay.ok, true, '跨日重新计数')
    assert.equal(nextDay.state.share.count, 1)
    assert.equal(nextDay.state.share.ids.includes('r_a'), true, '旧 id 还记着')
    assert.equal(nextDay.state.share.ids.includes('r_b'), true)

    // 状态丢了（{}）也不能把同一 id 再发一次：认文件里的 note 标记
    const lostState = shareWanderHit({ node: a, cfg, state: {}, now: T0 + 2 * 24 * HOUR, queueFile: queue })
    assert.equal(lostState.ok, false)
    assert.equal(lostState.why, 'dup')
    const rows = readFileSync(queue, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(rows.length, 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('七期·runWander 撞到后接进分享队列：回声照记、状态里带 share、不碰节点', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wander-share-run-'))
  try {
    const book = createBook({ dataDir: join(dir, 'book'), log: () => {}, dshHome: dir, bodyHome: '' })
    const a = node('r_a', { weight: 0.8, text: '一件很重的旧账，走过很多次还想起' })
    const b = node('r_b', { weight: 0.7, refs: ['r_a'], text: '顺着红线走到的旧事' })
    book.nodes = [a, b]
    const queue = join(dir, 'reach', 'share-queue.jsonl')
    const cfg = {
      wanderEnabled: true,
      wanderEveryMinutes: 60,
      wanderMinAgeHours: 48,
      wanderDailyCap: 2,
      wanderHops: 1,
      wanderShareEnabled: true,
      wanderShareMinWeight: 0.45,
      wanderShareDailyCap: 1,
      wanderShareSessionId: 'sess-9',
      wanderShareCwd: 'E:\\workspace',
    }
    const got = runWander({ book, cfg, now: T0, state: {}, rng: () => 0, shareQueueFile: queue })
    assert.equal(got.ok, true)
    assert.equal(got.node.id, 'r_b')
    assert.equal(got.shared.ok, true)
    assert.equal(got.shared.why, 'shared')
    assert.match(got.shared.id, /^sh_/)
    assert.equal(got.state.share.count, 1)
    const rows = readFileSync(queue, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(rows.length, 1)
    assert.equal(rows[0].sessionId, 'sess-9')
    assert.equal(rows[0].cwd, 'E:\\workspace')
    assert.match(rows[0].text, /^我刚刚走神，想起一条旧账：「顺着红线走到的旧事」/)
    assert.equal(rows[0].note, '走神时想起的旧账（r_b）')
    const echoes = readFileSync(book.files.echo, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(echoes.length, 1, '回声照旧记一笔')
    assert.equal(echoes[0].source, 'wander')
    assert.equal(a.weight, 0.8, '节点分量不动')
    assert.equal(b.text, '顺着红线走到的旧事', '节点正文不动')

    // 关掉分享开关：只走回声，不写队列
    const queue2 = join(dir, 'reach2', 'share-queue.jsonl')
    const off = runWander({
      book,
      cfg: { ...cfg, wanderShareEnabled: false, wanderEveryMinutes: 30 },
      now: T0 + 3 * HOUR,
      state: got.state,
      rng: () => 0,
      shareQueueFile: queue2,
    })
    assert.equal(off.shared, null)
    assert.equal(existsSync(queue2), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('七期·队列路径：默认 <dshHome>/.dsh-reach/share-queue.jsonl；可配相对/绝对路径', () => {
  assert.equal(resolveWanderShareQueueFile({}, 'H:\\home').endsWith(join('.dsh-reach', 'share-queue.jsonl')), true)
  assert.equal(resolveWanderShareQueueFile({}, 'H:\\home'), join('H:\\home', '.dsh-reach', 'share-queue.jsonl'))
  assert.equal(resolveWanderShareQueueFile({ wanderShareQueueFile: 'custom/q.jsonl' }, 'H:\\home'), join('H:\\home', 'custom', 'q.jsonl'))
  assert.equal(resolveWanderShareQueueFile({ wanderShareQueueFile: 'X:\\abs\\q.jsonl' }, 'H:\\home'), 'X:\\abs\\q.jsonl')
  assert.equal(wanderShareText({ text: 'x'.repeat(200) }).length < 200, true, '引文只截一小段')
})

test('noteEcho 默认源仍是 recall（旧行为零变化）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wander-src-'))
  try {
    const book = createBook({ dataDir: join(dir, 'book'), log: () => {}, dshHome: dir, bodyHome: '' })
    book.nodes = [node('r_z')]
    const got = noteEcho(book, [book.nodes[0]], '普通翻账', T0, null, false)
    assert.equal(got, true)
    const row = JSON.parse(readFileSync(book.files.echo, 'utf8').trim().split('\n')[0])
    assert.equal(row.source, 'recall')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
