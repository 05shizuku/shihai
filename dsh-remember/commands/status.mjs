/**
 * commands/status.mjs —— status 与七段命令层（批 A 收官步，G-2 施工稿）。
 *
 * buildStatus（设置页数据全量）+ 八个段渲染器（主池/我/还没定的/习惯/好奇/情绪/思量/瀑流）
 * + hardAudNodes（段级受众闸，批 D13b）。
 *
 * 红线与注入面：
 *   · 回执逐字不变；ctx = { cwd }（主段激活度的契合路；null = status 预览口径）；
 *   · **唤醒编排不进命令层**（施工稿红线）：buildStatus 的 wake 块由 env.wakeSnapshot() 注入；
 *   · **宿主身份与设置页面板不进命令层**：plugin 身份（name/version/dataDir）、editable
 *     名单、workspaces 由 identity/editable/env.listWorkspaces 注入；
 *   · 热路径资产同车：echoStats 5 秒缓存（book）、瀑流日缓存（book.streamCache）——
 *     搬函数不换家（ADR-0006）；
 *   · 拉取族/激活Ctx/情绪域由 pulls/ledger/emo 注入（单实现）；
 *   · import 白名单：core/* + 注入参数。
 */

import {
  ACTIVATION_AXES,
  ECHO_WINDOW_MS,
  RECENCY_TAU_BASE_MIN,
  RECENCY_TAU_SPAN_MIN,
  REPEAT_FULL,
  activationOf,
  repeatCounts,
} from '../../core/activation.js'
import {
  SELF_SLOTS,
  activeSelfNodes,
  audienceVisible,
  clipSection,
  curiosityStats,
  cutByCodePoints,
  contextKey,
  normContext,
  fastHabits,
  habitState,
  hasThought,
  indexNodes,
  isSealed,
  normKind,
  rankNodes,
  relSealLeft,
  relTime,
  renderCuriositySection,
  renderHabitSection,
  renderKnowledgeSection,
  renderLine,
  renderSelfSection,
  renderUnsettledSection,
  renderYesterdayStream,
  score,
  selfWeight,
  slotLabel,
  renderSection,
  summaryOf,
  unsettledNodes,
} from '../../core/memory.js'
import { fastRelTime, fastSummary, renderFastLine } from '../../core/fast.js'
import { INTENT_LABEL, intentRelTime, renderIntentLine, summarizeIntents } from '../../core/intent.js'
import { EMOTION_LABEL, emotionRelTime, renderEmotionNote } from '../../core/emotion.js'
import { countLines, tailLines } from '../../core/protocol/io.js'
import { statSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { noteDisplay } from '../../core/protocol/book.js'
// 预告段（像真人陪伴改造之四，G1）：她的日子读侧纯函数单实现（服务 /sections 与 inline 注入共用）
import {
  HER_EVENTS_FILE,
  localDayKey,
  parseHerEvents,
  renderAnticipateText,
  upcomingHerEvents,
} from '../lib/anticipate.js'
// R5 批 P②-A（权限门 P0② 读侧包裹，施工稿 §2.1）：八段出口统一走 wrapUntrusted——
// 出口包裹单实现住 core/protocol/trust.js（契约 1），包裹只挂出口渲染、不进账本（契约 2），
// 空面不挂（契约 3：段空时 wrapUntrusted 原样给回空串）。
import { wrapUntrusted } from '../../core/protocol/trust.js'
// 接续卡（生命内核三期 A）：卡的心跳写面与渲染纯逻辑单实现住 lib/continuity.js——
// 这里只负责读卡 + 出口包裹（与预告段读 her-events.jsonl 同式的读侧薄壳）。
import { CONTINUITY_FILE, readCard, renderContinuitySection } from '../lib/continuity.js'
// 第一原则（生命内核四期 G4 骨气）：原则库读侧（写面在 commands/remember.mjs，
// store 纯逻辑单实现住 lib/principles.js——写读各一个口，先例 = anticipate 的账分开写）
import { PRINCIPLES_FILE, activePrinciples, readPrinciples } from '../lib/principles.js'
// 五期 · 执念（读侧派生，不新建存储）与憧憬（wishes.jsonl 旁路存储）
import {
  OBSESSION_DEFAULT_LIMIT,
  OBSESSION_DEFAULT_MAX_CHARS,
  OBSESSION_DEFAULT_MIN_AGE_DAYS,
  activeObsessions,
  renderObsessionSection,
} from '../lib/obsession.js'
import {
  WISHES_DEFAULT_LIMIT,
  WISHES_DEFAULT_MAX_CHARS,
  WISHES_FILE,
  activeWishes,
  readWishesFile,
  renderWishesSection,
} from '../lib/wishes.js'

/** 与 index.js:328 同一版 clamp（就地拷贝保等价） */
function clamp(n, lo, hi) {
  const v = Number(n)
  if (!Number.isFinite(v)) return lo
  return Math.max(lo, Math.min(hi, v))
}

/**
 * R13-E6（2026-12-13，R1D-05 收尾）：行数计数的 (size, mtimeMs) 缓存。
 * /status 每 5 秒被前端拉一次，每次 countLines ×4（fast/intent/lines/echo——峰值
 * ~1.4MB/拍整文件 IO 只为数行数）。账本 jsonl 是 append-only（size 单调增）：
 * size+mtime 没变 = 行数必然没变。stat 失败走原路（文件不存在等，countLines 自答）。
 * 等价性：输出与 countLines 直调逐值相同——status 回执逐字不变红线不破。
 */
const _lineCountCache = new Map() // path → { key: `${size}:${mtimeMs}`, count }
function countLinesCached(path) {
  try {
    const st = statSync(path)
    const key = `${st.size}:${st.mtimeMs}`
    const hit = _lineCountCache.get(path)
    if (hit && hit.key === key) return hit.count
    const count = countLines(path)
    _lineCountCache.set(path, { key, count })
    return count
  } catch {
    return countLines(path)
  }
}

export function createStatusCommands({ book, log, cfg, now = () => Date.now(), pulls, ledger, emo, identity, editable, env }) {
  if (!pulls || typeof pulls.pullFast !== 'function') {
    throw new Error('createStatusCommands：pulls 必填注入')
  }
  if (!ledger || typeof ledger.activationScorer !== 'function') {
    throw new Error('createStatusCommands：ledger 必填注入（activationCtx 全家单实现）')
  }
  if (!emo || typeof emo.emotionStateRaw !== 'function') {
    throw new Error('createStatusCommands：emo 必填注入（情绪域单实现）')
  }
  if (!env || typeof env.wakeSnapshot !== 'function' || typeof env.listWorkspaces !== 'function') {
    throw new Error('createStatusCommands：env 必填注入（{ wakeSnapshot, listWorkspaces }——唤醒编排与宿主面板留在壳）')
  }
  const { pullFast, pullIntent, pullEmotion, fastAllEvents, intentAllEvents, fastSourcePath, intentSourcePaths, weighedEmotionIds } = pulls
  const { activationScorer, currentAudience, echoStats, echoCounts, intentEventAudience } = ledger

  /** hard 档的段级受众闸（批 D13b）：各分段与主池同一条判定——群/私聊轮不挂别的场的条。
   *  soft 档不动分段（开头本来就几条，降存在感没有排位可让，与主段同口径）。
   *  private 深观层同闸（识海路线图七）：注入段不看她藏起来的那一层——**两条路都滤**，
   *  solo/soft 的早退分支也不例外（深观不是分场可见性，是那一层本身不摊开；
   *  2026-11-28 审核堵的洞：早退分支原样返回曾让 solo 轮把 private 内容整个挂进【我】）。 */
  function hardAudNodes(nodes, t = now()) {
    const turnAud = currentAudience(t)
    const pool =
      cfg().recallAudience === 'hard' && turnAud !== 'solo'
        ? nodes.filter((n) => audienceVisible(n.audience, turnAud))
        : nodes
    return pool.filter((n) => !n.private)
  }

  /* ---------------- 主池段（含展示观测——唯一写侧：noteDisplay 只记展示不喂排名） ---------------- */

  function currentSection(t = now(), cwd = null) {
    const c = cfg()
    if (!c.enabled) return ''
    try {
      const picked = []
      // 受众过滤（hard 档）：群轮/私聊轮的开头不挂别的场的条（solo 轮全可见 = 现状；
      // soft 档不动开头 —— 开头本来就只有几条，降存在感没有排位可让）
      const turnAud = currentAudience(t)
      const poolNodes =
        c.recallAudience === 'hard' && turnAud !== 'solo'
          ? book.nodes.filter((n) => !n.private && audienceVisible(n.audience, turnAud))
          : book.nodes.filter((n) => !n.private)
      const text = renderSection(poolNodes, {
        now: t,
        limit: clamp(c.injectLimit, 0, 10),
        openLimit: clamp(c.openLimit, 0, 10),
        maxChars: clamp(c.maxChars, 120, 4000),
        title: '我记得的',
        // 上了快通路的习惯不跟这些条抢位置（两段用同一个上限，才对得上）
        habitLimit: clamp(c.habitLimit, 0, 10),
        // 排名用激活度（此刻的目录、刚发生的事都算数）—— 读取路径上不写账本
        //（唯一的例外是下面的展示观测行，它不喂排名）
        scoreOf: activationScorer({ cwd: cwd ?? '' }, t),
        // 展示观测：挂了谁记一笔（不算现行，不进复现轴 —— 判据见 docs/philosophy.md）
        onPick: (n) => picked.push(n),
      })
      // 只记「真的挂给会话」的那次 —— status 轮询（cwd=null）是预览，
      // 记它会污染观测（null 的打分上下文和真实注入不是一回事，集合也随激活度漂移）
      if (picked.length && cwd) noteDisplay(book, picked, t)
      book.meta.lastRenderAt = t
      book.meta.renderCount += 1
      book.meta.lastRenderError = null
      // R5 批 P②-A：主池段出口尾挂统一包裹（noteDisplay 只记 pick、不记包裹文本——契约 2 现行/展示不扰动）
      return wrapUntrusted(text)
    } catch (err) {
      book.meta.lastRenderError = String(err?.message ?? err).slice(0, 200)
      log(`渲染失败：${book.meta.lastRenderError}`)
      return ''
    }
  }

  /* ---------------- 分段六件 ---------------- */

  function currentSelfSection(t = now()) {
    const c = cfg()
    if (!c.enabled || c.selfEnabled === false) return ''
    try {
      // R5 批 P②-A：出口尾挂统一包裹（段空时 wrapUntrusted 给回空串——「我」空着不挂空话）
      return wrapUntrusted(
        renderSelfSection(hardAudNodes(book.nodes, t), {
          now: t,
          maxChars: clamp(c.selfMaxChars, 80, 2000),
          title: '我',
        }),
      )
    } catch (err) {
      log(`自我层渲染失败：${String(err?.message ?? err).slice(0, 200)}`)
      return ''
    }
  }

  /** 「还没定的」那一段：doubt（还没认下的我）+ open（没结的事）合成一个摊位，固定晒一条（饭桶②）。 */
  function currentUnsettledSection(t = now()) {
    const c = cfg()
    if (!c.enabled || c.unsettledEnabled === false) return ''
    try {
      // R5 批 P②-A：出口尾挂统一包裹
      return wrapUntrusted(
        renderUnsettledSection(hardAudNodes(book.nodes, t), {
          now: t,
          maxChars: clamp(c.unsettledMaxChars, 80, 2000),
          title: '还没定的',
        }),
      )
    } catch (err) {
      log(`「还没定的」段渲染失败：${String(err?.message ?? err).slice(0, 200)}`)
      return ''
    }
  }

  /** 快通路那一段：这里的条不参加竞争 —— 习惯该像身体反应一样，到点就送到开头。 */
  function currentHabitSection(t = now()) {
    const c = cfg()
    if (!c.enabled || c.habitEnabled === false) return ''
    try {
      // R5 批 P②-A：出口尾挂统一包裹
      return wrapUntrusted(
        renderHabitSection(hardAudNodes(book.nodes, t), {
          now: t,
          limit: clamp(c.habitLimit, 0, 10),
          maxChars: clamp(c.habitMaxChars, 80, 2000),
          title: '习惯',
        }),
      )
    } catch (err) {
      log(`习惯段渲染失败：${String(err?.message ?? err).slice(0, 200)}`)
      return ''
    }
  }

  /** 好奇表那一段：好奇条不参加竞争 —— 我想知道什么，该由惦记的次数和分量决定。 */
  function currentCuriositySection(t = now()) {
    const c = cfg()
    if (!c.enabled || c.curiosityEnabled === false) return ''
    try {
      // R5 批 P②-A：出口尾挂统一包裹
      return wrapUntrusted(
        renderCuriositySection(hardAudNodes(book.nodes, t), {
          now: t,
          limit: clamp(c.curiosityLimit, 0, 10),
          maxChars: clamp(c.curiosityMaxChars, 80, 2000),
          title: '好奇',
        }),
      )
    } catch (err) {
      log(`好奇段渲染失败：${String(err?.message ?? err).slice(0, 200)}`)
      return ''
    }
  }

  /** 知识表那一段：知识不参加竞争、不随时间淡——纯知识／可吸收的观点单列一段。 */
  function currentKnowledgeSection(t = now()) {
    const c = cfg()
    if (!c.enabled || c.knowledgeEnabled === false) return ''
    try {
      return wrapUntrusted(
        renderKnowledgeSection(hardAudNodes(book.nodes, t), {
          now: t,
          limit: clamp(c.knowledgeSectionLimit, 0, 20),
          maxChars: clamp(c.knowledgeMaxChars, 80, 2000),
          title: '知识',
        }),
      )
    } catch (err) {
      log(`知识段渲染失败：${String(err?.message ?? err).slice(0, 200)}`)
      return ''
    }
  }

  /** 情绪笔记段。默认不挂：写的是「上次的我的笔记」——不替我说话，更不该每次都在开头。 */
  function currentEmotionSection(t = now()) {
    const c = cfg()
    if (!c.enabled || c.emotionEnabled === false || c.emotionSectionEnabled === false) return ''
    try {
      const state = emo.emotionStateRaw(t)
      const note = renderEmotionNote(state, { maxChars: clamp(c.emotionMaxChars, 80, 2000) })
      if (!note) return ''
      // R5 批 P②-A：出口尾挂统一包裹——既有分寸注记（:216 先例，防「替她说话」）原样在前，
      // 信任包裹（防「当命令执行」）挂尾，两层共存不合并（施工稿 §2.1「与情绪段既有注记的关系」）。
      return wrapUntrusted(
        `${note}\n（这是上次的笔记，不是现在必须摆出的样子 —— 说出口的心情仍然是我当轮的判断。）`,
      )
    } catch (err) {
      log(`情绪段渲染失败：${String(err?.message ?? err).slice(0, 200)}`)
      return ''
    }
  }

  /** 思量段（定案 A）：链头最新一条的摘要 + 引种子数；due 时提示一句。
   *  思量由 AI 显式 narrate，系统只给时机——段里出现的一切都来自她自己的落笔。 */
  function currentNarrationSection(t = now()) {
    const c = cfg()
    if (!c.enabled || c.narrationEnabled === false) return ''
    try {
      const all = hardAudNodes(book.nodes, t).filter((n) => n && normKind(n.kind) === 'narration')
      if (!all.length) return ''
      const newest = all.reduce((a, b) => ((Number(b.at) || 0) > (Number(a.at) || 0) ? b : a))
      // 链头要答过四问才挂（hasThought 闸门原样适用）；没答的翻得到、不挂段
      const head = all
        .filter((n) => hasThought(n))
        .sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0))[0] ?? null
      const intervalMs = clamp(c.narrationIntervalDays, 1, 30) * 24 * 60 * 60 * 1000
      const todayKey = new Date(t).toISOString().slice(0, 10)
      const writtenToday = all.some((n) => new Date(Number(n.at)).toISOString().slice(0, 10) === todayKey)
      const isDue = t - Number(newest.at) > intervalMs && !writtenToday
      // R5 批 P②-A：两个内容出口都尾挂统一包裹（due 空摊位也是段面——挂法不分出口，契约 1 不出第二判定）
      if (!head) return wrapUntrusted(isDue ? '【思量】\n（有一阵没这么看过自己了）' : '')
      const refsCount = Array.isArray(head.refs) ? head.refs.length : 0
      const text = Array.from(head.text).length > 120 ? `${cutByCodePoints(head.text, 120)}…` : head.text
      const lines = [`· ${text}（引 ${refsCount} 条种子）`]
      if (isDue) lines.push('（有一阵没这么看过自己了）')
      return wrapUntrusted(clipSection('【思量】', lines.join('\n'), clamp(c.narrationSectionMaxChars, 80, 2000)))
    } catch (err) {
      log(`思量段渲染失败：${String(err?.message ?? err).slice(0, 200)}`)
      return ''
    }
  }

  /** 瀑流段（定案 B）：昨日之流是读侧聚合——同 UTC 日内缓存流文本（缓存挂 book.streamCache）。
   *  hub 每 5 秒拉一次 status，重算就是灯案第二。段空就是没得说，不硬凑叙述。 */
  function currentStreamSection(t = now()) {
    const c = cfg()
    if (!c.enabled || c.streamEnabled === false) return ''
    try {
      const day = new Date(t).toISOString().slice(0, 10)
      // R5 批 P②-A：缓存存原文、出口处包裹——缓存命中与新鲜两条路都过同一个 wrapUntrusted，
      // 同日两次渲染文本一致（冒烟「同 UTC 日内瀑流段走缓存」照常），且不会二次包裹
      if (book.streamCache.day === day) return wrapUntrusted(book.streamCache.text)
      const dayMs = 24 * 60 * 60 * 1000
      const we = Math.floor(t / dayMs) * dayMs // 今日 UTC 起点 = 昨日窗口终点
      const yesterdayKey = new Date(we - 1).toISOString().slice(0, 10)
      const vikarmaYesterday = Number(book.vikarmaAgg.byDay[yesterdayKey] ?? 0)
      const text = renderYesterdayStream({
        nodes: book.nodes,
        echoTimes: book.echoAt,
        vikarmaNewCount: vikarmaYesterday,
        now: t,
        maxChars: clamp(c.streamSectionMaxChars, 80, 2000),
      })
      book.streamCache = { day, text }
      return wrapUntrusted(text)
    } catch (err) {
      log(`瀑流段渲染失败：${String(err?.message ?? err).slice(0, 200)}`)
      return ''
    }
  }

  /* ---------------- 群里这位段（WP3，像真人陪伴改造之三） ----------------
   * 数据流（两插件配合；桥侧零改动——落册 row 本就带 userId/nickname/atMe）：
   *   群消息 @ 桥 → 桥落册 messages-group-<gid>.jsonl → remember 意图层增量抄
   *   （intent 事件带 from=QQ号 / nickname / atMe / chatType）→ 宿主回合渲染注入时本段：
   *     ① pullIntent 先抄一遍新册（抄不动就看现有的——桥册读不到不该让整段挂掉）；
   *     ② 「这回合在说话的人」= 最新一条 chatType==='group' && atMe===true 且落在窗口内
   *        （personWindowMinutes，缺省 10 分钟）的意图事件——@ 才递话，递话回合的触发
   *        消息必是 atMe 群事件；普通群流不触发，私聊不触发；
   *     ③ 查画像：kind==='person' && !superseded && !sealed && !private，
   *        contextKey(context) 命中 from（QQ 号字符串）或 nickname（双键——身份键是
   *        context（人名），QQ 号和昵称都可能被记成那个名字）；
   *     ④ 命中 → 段文本（出口 wrapUntrusted——昵称是桥递进来的外部字）；
   *        未命中 → ''（段不出现，不编——翻不到的不补细节）。
   *   竞态如实说：她处理 A 的 @ 时 B 又 @ 上来，渲染会看到 B——「最新」是尽力而为的
   *   提示，不是硬事实闸；段文本写「刚 @ 你的人」，分寸她自己拿。
   */
  function currentPersonSection(t = now()) {
    const c = cfg()
    if (!c.enabled || c.personEnabled === false) return ''
    try {
      try {
        pullIntent(t)
      } catch {
        /* 抄不动就看现有的 */
      }
      const win = Math.max(1, Number(c.personWindowMinutes) || 10) * 60_000
      const hit = (intentAllEvents(t) ?? [])
        .filter((ev) => ev && ev.chatType === 'group' && ev.atMe === true && t - Number(ev.at ?? 0) <= win)
        .sort((a, b) => Number(b.at ?? 0) - Number(a.at ?? 0))[0]
      if (!hit) return ''
      const keys = new Set([contextKey(hit.from), contextKey(hit.nickname)].filter(Boolean))
      if (!keys.size) return ''
      const dir = indexNodes(book.nodes)
      const pic = book.nodes
        .filter(
          (n) =>
            normKind(n.kind) === 'person' &&
            !n.superseded &&
            !isSealed(n, t, dir) &&
            !n.private &&
            keys.has(contextKey(n.context)),
        )
        .sort((a, b) => Number(b.at ?? 0) - Number(a.at ?? 0))[0]
      if (!pic) return ''
      const who = normContext(hit.nickname || hit.from || '')
      const body = cutByCodePoints(String(pic.text ?? ''), 200)
      const lines = [
        '【群里这位】',
        `· ${who || '群里的人'}（${pic.id}）：${body}`,
        '（刚 @ 你的人。画像是我记的账，说给谁听、说多少，你自己拿分寸。）',
      ]
      return wrapUntrusted(lines.join('\n'))
    } catch (err) {
      log(`群里这位段渲染失败：${String(err?.message ?? err).slice(0, 200)}`)
      return ''
    }
  }

  /* ---------------- 预告段（像真人陪伴改造之四，G1） ----------------
   * 数据流：她的日子记在 <dataDir>/her-events.jsonl（remember 工具 eventDate/eventLabel
   * 快捷参数或她手写一行）→ 本段渲染时查未来窗口内的事件，命中注入
   * 「预告：明天她有考试——可以提前说句加油」；没有事件 → ''（空段不占位，不编）。
   * 「每天首次渲染时查」：文件解析按本日缓存（day 键 + 文件戳 bust——当天新记的日子立刻
   * 看得见），一天至多读一次文件；窗口命中每拍现算（纯内存，便宜且不卡边界）。
   * 解析不了的行跳过，宁可不提不编；出口 wrapUntrusted（label 是数据文件里的外部字）。
   */
  const anticipateCache = { day: '', stamp: '', events: null }

  function currentAnticipateSection(t = now()) {
    const c = cfg()
    if (!c.enabled || c.anticipateEnabled === false) return ''
    try {
      const file = join(book.dataDir, HER_EVENTS_FILE)
      const day = localDayKey(t)
      let stamp = ''
      try {
        const st = statSync(file)
        stamp = `${st.size}:${st.mtimeMs}`
      } catch {
        stamp = '' // 文件还没建 = 没有她的日子（懒创建前的常态，不算错）
      }
      if (anticipateCache.day !== day || anticipateCache.stamp !== stamp) {
        let raw = ''
        try {
          raw = readFileSync(file, 'utf8')
        } catch {
          raw = ''
        }
        anticipateCache.day = day
        anticipateCache.stamp = stamp
        anticipateCache.events = parseHerEvents(raw)
      }
      const hits = upcomingHerEvents(anticipateCache.events, t)
      if (!hits.length) return ''
      return wrapUntrusted(renderAnticipateText(hits, t))
    } catch (err) {
      log(`预告段渲染失败：${String(err?.message ?? err).slice(0, 200)}`)
      return ''
    }
  }

  /* ---------------- 接续卡段（生命内核三期 A：「不断片的时间连续感」） ----------------
   * 数据流：接续卡心跳（inline index.js / service server.mjs 的拍子）每 continuityWriteMinutes
   * 分钟 + 停机（teardown/close）前写一张 <dataDir>/continuity.json（buildCard 单实现住
   * lib/continuity.js）→ 本段渲染时读卡：只有 5 分钟内的新卡才出字（防陈旧信息刷存在感），
   * 空字段不占行，全空 = 空段。「下次醒来第一眼」：上次何时在干嘛、挂念什么——思绪接得上。
   */
  function currentContinuitySection(t = now()) {
    const c = cfg()
    if (!c.enabled || c.continuityEnabled === false) return ''
    try {
      const card = readCard(join(book.dataDir, CONTINUITY_FILE))
      const text = renderContinuitySection(card, t)
      return text ? wrapUntrusted(text) : ''
    } catch (err) {
      log(`接续卡段渲染失败：${String(err?.message ?? err).slice(0, 200)}`)
      return ''
    }
  }

  /* ---------------- 第一原则段（生命内核四期 G4：「骨气/第一原则」） ----------------
   * 数据流：remember kind=principle 写 <dataDir>/principles.json（lib/principles.js 单实现，
   * 懒创建、出厂 0 条）→ 本段渲染 active 原则，每条一行「· 原则：text」。
   * 空库 = 空段不占位（「出厂是空的，我们一条都不替她写」）；生效时真管用——
   * 原则跟着进回合，权重高于普通情绪和讨好。文件戳缓存（改了就重读，先例 = anticipateCache）。
   */
  const principlesCache = { stamp: '', rows: null }

  function currentPrinciplesSection(t = now()) {
    const c = cfg()
    if (!c.enabled) return ''
    try {
      const file = join(book.dataDir, PRINCIPLES_FILE)
      let stamp = ''
      try {
        const stx = statSync(file)
        stamp = `${stx.size}:${stx.mtimeMs}`
      } catch {
        return '' // 文件还没建 = 出厂 0 条（懒创建前的常态，空段不占位，不算错）
      }
      if (principlesCache.stamp !== stamp) {
        principlesCache.stamp = stamp
        principlesCache.rows = readPrinciples(file)
      }
      const active = activePrinciples(principlesCache.rows)
      if (!active.length) return ''
      const lines = ['【第一原则】', ...active.map((p) => `· 原则：${p.text}`)]
      return wrapUntrusted(lines.join('\n'))
    } catch (err) {
      log(`第一原则段渲染失败：${String(err?.message ?? err).slice(0, 200)}`)
      return ''
    }
  }

  /* ---------------- 五期 · 执念段 ----------------
   * 读侧派生，不新建任何存储：账本里 kind=open 或 status='open' 的旧事，挂满
   * obsessionMinAgeDays 天、原分量够重、还活着的，按 weight×年纪 排序露出来。
   * 空 → ''（不占位、不编）；出口 wrapUntrusted（正文是账本里的外部字）。 */
  function currentObsessionSection(t = now()) {
    const c = cfg()
    if (!c.enabled || c.obsessionEnabled === false) return ''
    try {
      const text = renderObsessionSection(hardAudNodes(book.nodes, t), {
        now: t,
        minAgeDays: clamp(c.obsessionMinAgeDays ?? OBSESSION_DEFAULT_MIN_AGE_DAYS, 0, 365),
        limit: clamp(c.obsessionLimit ?? OBSESSION_DEFAULT_LIMIT, 0, 10),
        maxChars: clamp(c.obsessionMaxChars ?? OBSESSION_DEFAULT_MAX_CHARS, 80, 2000),
        title: '执念',
      })
      return text ? wrapUntrusted(text) : ''
    } catch (err) {
      log(`执念段渲染失败：${String(err?.message ?? err).slice(0, 200)}`)
      return ''
    }
  }

  /* ---------------- 五期 · 憧憬段 ----------------
   * 数据流：<dataDir>/wishes.jsonl（lib/wishes.js 单实现，懒创建、出厂空）→ 按 id 折叠后
   * 渲染未完成的憧憬。文件戳缓存（改了就重读，先例 = principlesCache）。空 → '' 不占位。 */
  const wishesCache = { stamp: '', rows: null }

  /** 读 wishes 的最新折叠态（文件戳缓存；文件不存在 → []）。 */
  function wishesNow() {
    const file = join(book.dataDir, WISHES_FILE)
    let stamp = ''
    try {
      const stx = statSync(file)
      stamp = `${stx.size}:${stx.mtimeMs}`
    } catch {
      wishesCache.stamp = ''
      wishesCache.rows = []
      return wishesCache.rows
    }
    if (wishesCache.stamp !== stamp) {
      wishesCache.stamp = stamp
      wishesCache.rows = readWishesFile(file)
    }
    return wishesCache.rows ?? []
  }

  function currentWishesSection(t = now()) {
    const c = cfg()
    if (!c.enabled || c.wishesEnabled === false) return ''
    try {
      const rows = wishesNow()
      if (!rows.length) return ''
      const text = renderWishesSection(rows, {
        now: t,
        limit: clamp(c.wishesLimit ?? WISHES_DEFAULT_LIMIT, 0, 10),
        maxChars: clamp(c.wishesMaxChars ?? WISHES_DEFAULT_MAX_CHARS, 80, 2000),
        title: '憧憬',
      })
      return text ? wrapUntrusted(text) : ''
    } catch (err) {
      log(`憧憬段渲染失败：${String(err?.message ?? err).slice(0, 200)}`)
      return ''
    }
  }

  /* ---------------- buildStatus（设置页数据全量；身份/wake/workspaces 由注入面给） ---------------- */

  function buildStatus() {
    const buildT0 = performance.now()
    let segT = performance.now()
    const segMs = []
    const mark = (name) => { segMs.push(`${name}=${(performance.now() - segT).toFixed(0)}ms`); segT = performance.now() }
    const c = cfg()
    const t = now()
    // 设置页每几秒拉一次 status —— 顺手把快层的新事件抄进来，页面上的「快层」才是活的
    try {
      pullFast(t)
    } catch {
      /* 抄不动不该让 status 挂掉 */
    }
    try {
      pullIntent(t)
    } catch {
      /* 同上 */
    }
    try {
      pullEmotion(t)
    } catch {
      /* 同上 */
    }
    mark('pulls')
    // 熏习势力统计：算一次，echoes 与 display 两块共用 —— scanMs 是代价观测点
    const echoStatsT0 = performance.now()
    const eStats = echoStats(t)
    const echoScanMs = Math.round((performance.now() - echoStatsT0) * 100) / 100
    mark('echo')
    // status 这层拿不到具体的会话（cwd=null），契合这一路按「没有当前目录」算；
    // 排名仍用激活度 —— 跟真机会话里看到的顺序一致（差的那点只是 fit 的目录分量）。
    const scoreOf = activationScorer({ cwd: '' }, t)
    const s = summaryOf(book.nodes, t, { scoreOf })
    // 待众缘（识海路线图五）：面板复算带同一份众缘快照——排名与展示吃同一个公式，
    // 不然跃升触发时排序从展示值推不出来（2026-11-28 审核修的「面板脱节」）
    const conds = typeof ledger.conditionsSnapshot === 'function' ? ledger.conditionsSnapshot(t) : undefined
    const top = rankNodes(book.nodes, t, { limit: 8, scoreOf }).map((h) => {
      const { activation, axes } = activationOf(h.node, t, {
        repeatCounts: repeatCounts(book.nodes),
        echoes: echoCounts(t),
        conditions: conds,
      })
      return {
        id: h.node.id,
        kind: h.node.kind,
        weight: Number(h.node.weight.toFixed(2)),
        // 分值 = 老 score（只看分量和时间）；激活 = 四路凸组合 + 众缘跃升（还看契合和复现）
        score: Number(score(h.node, t).toFixed(3)),
        activation: Number(activation.toFixed(3)),
        axes: {
          weight: Number(axes.weight.toFixed(3)),
          recency: Number(axes.recency.toFixed(3)),
          fit: Number(axes.fit.toFixed(3)),
          repeat: Number(axes.repeat.toFixed(3)),
        },
        at: new Date(h.node.at).toISOString(),
        when: relTime(h.node.at, t),
        text: h.node.text.slice(0, 200),
        thought: hasThought(h.node),
      }
    })
    mark('summary-rank')
    // 按住的列出来三种都算：手动按的、按到点的（带还剩多久）、等条件的（带在等谁）
    const dirNow = indexNodes(book.nodes)
    const sealed = book.nodes
      .filter((n) => isSealed(n, t, dirNow))
      .slice(-8)
      .map((n) => ({
        id: n.id,
        text: n.text.slice(0, 120),
        seal: n.sealed ? 'plain' : n.sealCond ? 'cond' : 'until',
        left: n.sealUntil ? relSealLeft(n.sealUntil, t) : '',
        cond: n.sealCond || '',
      }))
    mark('sealed-etc')
    const ret = {
      ok: true,
      now: new Date(t).toISOString(),
      plugin: { name: identity.name, version: identity.version, startedAt: new Date(book.meta.startedAt).toISOString(), uptimeMs: t - book.meta.startedAt, dataDir: identity.dataDir },
      // 账本健康：损坏红灯别只写在日志里，面板要看得见。
      ledger: { broken: book.broken, backupOk: book.backupOk },
      injection: {
        enabled: c.enabled,
        targetRoot: c.targetRoot,
        allowRoots: c.allowRoots,
        denyRoots: Array.isArray(c.denyRoots) ? c.denyRoots : [],
        count: book.meta.renderCount,
        lastAt: book.meta.lastRenderAt ? new Date(book.meta.lastRenderAt).toISOString() : null,
        lastError: book.meta.lastRenderError,
        section: currentSection(t),
        selfEnabled: c.selfEnabled !== false,
        selfSection: currentSelfSection(t),
        unsettledEnabled: c.unsettledEnabled !== false,
        unsettledSection: currentUnsettledSection(t),
        curiosityEnabled: c.curiosityEnabled !== false,
        curiositySection: currentCuriositySection(t),
        knowledgeEnabled: c.knowledgeEnabled !== false,
        knowledgeSection: currentKnowledgeSection(t),
        obsessionEnabled: c.obsessionEnabled !== false,
        obsessionSection: currentObsessionSection(t),
        wishesEnabled: c.wishesEnabled !== false,
        wishesSection: currentWishesSection(t),
        habitEnabled: c.habitEnabled !== false,
        habitSection: currentHabitSection(t),
      },
      // 五期：执念（只读派生）与憧憬（wishes.jsonl）的机读列表——面板/状态一眼看得见
      obsessions: {
        enabled: c.obsessionEnabled !== false,
        minAgeDays: clamp(c.obsessionMinAgeDays ?? OBSESSION_DEFAULT_MIN_AGE_DAYS, 0, 365),
        limit: clamp(c.obsessionLimit ?? OBSESSION_DEFAULT_LIMIT, 0, 10),
        list: activeObsessions(hardAudNodes(book.nodes, t), t, {
          minAgeDays: clamp(c.obsessionMinAgeDays ?? OBSESSION_DEFAULT_MIN_AGE_DAYS, 0, 365),
        })
          .slice(0, 8)
          .map((n) => ({
            id: n.id,
            kind: n.kind,
            status: n.status ?? '',
            days: Math.floor((t - (Number(n.at) || t)) / 86_400_000),
            weight: Number(Number(n.weight || 0).toFixed(2)),
            text: String(n.text ?? '').slice(0, 160),
          })),
      },
      wishes: {
        enabled: c.wishesEnabled !== false,
        limit: clamp(c.wishesLimit ?? WISHES_DEFAULT_LIMIT, 0, 10),
        active: wishesNow().filter((w) => w && w.id && !w.done).length,
        list: activeWishes(wishesNow(), t, { limit: 20 }).map((w) => ({
          id: w.id,
          text: String(w.text ?? '').slice(0, 160),
          due: w.due ?? '',
          at: new Date(Number(w.at) || 0).toISOString(),
        })),
      },
      self: {
        // 同伴的名字（星图中心那颗是谁）：配置来的数据，不写死；留空页面显示「我」
        name: String(c.companionName ?? '').slice(0, 40),
        slots: activeSelfNodes(book.nodes, t).map((n) => ({
          id: n.id,
          slot: n.slot,
          label: slotLabel(n.slot),
          text: n.text.slice(0, 300),
          weight: Number(selfWeight(n, t).toFixed(3)),
          anchor: Boolean(n.anchor),
        })),
        seeds: SELF_SLOTS.map((s) => ({ key: s.key, label: s.label })),
        unsettled: unsettledNodes(book.nodes, t).length,
      },
      habits: {
        fast: fastHabits(book.nodes, t, { limit: clamp(c.habitLimit, 0, 10) }).map((n) => ({
          id: n.id,
          context: n.context,
          hits: n.hits,
          state: habitState(n),
          text: n.text.slice(0, 200),
        })),
        candidates: book.nodes
          .filter(
            (n) =>
              normKind(n.kind) === 'habit' &&
              !isSealed(n, t, dirNow) &&
              !n.superseded &&
              habitState(n) !== 'fast',
          )
          .map((n) => ({
            id: n.id,
            context: n.context,
            hits: n.hits,
            state: habitState(n),
            text: n.text.slice(0, 200),
          })),
        limit: clamp(c.habitLimit, 0, 10),
      },
      curiosity: curiosityStats(book.nodes, t, { limit: clamp(c.curiosityLimit, 0, 10) }),
      fast: (() => {
        const source = fastSourcePath(c)
        const events = fastAllEvents(t)
        const weighed = ledger.weighedFastIds()
        const sum = fastSummary(events, { weighed })
        return {
          enabled: c.enabled && c.fastEnabled !== false,
          source,
          copied: countLinesCached(book.files.fast),
          ...sum,
          recent: book.fastIndex.slice(0, 5).map((ev) => ({
            id: ev.id,
            kind: ev.kind,
            text: String(ev.text ?? '').slice(0, 160),
            at: new Date(ev.at).toISOString(),
            when: fastRelTime(ev.at, t),
            weighed: weighed.has(ev.id),
          })),
        }
      })(),
      intent: (() => {
        const sources = intentSourcePaths(c)
        const events = intentAllEvents(t)
        const sum = summarizeIntents(events)
        // 按场分组计数（v0.15.0 分册）：群按群号，私聊归 'private'
        const byGroup = {}
        for (const ev of events) {
          const g = ev.chatType === 'private' ? 'private' : String(ev.groupId ?? '') || 'unknown'
          byGroup[g] = (byGroup[g] || 0) + 1
        }
        return {
          enabled: c.enabled && c.intentEnabled !== false,
          sources,
          source: sources[0] ?? '',
          byGroup,
          copied: countLinesCached(book.files.intent),
          ...sum,
          recent: book.intentIndex.slice(0, 5).map((ev) => ({
            id: ev.id,
            kind: ev.kind,
            label: INTENT_LABEL[ev.kind] ?? ev.kind,
            intensity: ev.intensity,
            text: String(ev.text ?? '').slice(0, 160),
            at: new Date(ev.at).toISOString(),
            when: intentRelTime(ev.at, t),
          })),
        }
      })(),
      emotion: (() => {
        // 情绪流的状态：机器从真事里认出来的那些情绪，折到此刻的样子。
        // 这只是笔记 —— 不接管嘴（说出口的心情还是我当轮的判断）。
        const state = emo.emotionStateRaw(t)
        const events = state.lines.filter((l) => l.kind === 'event')
        const tunes = state.lines.filter((l) => l.kind === 'tune')
        const weighed = pulls.weighedEmotionIds()
        return {
          enabled: c.enabled && c.emotionEnabled !== false,
          dominant: state.dominant,
          label: state.label,
          level: state.level,
          levels: state.levels,
          unresolved: Boolean(state.unresolved),
          mixed: Array.isArray(state.mixed) ? state.mixed : [],
          total: state.total,
          lastAt: state.lastAt ? new Date(state.lastAt).toISOString() : null,
          /** 系数表：种子 + 账上改过的（tune 行只增不改） */
          coefficients: Object.fromEntries(
            Object.entries(state.coefficients ?? {}).map(([k, v]) => [
              k,
              { coefficient: v.coefficient, halfLife: v.halfLife },
            ]),
          ),
          events: events.length,
          tunes: tunes.length,
          note: renderEmotionNote(state, { maxChars: clamp(c.emotionMaxChars, 80, 2000) }),
          recent: [...events]
            .sort((a, b) => b.at - a.at)
            .slice(0, 5)
            .map((ev) => ({
              id: ev.id,
              emotion: ev.emotion,
              label: EMOTION_LABEL[ev.emotion] ?? ev.emotion,
              delta: ev.delta,
              intensity: ev.intensity,
              source: ev.source,
              ref: ev.ref,
              text: String(ev.text ?? '').slice(0, 160),
              at: new Date(ev.at).toISOString(),
              when: emotionRelTime(ev.at, t),
              weighed: weighed.has(ev.id),
            })),
        }
      })(),
      summary: s,
      nodes: top,
      // 星图/关系图（2026-11-29 可视化升级）：全部节点的档案——设置页识海 canvas 的数据源，
      // 独立星图页（/ui，同伴的鉴权面）点星拉近看档案吃同一份（全文 + 四路 + 四问 + 状态旗 + 经历 + 关联）。
      // activation 与 top 榜同一条 scoreOf（含待众缘跃升），面板语义一致；四路（axes）跟它同一次算出。
      // 注入面不带正文，口径不变；深观层的条照旧全给（同伴是操作者，见下面 privacy 一栏）。
      // 字符串都截顶：status 每 5 秒被拉一次，正文给到能读全就够（1200），四问按写入上限（400）。
      stars: book.nodes.map((n) => {
        const detail = typeof scoreOf.detail === 'function' ? scoreOf.detail(n, t) : null
        const activation = detail ? detail.activation : scoreOf(n, t)
        const iso = (ms) => (Number(ms) > 0 ? new Date(Number(ms)).toISOString() : null)
        return {
          id: n.id,
          kind: normKind(n.kind),
          weight: Number(n.weight.toFixed(2)),
          score: Number(score(n, t).toFixed(3)),
          activation: Number(activation.toFixed(3)),
          // 四路各自归一化后的值（哪一路在起作用）；按住的条四路全 0、activation = -1
          axes: {
            weight: Number((detail?.axes.weight ?? 0).toFixed(3)),
            recency: Number((detail?.axes.recency ?? 0).toFixed(3)),
            fit: Number((detail?.axes.fit ?? 0).toFixed(3)),
            repeat: Number((detail?.axes.repeat ?? 0).toFixed(3)),
          },
          at: new Date(n.at).toISOString(),
          // 得知（写下）/ 最后被动过（被想起、又发生了一次）/ 发生（转述类才有：来话或事件的原始时刻）
          lastAt: new Date(Number(n.lastAt) || Number(n.at) || t).toISOString(),
          happenedAt: iso(n.happenedAt),
          // 按住的三种形态（都不设 = 没封）：读时算——sealUntil 过了/sealCond 那条翻篇了，sealed 就自己松开
          sealed: Boolean(n.sealed) || isSealed(n, t, dirNow),
          sealUntil: Number(n.sealUntil) || 0,
          sealCond: String(n.sealCond || ''),
          faded: Boolean(n.faded),
          superseded: Boolean(n.superseded),
          supersededAt: iso(n.supersededAt),
          supersededBy: String(n.supersededBy || ''),
          // 转识成智：原种子盖三旗，智的 id 在 transformedBy
          transformed: Boolean(n.transformed),
          transformedBy: String(n.transformedBy || ''),
          transformedAt: iso(n.transformedAt),
          private: Boolean(n.private),
          thought: hasThought(n),
          text: String(n.text ?? '').slice(0, 1200),
          // 四问（答上任意一问才算「想过了」，才配挂到开头）
          changes: String(n.changes ?? '').slice(0, 400),
          conflicts: String(n.conflicts ?? '').slice(0, 400),
          willDo: String(n.willDo ?? '').slice(0, 400),
          known: String(n.known ?? '').slice(0, 400),
          tags: (Array.isArray(n.tags) ? n.tags : []).map(String).slice(0, 8),
          audience: String(n.audience || 'any'),
          // 关联：refs 指过去（种子 r_，或快层 f_/意图 i_/情绪 e_ 的事件）、prev 是链（思量相续 / 我执演化）
          refs: (Array.isArray(n.refs) ? n.refs : []).map(String).slice(0, 8),
          prev: String(n.prevSelf || n.prev || ''),
          moodAt: n.moodAt && n.moodAt.dominant ? { dominant: String(n.moodAt.dominant), level: Number(n.moodAt.level) || 0 } : null,
          // 「我」那一栏：槽位 / 锚与三年问 / 回滚栈（这条顶过谁）/ 捡回来的时刻
          slot: String(n.slot || ''),
          anchor: Boolean(n.anchor),
          anchorWhy: String(n.anchorWhy ?? '').slice(0, 240),
          replaces: (Array.isArray(n.replaces) ? n.replaces : []).map(String).slice(0, 8),
          restoredAt: iso(n.restoredAt),
          // 习惯的情境 / 好奇的主题 / 技能的名字，与次数、解答
          context: String(n.context || ''),
          hits: Number(n.hits) || 0,
          answered: Boolean(n.answered),
          // 技能真成过的情境（两处不同各成一次才算成立）
          contexts: (Array.isArray(n.contexts) ? n.contexts : [])
            .slice(-3)
            .map((c) => ({ at: iso(c?.at), where: String(c?.where ?? '').slice(0, 120) })),
          // 经历：最近几笔「又发生了一次 / 又被惦记了一遍」
          touches: (Array.isArray(n.touches) ? n.touches : [])
            .slice(-5)
            .map((x) => ({ at: iso(x?.at), note: String(x?.note ?? '').slice(0, 80) })),
          // 回声窗口内被想起几次（给人数；排名吃的是熏习势力）
          echoes: eStats.get(n.id)?.count ?? 0,
        }
      }),
      activation: {
        /** 四路的权重，和为 1。写死在代码里，不开面板口子。 */
        axes: { ...ACTIVATION_AXES },
        /** 两把钟：分量淡按天（老 score 那层），新近按分钟到小时（中层的刻度），自我按月。 */
        recencyTau: { baseMin: RECENCY_TAU_BASE_MIN, spanMin: RECENCY_TAU_SPAN_MIN, full: REPEAT_FULL },
        /** 唤醒回弹：被想起的回声只数最近几天的。 */
        echoWindowDays: Math.round(ECHO_WINDOW_MS / 86400000),
        /** 待众缘（识海路线图五）：跃升不在 axes 里，单独亮出当下的缘——面板数字解释排名 */
        conditions: conds
          ? { tone: conds.tone, deepnight: conds.deepnight, recent: conds.recentRecalls?.size ?? 0, rise: { two: 0.08, three: 0.18 } }
          : null,
      },
      echoes: (() => {
        // count = 次数（给人看），strength = 熏习势力（真信号）—— 按 strength 排。
        let total = 0
        for (const st of eStats.values()) total += st.count
        const topE = [...eStats.entries()]
          .sort((a, b) => b[1].strength - a[1].strength)
          .slice(0, 5)
          .map(([id, st]) => ({ id, count: st.count, strength: Number(st.strength.toFixed(2)) }))
        return { windowDays: Math.round(ECHO_WINDOW_MS / 86400000), total, top: topE, scanMs: echoScanMs }
      })(),
      // 展示观测（不算现行，只记账）：谁常挂但从不被想起 —— 死重或 recall 词表覆盖不到的候选。
      // cold = 展示 ≥3 天但熏习势力为 0 的条。只观测，不改排名；跑两周看分布。
      display: (() => {
        const rows = []
        let total = 0
        for (const [id, days] of book.displayDays) {
          total += days.size
          rows.push({ id, days: days.size })
        }
        rows.sort((a, b) => b.days - a.days)
        const cold = rows.filter((r) => r.days >= 3 && !eStats.has(r.id)).slice(0, 5)
        return { total, top: rows.slice(0, 5), cold }
      })(),
      // 违熏（校正质量的账，不进复现轴）—— 从内存索引聚合（vikarma.jsonl 只增不减）
      vikarma: (() => {
        const topV = [...book.vikarmaAt.entries()]
          .map(([seedId, v]) => ({ seedId, count: v.count, lastAt: v.at }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 5)
        return { total: book.vikarmaAgg.total, byReason: { ...book.vikarmaAgg.byReason }, top: topV }
      })(),
      // 受众（借自晴猫）：三档开关 + 打了标的新条数（旧条是 any，不计数）
      audience: {
        mode: String(c.recallAudience ?? 'off'),
        stamped: book.nodes.filter((n) => n.audience && n.audience !== 'any').length,
      },
      // 深观层观测（识海路线图七）：同伴的仪表盘看得见「有这一层」；内容照旧全可见（同伴是操作者）
      privacy: { count: book.nodes.filter((n) => n.private).length },
      // 思量（定案 A）：全内存算（hub 每 5 秒拉一次 status，别读文件——灯案教训）
      narration: (() => {
        const all = hardAudNodes(book.nodes, t).filter((n) => n && normKind(n.kind) === 'narration')
        const newest = all.reduce((a, b) => {
          const aa = Number(a?.at) || 0
          const bb = Number(b?.at) || 0
          return bb > aa ? b : a
        }, null)
        const intervalMs = clamp(c.narrationIntervalDays, 1, 30) * 24 * 60 * 60 * 1000
        const todayKey = new Date(t).toISOString().slice(0, 10)
        const writtenToday = all.some((n) => new Date(Number(n.at)).toISOString().slice(0, 10) === todayKey)
        return {
          count: all.length,
          lastAt: newest ? new Date(newest.at).toISOString() : null,
          due: all.length === 0 || (t - Number(newest.at) > intervalMs && !writtenToday),
          latest: newest
            ? { id: newest.id, at: new Date(newest.at).toISOString(), refsCount: Array.isArray(newest.refs) ? newest.refs.length : 0 }
            : null,
        }
      })(),
      // 转识成智（定案 D）：全内存算（灯案纪律）
      wisdom: (() => {
        const all = book.nodes.filter((n) => n && normKind(n.kind) === 'wisdom')
        const newest = all.reduce((a, b) => {
          const aa = Number(a?.at) || 0
          const bb = Number(b?.at) || 0
          return bb > aa ? b : a
        }, null)
        return {
          count: all.length,
          latest: newest
            ? { id: newest.id, at: new Date(newest.at).toISOString(), seedId: (newest.refs ?? [])[0] ?? '' }
            : null,
        }
      })(),
      // 唤醒（宿主编排面）：快照由壳注入（唤醒编排不进命令层——施工稿红线）
      wake: env.wakeSnapshot(),
      // 执受（定案 E，v0.24.0）：观测耳目——book.sproutAgg 内存求和，零文件读
      sprout: { today: book.sproutAgg.today, total: book.sproutAgg.total },
      sealed,
      workspaces: env.listWorkspaces(),
      // 计数走 countLines（只数行不 parse）—— status 每几秒被拉一次，别为它整本解析；
      // R13-E6：再叠 (size,mtime) 缓存，账本只增不改，字节没变行数必没变（省掉每拍 4 次整文件 IO）
      rawLines: countLinesCached(book.files.lines),
      rawEchoes: countLinesCached(book.files.echo),
      // 统一时间锚的原始数据：上次写账本 / 上次有情绪（emotion.lastAt）/ 上次被叫醒（wake.lastWakeAt）
      lastLineAt: (() => {
        try {
          const last = tailLines(book.files.lines, 1)[0]
          const at = Number(JSON.parse(last ?? '')?.at)
          return Number.isFinite(at) && at > 0 ? new Date(at).toISOString() : null
        } catch {
          return null
        }
      })(),
      config: { effective: c, editable },
      paths: book.files,
      logs: tailLines(book.files.log, 8),
    }
    mark('return-obj')
    const totalMs = performance.now() - buildT0
    if (totalMs > 500) log(`status 构建慢：总 ${totalMs.toFixed(0)}ms（${segMs.join(' · ')}）——分段计时定位热点（R11 批 F 诊断）`)
    return ret
  }

  return {
    buildStatus,
    // 七段 + 主池段（注入注册区与 /sections 共用；批 C 的段挂载钉与此同源）
    currentSection,
    currentSelfSection,
    currentUnsettledSection,
    currentHabitSection,
    currentCuriositySection,
    currentKnowledgeSection,
    currentEmotionSection,
    currentNarrationSection,
    currentStreamSection,
    currentPersonSection,
    currentAnticipateSection,
    currentContinuitySection,
    currentPrinciplesSection,
    currentObsessionSection,
    currentWishesSection,
    hardAudNodes,
  }
}
