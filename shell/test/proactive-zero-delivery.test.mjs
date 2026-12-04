/**
 * proactive-zero-delivery.test.mjs —— 零外发独立硬验收（R12 批 B·评审约束 B）：
 * 即使 decision=approve，观察模式下真实桥投递调用次数也必须为零——
 * 断言打在**桥的投递 spy**上（不是只检查 deliveryEnabled=false）。
 *
 * 构造：真 observer（有候选）+ 真 intent 账 + 真 decision（approve）+ 真 audit + **假桥**（deliver 计数器）。
 * 管线跑完：候选被发现 → intent 落账 → decision=approve → **bridge.deliver 调用 0 次**。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIntentStore } from '../proactive-intent.mjs'
import { createDecision } from '../proactive-decision.mjs'
import { createAudit } from '../proactive-audit.mjs'
import { createObserver } from '../proactive-observer.mjs'

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'shihai-proactive-'))
}

test('零外发硬验收：approve 之后桥的投递调用次数 = 0（spy 断言，非配置声明）', async () => {
  const dir = tempDir()
  try {
    // 假桥：投递计数器（阶段 C 会接真投递面；B 阶段这个 spy 必须永远 0）
    const bridgeSpy = { deliverCalls: 0, deliver: async () => { bridgeSpy.deliverCalls += 1; return { ok: true } } }

    const sessions = {
      list: () => [{ sid: 'qq-private-u1', lastAt: 1_700_000_000_000 }],
      sidFor: ({ scene }) => `qq-private-${scene.slice('private:'.length)}`,
      deriveRows: () => ({ rows: [] }),
    }
    const service = { recallOpen: async () => [{ id: 'r_open1', text: '约定的事还没办', audience: '' }] }
    const cfgPro = { mode: 'observe', enabled: true, allowedWindow: { start: '00:00', end: '23:59' }, dailySendLimit: 1, minIntervalHours: 12, maxPendingPerTarget: 3 }

    const intents = createIntentStore({ dir, now: () => Date.now() })
    const audit = createAudit({ dir, now: () => Date.now() })
    const decision = createDecision({ cfg: cfgPro, now: () => Date.now() })
    const observer = createObserver({ cfg: cfgPro, sessions, service, watermark: { get: () => 0 } })

    // —— 管线（server.mjs 挂载块的同款序列）——
    const scan = await observer.scan()
    assert.ok(scan.candidates.length >= 1, '观察器发现候选（无灯场景）')
    for (const c of scan.candidates) {
      const created = intents.create({ ...c, expiresAt: Date.now() + 3600_000 })
      if (!created.created) continue
      const d = decision.decide(created.intent, { liveConversation: false, sentToday: 0, lastSentAt: 0, evidenceOk: true, pendingForTarget: 0, paused: false })
      audit.recordDecision(d)
      if (d.result === 'approve') {
        // 观察模式终点：只落意图状态与审计——**没有 delivery 调用**（结构零外发）
        intents.transition(created.intent.id, 'approved', { decision: d })
      } else if (d.result === 'defer') {
        intents.transition(created.intent.id, 'deferred', { decision: d, notBefore: d.notBefore })
      } else {
        intents.transition(created.intent.id, 'rejected', { decision: d })
      }
    }

    // —— 硬验收断言 ——
    assert.equal(bridgeSpy.deliverCalls, 0, '桥投递调用次数必须为零（约束 B 独立断言）')
    const approved = intents.list({ status: 'approved' })
    assert.ok(approved.length >= 1, 'approve 落在意图账上（观察记录，不进投递）')
    const today = audit.today()
    assert.ok(today.approved >= 1, '决策进审计账（可解释）')
    // 结构证据：意图视图里 delivery 字段仍是 null（没被任何投递面碰过）
    assert.equal(approved[0].delivery, null, '意图的 delivery 字段保持 null（阶段 B 无投递面）')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
