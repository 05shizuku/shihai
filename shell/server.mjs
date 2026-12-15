/**
 * shell/server.mjs —— 壳入口 + HTTP 面（R6 批 A，施工稿 §3.2「壳入口 + HTTP 面」行）。
 *
 * 启动序（§3.2 原顺序）：单实例锁 → 凭证（fail-closed）→ 配置 → 总线 → 会话 → 通道 → 监听。
 *   · 锁：claimInstance(<shellDir>，非接管式，InstanceLockedError 真话拒启——store.js 单实现，
 *     §0.5 契约 5；一场一 transport 的「一场」由 sid 承担，transport 桥接线是批 C）。
 *   · 监听：只绑 loopback（127.0.0.1，§3.1）；壳 HTTP 面无 token——面只收事件对象回任务对象，
 *     不持任何凭证、不碰账本文件（凭证住 0600 文件，工具面无 shell/fs 类工具——§七风险 1 的
 *     闸「读凭证的执行路径不存在」）。
 * 路由（全部 JSON）：
 *   POST /hook/qq  桥递话（事件对象 v:1）→ 总线（id 幂等去重）→ 对话循环 → 同步回任务对象（§2.1 注）
 *   POST /chat     Web 面最小口子（{text, scene?} → 合成事件对象走同一循环；批 D 换单页）
 *   GET  /health   三项自检：进程在 / 锁在自家手 / 会话账可写（探针）+ 服务可达真话位
 *   GET  /status   会话册清单 / 通道 describe 快照（零值） / outage 旗标 / 心跳时刻 / usage 尾行
 * 心跳：每 60s 原子写 <shellDir>/shell-heartbeat.json（#32 看门狗器官的 healthCheck 输入；
 * 壳进程进器官登记表是批 F 部署动作——本批把心跳文件先立对）。
 * outage 旗标：<shellDir>/outage.json（model-channel 的 onOutage/onRecover 回调落盘；
 * 规则应答器/恢复补告是批 E——批 A 只立旗标位与起止真话）。
 *
 * 直接运行：node shell/server.mjs（echo 起，Ctrl+C 摘锁退——run-shell.cmd 见 shell/run-shell.cmd，
 * 宿主重启不连坐的启动方式同 service/deploy/OVERNIGHT.md 1.1 的 WMI/独立窗口两迭代）。
 */

import http from 'node:http'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'

import { claimInstance, instanceStillOwner, atomicWriteJson, makeFileLogger, readJsonSafe } from '../dsh-remember/lib/store.js'
import { loadShellConfig, resolveShihaiHome, shellHome, sanitizeConfig } from './config.mjs' // 2026-12-07 修：L551 用 sanitizeConfig 但未 import（设置保存即 ReferenceError）
import { createBus } from './bus.mjs'
import { createSessions } from './sessions.mjs'
import { createChannel } from './model-channel.mjs'
import { createTools } from './tools.mjs'
import { createSubtaskStore } from './subtask-store.mjs'
import { createCollaborationStore } from './collaboration-store.mjs'
import { createCollaborationOps } from './collaboration.mjs'
import { getAgentRole, agentToolGuard } from './agent-roles.mjs'
import { createPrompt } from './prompt.mjs'
import { createLoop, validateEvent } from './agent-loop.mjs'

export function resolveShellRepoRoot() {
  return fileURLToPath(new URL('..', import.meta.url))
}
import { createBudget } from './budget.mjs' // M2.5 双维熔断闸
import { createTaskboard } from './taskboard.mjs' // M2.5/M3 任务卡系统
import { runSubLoop } from './subloop.mjs' // M-C-1 子智能体循环
import { createProactive } from './proactive.mjs' // R6 壳批 C 追加：主动回话路径（#30）
import { createUrgeHook } from './urge-hook.mjs' // R6 壳批 C 追加：urge 灯钩子（#30）
import { startBodyHost } from './body-host.mjs' // R6 壳批 C 追加：身体托管挂载位（#37 甲案第一步，本批不切生产）
import { createBridgeHost } from './bridge-host.mjs' // R11 批 F 第一批：QQ 桥壳侧托管（桥本体出 DSH 宿主）
import { appendAudit } from './lib/channel-test.mjs' // R11 批 F 修复：眼/手的审计写面（localTools.audit 闭包引用——漏 import 实爆「appendAudit is not defined」）
import { mountWeb } from './web.mjs' // R6 壳批 D 追加：Web 聊天页路由挂载（#29，§五批 D）
import { mountModelsAdmin } from './models-admin.mjs' // R8 壳模型管理：模型管理路由（范围 B）
import { createHealthCache } from './lib/channel-test.mjs' // R9 A线续作：M0-7 健康缓存（两 mount 共享一份）
import { createIntentStore } from './proactive-intent.mjs' // R12 批 B：主动意图账（阶段 B 观察模式）
import { createObserver } from './proactive-observer.mjs' // R12 批 B：主动理由观察器（三新源只读）
import { createDecision } from './proactive-decision.mjs' // R12 批 B：主动决策引擎（十硬规则）
import { createAudit } from './proactive-audit.mjs' // R12 批 B：决策专账与状态面
import { readBooksMeta, writeBooksMeta } from './lib/bookshelf.mjs' // R11 册级模型：册架元数据读面（绑定住 books-meta.json 0600 账）；R13-E12 加写面（建册登记 channel——taskRunner 反解权威源）

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

function send(res, code, obj) {
  try {
    res.statusCode = code
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify(obj ?? null))
  } catch {
    /* 连接断了就算了 */
  }
}

function readBody(req, maxBytes = 262_144) {
  return new Promise((resolvePromise) => {
    const chunks = []
    let size = 0
    let done = false
    const finish = (value) => {
      if (done) return
      done = true
      resolvePromise(value)
    }
    req.on?.('data', (c) => {
      size += c.length
      if (size > maxBytes) {
        finish('')
        try {
          req.destroy?.()
        } catch { /* ignore */ }
        return
      }
      chunks.push(c)
    })
    req.on?.('end', () => finish(Buffer.concat(chunks).toString('utf8')))
    req.on?.('error', () => finish(''))
  })
}

/**
 * 起壳。返回 { port, host, close, cfg, credentials, bus, sessions, channel, tools, prompt, loop, shellDir, log }。
 * opts：{ home?, port?, host?, echo?, fetchImpl? }——home 缺省 resolveShihaiHome()；port 0 = 随机口（测试）。
 * 失败真话：锁被占 → InstanceLockedError；凭证缺 → CredentialsError；端口被占 → EADDRINUSE 原样上抛。
 */
export async function startShell(opts = {}) {
  const home = String(opts.home ?? '').trim() || resolveShihaiHome()
  const shellDir = shellHome(home)
  const baseLog = makeFileLogger(join(shellDir, 'shell.log'), { prefix: 'shihai-shell' })
  const log = opts.echo
    ? (line) => {
        baseLog(line)
        try {
          console.log(`[shihai-shell] ${line}`)
        } catch { /* 控制台不在就算了 */ }
      }
    : baseLog

  // ---- 启动序 ①：单实例非接管锁（§0.5；锁有人占着 → 拒启打真话，绝不偷锁）----
  const lock = claimInstance(shellDir, { takeover: false })
  if (lock.stale) log(`单例闸：发现陈旧锁（持锁进程已死），按陈旧锁接管：${lock.lockFile}`)
  // 启动序 ②③ 起任何一步失败 → 摘掉自己的锁再抛（失败不留残锁堵下一扇门——非接管 claim 的对称动作）
  try {
    return await startShellBody({ opts, home, shellDir, lock, log })
  } catch (err) {
    try {
      if (instanceStillOwner(lock)) {
        rmSync(lock.lockFile, { force: true })
        log(`壳启动失败（${String(err?.message ?? err).slice(0, 120)}）：锁已摘，不留残锁。`)
      }
    } catch { /* 尽力 */ }
    throw err
  }
}

/** 启动序 ②之后的实体（锁已 claim；失败由 startShell 统一摘锁）。 */
async function startShellBody({ opts, home, shellDir, lock, log }) {
  // ---- 启动序 ②③：凭证（fail-closed）→ 配置（通道点名的凭证缺 → 拒启）----
  const { cfg, credentials } = loadShellConfig(home)
  for (const n of cfg._notes ?? []) log(n)
  log(`配置就位：port=${cfg.port}，通道 ${cfg.channels.map((c) => `${c.name}(${c.api}/${c.model})`).join('、')}；凭证 describe：${cfg.channels.map((c) => `${c.credential}=${credentials.describe(c.credential)}`).join('、')}（零值）。`)

  // 识海服务 token（index.js tokenFromFile 同款：0600 文件直读，删掉即轮换；不在 = 真话告警不拒启——
  // 服务可以比壳晚起；没有 token 的每一轮工具/段调用都会被 401 拒，/status 打真话）
  const serviceTokenFile = join(home, '.dsh-remember', 'service-token.json')
  const serviceToken = String(readJsonSafe(serviceTokenFile, {})?.token ?? '')
  if (!serviceToken) log(`识海服务 token 读不出（${serviceTokenFile}）——工具与八段调用会被 401 拒（fail-closed）；先起服务再说话。`)

  // ---- outage 旗标（批 E 的起止两行账先立位；恢复补告批 E）----
  const outageFile = join(shellDir, 'outage.json')
  const writeOutage = (code, note) => {
    try {
      atomicWriteJson(outageFile, { since: new Date().toISOString(), code, note: String(note ?? '').slice(0, 200) }, 0o600)
    } catch { /* 旗标写不动不挡回话（真话在日志） */ }
  }
  const clearOutage = () => {
    // R13-E2 复审 P2-1：落盘失败必须上抛——model-channel 的恢复闸（onRecover 失败保留
    // outageOn、下次成功补偿）靠这个 throw 咬合；吞错会让内存清旗而盘上旗残留（分叉）。
    const prev = readJsonSafe(outageFile, null)
    if (prev?.since) {
      atomicWriteJson(outageFile, { recoveredAt: new Date().toISOString(), lastSince: prev.since, lastCode: prev.code ?? '' }, 0o600)
    } else {
      rmSync(outageFile, { force: true })
    }
  }
  const readOutage = () => readJsonSafe(outageFile, null)

  // ---- 启动序 ④⑤⑥：总线 → 会话 → 通道 → 组装器/工具面 → 循环 ----
  const bus = createBus({ log })
  // Phase 8-B/C：子任务持久化存储（subtasks.json 原子写 + 启动恢复 running→interrupted）
  const subtaskStore = createSubtaskStore(join(shellDir, 'subtasks.json'), log)
  try { const rec = subtaskStore.recoverOnStart(); if (rec) log(`子任务恢复：${rec} 条 running 标记为 interrupted（重启未续跑，如实）`) } catch (err) { log(`子任务恢复失败（真话）：${String(err?.message ?? err).slice(0, 120)}`) }
  // 多智能体协作索引只保存批次/角色/子任务引用；报告正文仍以 subtasks.json 为事实来源。
  const collaborationStore = createCollaborationStore(join(shellDir, 'collaborations.json'), log)
  try { const rec = collaborationStore.recoverOnStart(); if (rec) log(`协作批次恢复：${rec} 条 running 标记为 interrupted（不伪装续跑）`) } catch (err) { log(`协作批次恢复失败（真话）：${String(err?.message ?? err).slice(0, 120)}`) }
  const sessions = createSessions({ shellDir, log, error: (m) => log(m) })
  const channel = createChannel({ cfg, credentials, log, onOutage: writeOutage, onRecover: clearOutage, fetchImpl: opts.fetchImpl })
  // 识海服务地址：缺省 12741（在役面）；测试经 opts.serviceUrl 指临时实例（startServer({home: 临时目录})）。
  const serviceUrl = String(opts.serviceUrl ?? 'http://127.0.0.1:12741').replace(/\/+$/, '')
  // R11 批 F（读文档/file_id 路）：OneBot HTTP 面——群文件的 ftn 直链绑发送者会话（机器人拉必
  // 400，她实测），正经下载路 = OneBot get_file（机器人自己会话服务端下载）。凭证读桥家 config。
  const bridgeHome0 = String(opts.bridgeHome ?? process.env.SHIHAI_BRIDGE_HOME ?? '').trim() || null
  const bridgeCfg0 = (() => {
    const bh = bridgeHome0 ?? ''
    if (!bh) return null
    const cf = join(bh, 'config.json')
    if (!existsSync(cf)) return null
    return readJsonSafe(cf, null)
  })()
  const taskboard = createTaskboard({ shellDir, log }) // M2.5/M3 任务卡系统（她与维护者共看同一块板）
  const tools = createTools({
    collaboration: () => collaborationOps, // 晚绑定：ops 在 tools 之后组装（executor 调用时解引用）
    serviceUrl,
    token: serviceToken,
    spill: sessions.spill,
    toolTimeoutMs: cfg.toolTimeoutMs,
    toolReceiptMaxBytes: cfg.toolReceiptMaxBytes,
    log,
    taskboard,
    repoRoot: resolveShellRepoRoot(), // 跨平台仓库根；pathname 在 POSIX 会被旧逻辑误删根斜杠
    // 2026-12-07 维护者批准（她的缺口提案·接法 1）：子任务终态 → 总线 proactive 任务对象 → proactive.run 叫醒她。
    // 与 urge 灯同一条通路（bus → shell:urge-proactive → proactive.run 单实现）；壳不写灯文件（单写者纪律）。
    onSubtaskDone: (rec) => {
      // 协作批次的多个 worker 由工作台聚合状态；避免每个角色完成都单独唤醒主会话。
      if (rec?.collaborationId) { log(`协作子任务终态已记账：${String(rec?.collaborationId)} / ${String(rec?.agentRole ?? 'worker')} / ${String(rec?.id ?? '?')}（由协作工作台聚合）`); return true }
      const token = 'subtask-' + String(rec?.id ?? '?')
      const head = String(rec?.status === 'completed' ? (rec.report ?? '') : (rec.error ?? '')).slice(0, 600)
      const secs = Math.round((Number(rec?.elapsedMs) || 0) / 1000)
      const text = rec?.status === 'completed'
        ? '子智能体 ' + String(rec?.id ?? '?') + ' 跑完了（' + (rec?.rounds != null ? rec.rounds + ' 轮 · ' : '') + secs + 's）。\n目标：' + String(rec?.goal ?? '').slice(0, 300) + '\n报告：\n' + (head || '（空报告——真话）')
        : '子智能体 ' + String(rec?.id ?? '?') + ' 失败了（' + secs + 's）。\n目标：' + String(rec?.goal ?? '').slice(0, 300) + '\n错误：' + (head || '（无错误文本）')
      const task = { v: 1, kind: 'proactive', id: 'proactive-' + token, at: Date.now(), scene: 'private:companion', target: '', payload: { text, from: '子智能体' }, originRefs: [token], priority: '子任务完成' }
      return bus.publish(task)
    },
    subtaskStore, // Phase 8-B/C：子任务持久化（tools.mjs 的 allocSubtaskId/persistSubtask 用）
    // M-C-1 子智能体（sub_task 工具的执行体）：独立上下文子循环——她派小弟干活/冷审核。
    // 子循环的模型调用全走同一熔断闸（preflight/record/checkTurn——她烧的每一分都在闸内）；
    // tools 闭包晚绑定（sub_task 运行时 tools 已组装完）；readonly 由 subloop 内部裁（写类全拒）。
    subTaskRunner: ({ goal, context, readonly, maxRounds, sid, depth, subtaskId, agentRole }) => {
      const role = getAgentRole(agentRole)
      return runSubLoop({
      channel,
      budgetGate,
      tools,
      // M-C 复审 F2-①：子循环的最小红线 system（**不是人格**——人格不设档案；这是纪律底线，
      // 与主循环 OS 段同族：账不撒谎/不越界。子智能体是工人，工人要有工规。）
      systemText: [
        '你是识海的子智能体（工人）：只做交给你的事，做完就交报告；账不撒谎，拿不准就说拿不准；不碰任务外的文件与数据。',
        role?.system || '',
      ].filter(Boolean).join('\n\n'),
      userText: [goal, context].filter(Boolean).join('\n\n'),
      maxRounds,
      readonly: Boolean(readonly || role?.readonly),
      allowedTools: role?.allowedTools ?? null,
      toolGuard: role ? (name, args) => agentToolGuard(role.id, name, args) : null,
      depth: Number(depth ?? 0),
      subtaskId: subtaskId ? String(subtaskId) : '',
      // 子循环消耗落 usage.jsonl（挂主 sid，note='subtask'）——预算回放不低估（M-C 复审缺口修复）
      onRecord: (row) => { try { sessions.appendUsage({ sid: sid ?? '', ...(subtaskId ? { subtaskId } : {}), ...row }) } catch (err) { log(`子循环落账失败（真话）：${String(err?.message ?? err).slice(0, 120)}`) } },
      log,
      now: () => Date.now(),
      })
    },
    onebot: bridgeCfg0?.onebotHttp ? { http: String(bridgeCfg0.onebotHttp).replace(/\/+$/, ''), token: String(bridgeCfg0.httpToken ?? '') } : null,
    bridgeHome: bridgeHome0, // R11 批 F 锁屏批：群记录工具的落账文件家
    // R11 批 F 二批：本地两件（眼/手）——look 截屏落 <shellDir>/looks/、act 鼠标键盘
    //（actEnabled 缺省开=维护者点名的能力；config actEnabled:false 关）。审计经 appendAudit。
    localTools: {
      actEnabled: cfg.actEnabled !== false,
      looksDir: join(shellDir, 'looks'),
      audit: (row) => appendAudit(shellDir, row),
    },
  })
  // 多智能体协作编排：所有角色仍通过 sub_task async 分支执行，沿用同一预算闸、usage 与子任务持久化。
  const collaborationOps = createCollaborationOps({
    store: collaborationStore,
    subtaskStore,
    dispatchSubtask: (args) => tools.runTool('sub_task', { ...args, mode: 'async' }),
    // 2026-12-07 修（她的验收报告「主智能体没有接收到团体的信息」）：批次终态聚合唤醒——每批一次 proactive 进主会话（不逐角色刷屏）
    notifyLead: (run, info) => {
      try {
        const agents = Object.entries(run?.agents ?? {}).filter(([k]) => k !== 'lead')
        const lines = agents.map(([k, a]) => '· ' + ({ research: '调研', execute: '执行', test: '测试', review: '审查', heal: '自愈' }[k] ?? k) + '：' + (a.status ?? '?') + (a.report ? '——' + String(a.report).slice(0, 120) : a.error ? '——' + String(a.error).slice(0, 120) : ''))
        const stageTxt = info?.afterHeal ? '（自愈后复核完成）' : info?.failed ? '（有角色失败/中断）' : '（各阶段结束）'
        const text = '协作批次 ' + String(run?.id ?? '?') + ' ' + stageTxt + '进入主控验收。\n' + lines.join('\n') + '\n——到协作工作台看完整报告，或让我按上面内容做最终汇总与验收。'
        bus.publish({ v: 1, kind: 'proactive', id: 'proactive-collab-' + String(run?.id ?? Date.now()), at: Date.now(), scene: 'private:companion', target: '', payload: { text, from: '协作工作台' }, originRefs: ['collab-' + String(run?.id ?? Date.now())] })
        log('协作批次唤醒主会话：' + String(run?.id ?? '?') + '（' + (info?.stage ?? '?') + '）')
      } catch (err) { log(`协作唤醒组装失败（真话）：${String(err?.message ?? err).slice(0, 120)}`) }
    },
    log,
  })
  // M-B-4 有界核心文档（**2026-12-06 纠偏修正**）：SOUL 撤出注入（人格不设档案——她的性格从账本
  // 长出来，说明书 L44/L128 初衷；盘上 SOUL.md 保留作她的自省本）。MEMORY.md 保留=纯索引+事实
  // （无人格内容），文件家 = <home>/soul/；首启写初值（已存在不覆盖）。
  const soulDir = join(home, 'soul')
  try {
    if (!existsSync(soulDir)) mkdirSync(soulDir, { recursive: true })
    const MEMORY_SEED = `# 核心记忆索引（每轮都带着——索引不是仓库，细节在账本）\n\n- 维护者的称呼与名字：账本 identity 条目为准（同伴）。\n- 家：识海壳(12742)+账本(12741)+桌面版；数据家 <数据家>/home。\n- 任务卡工具 task_card：action=create/list/update（updateAction=claim/done/…）。\n- 详细记忆都在账本里（recall 自动挂）；这里只放「忘了就会犯错」的事。\n`
    const soulFile = join(soulDir, 'SOUL.md')
    const memFile = join(soulDir, 'MEMORY.md')
    if (!existsSync(soulFile)) writeFileSync(soulFile, '# 自省本（不自动注入——人格由账本长出来，这里是她自己想写给自己看的地方）\n', 'utf8')
    if (!existsSync(memFile)) writeFileSync(memFile, MEMORY_SEED, 'utf8')
  } catch (err) {
    log(`SOUL/MEMORY 初值写失败（真话）：${String(err?.message ?? err).slice(0, 120)}——不挡启动（有文件就注入）。`)
  }
  const prompt = createPrompt({ serviceUrl, token: serviceToken, fetchImpl: opts.fetchImpl, soulDir })
  // R11 册级模型：册架元数据里的绑定（books-meta.json 的 model 字段）→ 每轮模型调用的偏好通道
  // （缺省 null = 跟随全局链；读失败回落 null——绑定面故障不挡回话）。
  const channelPref = (sid) => {
    try {
      const m = readBooksMeta(shellDir)[String(sid)]?.model
      return m ? String(m) : null
    } catch {
      return null
    }
  }
  // R11 批 F：图片入上下文——图源解析（[图:…] 占位 → 文件 → base64）。根 = shellDir + 桥家：
  // 占位路径是「家相对」的（photos/x = 壳 photos 或桥 photos；looks/x = 壳 looks）——根上再拼
  // photos/looks 会双层（生产实爆：她 look 的两张图「读不出」）。读不出 = null 如实。
  // R12 终审（群友实测「卡住然后突然运行」）：根列表补 DSH 侧桥家——图可能落在任一桥家
  //（壳侧 E:\数据\home 或 DSH 侧 <home>\.dsh），解析不到 = 占位符变纯文本 =
  // 她看不见图就用 look/act 截屏绕路（8 个动作的卡顿源头）。三根全覆盖。
  const imageRoots = [shellDir, join(home, '.dsh-qq-bridge'), join(homedir(), '.dsh', '.dsh-qq-bridge')]
  const imageOf = (ref) => {
    try {
      const clean = String(ref ?? '').replace(/\\/g, '/').replace(/\.\./g, '').replace(/^\/+/, '')
      if (!clean) return null
      for (const root of imageRoots) {
        const f = join(root, clean)
        if (!existsSync(f)) continue
        const st = statSync(f)
        if (!st.isFile() || st.size > 8 * 1024 * 1024) continue // 8MB 上限（D-5 同款）
        const buf = readFileSync(f)
        const media = /\.png$/i.test(f) ? 'image/png' : /\.gif$/i.test(f) ? 'image/gif' : /\.webp$/i.test(f) ? 'image/webp' : 'image/jpeg'
        return { media_type: media, base64: buf.toString('base64') }
      }
    } catch { /* 读不出 = null 如实 */ }
    return null
  }
  // M2.5 双维熔断闸：预算快照/回放/判定全在 budget.mjs（usage.jsonl 当日真源）；闸挂 loop 的
  // 三处模型调用前（主/压缩/重试）——BUDGET_TRIPPED 走 responder「通道活着、错在请求」族，
  // 人话原样进对话流，不触发断供竿。
  // M2.5 复审 P1 修正：budget.mjs 读传入对象的**顶层**字段——这里必须传 cfg.budget 段（sanitize 后必在），
  // 传整个 cfg 会让配置整段失效（提额/降额/关闸全部无效，生产恰被默认值掩盖的实案）。
  const budgetGate = createBudget({ cfg: cfg.budget, shellDir, log, now: () => Date.now() })
  // 批：接入范围闸——work 册只读识海。bookAccessOf 从册架元数据读 access 字段（缺省判定同 web.mjs L903：QQ 册/同伴册=mind，web 册=work）。
  const bookAccessOf = (sid) => {
    try {
      const meta = readBooksMeta(shellDir)
      return String(meta[String(sid)]?.access ?? (String(sid).startsWith('qq-') || sid === 'web-private-companion' ? 'mind' : 'work'))
    } catch { return 'mind' }
  }
  const loop = createLoop({ sessions, prompt, channel, tools, cfg, log, now: () => Date.now(), channelPref, imageOf, budgetGate, bookAccessOf })

  // R11 批 F（维护者「没有运行状态，我都不知道她到底在没在运行」）：循环在跑计数——
  // /web/session 带出 busy 旗，看册的人（尤其 QQ 册只读视图）实时知道她这轮有没有在跑。
  const activeTurns = { value: 0 }

  // 主乘客：message 事件 → 对话循环（同步应答制——任务对象经 bus.publish 的 value 交回 HTTP 面）。
  bus.register({
    name: 'shell:main-reply',
    type: 'message',
    action: (event) => {
      activeTurns.value += 1
      return loop.handleEvent(event).finally(() => { activeTurns.value -= 1 })
    },
  })

  /* ---------------- R6 壳批 C 追加：主动回话 + urge 灯钩子 + 身体托管挂载位（#30 / #37 甲案） ----------------
   * 本块为批 A 件的追加挂载位（零改动既有字节）；本批不切生产：
   *   · urge：cfg.urgeStatePath 缺省空 = 休眠（路径进配置不进稿；并存期 reach 在 DSH 侧照役，
   *     切换日壳才认灯）；拍为 unref 计时器，壳锁不在手（alive 假）下一拍自停——不留悬空拍。
   *   · 身体：SHIHAI_BODY_HOME / opts.bodyHome 显式点名身体家才起拍——缺省不挂
   *     （生产 .dsh-body 由 dsh-body v1 在役 tick，双写 state.json = 事故；切换 = 部署日）。
   *   · 消费点清单（config.mjs 头注口径的批 C 增量）：cfg.urgeStatePath → urge-hook.mjs（本块）；
   *     transport（桥侧指向）→ dsh-qq-bridge/lib/transport.js（部署日接线，本批模块+测试已备）。 */
  const proactive = createProactive({ loop, log, now: () => Date.now(), onReply: null }) // onReply 去向槽：部署日接桥私聊 deliver（本批只落日志+返回）
  bus.register({
    name: 'shell:urge-proactive',
    type: 'proactive',
    action: (task) => proactive.run(task),
  })
  const urge = createUrgeHook({
    cfg,
    bus,
    sessions,
    proactive,
    shellDir,
    log,
    now: opts.urgeNow ?? (() => Date.now()), // 测试注入口（生产缺省真钟；灯窗闸随 now 走，e2e 确定性用）
    alive: () => instanceStillOwner(lock),
    targetScene: String(opts.urgeTargetScene ?? '').trim(), // 测试/部署显式点名（缺省走会话账最近 qq-private 册解析）
  })
  urge.start({ intervalMs: opts.urgeIntervalMs })
  const bodyHomeOpt = String(opts.bodyHome ?? process.env.SHIHAI_BODY_HOME ?? '').trim()
  if (bodyHomeOpt) {
    const bodyHost = startBodyHost({
      bodyHome: bodyHomeOpt,
      log,
      now: () => Date.now(),
      intervalMs: opts.bodyTickMs,
      alive: () => instanceStillOwner(lock),
    })
    bodyHost.start({ immediate: true })
  } else {
    log('身体托管挂载位在、未接（本批不切生产）：SHIHAI_BODY_HOME / opts.bodyHome 点名身体家才起拍——生产 .dsh-body 归 v1 在役 tick。')
  }

  /* ---------------- R6 壳批 D 追加：Web 聊天页挂载位（#29，§五批 D；本块为批 A 件的追加，零改动既有字节） ----------------
   * 页面托管 GET / 与 /web（shell/web/index.html 单文件零依赖）——鉴权形状照识海服务 /ui 先例
   * （?token= 验签 → 派发会话 cookie → 出页面；无 token 401 真话页；token 文件
   * <shellDir>/web-token.json 0600，首启生成、删掉即轮换）。数据面 GET /web/session（册尾回放，
   * cookie 或 X-Shihai-Token 头）。cookie 名 shihai_shell_token 与服务的 shihai_token 刻意不同名
   * （cookie 不隔离端口，同主机两服务同名会互相踩）。/chat 仍走批 A 形状（页面显式传 scene，
   * 受众显式传参 §0.3）；路由细节与显示面纪律见 web.mjs 头注。
   * R8 壳批 D 延伸增量：模型密钥区（维护者点名的「配置 key 的地方」）——GET/POST /web/credentials
   * 挂同一条鉴权闸（cookie / X-Shihai-Token 头）；写面落 credentials.set()（重读现文件→merge→原子写
   * 0600）+ 内存同步。凭证对象是 createChannel 闭包持有的**同一引用**、每次调用现取（model-channel
   * attemptWithRetry），所以保存即**热生效**：不重建通道、不重启壳（依据见 web.mjs 头注「热生效」）。 */
  // R9 A线续作（M0-7）：健康测试结果缓存——server 建一份，mountWeb（换 key 的自动测试）与
  // mountModelsAdmin（test 路由/仪表盘徽章）共享：换 key 测试完，仪表盘徽章立刻同源反映。
  const healthCache = createHealthCache({})
  // R11 批 F 第一批：QQ 桥壳侧托管（桥本体出 DSH 宿主——维护者「直接关 DSH 跑测试」）。
  // 门与身体托管同款点名式：SHIHAI_BRIDGE_HOME / opts.bridgeHome 点名桥家才起拍；DSH 侧桥在役时不设（不双开）。
  const bridgeHomeOpt = String(opts.bridgeHome ?? process.env.SHIHAI_BRIDGE_HOME ?? '').trim()
  let bridgeHost = null
  if (bridgeHomeOpt) {
    try {
      bridgeHost = createBridgeHost({ bridgeHome: bridgeHomeOpt, log, looksDir: join(shellDir, 'looks') })
      bridgeHost.start()
    } catch (err) {
      bridgeHost = null
      log(`桥托管起失败（真话）：${String(err?.message ?? err).slice(0, 160)}——桥不在役，QQ 面不通（DSH 侧桥也没起的话）`)
    }
  } else {
    log('桥托管挂载位在、未接：SHIHAI_BRIDGE_HOME / opts.bridgeHome 点名桥家才起拍——DSH 侧桥在役时不设（不双开）。')
  }

  /* ---------------- R12 批 B：主动子系统（阶段 B 观察模式——observer→intent→decision→audit，零外发） ----------------
   * 门与身体/桥同款：cfg.proactive.enabled === true 才构造（缺省关——缺配置=关闭，设计书 §13）。
   * 观察模式铁律（评审约束 B 的实现面）：管线到 decision 为止——approve 也只进意图账与审计账，
   * **delivery 模块在阶段 B 不存在**，结构上不可能外发；零外发由独立测试断言（桥投递调用计数零）。
   * 灯源路径零改动（拍板 1）：本块不碰 urge-hook/parseUrge/markConsumed/TRIGGER_URGE 任何字节。 */
  const proCfg = cfg.proactive ?? {}
  let proactiveSystem = null
  if (proCfg.enabled === true) {
    try {
      const proDir = join(shellDir, 'proactive')
      const intentStore = createIntentStore({ dir: proDir, log, now: () => Date.now() })
      const audit = createAudit({ dir: proDir, log, now: () => Date.now() })
      const decision = createDecision({ cfg: proCfg, log, now: () => Date.now() })
      const proStateFile = join(proDir, 'control.json')
      const readProState = () => readJsonSafe(proStateFile, { v: 1, paused: false, watermark: 0 })
      // A+：观察器的服务面命名常量——observer（只读 recallOpen）与管线（写入 rememberCuriosity）共用
      const proService = {
        // 记忆源：/recall?kind=open（未结事=约定与未完成话题的账面形态）。受众不覆盖——
        // 节点自带的 audience 字段交给 observer 做分域纪律（约束 A：群证据不转私聊意图）。
        recallOpen: async () => {
          const r = await fetch(`${serviceUrl}/recall?kind=open&limit=10`, { headers: { 'X-Shihai-Token': serviceToken } })
          if (!r.ok) throw new Error(`/recall ${r.status}`)
          const j = await r.json()
          return Array.isArray(j?.items) ? j.items : (Array.isArray(j) ? j : [])
        },
        // A+（好奇自动捕获）：观察器的捕获候选由管线层执行写入——observer 零副作用纪律不破。
        // 同主题再写 = 惦记 +1（recordCuriosity 合并语义自带去重）；失败记观察不重试。
        rememberCuriosity: async ({ context, text }) => {
          const r = await fetch(`${serviceUrl}/remember`, {
            method: 'POST',
            headers: { 'X-Shihai-Token': serviceToken, 'Content-Type': 'application/json' },
            body: JSON.stringify({ cwd: '', sessionId: '', text, kind: 'curiosity', context }),
          })
          if (!r.ok) throw new Error(`/remember ${r.status}`)
          const j = await r.json()
          return { ok: Boolean(j?.ok), id: String(j?.id ?? ''), note: String(j?.note ?? '') }
        },
      }
      const observer = createObserver({
        cfg: proCfg,
        sessions,
        service: proService,
        log,
        now: () => Date.now(),
        alive: () => instanceStillOwner(lock),
        watermark: { get: () => Number(readProState().watermark) || 0 },
      })

      let proScanning = false
      async function proactiveScanOnce() {
        if (proScanning) return // R12 批 B（评审焦点：并发扫描幂等）——上一拍没走完本拍跳过
        proScanning = true
        try {
        const st = readProState()
        if (st.paused === true) {
          audit.recordObservation([{ source: 'observer', why: '人工暂停中——本轮扫描跳过（§12 紧急暂停优先于一切）' }])
          return
        }
        const scan = await observer.scan()
        const targetScene = scan.targetScene
        // 会话活性（R3 用）：目标册最近 5 分钟有落账 = 实时对话进行中。
        let liveConversation = false
        try {
          if (targetScene) {
            const sid = sessions.sidFor({ channel: 'qq', scene: targetScene })
            const rows = sessions.deriveRows(sid).rows
            const lastAt = rows.length ? Number(rows[rows.length - 1].at) || 0 : 0
            liveConversation = Date.now() - lastAt < 5 * 60_000
          }
        } catch { /* 读不出按不活跃算（决策侧还有窗口/冷却闸） */ }
        // 证据预检（R4）：引用可解析性——memory 节点 id 非空、session 引用带 @。
        let sentToday = 0 // 阶段 B 恒 0（零外发）——阶段 D 接 deliveries 账后改读真账
        let lastSentAt = 0
        for (const c of scan.candidates) {
          const evidenceOk = c.reason.evidenceRefs.every((ref) => String(ref ?? '').length > 0)
          const created = intentStore.create({ ...c, expiresAt: Date.now() + 48 * 3600_000 })
          if (!created.created) {
            audit.recordObservation([{ source: c.source, why: `意图去重跳过：${created.why}` }])
            continue
          }
          audit.recordObservation([{ source: c.source, why: `候选成立 → 意图 ${created.intent.id}（${c.reasonCode}，证据 ${c.reason.evidenceRefs.join('/')}）` }])
          // 过期先行（§4：超 expiresAt → expired——在决策前关掉）
          if (Date.now() > created.intent.expiresAt) {
            intentStore.transition(created.intent.id, 'expired')
            audit.recordExpiry(created.intent.id)
            continue
          }
          const pendingForTarget = intentStore.list({ status: 'approved' }).filter((i) => i.target.scene === targetScene).length
          const d = decision.decide(created.intent, { liveConversation, sentToday, lastSentAt, evidenceOk, pendingForTarget, paused: st.paused === true })
          audit.recordDecision(d)
          if (d.result === 'approve') {
            // 观察模式终点：approve 只落意图状态与审计——**无 delivery 可调**（结构零外发）。
            intentStore.transition(created.intent.id, 'approved', { decision: d })
            log(`主动子系统：意图 ${created.intent.id} 批准（观察模式——只记账不发送，理由：${c.reason.summary.slice(0, 40)}）`)
          } else if (d.result === 'defer') {
            intentStore.transition(created.intent.id, 'deferred', { decision: d, notBefore: d.notBefore })
            log(`主动子系统：意图 ${created.intent.id} 延迟（${d.reasonCodes.join('/')}）`)
          } else {
            intentStore.transition(created.intent.id, 'rejected', { decision: d })
            log(`主动子系统：意图 ${created.intent.id} 拒绝（${d.reasonCodes.join('/')}）`)
          }
        }
        // A+（好奇自动捕获）：观察器的捕获候选 → 记忆写入（管线层执行——observer 零副作用纪律不破）。
        // 同主题 recordCuriosity 合并（+1 次数）；失败只记观察不重试（水位过后不重复扫描）。
        // R12 终审修正（独立审核员阻断项①）：写入面是 proService（此前误写 service——ReferenceError
        // 被 catch 吞掉伪装成网络失败，捕获 100% 失效）；上限与 observer 的 capturePerScan 同源。
        const captureCap = Math.max(1, Number(proCfg.curiosityCaptureMax) || 2)
        for (const cap of (scan.captures ?? []).slice(0, captureCap)) {
          try {
            if (typeof proService.rememberCuriosity !== 'function') throw new Error('rememberCuriosity 不在场')
            const w = await proService.rememberCuriosity({ context: cap.context, text: cap.text })
            audit.recordObservation([{ source: 'curiosity-capture', why: `捕获${w.ok ? '写入' : '未写入'}：${cap.text.slice(0, 60)}（证据 ${cap.evidenceRefs.join(',')}）` }])
          } catch (err) {
            audit.recordObservation([{ source: 'curiosity-capture', why: `写入失败（${err?.name ?? 'Error'}: ${String(err?.message ?? err).slice(0, 60)}）——不重试，下轮水位过不回来` }])
          }
        }
        audit.recordObservation([{ source: 'observer', why: `扫描完成：候选 ${scan.candidates.length}，观察 ${scan.observations.length} 条，跳过 ${scan.skipped.length} 条${scan.candidates.length ? '' : '（本轮零候选）'}` }])
        // 水位推进（会话源只看新行）
        try {
          atomicWriteJson(proStateFile, { ...st, watermark: Date.now() }, 0o600)
        } catch { /* 水位写失败不致命——下轮重复扫描靠 dedupe 兜 */ }
        } finally { proScanning = false }
      }

      proactiveSystem = {
        scanOnce: proactiveScanOnce,
        // 人工暂停/恢复（§12 控制 1/2）：写 control.json + 审计留痕——web 面只调把手不落笔
        //（web.mjs 的 D0-4 单写不变量不动：它的唯一 atomicWriteJson 仍是 web-token）。
        setPaused: (paused) => {
          const cur = readProState()
          atomicWriteJson(proStateFile, { ...cur, paused: paused === true, pausedAt: Date.now() }, 0o600)
          audit.recordObservation([{ source: 'control', why: paused ? '维护者暂停主动子系统（§12 紧急暂停——优先于队列与重试）' : '维护者恢复主动子系统' }])
          log('主动子系统：维护者' + (paused ? '暂停' : '恢复') + '（§12 人工控制，已留审计）。')
        },
        describe: () => ({ mounted: true, mode: proCfg.mode, deliveryEnabled: proCfg.deliveryEnabled, groupEnabled: proCfg.groupEnabled, counts: intentStore.counts(), today: audit.today(), paused: readProState().paused === true }),
        scanTimer: null,
      }
      const proTimer = setInterval(() => {
        proactiveScanOnce().catch((err) => log(`主动子系统扫描异常（真话）：${String(err?.stack ?? err?.message ?? err).slice(0, 200)}`))
      }, Math.max(60_000, Number(proCfg.scanIntervalMs) || 600_000))
      if (typeof proTimer.unref === 'function') proTimer.unref()
      proactiveSystem.scanTimer = proTimer
      log(`主动子系统挂载（阶段 B 观察模式）：scan 每 ${Math.round((Number(proCfg.scanIntervalMs) || 600_000) / 60000)} 分钟一拍——零外发（approve 只进观察记录，delivery 模块不存在）。`)
    } catch (err) {
      proactiveSystem = null
      log(`主动子系统挂载失败（真话）：${String(err?.stack ?? err?.message ?? err).slice(0, 200)}——观察模式不上了（旧路径零影响）。`)
    }
  } else {
    log('主动子系统挂载位在、未接：cfg.proactive.enabled=true 才构造（阶段 B 观察模式缺省关）。')
  }
  const web = mountWeb({
    subtaskStore,
    collaborationOps,
    // Phase 10-A：网页派活 = 转发到 tools 的 sub_task async 分支（统一 alloc/persist，避免双 ID）
    subTaskRunner: (args) => tools.runTool('sub_task', { ...args, mode: 'async' }),
  shellDir, serviceToken, serviceUrl, log, cfg, credentials, healthCache,
  bridgeStatus: bridgeHost ? () => bridgeHost.status() : null,
  budgetStatus: () => budgetGate.status(),
  taskboardOps: () => taskboard,
  // M2.5 任务卡「认领即触发」：claim 后把任务目标注入同伴册对话轮——她带任务上下文
  // 开干（工具循环真执行，busy 亮，干完用 task_card 标 done）。fire-and-forget：
  // 不 await（claim 响应立回，执行在后台跑，运行态看 /web/session 的 busy 旗）。
  taskRunner: (text, targetSid) => {
    // v1.8.1 派给会话：targetSid（web 家族 sid）→ channel 反推（web-<nonce> / web）——
    // 空目标 = 默认同伴册；QQ 册只读不派（syncComposer 同款语义，任务执行只在可聊册）。
    // R13-E12（P2-1 修复面复审）：反解权威源 = books-meta 登记的 channel（R13-E1 消歧后
    // 有损族 sid 含哈希后缀，正则反推失效——中文册任务卡曾静默改跑默认册）；旧正则只对
    // 无损族兜底。
    let channel = 'web'
    let metaChannel = null
    try { metaChannel = readBooksMeta(shellDir)[String(targetSid ?? '')]?.channel } catch { /* meta 读不出走兜底 */ }
    if (metaChannel) channel = String(metaChannel)
    else {
      const m = String(targetSid ?? '').match(/^web-(.+)-private-companion$/)
      if (m) channel = `web-${m[1]}`
    }
    const evt = {
      v: 1,
      id: `task-run-${Date.now()}-${randomBytes(4).toString('hex')}`,
      at: Date.now(),
      kind: 'message',
      channel,
      scene: 'private:companion',
      from: '维护者',
      origin: 'companion',
      text,
    }
    handleEventSync(evt).catch((err) => log(`任务卡触发执行失败：${String(err?.stack ?? err?.message ?? err).slice(0, 200)}`))
  },
  // v2.0 设置中心：读现行 config + 分段写 config.json（sanitize 后热更新 budget 实例）
  settingsOps: () => ({
    apply: (patch) => {
      const cur = readJsonSafe(join(shellDir, 'config.json'), {}) ?? {}
      const merged = { ...cur }
      if (patch.budget && typeof patch.budget === 'object') merged.budget = { ...(cur.budget ?? {}), ...patch.budget }
      if (patch.exec && typeof patch.exec === 'object') {
        if (patch.exec.toolTimeoutMs != null) merged.toolTimeoutMs = Number(patch.exec.toolTimeoutMs)
        if (patch.exec.toolReceiptMaxBytes != null) merged.toolReceiptMaxBytes = Number(patch.exec.toolReceiptMaxBytes)
      }
      const clean = sanitizeConfig(merged)
      atomicWriteJson(join(shellDir, 'config.json'), clean)
      budgetGate.applyCfg(clean.budget)
      log(`设置中心：config.json 已更新（budget=${JSON.stringify(clean.budget)}）。`)
      return { needRestart: false, budgetStatus: budgetGate.status() }
    },
  }),
  // v2.0 记忆面板：MEMORY.md 读写（soulDir 是唯一写面——与 prompt 注入同源）
  memoryOps: () => ({
    read: () => {
      const f = join(soulDir, 'MEMORY.md')
      let text = ''
      try { text = existsSync(f) ? readFileSync(f, 'utf8') : '' } catch { text = '' }
      return { text, path: f }
    },
    write: (text2) => {
      const f = join(soulDir, 'MEMORY.md')
      writeFileSync(f, String(text2 ?? ''), 'utf8')
      log('记忆面板：MEMORY.md 已更新（下一轮生效——prompt 每轮重读）。')
      return { ok: true, chars: String(text2 ?? '').length }
    },
  }),
  busyOf: () => activeTurns.value > 0,
  proactive: proactiveSystem })

  /* ---------------- R8 壳模型管理：模型管理路由挂载（范围 B；维护者原话「界面专门配置模型」） ----------------
   * 四条路（GET /web/channels · POST /web/channels/primary|models|channels）走 web.mjs 暴露的**同一条**
   * web-token 闸（单实现）；写回 <shellDir>/config.json（atomicWriteJson）后对 cfg.channels **原地变异**
   * ——createChannel 捕获的数组引用不换、candidateOrder 每轮现读（model-channel.mjs:326/:414），
   * 设主力/加改通道热生效，不重启壳；凭证面 credentialRef→yaml refs（只读）/本地→credentials.json
   * 优先级解析（shell/lib/dsh-credentials.mjs，model-channel:370 现取语义零改动）。 */
  const modelsAdmin = mountModelsAdmin({
    shellDir,
    cfg,
    credentials,
    configPath: join(shellDir, 'config.json'),
    log,
    authed: web.authed ?? (() => false),
    healthCache, // R9 A线续作：与 mountWeb 共享同一份 M0-7 健康缓存
  })

  /* ---------------- HTTP 面 ---------------- */

  const startedAt = Date.now()

  function health() {
    const probe = join(shellDir, `.health-probe-${process.pid}.json`)
    let sessionsWritable = false
    let sessionsMs = 0
    try {
      const t0 = Date.now()
      atomicWriteJson(probe, { at: t0, probe: true }, 0o600)
      sessionsWritable = readJsonSafe(probe, null)?.at === t0
      sessionsMs = Date.now() - t0
      try {
        rmSync(probe, { force: true })
      } catch { /* 删不掉不算失败 */ }
    } catch {
      sessionsWritable = false
    }
    const lockOwned = instanceStillOwner(lock)
    return {
      ok: lockOwned && sessionsWritable,
      at: new Date().toISOString(),
      checks: {
        process: { ok: true, pid: process.pid, uptimeMs: Date.now() - startedAt },
        lock: { ok: lockOwned, lockFile: lock.lockFile },
        sessionsWritable: { ok: sessionsWritable, ms: sessionsMs },
        serviceToken: { ok: Boolean(serviceToken), note: serviceToken ? '在（describe 语义，零值）' : '读不出——工具与八段会被 401 拒' },
      },
    }
  }

  function status() {
    let usageTail = null
    try {
      const raw = existsSync(join(shellDir, 'usage.jsonl')) ? String(statSync(join(shellDir, 'usage.jsonl')).size) : ''
      usageTail = raw ? { bytes: Number(raw) } : null
    } catch { /* ignore */ }
    return {
      ok: true,
      at: new Date().toISOString(),
      home,
      shellDir,
      lock: { lockFile: lock.lockFile, owned: instanceStillOwner(lock) },
      bus: bus.snapshot(),
      channels: channel.snapshot(),
      outage: readOutage(),
      sessions: sessions.list(),
      heartbeatAt: lastHeartbeatAt,
      usage: usageTail,
      transport: cfg.transport, // 批 C 消费（桥 transport 指向），本批只存
      urgeStatePath: cfg.urgeStatePath, // 批 C 消费，本批只存
    }
  }

  /** 同步应答制：等任务对象，超 syncTimeoutMs 打真话（循环转完账照落——不假装超时=没发生）。 */
  async function handleEventSync(event) {
    const pending = bus.publish(event) // 失败可见在 results 里；publish 本身不 reject，后台继续走
    const winner = await Promise.race([
      pending.then((r) => ({ r })),
      new Promise((resolve) => setTimeout(() => resolve(null), cfg.syncTimeoutMs)),
    ])
    if (!winner) {
      return { v: 1, ok: false, code: 'SYNC_TIMEOUT', note: `同步等待超 ${cfg.syncTimeoutMs}ms——这轮还在后台走，回话以会话账为准（真话：现在还没回上）。` }
    }
    const r = winner.r
    if (r.duplicate) return { v: 1, ok: false, code: 'DUPLICATE_EVENT', note: '同一事件已经走过一轮（事件 id 幂等去重，查原始账）。' }
    const main = (r.results ?? []).find((x) => x.name === 'shell:main-reply')
    if (!main) return { v: 1, ok: false, code: 'NO_HOOK', note: `没有钩子接住 kind=${event?.kind}（失败可见，L244）。` }
    if (!main.ok) return { v: 1, ok: false, code: main.code ?? 'HOOK_THREW', note: main.error ?? '' }
    return main.value
  }

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const path = url.pathname.replace(/\/+$/, '') || '/'
    const method = String(req.method ?? 'GET').toUpperCase()
    try {
      if (method === 'GET' && path === '/health') {
        send(res, 200, health())
        return
      }
      if (method === 'GET' && path === '/status') {
        send(res, 200, status())
        return
      }
      if (method === 'POST' && (path === '/hook/qq' || path === '/chat')) {
        const raw = await readBody(req)
        let body = {}
        try {
          body = raw ? JSON.parse(raw) : {}
        } catch {
          send(res, 400, { ok: false, error: '发过来的不是 JSON' })
          return
        }
        // R9 壳批 D-1 追加（新册调用面，零改动既有字节）：/chat 可选 book 字段（[A-Za-z0-9_-]{1,64}）。
        // 合成事件对象的既有字面量一个字节不动（它不带 book），所以先在这里记下；合成后拼进 channel
        // ——channel=`web-<book>` 经 sessions.sidFor 派生 sid=`web-<book>-private-companion`
        // （sessions.mjs open 首轮开新册；聊天页「+新册」按钮走这条）。只认 web 家族拼法，
        // 别家册（qq-*）零触达；不带 book / 形状不对 = 空 webBook，channel 保持 'web'（默认册）。
        const webBook = path === '/chat' && isObj(body) && typeof body.book === 'string'
          ? (body.book.trim().match(/^[A-Za-z0-9_-]{1,64}$/)?.[0] ?? '')
          : ''
        if (path === '/chat') {
          // Web 最小口子：合成事件对象走同一循环（批 D 换单页；solo 场、同伴亲口）。
          body = {
            v: 1,
            id: `web-${Date.now()}-${randomBytes(4).toString('hex')}`,
            at: Date.now(),
            kind: 'message',
            channel: 'web',
            scene: isObj(body) && typeof body.scene === 'string' && body.scene ? body.scene : 'solo',
            from: '维护者',
            text: String(isObj(body) ? body.text ?? '' : ''),
            origin: 'companion',
          }
        }
        if (webBook) {
          body.channel = `web-${webBook}`
          // R13-E12（P2-1 修复面复审）：新册登记 channel 到 books-meta——taskRunner 反解
          // sid→channel 的权威来源。sidFor 消歧后（R13-E1）有损族 sid≠可逆编码，正则反推
          // 对中文册名失效（复审实锤：任务卡静默改跑默认册）；建册即登记，反解零猜。
          // 登记失败不挡递话——taskRunner 有无损族正则兜底。
          try {
            const sid0 = sessions.sidFor({ channel: body.channel, scene: body.scene })
            const meta0 = readBooksMeta(shellDir)
            if (!meta0[sid0]?.channel) {
              meta0[sid0] = { ...(meta0[sid0] ?? {}), channel: body.channel }
              writeBooksMeta(shellDir, meta0)
            }
          } catch { /* 登记失败不挡递话 */ }
        }
        // R11 批 F 修复（她实测「图我这边读不出来」）：QQ 图片消息的占位符归一——桥把图存盘后
        // 写「[图片已存] E:\…\photos\p-xxx.png」纯文本行，图片管线认的是「[图:photos/p-xxx.png]」
        // 占位符（rowsToHistory → imageOf → base64 进模型）。ingest 侧把前者翻译成后者，
        // 图片才能真正进她的眼；桥家 photos 目录在 imageOf 的根列表里（桥家相对引用）。
        if (isObj(body) && typeof body.text === 'string' && body.text.includes('[图片已存]')) {
          body.text = body.text.replace(/\[图片已存\][^\n\r]*?photos[\\/]+([^\\\r\n/]+?\.(?:png|jpg|jpeg|gif|webp))/gi, (m, name) => `[图:photos/${name}]`)
        }
        if (!isObj(body)) {
          send(res, 400, { ok: false, error: '事件对象不是 JSON 对象' })
          return
        }
        // 值域校验在总线分发之前（§0.1 契约 1：壳不发明第三种消息形状；kind 出值域 = 真话，不是 NO_HOOK）。
        const bad = validateEvent(body)
        if (bad) {
          send(res, 200, { v: 1, kind: 'reply', ok: false, code: 'INVALID_EVENT', at: Date.now(), scene: String(body.scene ?? ''), payload: { text: '' }, originRefs: [], note: bad })
          return
        }
        const reply = await handleEventSync(body)
        send(res, 200, reply)
        return
      }
      // R6 壳批 D 追加：Web 聊天页路由（GET / 与 /web 页面托管 + GET /web/session 册尾回放）——
      // 批 A 件的追加挂载位；web.handle 只认自己的路，不是则返回 false 继续走批 A 面 / 404。
      if (await web.handle(req, res, { url, path, method })) return
      // R8 壳模型管理：模型管理路由（/web/channels*）——不是则返回 false 走 404。
      if (await modelsAdmin.handle(req, res, { path, method })) return
      send(res, 404, { ok: false, error: `没有这条路：${path.slice(0, 80)}` })
    } catch (err) {
      log(`请求处理异常 ${method} ${path}：${String(err?.stack ?? err?.message ?? err).slice(0, 400)}`)
      try {
        // R10A-06（P3）：兜底 500 只给 err.code + 人话——err.message 会带 ENOENT 全路径等内部形状，
        // 不出闸；全量堆栈已在相邻 log 行进日志。
        send(res, 500, { ok: false, error: `壳内部错误（${String(err?.code ?? '异常')}）——详情在壳日志。` })
      } catch { /* 连接已断 */ }
    }
  }

  const port = Number(opts.port ?? cfg.port ?? 12742)
  const host = String(opts.host ?? '127.0.0.1')
  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      log(`请求分发异常：${String(err?.stack ?? err?.message ?? err).slice(0, 400)}`)
      try {
        // R10A-06（P3）：兜底 500 只给 err.code + 人话——err.message 会带 ENOENT 全路径等内部形状，
        // 不出闸；全量堆栈已在相邻 log 行进日志。
        send(res, 500, { ok: false, error: `壳内部错误（${String(err?.code ?? '异常')}）——详情在壳日志。` })
      } catch { /* 连接已断 */ }
    })
  })
  await new Promise((resolveListen, rejectListen) => {
    const onError = (err) => rejectListen(err) // EADDRINUSE 等原样上抛——真话（§0.5）
    server.once('error', onError)
    server.listen(Number.isFinite(port) && port > 0 ? port : 0, host, () => {
      server.off?.('error', onError)
      resolveListen()
    })
  })
  const actualPort = server.address()?.port ?? port
  log(`壳起：http://${host}:${actualPort}（home=${home}，shellDir=${shellDir}）——单实例锁 ${lock.lockFile}（非接管式 claim${lock.stale ? '，接管了陈旧锁' : ''}）；凭证 fail-closed 在位（describe：${cfg.channels.map((c) => `${c.credential}=${credentials.describe(c.credential)}`).join('、')}）。`)

  /* ---------------- 心跳（#32：看门狗 healthCheck 输入；每 60s 原子写） ---------------- */

  let lastHeartbeatAt = null
  let stopped = false
  const beat = () => {
    if (stopped) return
    try {
      lastHeartbeatAt = new Date().toISOString()
      atomicWriteJson(join(shellDir, 'shell-heartbeat.json'), { at: lastHeartbeatAt, pid: process.pid, port: actualPort }, 0o600)
    } catch { /* 心跳写不动不挡回话（真话在日志） */ }
  }
  beat()
  const beatTimer = setInterval(beat, 60_000)
  if (typeof beatTimer?.unref === 'function') beatTimer.unref()

  async function close() {
    stopped = true
    try {
      bridgeHost?.dispose() // R11 批 F：桥托管对称收尾（transport 摘牌 + OneBot 关）
    } catch { /* ignore */ }
    try {
      clearInterval(beatTimer)
    } catch { /* ignore */ }
    try {
      server.closeIdleConnections?.()
    } catch { /* 老版本 Node 没有就不理 */ }
    await new Promise((resolveClose) => {
      try {
        server.close(() => resolveClose())
      } catch {
        resolveClose()
      }
    })
    // 干净停机：锁是自己的就摘（非接管式 claim 的对称动作，同 service/server.mjs 收尾）。
    try {
      if (instanceStillOwner(lock)) {
        rmSync(lock.lockFile, { force: true })
        log('壳停：锁已摘')
      } else {
        log('壳停：锁已易主，不动它')
      }
    } catch (err) {
      log(`壳停：摘锁失败（${String(err?.message ?? err).slice(0, 120)}）`)
    }
  }

  return { port: actualPort, host, close, cfg, credentials, bus, sessions, channel, tools, prompt, loop, shellDir, proactive: proactiveSystem,home, log, bridgeHost }
}

/* ---------------------------------------------------------------- main（直接运行时） */

async function main() {
  const shell = await startShell({ echo: true })
  const stop = async () => {
    try {
      await shell.close()
    } finally {
      process.exit(0)
    }
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  console.log(`[shihai-shell] listening on http://${shell.host}:${shell.port}（壳数据：<home>/shihai-shell/；账本永远只在 12741——壳零触碰，§0.4）`)
}

const thisFile = (() => {
  try {
    return fileURLToPath(import.meta.url)
  } catch {
    return ''
  }
})()
const invoked = process.argv[1] ? resolve(process.argv[1]) : ''
const sameFile = (a, b) => (process.platform === 'win32' ? String(a).toLowerCase() === String(b).toLowerCase() : a === b)
if (thisFile && invoked && sameFile(thisFile, invoked)) {
  main().catch((err) => {
    console.error(`[shihai-shell] 启动失败：${String(err?.message ?? err)}`)
    process.exit(1)
  })
}
