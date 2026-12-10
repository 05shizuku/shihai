import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PendingReplies } from '../lib/bridge.js'
import { createBridge } from '../index.js'
import { downloadFiles, downloadPhotos, photoExt } from '../lib/photos.js'

// ============================================================================
// [v0.11.1 换壳兜底 2026-12-10] 回归钉（2026-12-10 全量审核抓的 bug）
//
// 病根一（已修）：takeLatestPrimedOf 返回的是挂起条目本体（带 .key、已出队），
// 但 index.js 的换壳兜底把返回值当 key 再喂 takeByKey —— String(条目) 是
// '[object Object]'，永远查不到 → r 恒 null，且条目已被消费 = 兜底永不生效、
// 换壳场景的回话照样丢。
//
// 病根二（防线）：发送闸兜底（freshBind + 正文形状）在条目被正确领取后才接得上。
//
// 本文件用「盘上预置一枚 10 分钟前认下的群挂起 + 直接喂 onSessionEvent」的方式
// 复现换壳断链现场：owedReplies 为空（超过 5 分钟回填窗），只有换壳兜底能救。
// ============================================================================

const GID = '222222222'
const UID = '20002'

function writePrimedPending(pendingFile, { minutesAgo, chatType }) {
  const now = Date.now()
  const stamp = now - minutesAgo * 60 * 1000
  const meta = chatType === 'group'
    ? { chatType: 'group', groupId: GID, requestId: `qqg-${stamp}-ab` }
    : { requestId: `qq-${stamp}-cd` } // dsh 模式私聊递话的 meta 没有 chatType（transport.js forwardDsh 原样）
  const entry = {
    key: `q-${stamp}-x`,
    userId: UID,
    text: chatType === 'group'
      ? '【QQ】群友甲（20002）@我（群 222222222）说：帮我看看这个'
      : '【QQ】群友甲（20002）说：帮我看看这个',
    turn: null,
    at: stamp,
    primedAt: stamp,
    boundAt: stamp,
    meta
  }
  writeFileSync(pendingFile, JSON.stringify({ savedAt: now, items: [entry] }))
  return entry
}

function makeBridge(t, { minutesAgo, chatType }) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-bridge-switch-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const pendingFile = join(home, 'pending.json')
  writePrimedPending(pendingFile, { minutesAgo, chatType })
  const logs = []
  const bridge = createBridge({
    cfg: {
      selfUin: '10001',
      allowGroups: [GID],
      allowUsers: [UID],
      sessionId: 'session-test',
      promptPrefix: '【QQ】',
      // 指死端口：回话发送必然失败（ECONNREFUSED 立即回），绝不真发 QQ 消息
      onebotHttp: 'http://127.0.0.1:9'
    },
    log: (s) => logs.push(String(s)),
    sessionController: { prompt: async () => {}, list: async () => ({ items: [] }) },
    homeDir: home,
    pendingFile
  })
  t.after(() => bridge.dispose())
  return { bridge, logs, home }
}

async function feedTurn(bridge, turn, text) {
  await bridge.onSessionEvent({ id: 'session-test' }, {
    type: 'assistant/message', seq: 1, time: Date.now(),
    data: { turn, message: { content: [{ type: 'text', text }] } }
  })
  await bridge.onSessionEvent({ id: 'session-test' }, {
    type: 'turn/end', seq: 2, time: Date.now(),
    data: { turn, reason: 'complete' }
  })
}

test('换壳兜底·群：10 分钟前认下的群挂起被 @ 点名正文领走（审核钉——修复前恒「回话没接上」且挂起被吞）', async (t) => {
  const { bridge, logs } = makeBridge(t, { minutesAgo: 10, chatType: 'group' })
  await feedTurn(bridge, 77, '@群友甲 收到了，我看下这个文件')
  assert.ok(logs.some((l) => l.includes('取挂起（换壳兜底）')), `应有「取挂起（换壳兜底）」，实际：\n${logs.join('\n')}`)
  assert.ok(logs.some((l) => l.includes('发送闸兜底')), '发送闸兜底应放行（挂起新鲜 + 正文有 @ 点名）')
  assert.ok(!logs.some((l) => l.includes('回话没接上')), '修复前这里恒报「回话没接上」')
  assert.equal(bridge.pendingSize, 0)
})

test('换壳兜底·私聊：5 分钟回填窗内的私聊挂起走「认领」路照常送达（审核注记：私聊 3 分钟认领窗被 5 分钟重启回填窗遮住，实际由回填路兑现「私聊换壳不丢话」）', async (t) => {
  const { bridge, logs } = makeBridge(t, { minutesAgo: 1, chatType: 'private' })
  await feedTurn(bridge, 88, '好的，我看一下，稍等')
  // 1 分钟前认下 ≤ 5 分钟回填窗 → 重启后 owedReplies 回填 → 走正常「认领」路。
  // 用户级保证不变：私聊挂起跨换壳/重启不丢话、照常送达。
  assert.ok(logs.some((l) => l.includes('取挂起（认领）')), `应走「认领」路，实际：\n${logs.join('\n')}`)
  assert.ok(!logs.some((l) => l.includes('回话没接上')))
  assert.equal(bridge.pendingSize, 0)
})

test('换壳兜底不翻旧账：20 分钟前认下的挂起超群 15 分钟窗，不领、不吞、照旧报「没接上」', async (t) => {
  const { bridge, logs } = makeBridge(t, { minutesAgo: 20, chatType: 'group' })
  await feedTurn(bridge, 99, '@群友甲 嗯嗯')
  assert.ok(logs.some((l) => l.includes('回话没接上')), '窗口外不许盲领')
  assert.ok(!logs.some((l) => l.includes('换壳兜底')))
  assert.equal(bridge.pendingSize, 1, '挂起本体必须还在（不许被消费掉）')
})

// ---- takeLatestPrimedOf 本体的契约钉 ----

test('takeLatestPrimedOf 返回条目本体（带 .key、已出队）——不是 key（审核钉）', () => {
  const now = Date.now()
  const p = new PendingReplies({
    initial: [{ key: 'q-1-1', userId: UID, text: 'x', at: now, boundAt: now, meta: { chatType: 'group', groupId: GID } }]
  })
  const got = p.takeLatestPrimedOf('group')
  assert.ok(got, '应领到')
  assert.equal(got.key, 'q-1-1', '条目必须自带 .key（revive/日志都靠它）')
  assert.equal(got.meta.chatType, 'group')
  assert.equal(p.size, 0, '领走即出队')
  assert.equal(p.takeLatestPrimedOf('group'), null, '同一条不二次领取')
})

test('takeLatestPrimedOf：metaless 挂起算私聊；群挂起不冒充私聊', () => {
  const now = Date.now()
  const p = new PendingReplies({
    initial: [
      { key: 'q-2-1', userId: UID, text: 'x', at: now, boundAt: now, meta: { chatType: 'group', groupId: GID } },
      { key: 'q-2-2', userId: UID, text: 'y', at: now, boundAt: now, meta: { requestId: 'qq-1' } }
    ]
  })
  const gotPrivate = p.takeLatestPrimedOf('private')
  assert.ok(gotPrivate)
  assert.equal(gotPrivate.key, 'q-2-2', 'metaless（dsh 私聊形状）归私聊')
  const gotGroup = p.takeLatestPrimedOf('group')
  assert.ok(gotGroup)
  assert.equal(gotGroup.key, 'q-2-1')
})

test('takeLatestPrimedOf：认下时刻超窗不取、已过期不取、没 prime 过的不取', () => {
  const now = Date.now()
  const p = new PendingReplies({
    staleMs: 60000,
    initial: [
      { key: 'q-3-1', userId: UID, text: 'old-bound', at: now - 30 * 60 * 1000, boundAt: now - 30 * 60 * 1000, meta: { chatType: 'group', groupId: GID } },
      { key: 'q-3-2', userId: UID, text: 'expired', at: now - 60 * 60 * 1000, boundAt: now - 60 * 60 * 1000, meta: { chatType: 'group', groupId: GID } },
      { key: 'q-3-3', userId: UID, text: 'never-primed', at: now, meta: { chatType: 'group', groupId: GID } }
    ]
  })
  assert.equal(p.takeLatestPrimedOf('group', now, 15 * 60 * 1000), null, '三个候选一个都不许取')
  assert.equal(p.size, 3, '一个都不许消费')
})

// ---- 2026-12-10 全量审核：photoExt 契约 + 下载超时接线 ----

test('photoExt：name 分支返回带点后缀（契约统一——修复前 \'pdf\' 无点会被存成 .pdf.jpg）', () => {
  assert.equal(photoExt('https://x/a', 'application/pdf', '报告.pdf'), '.pdf')
  assert.equal(photoExt('https://x/a', '', 'demo.png'), '.png')
  assert.equal(photoExt('https://x/a', 'image/png'), '.png')
  assert.equal(photoExt('https://x/a.png?rkey=1'), '.png')
  assert.equal(photoExt('https://x/a'), '.jpg')
})

test('downloadFiles：pdf 落盘 .pdf 不带 .jpg 双后缀；fetch 必须带超时 signal（审核钉）', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-files-ext-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const buf = Buffer.from('%PDF-1.4 fake-bytes')
  const calls = []
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts })
    return { ok: true, headers: { get: (k) => (k === 'content-type' ? 'application/pdf' : null) }, arrayBuffer: async () => buf }
  }
  const out = await downloadFiles(
    [{ name: '报告.pdf', url: 'https://mqqx.qq.com/f/report.pdf', size: buf.length }],
    { dir, fetchImpl, prefix: 'mid1' }
  )
  assert.equal(out.length, 1)
  assert.equal(out[0].ok, true, `下载应成功：${out[0].error ?? ''}`)
  assert.ok(out[0].path.endsWith('.pdf'), `应 .pdf 结尾，实为 ${out[0].path}`)
  assert.ok(!out[0].path.endsWith('.pdf.jpg'), '不许双后缀')
  assert.ok(calls[0].opts && calls[0].opts.signal, 'fetch 应带上 AbortSignal 超时（2026-12-10 审核钉）')
  const onDisk = readdirSync(dir)
  assert.equal(onDisk.length, 1)
  assert.ok(onDisk[0].endsWith('.pdf'))
})

test('downloadPhotos 同样带超时 signal（审核钉）', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-photos-sig-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const calls = []
  const png = Buffer.from('89504e47', 'hex')
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts })
    return { ok: true, headers: { get: (k) => (k === 'content-type' ? 'image/png' : null) }, arrayBuffer: async () => png }
  }
  const out = await downloadPhotos([{ url: 'https://gchat.qpic.cn/a.jpg' }], { dir, fetchImpl })
  assert.equal(out.length, 1)
  assert.equal(out[0].ok, true, `下载应成功：${out[0].error ?? ''}`)
  assert.ok(calls[0].opts && calls[0].opts.signal, 'fetch 应带上 AbortSignal 超时')
  assert.equal(existsSync(out[0].path), true)
})
