// R14-S1 审查轮修复钉（2026-12-17）：三个 P2 的回归钉。
// ① mealDue 的 grace 与 eatMeal 同一把尺（跨午夜翻转边界不再双扣）
// ② mood-events 增量读的撕裂半行不进游标（写完整后下一拍照常送到，不永久丢）
// ③ loadState 的 BOM 剥离（带 BOM 的 state.json 不再被判「真坏」清零五驱力）
import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { mealDue, mealSlotDayKey } from '../lib/body.js'
import { loadState, readMoodEvents } from '../lib/store.js'

function tmp() {
  return mkdtempSync(join(tmpdir(), 'shihai-body-pin-'))
}

const SUPPER = { id: 'supper', at: '23:00', windowMinutes: 60 }

test('P2#4：mealDue 的 grace 与 eatMeal 同源（同一把尺收口）', () => {
  // 键差异域只在 at+win+grace5 之后的「错过带」——mealDue 窗内两种 grace 同键，
  // 所以这是口径钉：mealDue 现在显式接 graceMinutes，与 eatMeal 的同一参同源
  // （修前 mealDue 硬编码 5，body.js 注释自己注明两处必须同一把尺）。
  const d = new Date('2026-12-17T01:00:00')
  assert.notEqual(
    mealSlotDayKey(d, SUPPER, 5),
    mealSlotDayKey(d, SUPPER, 120),
    'grace 不同 → 槽键不同（这就是为什么要同一把尺）',
  )
  // 同参同键：eatMeal 落的槽键，mealDue 用同一个 grace 认得出「已吃」
  const meal = { id: 'supper', at: '23:00', windowMinutes: 180 }
  const state = { mealsToday: [`${mealSlotDayKey(d, meal, 120)}:supper`] }
  assert.equal(mealDue(d, [meal], state, null, 120), null, '同尺：eatMeal 落的槽，mealDue 认得出已吃')
})

test('P2#3：撕裂半行不进游标——写完整后下一拍照常送到', () => {
  const dir = tmp()
  try {
    const file = join(dir, 'mood-events.jsonl')
    writeFileSync(file, `${JSON.stringify({ v: 1, kind: 'praise', text: '第一行' })}\n`, 'utf8')
    // 第一拍：只有一行完整（游标建档）
    const first = readMoodEvents(file, 0)
    assert.equal(first.events.length, 1)
    // 第二拍：先来半行（写进程还没写完）
    appendFileSync(file, '{"v":1,"kind":"praise","te', 'utf8')
    const second = readMoodEvents(file, first.nextIndex)
    assert.equal(second.events.length, 0, '半行不消费')
    // 第三拍：半行写完整 + 收尾换行
    appendFileSync(file, 'xt":"迟到的一行"}\n', 'utf8')
    const third = readMoodEvents(file, second.nextIndex)
    assert.equal(third.events.length, 1, '写完整后下一拍送到（修前永久丢）')
    assert.equal(third.events[0]?.text, '迟到的一行')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P2#5：带 BOM 的 state.json 不再被判真坏', () => {
  const dir = tmp()
  try {
    const file = join(dir, 'state.json')
    const state = { v: 1, hunger: 42, mood: 7, energy: 60, mealsToday: [] }
    writeFileSync(file, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify(state, null, 2))]))
    const problems = []
    const loaded = loadState(file, Date.now(), () => ({ v: 1, hunger: 100, mood: 0, energy: 100, mealsToday: [] }), (p) => problems.push(p))
    assert.equal(problems.length, 0, `不该报真话问题：${JSON.stringify(problems)}`)
    assert.equal(loaded.hunger, 42, 'BOM 剥掉后字段照读')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
