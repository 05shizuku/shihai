// 协议层单测（批 B2，2026-11-25）：执受阻尼双刀的 feelTracker——
// 连击 3 次强制静默 2 小时、跨 60 分钟重置、静默期全跳。直接钉 core/protocol/book.js 的 sproutToBody。
import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, chmodSync, mkdtempSync, mkdirSync, readFileSync, existsSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createBook, loadEmotionIndex, loadFeelTracker, pullFast, pullIntent, refreshEmotion, sproutToBody } from '../../core/protocol/book.js'
import { makeNode, normNode } from '../../core/memory.js'

const MIN = 60_000
// R11 拆弹（R9 同族第二颗）：R9 把 T0 改成「真钟回退 2 天」躲 7 天修剪窗——但 T0 的**时刻**跟着
// 真钟走，文件里最长跨度 244 分钟，每晚 19:56 后 T0+244min 跨午夜 → 全局日帽按新一天重置 → 日帽钉必红
// （2026-12-02 19:57 实爆）。修法：回退 2 天后**钉在当天本地 12:00**——永在 7 天窗内（距真钟 36~60h）+
// 当天时刻固定，文件内全部分钟跨度（≤4h）不再可能跨午夜。
const _t0base = new Date(Date.now() - 2 * 24 * 3600 * 1000)
const T0 = new Date(_t0base.getFullYear(), _t0base.getMonth(), _t0base.getDate(), 12, 0, 0, 0).getTime()

const dyed = (id, dominant) =>
  makeNode({ id, text: `种子 ${id}`, kind: 'fact', weight: 0.5, changes: 'x', moodAt: { dominant, level: 0.9 } }, T0)

function rig(dirName) {
  const dir = mkdtempSync(join(tmpdir(), dirName))
  const bookDir = join(dir, 'book')
  mkdirSync(bookDir, { recursive: true })
  mkdirSync(join(dir, '.dsh-body'), { recursive: true })
  const book = createBook({ dataDir: bookDir, log: () => {}, dshHome: dir, bodyHome: join(dir, '.dsh-body'), rememberTag: 'dsh-remember', bodySourceTag: 'dsh-body' })
  const cfg = {
    sproutBodyEnabled: true,
    sproutBodyCooldownMinutes: 1,
    sproutBodyFeelCooldownMinutes: 30,
    sproutBodyMinLevel: 0.5,
    sproutBodyDailyCap: 20,
    sproutBodyDailyTotalCap: 50,
  }
  const moodFile = join(dir, '.dsh-body', 'mood-events.jsonl')
  const rows = () =>
    existsSync(moodFile)
      ? readFileSync(moodFile, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)).filter((r) => r.kind === 'sprout')
      : []
  return { dir, book, cfg, rows, moodFile }
}

const CALM = { dominant: 'calm', level: 0 }

test('feelTracker：连击 3 次（60 分钟内）→ 第 3 声不落地、强制静默 2 小时（批 B2 刀 a）', () => {
  const { dir, book, cfg, rows } = rig('book-streak-')
  try {
    sproutToBody(book, [dyed('r_w1', 'warm')], CALM, T0, cfg)
    assert.equal(rows().length, 1, '第 1 声（warm）落地')
    assert.equal(book.feelTracker.streak, 1, 'streak 记到 1')
    sproutToBody(book, [dyed('r_t1', 'tense')], CALM, T0 + 10 * MIN, cfg)
    assert.equal(rows().length, 2, '第 2 声（tense）落地')
    assert.equal(book.feelTracker.streak, 2, 'streak 记到 2')
    sproutToBody(book, [dyed('r_d1', 'down')], CALM, T0 + 20 * MIN, cfg)
    assert.equal(rows().length, 2, '第 3 次连击 → 不写（强制静默）')
    assert.equal(book.feelTracker.streak, 0, '触发后 streak 清零')
    assert.equal(book.feelTracker.silentUntil, T0 + 20 * MIN + 2 * 60 * MIN, 'silentUntil = 现在 + 2 小时')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('feelTracker：静默期全跳——换感觉换种子都闭嘴，过了 silentUntil 才重新开口（批 B2 刀 a）', () => {
  const { dir, book, cfg, rows } = rig('book-silent-')
  try {
    sproutToBody(book, [dyed('r_w1', 'warm')], CALM, T0, cfg)
    sproutToBody(book, [dyed('r_t1', 'tense')], CALM, T0 + 10 * MIN, cfg)
    sproutToBody(book, [dyed('r_d1', 'down')], CALM, T0 + 20 * MIN, cfg) // 触发静默
    assert.equal(rows().length, 2)
    sproutToBody(book, [dyed('r_l1', 'lonely')], CALM, T0 + 30 * MIN, cfg)
    sproutToBody(book, [dyed('r_r1', 'restless')], CALM, T0 + 40 * MIN, cfg)
    assert.equal(rows().length, 2, '静默期内换什么感觉都不写')
    sproutToBody(book, [dyed('r_p1', 'pleased')], CALM, T0 + 20 * MIN + 2 * 60 * MIN, cfg)
    assert.equal(rows().length, 3, '静默期过了 → 重新开口')
    assert.equal(book.feelTracker.streak, 1, '静默期后连击从头数（跨 60 分重置）')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('feelTracker：跨 60 分钟重置——上一声在 60 分之外，连击从头数（批 B2 刀 a）', () => {
  const { dir, book, cfg, rows } = rig('book-reset-')
  try {
    sproutToBody(book, [dyed('r_w1', 'warm')], CALM, T0, cfg)
    sproutToBody(book, [dyed('r_t1', 'tense')], CALM, T0 + 10 * MIN, cfg)
    assert.equal(book.feelTracker.streak, 2)
    // 第 3 次候选落在第 2 声的 60 分钟之外 → withinStreak false → streak 从 1 重数，不触发静默
    sproutToBody(book, [dyed('r_d1', 'down')], CALM, T0 + 10 * MIN + 61 * MIN, cfg)
    assert.equal(rows().length, 3, '跨 60 分 → 第 3 声照常落地')
    assert.equal(book.feelTracker.streak, 1, '连击重置为 1')
    assert.equal(book.feelTracker.silentUntil, 0, '没触发静默')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('全局日帽（C-amend ②）：合计到帽全门静默——帽在连击之前拦（批 B2 后帽的端到端钉）', () => {
  const { dir, book, cfg, rows } = rig('book-cap-')
  try {
    const cap3 = { ...cfg, sproutBodyDailyTotalCap: 3 } // 日帽下限被 clamp 在 3（既有口径）
    // 每声都跨 60 分钟 → 连击永不触发，帽才是拦人的那道
    sproutToBody(book, [dyed('r_w1', 'warm')], CALM, T0, cap3)
    sproutToBody(book, [dyed('r_t1', 'tense')], CALM, T0 + 61 * MIN, cap3)
    sproutToBody(book, [dyed('r_d1', 'down')], CALM, T0 + 122 * MIN, cap3)
    assert.equal(rows().length, 3, '3 声落地（每次跨 60 分，连击不触发）')
    sproutToBody(book, [dyed('r_l1', 'lonely')], CALM, T0 + 183 * MIN, cap3)
    sproutToBody(book, [dyed('r_r1', 'restless')], CALM, T0 + 244 * MIN, cap3)
    assert.equal(rows().length, 3, '全局日帽：到 3 声后全门静默')
    assert.equal(book.feelTracker.silentUntil, 0, '拦它的是日帽不是静默（无 silentUntil）')
    assert.equal(book.feelTracker.streak, 1, '最后一声的连击停在 1（没凑满 3）')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('feelTracker：写失败不涨连击（批 C6-N6）——mood 落不出去那声不算落地', () => {
  const { dir, book, cfg } = rig('book-wfail-')
  // 被堵成目录时 existsSync 仍为真，rig 的 rows() 会撞 EISDIR——用自己的安全行数
  const moodPath = join(dir, '.dsh-body', 'mood-events.jsonl')
  const countRows = () => {
    try {
      if (!existsSync(moodPath)) return 0
      if (!statSync(moodPath).isFile()) return 0 // 堵着 = 写不进去 = 0 行
      return readFileSync(moodPath, 'utf8').split('\n').filter((l) => l.trim()).length
    } catch { return 0 }
  }
  try {
    // 把 mood 目的地堵死：同名目录让 appendJsonLine 必败
    rmSync(moodPath, { force: true })
    mkdirSync(moodPath, { recursive: true })
    sproutToBody(book, [dyed('r_w1', 'warm')], CALM, T0, cfg)
    assert.equal(countRows(), 0, '写失败 → 一行都没有')
    assert.equal(book.feelTracker.streak, 0, '连击不涨（写失败不算落地）')
    assert.equal(book.feelTracker.silentUntil, 0, '不触发静默')
    assert.equal(book.feelTracker.at, 0, '同感冷却表不占')
    // 拆堵后同一拍重试：照常落地、连击从头数
    rmdirSync(moodPath)
    sproutToBody(book, [dyed('r_w1', 'warm')], CALM, T0 + 1000, cfg)
    assert.equal(countRows(), 1, '拆堵后落地')
    assert.equal(book.feelTracker.streak, 1, '连击从头数')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('feelTracker：静默期落盘，重启（新 Book）后依然静默（批 C6-N7）', () => {
  const { dir, book, cfg, rows } = rig('book-feelpersist-')
  try {
    sproutToBody(book, [dyed('r_w1', 'warm')], CALM, T0, cfg)
    sproutToBody(book, [dyed('r_t1', 'tense')], CALM, T0 + 10 * MIN, cfg)
    sproutToBody(book, [dyed('r_d1', 'down')], CALM, T0 + 20 * MIN, cfg) // 触发静默
    assert.equal(book.feelTracker.silentUntil, T0 + 20 * MIN + 2 * 60 * MIN, '静默已触发')
    // 重启：同 dataDir 新 Book，loadFeelTracker 回读
    const book2 = createBook({ dataDir: join(dir, 'book'), log: () => {}, dshHome: dir, bodyHome: join(dir, '.dsh-body'), rememberTag: 'dsh-remember', bodySourceTag: 'dsh-body' })
    loadFeelTracker(book2)
    assert.equal(book2.feelTracker.silentUntil, book.feelTracker.silentUntil, '静默期跨重启')
    assert.ok(book2.feelTracker.silentUntil > T0 + 60 * MIN, '仍在静默窗内')
    sproutToBody(book2, [dyed('r_p1', 'pleased')], CALM, T0 + 30 * MIN, cfg)
    assert.equal(rows().length, 2, '重启后静默期内照闭嘴')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('feelTracker+sproutTracker：追踪表落盘，重启后日帽与冷却延续（批 D6）', () => {
  const { dir, book, cfg, rows } = rig('book-trackerpersist-')
  try {
    sproutToBody(book, [dyed('r_w1', 'warm')], CALM, T0, cfg)
    assert.equal(book.sproutTracker.get('r_w1')?.count, 1, '本运行期追踪在')
    // 重启：同 dataDir 新 Book 回读——追踪表与累计口径都在
    const book2 = createBook({ dataDir: join(dir, 'book'), log: () => {}, dshHome: dir, bodyHome: join(dir, '.dsh-body'), rememberTag: 'dsh-remember', bodySourceTag: 'dsh-body' })
    loadFeelTracker(book2)
    assert.equal(book2.sproutTracker.get('r_w1')?.count, 1, '每种子冷却/日帽跨重启')
    assert.equal(book2.sproutAgg.total, 1, '累计口径跨重启')
    // 重启后再来一声同感觉：全局同感冷却还在 → 不重发
    sproutToBody(book2, [dyed('r_w2', 'warm')], CALM, T0 + 60 * 1000, cfg)
    assert.equal(rows().length, 1, `同感冷却跨重启压住（实际 ${rows().length} 声）`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ------------------------------------------------- 批 D7（2026-11-26）：情绪流常驻索引
const emoRow = (id, at, emotion = 'warm') =>
  JSON.stringify({ at, kind: 'event', id, source: 'intent', ref: id, key: `intent|${id}`, emotion, delta: 0.3, halfLife: 30, intensity: 1, text: `事件 ${id}` })

test('emotionIndex：启动整读 + 增量拉取不重不漏，截断 reset 重建（批 D7）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'book-emo-'))
  try {
    const bookDir = join(dir, 'book')
    mkdirSync(bookDir, { recursive: true })
    const emoFile = join(bookDir, 'emotion.jsonl')
    writeFileSync(emoFile, [emoRow('e1', T0), emoRow('e2', T0 + 1000), emoRow('e3', T0 + 2000)].join('\n') + '\n')
    const book = createBook({ dataDir: bookDir, log: () => {}, dshHome: dir, bodyHome: join(dir, '.dsh-body'), rememberTag: 'dsh-remember', bodySourceTag: 'dsh-body' })
    loadEmotionIndex(book)
    assert.equal(book.emotionRows.length, 3, '启动整读 3 行')
    // 增量：外部追加 2 行 → refresh 只拉新的
    appendFileSync(emoFile, emoRow('e4', T0 + 3000) + '\n' + emoRow('e5', T0 + 4000) + '\n')
    refreshEmotion(book)
    assert.equal(book.emotionRows.length, 5, '增量拉到 5 行')
    refreshEmotion(book)
    assert.equal(book.emotionRows.length, 5, '再 refresh 不重复（游标在尾）')
    // 截断：账被外力剪掉 → reset 从头重建
    writeFileSync(emoFile, [emoRow('e1', T0), emoRow('e2', T0 + 1000)].join('\n') + '\n')
    refreshEmotion(book)
    assert.equal(book.emotionRows.length, 2, '截断 → reset 重建（不重放不残留）')
    assert.equal(book.emotionRows[0].id, 'e1', '重建后首行正确')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ------------------------------------------------- R1 钉（2026-11-29 · F1 止血批）：游标推进语义与并发去重
// 注：半批失败的「部分成功部分失败」门（R1A-01 的精确区分态）黑盒注不进失败（append 目标同文件），
// 由「全败止步」钉 + reset 钉 + 代码评审合盖；模块级 mock 待 node>=20 兼容方案后再补（总账有记）。
const fastRow = (at, text) => JSON.stringify({ at, kind: 'meal', text, source: 'dsh-body' })
const fastRig = (tag) => {
  const dir = mkdtempSync(join(tmpdir(), tag))
  const bookDir = join(dir, 'book')
  mkdirSync(bookDir, { recursive: true })
  const book = createBook({ dataDir: bookDir, log: () => {}, dshHome: dir, bodyHome: join(dir, '.dsh-body'), rememberTag: 'dsh-remember', bodySourceTag: 'dsh-body' })
  const cfg = { enabled: true, fastEnabled: true, fastMaxEvents: 100 }
  return { dir, bookDir, book, cfg }
}
const cursorOf = (bookDir) => JSON.parse(readFileSync(join(bookDir, 'fast.cursor.json'), 'utf8'))

test('R1 钉（R1A-03）：源被裁旧重写（reset）后零新增 → 游标照样落盘钉到新文件尾（旧行为：永不落、每拍越界重读整本）', () => {
  const { dir, bookDir, book, cfg } = fastRig('book-curreset-')
  try {
    const srcFile = join(dir, 'body-events.jsonl')
    writeFileSync(srcFile, [fastRow(T0 + 1000, '吃了一口'), fastRow(T0 + 2000, '又添了饭')].join('\n') + '\n')
    assert.equal(pullFast(book, T0 + 3000, cfg, srcFile), 2, '首拍两行全抄')
    const size1 = statSync(srcFile).size
    assert.equal(cursorOf(bookDir).offset, size1, '首拍游标在尾')
    writeFileSync(srcFile, fastRow(T0 + 1000, '吃了一口') + '\n') // 裁旧重写：更短 → offset > size → reset；唯一一行已抄过 → 零新增
    const size2 = statSync(srcFile).size
    assert.ok(size2 < size1, '构造 reset 前提：新文件更短')
    assert.equal(pullFast(book, T0 + 4000, cfg, srcFile), 0, '零新增')
    assert.equal(cursorOf(bookDir).offset, size2, 'R1A-03：reset 零新增也要落游标')
    assert.equal(pullFast(book, T0 + 5000, cfg, srcFile), 0, '下一拍不再越界')
    assert.equal(cursorOf(bookDir).offset, size2, '游标稳定')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('R1 钉（R1A-01）：副本写不进去 → 本拍止步游标不越位；拆堵后重抄不丢行不重复', () => {
  const { dir, bookDir, book, cfg } = fastRig('book-curstall-')
  try {
    const srcFile = join(dir, 'body-events.jsonl')
    const copyFile = join(bookDir, 'fast.jsonl')
    writeFileSync(srcFile, fastRow(T0 + 1000, '吃了一口') + '\n')
    assert.equal(pullFast(book, T0 + 2000, cfg, srcFile), 1, '首拍正常抄')
    // 堵死副本：只读属性让 appendJsonLine 必败（EPERM）——内容保得住，堵的是「写」不是「有」
    chmodSync(copyFile, 0o444)
    appendFileSync(srcFile, fastRow(T0 + 3000, '又添了饭') + '\n')
    assert.equal(pullFast(book, T0 + 4000, cfg, srcFile), 0, '失败拍：added=0')
    const size1 = statSync(srcFile).size
    assert.ok(cursorOf(bookDir).offset < size1, '游标没有越过失败行')
    chmodSync(copyFile, 0o644) // 拆堵
    assert.equal(pullFast(book, T0 + 5000, cfg, srcFile), 1, '拆堵后补上第二行')
    const ids = readFileSync(copyFile, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l).id)
    assert.equal(ids.length, 2, '两行都在（首拍一行 + 重抄一行）——失败行没有被跳过丢失')
    assert.equal(new Set(ids).size, 2, 'id 不重复')
    assert.equal(cursorOf(bookDir).offset, statSync(srcFile).size, '游标最终钉到文件尾')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// R6 钉（R3A-002，2026-11-30）：失败拍的 copied 计数三口径统一为「累计实抄数」。
// 本钉盖可构造面（reset+全败拍：copied 照搬累计值，不归零不丢账；拆堵后补抄照常累计）；
// added>0 且失败的半批态与 R1A-01 的精确门同族黑盒注不进（见上方 :211 注），
// 补丁本体（pullFast :379 失败+reset 拍补 +added，与 pullIntent :477 同式）由 lead 落刀，代码评审合盖。
test('R6 钉（R3A-002）：reset+全败拍的游标 copied 照搬累计值；拆堵后补抄照常累计', () => {
  const { dir, bookDir, book, cfg } = fastRig('book-curcopy-')
  try {
    const srcFile = join(dir, 'body-events.jsonl')
    const copyFile = join(bookDir, 'fast.jsonl')
    writeFileSync(srcFile, [fastRow(T0 + 1000, '吃了一口'), fastRow(T0 + 2000, '又添了饭')].join('\n') + '\n')
    assert.equal(pullFast(book, T0 + 3000, cfg, srcFile), 2, '首拍两行全抄')
    assert.equal(cursorOf(bookDir).copied, 2, '成功拍：copied=2（累计实抄）')
    // reset + 全败：源裁旧重写（新文件必须真的更短 → reset 前提）+ 副本只读（新行 append 必败）。
    // 新行文本刻意比旧行短（1 字 vs 4 字），保证重写后总长 < size1，reset 才成立。
    const size1 = statSync(srcFile).size
    writeFileSync(srcFile, [fastRow(T0 + 1000, '吃了一口'), fastRow(T0 + 2000, '饿')].join('\n') + '\n')
    assert.ok(statSync(srcFile).size < size1, '构造 reset 前提：新文件更短')
    chmodSync(copyFile, 0o444)
    assert.equal(pullFast(book, T0 + 4000, cfg, srcFile), 0, '失败拍：added=0（首行已抄过去重，新行 append 必败）')
    const cur = cursorOf(bookDir)
    assert.equal(cur.offset, 0, 'reset+失败：游标归 0 重头重抄（R1A-01 语义）')
    assert.equal(cur.copied, 2, 'R3A-002：copied 照搬累计值——失败拍不归零不丢账（式 = (old||0)+added）')
    chmodSync(copyFile, 0o644) // 拆堵
    assert.equal(pullFast(book, T0 + 5000, cfg, srcFile), 1, '拆堵后重抄：失败那行补上')
    const cur2 = cursorOf(bookDir)
    assert.equal(cur2.offset, statSync(srcFile).size, '游标钉到新文件尾')
    assert.equal(cur2.copied, 3, 'copied 累计实抄（2 + 补抄 1）')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('R1 钉（R1A-02）：emotion.jsonl 同 id 双行（双实例残留）→ 整读去重，折算不再双计', () => {
  const dir = mkdtempSync(join(tmpdir(), 'book-emodup-'))
  try {
    const bookDir = join(dir, 'book')
    mkdirSync(bookDir, { recursive: true })
    const emoFile = join(bookDir, 'emotion.jsonl')
    writeFileSync(emoFile, [emoRow('e1', T0), emoRow('e1', T0 + 500), emoRow('e2', T0 + 1000)].join('\n') + '\n')
    const book = createBook({ dataDir: bookDir, log: () => {}, dshHome: dir, bodyHome: join(dir, '.dsh-body'), rememberTag: 'dsh-remember', bodySourceTag: 'dsh-body' })
    loadEmotionIndex(book)
    assert.equal(book.emotionRows.length, 2, '双行只算一份')
    assert.equal(book.emotionRows.filter((r) => r.id === 'e1').length, 1, 'e1 只留一行')
    assert.equal(book.emotionRowIds.size, 2, 'id 集合口径一致')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('R1 钉（R1A-13）：feel.json 读得动过一次后瞬间读不动 → sticky 沿用上一份好的，静默期不被清零', () => {
  const { dir, book, cfg } = rig('book-sticky-')
  try {
    sproutToBody(book, [dyed('r_w1', 'warm')], CALM, T0, cfg)
    sproutToBody(book, [dyed('r_t1', 'tense')], CALM, T0 + 10 * MIN, cfg)
    sproutToBody(book, [dyed('r_d1', 'down')], CALM, T0 + 20 * MIN, cfg) // 触发静默并落盘
    const good = book.feelTracker.silentUntil
    assert.ok(good > 0, '静默已触发')
    const book2 = createBook({ dataDir: join(dir, 'book'), log: () => {}, dshHome: dir, bodyHome: join(dir, '.dsh-body'), rememberTag: 'dsh-remember', bodySourceTag: 'dsh-body' })
    loadFeelTracker(book2)
    assert.equal(book2.feelTracker.silentUntil, good, '好读：新 Book 回读静默期')
    writeFileSync(join(dir, 'book', 'feel.json'), '{{{ 坏掉（瞬时读冲突/镜像半截的同款形状）', 'utf8')
    const book3 = createBook({ dataDir: join(dir, 'book'), log: () => {}, dshHome: dir, bodyHome: join(dir, '.dsh-body'), rememberTag: 'dsh-remember', bodySourceTag: 'dsh-body' })
    loadFeelTracker(book3)
    assert.equal(book3.feelTracker.silentUntil, good, 'R1A-13：坏读瞬间 sticky 保住静默期（非 sticky 会清零）')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('R2 钉（R1A-05）：pullFast 成功后 fastRaw 镜像同步追加，读取面不再依赖整读副本文件', () => {
  const { dir, bookDir, book, cfg } = fastRig('book-fastraw-')
  try {
    const srcFile = join(dir, 'body-events.jsonl')
    writeFileSync(srcFile, [fastRow(T0 + 1000, '吃了一口'), fastRow(T0 + 2000, '又添了饭')].join('\n') + '\n')
    assert.equal(pullFast(book, T0 + 3000, cfg, srcFile), 2)
    assert.equal(book.fastRaw.length, 2, '镜像两条裸行')
    assert.equal(book.fastRaw[0].text, '吃了一口', '裸行与副本文件同构（未归一化，读取面现场归一）')
    // 副本文件消失：镜像仍在——读取面改吃内存，不再每拍整读文件（IO 收口的证据）
    rmSync(join(bookDir, 'fast.jsonl'), { force: true })
    assert.equal(book.fastRaw.length, 2, '镜像不随副本文件消失（内存口径）')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('R5 钉（批 P②-B 裁定）：makeNode 透传 src.origin——重启加载（normNode→makeNode）不再洗掉来源归属', () => {
  const n = makeNode({ text: '私聊轮写下的条', origin: 'companion' }, T0)
  assert.equal(n.origin, 'companion', '写入路径透传')
  const n2 = normNode({ ...n, id: 'r_x' }, T0)
  assert.equal(n2.origin, 'companion', '加载路径（normNode→makeNode）不洗字段——重启后 saveNodes 不再抹掉')
  const n3 = makeNode({ text: '没有 origin 的旧行' }, T0)
  assert.equal(n3.origin, undefined, '旧行/未打标 = 无字段 = 缺省 self 语义（JSON 落盘即无字段，旧行字节级不动）')
  const n4 = makeNode({ text: '伪造 origin', origin: 'hacker' }, T0)
  assert.equal(n4.origin, undefined, '四档白名单外的值不透传')
})

test('R3 钉（R3A-001）：pullIntent 的 intentRaw 镜像存归一化事件（非桥裸行）——读取面再归一不再变形', () => {
  const { dir, book, cfg } = fastRig('book-intentraw-')
  try {
    const srcFile = join(dir, 'messages-group-222222222.jsonl')
    // 桥分册的行形状 = 桥自己的记录格式（README:83 同款），不是 OneBot 原始事件
    writeFileSync(srcFile, JSON.stringify({
      at: T0, chatType: 'group', groupId: '222222222', userId: '20002',
      nickname: '群友甲', text: '帮我记一件事', mid: 'm1', atMe: true,
    }) + '\n')
    const intentCfg = { enabled: true, intentEnabled: true, intentMaxEvents: 100 }
    assert.equal(pullIntent(book, T0 + 1000, intentCfg, [srcFile], () => 'qq-bridge'), 1, '抄到一条')
    const row = book.intentRaw[0]
    assert.ok(row && typeof row.id === 'string' && row.id.startsWith('i_'), '镜像存的是归一化事件（有 i_ id），不是桥裸行')
    assert.ok(Number.isFinite(Number(row.intensity)), '强度字段在（桥裸行没有它——R3A-001 的病形：再归一得 kind=other/强度 0，情绪流饿死）')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})