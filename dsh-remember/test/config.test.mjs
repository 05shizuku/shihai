import test from 'node:test'
import assert from 'node:assert/strict'

import { EDITABLE, applyConfigPatch, describePatch } from '../lib/config.js'

test('roots 全角分隔符也认（批 D3）：输入法逗号不再把两条隔离路径并成一条假的', () => {
  const patch = (p) => applyConfigPatch({ overrides: {}, effective: {}, patch: p })
  const r = patch({ denyRoots: 'E:\\a\\b，E:\\c\\d' })
  assert.deepEqual(r.overrides.denyRoots, ['E:\\a\\b', 'E:\\c\\d'], `全角逗号拆成两条（实际 ${JSON.stringify(r.overrides.denyRoots)}）`)
  const r2 = patch({ allowRoots: 'E:\\x；E:\\y' })
  assert.deepEqual(r2.overrides.allowRoots, ['E:\\x', 'E:\\y'], '全角分号同款')
})

test('七期·走神接主动层配置：6 键进白名单；分量/日帽区间；文本键；空值回默认', () => {
  const patch = (p) => applyConfigPatch({ overrides: {}, effective: {}, patch: p })
  assert.equal(EDITABLE.wanderShareEnabled, 'boolean')
  assert.equal(EDITABLE.wanderShareMinWeight, 'number')
  assert.equal(EDITABLE.wanderShareDailyCap, 'number')
  assert.equal(EDITABLE.wanderShareSessionId, 'text')
  assert.equal(EDITABLE.wanderShareCwd, 'text')
  assert.equal(EDITABLE.wanderShareQueueFile, 'text')
  assert.equal(EDITABLE.sleepReplayRecolorEnabled, 'boolean')
  assert.equal(EDITABLE.sleepReplayRecolorMinWeight, 'number')
  assert.equal(EDITABLE.sleepReplayRecolorMax, 'number')
  assert.equal(patch({ wanderShareEnabled: true }).overrides.wanderShareEnabled, true)
  assert.equal(patch({ wanderShareMinWeight: 0.45 }).overrides.wanderShareMinWeight, 0.45, '小数门槛原样收')
  assert.ok(patch({ wanderShareMinWeight: 0.2 }).rejected.some((x) => x.key === 'wanderShareMinWeight'), '低于 0.25 拒')
  assert.ok(patch({ wanderShareMinWeight: 1.1 }).rejected.some((x) => x.key === 'wanderShareMinWeight'), '高于 1 拒')
  assert.equal(patch({ wanderShareDailyCap: 1 }).overrides.wanderShareDailyCap, 1)
  assert.ok(patch({ wanderShareDailyCap: 0 }).rejected.some((x) => x.key === 'wanderShareDailyCap'), '低于 1 拒')
  assert.ok(patch({ wanderShareDailyCap: 6 }).rejected.some((x) => x.key === 'wanderShareDailyCap'), '高于 5 拒')
  assert.equal(patch({ wanderShareSessionId: '  sess-1  ' }).overrides.wanderShareSessionId, 'sess-1')
  assert.equal(patch({ wanderShareCwd: 'E:\\工作区' }).overrides.wanderShareCwd, 'E:\\工作区')
  const clear = applyConfigPatch({ overrides: { wanderShareSessionId: 'sess-1' }, effective: {}, patch: { wanderShareSessionId: '' } })
  assert.ok(!('wanderShareSessionId' in clear.overrides), '空值回默认')
})

test('sproutBody 同感冷却/全局日帽：inRange 边界（定案 C-amend，2026-11-19）', () => {
  const patch = (p) => applyConfigPatch({ overrides: {}, effective: {}, patch: p })
  assert.equal(patch({ sproutBodyFeelCooldownMinutes: 30 }).overrides.sproutBodyFeelCooldownMinutes, 30)
  assert.equal(patch({ sproutBodyFeelCooldownMinutes: 720 }).overrides.sproutBodyFeelCooldownMinutes, 720)
  assert.ok(patch({ sproutBodyFeelCooldownMinutes: 10 }).rejected.some((x) => x.key === 'sproutBodyFeelCooldownMinutes'), '低于 30 拒')
  assert.ok(patch({ sproutBodyFeelCooldownMinutes: 1000 }).rejected.some((x) => x.key === 'sproutBodyFeelCooldownMinutes'), '高于 720 拒')
  assert.equal(patch({ sproutBodyDailyTotalCap: 3 }).overrides.sproutBodyDailyTotalCap, 3)
  assert.equal(patch({ sproutBodyDailyTotalCap: 50 }).overrides.sproutBodyDailyTotalCap, 50)
  assert.ok(patch({ sproutBodyDailyTotalCap: 2 }).rejected.some((x) => x.key === 'sproutBodyDailyTotalCap'), '低于 3 拒')
  assert.ok(patch({ sproutBodyDailyTotalCap: 51 }).rejected.some((x) => x.key === 'sproutBodyDailyTotalCap'), '高于 50 拒')
  assert.equal(Object.keys(EDITABLE).length, 108, 'EDITABLE 全集 108 键（2026-12-27 十期 +刺痛剥离 3 键 +长大后再读 3 键＝108；2026-12-26 九期 +重染色 3 键＝102；七期 +走神接主动层 6 键；六期 +睡眠重放 6 键＝93；五期 +执念/憧憬/走神 13 键；+knowledge 四键；R6 顺延 R1A-06：+bodyDir；器官①②③：+audit/evolution/probe 的 Enabled/Schedule；R14-S1：+sqliteMirror；WP3：+personEnabled/personWindowMinutes；G1：+anticipateEnabled；三期 A：+continuityEnabled/continuityWriteMinutes）')
})

// R6 钉（R1A-06，2026-11-30）：bodyDir（身体家目录）进白名单 —— text 型、trim、超长截断、
// 空值回默认（与 companionName 同款口径）；smoke-client 的 EDITABLE 1:1 对表钉自动跟上。
test('R6（R1A-06）：bodyDir 收字符串、trim、截 260、空值回默认', () => {
  const patch = (p) => applyConfigPatch({ overrides: {}, effective: {}, patch: p })
  assert.equal(EDITABLE.bodyDir, 'text', '白名单里是 text 型')
  const r = patch({ bodyDir: '  custom-body  ' })
  assert.equal(r.ok, true)
  assert.equal(r.overrides.bodyDir, 'custom-body', 'trim 后收')
  const long = patch({ bodyDir: 'x'.repeat(300) })
  assert.equal(long.ok, true)
  assert.equal(long.overrides.bodyDir.length, 260, '超长截到 260')
  const clear = applyConfigPatch({ overrides: { bodyDir: 'custom-body' }, effective: { bodyDir: 'custom-body' }, patch: { bodyDir: '' } })
  assert.equal(clear.ok, true)
  assert.ok(!('bodyDir' in clear.overrides), '空值 = 回默认（覆盖删掉）')
})

// companionName（2026-11-29）：同伴的名字是配置数据不是常量——星图中心那颗是谁随部署而异。
test('companionName 收字符串、截到 260、空值回默认', () => {
  const patch = (p) => applyConfigPatch({ overrides: {}, effective: {}, patch: p })
  assert.equal(EDITABLE.companionName, 'text', '白名单里是 text 型')
  const r = patch({ companionName: '  阿雾  ' })
  assert.equal(r.ok, true)
  assert.equal(r.overrides.companionName, '阿雾', 'trim 后收')
  const long = patch({ companionName: 'x'.repeat(300) })
  assert.equal(long.ok, true)
  assert.equal(long.overrides.companionName.length, 260, '超长截到 260')
  const clear = applyConfigPatch({ overrides: { companionName: '阿雾' }, effective: { companionName: '阿雾' }, patch: { companionName: '' } })
  assert.equal(clear.ok, true)
  assert.ok(!('companionName' in clear.overrides), '空值 = 回默认（覆盖删掉）')
})

// 回归钉（2026-11-28 审核）：inRange 曾对所有数值键一律 Math.round——
// sproutBodyMinLevel（0.1–1）是唯一的小数区间键，设 0.5 被取成 1、设 0.3 被
// 当越界拒掉，设置页这个键等于废了。修复后：小数区间键原样收，整数键照旧取整。
test('小数区间键不取整：sproutBodyMinLevel 收 0.5、拒出界；整数键照旧取整（2026-11-28 回归钉）', () => {
  const patch = (p) => applyConfigPatch({ overrides: {}, effective: {}, patch: p })
  assert.equal(patch({ sproutBodyMinLevel: 0.5 }).overrides.sproutBodyMinLevel, 0.5, '0.5 原样收（曾变 1）')
  assert.equal(patch({ sproutBodyMinLevel: 0.3 }).overrides.sproutBodyMinLevel, 0.3, '0.3 原样收（曾被拒）')
  assert.equal(patch({ sproutBodyMinLevel: '0.7' }).overrides.sproutBodyMinLevel, 0.7, '数字字符串也收')
  assert.ok(patch({ sproutBodyMinLevel: 0.05 }).rejected.some((x) => x.key === 'sproutBodyMinLevel'), '低于 0.1 拒')
  assert.ok(patch({ sproutBodyMinLevel: 1.5 }).rejected.some((x) => x.key === 'sproutBodyMinLevel'), '高于 1 拒')
  assert.equal(patch({ injectLimit: 3.6 }).overrides.injectLimit, 4, '整数键照旧取整（行为不变）')
})

const effective = { enabled: true, injectLimit: 3, openLimit: 2, maxChars: 900, targetRoot: '', allowRoots: [] }

test('认识的键才收，不认识的当场拒并说为什么', () => {
  const r = applyConfigPatch({ overrides: {}, effective, patch: { injectLimit: 5, 我乱写的: 1 } })
  assert.equal(r.ok, true)
  assert.deepEqual(r.accepted, [{ key: 'injectLimit', value: 5 }])
  assert.equal(r.rejected.length, 1)
  assert.equal(r.rejected[0].key, '我乱写的')
  assert.ok(r.rejected[0].why)
})

test('给空就是回到默认（把覆盖删掉，不是写个空值进去）', () => {
  const r = applyConfigPatch({ overrides: { injectLimit: 5, maxChars: 500 }, effective, patch: { injectLimit: '' } })
  assert.equal(r.ok, true)
  assert.deepEqual(r.overrides, { maxChars: 500 })
  assert.deepEqual(r.accepted, [{ key: 'injectLimit', value: null, note: '回到默认' }])
})

test('数字越界要拒，布尔要认字符串', () => {
  const bad = applyConfigPatch({ overrides: {}, effective, patch: { injectLimit: 99 } })
  assert.equal(bad.ok, false)
  assert.equal(bad.rejected[0].key, 'injectLimit')
  const bad2 = applyConfigPatch({ overrides: {}, effective, patch: { maxChars: 10 } })
  assert.equal(bad2.ok, false)
  const tri = applyConfigPatch({ overrides: {}, effective, patch: { debug: 'true' } })
  assert.equal(tri.ok, true)
  assert.equal(tri.overrides.debug, true)
  const notBool = applyConfigPatch({ overrides: {}, effective, patch: { debug: '也许' } })
  assert.equal(notBool.ok, false)
})

test('allowRoots 收字符串也收数组，去掉空的', () => {
  const a = applyConfigPatch({ overrides: {}, effective, patch: { allowRoots: 'E:\\a\n\n  E:\\b  ' } })
  assert.equal(a.ok, true)
  assert.deepEqual(a.overrides.allowRoots, ['E:\\a', 'E:\\b'])
  const b = applyConfigPatch({ overrides: {}, effective, patch: { allowRoots: ['E:\\c', '  ', 7] } })
  assert.deepEqual(b.overrides.allowRoots, ['E:\\c', '7'])
})

test('一层层叠：覆盖层是深拷贝，不改入参', () => {
  const overrides = { injectLimit: 4 }
  const r = applyConfigPatch({ overrides, effective, patch: { maxChars: 1200 } })
  assert.deepEqual(overrides, { injectLimit: 4 }, '入参不该被改')
  assert.deepEqual(r.overrides, { injectLimit: 4, maxChars: 1200 })
  assert.equal(r.effective.maxChars, 1200)
  assert.equal(r.effective.enabled, true, '没提到的键保持生效值')
})

test('一条都没收下就是 ok:false', () => {
  const r = applyConfigPatch({ overrides: {}, effective, patch: { 乱写: 1 } })
  assert.equal(r.ok, false)
  assert.equal(describePatch(r.accepted), '（什么都没改）')
})

test('分量不在可改名单里 —— 面板上不许替我拨', () => {
  assert.equal(EDITABLE.weight, undefined)
  assert.equal(EDITABLE.nodeWeight, undefined)
  const r = applyConfigPatch({ overrides: {}, effective, patch: { weight: 0.1 } })
  assert.equal(r.ok, false)
  assert.equal(r.rejected[0].why, '这个键不让改')
})

test('自我层那三个键能改，边界照样拦', () => {
  assert.equal(EDITABLE.selfEnabled, 'boolean')
  assert.equal(EDITABLE.selfSectionOrder, 'number')
  assert.equal(EDITABLE.selfMaxChars, 'number')
  const ok = applyConfigPatch({ overrides: {}, effective, patch: { selfEnabled: false, selfSectionOrder: 8700, selfMaxChars: 600 } })
  assert.equal(ok.ok, true)
  assert.equal(ok.overrides.selfEnabled, false)
  assert.equal(ok.overrides.selfSectionOrder, 8700)
  const tooBig = applyConfigPatch({ overrides: {}, effective, patch: { selfMaxChars: 5000 } })
  assert.equal(tooBig.ok, false)
  assert.equal(tooBig.rejected[0].key, 'selfMaxChars')
  const tooSmall = applyConfigPatch({ overrides: {}, effective, patch: { selfSectionOrder: 5 } })
  assert.equal(tooSmall.ok, false)
  // 自我条的分量仍然不在这里改
  assert.equal(EDITABLE.selfWeight, undefined)
})

test('习惯那四个键能改，边界照样拦', () => {
  assert.equal(EDITABLE.habitEnabled, 'boolean')
  assert.equal(EDITABLE.habitSectionOrder, 'number')
  assert.equal(EDITABLE.habitMaxChars, 'number')
  assert.equal(EDITABLE.habitLimit, 'number')
  const ok = applyConfigPatch({ overrides: {}, effective, patch: { habitEnabled: false, habitSectionOrder: 8690, habitMaxChars: 500, habitLimit: 5 } })
  assert.equal(ok.ok, true)
  assert.equal(ok.overrides.habitEnabled, false)
  assert.equal(ok.overrides.habitLimit, 5)
  const tooMany = applyConfigPatch({ overrides: {}, effective, patch: { habitLimit: 99 } })
  assert.equal(tooMany.ok, false)
  assert.equal(tooMany.rejected[0].key, 'habitLimit')
  const tooLong = applyConfigPatch({ overrides: {}, effective, patch: { habitMaxChars: 5000 } })
  assert.equal(tooLong.ok, false)
  assert.equal(tooLong.rejected[0].key, 'habitMaxChars')
  const tooEarly = applyConfigPatch({ overrides: {}, effective, patch: { habitSectionOrder: 5 } })
  assert.equal(tooEarly.ok, false)
  assert.equal(tooEarly.rejected[0].key, 'habitSectionOrder')
})

test('好奇那四个键能改，边界照样拦', () => {
  assert.equal(EDITABLE.curiosityEnabled, 'boolean')
  assert.equal(EDITABLE.curiositySectionOrder, 'number')
  assert.equal(EDITABLE.curiosityMaxChars, 'number')
  assert.equal(EDITABLE.curiosityLimit, 'number')
  const ok = applyConfigPatch({ overrides: {}, effective, patch: { curiosityEnabled: false, curiositySectionOrder: 8670, curiosityMaxChars: 400, curiosityLimit: 5 } })
  assert.equal(ok.ok, true)
  assert.equal(ok.overrides.curiosityEnabled, false)
  assert.equal(ok.overrides.curiosityLimit, 5)
  const tooMany = applyConfigPatch({ overrides: {}, effective, patch: { curiosityLimit: 99 } })
  assert.equal(tooMany.ok, false)
  assert.equal(tooMany.rejected[0].key, 'curiosityLimit')
  const tooLong = applyConfigPatch({ overrides: {}, effective, patch: { curiosityMaxChars: 5000 } })
  assert.equal(tooLong.ok, false)
  assert.equal(tooLong.rejected[0].key, 'curiosityMaxChars')
  const tooEarly = applyConfigPatch({ overrides: {}, effective, patch: { curiositySectionOrder: 5 } })
  assert.equal(tooEarly.ok, false)
  assert.equal(tooEarly.rejected[0].key, 'curiositySectionOrder')
})

test('describePatch 把改了什么说明白', () => {
  const r = applyConfigPatch({ overrides: {}, effective, patch: { targetRoot: 'E:\\shihai-fixtures\\Plugin', enabled: false } })
  assert.equal(describePatch(r.accepted), 'targetRoot="E:\\\\shihai-fixtures\\\\Plugin"、enabled=false')
})
