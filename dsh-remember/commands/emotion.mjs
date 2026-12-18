/**
 * commands/emotion.mjs —— 情绪域命令层（批 A 第一步，G-2 施工稿）。
 *
 * 从 index.js 的 apply 闭包里搬出来的第一组命令：emotion_state / emotion_tune / vikarma
 * 三条命令的**决策本体**，外加它们依赖的拉取族（pullFast/pullIntent/pullEmotion）与
 * 情绪流索引（emotionLines/emotionState/noteEmotion——批 D7 游标语义）。
 *
 * 红线（施工稿 §批A）：
 *   · 回执逐字不变 —— index.js 的 schema/render/output 一字不动，这里的返回值就是回执；
 *   · ctx 只认 { cwd, sessionId } 两个字符串 —— 命令层不认 DSH 概念（agent/scope/会话闸
 *     留在适配层：index.js 的 execute 壳 / 批 C 的 HTTP 壳各自做 scopeOk）；
 *   · wake 编排不进命令层；
 *   · cfg 是活的 getter（getCfg 注入），now 是可注入时钟（测试钉死时间用）。
 *
 * 等价性纪律：本文件每个函数体都是 index.js 闭包的逐字搬运，仅替换注入点
 * （getCfg→cfg()、Date.now()→now()、agentXxx(exec.agent)→ctx.xxx）。
 * index.js 里的同名闭包在后续批次逐域退役（现在还有 buildStatus/recall 等在用，不急）。
 *
 * R5 批 E（R1D-05）：fastAllEvents/intentAllEvents 两个整读版读面改为「注入优先」——
 * inline 组装面（index.js）喂 lib/runtime-init.mjs 的共享镜像读面（单实现，吃
 * book.fastRaw/intentRaw，R1A-05 纪律）；未注入（服务壳的 emotion 实例——server.mjs 不归
 * 批 E 碰、直调测试）保持整读旧路，行为与收口前逐字同。
 */

import { readdirSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import {
  appendJsonLine,
  exists,
  readJsonLines,
  readJsonSafe,
} from '../../core/protocol/io.js'
import {
  EMOTION_KINDS,
  EMOTION_LABEL,
  emotionCoefficients,
  emotionDelta,
  emotionEventId,
  emotionTuneId,
  foldEmotion,
  normEmotionLine,
  recognizeEmotion,
  renderEmotionLine,
} from '../../core/emotion.js'
import { cleanText, cutByCodePoints } from '../../core/memory.js'
import { normFastEvent } from '../../core/fast.js'
import { normIntentEvent } from '../../core/intent.js'
// 协议层的 pullFast/pullIntent 必须起别名：下面的宿主侧薄壳同名（function pullFast），
// 不别名的话壳里那句 pullFast(book, …) 解析到的是壳自己 —— 无限递归到栈溢出，
// 而调用方（status/recall/memory_list/emotion_state）全拿 try/catch 兜着，一声不响地
// 永远抄不进新事件（2026-11-28 审核抓到，钉子见 test/commands.test.mjs「拉取族不递归」）。
import {
  pullFast as protocolPullFast,
  pullIntent as protocolPullIntent,
  noteVikarma,
  refreshEmotion,
} from '../../core/protocol/book.js'

/** 与 index.js:328 同一版 clamp（core/memory.js 只有 clamp01/clampWeight，不同族——就地拷贝保等价） */
function clamp(n, lo, hi) {
  const v = Number(n)
  if (!Number.isFinite(v)) return lo
  return Math.max(lo, Math.min(hi, v))
}

export function createEmotionCommands({
  book,
  log,
  cfg,
  now = () => Date.now(),
  resolveDshHome: resolveHome,
  fastAllEvents: fastAllEventsShared,
  intentAllEvents: intentAllEventsShared,
}) {
  if (typeof resolveHome !== 'function') throw new Error('createEmotionCommands：resolveDshHome 必填注入（家目录解析是宿主关切，core 归位前不默认）')

  /* ---------------- 情绪流常驻索引（批 D7 语义，闭包同款） ---------------- */

  function emotionLines() {
    try {
      refreshEmotion(book)
    } catch {
      /* 拉不动就用手上的旧索引——情绪笔记宁可旧一拍，不能空一轮 */
    }
    return book.emotionRows
  }

  /* 情绪状态缓存（2026-11-29 热修，R11 批 F 二次热修）：emotion.jsonl 已 15.5MB / 6 万+行，
   * foldEmotion + emotionCoefficients 每拍各扫一遍 = 每次 /status ~6 秒纯 CPU——hub 每 5 秒
   * 拉一次 status，等于服务单线程被打满，星图打开慢、身体面板取数排队超时（掉线 flap）全是它。
   * 情绪的半衰期最短 240 分钟——60 秒内折算结果零实感差异，TTL 缓存完全安全；
   * 写路径（note/tune）主动失效（情绪有新事时下一拍即新值）。 */
  let emotionStateCache = { at: 0, value: null }
  const EMOTION_STATE_TTL_MS = 60 * 1000
  function invalidateEmotionState() {
    emotionStateCache = { at: 0, value: null }
  }

  function emotionState(t = now()) {
    const nowMs = Date.now()
    if (emotionStateCache.value && nowMs - emotionStateCache.at < EMOTION_STATE_TTL_MS) return emotionStateCache.value
    const lines = emotionLines()
    const state = foldEmotion(lines, { now: t })
    const value = { ...state, coefficients: emotionCoefficients(lines), lines }
    emotionStateCache = { at: nowMs, value }
    return value
  }

  // R11 批 F 诊断：noteEmotion 聚合计数（pullEmotion 每 call 重置——跳点分布+118 行扫描累计）
  let noteStats = { calls: 0, seenSkip: 0, scanMs: 0, localSkip: 0, recSkip: 0, deltaSkip: 0, recCacheSkip: 0 }
  // R11 批 F 修复：recognize 否决缓存——「判过不构成情绪事件」的 ref 不再重判不再扫。
  // 根因实测：1290 条非情绪事件每拍重新过 118 行的 O(账本行数) 扫描 = 4 秒/status
  //（hub 每 5 秒拉一次 = 服务单线程永远在算这个——星图慢/身体面板掉线 flap 的总根）。
  // recognize 是事件自身字段的纯函数（source/ref/kind/intensity/detailKind 都不可变）→ 否决永久有效。
  const emotionRecSkipCache = new Set()
  function noteEmotion({ source, ref, at, kind, intensity, detailKind, text, dedupeKey, lines, seenKeys }) {
    noteStats.calls += 1
    if (!cfg().enabled || cfg().emotionEnabled === false) return null
    const t = now()
    const ts = Number(at) || t
    const key = dedupeKey ?? `${source}|${ref}`
    if (seenKeys?.has(key)) { noteStats.seenSkip += 1; return null }
    if (emotionRecSkipCache.has(key)) { noteStats.recCacheSkip += 1; return null }
    // 批量收事件时（pullEmotion）把账本行一次性读好传进来 —— 2026-11-13 抓到过：
    // 这里每件事都重读整本情绪账（4MB），几万件事×4MB=一次 /status 四十多秒。
    const local = Array.isArray(lines) ? lines : emotionLines()
    const scanT0 = performance.now()
    const dupe = local.some((l) => l.kind === 'event' && l.key === key)
    noteStats.scanMs += performance.now() - scanT0
    if (dupe) { noteStats.localSkip += 1; return null }
    const hit = recognizeEmotion({
      source,
      ref: String(ref ?? ''),
      kind,
      at: ts,
      intensity,
      detailKind,
    })
    if (!hit) { noteStats.recSkip += 1; emotionRecSkipCache.add(key); return null }
    const table = emotionCoefficients(local)
    const d = emotionDelta({ source, ref: String(ref ?? ''), kind, intensity: hit.intensity, detailKind, at: ts }, { table, now: t })
    if (!d || !d.delta) { noteStats.deltaSkip += 1; return null }
    const line = {
      at: ts,
      kind: 'event',
      id: emotionEventId({ source, ref: key }),
      source: String(source ?? ''),
      ref: String(ref ?? ''),
      key,
      emotion: d.emotion,
      delta: d.delta,
      halfLife: Number(table[d.emotion]?.halfLife) || 0,
      intensity: Number(hit.intensity) || 0,
      text: cutByCodePoints(text, 120), // R2（R1D-11）：按码点截，emoji/扩展区字符不劈半
    }
    try {
      book.appendStream(book.files.emotion, line) // 批 D7：游标不动，行进内存靠下面 push + refresh 按 id 去重
      invalidateEmotionState()
    } catch (err) {
      log(`情绪流记不进去：${String(err?.message ?? err).slice(0, 200)}`)
      return null
    }
    // 批 A 修正（同 index.js）：去重集只在行真进了常驻索引时才记——无 lines 的调用
    //（recall 路径）靠 refresh 进内存，提前记集会让行永久进不了索引。
    if (Array.isArray(lines)) {
      lines.push(line)
      if (lines === book.emotionRows) book.emotionRowIds.add(String(line.id ?? ''))
    }
    seenKeys?.add(key)
    return line
  }

  /** 已经被我掂量过的情绪事件（账本里有条 refs 指着它，e_ 前缀）——闭包同款搬入（status/recall 共用） */
  function weighedEmotionIds() {
    const out = new Set()
    for (const n of book.nodes) {
      for (const r of n.refs ?? []) {
        const id = String(r ?? '').trim()
        if (id.startsWith('e_')) out.add(id)
      }
    }
    return out
  }

  /* ---------------- 拉取族（宿主侧绑定：cfg 闸门 + 源路径解析） ---------------- */

  function fastSourcePath(c = cfg()) {
    const custom = String(c.fastSource ?? '').trim()
    if (custom) return isAbsolute(custom) ? custom : join(resolveHome(), custom)
    const bodyCfg = readJsonSafe(join(resolveHome(), '.dsh-body', 'config.json'), {})
    const fromBody = String(bodyCfg?.eventsFile ?? '').trim()
    if (fromBody) return isAbsolute(fromBody) ? fromBody : join(resolveHome(), '.dsh-body', fromBody)
    return join(resolveHome(), '.dsh-body', 'body-events.jsonl')
  }

  function pullFast(t = now()) {
    const c = cfg()
    if (!c.enabled || c.fastEnabled === false) return 0
    const segT = performance.now()
    const got = protocolPullFast(book, t, c, fastSourcePath(c))
    const ms = performance.now() - segT
    if (ms > 200) log(`pullFast 慢：${ms.toFixed(0)}ms（R11 批 F 诊断）`)
    return got
  }

  function intentSourcePaths(c = cfg()) {
    const custom = String(c.intentSource ?? '').trim()
    if (custom) {
      const p = isAbsolute(custom) ? custom : join(resolveHome(), custom)
      return [p]
    }
    const bridgeDir = join(resolveHome(), '.dsh-qq-bridge')
    const out = []
    const legacy = join(bridgeDir, 'messages.jsonl')
    if (exists(legacy)) out.push(legacy) // 旧合订本：抄完为止（游标到尾就不再有新行）
    try {
      const names = readdirSync(bridgeDir).filter((n) => /^messages-(group|private|misc)-.+\.jsonl$/.test(n) || n === 'messages-misc.jsonl').sort()
      for (const n of names) out.push(join(bridgeDir, n))
    } catch {
      /* 桥家扫不动就算了 */
    }
    return out
  }

  function intentSourceLabel(source) {
    const s = String(source ?? '')
    const name = s.split(/[\\/]/).pop() ?? ''
    const defDir = join(resolveHome(), '.dsh-qq-bridge')
    if (name.startsWith('messages-') || s.startsWith(defDir)) return 'qq-bridge'
    return 'chat'
  }

  function pullIntent(t = now()) {
    const c = cfg()
    if (!c.enabled || c.intentEnabled === false) return 0
    const segT = performance.now()
    const got = protocolPullIntent(book, t, c, intentSourcePaths(c), intentSourceLabel)
    const ms = performance.now() - segT
    if (ms > 200) log(`pullIntent 慢：${ms.toFixed(0)}ms（R11 批 F 诊断）`)
    return got
  }

  /** 副本里全部的快层事件（翻的时候用，不受索引上限管）。
   *  R5 批 E（R1D-05）：注入了共享镜像读面（lib/runtime-init.mjs，吃 book.fastRaw——R1A-05：
   *  读面不每拍整读副本文件）就优先用；未注入才走下面的整读旧路（行为逐字不变）。 */
  const fastAllEvents =
    typeof fastAllEventsShared === 'function'
      ? fastAllEventsShared
      : function (t = now()) {
          const out = []
          for (const raw of readJsonLines(book.files.fast)) {
            const ev = normFastEvent(raw, { now: t, defaultSource: 'dsh-body' }) // 副本行缺 source 的旧行按身体算（批 D11）
            if (ev) out.push(ev)
          }
          return out
        }

  /** 副本里全部的意图事件（翻的时候用，不受索引上限管）。被撤回的原话在这里盖住。
   *  R5 批 E（R1D-05）：同 fastAllEvents——注入优先（镜像存归一化事件，R3A-001 形状纪律：
   *  intentRaw 与副本文件同构，再归一不变形），未注入走整读旧路。 */
  const intentAllEvents =
    typeof intentAllEventsShared === 'function'
      ? intentAllEventsShared
      : function (t = now()) {
          const out = []
          for (const raw of readJsonLines(book.files.intent)) {
            const ev = normIntentEvent(raw, { now: t })
            if (!ev) continue
            if (ev.mid && book.intentTombstoned.has(ev.mid)) continue
            out.push(ev)
          }
          return out
        }

  function pullEmotion(t = now()) {
    const c = cfg()
    if (!c.enabled || c.emotionEnabled === false) return 0
    let added = 0
    const pullT0 = performance.now()
    let keysMs = 0
    let intentMs = 0
    let fastMs = 0
    try {
      // 整本情绪账只读一次，几十件事共用 —— 每件事重读 4MB 是 43 秒 /status 的根因
      const lines = emotionLines()
      const seenKeys = new Set()
      for (const l of lines) {
        if (l.kind === 'event' && l.key) seenKeys.add(l.key)
      }
      keysMs = performance.now() - pullT0
      const intentT = performance.now()
      for (const ev of intentAllEvents(t)) {
        const line = noteEmotion({
          source: 'intent',
          ref: ev.id,
          at: ev.at,
          kind: ev.kind,
          intensity: ev.intensity,
          text: ev.text,
          lines,
          seenKeys,
        })
        if (line) added += 1
      }
      intentMs = performance.now() - intentT
      const fastT = performance.now()
      for (const ev of fastAllEvents(t)) {
        const line = noteEmotion({
          source: 'fast',
          ref: ev.id,
          at: ev.at,
          kind: ev.kind,
          detailKind: ev.detail?.kind,
          text: ev.text,
          lines,
          seenKeys,
        })
        if (line) added += 1
      }
      fastMs = performance.now() - fastT
    } catch (err) {
      log(`情绪流收事件出错：${String(err?.message ?? err).slice(0, 200)}`)
      return added
    }
    const totalMs = performance.now() - pullT0
    if (totalMs > 200) log(`pullEmotion 慢：总 ${totalMs.toFixed(0)}ms（索引扫描 ${keysMs.toFixed(0)} · intent 循环 ${intentMs.toFixed(0)} · fast 循环 ${fastMs.toFixed(0)} · added=${added}）\n  noteEmotion 分布：calls=${noteStats.calls} seen跳=${noteStats.seenSkip} 扫描累计=${noteStats.scanMs.toFixed(0)}ms local跳=${noteStats.localSkip} rec跳=${noteStats.recSkip} 否决缓存跳=${noteStats.recCacheSkip} delta跳=${noteStats.deltaSkip}——R11 批 F 诊断`)
    noteStats = { calls: 0, seenSkip: 0, scanMs: 0, localSkip: 0, recSkip: 0, deltaSkip: 0, recCacheSkip: 0 }
    if (added) log(`情绪流记了 ${added} 笔`)
    return added
  }

  /* ---------------- 命令本体（回执 = index.js 原 execute 的逐字搬） ---------------- */

  function emotionStateCmd(args) {
    const t = now()
    const c = cfg()
    if (!c.enabled) {
      return {
        ok: false,
        dominant: 'calm',
        label: '平静',
        level: 0,
        levels: {},
        coefficients: {},
        items: [],
        note: '账本现在是关着的（设置 → 记得）。',
      }
    }
    // 先接一次：刚发生的事得能算进来
    try {
      pullFast(t)
    } catch {
      /* 接不上就算了 */
    }
    try {
      pullIntent(t)
    } catch {
      /* 接不上就算了 */
    }
    try {
      pullEmotion(t)
    } catch {
      /* 算不出来就算了 */
    }
    const state = emotionState(t)
    const limit = clamp(args?.limit ?? 8, 1, 50)
    const events = state.lines
      .filter((l) => l.kind === 'event')
      .sort((a, b) => b.at - a.at)
      .slice(0, limit)
    const items = events.map((l) => `${l.id} ${renderEmotionLine(l, t)}`)
    const coeff = {}
    for (const [k, v] of Object.entries(state.coefficients ?? {})) {
      coeff[k] = { coefficient: v.coefficient, halfLife: v.halfLife }
    }
    return {
      ok: true,
      dominant: state.dominant,
      label: state.label,
      level: state.level,
      levels: state.levels,
      coefficients: coeff,
      items,
      note: '',
    }
  }

  function emotionTuneCmd(args) {
    const c = cfg()
    if (!c.enabled) {
      return { ok: false, id: '', emotion: '', from: 0, to: 0, note: '账本现在是关着的（设置 → 记得）。' }
    }
    const emotion = String(args?.emotion ?? '')
    if (!EMOTION_KINDS.includes(emotion)) {
      return {
        ok: false,
        id: '',
        emotion,
        from: 0,
        to: 0,
        note: `只认这七种：${EMOTION_KINDS.join(' / ')}`,
      }
    }
    const to = Number(args?.to)
    if (!Number.isFinite(to) || to <= 0 || to > 3) {
      return { ok: false, id: '', emotion, from: 0, to: 0, note: '系数得在 0 到 3 之间。' }
    }
    const reason = cleanText(args?.reason, 200)
    if (!reason) {
      return {
        ok: false,
        id: '',
        emotion,
        from: 0,
        to,
        note: '改系数得给个理由 —— 写给以后的我看。',
      }
    }
    let halfLife = 0
    if (args?.halfLife !== undefined && args?.halfLife !== null && args?.halfLife !== '') {
      halfLife = clamp(args?.halfLife, 5, 1440)
    }
    const lines = emotionLines()
    const table = emotionCoefficients(lines)
    const from = table[emotion]?.coefficient ?? 1
    const t = now()
    const line = {
      at: t,
      kind: 'tune',
      id: emotionTuneId({ emotion, at: t, to }),
      emotion,
      from,
      to,
      reason,
      ...(halfLife ? { halfLife } : {}),
    }
    try {
      book.appendStream(book.files.emotion, line) // 批 D7：游标不动，tune 行由下次 refresh 进内存（按 id 去重不双记）
      invalidateEmotionState()
    } catch (err) {
      return {
        ok: false,
        id: '',
        emotion,
        from,
        to,
        note: `写不进情绪流的账：${String(err?.message ?? err).slice(0, 120)}`,
      }
    }
    log(`情绪系数改了 ${emotion} ${from} → ${to}${halfLife ? `（半衰期 ${halfLife} 分）` : ''}：${reason}`)
    const note =
      `把「${EMOTION_LABEL[emotion] ?? emotion}」的系数从 ${from} 改成 ${to}` +
      (halfLife ? `，半衰期 ${halfLife} 分钟` : '') +
      `。理由：${reason}。改动只对往后的事生效 —— 已经记下的那几笔还是当时那个数。` +
      `想让它进【我记得的】就拿 remember 写一条，refs 指回 ${line.id}。`
    return { ok: true, id: line.id, emotion, from, to, note }
  }

  /** 违熏。scope 判断在适配层（壳）；ctx = { cwd, sessionId } 只是落账字段。 */
  function vikarmaCmd(args, ctx = {}) {
    if (!cfg().enabled) return { ok: false, id: '', note: '账本现在是关着的。' }
    const seedId = String(args?.seedId ?? '').trim()
    const key = String(seedId ?? '').trim()
    const node = key ? book.nodes.find((n) => n.id === key) ?? null : null
    if (!node) return { ok: false, id: seedId, note: `没有这条种子：${seedId || '（空）'}` }
    if (!String(node.willDo ?? '').trim()) {
      return { ok: false, id: seedId, note: '这条种子没写 will_do —— 没有「说会做得不一样」，就谈不上违熏。' }
    }
    const reason = String(args?.reason ?? '').trim()
    const VIKARMA_REASONS = ['未触发', '语气偏离', '条件不成立']
    if (!VIKARMA_REASONS.includes(reason)) {
      return { ok: false, id: seedId, note: `reason 只认三个：${VIKARMA_REASONS.join(' / ')}` }
    }
    const t = now()
    // echoId 不填：走内存索引拿最近一次现行的行 id —— 不全量扫 echo.jsonl
    let echoId = String(args?.echoId ?? '').trim()
    if (echoId && !echoId.startsWith('e_')) {
      return { ok: false, id: seedId, note: `echoId 得是回声行的 id（e_ 开头）：${echoId.slice(0, 40)}` }
    }
    if (!echoId) {
      echoId = String(book.latestEchoRow.get(seedId)?.rowId ?? '')
    }
    const willDoAll = String(node.willDo ?? '')
    const row = {
      id: `vk_${t.toString(36)}`,
      at: t,
      kind: 'vikarma',
      seedId,
      echoId,
      // 按码点截：长句的 will_do 不劈代理对，超了补 …（2026-11-16 复核建议）
      expected: `${cutByCodePoints(willDoAll, 200)}${Array.from(willDoAll).length > 200 ? '…' : ''}`,
      actual: cutByCodePoints(args?.actual, 200), // R2（R1D-11）：同上，码点安全
      reason,
      sessionId: ctx.sessionId,
      cwd: ctx.cwd,
    }
    try {
      noteVikarma(book, row) // 违熏写入点（批③子步 2 收 core/protocol；失败回执文案不变）
    } catch (err) {
      return { ok: false, id: seedId, note: `违熏写不进去：${String(err?.message ?? err).slice(0, 120)}` }
    }
    // 原话层留痕，跟 forget 一个路数
    try {
      book.appendStream(book.files.lines, {
        id: seedId,
        at: t,
        kind: node.kind,
        // R2（R1D-11）：原话层留痕行同样按码点截（原 slice(0, 80) 会劈代理对）
        text: `违熏：${reason}${args?.actual ? ` —— ${cutByCodePoints(args.actual, 80)}` : ''}`,
        note: 'vikarma',
        sessionId: ctx.sessionId,
        cwd: ctx.cwd,
      })
    } catch {
      /* 原话层写不进去不影响违熏已记 */
    }
    log(`违熏 ${seedId} · ${reason} · echo=${echoId || '（未关联）'}`)
    return {
      ok: true,
      id: row.id,
      note: `「${String(node.text).slice(0, 40)}」这次没做到（${reason}）—— 下次 recall 翻到它时行尾会提醒`,
    }
  }

  return {
    // 命令
    emotionState: emotionStateCmd,
    emotionTune: emotionTuneCmd,
    vikarma: vikarmaCmd,
    // 域助手（后续批次 list/recall/status 迁移时复用，不另拷贝）
    emotionLines,
    emotionStateRaw: emotionState,
    noteEmotion,
    pullFast,
    pullIntent,
    pullEmotion,
    fastSourcePath,
    intentSourcePaths,
    weighedEmotionIds,
    fastAllEvents,
    intentAllEvents,
  }
}
