/**
 * lib/transport.js —— 桥换轴双模式（R6 壳批 C · 通道收编，施工稿 §2.6 #28 / §2.1 注 / §0.5 契约 5 / §0.11）。
 *
 * 本批（壳批 C）只落模块 + 测试，**桥现役配置不切换、index.js 零接线**：切换 = 部署日，
 * 回滚门 = 桥配置 transport 一行切回 'dsh'（§6.3 批内回滚）。index.js 与 helpers 的收发闸
 * ——白名单、@点名闸、气泡拆分、补抄、表情包、发图、心跳、认领链六版事故史资产——逐字不动。
 *
 * ── 双模式是什么 ──
 *   dsh 模式（现行为原样）：pending.mark（先挂起再递话）→ sessionController.prompt 递进宿主
 *     会话 → 认领链盯 assistant 事件发回（认领链在 index.js，本模块不碰）。请求形状逐字继承：
 *     { requestId, sessionId, mode:'queue', content:[{type:'text',text}], clientTimeZone:'Asia/Shanghai' }
 *     + AbortSignal.timeout(30000)；失败 pending.fail(key) + seenRecently.unsee(mid)（批 D8① 语义）。
 *   shell 模式（同步应答制，§2.1 注）：收→POST 壳 /hook/qq（事件对象 v:1）→ 同步等任务对象
 *     → 回话即发（气泡照 splitBubbles 走 deliver，部署日接线）。挂起/认领链不启用——
 *     echo 早到竞态 / 盲认领 / 中间轮吃挂起整族事故**结构性消失**（R1B-06 待核项在壳模式不存在）；
 *     HTTP 200 = 送达责任交回桥；超时/失败 = 桥按真话记「没回上」走补告（§3.3 回）。壳侧同步
 *     应答超时默认 120s（cfg.syncTimeoutMs，壳侧同键同值——两边一份口径，桥侧只读自己的配置）。
 *
 * ── 一场一 transport（§0.5 契约 5 后半）──
 *   QQ 通道同一时刻只有一个 transport 在役：模块级登记表按 channel 键守门，第二个同键 transport
 *   → TransportConflictError 拒立（宁拒不带病）；dispose() 摘牌（配置切换/热重载的对称动作）。
 *   壳模式下桥的挂起/资格队照旧落盘跨重启（§0.5：存量数据不清理，dsh 模式切回来还能认）。
 *
 * ── 挂载位预留（本批不接线；部署日 index.js 侧 ≈ 一行 + 两处调用点换轴）──
 *   ① import { createTransport } from './lib/transport.js'
 *   ② createBridge 内：const transport = createTransport({ mode: cfg.transport, cfg, log,
 *      sessionController, pending, seenRecently })（cfg.transport 缺省 'dsh' = 现行为零变化）
 *   ③ 私聊递话块（index.js L1655–1671）/ 群 @ 递话块（L1727–1744）按 transport.mode 分流：
 *      dsh → await transport.forward({ kind, sid, line, userId, groupId, mid })
 *      shell → const task = await transport.forward({ event }) 后按 task.payload.text 走 deliver
 *   本文件不改任何一处的闸语义；认领链只服务 dsh 模式，shell 模式下它自然失业（无挂起可认）。
 *
 * 隐私：本文件不落任何 QQ 号/昵称/聊天原文；一切身份字段由调用方传入，测试用形号码。
 */

/** dsh 模式递话的硬超时（index.js 现值原样：AbortSignal.timeout(30000)——逐字继承，不做可配）。 */
export const PROMPT_TIMEOUT_MS = 30_000
/** shell 模式同步应答超时缺省（§2.1 注：默认 120s，可配；与壳侧 syncTimeoutMs 同口径）。 */
export const SHELL_SYNC_TIMEOUT_MS = 120_000
/** shell 面缺省地址（壳-施工稿 §3.1 端口约定 12742；部署日由桥配置点名）。 */
export const SHELL_DEFAULT_URL = 'http://127.0.0.1:12742'

export const TRANSPORT_MODES = ['dsh', 'shell']

export class TransportConflictError extends Error {}

/** 模式归一：只认 'dsh' | 'shell'；其他值拒立（宁拒不带病——回滚门=一行配置，打错字必须响）。 */
export function normalizeMode(v) {
  const m = String(v ?? 'dsh').trim() || 'dsh'
  if (!TRANSPORT_MODES.includes(m)) {
    throw new Error(`transport 模式不认得：${m.slice(0, 20)}（只认 dsh | shell；dsh 模式永远留着当回滚门，§0.5）`)
  }
  return m
}

/** 同一时刻一场一 transport 的进程级登记表（channel → transport 实例；桥一进程一场的缺省账）。 */
const DEFAULT_REGISTRY = new Map()

/**
 * createTransport({ mode, cfg, log, sessionController, pending, seenRecently, fetchImpl, channel, registry })
 * → { mode, channel, forward(input), describe(), dispose() }。
 *   · dsh 模式依赖 sessionController + pending（+seenRecently 供 unsee）；缺 → 拒立。
 *   · shell 模式依赖 fetchImpl（缺省全局 fetch）；shellUrl/syncTimeoutMs 从 cfg 读（缺省见上）。
 *   · registry：一场一锁的登记表（缺省进程级单表——生产语义：一个桥进程一场一 transport；
 *     测试/多桥宿主可注入独立表，登记表语义不变，见钉测试）。
 */
export function createTransport({ mode = 'dsh', cfg = {}, log = () => {}, sessionController = null, pending = null, seenRecently = null, fetchImpl = null, channel = 'qq', registry = null } = {}) {
  const reg = registry && typeof registry.has === 'function' && typeof registry.set === 'function' ? registry : DEFAULT_REGISTRY
  const m = normalizeMode(mode)
  const ch = String(channel ?? 'qq').trim() || 'qq'
  if (reg.has(ch)) {
    throw new TransportConflictError(
      `一场一 transport（§0.5）：${ch} 通道已有 ${reg.get(ch).mode} 模式在役——先 dispose 再换轴，双 transport 同场 = 认领竞态复活。`,
    )
  }
  if (m === 'dsh') {
    if (!sessionController || !pending) {
      throw new Error('transport dsh 模式缺依赖（sessionController / pending）——认领链的半边都不能少，缺了就拒立。')
    }
  }
  const shellUrl = String(cfg?.shellUrl ?? SHELL_DEFAULT_URL).replace(/\/+$/, '')
  const st = Number(cfg?.syncTimeoutMs)
  const syncTimeoutMs = Number.isFinite(st) && st > 0 ? st : SHELL_SYNC_TIMEOUT_MS
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null)
  if (m === 'shell' && !doFetch) throw new Error('transport shell 模式缺 fetch——同步应答制没有 HTTP 路就走不了。')

  const t = { mode: m, channel: ch }

  /** 递话 requestId（形状逐字继承 index.js：qq-<ts>-<6位> / qqg-<ts>-<6位>）。 */
  function newRequestId(kind, now) {
    const rand = Math.random().toString(36).slice(2, 8)
    return `${kind === 'group' ? 'qqg' : 'qq'}-${now}-${rand}`
  }

  /**
   * dsh 模式递话（现行为原样——index.js 私聊 L1655–1671 / 群 @ L1727–1744 的核心三步）：
   *   先挂起再递话（user/message 事件可能在 prompt 返回之前就流回来；meta.requestId 跟着挂起走，
   *   宿主把 prompt 的 requestId 当 source.rpcId 回显，回话靠它精确认主）；prompt 失败 →
   *   pending.fail(key) + seenRecently.unsee(mid)（批 D8①：没递进去的从 seen 摘掉，重发能再走一遍）。
   * 输入：{ kind:'private'|'group', sid, line, userId, groupId?, mid?, requestId?, now? }
   * 输出：{ ok:true, queued:true, key, requestId, sid } | { ok:false, queued:false, key, requestId, error }（不抛——桥侧照旧打日志继续跑）。
   */
  function forwardDsh(input) {
    const kind = input?.kind === 'group' ? 'group' : 'private'
    const sid = String(input?.sid ?? '')
    const line = String(input?.line ?? '')
    const userId = String(input?.userId ?? '')
    const mid = input?.mid ? String(input.mid) : ''
    const now = Number.isFinite(Number(input?.now)) ? Number(input.now) : Date.now()
    const requestId = String(input?.requestId ?? '') || newRequestId(kind, now)
    // meta 逐字继承：私聊 { requestId }；群 { chatType:'group', groupId, requestId }（回话才知道发回哪个群）。
    const meta = kind === 'group' ? { chatType: 'group', groupId: String(input?.groupId ?? ''), requestId } : { requestId }
    const key = pending.mark(userId, line, now, meta)
    try {
      const p = sessionController.prompt(
        {
          requestId,
          sessionId: sid,
          mode: 'queue',
          content: [{ type: 'text', text: line }],
          clientTimeZone: 'Asia/Shanghai',
        },
        AbortSignal.timeout(PROMPT_TIMEOUT_MS),
      )
      // prompt 是 @Remote：调用方 await；这里返回 promise 让 forward 本身保持同步签名一致性由 await 兜
      return p.then(
        () => {
          log(`递进会话 ${sid}：${kind === 'group' ? `群 @ ${line}` : line}`)
          return { ok: true, queued: true, key, requestId, sid }
        },
        (err) => {
          pending.fail(key)
          if (mid && typeof seenRecently?.unsee === 'function') seenRecently.unsee(mid)
          log(`递话失败（${sid}）：${err?.message ?? err}`)
          return { ok: false, queued: false, key, requestId, error: String(err?.message ?? err) }
        },
      )
    } catch (err) {
      pending.fail(key)
      if (mid && typeof seenRecently?.unsee === 'function') seenRecently.unsee(mid)
      log(`递话失败（${sid}）：${err?.message ?? err}`)
      return Promise.resolve({ ok: false, queued: false, key, requestId, error: String(err?.message ?? err) })
    }
  }

  /**
   * shell 模式递话（同步应答制）：POST <shellUrl>/hook/qq，事件对象 v:1 为体，同步等任务对象。
   * 输入：{ event }（v:1 事件对象；形状构建见 buildEvent——id 幂等去重靠壳总线）。
   * 输出：壳的任务对象原样；失败真话形状（不抛——桥按「没回上」记真话走补告，§3.3 回）：
   *   SYNC_TIMEOUT（同步超时，这轮还在壳里后台走）/ TRANSPORT_FAIL（连不上）/ SHELL_BAD_REPLY（非 JSON 或缺 kind）。
   */
  async function forwardShell(input) {
    const event = input?.event
    if (!event || typeof event !== 'object') {
      return { v: 1, kind: 'reply', ok: false, code: 'TRANSPORT_FAIL', payload: { text: '' }, originRefs: [], note: 'shell 模式递话缺事件对象——桥侧组装坏了，打真话。' }
    }
    const body = JSON.stringify(event)
    try {
      const res = await doFetch(`${shellUrl}/hook/qq`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body, 'utf8')) },
        body,
        signal: AbortSignal.timeout(syncTimeoutMs),
      })
      let json = null
      try {
        json = await res.json()
      } catch {
        json = null
      }
      if (!json || typeof json !== 'object' || !json.kind) {
        return { v: 1, kind: 'reply', ok: false, code: 'SHELL_BAD_REPLY', payload: { text: '' }, originRefs: [String(event.id ?? '')], note: `壳回的不是任务对象（HTTP ${res.status}）——按真话记「没回上」。` }
      }
      return json // 任务对象原样（ok:true 回话 / ok:false 壳侧真话码——透传给桥的补告面）
    } catch (err) {
      const timedOut = err?.name === 'TimeoutError' || /timed out|abort/i.test(String(err?.message ?? err))
      return {
        v: 1,
        kind: 'reply',
        ok: false,
        code: timedOut ? 'SYNC_TIMEOUT' : 'TRANSPORT_FAIL',
        payload: { text: '' },
        originRefs: [String(event.id ?? '')],
        note: timedOut
          ? `同步等待超 ${syncTimeoutMs}ms——这轮还在壳里后台走，回话以会话账为准（真话：现在还没回上，补告面接手）。`
          : `壳连不上（${String(err?.message ?? err).slice(0, 120)}）——按真话记「没回上」，补告面接手。`,
      }
    }
  }

  /** 递话统一口：dsh 吃 { kind, sid, line, userId, groupId, mid }；shell 吃 { event }。 */
  t.forward = (input) => (m === 'dsh' ? forwardDsh(input) : forwardShell(input))

  /** 观测面（describe 语义：报模式与端位，零密钥零原文）。 */
  t.describe = () =>
    m === 'dsh'
      ? { mode: 'dsh', channel: ch, note: '现行为原样：挂起→宿主会话→认领链（六版事故史资产照役）' }
      : { mode: 'shell', channel: ch, shellUrl, syncTimeoutMs, note: '同步应答制：POST /hook/qq 直接等任务对象，认领竞态族结构性消失（§2.1 注）' }

  /** 摘牌（配置切换/热重载的对称动作；摘了才允许同键再立）。 */
  t.dispose = () => {
    if (reg.get(ch) === t) reg.delete(ch)
  }

  reg.set(ch, t)
  return t
}

/**
 * buildEvent({ ev, line, mid, origin }) —— OneBot 事件 → 壳事件对象 v:1（§3.3 收路形状）。
 *   id：消息 id（幂等去重的凭据，桥 seen 同源）；缺 mid（理论不发生）→ 时间戳形 id 兜底并打日志。
 *   at：协议端给的消息真时间戳（秒→毫秒；推送慢半拍不歪账序——index.js 消息流同款口径）。
 *   scene：private:<userId> | group:<groupId>（冻结值域）；text：formatPrompt 后的整行（含
 *   PROMPT_UNTRUSTED_NOTE 不可信包裹——P0② 契约 5 在桥收侧完成，壳不重包）。
 *   origin：调用方点名（缺省 'companion'——私聊白名单场即同伴；冻结值域由调用方负责）。
 */
export function buildEvent({ ev, line, mid, origin = 'companion' } = {}) {
  const isGroup = ev && ev.group_id != null && String(ev.group_id) !== ''
  const uid = String(ev?.user_id ?? '')
  const gid = String(ev?.group_id ?? '')
  const ts = Number(ev?.time) > 0 ? Number(ev.time) * 1000 : Date.now()
  const id = mid ? `qq-${mid}` : `qq-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  return {
    v: 1,
    id,
    at: ts,
    kind: 'message',
    channel: 'qq',
    scene: isGroup ? `group:${gid}` : `private:${uid}`,
    from: String(ev?.sender?.nickname ?? '') || uid,
    text: String(line ?? ''),
    origin: String(origin ?? 'companion'),
  }
}

/** 观测：当前在役的 transport（/status 面用；零原文）。registry 缺省 = 进程级单表。 */
export function activeTransport(channel = 'qq', registry = null) {
  const reg = registry && typeof registry.has === 'function' ? registry : DEFAULT_REGISTRY
  const t = reg.get(String(channel ?? 'qq').trim() || 'qq')
  return t ? t.describe() : null
}
