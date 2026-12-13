/**
 * claim-chain.test.mjs —— 认领链状态机单测（R13-E8 复审盲区补钉，2026-12-13）：
 * 抽模块红利——资格队容量/去重/echo 旗 'any' 分支/断流清扫/claimOwed 非有限 turn 行为，
 * 旧行为在 155 钉+93 smoke 里锁不到的死角，现在模块直测补齐。全部锁「旧行为等价」。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createClaimChain } from '../lib/claim-chain.mjs'

const emptyPending = () => ({ entries: () => [] })
const logs = (arr) => (m) => arr.push(m)

test('trimOwed：资格队超 PRIMED_MAX(32) 从队头修剪（复审盲区①）', () => {
  const chain = createClaimChain({ pending: emptyPending() })
  for (let i = 0; i < 40; i++) chain.reOwe(`k${i}`, false)
  assert.equal(chain.owedReplies.length, 40, '入队时未修剪')
  chain.trimOwed()
  assert.equal(chain.owedReplies.length, 32, '修剪到 32')
  assert.equal(chain.owedReplies[0].key, 'k8', '队头（最旧 8 条）被修剪')
})

test('reOwe 去重：同 key 重入队只留一份、front 插队头（复审盲区②）', () => {
  const chain = createClaimChain({ pending: emptyPending() })
  chain.reOwe('a', false)
  chain.reOwe('b', false)
  chain.reOwe('a', true) // 去重 + 插队头
  assert.equal(chain.owedReplies.length, 2, '同 key 不双份')
  assert.equal(chain.owedReplies[0].key, 'a', 'front=true 回队首')
  assert.equal(chain.owedReplies[1].key, 'b')
})

test('echo 旗绑 turn：同转认、异转拒、无 turn 记 any（复审盲区③）', () => {
  const chain = createClaimChain({ pending: emptyPending() })
  chain.bindEcho(11)
  assert.equal(chain.hadPromptAndClear(11), true, '同转 = 有旗')
  assert.equal(chain.hadPromptAndClear(11), false, '读完即清（重放不借旗）')
  chain.bindEcho(11)
  assert.equal(chain.hadPromptAndClear(12), false, '异转 = 跨转借旗被结构性挡下（审查 P1 主场景）')
  chain.bindEcho(null) // 旧形状：user/message 不带 turn
  assert.equal(chain.hadPromptAndClear(99), true, "'any' 旗保持旧行为等价（立了就认，读完即清）")
  assert.equal(chain.hadPromptAndClear(1), false, 'any 读后即清')
})

test('sweep：超 24h 的 turn 映射按龄出清、未到期不动、返回清扫数（复审盲区④）', () => {
  const chain = createClaimChain({ pending: emptyPending(), sweepKeepMs: 24 * 60 * 60 * 1000 })
  chain.reOwe('k1', false)
  chain.claimOwed(1) // at=now（新鲜）
  // 手工造一条超龄的：claimOwed 后回拨 at
  const entry = chain.turnPendingMap.get(1)
  entry.at = Date.now() - 25 * 60 * 60 * 1000
  chain.reOwe('k2', false)
  chain.claimOwed(2) // 新鲜的第二条（claimOwed 需要资格队有货，否则 takeOwed 空队不写映射）
  const swept = chain.sweep()
  assert.equal(swept, 1, '只清超龄那条')
  assert.equal(chain.turnPendingMap.has(1), false)
  assert.equal(chain.turnPendingMap.has(2), true)
})

test('claimOwed turn 非有限：资格被消费但不写映射（旧行为锁，复审盲区⑤）', () => {
  const logs = []
  const chain = createClaimChain({ pending: emptyPending(), log: (m) => logs.push(m) })
  chain.reOwe('k1', false)
  const k = chain.claimOwed(Number.NaN)
  assert.equal(k, 'k1', '资格照常返回（消费）')
  assert.equal(chain.turnPendingMap.size, 0, '非有限 turn 不写映射（旧行为：不记名下）')
})

test('takeOwed 过期丢弃出声（v0.12.3 看门狗②的日志契约，搬模块不丢）', () => {
  const logs = []
  const chain = createClaimChain({ pending: emptyPending(), log: (m) => logs.push(m), owedFreshMs: 15 * 60 * 1000 })
  chain.reOwe('stale', false)
  // 回拨到 16 分钟前 = 过期
  chain.owedReplies[0].at = Date.now() - 16 * 60 * 1000
  assert.equal(chain.takeOwed(), null, '过期资格丢弃')
  assert.ok(logs.some((m) => m.includes('回话资格过期丢弃')), '丢弃必须出声（12-12 静默排空事故的钉）')
})
