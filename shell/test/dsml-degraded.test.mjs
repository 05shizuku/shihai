/**
 * dsml-degraded.test.mjs —— DSML 退化形态钉（08:35 泄漏实弹样本入约）。
 * 泄漏形态：关键字塞进标记内部 + 断行 + 掺装饰管道——旧解析器结构假设没接住，原始标记漏进同伴回复。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseDsmlToolCalls, stripDsml } from '../lib/dsml.mjs'

// 08:35 实弹泄漏原文（逐字）
const LEAKED = '< | | DSML | | calls>\n< | | DSML | | invoke\nname="look">\n</ | | DSML | | invoke>\n</ | | DSML | | calls>'

test('退化形态①：关键字在标记内部+断行——解析出 look 调用', () => {
  const calls = parseDsmlToolCalls(LEAKED)
  assert.ok(calls, '解析出了调用')
  assert.equal(calls[0].name, 'look', `工具名=look（实际 ${calls[0]?.name}）`)
})

test('退化形态②：strip 后同伴可见文本零 DSML 痕迹', () => {
  const withText = '好的我去看看屏幕。\n' + LEAKED + '\n马上回来。'
  const stripped = stripDsml(withText)
  assert.ok(!stripped.includes('DSML'), `剥后还有 DSML 痕迹: ${stripped.slice(0, 100)}`)
  assert.ok(stripped.includes('好的我去看看屏幕'), '正文保留')
  assert.ok(stripped.includes('马上回来'), '正文保留（后段）')
})

test('纯标记块 strip 后为空（不吐空壳行）', () => {
  const stripped = stripDsml(LEAKED)
  assert.equal(stripped, '')
})

test('规范形态回归：老样本不因归一化改动而破', () => {
  const canonical = '<|DSML|> invoke name="act">para</|DSML|> parameter name="action">click</|DSML|> parameter></|DSML|> invoke>'
  const calls = parseDsmlToolCalls(canonical)
  assert.ok(calls, '规范形态解析出调用')
  assert.equal(calls[0].name, 'act')
})

test('普通文字里的 DSML 字样不被误剥（她可能正经讨论解析器）', () => {
  const s = 'DSML 解析器的宽容形状值得记录。'
  assert.equal(stripDsml(s), s)
})
