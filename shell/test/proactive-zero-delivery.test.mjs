/**
 * proactive-zero-delivery.test.mjs —— 结构性零投递测试（R12 批 B·评审约束 B·终审改名版）。
 *
 * 诚实口径（二轮终审 P1 修 2）：阶段 B 的结构里**不存在投递面**——没有 delivery 模块、
 * 没有可注入的真实投递边界，所以本测试不声称「桥 spy 实测」，改证两件结构事实：
 *   ①管线终点 = 意图状态迁移（approve 的唯一效果是 status 变化 + 审计行，delivery 字段保持 null）；
 *   ②管线对象图无投递能力（intent/decision/audit/observer 四对象的公开方法清单里没有任何
 *     能触达 QQ 的成员——投递能力在桥里，桥不在本管线任何一环）。
 * 阶段 C 接入真投递面时，本测试升级为「真边界注入 spy」版（届时才有资格叫桥实测）。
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

test('结构性零投递：approve 终点=意图状态迁移（管线对象图无投递能力——诚实版，非桥 spy 实测）', async () => {
  const dir = tempDir()
  try {
    // 哨兵计数器（诚实版）：它不接任何管线——零调用是**结构事实**（B 无投递面）而非「spy 被绕过」。
    // 保留计数器作为哨兵：若未来有人在管线里私接投递，本测试的补充断言（管线对象图无投递方法）会红。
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

    // —— 硬验收断言（结构性）——
    assert.equal(bridgeSpy.deliverCalls, 0, '哨兵计数为零（结构事实：无投递面被触达）')
    // 管线对象图无投递能力：四对象的公开方法/字段里没有任何能触达 QQ 的成员
    for (const [name, obj] of [['intents', intents], ['decision', decision], ['audit', audit], ['observer', observer]]) {
      const members = Object.getOwnPropertyNames(Object.getPrototypeOf(obj) ?? {}).concat(Object.keys(obj))
      for (const m of members) {
        assert.ok(!/deliver|send|push.*qq|onebot/i.test(m), `${name}.${m} 不应是投递面成员`)
      }
    }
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
