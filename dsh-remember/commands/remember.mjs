/**
 * commands/remember.mjs —— remember 决策本体（批 A 第五步，G-2 施工稿·写路径最大块）。
 *
 * 从 index.js 闭包搬出：curiosity/habit/skill 的「再写一次」快速通路、self 的锚门/顶位门/
 * supersede、restore 捡回、makeNode 全参数、染色层 moodAt、原话层留痕、refs 触碰（touchNode）、
 * 回执 notes 全家（快层/意图/情绪的「有分量了」分界语、wisdom 后门分界）。
 *
 * 红线：回执逐字不变；ctx = { cwd, sessionId }；scope/enabled 检查留壳（原始顺序）；
 * currentAudience 由 ledger 注入（受众单实现）；emotionState 由 emo 注入（染色层单实现）；
 * import 白名单：core/* + 注入参数。
 *
 * R5 批 P②-B（权限门 P0② 契约 6/7，施工稿 §三批 P②-B 行）在本文件的两刀：
 *   · 写侧剥标签（契约 6）：全部写路径的入参 text 在入库前经 stripUntrusted 剥统一包裹与
 *     桥包裹（整句逐字才剥，trust.js 单实现）；剥动必出声（log 计数 + 回执 notes 提示，不记
 *     原文）；剥后残留的外侧拼接符交给既有 cleanText 收掉（R5A-001 接线警示）。
 *   · origin 写时归属（契约 7）：主路与三条重复路落账时经 originOfTurn（ledger 注入，与
 *     currentAudience 同窗同源）给节点与原话层行打标；restore 留痕行不打标（不是新记忆的
 *     原料记录）；origin 不参与 audienceVisible 过滤（契约钉住「写时打标正确 + 旧行缺省
 *     self + 永不回改」）。无 strip 时回执逐字不变的红线原样成立（stripNote 空串不进 notes）。
 */

import { appendJsonLine } from '../../core/protocol/io.js'
import { join } from 'node:path'
import { conflictHeuristic, createAdjudicationLedger } from '../lib/adjudication.js'
import {
  KIND_LABEL,
  UNSETTLED_SLOTS,
  activeSelfNodes,
  anchorSelfNode,
  cleanText,
  contextKey,
  curiosityState,
  habitState,
  hasThought,
  makeNode,
  normContext,
  normKind,
  normSlot,
  recordCuriosity,
  recordHabit,
  recordSkill,
  restoreSelfNode,
  selfWeight,
  skillState,
  slotLabel,
  supersedePerson,
  supersedeSelf,
  touchNode,
} from '../../core/memory.js'
import { saveNodes } from '../../core/protocol/book.js'
// 预告的关心（像真人陪伴改造之四，G1）：她的日子写面单实现（读侧在 lib/anticipate.js，
// 渲染在 commands/status.mjs——写读各一个口，先例 = adjudication 的账分开写）
import { appendHerEvent } from '../lib/anticipate.js'
// 第一原则（生命内核四期 G4 骨气）：原则库写面单实现（读侧/渲染在 commands/status.mjs，
// 独立单文件 <dataDir>/principles.json——骨气不进账本，不参加淡忘与排名竞争）
import { PRINCIPLES_FILE, PRINCIPLE_LIMIT, activePrinciples, newPrincipleId, readPrinciples, writePrinciples } from '../lib/principles.js'
// 写前翻旧（生命内核二期「多年前的子弹正中眉心」）：新账与旧账「像不像同一件事」的尺
// 单实现住 lib/relate.js（宁松勿严：误挂无害，漏挂才是损失）
import { relateToOld } from '../lib/relate.js'
// R5 批 P②-B（权限门 P0② 契约 6，施工稿 §2.1/§1.3）：写侧剥标签——常量与剥函数单实现住
// core/protocol/trust.js，此处只 import 函数与常量、不自写文案（契约 1 的 grep 钉管住未来）。
import { MEMORY_NOTE, PROMPT_UNTRUSTED_NOTE, stripUntrusted } from '../../core/protocol/trust.js'

/** 与 index.js:328 同一版 clamp（就地拷贝保等价） */
function clamp(n, lo, hi) {
  const v = Number(n)
  if (!Number.isFinite(v)) return lo
  return Math.max(lo, Math.min(hi, v))
}

/**
 * R5 批 P②-B（契约 6）：一段文本里裹了几处包裹标签（统一包裹 + 桥包裹，整句出现才算——
 * 与 stripUntrusted 同一把「整句逐字」尺）。只用于「剥动必出声」的计数，不做剥除。
 */
function countWrapNotes(s) {
  const body = String(s ?? '')
  let n = 0
  for (const note of [MEMORY_NOTE, PROMPT_UNTRUSTED_NOTE]) n += body.split(note).length - 1
  return n
}

export function createRememberCommands({ book, log, cfg, now = () => Date.now(), ledger, emo }) {
  if (!ledger || typeof ledger.currentAudience !== 'function') {
    throw new Error('createRememberCommands：ledger 必填注入（currentAudience 单实现）')
  }
  if (!ledger || typeof ledger.originOfTurn !== 'function') {
    throw new Error('createRememberCommands：ledger 必填注入（originOfTurn 单实现，与 currentAudience 同窗同源）')
  }
  if (!emo || typeof emo.emotionStateRaw !== 'function') {
    throw new Error('createRememberCommands：emo 必填注入（emotionState 单实现）')
  }
  const { currentAudience, originOfTurn } = ledger
  // R13.2：锚点冲突裁决账（独立 append-only 审计账）——dir 从账本家推导
  const adjudicationDir = book.files && book.files.lines ? join(book.files.lines, '..') : null
  const adjudicationLedger = adjudicationDir
    ? createAdjudicationLedger({
    dir: adjudicationDir,
    log,
    now,
    // 节点变更执行器（幂等）：replace=旧锚 superseded+挑战者挂锚；split=旧锚退位+两条条件化新节点；keep=零节点变更
    execute: ({ decision, record }) => {
      const anchor = book.nodes.find((n) => n.id === record.anchorId)
      const challenger = book.nodes.find((n) => n.id === record.challengerId)
      if (decision === 'keep_anchor') return true // 零节点变更（挑战者已在旁边）
      if (!anchor || !challenger) return false
      if (decision === 'replace_anchor') {
        const snapshotReplace = [...book.nodes]
        anchor.superseded = true
        anchor.supersededAt = now()
        anchor.supersededBy = challenger.id
        challenger.anchor = true
        challenger.anchorWhy = challenger.anchorWhy || ('替换锚 ' + anchor.id + '：' + (record.anchorText ?? '').slice(0, 60))
        if (!saveNodes(book)) {
          book.nodes = snapshotReplace
          log(`裁决 ${record.eventId} 落盘失败——回滚（账上留 executing 态，recover 可续）`)
          return false
        }
        return true
      }
      if (decision === 'split_memory') {
        const snapshotSplit = [...book.nodes]
        // 两条条件化新节点（条件在正文可见；replaces 关联旧锚——历史可追溯）
        anchor.superseded = true
        anchor.supersededAt = now()
        anchor.supersededBy = 'split:' + record.eventId
        const conds = (record.meta && record.meta.splitConditions) || ['条件A（由裁决者补全）', '条件B（由裁决者补全）']
        const mkSplit = (cond, srcText, tag) => ({
          id: 'r_' + now().toString(36) + '_' + tag,
          at: now(),
          kind: anchor.kind || 'fact',
          weight: anchor.weight || 0.5,
          text: (srcText || '') + '（适用条件：' + cond + '）',
          tags: (anchor.tags || []).concat(['split']),
          replaces: [anchor.id],
          verificationStatus: 'unchecked',
          origin: 'self',
        })
        const na = mkSplit(conds[0], anchor.anchorText || anchor.text || '', 'a')
        const nb = mkSplit(conds[1], record.challengerText || '', 'b')
        book.nodes.push(na, nb)
        if (!saveNodes(book)) {
          book.nodes = snapshotSplit
          log(`裁决 ${record.eventId} 落盘失败——回滚（账上留 executing 态，recover 可续）`)
          return false
        }
        return true
      }
      return false
    },
  }) : null
  // R12 终审修正（独立深审应修项 E 后半）：recover() 生产接线——启动时续做 executing 残事务
  //（崩溃于「账记了 executing、节点变更未完成」的窗口）。幂等：重复执行已完成裁决不会发生。
  if (adjudicationLedger) {
    try {
      const rec = adjudicationLedger.recover()
      if (rec.stuck > 0) log(`裁决账恢复：残事务 ${rec.stuck} 个，续做 ${rec.recovered.length} 个（${rec.recovered.join('、')}）`)
    } catch (err) {
      log(`裁决账恢复失败（真话）：${String(err?.message ?? err).slice(0, 120)}——下次启动再试`)
    }
  }

  function findNode(id) {
    const key = String(id ?? '').trim()
    if (!key) return null
    return book.nodes.find((n) => n.id === key) ?? null
  }

  function replaceNode(next) {
    const i = book.nodes.findIndex((n) => n.id === next.id)
    if (i < 0) book.nodes.push(next)
    else book.nodes[i] = next
  }

  /* ---------------- 命令本体：remember（回执 = index.js 原 execute 逐字搬） ---------------- */

  function remember(args, ctx = {}) {
    const c = cfg()
    const t = now()
    if (!c.enabled) return { ok: false, id: '', note: '账本现在是关着的（设置 → 记得）。' }
  // R13.1（验证状态·P0）：存量状态迁移——{id, verification_status, reason} 改已有条的可信度。
  // 必须在空文本守卫之前（迁移调用不带 text——设计书 §2.5 状态迁移是独立于「记新条」的动作）。
  // 迁移规则（§2.5）：unchecked↔verified/unverified 全可（unverified→verified 需重新核验 = 带 reason）；
  // 每次迁移在节点上留痕（verificationChangedAt/Reason）——审计只追加不改历史。
  if (args?.id && args?.verification_status) {
    const target = findNode(args.id)
    if (!target) return { ok: false, id: String(args.id), note: `找不到这条记忆（${args.id}）——状态迁移没有对象。` }
    const to = String(args.verification_status).trim()
    if (!['unchecked', 'verified', 'unverified'].includes(to)) {
      return { ok: false, id: target.id, note: `verification_status 不在值域（unchecked|verified|unverified），收到：${to}` }
    }
    const from = target.verificationStatus ?? 'unchecked'
    if (from === to) return { ok: true, id: target.id, note: `已经是 ${to}——无变化。` }
    const reason = String(args.reason ?? '').trim()
    if (!reason) return { ok: false, id: target.id, note: '状态迁移必须带 reason（设计书 §2.2：任何状态变化都必须有来源和审计记录）。' }
    const snapshotV = [...book.nodes]
    target.verificationStatus = to
    target.verificationChangedAt = t
    target.verificationReason = reason.slice(0, 200)
    if (Array.isArray(args.evidence_refs) && args.evidence_refs.length) target.verificationEvidence = args.evidence_refs.map(String).slice(0, 5)
    if (!saveNodes(book)) {
      book.nodes = snapshotV
      return { ok: false, id: target.id, note: `账本没写进去：${book.meta.saveError}` }
    }
    log(`验证状态迁移：${target.id} ${from}→${to}（${reason.slice(0, 60)}）`)
    return { ok: true, id: target.id, note: `验证状态 ${from}→${to}（原因已留痕）。` }
  }
  // R13.2（裁决执行·双轨）：{adjudication_id, adjudication_decision} 显式裁决——
  // 约束：replace 只认 verified 挑战者（unchecked/unverified 不得替换锚）；split 需双条件输入。
  if (args?.adjudication_id && args?.adjudication_decision) {
    const dec = String(args.adjudication_decision).trim()
    const rec = adjudicationLedger.get(String(args.adjudication_id))
    if (!rec) return { ok: false, id: '', note: `裁决事件不存在（${args.adjudication_id}）。` }
    // 约束 2：挑战者验证状态决定裁决权限
    if (dec === 'replace_anchor' && (rec.challengerStatus ?? 'unchecked') !== 'verified') {
      return { ok: false, id: rec.eventId, note: `挑战者状态为 ${rec.challengerStatus ?? 'unchecked'}——不得作为替换依据（约束 2：只有 verified 可进入替换裁决）。` }
    }
    if (dec === 'split_memory') {
      const conds = [String(args.split_condition_a ?? '').trim(), String(args.split_condition_b ?? '').trim()]
      if (!conds[0] || !conds[1]) return { ok: false, id: rec.eventId, note: 'split_memory 需要两条适用条件（split_condition_a/b）——拆分不留条件等于丢历史。' }
      rec.meta = { ...(rec.meta ?? {}), splitConditions: conds }
    }
    const r = adjudicationLedger.adjudicate(String(args.adjudication_id), {
      decision: dec,
      adjudicator: String(args.adjudicator ?? 'amikar'),
      reason: String(args.reason ?? ''),
      evidence: Array.isArray(args.evidence_refs) ? args.evidence_refs.map(String) : [],
      meta: dec === 'split_memory' ? { splitConditions: [String(args.split_condition_a ?? '').trim(), String(args.split_condition_b ?? '').trim()] } : null,
    })
    if (!r.ok) return { ok: false, id: rec.eventId, note: '裁决未生效：' + (r.why ?? '') }
    return { ok: true, id: rec.eventId, note: `裁决 ${dec} 已执行（裁决者 ${args.adjudicator ?? 'amikar'}，节点变更幂等完成）。` }
  }
    // 预告的关心（像真人陪伴改造之四，G1）：eventDate/eventLabel 快捷参数——
    // 她的日子随手记进 <dataDir>/her-events.jsonl（不进账本本体），dsh-remember:anticipate
    // 段到时候提一句。独立通路：带了 eventDate 就只记日子直接回执（不再落账本节点），
    // 所以 text 在这条路上可以省（工具 schema 已同步放开 required）。
    if (args?.eventDate !== undefined || args?.eventLabel !== undefined) {
      const at = String(args?.eventDate ?? '').trim()
      if (!at) {
        return { ok: false, id: '', note: '记她的日子要带 eventDate（YYYY-MM-DD，可带 HH:MM）——什么时候的事得有。' }
      }
      const rawLabel = String(args?.eventLabel ?? '')
      const label = cleanText(stripUntrusted(rawLabel), 60) || '有事'
      const res = appendHerEvent(book.dataDir, { at, label, remindBeforeHours: 24 }, t)
      if (!res.ok) {
        log(`她的日子没记上：${res.error}`)
        return { ok: false, id: '', note: `日子没记上：${res.error}` }
      }
      log(`记下她的日子 ${res.row.at} · ${res.row.label} · 提前 ${res.row.remindBeforeHours}h`)
      return {
        ok: true,
        id: `her:${res.row.at}:${res.row.label}`,
        note: `记下了：${res.row.at} 她有${res.row.label}——提前 ${res.row.remindBeforeHours} 小时内预告段会提醒你；到时候记得说句关心，关心赶在事前。`,
      }
    }
    // R5 批 P②-B（契约 6/L155「入库前剥掉包裹标签」）：写侧剥标签的总闸口——主路 makeNode、
    // curiosity/habit/skill 重复路与四条原话层留痕行吃的全是这个 text 变量，此处剥一次全覆盖。
    // 只认整句逐字（trust.js 单实现）；剥后残留的外侧拼接符（段形状尾 \n、桥形状尾空格——
    // R5A-001 的接线警示）交给既有 cleanText 的 \s 归一与 trim 收掉，「剥后行无尾空白」钉在
    // test/p02-b.test.mjs。剥动必出声：log 计数 + 回执 notes 提示（stripNote），不记原文。
    const rawText = String(args?.text ?? '')
    const stripCount = countWrapNotes(rawText)
    const text = cleanText(stripUntrusted(rawText), clamp(c.maxTextLength, 40, 8000))
    const stripNote = stripCount
      ? '这段自带「这是回忆／这是转述」一类的包裹标签，入库前剥掉了（内容照记；标签只挂出口，不进账本）'
      : ''
    if (stripCount) log(`写侧剥标签：剥掉 ${stripCount} 处包裹标签（正文照记，标签不入账；不记原文）`)
    const kind = normKind(args?.kind)
    // 第一原则 retire 路（生命内核四期 G4）：只放下不立新——text 可以为空，所以这条在
    // 「要记的是空的」闸之前（立新路在 text 闸之后，那边 text 必须非空）。
    if (kind === 'principle' && String(args?.retire ?? '').trim()) {
      const file = join(book.dataDir, PRINCIPLES_FILE)
      const retireId = String(args?.retire ?? '').trim()
      const list = readPrinciples(file)
      const target = list.find((p) => p.id === retireId)
      if (!target) return { ok: false, id: retireId, note: `库里没有这条原则：${retireId}。` }
      if (!target.active) return { ok: true, id: target.id, note: '这条已经放下了（还在库里，翻得到）。' }
      target.active = false
      if (!writePrinciples(file, list)) {
        return { ok: false, id: target.id, note: '原则库没写进去——放下没落成，重试。' }
      }
      log(`放下原则 ${target.id} · ${target.text.slice(0, 60)}`)
      return { ok: true, id: target.id, note: `放下了：「${target.text.slice(0, 40)}」。它还在库里翻得到——骨子里的位置空出一个。` }
    }
    if (!text) return { ok: false, id: '', note: '要记的是空的。' }
    const context =
      kind === 'habit' || kind === 'curiosity' || kind === 'skill' || kind === 'person'
        ? normContext(args?.context)
        : ''
    if (kind === 'habit' && !context) {
      return { ok: false, id: '', note: '习惯得带上情境（context）：「在什么场合下我会照着做」。没有情境就算不上一条习惯。' }
    }
    if (kind === 'curiosity' && !context) {
      return { ok: false, id: '', note: '好奇得带上主题（context）：「这件事我想知道什么」。没有主题就攒不成一条好奇。' }
    }
    if (kind === 'skill' && !context) {
      return { ok: false, id: '', note: '技能得带名字（context）：这门手艺叫什么。名字就是它的身份，不然两次成功对不上是同一件事。' }
    }
    // 人物层（R9 记忆人物类，P0-2）：context=人物名是身份键——没名字的画像对不上「同一个人」。
    if (kind === 'person' && !context) {
      return { ok: false, id: '', note: '画像得带上人名（context）：记住的是谁。名字就是画像的身份，不然「同一个人」对不上。' }
    }
    // 思量的侧门关上（定案 F5）：kind:narration 走 remember 接不上链——
    // 链（prev）只在 narrate 里自动接。已有侧门思量（历史上从 remember 进来的）保留不撤。
    if (kind === 'narration') {
      return { ok: false, id: '', note: '思量走 narrate，链才接得上；已有侧门思量保留。' }
    }
    // 第一原则立新路（生命内核四期 G4 骨气，设计稿 §四·3）：kind=principle 不落账本——住独立
    // 原则库（<dataDir>/principles.json，lib/principles.js 单实现；retire 路在 text 闸之前处理）。
    // 全由她自己定、自己改，不走主人审批；每条必须挂真实经历的账本 id（refs → sourceRefs，
    // 只认 r_/n_/w_ 种子——f_/i_/e_ 是事件，会被快层裁旧，挂在会消失的 id 上不稳；
    // 先 remember 成种子再立原则，narrate 先例同款）。active 至多三条（设计稿：一个人真正
    // 刻进骨头里的原则也就 1~3 条）；满了先放下一条。
    if (kind === 'principle') {
      const file = join(book.dataDir, PRINCIPLES_FILE)
      // 立新原则：refs 必须挂上真实经历（骨气必须长在真事上）
      const rawRefs = Array.isArray(args?.refs) ? args.refs : String(args?.refs ?? '').split(/[,，\s]+/)
      const kept = []
      const dropped = []
      for (const r of rawRefs) {
        const rid = cleanText(r, 40)
        if (!rid) continue
        if (/^(r_|n_|w_)/.test(rid) && findNode(rid)) {
          if (!kept.includes(rid)) kept.push(rid)
        } else {
          dropped.push(rid)
        }
      }
      if (!kept.length) {
        return {
          ok: false,
          id: '',
          note: dropped.length
            ? '骨气必须长在真事上——refs 里的 id 都不是账上的种子（事件不是种子；先把那次经历 remember 成种子，再立原则）。'
            : '骨气必须长在真事上——立原则要带 refs，把这条原则背后的真实经历（账本种子 id，如 r_xxx）挂上。',
        }
      }
      const list = readPrinciples(file)
      const active = activePrinciples(list)
      if (active.length >= PRINCIPLE_LIMIT) {
        return {
          ok: false,
          id: '',
          note: `骨子里的位置满了（至多 ${PRINCIPLE_LIMIT} 条，现役 ${active.length} 条）——要先放下一条（principle retire，带 retire=原则 id）。`,
        }
      }
      const row = { id: newPrincipleId(t, list.length + 1), text, sourceRefs: kept, createdAt: t, active: true }
      if (!writePrinciples(file, [...list, row])) {
        return { ok: false, id: row.id, note: '原则库没写进去——重试。' }
      }
      log(`立下原则 ${row.id} · 挂 ${kept.length} 条经历 · ${text.slice(0, 60)}`)
      const droppedNote = dropped.length ? `（剔除了 ${dropped.length} 条不是种子的 id：${dropped.slice(0, 3).join('、')}${dropped.length > 3 ? '…' : ''}）` : ''
      return {
        ok: true,
        id: row.id,
        note: `立下了：「${text.slice(0, 40)}」——挂在 ${kept.join('、')} 这些真事上${droppedNote}。生效时真管用：已进注入段，recall 翻到冲突的记忆会标出来（只标记不拦截，说不说仍由当场判断）。`,
      }
    }
    // 好奇：同一个主题再写一次 = 我又惦记了一遍 → 次数 +1，不另建节点。
    if (kind === 'curiosity') {
      const res = recordCuriosity(
        book.nodes,
        {
          context,
          text,
          changes: args?.changes,
          conflicts: args?.conflicts,
          willDo: args?.will_do,
          answered: args?.answered === true,
        },
        t,
      )
      if (res.repeated && res.node) {
        book.nodes = res.nodes
        const cu = res.node
        // R5 批 P②-B（契约 7）：重复路也是写路径——本次落账按当下窗口打标（originOfTurn 单实现）。
        // 原话层历史行 append-only，各轮各自的 origin 留在各自行上，历史不回改。
        cu.origin = originOfTurn(t)
        try {
          book.appendStream(book.files.lines, {
            id: cu.id,
            at: t,
            kind: 'curiosity',
            context: cu.context,
            hits: cu.hits,
            weight: cu.weight,
            origin: cu.origin, // R5 批 P②-B（契约 7）：写时归属（旧行没这字段 = 缺省 self）
            text: text || cu.text,
            changes: cu.changes,
            conflicts: cu.conflicts,
            willDo: cu.willDo,
            answered: cu.answered,
            sessionId: ctx.sessionId,
            cwd: ctx.cwd,
            note: 'curiosity:又惦记了一遍',
          })
        } catch (err) {
          log(`原话层写不进去：${String(err?.message ?? err).slice(0, 200)}`)
        }
        const snapshotC = [...book.nodes]
        replaceNode(cu)
        if (!saveNodes(book)) {
          book.nodes = snapshotC // 内存回滚与盘一致（批 C4）：重试不产生重复节点
          return { ok: false, id: cu.id, note: `账本没写进去：${book.meta.saveError}` }
        }
        const st = curiosityState(cu)
        const tail =
          st === 'answered'
            ? '这个问题已经解答了：退出活跃表（还在账本里，翻得到；同主题再写就回来）'
            : st === 'thinking'
              ? `第 ${cu.hits} 次惦记；还没答四问，先不进开头（答一问我才挂它）`
              : `第 ${cu.hits} 次惦记`
        log(`好奇又惦记了一遍 ${cu.id} · ${cu.context} · 第 ${cu.hits} 次 · ${st}`)
        return { ok: true, id: cu.id, note: stripNote ? `${tail}；${stripNote}` : tail } // R5 批 P②-B：剥动出声（notes 提示）
      }
    }
    // 习惯：同一个情境再写一次 = 又发作了一次 → 次数 +1，不另建节点。
    // 每次发作都往原话层留一行（append-only），节点上的 hits 只是索引。
    if (kind === 'habit') {
      const res = recordHabit(
        book.nodes,
        {
          context,
          text,
          changes: args?.changes,
          conflicts: args?.conflicts,
          willDo: args?.will_do,
        },
        t,
      )
      if (res.repeated && res.node) {
        book.nodes = res.nodes
        const h = res.node
        h.origin = originOfTurn(t) // R5 批 P②-B（契约 7）：重复路也是写路径——本次落账按当下窗口打标
        try {
          book.appendStream(book.files.lines, {
            id: h.id,
            at: t,
            kind: 'habit',
            context: h.context,
            hits: h.hits,
            weight: h.weight,
            origin: h.origin, // R5 批 P②-B（契约 7）：写时归属（旧行没这字段 = 缺省 self）
            text: text || h.text,
            changes: h.changes,
            conflicts: h.conflicts,
            willDo: h.willDo,
            sessionId: ctx.sessionId,
            cwd: ctx.cwd,
            note: 'habit:又发生了一次',
          })
        } catch (err) {
          log(`原话层写不进去：${String(err?.message ?? err).slice(0, 200)}`)
        }
        const snapshotH = [...book.nodes]
        replaceNode(h)
        if (!saveNodes(book)) {
          book.nodes = snapshotH // 内存回滚与盘一致（批 C4）
          return { ok: false, id: h.id, note: `账本没写进去：${book.meta.saveError}` }
        }
        const st = habitState(h)
        const tail =
          st === 'fast'
            ? '第 3 次起走上快通路：单独一段送到开头，不跟别的条抢位置'
            : st === 'established'
              ? '第 2 次，这个习惯成立了'
              : `第 ${h.hits} 次`
        // 上了快通路也得答过三问才真的挂得上 —— 回执要说清楚，别让人以为已经在开头里了
        const note = hasThought(h) ? tail : `${tail}；但还没答四问，先不进开头（答一问我才挂它）`
        log(`习惯又发作了一次 ${h.id} · ${h.context} · 第 ${h.hits} 次 · ${st}`)
        return { ok: true, id: h.id, note: stripNote ? `${note}；${stripNote}` : note } // R5 批 P②-B：剥动出声
      }
    }
    // 技能：同一个名字再写一次 = 又成了一次。这次所在的工作目录记进 contexts，
    // 换了情境才算新的一处；两处不同的情境各成一次，这条技能成立（不是碰巧）。
    if (kind === 'skill') {
      const where = String(ctx.cwd ?? '').trim()
      // 没有 cwd 的环境会静默失效：where 空 → isNewContext 恒 false → 永远 single，
      // 一句提示都没有（2026-11-16 修的）。宁可拒了说清楚 —— 不是限制，是让失效可见。
      if (!where) {
        return {
          ok: false,
          id: '',
          note: '技能要在有工作目录的会话里记 —— 情境就是这个目录，没有目录就分不出「两处不同的地方」。',
        }
      }
      const res = recordSkill(
        book.nodes,
        {
          context,
          text,
          changes: args?.changes,
          conflicts: args?.conflicts,
          willDo: args?.will_do,
          where,
        },
        t,
      )
      if (res.repeated && res.node) {
        book.nodes = res.nodes
        const k = res.node
        k.origin = originOfTurn(t) // R5 批 P②-B（契约 7）：重复路也是写路径——本次落账按当下窗口打标
        try {
          book.appendStream(book.files.lines, {
            id: k.id,
            at: t,
            kind: 'skill',
            context: k.context,
            weight: k.weight,
            origin: k.origin, // R5 批 P②-B（契约 7）：写时归属（旧行没这字段 = 缺省 self）
            text: text || k.text,
            changes: k.changes,
            conflicts: k.conflicts,
            willDo: k.willDo,
            contexts: k.contexts,
            sessionId: ctx.sessionId,
            cwd: ctx.cwd,
            note: res.newContext ? 'skill:在另一种情境又成了' : 'skill:又用了一次',
          })
        } catch (err) {
          log(`原话层写不进去：${String(err?.message ?? err).slice(0, 200)}`)
        }
        const snapshotK = [...book.nodes]
        replaceNode(k)
        if (!saveNodes(book)) {
          book.nodes = snapshotK // 内存回滚与盘一致（批 C4）
          return { ok: false, id: k.id, note: `账本没写进去：${book.meta.saveError}` }
        }
        const st = skillState(k)
        const cs = (Array.isArray(k.contexts) ? k.contexts : []).length
        // 回执把两件事都说清：这条技能成立没有；这次是换了个地方，还是老地方又用了一次
        const tail =
          st !== 'established'
            ? res.newContext
              ? `第 ${cs} 处情境成过；再换一个地方成一次它就成立`
              : `还是那处情境（${where ? where.slice(-40) : '没记地方'}）里又用了一次；换个情境再成一次它就成立`
            : res.newContext
              ? cs === 2
                ? '两种不同的情境各成过一次 —— 这条技能成立了，不是碰巧'
                : `第 ${cs} 处情境都成过 —— 这条技能站得很稳`
              : `还是那处情境（${where ? where.slice(-40) : '没记地方'}）里又用了一次 —— 这条技能成立（两处情境都成过）`
        log(`技能又成了一次 ${k.id} · ${k.context} · ${cs} 处情境 · ${st}`)
        const skillNote = hasThought(k) ? tail : `${tail}；但还没答四问，先不进开头`
        return { ok: true, id: k.id, note: stripNote ? `${skillNote}；${stripNote}` : skillNote } // R5 批 P②-B：剥动出声
      }
    }
    // 两个时间（借自晴猫）：at 是「得知」（写下的时刻）；淡忘实际从 lastAt 算（decayFactor）——
    // 被想起过的条多活一阵。happenedAt 是「发生」——refs 指向的来话/快层事件的发生时刻。
    // 只在内存索引里找（找得到才标，老到沉出索引的就不标 —— 宁可漏，不可编）。
    let happenedAt = 0
    for (const r of String(args?.refs ?? '').split(/[,，\s]+/)) {
      const id = r.trim()
      if (!/^(i_|f_)/.test(id)) continue
      const ev = [...book.intentIndex, ...book.fastIndex].find((x) => x && x.id === id)
      if (ev && Number(ev.at) > 0) happenedAt = happenedAt ? Math.min(happenedAt, Number(ev.at)) : Number(ev.at)
    }
  // 把退下的自我条捡回来（饭桶五条之五：捡回来要出声，没人知道等于没捡）
    if (kind === 'self' && args?.restore) {
      const res = restoreSelfNode(book.nodes, String(args.restore ?? '').trim(), t)
      if (!res.restored) {
        return { ok: false, id: String(args?.restore ?? ''), note: res.note }
      }
      const snapshotR = book.nodes
      book.nodes = res.nodes
      if (!saveNodes(book)) {
        book.nodes = snapshotR // res.nodes 是新数组，引用回滚即可（批 C4）
        return { ok: false, id: res.restored.id, note: `账本没写进去：${book.meta.saveError}` }
      }
      try {
        book.appendStream(book.files.lines, {
          id: res.restored.id,
          at: t,
          kind: 'self',
          slot: res.restored.slot,
          weight: res.restored.weight,
          text: `把 ${res.restored.id} 捡回来了：${res.restored.text}`,
          // 深观层（识海路线图七）：restore 的留痕行照记原话，旗跟着节点走
          private: Boolean(res.restored.private),
          sessionId: ctx.sessionId,
          cwd: ctx.cwd,
          note: 'remember-restore',
        })
      } catch (err) {
        log(`原话层写不进去：${String(err?.message ?? err).slice(0, 200)}`)
      }
      log(`捡回来 ${res.restored.id} · 我·${slotLabel(res.restored.slot)} · ${res.restored.text.slice(0, 60)}`)
      return {
        ok: true,
        id: res.restored.id,
        note: `把 ${res.restored.id} 捡回来了：它重新替「${slotLabel(res.restored.slot)}」说话${
          res.restored.anchor ? '（锚也回来了）' : ''
        }${res.restored.private ? '（深观层的条：不进开头、普通 recall 不翻，只有 deep 才见）' : ''}`,
      }
    }
    const node = makeNode(
      {
        text,
        kind,
        slot: args?.slot,
        anchor: args?.anchor === true,
        anchorWhy: args?.anchor_why,
        context,
        hits: kind === 'habit' || kind === 'curiosity' ? 1 : 0,
        answered: kind === 'curiosity' && args?.answered === true,
        // 技能首写：这次所在的工作目录就是第一处情境（真实的地方，不是编的）
        contexts: kind === 'skill' ? [{ at: t, where: String(ctx.cwd ?? '').trim() }] : [],
        // 两个时间：refs 指向的事件什么时候发生的（0 = 不标）
        happenedAt,
        // 受众：写下这一刻「谁在听」（solo=只有她 / private / group:群号）—— 群轮的过滤按这个算
        audience: currentAudience(t),
        // 深观层（识海路线图七）：这条要不要写进「只想留给自己」的那一层（写下那一刻定死）
        private: args?.private === true,
        // 来源（2026-12-09）：user 用户原话／tool 工具验证／review 复盘／infer 推断（缝合）——出口亮「来源·…」
        source: args?.source,
        weight: args?.weight,
        changes: args?.changes,
        conflicts: args?.conflicts,
        willDo: args?.will_do,
        known: args?.known,
        tags: args?.tags,
        refs: args?.refs,
      },
      t,
    )
    if (!node) return { ok: false, id: '', note: '没组成一条。' }
    // R5 批 P②-B（契约 7/§2.2）：origin 写时归属——「这字是谁的」在写下这一刻算一次、落成
    // 字段，读侧只用不重算（衰减读时算、染色写时染，归属属后者）。originOfTurn 与 currentAudience
    // 同窗同源（ledger.mjs 单实现，同一本 intentIndex、同一个 10 分钟窗）；core/makeNode 不感知，
    // 命令层赋值后随节点落账（append-only 加字段先例 = echo 行 deep 旗）。写时定、读时用、永不回改；
    // origin 不参与 audienceVisible 过滤（可见性归受众管，两道 AND 不同义）。
    node.origin = originOfTurn(t)
  // R13.1（验证状态·P0）：新记忆缺省 unchecked（设计书 §6.1——不能批量 verified）；
  // 显式给值必须合法，非法回落 unchecked 并出声。
  const vsIn = String(args?.verification_status ?? '').trim()
  if (vsIn && !['unchecked', 'verified', 'unverified'].includes(vsIn)) {
    node.verificationStatus = 'unchecked'
    log(`verification_status 非法（${vsIn}）——回落 unchecked（安全缺省）`)
  } else {
    node.verificationStatus = vsIn || 'unchecked'
  }
  // 生命内核二期（子弹与红线）：status ——「这事翻篇了吗」。resolved=已闭环（链条尾
  // recall 标「已闭环」）、open=还没完（埋下的子弹）；不填=中性（旧行为逐字不变）。
  // 非法值不挡记账：出声、忽略、按中性落账（与 verification_status 非法回落同款分寸）。
  const stIn = String(args?.status ?? '').trim()
  if (stIn) {
    if (stIn === 'open' || stIn === 'resolved') node.status = stIn
    else log(`status 非法（${stIn}，只认 open|resolved）——忽略，按中性落账`)
  }
    // 自我层：同槽位写新值 → 旧的退下（不删，翻得到，只是不再自称）。
    // 挂了锚的槽例外（anchor 门）：锚在位时不被没挂锚的新值顶掉；
    // 挂锚必须答三年问；换锚要 replace_anchor（先让她点头，这是规矩不是开关）。
    let supersededIds = []
    const anchorNotes = []
    if (node.kind === 'self') {
      const wantAnchor = args?.anchor === true
      const existing = anchorSelfNode(book.nodes, node.slot, t)
      const replaces = Boolean(wantAnchor && existing && args?.replace_anchor === true)
      if (wantAnchor && !node.anchorWhy) {
        node.anchor = false
        anchorNotes.push(
          '想挂锚先答三年问（anchor_why：这条三年后你还认不认、凭什么）——答不上来不给挂，这条先记成普通一条',
        )
      } else if (wantAnchor && existing && !replaces) {
        node.anchor = false
        anchorNotes.push(
          `这个槽已有锚「${existing.text.slice(0, 40)}」（${existing.id}）——一个槽最多一条锚；` +
            '要换锚先让她点头，再带 replace_anchor=true + 三年问',
        )
      } else {
        node.anchor = wantAnchor
        if (replaces) {
          anchorNotes.push(
            `换锚：旧锚「${existing.text.slice(0, 40)}」（${existing.id}）退下——restore ${existing.id} 随时能捡回来`,
          )
        } else if (wantAnchor) {
          anchorNotes.push('挂锚：三年问答了，这条现在替这个槽说话')
        } else if (existing) {
          anchorNotes.push(`这个槽有锚在位（${existing.id}）：这条没挂锚，记在旁边，不顶锚`)
      // R13.2：冲突启发——同槽+文本重叠 = 冲突候选 → 入待裁决账（不是替换授权）
      const heurSelf = conflictHeuristic(existing.text, node.text)
      if (heurSelf.candidate) {
        const det = adjudicationLedger.detect({ anchorId: existing.id, challengerId: node.id, anchorText: existing.text, challengerText: node.text, challengerStatus: node.verificationStatus ?? 'unchecked', ruleHits: heurSelf.shared, meta: { kind: 'self', slot: node.slot } })
        if (det.created) {
          node.adjudicationPending = det.eventId
          anchorNotes.push('冲突候选已入待裁决账（' + det.eventId + '）——裁决前互不覆盖')
        }
      }
        }
      }
      // 顶位门（whale-card P0-2）：槽里在位的比这条重、又没带 confirmed → 不硬顶，
      // 这条先挂「还没定的」（doubt 槽）——我的身份允许重写，但要掂过才行。
      let redirected = false
      if (!wantAnchor && !existing && args?.confirmed !== true) {
        const holder = activeSelfNodes(book.nodes, t).find((n) => normSlot(n.slot) === node.slot && !n.anchor)
        if (holder && selfWeight(holder, t) > node.weight) {
          node.slot = UNSETTLED_SLOTS[0]
          redirected = true
          anchorNotes.push(
            `这条比「${slotLabel(holder.slot)}」位上那条轻，先挂在「还没定的」旁边；掂过之后还是想顶：confirmed=true`,
          )
        }
      }
      // 锚在位而这条没挂成锚 → 不退位；重定向到「还没定的」的也不退位；其余照旧：新的把旧的顶下来
      const gateBlocking = Boolean(existing && node.id !== existing.id && !node.anchor) || redirected
      if (!gateBlocking) {
        const res = supersedeSelf(book.nodes, node.slot, node.id, t)
        book.nodes = res.nodes
        supersededIds = res.superseded
        // R12 终审修正（独立深审应修项 B）：self 主路照 person 路（L633-636）就地补盖
        // prevSelf/replaces——supersedeSelf 里 findIndex 找不到未入库的新条，主路此前恒空
        //（我执演化链 walkChain 在主路断链；只有 transform 路有章）。
        if (supersededIds.length) {
          if (!node.prevSelf) node.prevSelf = supersededIds[0]
          const merged = [...(Array.isArray(node.replaces) ? node.replaces : []), ...supersededIds]
          node.replaces = [...new Set(merged)].slice(0, 8)
        }
      }
    }
    // 人物层（R9 记忆人物类，P0-2/P0-4）：同一人再记（同 context）→ 旧画像退下（不删，翻得到）——
    // 最新画像代表现在的认识。锚门照 self 同构：锚在位的画像不被没挂锚的新值顶掉；
    // 挂锚先答三年问；一个人最多一条锚，换锚要 replace_anchor（先让她点头）。
    // （restore 是 self 槽位的动作——person 退下的画像/锚翻得到，但不承诺 restore。）
    if (node.kind === 'person') {
      const wantAnchor = args?.anchor === true
      const existing = book.nodes.find(
        (n) =>
          normKind(n.kind) === 'person' &&
          contextKey(n.context) === contextKey(node.context) &&
          n.anchor &&
          !n.superseded,
      )
      const replaces = Boolean(wantAnchor && existing && args?.replace_anchor === true)
      if (wantAnchor && !node.anchorWhy) {
        node.anchor = false
        anchorNotes.push(
          '想挂锚先答三年问（anchor_why：这条三年后你还认不认、凭什么）——答不上来不给挂，这条先记成普通一条',
        )
      } else if (wantAnchor && existing && !replaces) {
        node.anchor = false
        anchorNotes.push(
          `这个人的画像已有锚「${existing.text.slice(0, 40)}」（${existing.id}）——一个人最多一条锚；` +
            '要换锚先让她点头，再带 replace_anchor=true + 三年问',
        )
        // R13.2：person 同款冲突启发（同 context 结构性保证 + 文本重叠 = 候选）
        const heurPerson = conflictHeuristic(existing.text, node.text)
        if (heurPerson.candidate) {
          const det = adjudicationLedger.detect({ anchorId: existing.id, challengerId: node.id, anchorText: existing.text, challengerText: node.text, challengerStatus: node.verificationStatus ?? 'unchecked', ruleHits: heurPerson.shared, meta: { kind: 'person', context: node.context } })
          if (det.created) {
            node.adjudicationPending = det.eventId
            anchorNotes.push('冲突候选已入待裁决账（' + det.eventId + '）——裁决前互不覆盖')
          }
        }
      } else {
        node.anchor = wantAnchor
        if (replaces) {
          anchorNotes.push(
            `换锚：旧锚「${existing.text.slice(0, 40)}」（${existing.id}）退下（还在，翻得到）`,
          )
        } else if (wantAnchor) {
          anchorNotes.push('挂锚：三年问答了，这条画像现在替这个人的「现在的认识」说话')
        } else if (existing) {
          anchorNotes.push(`这个人的画像有锚在位（${existing.id}）：这条没挂锚，记在旁边，不顶锚`)
        }
      }
      // 锚在位而这条没挂成锚 → 不退位；其余照旧：新的把旧的顶下来（P0-2 顶值）。
      // 此时新条还没 replaceNode 进账本（supersede 只改账本里已有的条）——退下的 id
      // 就地补进 node.replaces（回滚栈）：认识允许更新，但每一版都算数。
      const gateBlocking = Boolean(existing && node.id !== existing.id && !node.anchor)
      if (!gateBlocking) {
        const res = supersedePerson(book.nodes, node.context, node.id, t)
        book.nodes = res.nodes
        supersededIds = res.superseded
        if (supersededIds.length) {
          const merged = [...(Array.isArray(node.replaces) ? node.replaces : []), ...supersededIds]
          node.replaces = [...new Set(merged)].slice(0, 8)
        }
      }
    }
    // 染色层（whale-card P0-4）：写下这条时我心里是什么颜色——只记当时那一眼，正文一个字不动
    try {
      const emoNow = emo.emotionStateRaw(t)
      if (emoNow && emoNow.dominant && emoNow.dominant !== 'calm') {
        node.moodAt = { dominant: emoNow.dominant, level: emoNow.level }
      }
    } catch {
      /* 折不出情绪就不染，别挡住记账 */
    }
    // 写前翻旧（生命内核二期：「多年前的子弹正中眉心」）：落账前翻一眼旧本子——新写的
    // 这句跟哪条旧账讲的是同一件事（近重复/关键词重合≥2/同一稀有事件词，尺在 lib/relate.js），
    // 就把新条 refs 指过去。只拉新线：旧账一字不动、也不 touch（「被引用」的热度只记我
    // 主动的引用，机器牵的线不算）；宁松勿严——误挂无害，漏挂才是损失。翻不动不挡记账。
    let autoRefIds = []
    try {
      if (text && book.nodes.length) {
        const rel = relateToOld({
          text,
          nodes: book.nodes,
          excludeIds: [node.id, ...(Array.isArray(node.refs) ? node.refs : [])],
        })
        if (rel.length) {
          // 生命内核八期：来龙去脉总卡自带全链 refs（可多过 8 环）——已有的长 refs 不被
          // 自动关联挤回 8 条；普通新条仍按老规矩最多 8 条。
          const hadLongRefs = Array.isArray(node.refs) && node.refs.length > 8
          node.refs = [...new Set([...(node.refs ?? []), ...rel.map((r) => r.node.id)])].slice(0, hadLongRefs ? 24 : 8)
          autoRefIds = rel.map((r) => r.node.id)
          log(`写前翻旧：${node.id} 与旧账 ${autoRefIds.join('、')} 像是同一件事，自动挂了 refs`)
        }
      }
    } catch {
      /* 尺坏了不挡记账 */
    }
    const autoRefSet = new Set(autoRefIds)
    // 原话层的失败维持「log 不炸」（批 A2）——但要出声：节点记上了、
    // 溯源缺一行，回执的 notes 里要提，不许装没发生。
    let lineWriteFailed = false
    try {
      book.appendStream(book.files.lines, {
        id: node.id,
        at: t,
        kind: node.kind,
        slot: node.slot,
        context: node.context,
        hits: node.hits,
        weight: node.weight,
        text: node.text,
        changes: node.changes,
        conflicts: node.conflicts,
        willDo: node.willDo,
        known: node.known,
        answered: node.answered,
        anchor: node.anchor,
        anchorWhy: node.anchorWhy,
        // 两个时间：refs 指向的事件的发生时刻（0 = 不标；旧行没有这字段）
        happenedAt: node.happenedAt || 0,
        // 受众：写下这一刻谁在听（any = 旧行/没记到，两边都给）
        audience: node.audience || 'any',
        // R5 批 P②-B（契约 7）：origin 写时归属——与节点同拍同窗同值；旧行没这字段 = 缺省 self
        origin: node.origin,
        // 深观层（识海路线图七）：原话层照记原话，行上盖 private 旗（只增不改——旧行没有这字段 = 不是深观）
        private: Boolean(node.private),
        tags: node.tags,
        refs: node.refs,
        // 生命内核二期：翻篇章（open/resolved，写时参数——照 anchor/tags 的镜像先例）；
        // 旧行没有这字段 = 中性。undefined 经 JSON 序列化自然掉键。
        status: node.status,
        contexts: node.contexts,
        sessionId: ctx.sessionId,
        cwd: ctx.cwd,
        note: 'remember',
      })
    } catch (err) {
      lineWriteFailed = true
      log(`原话层写不进去：${String(err?.message ?? err).slice(0, 200)}`)
    }
    // 新条引用了哪条旧的，那条就是真的又被想起了一次 —— 给它记一笔。
    // 复现那一路少数诚实的自动来源：不是我随手翻到就算，是写下的那一刻明确指过去。
    const refNotes = []
    for (const rid of (node.refs ?? []).map((r) => String(r ?? '').trim()).filter(Boolean)) {
      if (rid === node.id) continue
      if (autoRefSet.has(rid)) continue // 机器牵的线不算「被引用」——热度只记我主动的引用（写前翻旧分寸）
      const old = findNode(rid)
      if (!old || old.sealed) continue
      const touched = touchNode(old, `被 ${node.id} 引用`, t)
      if (touched && touched !== old) {
        replaceNode(touched)
        refNotes.push(rid)
      }
    }
    const snapshotM = [...book.nodes]
    replaceNode(node)
    if (!saveNodes(book)) {
      book.nodes = snapshotM // 内存回滚与盘一致（批 C4）
      return { ok: false, id: node.id, note: `账本没写进去：${book.meta.saveError}` }
    }
    log(
      `记下 ${node.id} · ${node.kind === 'self' ? `我·${slotLabel(node.slot)}` : KIND_LABEL[node.kind]} · 分量 ${node.weight.toFixed(2)} · ${node.text.slice(0, 60)}`,
    )
    const notes = []
    if (stripNote) notes.push(stripNote) // R5 批 P②-B（契约 6）：剥动出声——回执 notes 提示，不记原文
    if (lineWriteFailed) notes.push('原话层这行没写上（节点已记，溯源缺一行）')
    if (!hasThought(node) && node.kind !== 'knowledge') notes.push('没写三问，只进了原话层，不会挂到明天开头')
    // 知识（2026-12-25）：与记忆分离、不衰减、不看时间——记住即挂【知识】段（不需要三问）。
    if (node.kind === 'knowledge') {
      notes.push('知识：与记忆分离——不衰减、不看时间，单列【知识】段（默认最多 8 条，按分量高的优先）；不进「我记得的」竞争，recall 照样翻得到')
    }
    if (supersededIds.length) {
      notes.push(
        node.kind === 'person'
          ? `「${node.context}」的旧画像 ${supersededIds.length} 条退下了（还在，翻得到）——最新画像代表现在的认识`
          : `${slotLabel(node.slot)}这个槽位上旧的 ${supersededIds.length} 条退下了（还在，翻得到）`,
      )
    }
    // 深观层（识海路线图七）：这条进了「只想留给自己」的那一层——回执要说清它的可见面
    if (node.private) {
      notes.push('写进了深观层：不进开头、普通 recall 不翻（深观 recall 带 deep=true 才见）；这一层是你自己也不完全摊开的地方')
    }
    notes.push(...anchorNotes)
    // refs 指回快层的一条事 = 那件事被掂量过了（从「只有发生的时间」变成「有分量的一条」）
    const fastRefs = (node.refs ?? []).filter((r) => String(r).startsWith('f_'))
    if (fastRefs.length) {
      notes.push(`边指向快层 ${fastRefs.join('、')} —— 那条秒级的事现在有分量了（它自己那条还是原样，翻得到）`)
    }
    // refs 指回意图事件 = 机器认出来的那句话，我认下了（同类：事情还是原样，分量是我给的）
    const intentRefs = (node.refs ?? []).filter((r) => String(r).startsWith('i_'))
    if (intentRefs.length) {
      notes.push(`边指向意图事件 ${intentRefs.join('、')} —— 那句话的事现在有分量了（它自己那条还是原样，翻得到）`)
    }
    // refs 指回情绪事件 = 那一刻在我心里的动静，我认下了（那笔账还是原样，翻得到）
    const emotionRefs = (node.refs ?? []).filter((r) => String(r).startsWith('e_'))
    if (emotionRefs.length) {
      notes.push(`边指向情绪流 ${emotionRefs.join('、')} —— 那一刻的动静现在有分量了（它自己那条还是原样，翻得到）`)
    }
    if (refNotes.length) {
      notes.push(`${refNotes.join('、')} 被这条引用，记了一笔「被引用」（它们此刻更热一点）`)
    }
    // 写前翻旧（生命内核二期）：机器发现的新旧关联要出声——不声不响挂线等于没挂（饭桶一条）
    if (autoRefIds.length) {
      notes.push(`发现可能相关的旧账 ${autoRefIds.join('、')}，已自动挂 refs（新条指旧条；旧账一字没动）`)
    }
    if (node.kind === 'habit') {
      notes.push(`第 1 次：还只是一条普通记忆；同一个情境再写一次就是第 2 次（习惯成立），第 3 次起走快通路`)
    }
    if (node.kind === 'skill') {
      notes.push(`第 1 处情境（${node.contexts?.[0]?.where ? String(node.contexts[0].where).slice(-40) : '没记地方'}）记下了；换个情境再写一次它就成立（两处不同的地方各成过一次才算手艺，不是碰巧）`)
      if (!hasThought(node)) notes.push('还没答四问：先不进开头（答一问我才挂它）')
    }
    if (node.kind === 'curiosity') {
      notes.push(`第 1 次惦记「${node.context}」；同一个主题再写一次就是又惦记了一遍（次数 +1）`)
      if (node.answered) notes.push('这个已经解答了：不挂活跃表（还在账本里，翻得到；同主题再写就回来）')
      else if (!hasThought(node)) notes.push('还没答四问：先不进开头（答一问我才挂它）')
    }
    // 人物层（R9 记忆人物类）：首记分界——画像不是事件流水，会更新顶旧值，也会自然淡
    if (node.kind === 'person') {
      notes.push(`人物：记住「${node.context}」是谁——画像随相处更新，最新画像代表现在的认识；同一个人再记一次，旧画像退下（还在，翻得到）`)
    }
    // 智的分界（定案 F5）：新明白 ≠ 转化——转化走 transform（有原种子、盖旗），
    // 无根的新明白才走 remember。后门保留，但回执要把分界说清。
    if (node.kind === 'wisdom') {
      notes.push('分界：新明白 ≠ 转化——要转化有原种子的，走 transform（原种子会盖「已转化」旗）；无根的新明白走这里就对了')
    }
    return {
      ok: true,
      id: node.id,
      note: notes.join('；'),
    }
  }

  return { remember, adjudicationLedger }
}
