/**
 * shell/responder.mjs —— 断供规则应答器（R6 壳批 E，说明书十四⑥ L306–311 / 施工稿 §五批 E 行 / §3.3 断供数据流）。
 *
 * 十四⑥处方（本文件逐条兑现）：
 *   ① 断供期间新来话走**规则路径**回固定真话（文案单源 = model-channel.OUTAGE_FIXED_TEXT，
 *      「服务暂时够不着……」）——不假装在、不静默、不拿旧话顶新问；**每日 ≤3 条防轰炸**，
 *      超限只记账不回话（恢复后补告盖住）。
 *   ② 落账：<shellDir>/outage.jsonl 起止两行 {at, kind:'outage'|'recover', …}（十四⑥ data/own/
 *      outage.jsonl 的壳位）；outage.json 旗标由 server.mjs 的 onOutage/onRecover 回调写
 *      （**判定与行动分离**：桥部署日只认旗标文件，同 first-frame-off.json 模式）。
 *   ③ 恢复：探活拍 10 分钟（OUTAGE_PROBE_EVERY_MS，十四⑥中枢 10 分钟拍的借用口径）——
 *      壳不造假探针，**到拍后的下一句真实来话就是探活**；成功 → 收行 + 恢复补告
 *      「断供 X 分钟，期间记了 N 句未回——现在恢复了，我补上。」随第一轮回话送达。
 *   ②（灯）断供中的灯票攒着不叫：origin=self 的事件 → OUTAGE_HELD，不回不记；
 *      部署日 urge-hook 接 outage 闸后灯票不消费可重叫（留位，见 drill-keyloss.md §6）。
 *
 * 闸的真话口径（agent-loop 的调用序）：
 *   shouldGate() = 状态账开着（本进程 failed() 立竿）**或** 接管了前进程遗立的竿（壳重启续竿：
 *   构造时 outage.json 旗标还立着 = 断供仍在——认领同一竿（since/句数以状态账为准，缺则从旗标
 *   重立），探活计时归零（第一句来话即探活），成功时代收旗标——server 侧 outageOn 从未置位
 *   不会替它收；recovered() 的旗标收口是幂等双写（同形状，谁后写谁落盘），见函数内注记。
 *
 * 会话账真话行：规则应答落 assistant 行（channel:'rule-responder'——她的真话，不是假装的模型行）；
 * 防轰炸安静轮落 system/note 行（「只记账没回话」也是账）。断供期间记下的每句都进模型历史，
 * 恢复后她自然逐句补上。
 *
 * 隐私：状态/账面只有 code、时刻、计数——零密钥零原文（§0.6 describe 语义同族）。
 */

import { closeSync, fsyncSync, openSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { atomicWriteJson, ensureDir, readJsonSafe } from '../dsh-remember/lib/store.js'
import { ChannelError, OUTAGE_FIXED_TEXT } from './model-channel.mjs'

export { OUTAGE_FIXED_TEXT }

/** 每日固定真话上限（十四⑥①「每日 ≤3 次防轰炸」——约定档位，出处 = 说明书十四⑥）。 */
export const OUTAGE_REPLY_DAILY_LIMIT = 3

/** 探活拍（十四⑥中枢 10 分钟拍的借用口径；壳用真实流量探活——到拍后的下一句来话即探活）。 */
export const OUTAGE_PROBE_EVERY_MS = 10 * 60_000

/** 非断供型失败（请求形状/上下文溢出/图片卸载/超时取消——通道活着，修的是请求不是通道）。 */
const NOT_OUTAGE_CODES = new Set(['CONTEXT_WINDOW_EXCEEDED', 'INVALID_REQUEST', 'IMAGE_OFFLOAD_REQUIRED', 'ABORTED', 'BUDGET_TRIPPED']) // R8 复审四修（R8E-01）：ABORTED=请求超时取消（通道层 IGNORE 族原样上抛，通道活着）——漏了它会让一次慢推理超时误立断供竿且跨重启持久（2026-12-01 壳首跑 60.1s 实证；与 model-channel.IGNORE_CODES 的差集归零）

/** 本地日键（防轰炸限额的日界；本地时区——她按她的日子过）。 */
function dayKey(ms) {
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 一行一账，append + fsync（同 sessions.mjs appendLine 同族——断电保护，坏也只坏一行）。 */
function appendJsonlLine(file, value) {
  ensureDir(dirname(file))
  const fd = openSync(file, 'a', 0o600)
  try {
    writeSync(fd, Buffer.from(`${JSON.stringify(value)}\n`, 'utf8'))
    try {
      fsyncSync(fd)
    } catch { /* 个别文件系统不支持——内容已写（同 store.js atomicWriteJson 取舍） */ }
  } finally {
    closeSync(fd)
  }
}

const sliceNote = (s, n = 200) => String(s ?? '').slice(0, n)

/**
 * createOutageResponder({ shellDir, sessions, log, now, quotaPerDay, probeEveryMs })
 * → { shouldGate, probeDue, markProbeStart, held, respond, failed, recovered, isOutageWorthy, describe }。
 *   · sessions 缺省 null（单元测试）——会话账行只在壳里落（respond/failed/recovered 内部判空）。
 *   · now/quotaPerDay/probeEveryMs 可注入（drill 假钟；probeEveryMs=0 = 每条来话即探活）。
 */
export function createOutageResponder({
  shellDir,
  sessions = null,
  log = () => {},
  now = () => Date.now(),
  quotaPerDay = OUTAGE_REPLY_DAILY_LIMIT,
  probeEveryMs = OUTAGE_PROBE_EVERY_MS,
} = {}) {
  if (!shellDir) throw new Error('responder：shellDir 缺——断供账没有家不立（宁拒不带病）。')
  const quotaLimit = Math.max(1, Math.floor(Number(quotaPerDay) || OUTAGE_REPLY_DAILY_LIMIT))
  const probeEvery = Number.isFinite(Number(probeEveryMs)) ? Math.max(0, Number(probeEveryMs)) : OUTAGE_PROBE_EVERY_MS

  const stateFile = join(shellDir, 'outage-responder.json')
  const ledgerFile = join(shellDir, 'outage.jsonl')
  const flagFile = join(shellDir, 'outage.json') // server.mjs 的旗标文件（本文件只在接管续竿时收它，见 recovered()）

  let state = { v: 1, open: null, quota: { date: '', used: 0 }, recorded: 0, lastProbeAt: null, adopted: false }

  // ---- 启动读账：状态账优先；旗标遗立 → 接管续竿（判定与行动分离的壳内半边）----
  const saved = readJsonSafe(stateFile, null)
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    state = {
      ...state,
      ...saved,
      quota: saved.quota && typeof saved.quota === 'object' ? saved.quota : { date: '', used: 0 },
    }
  }
  const flag = readJsonSafe(flagFile, null)
  const flagOpen = Boolean(flag && flag.since && !flag.recoveredAt)
  if (flagOpen) {
    // 旗标遗立 = 断供仍在续（本进程 server 侧 outageOn 尚未置位、不会替它收旗）——接管同一竿：
    // since/句数以状态账为准（缺了就从旗标重立），探活计时归零（新进程/新通道的第一句来话即探活）。
    // 判据不用 pid：壳的重启在测试面是同进程二次 startShell，pid 恒等不可靠；旗标形状本身就是竿位。
    if (!state.open) {
      const sinceMs = Date.parse(flag.since)
      if (!Number.isFinite(sinceMs)) {
        log(`断供旗标时刻解析不了（since=${String(flag.since).slice(0, 40)}）——按本时刻重立竿（真话记档）。`)
        state.open = { sinceMs: now(), code: String(flag.code ?? ''), note: sliceNote(flag.note), pid: process.pid }
      } else {
        state.open = { sinceMs, code: String(flag.code ?? ''), note: sliceNote(flag.note), pid: process.pid }
      }
      state.recorded = 0
    }
    state.adopted = true
    state.lastProbeAt = null
    persist()
    log(`断供旗标遗立（since ${String(flag.since).slice(0, 40)}）——规则应答器接管续竿：下一句来话即探活，成功则收竿补告、代收旗标。`)
  }

  function persist() {
    try {
      atomicWriteJson(stateFile, state, 0o600)
    } catch (err) {
      log(`断供状态账写不进（${String(err?.message ?? err).slice(0, 120)}）——内存真话照走，重启后限额/竿位以盘上为准（真话记档）。`)
    }
  }

  function ledger(row) {
    try {
      appendJsonlLine(ledgerFile, row)
    } catch (err) {
      log(`outage.jsonl 写不进（${String(err?.message ?? err).slice(0, 120)}）——起止两行缺行属事故（十四⑥验收面），真话记档。`)
    }
  }

  function rollDay() {
    const d = dayKey(now())
    if (state.quota.date !== d) state.quota = { date: d, used: 0 }
  }

  function quotaLeft() {
    rollDay()
    return state.quota.used < quotaLimit
  }

  function consumeQuota() {
    rollDay()
    state.quota.used += 1
  }

  /** 闸：状态账开着竿 = 断供中（含接管续竿）。 */
  function shouldGate() {
    return Boolean(state.open)
  }

  /** 探活拍到了吗：开竿且（没探过 / 距上次探 ≥ 拍距）。 */
  function probeDue() {
    if (!state.open) return false
    if (state.lastProbeAt == null) return true
    return now() - state.lastProbeAt >= probeEvery
  }

  /** 本轮即探活（真实流量——下一句来话的模型调用就是探针，不造假探针）。 */
  function markProbeStart() {
    state.lastProbeAt = now()
    persist()
  }

  function task(event, { ok, code, text, note }) {
    return {
      v: 1,
      kind: 'reply',
      ok,
      id: `reply-${event?.id ?? ''}`,
      at: now(),
      scene: String(event?.scene ?? ''),
      target: String(event?.from ?? ''),
      payload: { text },
      originRefs: [event?.id ?? ''],
      priority: 'qq 回话',
      code,
      note,
    }
  }

  /** 十四⑥②：断供中的灯票攒着不叫——不回不记（灯不是来话；部署日 urge 闸接手后灯票不消费可重叫）。 */
  function held(event) {
    log(`断供中的灯票攒着不叫（origin=self，十四⑥②）：${String(event?.id ?? '').slice(0, 40)}——不回不记；部署日 urge-hook 接 outage 闸后灯票不消费可重叫。`)
    return {
      v: 1,
      kind: 'reply',
      ok: false,
      code: 'OUTAGE_HELD',
      at: now(),
      scene: String(event?.scene ?? ''),
      payload: { text: '' },
      originRefs: [event?.id ?? ''],
      note: '断供中——灯票先攒着不叫（十四⑥②攒不亮）。',
    }
  }

  /** 规则应答（闸快路）：记 user 行（闸在 loop 落账之前，这条由应答器补记，形状逐字同 loop）→ 固定真话或安静。 */
  function respond({ event, sid } = {}) {
    if (!state.open) state.open = { sinceMs: now(), code: '', note: '', pid: process.pid } // 防御：闸开而账缺（不该发生，真话立竿）
    state.recorded += 1
    sessions?.append?.(sid, {
      kind: 'user',
      text: String(event?.text ?? ''),
      event: { id: event?.id, channel: event?.channel, scene: event?.scene, from: event?.from ?? '', origin: event?.origin ?? '' },
    })
    if (quotaLeft()) {
      consumeQuota()
      sessions?.append?.(sid, { kind: 'assistant', text: OUTAGE_FIXED_TEXT, channel: 'rule-responder', model: '' })
      persist()
      log(`断供规则应答（${sid}，今日第 ${state.quota.used}/${quotaLimit} 条固定真话）——不走模型（十四⑥①）。`)
      return task(event, { ok: true, code: 'OUTAGE_RULE_REPLY', text: OUTAGE_FIXED_TEXT, note: '断供规则应答（不走模型）——固定真话，恢复后补告。' })
    }
    sessions?.append?.(sid, { kind: 'system', sub: 'note', text: `断供防轰炸限额（每日 ${quotaLimit}）已用完——这轮只记账没回话，恢复后补告（十四⑥①）。` })
    persist()
    return task(event, { ok: true, code: 'OUTAGE_QUIET', text: '', note: `断供防轰炸限额（每日 ${quotaLimit}）已用完——这轮只记账不回话，恢复后补告。` })
  }

  /**
   * 断供型失败落竿（loop catch 路径）：首败立竿（outage.jsonl 起行 + 状态账 + 旗标由 server 侧写）
   * → 记一句未回 → 限额内回固定真话（loop 把失败面 payload 从空话换字面）。
   * 返回 'reply' | 'quiet'。
   */
  function failed({ sid, code, note } = {}) {
    const t = now()
    state.lastProbeAt = t // 首败即有效探活（试过了、真够不着）——下一拍才再真探
    if (!state.open) {
      state.open = { sinceMs: t, code: String(code ?? ''), note: sliceNote(note), pid: process.pid }
      state.adopted = false
      ledger({ at: new Date(t).toISOString(), kind: 'outage', code: String(code ?? ''), note: sliceNote(note, 160) })
      log(`断供起竿（${String(code ?? '')}）：outage.jsonl 起行 + 旗标（server 侧）——壳走规则应答，等探活恢复（十四⑥）。`)
    }
    state.recorded += 1
    let outcome
    if (quotaLeft()) {
      consumeQuota()
      sessions?.append?.(sid, { kind: 'assistant', text: OUTAGE_FIXED_TEXT, channel: 'rule-responder', model: '' })
      outcome = 'reply'
    } else {
      sessions?.append?.(sid, { kind: 'system', sub: 'note', text: `断供防轰炸限额（每日 ${quotaLimit}）已用完——这轮只记账没回话，恢复后补告（十四⑥①）。` })
      outcome = 'quiet'
    }
    persist()
    return outcome
  }

  /**
   * 收竿（探活成功的轮次收尾）：outage.jsonl 收行 + 补告文本（随第一轮回话送达）+ 会话账补告记录行；
   * 接管续竿的竿由本函数代收旗标（server 侧 outageOn 从未置位不会收——单写者交接，R6 壳批 E 注记）。
   * 返回补告文本（没开竿返回 ''，幂等）。
   */
  function recovered({ sid } = {}) {
    if (!state.open) return ''
    const t = now()
    const minutes = Math.max(1, Math.round((t - Number(state.open.sinceMs)) / 60_000))
    const recorded = Number(state.recorded) || 0
    const sinceIso = new Date(Number(state.open.sinceMs)).toISOString()
    const code = String(state.open.code ?? '')
    ledger({ at: new Date(t).toISOString(), kind: 'recover', minutes, recorded, reason: 'probe-ok' })
    // 旗标收口（幂等）：本进程 server 的 onRecover 会收（outageOn 置位过的进程）；接管/重启面
    // 由这里收。双写同形（{recoveredAt,lastSince,lastCode}）谁后写谁落盘，形状一致不冲突。
    try {
      const cur = readJsonSafe(flagFile, null)
      if (cur && cur.since && !cur.recoveredAt) {
        atomicWriteJson(flagFile, { recoveredAt: new Date(t).toISOString(), lastSince: sinceIso, lastCode: code }, 0o600)
      }
    } catch (err) {
      log(`代收旗标写不进（${String(err?.message ?? err).slice(0, 120)}）——旗标仍立，桥部署日读它须以 outage.jsonl 收行为准（真话记档）。`)
    }
    const notice = `断供 ${minutes} 分钟，期间记了 ${recorded} 句未回——现在恢复了，我补上。`
    sessions?.append?.(sid, { kind: 'system', sub: 'note', text: `断供恢复补告（已随回话送达）：${notice}` })
    state.open = null
    state.recorded = 0
    state.lastProbeAt = null
    state.adopted = false
    persist()
    log(`断供收竿：${notice}`)
    return notice
  }

  /** 断供型失败判定：ChannelError 且非「通道活着、错在请求」族（溢出/请求形状/图片卸载）。 */
  function isOutageWorthy(err) {
    return err instanceof ChannelError && !NOT_OUTAGE_CODES.has(err.code)
  }

  /** 观测面（describe 语义：零密钥零原文——code/时刻/计数）。 */
  function describe() {
    return {
      open: state.open ? new Date(Number(state.open.sinceMs)).toISOString() : null,
      code: state.open?.code ?? '',
      adopted: Boolean(state.adopted),
      recorded: Number(state.recorded) || 0,
      quota: { date: state.quota.date, used: state.quota.used, perDay: quotaLimit },
      probeEveryMs: probeEvery,
      lastProbeAt: state.lastProbeAt ? new Date(Number(state.lastProbeAt)).toISOString() : null,
      fixedText: OUTAGE_FIXED_TEXT,
      stateFile,
      ledgerFile,
    }
  }

  return { shouldGate, probeDue, markProbeStart, held, respond, failed, recovered, isOutageWorthy, describe }
}
