/**
 * shell/test/estimate.test.mjs —— 万卷口径双源钉 + 水位闸（R6 批 A，§0.10）。
 * 双源钉：抽万卷真身 src/tokenizer.mjs 源文本关键行，断言本壳副本逐字同常数（两仓经 junction
 * 同机在位；仓缺席时该钉 SKIP 并出声——不假装比对过）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { estimateTok, estimateTurn, waterRatio, shouldCompress, UNKNOWN_WINDOW, UNKNOWN_OUTPUT } from '../estimate.mjs'

const WANJUAN_PATHS = [
  'E:\\大肥鱼\\wanjuan\\src\\tokenizer.mjs', // junction 真身
]

function wanjuanSource() {
  for (const p of WANJUAN_PATHS) {
    if (existsSync(p)) return readFileSync(p, 'utf8')
  }
  return null
}

test('双源钉：万卷 tokenizer 常数在本壳副本逐字在场（CJK 1.2 / 其他 0.25 / 谚文 2.0 / charCodeAt）', () => {
  const src = wanjuanSource()
  const mine = readFileSync(new URL('../estimate.mjs', import.meta.url), 'utf8')
  if (!src) {
    console.log('SKIP（出声）：万卷真身不在本机——双源钉退化为自检，不假装比对过')
    assert.ok(mine.includes('weighted += 1.2'))
    return
  }
  // 从万卷源抽出的关键判定行，逐字在壳副本里（改口径要两边一起改——双源钉盯）。
  const keys = [
    '(code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf) ||',
    '(code >= 0x3000 && code <= 0x303f) || (code >= 0xff00 && code <= 0xffef)) weighted += 1.2',
    'code >= 0x3040 && code <= 0x30ff) weighted += 1.2',
    'code >= 0xac00 && code <= 0xd7af) weighted += 2.0',
    'Math.max(1, Math.ceil(weighted + other * 0.25))',
    // 万卷 v0.7.7 E1-P2-2 起图片计费挪进主估算（递归 countImages + 主式 images * 1100）
    'countImages(blocks, depth = 0) {',
    'if (depth > 8) return 0;',
    'images = Array.isArray(content) ? countImages(content) : 0;',
    'Math.max(1, _estimateString(text) + images * 1100);',
  ]
  for (const k of keys) {
    assert.ok(src.includes(k), `万卷源含：${k}`)
    assert.ok(mine.includes(k), `壳副本逐字含：${k}`)
  }
  // 行为同源：同一输入两边同值（抽查混排与谚文）
  const wTok = new Function(`${src.replace(/export function/g, 'function')}; return { _estimateString }`)()._estimateString
  for (const s of ['你好世界', 'hello world', '한국어 텍스트', '混合 mixed 123', '（全角标点）']) {
    assert.equal(estimateTok(s), wTok(s), `同源同值：${s}`)
  }
})

test('estimateTok：CJK/ASCII/块数组/最小非零（v0.7.7 P1-2 抽取语义在场）', () => {
  assert.equal(estimateTok('你好世界'), 5) // 4×1.2=4.8 → 5
  assert.equal(estimateTok('hello world'), 3) // 11×0.25=2.75 → 3
  assert.equal(estimateTok(''), 1, '空串 = 最小非零 1')
  assert.equal(estimateTok(null), 1)
  const blocks = [{ type: 'text', text: '你好' }, { type: 'tool-call', name: 'remember', arguments: { text: 'abc' } }]
  assert.ok(estimateTok(blocks) > 3, '块数组 = text + tool-call name+arguments')
  assert.ok(estimateTok([{ type: 'image' }]) >= 1100, 'image 块按 1100/张')
})

test('水位闸：≥0.8 压缩先行；窗口非法回落 UNKNOWN（万卷 UNKNOWN_WINDOW/OUTPUT 同源）', () => {
  assert.equal(UNKNOWN_WINDOW, 128_000)
  assert.equal(UNKNOWN_OUTPUT, 8_192)
  const { ratio } = waterRatio(100_000, 128_000, 8_192)
  assert.ok(Math.abs(ratio - 100_000 / 119_808) < 1e-9)
  assert.equal(shouldCompress(100_000, 128_000, 8_192, 0.8).compress, true, '83.5% ≥ 80% → 压')
  assert.equal(shouldCompress(96_000, 128_000, 8_192, 0.8).compress, true, '80.1% ≥ 80% → 压')
  assert.equal(shouldCompress(90_000, 128_000, 8_192, 0.8).compress, false, '75.1% < 80% → 不压')
  assert.ok(waterRatio(5, 0, 0).ratio < 0.01, '窗口非法 → 回落 UNKNOWN_WINDOW/OUTPUT（万卷同源）')
  const bad = waterRatio(100, 50, 60)
  assert.equal(bad.ratio, 1, '窗口 ≤ 输出预留 = 满水位')
  assert.match(bad.note, /配置有病/)
  assert.ok(estimateTurn({ system: '你是', messages: [{ role: 'user', content: '在吗' }], tools: [] }) >= 2)
})

test('确定性钉：同输入两次估算逐字同（无随机无时钟）', () => {
  const input = { system: '系统段', messages: [{ role: 'user', content: '话' }, { role: 'assistant', content: '答' }], tools: [{ name: 'remember', description: '记', parameters: {} }] }
  assert.equal(estimateTurn(input), estimateTurn(input))
})

test('R11 批 F：图片入上下文按 1100 tok/张计入水位（维护者「一两张可以」——预算跟图片走）', () => {
  const base = estimateTurn({ system: 's', messages: [{ role: 'user', content: '早' }, { role: 'user', content: '早' }] })
  const withImg = estimateTurn({ system: 's', messages: [{ role: 'user', content: '早', image: { media_type: 'image/jpeg', base64: 'x' } }, { role: 'user', content: '早' }] })
  assert.equal(withImg - base, 1100, `带图消息比纯文本多 1100（实测 ${withImg - base}）`)
  const two = estimateTurn({ system: 's', messages: [
    { role: 'user', content: '早', image: { media_type: 'image/jpeg', base64: 'x' } },
    { role: 'user', content: '早', image: { media_type: 'image/jpeg', base64: 'y' } },
  ] })
  assert.equal(two - base, 2200, '两张按 2200 计')
})
