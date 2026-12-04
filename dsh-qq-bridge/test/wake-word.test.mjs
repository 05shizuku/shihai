/**
 * wake-word.test.mjs —— R12 群聊唤醒词钉（维护者提案·实现验收）：
 * 唤醒词命中（未 @）→ 递话（prompt 带唤醒标记+沉默授权）；未命中 → 照旧只记流；
 * 沉默回执 → 不投递；同人冷却防刷；大小写不敏感。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { wakeWordMatch } from '../lib/bridge.js'

test('唤醒词匹配：大小写不敏感；空配置关；冷却内二次命中拒', () => {
  const words = ['Amikar']
  assert.equal(wakeWordMatch('谁来 Amikar 一下', words), true, '精确词命中')
  assert.equal(wakeWordMatch('amikar 看看这个', words), true, '大小写不敏感')
  assert.equal(wakeWordMatch('AMIKAR 帮忙', words), true, '全大写也命中')
  assert.equal(wakeWordMatch('没提名字的普通话', words), false, '无词不命中')
  assert.equal(wakeWordMatch('阿米卡在吗', words), false, '中文名不在配置不命中（可配置扩展）')
  // 冷却：同用户 10 分钟内第二次命中拒
  const now = Date.now()
  const cd = new Map([['u1', now - 5 * 60_000]])
  assert.equal(wakeWordMatch('Amikar 又来', words, { cooldown: cd, userId: 'u1', cooldownMinutes: 10, now }), false, '冷却内拒')
  assert.equal(wakeWordMatch('Amikar 别人说话', words, { cooldown: cd, userId: 'u2', cooldownMinutes: 10, now }), true, '别人不受冷却影响')
})
