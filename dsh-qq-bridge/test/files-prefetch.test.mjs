import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBridge } from '../index.js'

// 2026-12-10 崩溃回归钉（12-09 七次「fatal load failure: filesOk is not defined」的案发现场）：
// R12（git 9f27aad）把 filesOk/filesDir 声明在 apply() 作用域，使用却在 createBridge 的
// handleOnebotEvent 里且未入参 —— 群/私聊消息一带文件就在处理中途 ReferenceError；
// 又因 handleOnebotEvent 是 async，两层同步 try/catch（onEvent 回调 + onebot.js 消息监听）
// 都接不住 rejection，无人认领后升到宿主 installFailLoud → exit(1)（整个 DSH Host 被杀）。
//
// 本钉用真 createBridge 喂「带文件段」的事件，钉死四件事：
//   ① 群文件消息不再炸，@ 递话照常发生（修复前 prompts 永远空 + await 直接 reject）；
//   ② 带直链的群文件走 downloadFiles 信任域闸（localhost 拒落盘），处理照样走完；
//   ③ 私聊文件消息同钉（同款雷埋在 1718 行那个分支）；
//   ④ filesOk 未接线（缺省 false）时绝不尝试下载（apply 只在旗标过闸时才传 true）。
// 群文件上传的生产形态（NapCat）没有 url，extractMedia 仍收 name —— 正是当年
// 求值 filesOk 的那一步求值。

function baseEvent(extra) {
  return {
    post_type: 'message',
    sub_type: 'normal',
    sender: { nickname: '群友甲' },
    message_id: `m${Math.random().toString(36).slice(2, 8)}`,
    time: Math.floor(Date.now() / 1000),
    self_id: 10001,
    ...extra
  }
}

function groupFileEvent({ withUrl = false } = {}) {
  const fileData = { name: '设计稿.pdf', size: 20480, file_id: 'fid-1' }
  if (withUrl) fileData.url = 'http://localhost:1/nope.bin'
  return baseEvent({
    message_type: 'group',
    group_id: 222222222,
    user_id: 20002,
    message: [
      { type: 'at', data: { qq: '10001' } },
      { type: 'text', data: { text: '看看这个文件' } },
      { type: 'file', data: fileData }
    ]
  })
}

function privateFileEvent() {
  return baseEvent({
    message_type: 'private',
    sub_type: 'friend',
    user_id: 20002,
    message: [
      { type: 'text', data: { text: '发你个文件' } },
      { type: 'file', data: { name: '账本.xlsx', size: 4096, file_id: 'fid-2' } }
    ]
  })
}

function makeBridge(t, { withFiles = true } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-bridge-files-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const prompts = []
  const filesDir = join(home, 'files')
  const bridge = createBridge({
    cfg: { selfUin: '10001', allowGroups: ['222222222'], allowUsers: ['20002'], sessionId: 'session-test', promptPrefix: '【QQ】' },
    log: () => {},
    sessionController: { prompt: async (req) => { prompts.push(req) }, list: async () => ({ items: [] }) },
    homeDir: home,
    pendingFile: join(home, 'pending.json'),
    ...(withFiles ? { filesDir, filesOk: true } : {})
  })
  t.after(() => bridge.dispose())
  return { bridge, prompts, home, filesDir }
}

test('群消息带文件：不再 ReferenceError，@ 递话照常、files/ 目录照建（12-09 七连崩回归钉）', async (t) => {
  const { bridge, prompts, filesDir } = makeBridge(t)
  // 修复前：这一行 await 直接 reject（ReferenceError: filesOk is not defined），
  // 且 prompts 永远收不到 —— 处理中途断头，宿主随后被 unhandledRejection 杀死。
  await bridge.handleOnebotEvent(groupFileEvent())
  assert.equal(prompts.length, 1)
  assert.match(prompts[0].content[0].text, /\[文件\] 设计稿\.pdf/)
  // downloadFiles 进场的物证：目录先建（url 缺走 get_msg 兜底，不落文件本体）
  assert.equal(existsSync(filesDir), true)
})

test('群文件带直链（非信任域 localhost）：防内网探测拒落盘，但处理照常走完', async (t) => {
  const { bridge, prompts, filesDir } = makeBridge(t)
  await bridge.handleOnebotEvent(groupFileEvent({ withUrl: true }))
  assert.equal(prompts.length, 1)
  assert.match(prompts[0].content[0].text, /\[文件直链\]/)
  assert.equal(existsSync(filesDir), true)
  assert.equal(readdirSync(filesDir).length, 0) // 信任域闸：localhost 的东西一个字节都不落
})

test('私聊消息带文件：不再 ReferenceError，递话照常（私聊分支同款雷）', async (t) => {
  const { bridge, prompts } = makeBridge(t)
  await bridge.handleOnebotEvent(privateFileEvent())
  assert.equal(prompts.length, 1)
  assert.match(prompts[0].content[0].text, /\[文件\] 账本\.xlsx/)
})

test('filesOk 未接线（缺省 false）：绝不尝试下载，处理照常', async (t) => {
  const { bridge, prompts, filesDir } = makeBridge(t, { withFiles: false })
  await bridge.handleOnebotEvent(groupFileEvent())
  assert.equal(prompts.length, 1)
  assert.equal(existsSync(filesDir), false) // downloadFiles 压根没被调 —— 旗标关 = 零动作
})
