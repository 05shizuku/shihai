// 原子写耐久形状钉（批 D5）：tmp 带时刻唯一、落盘即完整、无残骸
import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { atomicWriteJson, loadState, readCreditSnapshot, readMoodEvents } from '../lib/store.js'

test('readCreditSnapshot：只取宿主账本上升面 credits，只留今天+昨天；没有 accounting → null（2026-12-25）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'body-credits-'))
  try {
    const f = join(dir, 'usage.json')
    const now = Date.parse('2026-12-25T12:00:00+08:00')
    writeFileSync(f, JSON.stringify({
      lastBalance: 5.07,
      accounting: {
        version: 1,
        active: 'acct-CNY',
        books: {
          'acct-CNY': {
            currency: 'CNY',
            days: {
              '2026-12-25': { creditUnits: 300000000, debitUnits: 420000000 },
              '2026-12-24': { creditUnits: 100000000, debitUnits: 0 },
              '2026-12-23': { creditUnits: 99900000000, debitUnits: 0 }, // 太旧，不进快照
              '2026-12-22': { creditUnits: 0, debitUnits: 5 },
            },
          },
        },
      },
    }))
    const snap = readCreditSnapshot(f, dir, now)
    assert.deepEqual(snap, { 'acct-CNY|2026-12-25': 3, 'acct-CNY|2026-12-24': 1 }, '只留今天+昨天的非零到账')
    // 没有 accounting 面（老账本 / 别的余额文件）：返回 null，调用方回退旧净差口径
    writeFileSync(f, JSON.stringify({ lastBalance: 5.07 }))
    assert.equal(readCreditSnapshot(f, dir, now), null)
    assert.equal(readCreditSnapshot(join(dir, 'missing.json'), dir, now), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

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

// R2 钉（R1C-23，2026-11-29）：rename 失败（目标位被目录占着，两个平台都必抛）时
// tmp 不许残留 —— catch 里 best-effort rmSync 后原样再抛。
test('R2 钉（R1C-23）：atomicWriteJson rename 失败 → tmp 清掉、错误照抛', () => {
  const dir = mkdtempSync(join(tmpdir(), 'body-atomic-rm-'))
  try {
    const f = join(dir, 'state.json')
    mkdirSync(f) // 目标位置是目录：rename 必失败（Windows EPERM / POSIX EISDIR）
    assert.throws(() => atomicWriteJson(f, { hunger: 1 }), 'rename 的错误不许被吞')
    const residue = readdirSync(dir).filter((x) => x.endsWith('.tmp'))
    assert.equal(residue.length, 0, `tmp 已清（${residue.join('、')}）`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// R2 钉（R1C-06，2026-11-29）：尺寸游标尾读 —— 返回契约 {events, nextIndex, blocked}
// 语义零变化（R1C-03 的校准旗依赖它）：nextIndex 恒等于文件当前非空行总数（行号口径），
// blocked 仍是「文件在但读不动」。进程内 IO 优化，重启后全量重读一次可接受。
test('R2 钉（R1C-06）：追加 N 行两次读只拿新增（空拍零增量）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'body-mood-'))
  try {
    const f = join(dir, 'mood-events.jsonl')
    writeFileSync(f, '{"kind":"praise","text":"a"}\n{"kind":"insult","text":"b"}\n', 'utf8')
    const r1 = readMoodEvents(f, 0)
    assert.equal(r1.events.length, 2, '冷启动全量读')
    assert.equal(r1.nextIndex, 2)
    assert.equal(r1.blocked, false)
    // 空拍：size 没变 → 直接空增量，nextIndex 仍报真实行数（游标拨号口径不变）
    const r2 = readMoodEvents(f, r1.nextIndex)
    assert.deepEqual(r2.events, [], '没追加就没事件')
    assert.equal(r2.nextIndex, 2, '空增量 nextIndex 仍报真实行数')
    // 追加两行：只拿新增
    appendFileSync(f, '{"kind":"sad","text":"c"}\n{"kind":"praise","text":"d"}\n', 'utf8')
    const r3 = readMoodEvents(f, 2)
    assert.deepEqual(r3.events.map((e) => e.text), ['c', 'd'], '只拿新增的两行')
    assert.equal(r3.nextIndex, 4)
    // 追加半行（撕裂写）：R14-S1 审查轮契约升级——半行**不进游标**（nextIndex 口径
    // 从「非空行总数」改为「完整行数」），半行写完整后的下一拍照常送到。
    // 旧口径（R1C-06）把半行计入行号 = 完成后的内容永久丢（审查轮判为静默丢失病）。
    appendFileSync(f, '{"kind":"pra', 'utf8')
    const r4 = readMoodEvents(f, 4)
    assert.deepEqual(r4.events, [], '半行不消费')
    assert.equal(r4.nextIndex, 4, '游标不进半行（完整行数口径）')
    appendFileSync(f, 'ise","text":"e"}\n', 'utf8')
    const r5 = readMoodEvents(f, 4)
    assert.deepEqual(r5.events.map((e) => e.text), ['e'], '写完整后下一拍送到（不丢）')
    assert.equal(r5.nextIndex, 5, '完整行计数自洽')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('R2 钉（R1C-06）：截断变小 → 全量重读重置（游标收回真实行数）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'body-mood-cut-'))
  try {
    const f = join(dir, 'mood-events.jsonl')
    writeFileSync(f, '{"kind":"praise","text":"a"}\n{"kind":"insult","text":"b"}\n', 'utf8')
    assert.equal(readMoodEvents(f, 0).nextIndex, 2)
    // 重写变短（外部脚本重建文件）
    writeFileSync(f, '{"kind":"praise","text":"only"}\n', 'utf8')
    const r = readMoodEvents(f, 2)
    assert.equal(r.nextIndex, 1, '变小全量重读：nextIndex 收回真实行数')
    assert.deepEqual(r.events, [], '旧游标越界，新内容不回放旧下标')
    // 之后照常增量
    appendFileSync(f, '{"kind":"sad","text":"x"}\n', 'utf8')
    const r2 = readMoodEvents(f, r.nextIndex)
    assert.deepEqual(r2.events.map((e) => e.text), ['x'])
    assert.equal(r2.nextIndex, 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('R2 钉（R1C-06）：blocked 契约不变 —— 文件在但读不动，游标不拨（R1C-03 校准旗依赖）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'body-mood-blk-'))
  try {
    const locked = join(dir, 'locked.jsonl')
    mkdirSync(locked) // 目录冒充文件：readFileSync 抛 EISDIR → blocked
    const r = readMoodEvents(locked, 7)
    assert.equal(r.blocked, true, '文件在但读不动 → blocked')
    assert.equal(r.nextIndex, 7, 'blocked 时游标不拨')
    assert.deepEqual(r.events, [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
