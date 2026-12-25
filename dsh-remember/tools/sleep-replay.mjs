#!/usr/bin/env node
/**
 * tools/sleep-replay.mjs —— 睡眠重放的手动入口（生命内核六期）。
 *
 *   node tools/sleep-replay.mjs [--data-dir <dir>] [--dry]
 *
 * 不带 --dry：读账本 → 按配置的年龄/条数（默认 7 天前、5–8 条）按 weight 加权抽一次 →
 * 走现有 noteEcho 记回声（source='sleep'，query='夜里重读旧账'）→ 追加 <dataDir>/sleep-replay.jsonl
 * → 更新 <dataDir>/sleep-replay.json（算这一夜重放过了）。
 * 带 --dry：只抽、只打印，不写回声、不写日志也不动状态。
 * 手动 = 立刻重读一次（不受开关/夜间窗口限制）；定时拍（index.js / service）与这里共用 lib/sleep-replay.js。
 * 默认 dataDir = <DSH_HOME>/.dsh-remember。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createBook, loadBook } from '../../core/protocol/book.js'
import { resolveDshHome } from '../lib/store.js'
import { SLEEP_REPLAY_FILE, SLEEP_REPLAY_QUERY, pickSleepReplay, runSleepReplay } from '../lib/sleep-replay.js'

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
  const picked = pickSleepReplay(book.nodes, now, {
    minAgeDays: fileCfg.sleepReplayMinAgeDays ?? 7,
    minItems: fileCfg.sleepReplayMinItems ?? 5,
    maxItems: fileCfg.sleepReplayMaxItems ?? 8,
  })
  if (!picked.length) {
    console.log('（账本里没有够老、够分量、还没封存的记忆——今晚没得重读）')
  } else {
    console.log(`睡眠重放（只看不写）· 抽到 ${picked.length} 条（${SLEEP_REPLAY_QUERY}）：`)
    for (const n of picked) console.log(`  ${n.id} [${n.kind}] ${String(n.text ?? '').slice(0, 80)}`)
  }
  process.exit(0)
}

// 手动 = 立刻重读一次（不受开关/窗口限制）；仍写日志与状态。
const got = runSleepReplay({
  book,
  cfg: { ...fileCfg, sleepReplayEnabled: true },
  now,
  state: {},
  dataDir,
  force: true,
})
try {
  const { atomicWriteJson } = await import('../lib/store.js')
  if (got.state) atomicWriteJson(join(dataDir, SLEEP_REPLAY_FILE), got.state)
} catch {
  /* 状态写不动不影响回声已落盘 */
}
if (got.ok) {
  console.log(`睡眠重放：重读 ${got.picked.length} 条，回声 ${got.rows} 行（${SLEEP_REPLAY_QUERY}）`)
  for (const n of got.picked) console.log(`  ${n.id} [${n.kind}] ${String(n.text ?? '').slice(0, 80)}`)
} else if (got.why === 'empty') {
  console.log('（账本里没有够老、够分量、还没封存的记忆——今晚没得重读）')
} else {
  console.log(`没重读成（${got.why}）`)
}
