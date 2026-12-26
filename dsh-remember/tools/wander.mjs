#!/usr/bin/env node
/**
 * tools/wander.mjs —— DMN 走神的手动入口（生命内核五期）。
 *
 *   node tools/wander.mjs [--data-dir <dir>] [--dry]
 *
 * 不带 --dry：读账本 → 在记忆图上随机走一步 → 撞到的条按现有 noteEcho 记一笔回声
 * （source='wander'）→ 更新 <dataDir>/wander.json（算进当日次数）。
 * 带 --dry：只走、只打印，不写回声也不动状态。
 * 默认 dataDir = <DSH_HOME>/.dsh-remember。定时拍（index.js / service）与这里共用 lib/wander.js。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadBook, createBook } from '../../core/protocol/book.js'
import { resolveDshHome } from '../lib/store.js'
import { WANDER_QUERY, WANDER_FILE, resolveWanderShareQueueFile, runWander, walkWander } from '../lib/wander.js'

const argv = process.argv.slice(2)
const argOf = (name) => {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}
const has = (name) => argv.includes(name)
const dataDir = argOf('--data-dir') || join(resolveDshHome(), '.dsh-remember')
const dshHome = resolveDshHome()

let fileCfg = {}
try {
  const parsed = JSON.parse(readFileSync(join(dataDir, 'config.json'), 'utf8'))
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) fileCfg = parsed
} catch {
  fileCfg = {}
}

const book = createBook({ dataDir, log: () => {}, dshHome, bodyHome: '' })
loadBook(book)
const now = Date.now()

if (has('--dry')) {
  const walk = walkWander(book.nodes, now, {
    hops: fileCfg.wanderHops ?? 1,
    minAgeHours: fileCfg.wanderMinAgeHours ?? 48,
  })
  if (!walk) {
    console.log('（账本里没有够老、够分量、还没封存的记忆——走不动）')
  } else {
    console.log(`走神（只看不写）· 走了 ${walk.hops} 步：`)
    for (const n of walk.path) console.log(`  ${n.id} [${n.kind}] ${String(n.text ?? '').slice(0, 80)}`)
  }
  process.exit(0)
}

// 手动 = 立刻走一次（不受 wanderEnabled/间隔限制）；日帽/间隔仍由 runWander 记进状态。
const cfg = { ...fileCfg, wanderEnabled: true }
const got = runWander({
  book,
  cfg,
  now,
  state: {},
  shareQueueFile: resolveWanderShareQueueFile(cfg, dshHome),
})
if (got.state && got.state !== undefined) {
  // 只在真的走了/有候选时推进状态
  if (got.why !== 'not-due' && got.why !== 'off') {
    try {
      const { atomicWriteJson } = await import('../lib/store.js')
      atomicWriteJson(join(dataDir, WANDER_FILE), got.state)
    } catch {
      /* 状态写不动不影响回声已落盘 */
    }
  }
}
if (got.ok) {
  console.log(`走神：撞到 ${got.node.id}（${WANDER_QUERY}）`)
  console.log(`  ${String(got.node.text ?? '').slice(0, 120)}`)
  if (got.shared?.ok) console.log(`  接进分享队列：${got.shared.id}（下个安静窗口递）`)
  else if (got.shared) console.log(`  分享队列没写：${got.shared.why}`)
} else if (got.why === 'empty') {
  console.log('（账本里没有够老、够分量、还没封存的记忆——走不动）')
} else {
  console.log(`没走成（${got.why}）`)
}
