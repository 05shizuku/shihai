/**
 * memory-boolean-r13e.test.mjs —— R13-E4 钉（2026-12-13，工程审查包 A8）：
 * makeNode 的 private/sealed 布尔归一——`Boolean("false") === true` 旧病根治：
 * 显式认 boolean/0/1/'true'/'false'；其余形状保守档（true = 宁可多藏不可错放，
 * 与深观层「写下那一刻定死」语义一致）。真账 541 private / 18 sealed 全部规整，
 * 本钉是防御层契约（未来脏数据进账不失真）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { makeNode } from '../../core/memory.js'

const node = (over = {}) => makeNode({ text: '测试条', kind: 'fact', ...over })

test('R13-E4：字符串 "false" 不再被解释为 true（A8 主病灶）', () => {
  assert.equal(node({ private: 'false' }).private, false)
  assert.equal(node({ sealed: 'false' }).sealed, false)
  assert.equal(node({ private: 'true' }).private, true)
  assert.equal(node({ sealed: 'true' }).sealed, true)
})

test('R13-E4：规整值零变化（boolean / 0/1 迁移形态 / undefined 缺省）', () => {
  assert.equal(node({ private: true }).private, true)
  assert.equal(node({ private: false }).private, false)
  assert.equal(node({ private: 1 }).private, true)
  assert.equal(node({ private: 0 }).private, false)
  assert.equal(node({ sealed: 1 }).sealed, true)
  assert.equal(node({ sealed: 0 }).sealed, false)
  assert.equal(node({}).private, false, '缺省 = 未深观（正常路径零行为变化）')
  assert.equal(node({}).sealed, false)
})

test('R13-E4：未知形状保守隔离（"0"/"no"/[]/{} → 藏，宁可多藏不可错放）；null 同缺省', () => {
  for (const dirty of ['0', 'no', 'yes', [], {}]) {
    assert.equal(node({ private: dirty }).private, true, `private 脏形状 ${JSON.stringify(dirty)} → 保守隔离`)
    assert.equal(node({ sealed: dirty }).sealed, true, `sealed 脏形状 ${JSON.stringify(dirty)} → 保守封存`)
  }
  assert.equal(node({ private: null }).private, false, 'null = 字段缺省（序列化产物），同 undefined')
})

test('R13-E4：与深观层隐私语义联动——脏形状条不进公开受众注入（privacy 家族契约不破）', () => {
  // 脏 private 条按 true 隔离 = 普通注入/recall 不可见——与 privacy.test 的端到端口径同向
  const dirtyNode = node({ private: 'weird' })
  assert.equal(dirtyNode.private, true)
})
