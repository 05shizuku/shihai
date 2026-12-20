import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULTS } from '../index.js'

test('DEFAULTS：出厂默认值（音色是默认值不锁死——「音色各家自己调」）', () => {
  assert.equal(DEFAULTS.port, 50500)
  assert.equal(DEFAULTS.quietStart, '23:00')
  assert.equal(DEFAULTS.quietEnd, '08:00')
  assert.equal(DEFAULTS.volume, 50)
  assert.equal(DEFAULTS.voice, 'zh-CN-XiaoyiNeural')
  assert.equal(DEFAULTS.rate, '-8%')
  assert.equal(DEFAULTS.pitch, '+0Hz')
  assert.equal(DEFAULTS.ledgerFile, undefined, '不存在的键不混入（形状钉）')
})
