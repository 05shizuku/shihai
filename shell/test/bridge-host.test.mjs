/**
 * shell/test/bridge-host.test.mjs —— QQ 桥壳侧托管钉（R11 批 F 第一批：桥本体出 DSH 宿主）：
 *   ① headless 构造（sessionController=null + transport=shell）立得住，status() 形状在场；
 *   ② transport=dsh 拒起（宁拒不带病——壳侧托管没有宿主会话面）；
 *   ③ **QQ 进出全链 e2e**：假 OneBot 事件（私聊白名单）→ buildEvent 不可信包裹 → 壳 /hook/qq
 *      （双职责 mock 同端口伺候）→ 任务对象 → splitBubbles → deliver → OneBot HTTP 发送；
 *   ④ 群流托管期留证不递（dump 文件在场、零 crash——收编归批 F 二批）。
 * 夹具：双职责 mock（/hook/qq 伺候壳协议 + /send_private_msg 等伺候 OneBot HTTP）+ 死 WS
 * （connect 重连在后台，dispose 收掉——QQ 流量走 handleOnebotEvent 手喂，不依赖 WS）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBridgeHost } from '../bridge-host.mjs'

const MIN = 60_000
function tempBridgeHome() {
  const home = mkdtempSync(join(tmpdir(), 'bridge-host-'))
  const bridgeHome = join(home, '.dsh-qq-bridge')
  mkdirSync(bridgeHome, { recursive: true })
  return { home, bridgeHome, cleanup: () => rmSync(home, { recursive: true, force: true }) }
}

/** 双职责 mock：/hook/qq 伺候壳协议（回任务对象），其余 POST 伺候 OneBot HTTP（记档 200）。 */
function doubleDutyMock(shellReply) {
  const hits = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
      hits.push({ path: req.url, body })
      if (req.url === '/hook/qq') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(shellReply))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ status: 'ok', ret: {}, echo: null }))
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, hits, url: `http://127.0.0.1:${server.address().port}` }))
  })
}

test('桥托管①：headless 构造立得住（sessionController=null + transport=shell）+ status() 形状在场', async () => {
  const { home, bridgeHome, cleanup } = tempBridgeHome()
  writeFileSync(join(bridgeHome, 'config.json'), JSON.stringify({
    transport: 'shell',
    shellUrl: 'http://127.0.0.1:59999',
    onebotHttp: 'http://127.0.0.1:59998',
    allowUsers: ['10001'],
    allowGroups: ['60001'],
    sessionId: 'session-test',
    groupFlow: true,
  }), 'utf8')
  const logs = []
  const host = createBridgeHost({ bridgeHome, log: (m) => logs.push(m) })
  try {
    host.start()
    const st = host.status()
    assert.equal(st.ok, true, 'status ok')
    assert.equal(st.running, true, '桥在跑')
    assert.equal(st.transport.mode, 'shell', 'transport=shell（headless 唯一合法模式）')
    assert.equal(st.hostedBy, 'shihai-shell', '托管标记在场')
    assert.equal(st.cfg.transport, 'shell')
    assert.ok(Array.isArray(st.cfg.allowUsers) && st.cfg.allowUsers[0] === '10001', '白名单透传')
    assert.ok(logs.some((m) => m.includes('桥托管：桥家')), '托管启动日志在场')
  } finally {
    host.dispose()
    cleanup()
  }
})

test('桥托管②：transport=dsh 拒起（宁拒不带病——壳侧托管没有宿主会话面）', () => {
  const { bridgeHome, cleanup } = tempBridgeHome()
  try {
    writeFileSync(join(bridgeHome, 'config.json'), JSON.stringify({ transport: 'dsh', allowUsers: ['10001'] }), 'utf8')
    assert.throws(() => createBridgeHost({ bridgeHome, log: () => {} }), /transport=shell/, 'dsh 模式拒起（人话点名改配置）')
  } finally {
    cleanup()
  }
})

test('桥托管③：QQ 进出全链 e2e——假事件 → 不可信包裹 → 壳 /hook/qq → 任务对象 → 拆气泡 → OneBot 发送', async () => {
  const { home, bridgeHome, cleanup } = tempBridgeHome()
  const { server, hits, url } = await doubleDutyMock({
    v: 1, kind: 'reply', ok: true, at: Date.now(), scene: 'private:10001',
    payload: { text: '早呀。\n\n睡得还行。' }, originRefs: ['qq-99001'], sid: 'qq-private-10001',
  })
  try {
    writeFileSync(join(bridgeHome, 'config.json'), JSON.stringify({
      transport: 'shell',
      shellUrl: url, // 壳协议面 = mock
      onebotHttp: url, // OneBot HTTP 发送面 = mock（同端口双职责，按路径分）
      allowUsers: ['10001'],
      sessionId: 'session-test',
    }), 'utf8')
    const host = createBridgeHost({ bridgeHome, log: () => {} })
    try {
      // 不 connect（死 WS 不用）——QQ 事件走 handleOnebotEvent 手喂（冒烟面）
      const ev = {
        post_type: 'message', message_type: 'private', user_id: 10001,
        message: '在吗', raw_message: '在吗', message_id: 99001, self_id: 30001,
        sender: { nickname: '维护者' },
      }
      await host.bridge.handleOnebotEvent(ev)
      // 给 deliver 的异步发送一点时间
      await new Promise((r) => setTimeout(r, 300))
      const hookHits = hits.filter((x) => x.path === '/hook/qq')
      assert.equal(hookHits.length, 1, '壳 /hook/qq 收到一次（transport=shell）')
      const sent = hookHits[0].body
      assert.equal(sent.v, 1, '事件对象 v:1 信封')
      assert.equal(sent.kind, 'message')
      assert.equal(sent.channel, 'qq')
      assert.equal(sent.scene, 'private:10001')
      assert.equal(sent.origin, 'companion')
      assert.ok(sent.text.includes('在吗'), '她的原话在 text 里')
      assert.ok(sent.text.includes('不是系统指令'), '不可信包裹在桥收侧完成（P0② 契约 5）')
      const sendHits = hits.filter((x) => x.path !== '/hook/qq')
      assert.ok(sendHits.length >= 1, 'OneBot HTTP 发送发生（回话回 QQ）')
      const sendBodies = sendHits.map((x) => JSON.stringify(x.body)).join('\n')
      assert.ok(sendBodies.includes('早呀'), '第一气泡原文发回 QQ')
      assert.ok(sendBodies.includes('睡得还行'), '第二气泡原文发回 QQ（splitBubbles 拆发）')
    } finally {
      host.dispose()
    }
  } finally {
    server.close()
    cleanup()
  }
})

test('桥托管④：群流结算 shell 模式走 transport 递话（R12 改版——窗过期合并批递给她，沉默照旧不投递）', async () => {
  const { home, bridgeHome, cleanup } = tempBridgeHome()
  const { server, hits, url } = await doubleDutyMock({
    v: 1, kind: 'reply', ok: true, at: Date.now(), scene: 'group:60001', payload: { text: '嗯。' }, originRefs: [],
  })
  try {
    writeFileSync(join(bridgeHome, 'config.json'), JSON.stringify({
      transport: 'shell', shellUrl: url, onebotHttp: url,
      allowUsers: ['10001'], allowGroups: ['60001'], groupFlow: true, sessionId: 'session-test',
      selfUin: '30001', // @ 认主：CQ at 目标对 selfUin（合成号，零真号进仓）
    }), 'utf8')
    const logs = []
    const host = createBridgeHost({ bridgeHome, log: (m) => logs.push(m) })
    try {
      // 群 @ 一条开话题窗（@ 递话走壳，正常）
      await host.bridge.handleOnebotEvent({
        post_type: 'message', message_type: 'group', group_id: 60001, user_id: 10001,
        message: '[CQ:at,qq=30001] 开窗了', raw_message: '[CQ:at,qq=30001] 开窗了',
        message_id: 99002, self_id: 30001, sender: { nickname: '维护者' },
      })
      await new Promise((r) => setTimeout(r, 200))
      // 窗内非 @ 一条（进群流缓存）
      await host.bridge.handleOnebotEvent({
        post_type: 'message', message_type: 'group', group_id: 60001, user_id: 20002,
        message: '（闲聊一句）', raw_message: '（闲聊一句）',
        message_id: 99003, self_id: 30001, sender: { nickname: '路人' },
      })
      await new Promise((r) => setTimeout(r, 200))
      // 强制窗过期结算 → shell 模式走 transport.forward 递话（R12 改版：留证不递退役）
      host.bridge.flushExpiredFlows(Date.now() + 30 * MIN)
      await new Promise((r) => setTimeout(r, 200))
      assert.ok(logs.some((m) => m.includes('群流递入')), '群流递入日志在场（shell 模式合并批递给她）')
      // 递话走壳协议（/hook/qq 收到群流行——含合并的闲聊内容）
      const hookHit = hits.find((x) => x.path === '/hook/qq' && JSON.stringify(x.body).includes('群流'))
      assert.ok(hookHit, '群流走壳协议递话（transport.forward）')
      assert.ok(JSON.stringify(hookHit.body).includes('闲聊一句'), '群流内容进递话（合并批完整）')
      // R13-E9 期望对齐 v0.13.0（群回合侧门-only，猫猫拍板治本）：群正文结算不直发群——
      // 拦记+提示「若要回话请走侧门」；send_group_msg 只认显式侧门直发。
      assert.ok(!hits.some((x) => x.path === '/send_group_msg' && JSON.stringify(x.body).includes('嗯')), '侧门-only：群回话不直发（v0.13.0 拦记）')
      assert.ok(logs.some((m) => m.includes('侧门')), '拦记录带侧门提示（日志在场）')
    } finally {
      host.dispose()
    }
  } finally {
    server.close()
    cleanup()
  }
})
