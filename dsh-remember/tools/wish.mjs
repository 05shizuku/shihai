#!/usr/bin/env node
/**
 * tools/wish.mjs —— 憧憬的命令行写入口（生命内核五期）。
 *
 *   node tools/wish.mjs --add "想学会做那道菜" [--due 2027-01-01] [--data-dir <dir>]
 *   node tools/wish.mjs --done <id>
 *   node tools/wish.mjs --list
 *
 * 数据落 <dataDir>/wishes.jsonl（只增不改，不进账本协议）。默认 dataDir =
 * <DSH_HOME>/.dsh-remember；--data-dir 指定别处（比如服务模式的自定义家）。
 * 读侧注入段与这里读写同一份纯逻辑（lib/wishes.js）。
 */

import { join } from 'node:path'
import { resolveDshHome } from '../lib/store.js'
import {
  WISHES_FILE,
  activeWishes,
  appendWish,
  dueWord,
  readWishesFile,
  resolveWish,
} from '../lib/wishes.js'

const argv = process.argv.slice(2)
const argOf = (name) => {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}
const has = (name) => argv.includes(name)
const dataDir = argOf('--data-dir') || join(resolveDshHome(), '.dsh-remember')
const file = join(dataDir, WISHES_FILE)

if (has('--add')) {
  const due = argOf('--due')
  const got = appendWish(dataDir, { text: argOf('--add'), due }, Date.now())
  if (!got.ok) {
    console.error(`没记上：${got.error}`)
    process.exit(1)
  }
  console.log(`记下了（${got.row.id}）：${got.row.text}${got.row.due ? ` · ${got.row.due}` : ''}`)
} else if (has('--done')) {
  const id = argOf('--done')
  const got = resolveWish(dataDir, id, Date.now())
  if (!got.ok) {
    console.error(`没盖上：${got.error}`)
    process.exit(1)
  }
  console.log(`盖上了：${got.row.id}`)
} else {
  const rows = readWishesFile(file)
  const list = activeWishes(rows, Date.now(), { limit: 50 })
  if (!list.length) {
    console.log('（还没有惦记着的事）')
  } else {
    for (const w of list) {
      const when = w.due ? `${dueWord(w.due, Date.now())} · ` : ''
      console.log(`${w.id} · ${when}${w.text}`)
    }
  }
}
