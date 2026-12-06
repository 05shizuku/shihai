/**
 * service/test/supervisor.test.mjs —— 全家监督器钉（R11，node --test）：
 *   ① 子进程退出自动重启（快退退避：连续快退 3 次升级 60s 档，日志可证）；
 *   ② 健康门：前一个（服务）健康通过后才拉后一个（壳）；
 *   ③ 已在役不双开（adopted 接管监视）——健康掉两拍 → 拉起自己的子进程顶上；
 *   ④ stop 停全家（owned 子进程被杀）。
 * 夹具 = 真进程（node -e 短命/长命子进程）；监督器参数全部注入短时值，测试秒级收敛。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { execPath } from 'node:process'
import { createSupervisor } from '../supervisor.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const aliveChild = () => spawn(execPath, ['-e', 'setInterval(()=>{},250)'])
const dyingChild = (ms = 120) => spawn(execPath, [`setTimeout(()=>process.exit(1),${ms})`])

test('监督器①：子进程退出自动重启；连续快退 3 次升级退避（日志可证）', async () => {
  const logs = []
  let spawns = 0
  const sup = createSupervisor({
    children: [{
      name: '快退娃',
      healthy: async () => false,
      spawn: () => { spawns += 1; return dyingChild(120) },
    }],
    log: (m) => logs.push(m),
    now: () => Date.now(),
    restartDelayMs: 100,
    fastExitMs: 500,
    fastRestartLimit: 3,
    escalatedDelayMs: 400,
    monitorPollMs: 10_000,
    healthWaitMs: 200,
  })
  sup.start()
  await sleep(2300) // 足够 4+ 轮拉起（120ms 寿命 + 100ms 间隔；第 4 轮起 400ms 升级档）
  sup.stop()
  await sleep(50)
  assert.ok(spawns >= 4, `快退娃被反复拉起（spawns=${spawns}）`)
  assert.ok(logs.some((m) => m.includes('升级退避')), '连续快退 3 次 → 升级退避（日志可证）')
})

test('监督器②：健康门——前一个（服务）健康通过后才拉后一个（壳）', async () => {
  let svcHealthy = false
  const order = []
  const sup = createSupervisor({
    children: [
      { name: '服务', healthy: async () => svcHealthy, spawn: () => { order.push('服务'); return aliveChild() } },
      { name: '壳', healthy: async () => order.includes('壳'), spawn: () => { order.push('壳'); return aliveChild() } },
    ],
    log: () => {},
    now: () => Date.now(),
    restartDelayMs: 100,
    monitorPollMs: 10_000,
    healthWaitMs: 1500,
  })
  sup.start()
  await sleep(400)
  svcHealthy = true // 服务转健康 → 健康门放行（门轮询 1s 一拍，放宽收尾时序让门先走完）
  await sleep(1300)
  sup.stop()
  await sleep(50)
  assert.deepEqual(order, ['服务', '壳'], '服务先起（健康门拦着壳）→ 服务健康后壳才起')
})

test('监督器③：已在役不双开（adopted 接管监视）——健康掉两拍 → 拉起自己的子进程顶上', async () => {
  let healthy = true
  let spawns = 0
  const sup = createSupervisor({
    children: [{
      name: '在役娃',
      healthy: async () => healthy,
      spawn: () => { spawns += 1; return aliveChild() },
    }],
    log: () => {},
    now: () => Date.now(),
    restartDelayMs: 100,
    monitorPollMs: 150,
    healthWaitMs: 500,
  })
  sup.start()
  await sleep(500) // 初检健康通过 → adopted，不双开
  assert.equal(spawns, 0, '已在役不双开（接管监视而非重复拉起）')
  healthy = false // 掉两拍（150ms × 2）
  await sleep(700)
  assert.ok(spawns >= 1, '健康掉两拍 → 接管：拉起自己的子进程顶上')
  sup.stop()
  await sleep(50)
})

test('监督器④：stop 停全家（owned 子进程被杀，exit 事件如实记）', async () => {
  let exits = 0
  const sup = createSupervisor({
    children: [{
      name: '长命娃',
      healthy: async () => false,
      spawn: () => {
        const c = aliveChild()
        c.on('exit', () => { exits += 1 })
        return c
      },
    }],
    log: () => {},
    now: () => Date.now(),
    restartDelayMs: 100,
    monitorPollMs: 10_000,
    healthWaitMs: 200,
  })
  sup.start()
  await sleep(300)
  const before = sup.status()
  assert.equal(before.length, 1, 'status 在场（一个在册 child）')
  assert.equal(before[0].alive, true, '长命娃在役')
  sup.stop()
  await sleep(300)
  assert.ok(exits >= 1, 'stop → owned 子进程被杀（exit 事件在场）')
  const after = sup.status()
  assert.ok(after.every((s) => !s.alive), 'stop 后无在役 child（不重启——停机语义）')
})

test('监督器⑤（M-B-2）：重启风暴熔断——升级退避档内仍快退达限停止重启（分层语义）', async () => {
  const logs = []
  let spawns = 0
  const sup = createSupervisor({
    children: [{
      name: '风暴娃',
      healthy: async () => false,
      spawn: () => { spawns += 1; return dyingChild(100) },
    }],
    log: (m) => logs.push(m),
    now: () => Date.now(),
    restartDelayMs: 80,
    fastExitMs: 500,
    fastRestartLimit: 2,  // 第 2 次快退起进升级档
    escalatedDelayMs: 120,
    stormWindowMs: 5_000,
    stormLimit: 2,        // 升级档内再闪退 2 次（累计 3）→ 停
    stormResumeMs: 5_000, // 测试期内不恢复（只验停止）
    monitorPollMs: 10_000,
    healthWaitMs: 200,
  })
  sup.start()
  await sleep(1000) // 3 轮快退（100ms 寿命 + 80/120ms 间隔）→ 升级档内第 2 次 → 风暴停止
  sup.stop()
  await sleep(50)
  assert.ok(logs.some((m) => m.includes('升级退避')), '先走升级退避（分层：风暴是升级救不了才停）')
  assert.ok(logs.some((m) => m.includes('重启风暴熔断')), '风暴熔断告警在场（日志可证）')
  const st1 = sup.status()[0]
  assert.ok(st1.storm, 'status 带 storm 标注（family-status 高优告警面数据源）')
  const frozen = spawns
  await sleep(300) // 风暴停止期：不再拉起
  assert.equal(spawns, frozen, '风暴停止期不再自动重启')
})

test('监督器⑥（M-B-3）：RSS 超阈值且连续上升 → 按 PID 精确杀走重启管道', async () => {
  const logs = []
  let rss = 1_600_000_000 // 直接超阈值
  let spawns = 0
  let killed = 0
  const sup = createSupervisor({
    children: [{
      name: '内存娃',
      healthy: async () => false,
      rssBytes: async () => { rss += 50_000_000; return rss }, // 连续上升且超 1.5GB
      spawn: () => {
        spawns += 1
        const c = aliveChild()
        c.on('exit', () => { killed += 1 })
        return c
      },
    }],
    log: (m) => logs.push(m),
    now: () => Date.now(),
    restartDelayMs: 100,
    fastExitMs: 500,
    monitorPollMs: 10_000,
    healthWaitMs: 200,
    rssPollMs: 120,
    rssMaxBytes: 1_500_000_000,
    rssRiseStreak: 2,
  })
  sup.start()
  await sleep(900) // 两拍 RSS 上升（120ms×2）→ 触发精确杀
  sup.stop()
  await sleep(100)
  assert.ok(logs.some((m) => m.includes('安全重启')), 'RSS 阈值安全重启告警在场（日志可证）')
  assert.ok(killed >= 1, '超阈值连续上升 → child 被精确杀（exit 在场）')
  assert.ok(logs.every((m) => !m.includes('taskkill /IM')), '零按进程名杀（红线合规——按 PID）')
})

test('M-B-3 复审 F1 钉：parseTasklistK 解析真实 tasklist CSV（千分位逗号曾致整值失配）', async () => {
  const { parseTasklistK } = await import('../supervisor.mjs')
  const realOut = '"node.exe","90360","Console","1","66,060 K"\r\n'
  assert.equal(parseTasklistK(realOut), 66_060 * 1024, '真实形状 66,060 K → 67,645,440B（千分位并入捕获）')
  assert.equal(parseTasklistK('"node.exe","123","Console","1","1,234,567 K"'), 1_234_567 * 1024, '多级千分位')
  assert.equal(parseTasklistK('INFO: No tasks are running.'), null, '无匹配行 → null（真话跳过）')
  assert.equal(parseTasklistK(''), null)
  assert.equal(parseTasklistK('"x","y","0 K"'), null, '0 K 视为无效（k>0 守卫）')
})
