// 原子写耐久形状钉（批 D5）：tmp 带时刻唯一、落盘即完整、无残骸
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { atomicWriteJson, loadState } from '../lib/store.js'

test('atomicWriteJson：落盘即完整、二次写覆盖、无 tmp 残骸（批 D5）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'body-atomic-'))
  try {
    const f = join(dir, 'state.json')
    atomicWriteJson(f, { hunger: 42 })
    assert.equal(JSON.parse(readFileSync(f, 'utf8')).hunger, 42, '写成即完整')
    atomicWriteJson(f, { hunger: 43 })
    assert.equal(JSON.parse(readFileSync(f, 'utf8')).hunger, 43, '二次写覆盖（tmp 带时刻不互踩）')
    const residue = readdirSync(dir).filter((x) => x.endsWith('.tmp'))
    assert.equal(residue.length, 0, `无 tmp 残骸（${residue.join('、')}）`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// 回归钉（2026-11-28 审核）：「读不到」（IO/锁）与「读出来认不出」（真坏）曾共用
// 一条恢复路——坏文件改名挂在所有读路径上，一次瞬时读失败就会把好文件改名、身体清零。
// 修后只有真坏才动文件；onProblem 把恢复出的 state 一并递出，调用方拿它拨 mood 游标
//（状态重置时 mood-events.jsonl 全量重放病的接线口）。
test('loadState：真坏才改名留证；读不动不动文件；state 随回调递出（2026-11-28 回归钉）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'body-load-'))
  try {
    const mkDefault = () => ({ hunger: 25, moodEventsConsumed: 0 })
    // 真坏：改名留证 + broken 标记 + state 递出
    const broken = join(dir, 'broken.json')
    writeFileSync(broken, '{{{撕了')
    const events = []
    const st1 = loadState(broken, Date.now(), mkDefault, (e) => events.push(e))
    assert.equal(st1.hunger, 25, '真坏按默认起步')
    assert.equal(events[0]?.broken, true, 'onProblem 标 broken')
    assert.ok(String(events[0]?.kept).endsWith('.bak'), '坏文件留证')
    assert.ok(!existsSync(broken), '原文件已改名让位')
    assert.equal(events[0]?.state?.hunger, 25, '恢复出的 state 随回调递出（游标拨号的接线口）')
    // 读不动（目录冒充文件：readFileSync 抛 EISDIR）：文件不许被动
    // 读不动（目录冒充文件：readFileSync 抛 EISDIR）：文件不许被动。
    // 注意 mkdirSync 不带 recursive 时返回 undefined——路径要自己拿着。
    const locked = join(dir, 'locked.json')
    mkdirSync(locked)
    const events2 = []
    const st2 = loadState(locked, Date.now(), mkDefault, (e) => events2.push(e))
    assert.equal(st2.hunger, 25, '读不动也按默认起步')
    assert.equal(events2[0]?.broken, false, '读不动 ≠ 真坏')
    assert.ok(existsSync(locked), '文件原样在（不再把好文件改名）')
    assert.ok(!events2[0]?.kept, '没有留证路径')
    // 健康路径：onProblem 不响
    const good = join(dir, 'good.json')
    writeFileSync(good, JSON.stringify({ hunger: 60 }))
    const events3 = []
    const st3 = loadState(good, Date.now(), mkDefault, (e) => events3.push(e))
    assert.equal(st3.hunger, 60, '好账照读')
    assert.equal(events3.length, 0, '健康路径不响警报')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// R1 钉（2026-11-29 · F1 止血批）：数组形态也是「账认不出来」（R1C-01）——
// 旧代码 typeof === 'object' 放它穿过坏分支：静默返回「默认值+数字键」混合对象、
// mood 游标不拨（几周情绪全量重放）。README 鼓励手改 state.json，手滑存成数组是现实触发面。
test('R1 钉（R1C-01）：state.json 是数组形态 → 按真坏处理：留证 + onProblem + 默认起步', () => {
  const dir = mkdtempSync(join(tmpdir(), 'body-array-'))
  try {
    const mkDefault = () => ({ hunger: 25, moodEventsConsumed: 0 })
    const f = join(dir, 'state.json')
    writeFileSync(f, '[1,2,3]')
    const events = []
    const st = loadState(f, Date.now(), mkDefault, (e) => events.push(e))
    assert.equal(st.hunger, 25, '数组形态按默认起步（不再产出数字键混合对象）')
    assert.equal(events[0]?.broken, true, 'onProblem 标 broken（进留证+亮灯路）')
    assert.ok(String(events[0]?.kept).endsWith('.bak'), '坏文件留证')
    assert.ok(!existsSync(f), '原文件已改名让位')
    assert.equal(events[0]?.state?.moodEventsConsumed, 0, 'state 随回调递出（游标拨号接线口）')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
