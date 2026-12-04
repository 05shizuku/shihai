/**
 * proactive-observer.test.mjs —— 观察器钉（R12 批 B·阶段 B，设计书 §5 + 评审约束 A）：
 * A1 无灯有未结记忆 → 候选 / A3 纯身体零意图 / A5 同证据去重由 intent 层管（观察器可重复产）
 * A6 记忆不可用不伪造 / A7 目标不明不生成可执行意图 / 约束 A：群域证据不转私聊意图。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createObserver } from '../proactive-observer.mjs'

const RUN_NOW = Date.now() // 夹具时间戳运行时取（烤死字面量会随 4h 尾窗失效——测试自身时敏 bug 的根修）
const SESSIONS_WITH_BOOK = () => ({
  list: () => [{ sid: 'qq-private-2316650553', lastAt: RUN_NOW }],
  sidFor: ({ scene }) => `qq-private-${scene.slice('private:'.length)}`,
  deriveRows: (sid) => ({
    rows: [
      { at: RUN_NOW - 60_000, kind: 'user', text: '帮我看看' },
      { at: RUN_NOW - 30_000, kind: 'assistant', text: '好的，等我看完这页就给你整理发你' },
    ],
  }),
})

test('A1+A2：没有 urge 灯，有未结记忆节点 → 出 remembered_commitment 候选（证据=节点 ID）', async () => {
  const service = {
    recallOpen: async () => [
      { id: 'r_open1', text: '答应帮他查的 3 元测试码还没给', audience: '' },
    ],
  }
  const o = createObserver({ sessions: SESSIONS_WITH_BOOK(), service, watermark: { get: () => 0 } })
  const scan = await o.scan()
  const mem = scan.candidates.filter((c) => c.source === 'memory')
  assert.equal(mem.length, 1, '未结记忆出候选')
  assert.equal(mem[0].reasonCode, 'remembered_commitment')
  assert.deepEqual(mem[0].reason.evidenceRefs, ['r_open1'], '证据引用=节点 ID（拍板 3）')
  assert.equal(mem[0].target.scene, 'private:2316650553', '目标=同伴私聊册')
})

test('A3：纯身体波动（body 源）零意图——立场声明在观察里', async () => {
  const o = createObserver({ sessions: SESSIONS_WITH_BOOK(), service: { recallOpen: async () => [] }, watermark: { get: () => 0 } })
  const scan = await o.scan()
  const bodyCandidates = scan.candidates.filter((c) => c.source === 'body')
  assert.equal(bodyCandidates.length, 0, '身体源零候选（纯波动不造联系意图）')
  assert.ok(scan.observations.some((x) => x.source === 'body' && /零意图/.test(x.why)), '立场声明在观察记录里')
})

test('A6：记忆不可用（服务炸了）→ 跳过并记原因，不伪造候选', async () => {
  const service = { recallOpen: async () => { throw new Error('服务 503') } }
  const o = createObserver({ sessions: SESSIONS_WITH_BOOK(), service, watermark: { get: () => 0 } })
  const scan = await o.scan()
  assert.equal(scan.candidates.filter((c) => c.source === 'memory').length, 0, '不伪造')
  assert.ok(scan.observations.some((x) => x.source === 'memory' && /记忆不可用/.test(x.why)), '原因留痕')
})

test('约束 A：群域未结记忆 → 跳过（群证据不转私聊意图），观察留痕', async () => {
  const service = {
    recallOpen: async () => [
      { id: 'r_grp', text: '群里的某个未结事', audience: 'group:781084960' },
    ],
  }
  const o = createObserver({ sessions: SESSIONS_WITH_BOOK(), service, watermark: { get: () => 0 } })
  const scan = await o.scan()
  assert.equal(scan.candidates.filter((c) => c.source === 'memory').length, 0, '群域证据不出私聊候选')
  assert.ok(scan.skipped.some((x) => x.id === 'r_grp' && /约束 A/.test(x.why)), '跳过原因留痕')
})

test('A7：目标册解析不出（无私聊册）→ 零可执行候选，观察记原因', async () => {
  const service = { recallOpen: async () => [{ id: 'r_open1', text: 'x', audience: '' }] }
  const o = createObserver({ sessions: { list: () => [] }, service, watermark: { get: () => 0 } })
  const scan = await o.scan()
  assert.equal(scan.targetScene, null)
  assert.equal(scan.candidates.length, 0, '目标不明不生成可执行意图')
})

test('session 源：她自己承诺语 → meaningful_followup 候选（证据=册行 sid@at）', async () => {
  const o = createObserver({ sessions: SESSIONS_WITH_BOOK(), service: { recallOpen: async () => [] }, watermark: { get: () => 0 } })
  const scan = await o.scan()
  const ses = scan.candidates.filter((c) => c.source === 'session')
  assert.equal(ses.length, 1, '承诺语出候选')
  assert.equal(ses[0].reasonCode, 'meaningful_followup')
  assert.match(ses[0].reason.evidenceRefs[0], /^qq-private-2316650553@\d+$/, '证据=册sid@行at（单调 at 行标识）')
})
