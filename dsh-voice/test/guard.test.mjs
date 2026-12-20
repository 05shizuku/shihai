import test from 'node:test'
import assert from 'node:assert/strict'
import { hhmmToMin, quietNow } from '../lib/guard.js'

test('hhmmToMin：合法与坏形', () => {
  assert.equal(hhmmToMin('23:00'), 23 * 60)
  assert.equal(hhmmToMin('08:00'), 8 * 60)
  assert.equal(hhmmToMin('0:00'), 0)
  assert.equal(hhmmToMin('24:00'), null, '越界')
  assert.equal(hhmmToMin('abc'), null)
  assert.equal(hhmmToMin(''), null)
  assert.equal(hhmmToMin(null), null)
})

test('quietNow：同日窗口（start<end）', () => {
  const cfg = { quietStart: '02:00', quietEnd: '08:00' }
  assert.equal(quietNow(3 * 60, cfg), true, '凌晨 3 点安静')
  assert.equal(quietNow(9 * 60, cfg), false, '上午 9 点不安静')
  assert.equal(quietNow(1 * 60, cfg), false)
  assert.equal(quietNow(8 * 60, cfg), false, 'end 时刻=恢复（左闭右开）')
})

test('quietNow：跨午夜窗口（默认 23:00→08:00）', () => {
  const cfg = { quietStart: '23:00', quietEnd: '08:00' }
  assert.equal(quietNow(23 * 60 + 30, cfg), true, '23:30 安静')
  assert.equal(quietNow(3 * 60, cfg), true, '凌晨 3 点安静')
  assert.equal(quietNow(7 * 60 + 59, cfg), true, '7:59 还安静')
  assert.equal(quietNow(8 * 60, cfg), false, '8:00 起可以出声')
  assert.equal(quietNow(12 * 60, cfg), false, '中午不安静')
  assert.equal(quietNow(22 * 60 + 59, cfg), false, '22:59 还能说话')
})

test('quietNow：start=end=全天不安静；坏形=保守静音', () => {
  assert.equal(quietNow(12 * 60, { quietStart: '08:00', quietEnd: '08:00' }), false)
  assert.equal(quietNow(12 * 60, { quietStart: 'abc', quietEnd: '08:00' }), true, '坏形保守静音')
  assert.equal(quietNow(NaN, {}), true, 'NaN 保守静音')
})
