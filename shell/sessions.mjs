/**
 * shell/sessions.mjs —— 会话管理（R6 批 A，施工稿 §3.2「会话管理/会话账目录」行 / §0.9 协议）。
 *
 * 会话账协议（§0.9，万卷账本协议 + 识海 io.js 双源纪律同族）：
 *   · <shellDir>/sessions/<sid>.jsonl **append-only**：一行一条 JSON，只加不改；
 *     每行 open(append) → write → fsync → close（「写一半断电」真兜：坏也只坏一行）。
 *   · 判据收编（说明书〇-B L60）：**文件不存在 = 合法首次启动；文件在但读不出 = 事故，必须响**
 *     （throw，不吞）。
 *   · 坏行隔离并大声告警：解析不了的行搬进 <sid>.jsonl.bad（带原文与时刻），console + log 双响；
 *     好行照读——账本协议「坏了也只坏一行」。
 *   · 读侧剥 BOM（R1A-12 / R1B-03 家族教训收编）。
 *   · 崩溃收尾（dsh-agent-loop interruptedTurnClosers 同款）：open 时账尾停在 user/tool 行
 *     （回合没走到回话）→ 追一条 system/interrupted_turn 收尾行，**不假装没发生**；原上下文照账保留。
 *   · 压缩 = 折叠行遮蔽，**不删除**（compaction-basic「隐藏不删」+ 万卷 fold 事件同语义）：
 *     system/compaction 行带 summary 与 coversAt（遮到哪行）；deriveRows 取最后一个折叠行之后的
 *     行 + 折叠摘要合成 system 消息，原行永远在账上。
 *
 * 行形状（四类，§2.1 #3）：user / tool / assistant / system（sub: interrupted_turn | compaction | note）。
 * 行内含运行时 id/原文——会话账住 <home>/shihai-shell/（运行时数据，不进仓；分享出口另行掩码）。
 *
 * usage.jsonl（§2.3 #5 搭车 + §七风险 2 观测期逐轮记水位）：appendUsage 一次一行
 * {at, sid, channel, model, estTok, water, usageIn, usageOut, latencyMs, note}。
 */

import { closeSync, existsSync, fsyncSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { ensureDir } from '../dsh-remember/lib/store.js'

const SID_SAFE = /^[A-Za-z0-9._-]+$/

/**
 * scene/channel → sid（文件名安全集 [\w.\-]）；不合法 → 报错（宁拒不带病）。
 *
 * R13-E1（2026-12-13，工程审查包 A1/A3）：清洗式 sidFor 不是单射——非法字符→'_'、':'→'-'、
 * 超 120 截断都可能让不同 (channel,scene) 落同一册。本批处理：检测「清洗无损」，无损时 sid
 * 逐字节不变（现有全部生产册零迁移）；有损时尾部追 16hex 消歧后缀（sha256(channel+NUL+scene)，
 * 64bit——本地会话量级生日碰撞不可达）。无损判定四条（与调用方值域冻结配套）：
 *   ① 无截断；② 只含安全字符与 ':'；③ channel 不含 ':'（结构分隔符只属于 scene 前缀）；
 *   ④ scene 至多一个 ':'（private:/group: 前缀形态）。
 * 已知残余（记录在案，现实域构造性不可达）：无损输入内 '-'/'' 连接歧义（如 channel='x-y'，
 * scene='z' vs channel='x'，scene='y-z'）——现实 channel 值域（qq/web/web-<nonce>）与 scene
 * 冻结值域（solo|private:<id>|group:<id>）两族前缀不同，构造上无交；若未来新增 channel 家族，
 * 先扩这里再接（审查包方案 01 的 s2_ 全哈希+迁移是备选，见档案 §十）。
 */
export function sidFor({ channel, scene }) {
  const c = String(channel ?? '')
  const s = String(scene ?? '')
  const raw = `${c}-${s.replace(/:/g, '-')}`
  const sid = raw.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120)
  if (!sid || sid === '-' || !SID_SAFE.test(sid)) {
    throw new Error(`sid 不合法（channel=${channel ? '有' : '缺'}，scene=${scene ? '有' : '缺'}）——会话账不收无名之轮。`)
  }
  const colonCount = (s.match(/:/g) ?? []).length
  // scene 的 ':' 只许是冻结前缀形态（private:/group: 恰好一个，且在最前）——其它位置的
  // ':' 会被清洗成 '-' 与字面 '-' 歧义（'b:c' vs 'b-c'、'private:a:b' vs 'private:a-b' 同册），必须消歧。
  const sceneColonOk = colonCount === 0 || (colonCount === 1 && /^(private|group):/.test(s))
  const lossless = raw.length <= 120
    && !/[^A-Za-z0-9._:\-]/.test(raw)
    && !c.includes(':')
    && sceneColonOk
  if (lossless) return sid
  const disambiguator = createHash('sha256').update(c).update('\0').update(s).digest('hex').slice(0, 16)
  return `${sid.slice(0, 103)}-${disambiguator}`
}

/** 一行一账，append + fsync（断电保护；坏也只坏一行）。 */
function appendLine(file, value) {
  ensureDir(dirname(file))
  const fd = openSync(file, 'a', 0o600)
  try {
    writeSync(fd, Buffer.from(`${JSON.stringify(value)}\n`, 'utf8'))
    try {
      fsyncSync(fd)
    } catch { /* 个别文件系统不支持——内容已写，同 store.js atomicWriteJson 取舍 */ }
  } finally {
    closeSync(fd)
  }
}

/** 读 JSONL：BOM 剥离 + 坏行隔离（返回 {rows, bad}）；文件不存在 = 合法首次启动（L60 判据）。 */
function readJsonl(file, { onBad }) {
  if (!existsSync(file)) return { rows: [], bad: 0 }
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (err) {
    // 文件在但读不出 = 事故，必须响（〇-B L60）——不吞、不假装空账。
    throw new Error(`会话账读不出（${file}）：${String(err?.code ?? err?.message ?? err)}——文件在但读不出是事故（〇-B L60），先修权限再来。`)
  }
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1)
  const rows = []
  const badLines = []
  for (const line of raw.split('\n')) {
    const t = line.trim()
    if (!t) continue
    try {
      const row = JSON.parse(t)
      if (row && typeof row === 'object') rows.push(row)
      else badLines.push(t)
    } catch {
      badLines.push(t)
    }
  }
  if (badLines.length) {
    const badFile = `${file}.bad`
    appendLine(badFile, { at: Date.now(), quarantined: badLines })
    for (const t of badLines) onBad?.(t)
  }
  return { rows, bad: badLines.length }
}

/**
 * 会话册。createSessions({ shellDir, log, error }) → { open, sidFor, list, appendUsage, spill }。
 * open(sid) 幂等：同一进程内同一册只开一次（内存缓存 + 落盘 append 直接续）。
 */
export function createSessions({ shellDir, log = () => {}, error = (m) => console.error(m) } = {}) {
  const sessionsDir = join(shellDir, 'sessions')
  const open_ = new Map()

  function fileOf(sid) {
    if (!SID_SAFE.test(String(sid))) throw new Error(`sid 不合法：${String(sid).slice(0, 40)}——只认 [A-Za-z0-9._-]。`)
    return join(sessionsDir, `${sid}.jsonl`)
  }

  function open(sid, { now = Date.now() } = {}) {
    const file = fileOf(sid)
    if (open_.has(sid)) return open_.get(sid)
    const onBad = (line) => {
      error(`会话账坏行隔离（${sid}）：解析不了的行已搬进 .bad——不假装没发生。`)
      log(`坏行隔离 ${sid}：${line.slice(0, 120)}`)
    }
    const { rows, bad } = readJsonl(file, { onBad })
    const handle = { sid, file, rows, badOnLoad: bad }
    // 崩溃收尾：账尾停在 user/tool = 回合没走到回话——追收尾行。
    // 幂等闸：账尾已经是 interrupted_turn 收尾行 = 上一轮开册补过，不再补（只补一次）。
    const lastAny = rows.length ? rows[rows.length - 1] : null
    const alreadyClosed = lastAny?.kind === 'system' && lastAny?.sub === 'interrupted_turn'
    let last = null
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i]?.kind !== 'system') { last = rows[i]; break }
    }
    if (!alreadyClosed && last && (last.kind === 'user' || last.kind === 'tool')) {
      const closer = {
        at: now,
        kind: 'system',
        sub: 'interrupted_turn',
        text: '上一回合中途被打断（进程没走到回话）——这行是收尾真话；原上下文照账保留，不假装没发生。',
        interruptedKind: last.kind,
      }
      appendLine(file, closer)
      rows.push(closer)
      log(`崩溃收尾（${sid}）：账尾停在 ${last.kind} 行，已补 interrupted_turn 收尾。`)
    }
    open_.set(sid, handle)
    return handle
  }

  /** 追一行（append-only；不重开不重读——内存与落盘同步前进）。
   *  R11 批 F 修复（外部评审 P0·压缩边界）：at 取**单调递增**（≥上一行+1ms）——快机器上
   *  连续 append 曾同毫秒（评审环境实测：保尾 4 条只显 3 条），fold 边界的 at > coversAt
   *  严格比较依赖全序——同毫秒碰撞从构造上消灭。显式带 at 的行（应答器补记原话时刻）尊重
   *  语义时刻；此类行若落在 fold 后，靠位置子句（i > foldIdx）可见，不受时间序影响。 */
  function append(sid, row) {
    const h = open(sid)
    const lastAt = h.rows.length ? Number(h.rows[h.rows.length - 1].at) || 0 : 0
    const full = { at: Math.max(Date.now(), lastAt + 1), ...row }
    appendLine(h.file, full)
    h.rows.push(full)
    return full
  }

  /**
   * 派生视图（遮蔽不删除）：最后一个折叠行 cover 的前缀被遮——可见 = 折叠行之后追加的行
   * ∪ 折叠行之前 but 晚于 coversAt 的行（保尾窗）；折叠行自己随 fold 返回（摘要由上层合成进上下文）。
   */
  function deriveRows(sid) {
    const h = open(sid)
    let foldIdx = -1
    for (let i = h.rows.length - 1; i >= 0; i--) {
      if (h.rows[i]?.kind === 'system' && h.rows[i]?.sub === 'compaction') { foldIdx = i; break }
    }
    if (foldIdx < 0) return { rows: h.rows.slice(), fold: null }
    const fold = h.rows[foldIdx]
    const rows = h.rows.filter((r, i) => i > foldIdx || (i < foldIdx && (Number(r.at) || 0) > (Number(fold.coversAt) || 0)))
    return { rows, fold }
  }

  /** 折叠行（压缩触发时由 agent-loop 写；summary 为一次模型调用的产物，coversAt=遮到哪行的 at）。 */
  function markFold(sid, { summary, coversAt, keepTail }) {
    return append(sid, {
      kind: 'system',
      sub: 'compaction',
      summary: String(summary ?? ''),
      coversAt: Number(coversAt) || 0,
      keepTail: Number(keepTail) || 0,
    })
  }

  /**
   * R13-E1（2026-12-13，工程审查包 A2）：事件幂等查**原始账**，不查投影——
   * deriveRows 会把折叠行之前（coversAt 之前）的旧行遮掉，压缩后同一 event.id 重投
   * （断供重投/桥重试/进程重启）在投影里看不见、判重失效 → 重复执行。原始 rows
   * （append-only，遮蔽不删除）才是幂等真源。文件名安全集校验照 open 同款。
   */
  function hasEventId(sid, eventId) {
    const wanted = String(eventId ?? '').trim()
    if (!wanted) return false
    const h = open(sid)
    return h.rows.some((row) => row?.kind === 'user' && String(row?.event?.id ?? '') === wanted)
  }

  /** /status 观测面：所有落盘的册（含未 open 的）行数与尾时刻。 */
  function list() {
    let entries = []
    try {
      entries = readdirSync(sessionsDir)
    } catch {
      return []
    }
    const out = []
    for (const name of entries) {
      if (!name.endsWith('.jsonl')) continue
      const f = join(sessionsDir, name)
      let n = 0
      let lastAt = null
      try {
        const { rows } = readJsonl(f, { onBad: null })
        n = rows.length
        lastAt = rows.length ? rows[rows.length - 1].at : null
      } catch { /* 读不出的册在 /status 打真话 */ }
      out.push({ sid: name.slice(0, -6), rows: n, lastAt, unreadable: n === 0 && existsSync(f) && statSync(f).size > 0 })
    }
    return out
  }

  /** usage.jsonl 一行（批 A 搭车立对；水位字段进账——§七风险 2 观测口径）。 */
  function appendUsage(row) {
    appendLine(join(shellDir, 'usage.jsonl'), { at: Date.now(), ...row })
  }

  /** spill 留证（#15）：全文落 spill/<hash>.txt，返回相对文件名（上下文留指针用）。 */
  function spill(text) {
    const dir = join(shellDir, 'spill')
    ensureDir(dir)
    const hash = createHash('sha256').update(String(text ?? '')).digest('hex').slice(0, 16)
    const name = `${hash}.txt`
    const f = join(dir, name)
    if (!existsSync(f)) {
      const tmp = `${f}.${process.pid}.tmp`
      const fd = openSync(tmp, 'w', 0o600)
      try {
        writeSync(fd, Buffer.from(String(text ?? ''), 'utf8'))
        try { fsyncSync(fd) } catch { /* 同上取舍 */ }
      } finally {
        closeSync(fd)
      }
      try {
        renameSync(tmp, f)
      } catch (err) {
        try { rmSync(tmp, { force: true }) } catch { /* 尽力 */ }
        throw err
      }
    }
    return `spill/${name}`
  }

  return { sidFor, open, append, deriveRows, markFold, hasEventId, list, appendUsage, spill, sessionsDir }
}
