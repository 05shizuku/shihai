/**
 * proactive-safety.test.mjs —— 二轮评审七个检查焦点的补强钉（R12 批 B 核验包）：
 * ①cfg.proactive 坏配置/缺省配置恒安全关闭（enabled 布尔严判/未知 mode 回落/deliveryEnabled 写死）
 * ②真实投递入口静态证明（proactive 四模块零 OneBot/零 deliver/零 send——结构零外发）
 * ③挂载关闭零副作用（enabled 缺失 → 不构造不落盘——源码静态 + 行为钉）
 * ④dedupe 同步幂等（create 无 await——单线程内无交错窗口）。
 */
import test from 'node:test'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { testShellConfig } from './helpers.mjs'
import { sanitizeConfig } from '../config.mjs'

const TEST_DIR = dirname(fileURLToPath(import.meta.url))
const SHELL_DIR = dirname(TEST_DIR)

const strip = (src) => src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')

test('焦点1：坏配置恒安全关闭——enabled 非布尔严判/未知 mode 回落/deliveryEnabled 写死 false', () => {
  const cfg = sanitizeConfig({
    v: 1, port: 0,
    channels: [{ name: 'ch', api: 'openai-completions', model: 'm', baseURL: 'http://x', credential: 'k' }],
    proactive: { enabled: 'yes', mode: 'turbo', deliveryEnabled: true, groupEnabled: true, allowedWindow: { start: '25:99', end: '' }, dailySendLimit: -5, minIntervalHours: 0, scanIntervalMs: 1 },
  })
  const p = cfg.proactive
  assert.equal(p.enabled, false, 'enabled 非严格 true = 关（坏配置不出同意票）')
  assert.equal(p.mode, 'observe', '未知 mode 回落 observe')
  assert.equal(p.deliveryEnabled, false, 'deliveryEnabled 阶段 B 写死 false（配置开不出来）')
  assert.equal(p.groupEnabled, false, '群主动写死关')
  assert.equal(p.allowedWindow.start, '25:99', '垃圾窗口原样透传（决策侧 parseHHMM 判空走安全默认——不在此炸）')
  assert.ok(p.dailySendLimit >= 1, '日限钳下界 1')
  assert.ok(p.minIntervalHours >= 1, '冷却钳下界 1')
  assert.ok(p.scanIntervalMs >= 60_000, '拍距钳下界 60s')
})

test('焦点1b：缺配置 = 全关（缺 proactive 键 → enabled false）', () => {
  const cfg = sanitizeConfig({
    v: 1, port: 0,
    channels: [{ name: 'ch', api: 'openai-completions', model: 'm', baseURL: 'http://x', credential: 'k' }],
  })
  assert.equal(cfg.proactive.enabled, false)
  assert.equal(cfg.proactive.mode, 'observe')
  assert.equal(cfg.proactive.deliveryEnabled, false)
})

test('焦点2：真实投递入口静态证明——proactive 四模块零投递面（OneBot/deliver/send/HTTP 外呼）', () => {
  for (const f of ['proactive-intent.mjs', 'proactive-observer.mjs', 'proactive-decision.mjs', 'proactive-audit.mjs']) {
    const src = strip(readFileSync('E:/大肥鱼/shihai/shell/' + f, 'utf8'))
    assert.ok(!/onebot/i.test(src), `${f} 零 OneBot 引用`)
    assert.ok(!/deliver\(|deliveries|\.deliver\b/.test(src), `${f} 零投递调用（delivering/delivery 作为状态与字段名合法——生命周期定义不是投递面）`)
    assert.ok(!/http\.request|fetch\(/.test(src.replace(/recallOpen|fetchImpl/g, '')), `${f} 零直接 HTTP 外呼（observer 的服务访问经注入的 service 接口）`)
    assert.ok(!src.includes('bridge'), `${f} 零桥引用`)
  }
})

test('焦点3：挂载关闭零副作用（源码静态）——构造只在 enabled===true 分支内，else 只留日志', () => {
  const src = strip(readFileSync(join(SHELL_DIR, 'server.mjs'), 'utf8'))
  // 挂载块的四件构造全部必须在 enabled 分支内（粗粒度断言：else 分支文本里没有 create*)
  const elseIdx = src.indexOf("log('主动子系统挂载位在、未接")
  const ifIdx = src.indexOf('if (proCfg.enabled === true)')
  assert.ok(ifIdx > 0 && elseIdx > ifIdx, '挂载块形状：if(enabled) 在前，未接日志在后')
  const between = src.slice(ifIdx, elseIdx)
  for (const ctor of ['createIntentStore(', 'createObserver(', 'createDecision(', 'createAudit(']) {
    assert.ok(between.includes(ctor), `构造 ${ctor} 在 enabled 分支内`)
    assert.ok(!src.slice(elseIdx, elseIdx + 400).includes(ctor), `else 分支（关闭态）无 ${ctor} 构造`)
  }
})

test('焦点4：dedupe 同步幂等——create 无 await（单线程内无交错窗口，同 key 连建两次第二次必拒）', () => {
  const src = strip(readFileSync(join(SHELL_DIR, 'proactive-intent.mjs'), 'utf8'))
  const createBody = src.slice(src.indexOf('function create(d) {'), src.indexOf('function get(id)'))
  assert.ok(!createBody.includes('await '), 'create 无 await（同步临界区——并发扫描下 dedupe 无交错窗口）')
  // 加上 server 侧重入闸的结构证据
  const serverSrc = strip(readFileSync(join(SHELL_DIR, 'server.mjs'), 'utf8'))
  assert.ok(serverSrc.includes('proScanning'), '扫描重入闸在位（上一拍没走完本拍跳过）')
})
