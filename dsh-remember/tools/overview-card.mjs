#!/usr/bin/env node
/**
 * tools/overview-card.mjs —— 来龙去脉总卡的手动入口（生命内核八期）。
 *
 *   node tools/overview-card.mjs <seed-id> [--data-dir <dir>] [--weight 0.6] [--write] [--force]
 *
 * 不带 --write：只给种子沿 refs 双向拉整条链，按时间排，打印总卡草稿（每环一行：日期+一句）。
 * 带 --write：把草稿当一条普通账走现有 remember 记账路落账——正文以【来龙去脉】开头、
 *   refs 指全链、weight 默认 0.6、source='review'。
 * 这条链已经有总卡时不重复写（带 --force 才重写一张）。
 * 默认 dataDir = <DSH_HOME>/.dsh-remember；--dry 与不带 --write 同义（只看不写）。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createBook, loadBook } from '../../core/protocol/book.js'
import { resolveDshHome } from '../lib/store.js'
import { createRememberCommands } from '../commands/remember.mjs'
import {
  OVERVIEW_CARD_PREFIX,
  OVERVIEW_CARD_SOURCE,
  OVERVIEW_CARD_WEIGHT,
  buildOverviewCardText,
  collectOverviewChain,
  overviewCardArgs,
} from '../lib/overview-card.js'

const argv = process.argv.slice(2)
const argOf = (name) => {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}
const has = (name) => argv.includes(name)
const takeValueOpts = new Set(['--data-dir', '--weight'])
const positional = []
for (let i = 0; i < argv.length; i += 1) {
  const a = argv[i]
  if (takeValueOpts.has(a)) {
    i += 1
    continue
  }
  if (a.startsWith('--')) continue
  positional.push(a)
}
const seedId = positional[0]
const dataDir = argOf('--data-dir') || join(resolveDshHome(), '.dsh-remember')
const dshHome = resolveDshHome()

if (!seedId) {
  console.error('用法：node tools/overview-card.mjs <seed-id> [--data-dir <dir>] [--weight 0.6] [--write] [--force]')
  process.exit(1)
}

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
const got = collectOverviewChain(book.nodes, seedId, { now })

if (!got.ok) {
  const why =
    got.why === 'seed-not-found'
      ? `找不到这条：${seedId}`
      : got.why === 'private-seed'
        ? '这是深观层（private）的条——不拿来写公开总卡（红线）'
        : got.why === 'ineligible-seed'
          ? '这条不在链上（被按住/已退下）——不拿来写总卡'
          : '这条链拉不出故事环（种子没有 refs 或全被红线挡住）'
  console.error(`没写成/没起草：${why}`)
  process.exit(1)
}

const draft = buildOverviewCardText(got.nodes)
const existing = got.card

if (!has('--write')) {
  console.log(`总卡草稿（只看不写，共 ${got.size} 环）：`)
  console.log(draft)
  if (existing) console.log(`（这条链已经有总卡 ${existing.id}；要重写加 --write --force）`)
  process.exit(0)
}

if (existing && !has('--force')) {
  console.log(`这条链已经有总卡 ${existing.id} 了——不重复写（真要重写加 --force）。`)
  process.exit(1)
}

const weightArg = argOf('--weight')
const weight = weightArg === undefined ? OVERVIEW_CARD_WEIGHT : Number(weightArg)
if (weightArg !== undefined && !Number.isFinite(weight)) {
  console.error(`--weight 要 0–1 的数，收到：${weightArg}`)
  process.exit(1)
}

// 走现有记账路：remember 决策本体（makeNode / 写前翻旧 / refs 触碰 / saveNodes / 原话层留痕）。
const rememberCommands = createRememberCommands({
  book,
  log: (m) => console.log(m),
  cfg: () => ({ ...fileCfg, enabled: true, maxTextLength: Math.max(2000, Number(fileCfg.maxTextLength) || 0) }),
  now: () => now,
  ledger: {
    currentAudience: () => 'solo',
    originOfTurn: () => 'self',
  },
  emo: { emotionStateRaw: () => null },
})

const args = overviewCardArgs(got, { weight })
const res = rememberCommands.remember(args, { cwd: process.cwd(), sessionId: '' })
if (!res?.ok) {
  console.error(`没记上：${res?.note ?? '未知原因'}`)
  process.exit(1)
}
const node = book.nodes.find((n) => n.id === res.id)
console.log(`总卡记下了：${res.id}（共 ${got.size} 环，${OVERVIEW_CARD_PREFIX}开头，weight ${Number(node?.weight ?? weight).toFixed(2)}，source ${OVERVIEW_CARD_SOURCE}）`)
console.log(`  refs：${(node?.refs ?? []).join('、')}`)
if (res.note) console.log(`  ${res.note}`)
