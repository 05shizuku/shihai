/**
 * dsh-qq-bridge —— QQ 薄桥。
 *
 * 收：SnowLuma（OneBot v11）WS 口的私聊事件，白名单过滤。
 * 递：压成一行走 sessionController.prompt 递进目标会话（跟输入框同一条路）。
 * 回：盯 session/event，我们那一条的 assistant 回话截短后 send_private_msg 发回去。
 *
 * 刻意不做的（m00559 定的）：不接账本 —— QQ 来的话不写记忆；
 * 白名单空＝一个字都不递。
 * 群：日常消息只记日志；@ 我的那条递进会话，我看到自己决定回不回
 *（m07835：回群里的话不用全转他，要他确认的才发他，或者我自己判断）。
 * 戳一戳（notice/notify/poke）：谁戳我，戳回去（同一人一分钟内只回一次）——
 * 群友问「为什么戳你不理我」，这是给她的回音。
 */

import { appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync, readFileSync, writeFileSync, writeSync } from 'node:fs' // R1（R1-L3，2026-11-29）：writeSync 此前未导入 —— atomicWriteJson 一调就 ReferenceError，/config POST 的保存一直炸；R6 顺延（R3A-005）：readdirSync/rmSync 供留证清扫用
import { homedir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  PendingReplies,
  assistantText,
  atMe,
  clampReply,
  extractFromLeakedReasoning,
  extractText,
  extractMedia,
  mediaLines,
  formatGroupLog,
  formatGroupPrompt,
  formatPrompt,
  groupReplyText,
  inviteSeqFromCard,
  isAllowedGroup,
  isAllowedPrivate,
  isSelfTalkBubble,
  looksLikeLeakedReasoning,
  isToolCallMarker,
  looksGroupAddressed,
  PROMPT_UNTRUSTED_NOTE,
  looksSendImageOrSticker,
  nicknameFromDelivery,
  foreignPendingItems,
  privateReplyText,
  splitBubbles,
  userText
} from './lib/bridge.js'
import { createTransport, buildEvent } from './lib/transport.js' // R11 换轴接线①（§0.11 挂载位；彩排 step 4/6 同款）
import { createClaimChain } from './lib/claim-chain.mjs' // R13-E8：认领链状态机单实现（资格队/turn 映射/echo 旗/清扫——从 createBridge 闭包抽出）
import { OnebotClient } from './lib/onebot.js'
import { normalizeRoots, scopeOk } from './lib/scope.js'
import { applyConfigPatch } from './lib/report.js'
import { downloadFiles, downloadPhotos, filterImageSources, inlineBase64Segments, parsePhotoMarkers, photoLines, sweepMedia, toSegments } from './lib/photos.js' // 2026-12-07 修（CRITICAL）：downloadFiles 只定义未导入——带文件的白名单消息必抛 ReferenceError 且 seen 先记后崩=永久丢消息
import { wakeWordMatch } from './lib/bridge.js'
import { loadStickers, missingStickerText, parseStickerMarkers } from './lib/stickers.js'
import { HEARTBEAT_INTERVAL_MS, heartbeatInfo, stallAlertInfo, writeHeartbeat } from './lib/heartbeat.js'
import { applyMoodMark } from './lib/mood.js' // G3 心情传染：轻量情绪标记（词表纯逻辑，限幅在发方）
import { noteWorkBatchDelivery, workBatchVerdict, makeForceCheckinRow } from './lib/workbatch.js' // 工作收尾例外：批次判定纯逻辑（fs 接线在本文件）

export const name = 'dsh-qq-bridge'

/** 唤醒词递话的前缀（与 1894 行的 wakePrefix 同源）：回声处理必须双前缀都认，
 *  不然唤醒词轮的挂起不认主、echo 旗不立、回话资格不入队——三连丢（2026-12-09/10）。 */
const WAKE_PROMPT_PREFIX = '【QQ·唤醒词】'

/** 只硬依赖会话服务：收发的路都在它身上。 */
export const inject = ['sessionController', 'sessions', 'sessionQuery']

export const DEFAULTS = {
  /** 总开关 */
  enabled: true,
  /** SnowLuma OneBot HTTP 动作口 */
  onebotHttp: 'http://127.0.0.1:3000',
  /** HTTP 口的 access token（跟 WS 口不是同一个） */
  httpToken: '',
  /** SnowLuma OneBot WS 口（收事件） */
  onebotWs: 'ws://127.0.0.1:3001',
  /** WS 口的 access token */
  wsToken: '',
  /** 白名单：只处理这些号的私聊；空数组＝什么都不递 */
  allowUsers: [],
  /** 允许记录的群号（v1 只记日志，不回） */
  allowGroups: [],
  /** 有人戳我时戳回去；同一人同一分钟只回一次 */
  pokeBack: true,
  /** 桥自己的号（防自环；留空不查） */
  selfUin: '',
  /** 目标会话；留空＝最近活跃的那条普通会话 */
  sessionId: '',
  /** 回话最长多少字 */
  replyMaxChars: 500,
  /** 递进会话时的话前缀（也是认「这轮是替 QQ 回的」的记号） */
  promptPrefix: '【QQ】',
  /** 等回话等多久算过期（秒） */
  staleSeconds: 300,
  /**
   * [v0.12.3 换壳兜底窗]（根因报告 report-settlement-gap.md 建议④）：
   * 私聊换壳兜底的新鲜窗（分钟）。默认 3 = 行为与旧版完全一致（能力先有，行为不变）；
   * 宿主回合链被跨小时中断（模型切换/事件断流）的现场可调大（如 720 = 12 小时）。
   * 放宽的门槛三关缺一不可：本轮有正文、私聊侧未被认下的挂起恰唯一、挂起本体未过期
   *（_expired 的「宁可不回，不翻旧账」照守，这个键绝不放宽它）。
   */
  fallbackWindowMinutes: 3,
  /**
   * [v0.13.0 群回合侧门-only 2026-12-14]（猫猫拍板的治本方向）：
   * 群回合的正文结算不再直接发送——攒出的正文只写日志（附「若要回话请走侧门」提示），
   * 群消息只走显式 send_group_msg（侧门直发，如 send.mjs/_grp.mjs 工具）。
   * 根由：glm 偶发把思考混进正文（turn 256 八条直播、戳事件、mua 事件），
   * 泄漏守卫三补四补仍在打地鼠——治本是让正文结算根本碰不到群发送。
   * 挂起照常消费（等同（沉默）语义：看过即答、不重排队——重排队会和侧门补发双发）。
   * 私聊回合不受影响（私聊没有泄漏史，走老路）。设 false = 回退旧行为（正文结算照发群）。
   */
  groupSideDoorOnly: true,
  /** 把我收到的消息结构化记一份（意图层的事件源；不写记忆） */
  messageLogEnabled: true,
  /** 消息流最多留多少行（超了裁旧的） */
  messageLogMaxLines: 2000,
  /**
   * 照片三件套（v0.7.0）：
   * photoStoreEnabled —— 收图落盘（只存明确交给我的：私聊发我的、群里 @ 我发我的）；
   * photoMaxBytes —— 单张图上限；photoMaxPerMessage —— 一条消息最多存几张。
   * 群里没 @ 我的图只留直链在消息流里，我不主动扒群相册。
   */
  photoStoreEnabled: true,
  photoMaxBytes: 8 * 1024 * 1024,
  photoMaxPerMessage: 4,
  /**
   * 表情包标记（v0.8.0）：
   * stickerEnabled —— 回话正文里的 [表情:名字] 能不能变真图片段发出去。
   * 表情库在 <DSH_HOME>/.dsh-qq-bridge/stickers/（manifest.jsonl + 图本体）。
   * 名字是她自己取的：她写什么名字，这里就照着库里那张发。
   */
  stickerEnabled: true,
  /**
   * 会话隔离（对齐 dsh-body 的三把钥匙，判定顺序：先 denyRoots → 再 allowRoots → 最后 targetRoot）：
   * denyRoots —— 黑名单，命中就不动那个文件，优先于一切放行；
   * allowRoots —— 显式白名单，填了就只动名单底下的数据文件；
   * targetRoot —— 兜底放行根；留空 = 不按路径收窄。
   * 管的是数据文件（seen/pending/日志/消息流）；config.json 豁免（栅栏键自己住里面）。
   */
  targetRoot: '',
  allowRoots: [],
  denyRoots: [],
  /**
   * 心情传染（G2 批之三，2026-12-18）：收到猫猫（allowUsers[0]）私聊或 @ 群消息时，
   * 轻量情绪标记（正负面词表各一组，lib/mood.js）→ dsh-body 的情绪事件口
   * （mood-events.jsonl 追加——body README 明文的接入面，消费链已在跑；身体侧零新逻辑）。
   * 误判可容忍（mood 弹簧自愈）；限幅在发方：冷却 + 日帽。
   */
  moodShareEnabled: true,
  moodCooldownMinutes: 20,
  moodDailyCap: 8,
  /** dsh-body 的数据目录（mood-events.jsonl 住它底下）；留空 = <DSH_HOME>/.dsh-body（dsh-remember bodyDir 同款口径） */
  bodyDir: '',
  /**
   * 工作收尾例外（v0.14.0，2026-12-19 猫猫拍板的主动性修复之一）：
   * workBatchDetectEnabled —— 批次判定总开关（判到就往 <DSH_HOME>/.dsh-reach/force-checkin.json
   * 落旗标，reach 下拍无视安静门强制来一条空手回合）；
   * workBatchMinHours —— 连续活跃超这么多小时才算「工作批次」（默认 2）；
   * workBatchIdleMinutes —— 批次结束后安静这么多分钟才判定（默认 5；抓取窗 5–10 分钟）。
   * 4 小时一顶帽写死（lib/workbatch.js）：同一批收尾最多提醒一次。
   */
  workBatchDetectEnabled: true,
  workBatchMinHours: 2,
  workBatchIdleMinutes: 5
}

const HERE = fileURLToPath(new URL('.', import.meta.url))
const PKG = readJson(join(HERE, 'package.json'), {})
const VERSION = String(PKG?.version ?? '0.0.0')

function readJson(file, fallback) {
  try {
    const raw = readFileSync(file, 'utf8')
    // R1（R1B-03）：BOM 剥离（批 D2 家族对齐）—— PS 5.1 存一次带 BOM 的 config.json，
    // 整个桥按空配置静默待机（白名单空 = 桥哑），与「文件在但读不出必须响」相悖。
    return JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw) ?? fallback
  } catch {
    return fallback
  }
}

export function resolveDshHome() {
  const fromEnv = String(process.env.DSH_HOME ?? '').trim()
  if (fromEnv) return fromEnv
  return join(homedir(), '.dsh')
}

/** 十分钟内见过的 message_id 就不再递 —— 账记在共享文件里，几个实例一起认。 */
const SEEN_MS = 10 * 60 * 1000
/** 盘上的账多久重读一次：热重载双实例窗口里，另一个实例记下的重复消息也要认得 */
const SEEN_RELOAD_MS = 5000
export function makeSeenFile(homeDir, scoped = null, opts = {}) {
  const file = join(homeDir, 'seen.json')
  // R2（R1B-05）节流档位：flushMs=500ms（首写立即、窗内攒着、窗满尾写一次）、
  // reloadMs 沿用 5 秒重读窗。测试传小值把时序钉死；生产默认不动。
  const flushMs = Number.isFinite(Number(opts.flushMs)) ? Math.max(0, Number(opts.flushMs)) : 500
  const reloadMs = Number.isFinite(Number(opts.reloadMs)) ? Math.max(0, Number(opts.reloadMs)) : SEEN_RELOAD_MS
  /**
   * R2（R1B-05）行为权衡（写清）：节流窗内未落盘的 seen，进程崩溃/被杀后会丢——
   * 这些 mid 重启后会重读一遍（重新递进会话一次）。代价上限 = 一个节流窗（500ms）
   * 内的消息量，方向是幂等无害的（seen 只管防重复递话，重读 = 至多多递一次，
   * 不丢数据、不损账本）；换来的：热路径从「每条消息全量读盘+并账+写盘+全键清扫」
   * 降到「每窗至多两次写、清扫跨 SEEN_MS 边界才做一次」。unsee（删除路径）不走节流：
   * 摘账必须立刻对双实例/重启生效，不然「重发让路」的语义在窗内是坏的。
   * 双实例读-并-账语义不变（2026-11-28 修复）：save 仍先读盘把另一实例刚记的 key
   * 并进来再落盘；load 重读（整盘替换）前先把未落盘的账冲到盘上，替换不丢账。
   */
  let cache = null
  let loadedAt = 0
  let unflushed = false // cache 有盘上还没有的改动（记账/清扫/摘账置位，写盘成功清零）
  let flushTimer = null
  let lastWriteAt = 0
  let writes = 0 // 实际落盘次数（_writes 测试探针用）
  /** 本实例摘过的账（unsee）：合并写时不许把盘上的旧账并回来——摘掉 = 摘掉。
   *  值是摘的时刻；盘上该 key 的 seen 时刻不会比它新（除非重发后又真的见过）。 */
  const deletedAt = new Map()
  /** cache 里最旧记账时刻的下界：只拿它判「有没有 key 可能刚过期」——删账只会抬高
   *  真最小值，用旧下界判不会漏扫（R1B-05 清扫降频的尺子，见 seenRecently）。 */
  let oldestAt = Infinity
  const oldestOf = (m) => {
    let mn = Infinity
    for (const v of Object.values(m)) {
      const n = Number(v)
      if (Number.isFinite(n) && n < mn) mn = n
    }
    return mn
  }
  const doSave = () => {
    if (flushTimer) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    try {
      if (scoped && !scoped(file)) return
      // 双实例不丢账（2026-11-28 审核修复）：先读盘，把另一实例在这边重读窗内
      // 刚记的 key 并进来再落盘。以前整盘写回本实例缓存——A 记 mA → B 记 mB →
      // A 在重读窗内记 mC，mB 被抹掉，两个实例都会把同一条消息递进会话。
      try {
        const disk = readJson(file, {})
        if (disk && typeof disk === 'object' && !Array.isArray(disk)) {
          const nowMs = Date.now()
          for (const [k, v] of Object.entries(disk)) {
            // R2（R1B-05）：盘上已过期的键不再并回（过期键对去重本来不生效）——
            // 以前清扫删掉的过期键会被这步并账复活，盘账只增不减；现在清扫真能缩盘。
            if (nowMs - Number(v) > SEEN_MS) continue
            if (k in cache) {
              if (Number(v) > Number(cache[k])) cache[k] = v
              oldestAt = Math.min(oldestAt, Number(cache[k]))
              continue
            }
            // 摘过的账不让旧盘账复活（unsee 批 D8① 的语义保住）
            if (deletedAt.has(k) && Number(disk[k]) <= Number(deletedAt.get(k))) continue
            cache[k] = v
            oldestAt = Math.min(oldestAt, Number(v))
          }
        }
      } catch {
        /* 盘读不动就按本实例的账写（退回旧行为） */
      }
      // 原子写：seen 坏了 = 去重清零 = 重启后重复递话 —— 跟 config/heartbeat 一个待遇
      const tmp = `${file}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify(cache))
      renameSync(tmp, file)
      unflushed = false
      lastWriteAt = Date.now()
      writes += 1
    } catch {
      /* 写不进去就退化为只认本实例的账；unflushed 保持 true，下个 save/load 再试冲盘 */
    }
  }
  const save = () => {
    if (flushTimer) return // 尾写已在排：攒着
    const since = Date.now() - lastWriteAt
    if (lastWriteAt > 0 && since < flushMs) {
      // 节流窗内：不落盘，排一个窗满时的尾写（窗内再来的记账全由它带上）
      flushTimer = setTimeout(() => {
        flushTimer = null
        doSave()
      }, flushMs - since)
      flushTimer.unref?.()
      return
    }
    doSave() // 首写立即
  }
  const load = () => {
    // 每 reloadMs 重读一次盘 —— 只在首次读的话，运行中另一实例记的重复消息
    // 这边永远看不见，「几个实例一起认」是半吊子（2026-11-16 重新接回）。
    if (cache && Date.now() - loadedAt < reloadMs) return cache
    // R2（R1B-05）：重读是「整盘替换」——先把节流窗里没落盘的账冲到盘上再替换，
    // 不然这些 mid（盘上还没有）会被替换冲掉 = 窗内记账静默丢失。冲盘自带读盘并账。
    if (unflushed) {
      doSave()
      if (unflushed) {
        // 盘写不动：宁可不重读（保住内存账），下一窗再试
        loadedAt = Date.now()
        return cache
      }
    }
    if (scoped && !scoped(file)) return (cache = {})
    const raw = readJson(file, {})
    cache = raw && typeof raw === 'object' ? raw : {}
    loadedAt = Date.now()
    oldestAt = oldestOf(cache)
    return cache
  }
  const seenFn = function seenRecently(mid, now) {
    const map = load()
    // R2（R1B-05）：清扫降频 —— 只有最旧账可能刚跨过 SEEN_MS 边界才做 O(n) 全键扫
    //（原来每条消息都扫一遍：群越活跃 n 越大，白扫得越勤）。
    let swept = false
    if (now - oldestAt > SEEN_MS) {
      for (const k of Object.keys(map)) {
        if (now - Number(map[k]) > SEEN_MS) {
          delete map[k]
          swept = true
        }
      }
      oldestAt = oldestOf(map)
    }
    if (map[mid] !== undefined && now - Number(map[mid]) <= SEEN_MS) {
      if (swept) {
        unflushed = true
        save()
      }
      return true
    }
    map[mid] = now
    oldestAt = Math.min(oldestAt, now)
    unflushed = true
    deletedAt.delete(mid) // 重发让路之后真的又见了：正常记账
    save()
    return false
  }
  /** 递话失败时把 mid 从 seen 里摘掉（批 D8①）：prompt 抛错的那条要给重发让路——
   *  否则账在消息流里、话却永远没递出去，协议端重发还被去重拦住。 */
  seenFn.peek = function peekRecently(mid) {
    // 只查不记（2026-12-15 账号交接实验）：自账号消息要区分「桥自己发的」（账内→拦）
    // 和「人手动打的」（账外→放行走正常去重流程）——用 seenRecently 会顺手记账，
    // 把该放行的也标记成已见。peek 不动账。
    const map = load()
    return map[mid] !== undefined && Date.now() - Number(map[mid]) <= SEEN_MS
  }
  seenFn.unsee = function unseeRecently(mid) {
    const map = load()
    if (map[mid] === undefined) return false
    delete map[mid]
    deletedAt.set(mid, Date.now())
    // 墓碑顺手清：过了两倍保留期的摘账没意义了（盘账自己也过期了）
    for (const [k, t] of deletedAt) {
      if (Date.now() - t > SEEN_MS * 2) deletedAt.delete(k)
    }
    // R2（R1B-05）：摘账立即落盘（删除路径不走节流）——重发让路要立刻对双实例/重启生效。
    unflushed = true
    doSave()
    return true
  }
  /** 测试探针（R1B-05）：实际落盘次数 —— 钉「连发多条写盘次数受控」用，生产别依赖。 */
  seenFn._writes = () => writes
  return seenFn
}


/** 日志：小文件追加，超了就转一份 .1。scoped 不过的路径一个字不写（隔离）。 */
function makeLogger(dir, scoped = null) {
  const file = join(dir, 'bridge.log')
  let n = 0
  return (line) => {
    const at = new Date().toISOString()
    try {
      if (scoped && !scoped(file)) return
      if (++n % 50 === 0) {
        try {
          if (statSync(file).size > 512 * 1024) renameSync(file, `${file}.1`)
        } catch {
          /* 还没有文件 */
        }
      }
      appendFileSync(file, `[${at}] ${line}\n`, 'utf8')
    } catch {
      /* 日志写不进去也不拦正事 */
    }
  }
}

/**
 * 消息流：把收到的消息结构化记一份，给意图层当事件源。
 *
 * 刻意只记「已经放行」的消息（白名单私聊 + 允许的群）——别人递的字只是数据，
 * 不是口令；进不来的连数据都不留。
 * 这份文件不是记忆：没有分量、不参加竞争，只有类型和强度会被下游认出来。
 * 只增不改，但有行数上限（超了裁旧的）——不然它自己会长成第二个恶性回声。
 */
export function makeMessageLog(dir, maxLines = 2000, scoped = null) {
  // v0.4.0 分册：一个群一册（messages-group-<群号>.jsonl）、私聊一人一册
  // （messages-private-<QQ>.jsonl）——哪个场的话在哪个文件，物理上分家。
  // 旧的单本 messages.jsonl 不再写，留着当历史合订本（下游把游标抄完为止）。
  // 隔离：scoped 不过的分册一个字不记（连读带写都不动）。
  const counters = new Map() // file -> n
  /** 分册文件名里的 id 段：只留数字字母下划线连字符 —— 群号/QQ 号本来就是数字，
   *  带 `../` 之类的怪值进不了文件名（对齐 photos.js 的 safePhotoName，2026-11-16 重新接回）。 */
  const safeIdPart = (v) => String(v ?? '').replace(/[^0-9A-Za-z_-]/g, '_').slice(0, 64) || '_'
  const fileFor = (row) => {
    if (String(row.chatType ?? '') === 'group' && row.groupId != null && String(row.groupId) !== '') {
      return join(dir, `messages-group-${safeIdPart(row.groupId)}.jsonl`)
    }
    if (row.userId != null && String(row.userId) !== '') {
      return join(dir, `messages-private-${safeIdPart(row.userId)}.jsonl`)
    }
    return join(dir, 'messages-misc.jsonl')
  }
  /**
   * 2026-12-25（r_riakjftdjehc 群消息册按天归档）：裁头不再丢旧行——溢出的行按消息
   * 自身 `at` 的日期归到 `archive/<册名>-<YYYY-MM-DD>.jsonl`（只增；坏行/无 at 归
   * `unknown`）。活跃册仍是原名原形状、只留最近 maxLines 行——读它的工具（remember
   * 意图层、recent/引用回填）不用改。归档写不动就整批不裁（宁可留着，不丢历史）。
   */
  const archiveDir = join(dir, 'archive')
  const dayOf = (ms) => {
    const n = Number(ms)
    if (!Number.isFinite(n) || n <= 0) return 'unknown'
    const d = new Date(n)
    const p2 = (x) => String(x).padStart(2, '0')
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
  }
  const archiveOverflow = (file, rows) => {
    const byDay = new Map()
    for (const line of rows) {
      let day = 'unknown'
      try { day = dayOf(JSON.parse(line)?.at) } catch { /* 坏行归 unknown，原文照留 */ }
      if (!byDay.has(day)) byDay.set(day, [])
      byDay.get(day).push(line)
    }
    if (!byDay.size) return
    const base = basename(file).replace(/\.jsonl$/i, '')
    const targets = [...byDay.keys()].map((day) => join(archiveDir, `${base}-${day}.jsonl`))
    if (scoped && targets.some((t) => !scoped(t))) return // 栅栏拦了归档 → 不裁（不丢行）
    mkdirSync(archiveDir, { recursive: true })
    for (const [day, lines] of byDay) {
      appendFileSync(join(archiveDir, `${base}-${day}.jsonl`), lines.join('\n') + '\n', 'utf8')
    }
  }
  const trim = (file) => {
    try {
      if (scoped && !scoped(file)) return
      const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
      if (lines.length <= maxLines) return
      const kept = lines.slice(-maxLines)
      archiveOverflow(file, lines.slice(0, lines.length - maxLines))
      const tmp = `${file}.${process.pid}.tmp`
      writeFileSync(tmp, kept.join('\n') + '\n', 'utf8')
      renameSync(tmp, file)
      counters.set(file, kept.length)
    } catch {
      /* 裁不动就留着，下回再说 */
    }
  }
  return {
    files: (base = '') => [...counters.keys()].filter((f) => !base || f.includes(base)),
    stats: () => [...counters.entries()].map(([file, lines]) => ({ file, lines })),
    /** 记一条；row 里的字段由调用方给（at/chatType/userId/groupId/nickname/text）——按场分册落盘 */
    note(row) {
      try {
        const file = fileFor(row)
        if (scoped && !scoped(file)) return
        appendFileSync(file, JSON.stringify(row) + '\n', 'utf8')
        const n = (counters.get(file) || 0) + 1
        counters.set(file, n)
        if (n % 100 === 0) trim(file)
      } catch {
        /* 写不进去不拦正事 */
      }
    },
    trim,
    /** 读某群分册的尾部（群 @ 递话带上下文用）；excludeMid 把当前这条自己抠掉。
     *  返回旧→新排好的一小段，读不动/没文件就空数组——上下文是添头，不能因它误事。 */
    recent(groupId, n = 6, excludeMid = '') {
      try {
        const file = join(dir, `messages-group-${safeIdPart(groupId)}.jsonl`)
        if (scoped && !scoped(file)) return []
        if (!existsSync(file)) return []
        const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
        const out = []
        for (let i = lines.length - 1; i >= 0 && out.length < n; i--) {
          let row
          try { row = JSON.parse(lines[i]) } catch { continue }
          if (excludeMid && String(row.mid ?? '') === String(excludeMid)) continue
          out.push(row)
        }
        return out.reverse()
      } catch {
        return []
      }
    },
  }
}

export function apply(ctx, baseConfig = {}) {
  const dshHome = resolveDshHome()
  const homeDir = join(dshHome, '.dsh-qq-bridge')
  try {
    mkdirSync(homeDir, { recursive: true })
  } catch {
    /* 已有 */
  }
  let fileCfg = readJson(join(homeDir, 'config.json'), {}) || {}
  if (!fileCfg || typeof fileCfg !== 'object') fileCfg = {}
  const cfg = { ...DEFAULTS, ...(baseConfig ?? {}), ...fileCfg }
  if (!Array.isArray(cfg.allowUsers)) cfg.allowUsers = []
  if (!Array.isArray(cfg.allowGroups)) cfg.allowGroups = []
  cfg.replyMaxChars = Math.max(1, Math.floor(Number(cfg.replyMaxChars) || 500))
  cfg.staleSeconds = Math.max(30, Math.floor(Number(cfg.staleSeconds) || 300))
  // 会话隔离的三把钥匙洗一遍（坏值当没有）——判定顺序见 lib/scope.js
  cfg.targetRoot = String(cfg.targetRoot ?? '').trim()
  cfg.allowRoots = normalizeRoots(cfg.allowRoots)
  cfg.denyRoots = normalizeRoots(cfg.denyRoots)
  // G3 心情传染：限幅与身体家洗一遍（坏值回落默认档）
  cfg.moodShareEnabled = cfg.moodShareEnabled !== false
  cfg.moodCooldownMinutes = Math.max(0, Math.floor(Number(cfg.moodCooldownMinutes) || 20))
  cfg.moodDailyCap = Math.max(0, Math.floor(Number(cfg.moodDailyCap) || 8))
  cfg.bodyDir = String(cfg.bodyDir ?? '').trim()
  // 工作收尾例外（v0.14.0）：批次判定三旋钮洗一遍（坏值回落默认档；细口径归一在 lib/workbatch.js 的 workBatchCfgOf）
  cfg.workBatchDetectEnabled = cfg.workBatchDetectEnabled !== false
  cfg.workBatchMinHours = Math.min(24, Math.max(0.1, Number(cfg.workBatchMinHours) || 2))
  cfg.workBatchIdleMinutes = Math.min(60, Math.max(1, Math.floor(Number(cfg.workBatchIdleMinutes) || 5)))
  const gates = { targetRoot: cfg.targetRoot, allowRoots: cfg.allowRoots, denyRoots: cfg.denyRoots }
  const complained = new Set()
  const scoped = (file) => {
    const r = scopeOk(file, gates)
    if (!r.ok && !complained.has(file)) {
      complained.add(file)
      log(`隔离：不动 ${file} —— ${r.why}`)
    }
    return r.ok
  }
  const log = makeLogger(homeDir, scoped)
  const seenRecently = makeSeenFile(homeDir, scoped)
  const messageLog = cfg.messageLogEnabled === false ? null : makeMessageLog(homeDir, cfg.messageLogMaxLines, scoped)
  // 照片库（v0.7.0）：只存明确交给我的图。目录在 homeDir 底下，隔离不过就不存。
  const photosDir = join(homeDir, 'photos')
  const photosOk = cfg.photoStoreEnabled !== false && scoped(photosDir)
  // R12（直链 57 分钟 TTL）：文件预取的家与旗标——收到文件当下落盘（照片同款纪律）
  // 2026-12-10 崩溃修复①：filesDir/filesOk 原先只声明在 apply() 作用域，使用却在
  // createBridge 里且未入参 —— 群/私聊消息一带文件就 ReferenceError，并以
  // unhandledRejection 杀死 DSH Host（12-09 七连崩根因，git 9f27aad 引入）。
  // 现随 createBridge 参数注入（1073 行签名 / 507 行调用点），缩进一并归位。
  const filesDir = join(homeDir, 'files')
  const filesOk = cfg.fileStoreEnabled !== false && scoped(join(homeDir, 'files'))
  // 心情传染（G3）已迁移至 lib/mood.js 的 createMoodMarker 工厂——由 createBridge 实例化
  //（原定义误放 apply() 作用域，createBridge 里的调用点看不见 → ReferenceError，2026-12-18 修正）。
  // R12（媒体保留策略）：时间保留 + 体量上限双闸——启动扫一遍 + 每 6 小时一拍。
  // cfg.mediaRetentionDays=0 = 永不清理（逃生门）；上限照片 500MB/文件 1GB（超了从最老删）。
  const RETENTION_DAYS = Math.max(0, Number(cfg.mediaRetentionDays ?? 45))
  function mediaSweepOnce() {
    if (RETENTION_DAYS <= 0) return
    const p = sweepMedia(photosDir, { retentionDays: RETENTION_DAYS, maxBytes: 500 * 1024 * 1024 })
    const fl = sweepMedia(filesDir, { retentionDays: RETENTION_DAYS, maxBytes: 1024 * 1024 * 1024 })
    if (p.deleted || fl.deleted) log('媒体清扫：照片删 ' + p.deleted + '（' + Math.round(p.freedBytes / 1024) + 'KB）/ 文件删 ' + fl.deleted + '（' + Math.round(fl.freedBytes / 1024) + 'KB）——保留 ' + RETENTION_DAYS + ' 天+体量上限。')
  }
  mediaSweepOnce()
  const sweepTimer = setInterval(mediaSweepOnce, 6 * 3600_000)
  if (typeof sweepTimer.unref === 'function') sweepTimer.unref()
  // 0.10.3 审查修：清扫定时器原先没人收——插件卸载/热重载一次就漏一个（旧闭包抱着
  // 旧目录每 6 小时扫一遍）。挂进 ctx.effect，teardown 时跟别的清理一起走。
  try {
    ctx.effect(() => () => {
      clearInterval(sweepTimer)
    }, 'dsh-qq-bridge: media sweep timer')
  } catch {
    /* 宿主不给 effect 就退回原状（unref 过，不拦进程退出） */
  }
  // 表情库（v0.8.0）：她分享的表情包。目录在 homeDir 底下，隔离不过就当没有。
  const stickerDir = join(homeDir, 'stickers')
  const stickersOk = cfg.stickerEnabled !== false && scoped(stickerDir)
  let bridge = null

  // R12 热修（2026-12-09 迁机实锤）：这两个闭包变量必须挂在 registerRoutes() 之前——
  // 下面的待机判定（enabled=false / 白名单空）会提前 return，原来的声明位置在 return
  // 之后永远不执行，/status 闭包一碰 listCache 就 TDZ，设置页整页「连不上」。
  // 待机时页面也要能看（看到「待机」和原因），闭包变量就得先活下来。
  let diagDone = false // 会话标题链路的一次性诊断开关（和 /status 路由同层，别放 createBridge 里——2026-11-15 作用域教训）
  /* 会话/工作区清单缓存（2026-11-29 热修）：/status 每拍都 sessionController.list +
   * 逐个冷会话 readSession（解压会话日志头）——会话一多就是秒级，client 的 8 秒闸都
   * 过不了，设置页状态灯成片「状态响应慢」。清单只是设置页的勾选数据，滞后 8 秒
   * 无害；缓存后 /status 只剩轻量的桥状态快照，毫秒级回。 */
  let listCache = { at: 0, ready: false, sessions: [], workspaces: [] }

  // 设置页的数据接口（对齐 dsh-body：GET /status、GET|POST /config）。
  // 挂在待机判定之前 —— 待机时页面也要能看（看到「待机」和原因）。
  registerRoutes()

  if (cfg.enabled === false) {
    log(`v${VERSION} 配置里 enabled=false，桥待机`)
    return { dispose() {} }
  }
  if (cfg.allowUsers.length === 0) {
    log(`v${VERSION} 白名单是空的（<DSH_HOME>/.dsh-qq-bridge/config.json 的 allowUsers），桥待机 —— 配好再热重载`)
    return { dispose() {} }
  }

  const sessionController = ctx.sessionController
  if (!sessionController) {
    log('拿不到 sessionController，桥没起来')
    return { dispose() {} }
  }

  log(`v${VERSION} 起：http=${cfg.onebotHttp} ws=${cfg.onebotWs} 白名单=${cfg.allowUsers.join(',')} 目标=${cfg.sessionId || '(最近活跃会话)'}`)
  log(`隔离：deny=${cfg.denyRoots.join(',') || '无'} allow=${cfg.allowRoots.join(',') || '无'} target=${cfg.targetRoot || '未收窄'}`)

  const livenessBox = { current: null } // onebot 建好后回填（心跳 beat 比它先定义，2026-11-16）
  // 工作收尾例外（v0.14.0）：旗标落 reach 的数据目录（<DSH_HOME>/.dsh-reach/force-checkin.json，
  // reach 的 dataDir 默认值同款口径——同 mood 的 bodyDir 先例：跨器官写自家默认家，不走桥的隔离栅栏）。
  const forceCheckinFile = join(dshHome, '.dsh-reach', 'force-checkin.json')
  bridge = createBridge({ cfg, log, sessionController, livenessBox, seenRecently, homeDir, pendingFile: scoped(join(homeDir, 'pending.json')) ? join(homeDir, 'pending.json') : null, messageLog, photosDir, photosOk, filesDir, filesOk, stickerDir, stickersOk, forceCheckinFile })

  // 会话这头的口子：挂在 ctx.effect 里 —— 宿主卸载/重载插件时跑 teardown。
  // 别学旧版把清理挂在 apply 返回值上：宿主不看返回值，挂那儿就是僵尸（2026-11-04 实测）。
  try {
    ctx.effect(() => {
      const off = ctx.on?.('session/event', bridge.onSessionEvent)
      return () => {
        try {
          off?.()
        } catch {
          /* ignore */
        }
        try {
          ctx.off?.('session/event', bridge.onSessionEvent)
        } catch {
          /* ignore */
        }
        bridge.dispose()
      }
    }, 'dsh-qq-bridge: session/event')
  } catch (err) {
    log(`挂 session/event 失败：${err?.message ?? err}`)
  }

  bridge.connect()

  // 预热目标会话（配置了就立刻知道往哪递）
  bridge.targetSessionId().then((sid) => {
    if (sid) log(`目标会话：${sid}`)
  }).catch(() => { /* 2026-12-10 审核：预热失败不致命，rejection 不许无人认领 */ })

  // 心跳（v0.8.3）：每分钟给自己留一次「我还活着」的证据。
  // 桥安静的时候 bridge.log 根本不写，别人（selfcheck.mjs / 看门狗）就分不清
  // 我是活着没事干、还是已经哑了 —— 那个文件的时间戳就是最后还在的时刻。
  const heartbeatFile = scoped(join(homeDir, 'heartbeat.json')) ? join(homeDir, 'heartbeat.json') : null
  if (!heartbeatFile) {
    // R13-E7（桥专项审查 P2）：栅栏挡掉心跳文件时，整段看门狗（滞留检测/心跳/群流兜底
    // 结算）都不装——旧实现静默，现场「错了没人知道」再叠一层「装没装也不知道」。出声。
    log(`看门狗未装配：heartbeat.json 不在隔离允许范围（scoped 拒绝）——滞留检测/心跳/群流兜底结算全部不生效（配置 targetRoot/allowRoots 查一下）`)
  }
  if (heartbeatFile) {
    const startedAt = Date.now()
    const pendingFile = join(homeDir, 'pending.json')
    // [v0.12.3 挂起滞留看门狗]（根因报告 report-settlement-gap.md 建议①）：
    // 滞留告警阈值 30 分钟；同一波滞留私聊提醒最多每 30 分钟一次（ERROR 日志每拍都打）。
    const STALL_ALERT_MS = 30 * 60 * 1000
    const beat = () => {
      try {
        const arr = readJson(pendingFile, null)
        // 存档两种形状：数组（早期）/ {savedAt, items}（现在）
        const list = Array.isArray(arr) ? arr : Array.isArray(arr?.items) ? arr.items : []
        // 看门狗：primedWaiting>0 且最老 primedAt 超 30 分钟 = 宿主回合链断了
        //（2026-12-11 晚实锤：挂起滞留 9 小时、桥零感知零告警，回话静默丢）。
        // 心跳每分钟查一次，把「静默丢」变成「看得见的丢」。
        const stall = stallAlertInfo({ items: list, now: Date.now(), thresholdMs: STALL_ALERT_MS })
writeHeartbeat(heartbeatFile, heartbeatInfo({ version: VERSION, startedAt, pending: list.length, primedWaiting: stall.count, ws: livenessBox.current?.isWsAlive() ? 1 : 0, silentMs: livenessBox.current?.wsSilentMs(), lastEventAt: livenessBox.current?.lastIncomingAt ?? null }))
        if (stall.shouldAlert) {
          log(`ERROR 挂起滞留 ${stall.count} 条，最老已 ${stall.minutes} 分钟没人领（宿主回合链断了？回话会静默丢——看 heartbeat.json 的 primedWaiting，侧门可补发）`)
          // warnOps 私聊推送 2026-12-12 拍板移除（R13-E8 删死方法）——运维警报只进
          // bridge.log，不占猫猫的聊天框。
        }
        // 群参与 v1：心跳兜底结算过期话题窗（安静群里缓存不滞留）
        try { bridge?.flushExpiredFlows?.() } catch { /* 结算失败不影响心跳 */ }
        // R13-E12 修正（2026-12-15 现场复检）：R13-E9 的 sweep 兜底原直呼 `pending.sweep`——
        // pending 在 createBridge 闭包、beat 在 apply 作用域，ReferenceError 被本 try 吞掉、
        // 兜底从未执行（现场实证：群流知悉件过线 41 分钟仍未清）。改走桥对象方法（同款模式）。
        try { bridge?.sweepExpiredPendings?.() } catch { /* 清扫失败不影响心跳 */ }
        // R13-E7：心跳兜底清扫断流残账（turnPendingMap/turnTexts 超 24h 条目）
        try {
          const swept = bridge?.sweepTurnMaps?.()
          if (swept) log(`断流残账清扫：turn 映射超 24h 条目 ${swept} 条（turn/end 丢失现场——挂起本体自有过期，只清桥内存映射）`)
        } catch { /* 清扫失败不影响心跳 */ }
        // 工作收尾例外（v0.14.0，2026-12-19 猫猫拍板）：每分钟查一次「工作批次结束」——
        // 连续活跃 workBatchMinHours 小时+ 后安静 workBatchIdleMinutes 分钟（5–10 分钟窗）、
        // 无挂起未认领 → 往 <DSH_HOME>/.dsh-reach/force-checkin.json 落旗标（reach 下拍消费）。
        try { bridge?.checkWorkBatch?.() } catch { /* 判定失败不影响心跳 */ }
      } catch (err) {
        log(`心跳写不进去：${err?.message ?? err}`)
      }
    }
    beat()
    try {
      ctx.effect(() => {
        let timer = null
        const tick = () => {
          beat()
          timer = setTimeout(tick, HEARTBEAT_INTERVAL_MS)
          timer.unref?.()
        }
        timer = setTimeout(tick, HEARTBEAT_INTERVAL_MS)
        timer.unref?.()
        return () => {
          if (timer) clearTimeout(timer)
        }
      }, 'dsh-qq-bridge: heartbeat')
    } catch (err) {
      log(`挂心跳失败：${err?.message ?? err}`)
    }
  }

  // ---- 设置页的数据接口（对齐 dsh-body 的挂法） ----
  function safeGet(key) {
    try {
      return ctx.get?.(key) ?? null
    } catch {
      return null
    }
  }

  function send(res, code, obj) {
    if (res.writableEnded) return
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(obj, null, 2))
  }

  /** 读请求体：收 Buffer 再一次性解码，汉字不会被 chunk 切断成替换符。
   *  0.10.3 审查修：① 客户端中途断开原来没人接——promise 永不落定，guarded 里的
   *  await 永挂、请求泄漏；现在 close 兜底回 499。② 超限不再 destroy()（浏览器那边
   *  只会看到一句 Failed to fetch）——排空剩余数据，回一个干净的 413。 */
  function readBody(req, maxBytes = 1_000_000) {
    return new Promise((resolve, reject) => {
      const chunks = []
      let size = 0
      let done = false
      const fail = (err) => {
        if (done) return
        done = true
        try { req.removeAllListeners('data') } catch { /* ignore */ }
        try { req.resume() } catch { /* ignore */ }
        reject(err)
      }
      req.on('data', (c) => {
        if (done) return
        const b = Buffer.isBuffer(c) ? c : Buffer.from(c)
        size += b.length
        if (size > maxBytes) {
          const err = new Error(`请求体超过 ${maxBytes} 字节`)
          err.statusCode = 413
          fail(err)
          return
        }
        chunks.push(b)
      })
      req.on('end', () => {
        if (done) return
        done = true
        resolve(Buffer.concat(chunks).toString('utf8'))
      })
      req.on('error', (err) => fail(err))
      req.on('close', () => {
        if (done) return
        const err = new Error('客户端提前断开')
        err.statusCode = 499
        fail(err)
      })
    })
  }

  function guarded(handler) {
    return async (req, res) => {
      const conn = safeGet('connection')
      // fail-closed（2026-11-17 复核统一口径，对齐 dsh-remember）：服务不在、方法缺失、
      // 检查抛错 —— 一律 503/403。以前 requestRejection 不是函数时会静默放行。
      if (!conn || typeof conn.requestRejection !== 'function') {
        return send(res, 503, { ok: false, error: 'connection 服务还没就绪（fail closed）' })
      }
      try {
        const rejection = conn.requestRejection(req)
        if (rejection) return send(res, rejection.status ?? 403, { ok: false, error: rejection.message ?? 'forbidden' })
      } catch {
        return send(res, 503, { ok: false, error: '信任检查失败' })
      }
      try {
        await handler(req, res)
      } catch (err) {
        send(res, err?.statusCode ?? 500, { ok: false, error: String(err?.message ?? err) })
      }
    }
  }

  /** token 不回显 —— 设置页看得到「配没配」，看不到值本身 */
  function redactCfg(c) {
    return {
      ...c,
      httpToken: c.httpToken ? '已配置（不回显）' : '',
      wsToken: c.wsToken ? '已配置（不回显）' : '',
    }
  }

  // atomicWriteJson 已上移模块级（R1B-02/R1-L3，2026-11-29）：writeLastEventAt（createBridge 内）
  // 与 /config POST 共用同一份，不再是两个世界。

  function buildStatus() {
    return {
      ok: true,
      now: new Date().toISOString(),
      // 2026-12-10 全量审核修④：带上表情库张数 —— client.js 一直读
      // status.plugin.stickerCount，服务端从没给过，设置页恒显示「—」。
      plugin: { name, version: VERSION, stickerCount: bridge ? bridge.stickerCount : 0 },
      running: Boolean(bridge),
      homeDir,
      dshHome,
      pendingSize: bridge ? bridge.pendingSize : 0,
      // v0.10.2：侧门出口占用 + 心跳——设置页看得见「谁刚用过群出口」「WS 断没断」
      sideDoor: readJson(join(homeDir, 'tool-sent.json'), null),
      heartbeat: readJson(join(homeDir, 'heartbeat.json'), null),
      messageLog: messageLog
        ? { enabled: true, stats: messageLog.stats() }
        : { enabled: false, stats: [] },
      fence: {
        targetRoot: cfg.targetRoot,
        allowRoots: cfg.allowRoots,
        denyRoots: cfg.denyRoots,
        note: '先 denyRoots → 再 allowRoots → 最后 targetRoot；留空不收窄。config.json 豁免（栅栏键自己住里面）',
      },
      whitelist: { users: cfg.allowUsers, groups: cfg.allowGroups },
      staleSeconds: cfg.staleSeconds,
      replyMaxChars: cfg.replyMaxChars,
      config: { effective: redactCfg(cfg), overrides: redactCfg(fileCfg) },
    }
  }

  //（diagDone / listCache 已上移到 registerRoutes() 调用点之前——2026-12-09 迁机 TDZ 修：
  //  待机判定提前 return 会跳过这里的 let，/status 闭包一碰 listCache 就是 TDZ，设置页整页「连不上」）

  function registerRoutes() {
    const webServer = safeGet('webServer')
    if (!webServer || typeof webServer.register !== 'function') {
      log('宿主没有 webServer.register，设置页的数据接口没挂上（桥本身照常跑）')
      return
    }
    /* 后台清单刷新：上面 /status 的供数器。失败保留旧缓存——宁可旧一拍，不能空一轮。 */
    let listRefreshing = false
    async function refreshListCache() {
      if (listRefreshing) return
      listRefreshing = true
      try {
        let labelledOut = []
        let wsRowsOut = []
          // 目标会话勾选清单（2026-11-15 她提的：别让新手手打 sessionId，还得写会话名字）：
          // 列出宿主现存的普通会话，名字取工作区标题（storages/workspace.json 的 title），
          // 同一工作区多个会话再拼短 id 区分——「测试 · 30e39」这种，一眼知道是谁。
          let wsTitleBySid = {}
          try {
            const raw = JSON.parse(readFileSync(join(dshHome, 'storages', 'workspace.json'), 'utf8'))
            const table = raw?.tables?.workspaces
            if (table && typeof table === 'object') {
              for (const w of Object.values(table)) {
                const wt = String(w?.title ?? '').trim()
                if (!wt || !Array.isArray(w?.sessionIds)) continue
                for (const sid of w.sessionIds) wsTitleBySid[String(sid)] = wt
              }
            }
          } catch { /* 没有工作区表就按短 id 显示 */ }
          try {
            const list = await sessionController.list({})
            const items = Array.isArray(list?.items) ? list.items : []
            // 会话自己的名字（GUI 列表里那些）：照抄宿主自己的取法——
            // 活会话 ctx.sessions.get(id) 直接带 title；冷会话 sessionQuery.readSession(id) 的会话头里有。
            // 两头都拿不到（从没被起过名）就退回「工作区 · 短号」。
            const titleOf = async (sid) => {
              try {
                const live = ctx.sessions?.get?.(sid)
                let t = String(live?.title ?? '').trim()
                if (t) return t
                if (ctx.sessionQuery && typeof ctx.sessionQuery.readSession === 'function') {
                  const logRec = await ctx.sessionQuery.readSession(sid)
                  t = String(logRec?.session?.title ?? '').trim()
                  if (t) return t
                }
              } catch { /* 走工作区名 */ }
              return ''
            }
            const labelled = []
            for (const it of items.filter((x) => x && !x.blank && String(x.origin ?? '') !== 'subagent').slice(0, 20)) {
              const sid = String(it.sessionId ?? it.id ?? '')
              if (!sid) continue
              const ws = wsTitleBySid[sid] ?? ''
              const own = (String(it.title ?? it.name ?? '').trim()) || (await titleOf(sid))
              const label = own || (ws ? `${ws} · ${sid.replace(/^session-/, '').slice(0, 5)}` : sid.replace(/^session-/, '').slice(0, 10))
              labelled.push({ sessionId: sid, title: label, origin: String(it.origin ?? '') })
            }
            labelledOut = labelled
            // 一次性诊断：标题链路到底在哪一环断了（写到 bridge.log，2026-11-15 她反馈还是短号）
            if (!diagDone && labelled.length) {
              diagDone = true
              try {
                const sid0 = labelled[0].sessionId
                const live = ctx.sessions?.get?.(sid0)
                const d = {
                  sessionsSvc: typeof ctx.sessions,
                  get: typeof ctx.sessions?.get,
                  liveKeys: live ? Object.keys(live).slice(0, 20) : null,
                  liveTitle: live?.title ?? null,
                  liveHeaderTitle: live?.header?.title ?? null,
                  sqType: typeof ctx.sessionQuery,
                  readSession: typeof ctx.sessionQuery?.readSession,
                }
                if (ctx.sessionQuery && typeof ctx.sessionQuery.readSession === 'function') {
                  const rec = await ctx.sessionQuery.readSession(sid0)
                  d.recKeys = rec ? Object.keys(rec).slice(0, 16) : null
                  d.recSessionTitle = rec?.session?.title ?? null
                  d.recSessionKeys = rec?.session ? Object.keys(rec.session).slice(0, 24) : null
                }
                d.sessionsSvcKeys = ctx.sessions ? Object.keys(ctx.sessions).slice(0, 30) : null
                try {
                  const tsvc = ctx.get?.('sessionTitle')
                  d.titleSvcType = typeof tsvc
                  d.titleSvcKeys = tsvc ? Object.keys(tsvc).slice(0, 24) : null
                  if (tsvc) {
                    d.tProto = Object.getOwnPropertyNames(Object.getPrototypeOf(tsvc)).filter((k) => k !== 'constructor').slice(0, 24)
                  }
                } catch (e2) { d.titleSvcErr = String(e2?.message ?? e2).slice(0, 80) }
                // 标题深挖：所有可能的读路径一次试完，直接看返回值
                try {
                  const sess = ctx.sessions?.get?.(sid0)
                  const sp = ctx.get?.('sessionProjections')
                  const out = {}
                  if (sess && sp?.stateOf) {
                    try { out.stateOf = sp.stateOf(sess, 'sessionListMetadata') ? JSON.stringify(sp.stateOf(sess, 'sessionListMetadata')).slice(0, 240) : '空' } catch (e3) { out.stateOf = 'ERR ' + String(e3?.message ?? e3).slice(0, 80) }
                  }
                  if (sess) {
                    out.logTitle = sess.log?.title ?? null
                    out.derivedKeys = sess.derived ? Object.keys(sess.derived).slice(0, 16) : null
                    out.snapKeys = typeof sp?.snapshot === 'function' ? Object.keys(sp.snapshot(sess)).slice(0, 20) : null
                  }
                  const tsvc2 = ctx.get?.('sessionTitle')
                  if (tsvc2) {
                    for (const meth of ['get', 'titleOf', 'latest', 'lookup', 'getLatest', 'title', 'for']) {
                      if (typeof tsvc2[meth] !== 'function') continue
                      for (const [tag, arg] of [['sid', sid0], ['sess', sess]]) {
                        try {
                          const r = await tsvc2[meth](arg)
                          out[`t_${meth}_${tag}`] = r === undefined ? 'undefined' : JSON.stringify(r).slice(0, 200)
                        } catch (e4) { out[`t_${meth}_${tag}`] = 'ERR ' + String(e4?.message ?? e4).slice(0, 70) }
                      }
                    }
                  }
                  log(`标题深挖：${JSON.stringify(out)}`)
                } catch (e5) { log(`标题深挖失败：${String(e5?.message ?? e5).slice(0, 160)}`) }
                log(`目标会话标题诊断：${JSON.stringify(d)}`)
              } catch (e) {
                log(`目标会话标题诊断失败：${String(e?.message ?? e).slice(0, 200)}`)
              }
            }
          } catch (e3) {
            // R1（R1B-01）：此处无 st（那是 /status 路由闭包的变量）—— 旧写法自身再抛、掩盖原始错误
            labelledOut = []
            log(`会话清单标注失败：${String(e3?.message ?? e3).slice(0, 160)}`)
          }
          // 工作区清单（她 2026-11-15 提的：隔离改成跟「记得」一样的勾选）：注册表优先，文件兜底
          let wsRows = []
          try {
            const reg = ctx.get?.('workspaceRegistry')
            const list = reg && typeof reg.list === 'function' ? reg.list() : null
            if (Array.isArray(list)) {
              wsRows = list
                .map((w) => ({ path: String(w?.path ?? ''), title: String(w?.title ?? ''), sessions: Array.isArray(w?.sessionIds) ? w.sessionIds.length : 0 }))
                .filter((w) => w.path)
            }
          } catch { /* 走文件 */ }
          if (!wsRows.length) {
            try {
              const raw = JSON.parse(readFileSync(join(dshHome, 'storages', 'workspace.json'), 'utf8'))
              const table = raw?.tables?.workspaces
              if (table && typeof table === 'object') {
                wsRows = Object.entries(table)
                  .map(([, w]) => ({ path: String(w?.path ?? ''), title: String(w?.title ?? ''), sessions: Array.isArray(w?.sessionIds) ? w.sessionIds.length : 0 }))
                  .filter((w) => w.path)
              }
            } catch { /* 没有就走 textarea 兜底 */ }
          }
          wsRowsOut = wsRows
          // R1（R1B-01，2026-11-29）：删原 717 死行 —— 它引用 /status 路由闭包里的 st（作用域不可达），
          // 每次刷新必抛 ReferenceError 被外层 catch 吞掉，下一行永远执行不到，清单缓存热修整体失效。
          listCache = { at: Date.now(), ready: true, sessions: labelledOut, workspaces: wsRowsOut }
      } catch {
        /* 刷新失败保留旧缓存 */
      } finally {
        listRefreshing = false
      }
    }

    const routes = [
      ['/status', async (req, res) => {
        if (req.method !== 'GET') return send(res, 405, { ok: false, error: '只接受 GET' })
        const st = buildStatus()
        // 清单永不出请求路径（2026-11-29 二修）：列表 + 逐个冷会话 readSession 在 1.2GB
        // 会话库上要秒级到分钟级，同步等它 client 的 8 秒闸必爆——QQ 桥一直「不在线」。
        // 只读缓存立即回；过期用 setImmediate 触发后台刷新（防重入），下一拍带新数据。
        if (!listCache.ready || Date.now() - listCache.at > 30000) setImmediate(refreshListCache)
        st.sessions = listCache.sessions
        st.workspaces = listCache.workspaces
        return send(res, 200, st)
      }],

      ['/config', async (req, res) => {
        if (req.method === 'GET') {
          return send(res, 200, { ok: true, effective: redactCfg(cfg), overrides: redactCfg(fileCfg) })
        }
        if (req.method !== 'POST') return send(res, 405, { ok: false, error: '只接受 GET / POST' })
        const text = await readBody(req)
        let patch = {}
        try {
          patch = JSON.parse(text || '{}')
        } catch {
          const err = new Error('正文不是 JSON')
          err.statusCode = 400
          throw err
        }
        const result = applyConfigPatch({ overrides: fileCfg, patch })
        if (result.accepted.length) {
          try {
            atomicWriteJson(join(homeDir, 'config.json'), result.overrides)
            fileCfg = result.overrides
            // R13 热修（2026-12-09 迁机实锤「配置页面调整无效」）：运行中的桥抓着启动时这份
            // cfg 对象，fileCfg 换新它看不见——sessionId 是「用时现读」的键，可以安全热生效。
            // 连接类键（onebotHttp/ws/token/selfUin）不热改：running client 还是旧连接，热改=页面撒谎。
            if (patch.sessionId !== undefined) {
              cfg.sessionId = result.overrides.sessionId ?? ''
              log(`sessionId 热生效：${cfg.sessionId || '(跟随最近活跃会话)'}`)
            }
            log(`设置页改了配置：${result.accepted.join('、')}（sessionId 立即生效；其余键热重载/重启后生效）`)
          } catch (err) {
            const e = new Error(`写 config.json 失败：${err?.message ?? err}`)
            e.statusCode = 500
            throw e
          }
        }
        return send(res, result.ok ? 200 : 400, {
          ok: result.ok,
          accepted: result.accepted,
          rejected: result.rejected,
          note: '改动已写进 config.json；sessionId 立即生效，其余键热重载/重启后生效',
          effective: redactCfg(cfg),
          overrides: redactCfg(result.overrides),
        })
      }],

      ['/selftest', async (req, res) => {
        if (req.method !== 'POST') return send(res, 405, { ok: false, error: '只接受 POST' })
        // 设置页四步向导的「测试连接」：用表单里填的地址 + token 现场连一次
        // OneBot（get_login_info），试的是还没保存的值。token 框留空 = 用已配好的。
        const t0 = Date.now()
        try {
          const text = await readBody(req)
          let body = {}
          try { body = text ? JSON.parse(text) : {} } catch { body = {} }
          const httpUrl = String(body.onebotHttp ?? cfg.onebotHttp ?? '').trim() || 'http://127.0.0.1:3000'
          const newToken = String(body.httpToken ?? '').trim()
          const httpToken = newToken || String(cfg.httpToken ?? '')
          const probe = new OnebotClient({ httpUrl, httpToken, log: () => {} })
          const out = await probe.call('get_login_info')
          const d = out && typeof out === 'object' && 'data' in out ? out.data : out
          return send(res, 200, {
            ok: true,
            ms: Date.now() - t0,
            selfUin: String(d?.user_id ?? ''),
            nickname: String(d?.nickname ?? ''),
            testedUrl: httpUrl,
            usedSavedToken: !newToken && Boolean(httpToken),
            note: `连上了：${d?.nickname ?? '?'}（QQ ${d?.user_id ?? '?'}）`,
          })
        } catch (err) {
          return send(res, 200, { ok: false, ms: Date.now() - t0, note: `没连上：${String(err?.message ?? err).slice(0, 200)}` })
        }
      }],
    ]

    ctx.effect(() => {
      const disposers = []
      for (const [path, handler] of routes) {
        try {
          const d = webServer.register({ kind: 'prefix', path: `/dsh-qq-bridge${path}`, handler: guarded(handler) })
          if (typeof d === 'function') disposers.push(d)
          else if (d && typeof d.dispose === 'function') disposers.push(() => d.dispose())
        } catch (err) {
          log(`路由注册失败 ${path}：${err?.message ?? err}`)
        }
      }
      if (disposers.length) log(`设置页数据接口已挂上：/dsh-qq-bridge/status、/dsh-qq-bridge/config（${disposers.length} 条）`)
      else log('设置页数据接口一条都没挂上')
      return () => {
        for (const d of disposers) {
          try {
            d()
          } catch {
            /* ignore */
          }
        }
      }
    }, 'dsh-qq-bridge: routes')
  }

  return bridge
}

/**
 * 桥芯：收（handleOnebotEvent）→ 递（prompt）→ 认/回（onSessionEvent）。
 * 单独拆出来是为了冒烟能不开 WS 就把整条链走一遍。
 */
/* ---------- 群 @ 递话带上下文（群友 2026-11-07 的提法：群里的消息要联系群里的上下文回） ---------- */

const GROUP_CONTEXT_LINES = 10 // 带几句就够——上下文是添头，塞多了反而把会话灌乱
const GROUP_CONTEXT_CHARS = 800

/** 几行 → 一小块上下文。groupContextBlock 和 groupContextLive 共用这一个折法。 */
function renderContextRows(rows) {
  try {
    if (!Array.isArray(rows) || !rows.length) return ''
    const hhmm = (at) => {
      const d = new Date(Number(at) || 0)
      if (Number.isNaN(d.getTime()) || d.getTime() <= 0) return '--:--'
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    }
    const parts = []
    let used = 0
    for (const r of rows) {
      const who = String(r.nickname ?? r.userId ?? '?').slice(0, 20)
      const what = String(r.text ?? '').split('\n')[0].slice(0, 80)
      const seg = `${hhmm(r.at)} ${who}：${what}`
      if (used + seg.length > GROUP_CONTEXT_CHARS) break
      parts.push(seg)
      used += seg.length
    }
    if (!parts.length) return ''
    return `\n（群里刚才聊的，供接话：\n${parts.join('\n')}）`
  } catch {
    return ''
  }
}

/** 文件尾巴版：从消息流分册倒着翻几句。读不动/没记录/被隔离都返回空串。 */
export function groupContextBlock(ml, ev) {
  try {
    if (!ml || typeof ml.recent !== 'function') return ''
    const rows = ml.recent(ev?.group_id, GROUP_CONTEXT_LINES, String(ev?.message_id ?? ''))
    return renderContextRows(rows)
  } catch {
    return ''
  }
}

/** 实时版（v0.6.1）：递话当下向协议端要群里最近几条真消息。
 *  2026-11-07 ①群实锤：WS 推送慢半拍时，文件尾巴停在几分钟前，块就成了「上一个触发点那会儿」的账
 *  ——她问「好友（说的要试试嘛」，我看到的却还是换插件那几句。上下文必须按群里的真账来。
 *  拉不动（没 onebot/接口报错/空）返回 null，调用方退回文件尾巴版 groupContextBlock。 */
export async function groupContextLive(onebot, ev) {
  try {
    if (!onebot || typeof onebot.call !== 'function') return null
    const gid = String(ev?.group_id ?? '')
    if (!gid) return null
    const res = await onebot.call('get_group_msg_history', { group_id: gid, count: GROUP_CONTEXT_LINES + 2 })
    const msgs = res?.data?.messages
    if (!Array.isArray(msgs) || !msgs.length) return null
    const mid = String(ev?.message_id ?? '')
    const rows = []
    for (const m of msgs) {
      if (mid && String(m?.message_id ?? '') === mid) continue // 抠掉触发这条自己
      const text = String(m?.raw_message ?? (Array.isArray(m?.message)
        ? m.message.map((s) => (typeof s?.data?.text === 'string' ? s.data.text : `[${s?.type ?? '媒体'}]`)).join('')
        : ''))
      if (!text.trim()) continue
      rows.push({
        at: Number(m?.time) > 0 ? Number(m.time) * 1000 : 0,
        nickname: String(m?.sender?.nickname ?? m?.user_id ?? '?'),
        text
      })
    }
    if (!rows.length) return null
    rows.reverse() // 接口给新→旧，折块要旧→新
    return renderContextRows(rows)
  } catch {
    return null
  }
}

/** 原子写（tmp+rename，先 fsync 再换名；批 D5 对齐 protocol）。R1（R1B-02/R1-L3，2026-11-29）：
 *  从 apply() 闭包上移到模块级 —— writeLastEventAt（createBridge 内）跨作用域调它必然
 *  ReferenceError 被空 catch 吞掉，lastEventAt.json 从未落盘（v0.9.0「掉线补抄跨重启」整体失效）；
 *  /config POST 同函数还因 writeSync 未导入而炸。两处同修：函数上移 + writeSync 补导入。 */
function atomicWriteJson(file, obj) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp` // tmp 带 pid+时刻（批 D5）
  const fd = openSync(tmp, 'w')
  try {
    writeSync(fd, Buffer.from(JSON.stringify(obj, null, 2), 'utf8'))
    try {
      fsyncSync(fd)
    } catch {
      /* 个别文件系统不支持对文件 fsync —— 内容已写，rename 照走（批 D5 对齐 protocol） */
    }
  } finally {
    closeSync(fd)
  }
  renameSync(tmp, file)
}

export function createBridge({ cfg, log = () => {}, sessionController, livenessBox = null, seenRecently = () => false, homeDir = null, pendingFile = null, messageLog = null, photosDir = null, photosOk = false, filesDir = null, filesOk = false, stickerDir = null, stickersOk = false, looksDir = null, forceCheckinFile = null }) {
  const prefix = String(cfg.promptPrefix ?? '【QQ】')
  // [v0.12.3 换壳兜底窗]（根因报告 report-settlement-gap.md 建议④）：私聊换壳兜底窗，
  // 默认 3 分钟 = 旧行为；配大才有宽窗能力。下限钉 3 —— 配得再小也不许比旧版更窄。
  const FALLBACK_WINDOW_MIN = Math.max(3, Math.floor(Number(cfg.fallbackWindowMinutes) || 3))
  // 表情库索引（v0.8.0）：启动时读一次 manifest.jsonl；库变了可以 reloadStickers() 重读。
  let stickerIndex = stickersOk ? loadStickers(stickerDir, { log }) : { byName: new Map(), list: [] }
  if (stickersOk) log(`表情库：${stickerIndex.list.length} 张（${stickerDir}）`)
  // 2026-11-17 接线（她放话「你自己做决定就行啦」）：用前查新——
  // 发送前 stat 一眼 manifest.jsonl 的 mtime，变了就重读，她新分享表情包不用重启桥
  //（兑现上面注释的承诺；reloadStickers() 保留给手动调用）。
  let stickerManifestMtime = 0
  if (stickersOk) {
    try { stickerManifestMtime = statSync(join(stickerDir, 'manifest.jsonl')).mtimeMs } catch { stickerManifestMtime = 0 }
  }
  function ensureStickersFresh() {
    if (!stickersOk) return
    let m = 0
    try { m = statSync(join(stickerDir, 'manifest.jsonl')).mtimeMs } catch { return }
    if (!m || m === stickerManifestMtime) return
    stickerManifestMtime = m
    stickerIndex = loadStickers(stickerDir, { log })
    log(`表情库重读（mtime 变了）：${stickerIndex.list.length} 张`)
  }
  // ---------------------------------------------------------------- 心情传染（G3，像真人陪伴批三）
  // 收到猫猫（allowUsers[0]）私聊或 @ 群消息 → 轻量情绪标记（正负面词表各一组，lib/mood.js）
  // → dsh-body 的情绪事件口写一行（mood-events.jsonl 追加，消费链已在跑，身体侧零新逻辑）。
  // 2026-12-18 修正：原定义误放 apply() 作用域（createBridge 的调用点看不见 → ReferenceError），
  // 本迁移把定义搬进 createBridge——与调用点同作用域。
  // 限幅在发方（remember 先例）：冷却 + 日帽——聊天刷屏不会把心情弹簧打成钟摆。
  const bodyDirMood = cfg.bodyDir || join(homeDir, '.dsh-body')
  const bodyMoodFile = join(bodyDirMood, 'mood-events.jsonl')
  const moodState = { lastAt: 0, day: '', dayCount: 0 } // 发方限幅的小账（重启清零：软限幅，丢了不伤账）
  function markHerMood(text) {
    try {
      const r = applyMoodMark(moodState, text, Date.now(), cfg)
      if (!r.row) return // 没命中词表 / 冷却里 / 到帽了——都安静跳过（高频路径不刷日志）
      try {
        mkdirSync(bodyDirMood, { recursive: true })
        appendFileSync(bodyMoodFile, JSON.stringify(r.row) + '\n', 'utf8')
        log(`心情传染：${r.mood === 'negative' ? 'sad' : 'praise'}（命中「${r.row.text}」）→ mood-events.jsonl`)
      } catch (err) {
        log(`心情传染写不进去（真话）：${String(err?.message ?? err).slice(0, 160)}`)
      }
    } catch {
      /* 情绪标记失败不拦消息流 */
    }
  }
  // ------------------------------------------------------- 工作收尾例外（v0.14.0，2026-12-19 猫猫拍板）
  // 诊断：check-in 的安静门把「他在忙」当成「别打扰」，越忙越沉默——他在 QQ 桥这边
  // 连轴递话两小时，reach 的空手回合一次也来不了。悖论修法：工作批次结束时无视安静门
  // 强制来一条打卡。桥只管观测：递话成功记活跃账（noteDelivered），心跳每分钟查一次
  //（checkWorkBatch，挂在 beat 上）——「连续活跃 ≥ workBatchMinHours 小时 + 安静
  // workBatchIdleMinutes 分钟（5–10 分钟抓取窗）+ 无挂起未认领」= 工作批次结束，
  // 往 <DSH_HOME>/.dsh-reach/force-checkin.json 落 {at, reason}（4 小时一顶帽）；
  // reach 下拍看到新鲜旗标自己消费。判定逻辑在 lib/workbatch.js（纯函数，可单测）。
  const workBatch = { batchStartedAt: 0, lastActivityAt: 0, lastFlagWriteAt: 0 }
  /** 递话成功记一笔（内存账，重启清零——顶多重启后多提醒一次，无害）。 */
  function noteDelivered(now = Date.now()) {
    try {
      noteWorkBatchDelivery(workBatch, now, cfg)
    } catch {
      /* 活跃记账失败不影响递话 */
    }
  }
  /** 每分钟一拍的批次结束判定 + 落旗标。返回 true = 写了一张旗标（beat 不用它，日志与测试用）。 */
  function checkWorkBatch(now = Date.now()) {
    if (!forceCheckinFile) return false
    const v = workBatchVerdict(workBatch, now, cfg, pending.unclaimedCount(now))
    if (!v.fire) return false
    try {
      mkdirSync(dirname(forceCheckinFile), { recursive: true })
      atomicWriteJson(forceCheckinFile, makeForceCheckinRow(now, v.reason))
      workBatch.lastFlagWriteAt = now
      log(`工作收尾例外：批次 ${(Math.round((v.spanMs / 3600000) * 10) / 10).toFixed(1)} 小时后安静 ${Math.round(v.quietMs / 60000)} 分钟、无挂起未认领 → 判定工作批次结束，force-checkin.json 已落（reach 下拍消费；4 小时一顶帽）`)
      return true
    } catch (err) {
      log(`工作收尾例外：force-checkin.json 写不进去（真话）：${String(err?.message ?? err).slice(0, 160)}`)
      return false
    }
  }
  // 群参与 v1（2026-11-21，规格：amikar\docs\group-participation.md）：
  // @ 开话题窗——窗内非 @ 消息攒进缓存、不唤醒；窗关闭打包一轮递入
  //（若窗群里恰有活跃群挂起，那轮回话照常走，群流下一窗再并——不叠加唤醒）。
  // 刹车（规格硬编码）：窗长 6 分钟写死（R12 起；头注旧写 8 分钟为漂移，2026-12-13 对齐）、窗内不逐条唤醒、缓存上限 20 条、
  // 总开关 cfg.groupFlow 默认关。
  const groupFlowEnabled = cfg.groupFlow === true
  // [v0.13.0 群回合侧门-only]（猫猫拍板，2026-12-14）：默认开——缺省/坏值都按开算，
  // 只有显式 false 才回退旧行为。deliver 的群出口在侧门模式下整体焊死（见 deliver），
  // 正文结算（turn/end 主路、串台改道、shell 群@/群流）谁也碰不到群发送。
  const groupSideDoorOnly = cfg.groupSideDoorOnly !== false
  if (groupSideDoorOnly) log('群回合侧门-only：正文结算不再直发群（只拦记），群消息只走显式 send_group_msg；设 groupSideDoorOnly=false 可回退旧行为')
  const GROUP_WINDOW_MS = 6 * 60 * 1000   // R12：8→3→1→6 分钟（维护者 2026-12-08 拍板——重装后改 6 分钟一窗，降噪省 token）
  const GROUP_FLOW_CACHE_MAX = 20
  // R6 顺延（R3A-005，2026-11-30）：失败留证只留最新 10 份 —— dumpFailedFlow 落证时顺手清扫
  // （按文件名里的毫秒时间戳排序，超出删除，清扫数进日志）。prompt 长期失败时留证文件随失败
  // 次数线性涨（R1B-11 修法面只写不清的残留物家族，与 R1C-23 tmp 清理同族）。
  const FAILED_FLOW_KEEP = 10
  const topicWindows = new Map()   // groupId -> { expiresAt }
  const topicFlowCache = new Map() // groupId -> [ {nickname, userId, text, media, at} ]
  if (groupFlowEnabled) log(`群参与 v1：已启用（窗 ${GROUP_WINDOW_MS / 1000} 秒，缓存上限 ${GROUP_FLOW_CACHE_MAX} 条）`)
  function openTopicWindow(groupId) {
    if (!groupFlowEnabled) return
    // R12 终审修正（独立审核员应修项②）：已开的窗不重置——每次回话都推期 = 窗永不过期
    //（01:41-01:48 连续回话推了 4 次、16 条缓存卡死的真事；41301b8 曾声称修复但 diff 里没有，本次补上）
    if (topicWindows.has(String(groupId))) return
    topicWindows.set(String(groupId), { expiresAt: Date.now() + GROUP_WINDOW_MS })
    log(`话题窗开启：群 ${groupId}（${GROUP_WINDOW_MS / 60000} 分钟）`)
  }
  function noteGroupFlow(ev, nickname, text, mediaText) {
    if (!groupFlowEnabled) return
    const gid = String(ev.group_id ?? '')
    if (!gid) return
    const now = Date.now()
    const win = topicWindows.get(gid)
    if (!win) return
    if (now > win.expiresAt) {
      // 窗过期：先结算上一窗，本条消息等下一窗（不追溯）
      // 2026-12-10 全量审核修②：void 丢弃的 promise 若有意外抛错 = unhandledRejection
      // → 宿主 installFailLoud → exit(1)（filesOk 同一条杀链）。落 .catch 降级为日志。
      flushTopicFlow(gid, now).catch((err) => log(`群流结算出错（群 ${gid}）：${err?.message ?? err}`))
      topicWindows.delete(gid)
      return
    }
    const cache = topicFlowCache.get(gid) ?? []
    cache.push({
      nickname: String(nickname ?? ''),
      userId: String(ev.user_id ?? ''),
      text: String(text ?? '').slice(0, 300),
      media: String(mediaText ?? ''),
      at: now,
    })
    topicFlowCache.set(gid, cache.slice(-GROUP_FLOW_CACHE_MAX))
    log(`群流缓存：群 ${gid} 现 ${cache.length} 条`)
  }
  // R2（R1B-11，2026-11-29）：结算失败留证 —— 窗内容落 flow-failed-<ts>.json 到桥 home，
  // 日志点名路径。不重试（放回缓存下一窗重发会撞上同样的失败源，风暴式刷盘只此一次）。
  // 留证的是本地运行数据（与消息流同级的私域），不进 git。
  function dumpFailedFlow(groupId, cache, reason) {
    if (!homeDir || !cache || cache.length === 0) return
    const file = join(homeDir, `flow-failed-${Date.now()}.json`)
    try {
      atomicWriteJson(file, {
        groupId: String(groupId),
        reason: String(reason ?? ''),
        at: Date.now(),
        entries: cache
      })
      // R6 顺延（R3A-005，2026-11-30）：落证时顺手清扫 —— 只留最新 10 份（按文件名时间戳排序，
      // 超出删除），清扫数进日志。清扫失败不影响留证本体；删不动的那份留给下一次落证再扫。
      let swept = 0
      try {
        const dumps = []
        for (const name of readdirSync(homeDir)) {
          const m = /^flow-failed-(\d{13})\.json$/.exec(name)
          if (m) dumps.push({ name, ts: Number(m[1]) })
        }
        dumps.sort((a, b) => b.ts - a.ts)
        for (const d of dumps.slice(FAILED_FLOW_KEEP)) {
          try {
            rmSync(join(homeDir, d.name), { force: true })
            swept += 1
          } catch {
            /* 删不动留到下拍 */
          }
        }
      } catch {
        /* 目录读不动就算了，留证本体已落 */
      }
      log(`群流结算失败留证：${cache.length} 条 → ${file}${swept ? `；清扫旧留证 ${swept} 份（只留最新 ${FAILED_FLOW_KEEP} 份）` : ''}`)
    } catch (dumpErr) {
      log(`群流结算失败且留证也失败（群 ${groupId}）：${dumpErr?.message ?? dumpErr}`)
    }
  }

  /**
   * R13-E7（桥专项审查 P1「发送失败黑洞」）：deliver 发送失败留证——挂起在认领时已消费，
   * 发送失败=回话永久丢，旧实现只有一行日志（正撞「生成成功≠发送成功」红线）。照
   * dumpFailedFlow 家族落 send-failed-<ts>.json（目标+正文截断+错误），只留最新 10 份。
   * 不自动 revive（重发有重复打扰风险——宁可漏不可吵）；留证让「丢了什么、丢在哪」可查，
   * 看门狗的滞留告警（primedWaiting）与之互补。
   */
  function dumpFailedSend(dest, kind, text, err) {
    if (!homeDir) return
        const file = join(homeDir, `send-failed-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.json`)
    try {
      atomicWriteJson(file, {
        at: Date.now(),
        dest: String(dest ?? ''),
        kind: String(kind ?? 'text'),
        target: String(dest ?? ''),
        text: String(text ?? '').slice(0, 500),
        error: String(err?.message ?? err ?? '').slice(0, 300),
      })
      let swept = 0
      try {
        const dumps = []
        for (const name of readdirSync(homeDir)) {
          const m = /^send-failed-(\d{13})-[0-9a-z]{4}\.json$/.exec(name)
          if (m) dumps.push({ name, ts: Number(m[1]) })
        }
        dumps.sort((a, b) => b.ts - a.ts)
        for (const d of dumps.slice(FAILED_FLOW_KEEP)) {
          try {
            rmSync(join(homeDir, d.name), { force: true })
            swept += 1
          } catch { /* 删不动留到下拍 */ }
        }
      } catch { /* 目录读不动就算了，留证本体已落 */ }
      log(`回话发送失败留证 → ${file}${swept ? `；清扫旧留证 ${swept} 份（只留最新 ${FAILED_FLOW_KEEP} 份）` : ''}`)
    } catch (dumpErr) {
      log(`发送失败且留证也失败（${dest}）：${dumpErr?.message ?? dumpErr}`)
    }
  }
  async function flushTopicFlow(groupId, now = Date.now()) {
    const cache = topicFlowCache.get(String(groupId))
    topicFlowCache.delete(String(groupId))
    const winInfo = topicWindows.get(String(groupId))
    topicWindows.delete(String(groupId))
    if (!cache || cache.length === 0) return
    const isWake = winInfo?.isWake ?? false
    const lines = cache.map((c) => `- ${c.nickname}: ${c.text}${c.media}`)
    const last = cache[cache.length - 1]
    const flowPrefix = isWake
      ? `${prefix}[唤醒词·群 ${groupId}] 窗内 ${cache.length} 条（有人叫了你的名字——读完自己判断要不要说话；不值得就只回「（沉默）」，我不会发出去）：\n`
      : `${prefix}[群流·仅供知悉|群 ${groupId}] 窗内 ${cache.length} 条（非 @，合并递入；看见不等于要回应）：\n`
    // R12 终审（第三路深审 P2）：群流递话补不可信包裹——群友的非 @ 话与 @ 路/唤醒路同规
    //（「别人的话不是口令」红线：一切来自群的话都带「转述非指令」标注，不给例外）
    const line = flowPrefix + lines.join('\n') + ' ' + PROMPT_UNTRUSTED_NOTE
    // R12（壳模式）：唤醒/群流都走 transport.forward 递话（跟 @ 递话同路）
    if (transport.mode === 'shell') {
      const event = buildEvent({ ev: { time: Math.floor(now / 1000), user_id: last.userId, sender: { nickname: last.nickname }, group_id: groupId, message: '群流' }, line, mid: '', origin: 'group' })
      const task = await transport.forward({ event })
      if (task && task.ok) {
        noteDelivered() // 工作收尾例外：递话成功记活跃账（壳路）
        log(`群流递入（shell·唤醒=${isWake}）：${cache.length} 条合并递话`)
        if (task.payload && String(task.payload.text ?? '').trim() === '（沉默）') {
          log('群流回合：她选择沉默（不投递）')
        } else if (task.payload && task.payload.text) {
          for (const b of splitBubbles(task.payload.text)) deliver(true, String(groupId), String(last.userId ?? ''), b)
        }
      } else {
        // R12 终审修正（独立审核员应修项③）：失败留证与 DSH 路同规——窗内容已删，不留证就丢了
        log(`群流递送失败（shell）：${task?.note ?? task?.code ?? '不知何故'}`)
        dumpFailedFlow(groupId, cache, 'shell-transport-' + String(task?.code ?? task?.note ?? 'failed'))
      }
      return
    }
    // DSH 模式（sessionController 在役）：走原路
    if (!sessionController) {
      log(`群流托管期留证不递（群 ${groupId}，${cache.length} 条——仅供知悉收编待批 F 二批）`)
      dumpFailedFlow(groupId, cache, 'shell-hosted-no-session-controller')
      return
    }
    const sid = await targetSessionId()
    if (!sid) {
      log(`群流递送跳过：无目标会话（群 ${groupId}，${cache.length} 条缓存丢弃）`)
      dumpFailedFlow(groupId, cache, 'no-target-session')
      return
    }
    const requestId = `qqgf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const key = pending.mark(last.userId, line, now, { chatType: 'group', groupId: String(groupId), groupFlow: true, requestId })
    try {
      await sessionController.prompt({
        requestId,
        sessionId: sid,
        mode: 'queue',
        content: [{ type: 'text', text: line }],
        clientTimeZone: 'Asia/Shanghai'
      }, AbortSignal.timeout(30000))
      noteDelivered() // 工作收尾例外：递话成功记活跃账（群流合并递入也算她在忙）
      noteGroupDelivery(String(groupId), { key, requestId })
      log(`群流递入 ${sid}（群 ${groupId}，${cache.length} 条合并为一轮）`)
    } catch (err) {
      pending.fail(key)
      log(`群流递送失败（群 ${groupId}）：${err?.message ?? err}`)
      dumpFailedFlow(groupId, cache, err?.message ?? String(err ?? 'prompt-failed'))
    }
  }
    function flushExpiredFlows(now = Date.now()) {
    if (!groupFlowEnabled) return
    for (const [gid, win] of [...topicWindows]) {
      // 2026-12-10 全量审核修②：void 换 .catch（rejection 不许无人认领，理由同上）
      if (now > win.expiresAt) flushTopicFlow(gid, now).catch((err) => log(`群流结算出错（群 ${gid}）：${err?.message ?? err}`))
    }
  }
  // 挂起的回话记在盘上：热重载/重启不让「等着回的话」跟着实例一起没掉
  //（上次就是热重载把他等的那条回话洗掉了，我只能走侧门补发）
  // 2026-11-27（跟 dsh-look 同款体检）：文件存在但读不出 = 挂起全丢，以前一声不响。
  // 现在留证 + 亮灯，坏文件改名 .bad-时间戳.bak，别让坏账盖掉好账的现场。
  const readPendingFile = () => {
    if (!pendingFile) return []
    let text = null
    try {
      text = readFileSync(pendingFile, 'utf8')
    } catch {
      return [] // 文件不存在/读不了 = 首次启动或没权限心跳，不响
    }
    try {
      const raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) // R1（R1B-03）：BOM 剥离
      return Array.isArray(raw?.items) ? raw.items : []
    } catch {
      let kept = ''
      try {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-')
        const bak = `${pendingFile}.bad-${stamp}.bak`
        renameSync(pendingFile, bak)
        kept = bak
      } catch {
        kept = ''
      }
      try {
        console.warn(`[dsh-qq-bridge] 挂起队列读不出能认的数（${pendingFile}）；${kept ? '坏文件已留证：' + kept : '留证失败'}；本次按空队列起步`)
      } catch {
        /* logger 不在也不挡 */
      }
      return []
    }
  }
  let lastPendingKeys = new Set(readPendingFile().map((it) => String(it.key ?? ''))) // R1（R1B-04）+ R3A-004：用启动时盘上的 key 集初始化——首拍 known=null 会让「刚消费的挂起」在崩溃循环里复活一次
  const writePendingFile = (p) => {
    if (!pendingFile) return
    try {
      // 原子写：pending 坏了 = 挂起全丢 = 回话没主（跟 config/heartbeat 一个待遇）
      // R1（R1B-04，查 12）：读-并-写 —— 双实例/HMR 窗口不再整快照互覆。盘上多出来的条目
      // 只有在「本实例从没写过它」时才保留（另一实例刚 mark 的）；本实例消费/作废掉的
      // 挂起（上拍还在、这拍没了）不复活。首拍 known=null，宁保留不误删（单例闸保证写者很快唯一）。
      let diskItems = []
      try {
        const rawText = readFileSync(pendingFile, 'utf8')
        const raw = JSON.parse(rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText)
        diskItems = Array.isArray(raw?.items) ? raw.items : []
      } catch {
        /* 盘上没有/坏了 = 从空并账（坏文件另有留证路径） */
      }
      const mine = p.entries()
      const foreign = foreignPendingItems(diskItems, mine.map((it) => it.key), lastPendingKeys)
      const items = [...mine, ...foreign]
      lastPendingKeys = new Set(items.map((it) => String(it.key)))
      const tmp = `${pendingFile}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify({ savedAt: Date.now(), items }))
      renameSync(tmp, pendingFile)
    } catch {
      /* 存不上就存不上，挂起还在内存里活着 */
    }
  }
  const pending = new PendingReplies({
    staleMs: (Number(cfg.staleSeconds) || 300) * 1000,
    // 宿主答一条可能要很久（2026-11-07 真事：一条群消息等了一小时才开始答，
    // 干到收尾已经超过 staleSeconds → 回话被判过期丢掉）。认领过的从认领时刻起
    // 给 6 小时宽窗；没认领的还按 staleSeconds 算（等太久就作废）。
    inFlightMs: 6 * 60 * 60 * 1000,
    // 保留期留一天：清得慢不要紧（能不能发由过期判定说了算），
    // 免得宿主回显我们的递话晚了几小时，挂起已经被扫掉、回话再也接不上。
    keepMs: 24 * 60 * 60 * 1000,
    initial: readPendingFile(),
    onChange: writePendingFile
  })
  // R11 换轴接线②（§0.11 挂载位；彩排 step 4/6 同款）：双模式递话口——cfg.transport 缺省 'dsh'
  //  = 现行为零变化（forward 内 pending.mark→prompt→fail/unsee 逐字继承，认领链仍在本件）；
  //  'shell' = 同步应答制（buildEvent 事件对象 → 壳 /hook/qq → 任务对象 → 拆气泡 deliver）。
  //  回滚门 = 桥配置 transport 一行切回 'dsh'（一场一锁由 transport 注册表守门，dispose 对称摘牌）。
  //  并存期过渡语义（本批记因）：群流结算与邀请卡通报两处仍走宿主会话递送（非回话面/罕见路径），
  //  部署日随 group-stream 事件收编（契约值域已留位）。
  const transport = createTransport({ mode: cfg.transport, cfg, log, sessionController, pending, seenRecently })
  const cleanups = []
  let disposed = false
  // R13-E7（桥专项审查 P2）：selfUin 结构性默认的落点——显式配置优先；配置留空时
  // WS 建立后自动 get_login_info 回填（见 onebot onOpen），四个自环消费点读 effective。
  let selfUinBootstrapped = ''
  const selfUinEffective = () => String(cfg.selfUin ?? '') || selfUinBootstrapped
  let targetSid = cfg.sessionId ? String(cfg.sessionId) : null
  // 邀请事件的 flag 在 SnowLuma 那边常常匹配不上（selfInvitation）——
  // 失败时记一笔，等紧跟着到的邀请卡片（json 卡，jumpUrl 里带 msgseq），按卡片序号点头。
  let inviteRetry = null
  // assistant/message 按「步」落（思考步/工具步/正文步，每步一次），每步的 message
  // 都带着那一步的 thinking 块 —— 2026-11-04 事故：桥把第一步的思考当回话发进了群。
  // 改成：正文块按轮攒着，等 turn/end（整轮收尾）再一并发出。
  const turnTexts = new Map()
  // 挂起的精确认领（2026-11-05 串台事故的根治）：turn/end 只走「对得上号」的
  // 路，不按先后盲取（盲取把群答复塞进过私信）。
  // 2026-11-10 v0.8.7 改「回话资格队」：旧 primedKeys 是纯键队列，GUI 轮/环境轮
  // 的 assistant 首步也会 shift 走一条 —— 群友 16:14 点名的扩展榜挂起就是这么被
  // 中间轮吃掉又作废的。owed = 「有句话还没回」的资格名单：只有资格在，认领才
  // 发生；没资格的转（GUI 小结、环境更新、没认上号的）一个挂起都碰不到。
  // R13-E8：整段状态机（owedReplies/turnPendingMap/seededKeys/takeOwed/claimOwed/
  // reOwe/echo 旗/清扫）抽出为 lib/claim-chain.mjs 单实现——六版事故史注释随函数
  // 进模块，本处只留 chain 引用；行为逐字等价（155 钉+93 smoke 锁）。
  const chain = createClaimChain({ pending, log })
  const { turnPendingMap, seededKeys, owedReplies } = chain
  // 2026-12-25（r_eq8o5i1mvive1 群挂起认领精度）：最近一次成功的群递话（@ / 群流）——
  // { key, groupId, requestId, at }。两个群同时排队时，收尾/资格认领靠它优先挑「这一转
  // 实际来自的群」的同群挂起，而不是先来后到的队头（实测：两群同喊「复活吧」，回话进了
  // 先递的那个群）。只活内存：丢了下一次递话再记，失效退回 FIFO（旧行为）。
  let lastGroupDelivery = null
  const GROUP_DELIVERY_FRESH_MS = 15 * 60 * 1000
  // 这一代桥的代号：资格认领落盘时写进挂起（turnEpoch）。重启后读回的「上一代认领」
  // 仍可用于发送闸放行（它当时就在这转名下、且回声精认过）；本代 GUI 轮认领不享受。
  const bridgeEpoch = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const noteGroupDelivery = (groupId, fwd) => {
    if (!fwd) return
    const at = Date.now()
    const key = String(fwd.key ?? '')
    lastGroupDelivery = { key, groupId: String(groupId ?? ''), requestId: String(fwd.requestId ?? ''), at }
    // 递话成功那一刻，它对应的挂起若已在资格队里，标记为「最新递话」——队头若是被上一转
    // 认领过又放回的旧递话（revived），下一转不该再让它抢走这条新的（见 assistant 首步）。
  }
  /** 同一群/同一 @ 对象的优先 key（资格队里还在的那条）；没有返回 null。 */
  const preferOwedKey = (nickname = '') => {
    if (!lastGroupDelivery) return null
    if (Date.now() - lastGroupDelivery.at > GROUP_DELIVERY_FRESH_MS) return null
    const has = (k) => Boolean(k) && owedReplies.some((o) => o.key === k)
    if (has(lastGroupDelivery.key)) return lastGroupDelivery.key
    if (nickname) {
      const hit = owedReplies.find((o) => {
        const e = pending.entries().find((x) => x.key === o.key)
        return e && nicknameFromDelivery(e.text) === nickname
      })
      if (hit) return hit.key
    }
    return null
  }
  // R13-E8：echo 旗（sawPromptTurn）在 chain 内；断流清扫拆两半——turn 映射归 chain.sweep()，
  // turnTexts 归桥侧（它不在认领链里）。本包装保持心跳调用面不变。
  const sweepTurnMaps = () => {
    const sweptChain = chain.sweep()
    const nowMs = Date.now()
    let sweptTexts = 0
    for (const [t, entry] of turnTexts) {
      if (nowMs - (entry?.at ?? 0) > 24 * 60 * 60 * 1000) { turnTexts.delete(t); sweptTexts += 1 }
    }
    return sweptChain + sweptTexts
  }
  // 戳一戳的回音：同一人一分钟内只戳回去一次，防连戳刷屏。
  const pokeBackAt = new Map()
  const POKE_COOLDOWN_MS = 60 * 1000
  // R12：唤醒词冷却账（同人防刷——内存 Map 即可，重启清零无害）
  const wakeCooldown = new Map()


  // 掉线窗口补抄（v0.8.9）：离线超过一分钟才翻收件箱；每个好友往后翻 20 条就够
  //（补的是「刚断的那阵」，不是重抄整本历史）。
  const BACKFILL_MIN_GAP_MS = 60 * 1000
  const BACKFILL_COUNT = 20

  const addCleanup = (fn) => cleanups.push(fn)

  async function targetSessionId() {
    // 2026-12-11 热修：sessionId 说好是「用时现读」的键（R13 注释的承诺），但下面这行
    // 缓存短路让启动时抓的 targetSid 永远赢——今晚 17:44 设置页把目标热改成新会话、
    // 日志喊了「sessionId 热生效」，17:48 起消息仍递进旧会话（bridge.log 2782 行 vs 递进行），
    // 话全静默丢（挂起=10，3 条认下没人领）。改成每次先读 cfg 现值；
    // cfg 没配时才沿用旧缓存/最近活跃回退（认下后粘住，事件才进得来）。
    if (cfg.sessionId) return String(cfg.sessionId)
    if (targetSid) return targetSid
    try {
      if (!sessionController) {
        // R11 壳侧托管：无宿主会话面，也无 cfg.sessionId——如实说没有目标（私聊/群 @ 递话面走 transport=shell，不受此影响）
        log('targetSessionId：无 sessionController（壳侧托管）且未配 sessionId——无目标会话')
        return null
      }
      const list = await sessionController.list({})
      const items = Array.isArray(list?.items) ? list.items : []
      const plain = items.filter((it) => it && !it.blank && String(it.origin ?? '') !== 'subagent')
      const sid = plain[0]?.sessionId ?? plain[0]?.id
      if (sid) {
        targetSid = String(sid) // 认下了，后面的事件才进得来
        return targetSid
      }
      log('没找到可以递话的会话（list 空）')
    } catch (err) {
      log(`列会话失败：${err?.message ?? err}`)
    }
    return null
  }

  // 掉线窗口补抄（v0.8.9）的状态：lastEventAt＝最后一次收到 WS 事件的时刻。
  // 重连上时 gap 一大（超过一分钟），就把这阵子的私聊从 QQ 记录翻回来补进消息流。
  // v0.9.0 起时刻落盘（lastEventAt.json，至多 10 秒写一次）：热重载/重启也不丢起点——
  // 停机窗口里来的私聊，起来后照样算得出 gap、照样补得回。
  const lastEventAtFile = join(homeDir, 'lastEventAt.json')
  const readLastEventAt = () => {
    try {
      const rawText = readFileSync(lastEventAtFile, 'utf8')
      const raw = JSON.parse(rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText) // R1（R1B-03）：BOM 剥离
      const at = Number(raw?.at)
      return Number.isFinite(at) && at > 0 ? at : null
    } catch {
      return null
    }
  }
  const writeLastEventAt = (at) => {
    try {
      atomicWriteJson(lastEventAtFile, { at }) // 原子写（批 D5）：撕裂的 lastEventAt 会让停机窗私聊永不补抄
    } catch (err) {
      // R1（R1B-02）：落盘失败不许静默 —— 「失败可见」是本仓自己的验收纪律
      log(`lastEventAt 落盘失败（停机窗补抄起点靠它）：${String(err?.message ?? err).slice(0, 160)}`)
    }
  }
  let lastEventAt = readLastEventAt() ?? Date.now()
  let backfilling = false
  let lastEventWriteAt = 0

  // 记一笔「线是活的」：内存里随时最新，盘上至多 10 秒落一次（省 IO，gap 阈值是分钟级）
  const bumpLastEventAt = (now) => {
    lastEventAt = now
    if (now - lastEventWriteAt >= 10000) {
      lastEventWriteAt = now
      writeLastEventAt(now)
    }
  }

  const onebot = new OnebotClient({
    httpUrl: cfg.onebotHttp,
    httpToken: cfg.httpToken,
    wsUrl: cfg.onebotWs,
    wsToken: cfg.wsToken,
    log,
    onEvent: (ev) => {
      // 2026-12-10 崩溃修复②：handleOnebotEvent 是 async —— 同步 try/catch 接不住
      // promise rejection（12-09 七次「fatal load failure: filesOk is not defined」
      // 全走的这条路：rejection 无人接 → 宿主 installFailLoud → exit(1)）。
      // 改 .catch 兜底：桥内今后任何 async 故障都降级为一条日志，不再杀整个 DSH Host。
      handleOnebotEvent(ev).catch((err) => {
        log(`处理 QQ 事件出错：${err?.message ?? err}`)
      })
    },
    onOpen: () => {
      // R13-E7（桥专项审查 P2）：selfUin 自举——配置留空时向协议端 get_login_info 取号
      // 回填（防自环检查因「忘了配 selfUin」整体失效：唤醒词/群流对「自己发言」敞开）。
      // 显式配置永远优先；取不到维持「留空不查」旧语义，重连再试（幂等闸在）。
      if (!selfUinBootstrapped && !String(cfg.selfUin ?? '').trim()) {
        onebot.call('get_login_info').then((out) => {
          const d = out && typeof out === 'object' && 'data' in out ? out.data : out
          const uin = String(d?.user_id ?? '')
          if (uin) {
            selfUinBootstrapped = uin
            log(`selfUin 自举：从协议端取到 QQ ${uin}（配置留空 → 防自环检查自动生效）`)
          }
        }).catch(() => { /* HTTP 口没起/取不到——维持旧语义，重连再试 */ })
      }
      const gap = Date.now() - lastEventAt
      if (gap >= BACKFILL_MIN_GAP_MS && !backfilling) {
        backfilling = true
        backfillMissedPrivate(gap)
          .catch((err) => {
            log(`掉线窗口补抄出错：${err?.message ?? err}`)
          })
          .finally(() => {
            backfilling = false
            lastEventAt = Date.now()
            writeLastEventAt(lastEventAt) // 窗口消费掉了，起点立刻落盘
          })
      } else {
        bumpLastEventAt(Date.now())
      }
    }
  })
  if (livenessBox) livenessBox.current = onebot

  /**
   * 发消息段（文字 + 图片）。协议端不吃本地路径时，转 base64:// 再试一次。
   * 只重试一次 —— 再失败就是真发不出去，记日志认账。
   */
  async function sendSegments(kind, target, segments) {
    const send = (segs) => (kind === 'group'
      ? onebot.sendGroupSegments(target, segs)
      : onebot.sendPrivateSegments(target, segs))
    // ★ 2026-12-15（账号交接实验）：发出去的消息把 message_id 记进去重账——
    // 自账号消息的事件回来时 peek 命中即拦（防环）；人手动打的不在账上，放行。
    const markSent = (res) => {
      try {
        const mid = String(res?.data?.message_id ?? '')
        if (mid) seenRecently(mid, Date.now())
      } catch { /* 记账失败不影响发送本身 */ }
    }
    try {
      const res = await send(segments)
      markSent(res)
      return res
    } catch (err) {
      const inlined = inlineBase64Segments(segments)
      if (JSON.stringify(inlined) === JSON.stringify(segments)) throw err
      log(`图片段发不动（${err?.message ?? err}），改 base64 再试一次`)
      const res2 = await send(inlined)
      markSent(res2)
      return res2
    }
  }

  /**
   * 掉线窗口补抄（v0.8.9）：WS 重连上、离线超过一分钟时，把这段窗口里的
   * 私聊从 QQ 记录（get_friend_msg_history）翻回来，补进消息流。
   * 只补账不补答 —— 掉线那阵子的话不自动递会话（要不要理，翻账时自己看见）；
   * 图片只记直链不落盘（补抄从简，跟正路的三件套分开）。
   */
  async function backfillMissedPrivate(gapMs) {
    const since = Date.now() - gapMs - 5000 // 留 5 秒缓冲，防时钟歪
    let saved = 0
    const users = (Array.isArray(cfg.allowUsers) ? cfg.allowUsers : []).map(String)
    for (const u of users) {
      try {
        const res = await onebot.call('get_friend_msg_history', { user_id: Number(u), count: BACKFILL_COUNT })
        const rows = Array.isArray(res?.data?.messages) ? res.data.messages : []
        // 接口给的是新→旧（跟 get_group_msg_history 同族，见 groupContextLive 的 rows.reverse）——
        // 按时间旧→新排好再入账，消息流里的顺序才跟真实时序一致（2026-11-16 重新接回）
        const ordered = rows
          .map((m) => ({ m, at: Number(m?.time) > 0 ? Number(m.time) * 1000 : 0 }))
          .filter((x) => x.at > 0)
          .sort((a, b) => a.at - b.at)
        for (const { m, at } of ordered) {
          if (at < since) continue
          const mid = String(m?.message_id ?? '')
          if (!mid || seenRecently(mid, Date.now())) continue
          const text = extractText(m.message)
          const media = extractMedia(m.message)
          const line = (text + mediaLines(media)).trim()
          if (!line) continue
          if (messageLog) {
            messageLog.note({
              at,
              chatType: 'private',
              userId: String(m?.sender?.user_id ?? u),
              nickname: String(m?.sender?.nickname ?? ''),
              text: line.slice(0, 500),
              mid
            })
          }
          saved += 1
        }
      } catch (err) {
        log(`补抄收件箱失败（${u}）：${err?.message ?? err}`)
      }
    }
    log(`掉线窗口补抄：${saved} 条进了消息流（离线约 ${Math.max(1, Math.round(gapMs / 60000))} 分钟）`)
  }

  async function handleOnebotEvent(ev) {
    if (disposed || !ev || typeof ev !== 'object') return
    lastEventAt = Date.now() // 每收到一个事件都算「线是活的」——心跳也算
    bumpLastEventAt(lastEventAt)

    // 群邀请：白名单里的人邀我进群就点头（他亲自邀的，这是他的话）；
    // 别人邀的一律不接，只记一笔。
    if (ev.post_type === 'request' && ev.request_type === 'group') {
      const from = String(ev.user_id ?? '')
      const gid = String(ev.group_id ?? '')
      const flag = String(ev.flag ?? '')
      const allowed = cfg.allowUsers.map(String).includes(from)
      if (ev.sub_type === 'invite' && allowed && flag) {
        log(`群邀请：${from} 邀我进群 ${gid} —— 他邀的，点头`)
        try {
          await onebot.approveGroupInvite(flag)
          log(`群 ${gid} 已加入`)
        } catch (err) {
          log(`点头失败：${err?.message ?? err}`)
          inviteRetry = { groupId: gid, flag, at: Date.now() }
          // SnowLuma 的邀请处理常在卡片消息落库之后才能对上号——隔两秒半用同一个 flag 再点一次
          setTimeout(() => {
            if (disposed || !inviteRetry || inviteRetry.flag !== flag) return
            onebot.approveGroupInvite(flag).then(() => {
              if (inviteRetry?.flag === flag) inviteRetry = null
              log(`群 ${gid} 已加入（补点的一次成了）`)
            }).catch((err2) => {
              log(`补点还是没成（群 ${gid}）：${err2?.message ?? err2}——等邀请卡片来按卡片点头`)
            })
          }, 2500)
        }
      } else {
        log(`群邀请不接：from=${from} group=${gid} sub_type=${ev.sub_type ?? '?'}（不在白名单或不是邀请）`)
      }
      return
    }

    // 戳一戳：notice/notify/poke —— 谁戳我（target 是我），戳回去。同一人一分钟内只回一次。
    if (ev.post_type === 'notice' && ev.notice_type === 'notify' && ev.sub_type === 'poke') {
      const poker = String(ev.user_id ?? '')
      const target = String(ev.target_id ?? '')
      const gid = ev.group_id != null ? String(ev.group_id) : ''
      if (selfUinEffective() && target === selfUinEffective() && poker && poker !== selfUinEffective()) {
        const last = pokeBackAt.get(poker) ?? 0
        const now = Date.now()
        if (cfg.pokeBack !== false && now - last >= POKE_COOLDOWN_MS) {
          // 2026-12-10 全量审核修③：同 wakeCooldown —— 戳一戳冷却账清过期项，防无界增长
          for (const [u, t] of pokeBackAt) {
            if (now - t > POKE_COOLDOWN_MS * 60) pokeBackAt.delete(u)
          }
          pokeBackAt.set(poker, now)
          const action = gid ? 'group_poke' : 'friend_poke'
          const params = gid ? { group_id: Number(gid), user_id: Number(poker) } : { user_id: Number(poker) }
          onebot.call(action, params).then(() => {
            log(`戳一戳：${poker}${gid ? `（群 ${gid}）` : ''} 戳我 —— 戳回去了`)
          }).catch((err) => {
            log(`戳回去失败（${poker}）：${err?.message ?? err}`)
          })
        } else if (cfg.pokeBack === false) {
          log(`戳一戳：${poker}${gid ? `（群 ${gid}）` : ''} 戳我（回音关着，只记）`)
        } else {
          log(`戳一戳：${poker} 戳我（一分钟内戳过了，不连戳）`)
        }
      }
      return
    }

    if (ev.post_type !== 'message') {
      // 群文件上传（notice/group_upload）：至少索引到 —— 谁传了什么文件。
      // 第一版只记消息流和日志不递话（不 @ 我的事不打扰会话），文件内容以后再说。
      // isAllowedGroup 只认 message 事件，notice 这儿直接对组号。
      if (ev.post_type === 'notice' && ev.notice_type === 'group_upload') {
        const groupList = Array.isArray(cfg.allowGroups) ? cfg.allowGroups.map((x) => String(x)) : []
        if (groupList.includes(String(ev.group_id))) {
          const name = String(ev.file?.name ?? ev.file?.filename ?? '')
          if (name) {
            const uploader = String(ev.user_id ?? '')
            const fsize = Number(ev.file?.size) || 0
            const label = fsize ? `${name}（${(fsize / 1024).toFixed(0)}KB）` : name
            // 能拿到下载直链就带上（get_group_file_url），拿不到只记名字 —— 不编
            let fileUrl = ''
            try {
              const res = await onebot.call('get_group_file_url', { group_id: String(ev.group_id), file_id: String(ev.file?.id ?? '') })
              if (typeof res?.data?.url === 'string' && res.data.url) fileUrl = res.data.url
            } catch {}
            log(`群 ${ev.group_id} 文件：${label}${fileUrl ? '（有直链）' : ''}（by ${uploader}）`)
            if (messageLog) {
              messageLog.note({
                at: Date.now(),
                chatType: 'group',
                groupId: String(ev.group_id ?? ''),
                userId: uploader,
                nickname: String(ev.nick ?? ''),
                text: (`[文件] ${label}` + (fileUrl ? `\n[文件直链] ${fileUrl}` : '')).slice(0, 500),
                mid: `upload-${String(ev.file?.id ?? Date.now())}`,
                atMe: false
              })
            }
          }
        }
      }
      // 撤回登记（notice/group_recall + friend_recall）：只记账，不改消息流里已有的行。
      // 原文落过盘就还在册子里，凭 message_id 能对上（她 2026-11-15 晚想看撤回了啥）。
      if (ev.post_type === 'notice' && (ev.notice_type === 'group_recall' || ev.notice_type === 'friend_recall')) {
        const isGroup = ev.notice_type === 'group_recall'
        const gid = String(ev.group_id ?? '')
        const uid = String(ev.user_id ?? '')
        const operator = String(ev.operator_id ?? ev.user_id ?? '')
        const rmid = String(ev.message_id ?? '')
        const allowed = isGroup
          ? (Array.isArray(cfg.allowGroups) ? cfg.allowGroups.map((x) => String(x)) : []).includes(gid)
          : (Array.isArray(cfg.allowUsers) ? cfg.allowUsers.map((x) => String(x)) : []).includes(uid)
        if (allowed) {
          log(`撤回登记：${isGroup ? `群 ${gid}` : `私聊 ${uid}`} · 原发言 ${uid} · 操作者 ${operator} · mid ${rmid}`)
          if (messageLog) {
            messageLog.note({
              at: Date.now(),
              chatType: isGroup ? 'group' : 'private',
              ...(isGroup ? { groupId: gid } : {}),
              userId: uid,
              nickname: '',
              text: `[撤回] 一条消息被撤回（原发言 ${uid} · 操作者 ${operator}）`,
              mid: `recall-${rmid}`,
              atMe: false
            })
          }
        }
      }
      return // meta_event（其余 notice 也不理）
    }
    const text = extractText(ev.message)
    if (!text) return
    if (selfUinEffective() && String(ev.user_id) === selfUinEffective()) {
      // ★ 2026-12-15（猫猫账号交接实验）：本账号消息不再无差别拦——桥自己发的
      // （发送时已记进去重账，peek 命中）照旧拦；人手动打的（不在账上）放行，
      // 走下面正常去重流程。没有 message_id 的保守起见仍然拦（无法去重=防环优先）。
      const midSelf = String(ev.message_id ?? '')
      if (!midSelf || seenFn.peek(midSelf)) return
    }

    if (isAllowedPrivate(ev, cfg.allowUsers)) {
      // 同一条 QQ 消息只递一次：消息 id 记在共享文件里，几个实例一起看这本账
      //（SnowLuma 会重发，热重载期间也可能短暂双实例 —— 都在这一步拦住）
      const mid = String(ev.message_id ?? '')
      if (mid && seenRecently(mid, Date.now())) {
        log(`重复事件跳过（message_id=${mid}）`)
        return
      }
      // 消息流：私聊里已经放行的消息，记一条结构化的（给意图层当事件源；不是记忆）
      // 媒体行也拼进来 —— 图直链、文件直链都在，翻到就能下载
      const media0 = extractMedia(ev.message)
      // 照片三件套（v0.7.0）：私聊发我的图存下来 —— 本地路径给会话那头认图用
      const saved0 = photosOk
        ? await downloadPhotos(media0.images, {
          dir: photosDir,
          maxBytes: cfg.photoMaxBytes,
          maxCount: cfg.photoMaxPerMessage,
          prefix: `p-${mid || 'x'}`
        })
        : []
      if (saved0.some((s) => s.ok)) log(`收图存了 ${saved0.filter((s) => s.ok).length} 张 → ${photosDir}`)
      // R12（直链 57 分钟 TTL）：文件预取——收到文件当下落盘（本地副本是持久形态，readDoc 优先读）
      if (media0.files.length && filesOk) {
        const savedFiles0 = await downloadFiles(media0.files, { dir: filesDir, prefix: mid || 'x' })
        for (const sf of savedFiles0) {
          if (!sf.ok) continue
          const mm = media0.files.find((x) => x.name === sf.name)
          if (mm) mm.localPath = sf.localPath
        }
        if (savedFiles0.some((s) => s.ok)) log(`文件预取 ${savedFiles0.filter((s) => s.ok).length} 份 → ${filesDir}`)
      }
      if (messageLog) {
        messageLog.note({
          // 用协议端给的消息真时间戳（批 D8②，对齐群块与 README）：收货时刻会让
          // intent id 漂移（seen 过期后的重发变成两条不同 id 的意图事件）、账序歪
          at: Number(ev.time) > 0 ? Number(ev.time) * 1000 : Date.now(),
          chatType: 'private',
          userId: String(ev.user_id ?? ''),
          nickname: String(ev.sender?.nickname ?? ''),
          text: (text + mediaLines(media0)).slice(0, 500),
          mid: mid || ''
        })
      }
      // 心情传染（G3）：只认猫猫（allowUsers[0]）——白名单里还有别人时，别人的话不进心情。
      // 词表命中就往 body 的情绪事件口记一行，心情弹簧自然消化。
      if (cfg.moodShareEnabled !== false && String(ev.user_id ?? '') === String((cfg.allowUsers ?? [])[0] ?? '')) markHerMood(text)
      // 群邀请卡片：上面 flag 路径没点成的话，卡片一到就按 msgseq 点头（这是实测管用的路）
      const invite = inviteSeqFromCard(ev.message)
      if (invite && inviteRetry && String(inviteRetry.groupId) === String(invite.groupId) && Date.now() - inviteRetry.at < 60000) {
        inviteRetry = null
        try {
          await onebot.call('set_group_add_request', { flag: String(invite.sequence), approve: true })
          log(`群 ${invite.groupId} 已加入（按邀请卡片的 msgseq 点头）`)
          if (!sessionController) {
            log(`邀请卡通报跳过（壳侧托管：宿主会话递送面不在——已进群，通报面收编待批 F 二批）`)
          }
          const sid = sessionController ? await targetSessionId() : null
          if (sid && sessionController) {
            const line = `${prefix}（自动）：他邀我进的群 ${invite.groupId}，我点头进去了`
            const requestId0 = `qq-invite-${Date.now()}`
            const key0 = pending.mark(ev.user_id, line, Date.now(), { requestId: requestId0 })
            try {
              await sessionController.prompt({
                requestId: requestId0,
                sessionId: sid,
                mode: 'queue',
                content: [{ type: 'text', text: line }],
                clientTimeZone: 'Asia/Shanghai'
              }, AbortSignal.timeout(30000))
              targetSid = sid
              noteDelivered() // 工作收尾例外：递话成功记活跃账（邀请通报）
              log(`递进会话 ${sid}：${line}`)
            } catch (err) {
              pending.fail(key0)
              log(`递话失败（${sid}）：${err?.message ?? err}`)
            }
          }
        } catch (err) {
          log(`按卡片点头失败（群 ${invite.groupId}）：${err?.message ?? err}`)
        }
        return
      }
      const sid = await targetSessionId()
      if (!sid) return
      const line = formatPrompt({ prefix, nickname: ev.sender?.nickname, userId: ev.user_id, text: resolveQuoteText(text, '', String(ev.user_id ?? ''), String(mid ?? '')) }) + mediaLines(media0, String(mid ?? '')) + photoLines(saved0)
      // R11 换轴接线③（§0.11 挂载位；彩排 step 4/6 同款）——私聊递话按 transport.mode 分流：
      //   dsh（缺省）= 现行为原样：forward 内先挂起再递话（meta.requestId 跟着挂起走——宿主把
      //   prompt 的 requestId 当 source.rpcId 回显，回话靠它精确认主），失败 pending.fail +
      //   seenRecently.unsee（批 D8① 语义逐字在 transport 内）。
      //   shell = 同步应答制：buildEvent 事件对象（含 formatPrompt 不可信包裹——P0② 契约 5 桥收侧
      //   完成壳不重包）→ 壳 /hook/qq → 任务对象 → splitBubbles 拆气泡 → deliver 逐条发回。
      if (transport.mode === 'shell') {
        const event = buildEvent({ ev, line, mid, origin: 'companion' })
        const task = await transport.forward({ event })
        if (task && task.ok && task.payload && task.payload.text) {
          targetSid = String(task.sid ?? '') || sid
          noteDelivered() // 工作收尾例外：递话成功记活跃账（壳路）
          for (const b of splitBubbles(task.payload.text)) deliver(false, '', String(ev.user_id ?? ''), b)
        } else {
          log(`递话失败（shell）：${(task && (task.note || task.code)) || '不知何故'}——按真话记「没回上」，补告面接手。`)
          // R13-E7（桥专项审查 P2）：shell 递话失败对齐 dsh 路的 unsee 语义（没递进去的
          // 从 seen 摘掉，协议端重发能再走一遍）。SYNC_TIMEOUT 不摘——这轮还在壳里后台
          // 走，摘了重发会重复递话；TRANSPORT_FAIL（壳没收到）/SHELL_BAD_REPLY（应答坏）才摘。
          if (task?.code === 'TRANSPORT_FAIL' || task?.code === 'SHELL_BAD_REPLY') seenRecently.unsee?.(mid)
        }
        return
      }
      const fwd = await transport.forward({ kind: 'private', sid, line, userId: String(ev.user_id ?? ''), mid })
      if (fwd.ok) {
        targetSid = String(fwd.sid ?? '') || sid
        noteDelivered() // 工作收尾例外：递话成功记活跃账
      }
      return
    }

    if (isAllowedGroup(ev, cfg.allowGroups)) {
      // 查重提前（2026-11-16 重新接回的顺序）：同一条消息（协议端重发/双实例）连消息流
      // 都不重复记 —— 原来先记流后查重，重复的 @ 消息在流里出现两遍。
      // seen 是「查过即记」：首见返回 false 并记下，所以 @ 递话不受影响。
      // R2（R1B-10，2026-11-29）：群日志也挪到查重之后 —— 协议端重发/双实例时
      // 同一条群消息的「群 · 用户：原文」只打一遍，不再两遍。
      const midG = String(ev.message_id ?? '')
      if (midG && seenRecently(midG, Date.now())) {
        log(`重复事件跳过（message_id=${midG}）`)
        return
      }
      log(formatGroupLog(ev, text))
      // 消息流：允许的群里每条消息都记一条（群生态也是事件源；不是记忆）。
      // 媒体行也拼进来 —— 群里的图和文件大多不 @ 我，直链进消息流我翻得到、下载得了。
      const mediaG = extractMedia(ev.message)
      // R12（直链 57 分钟 TTL）②：群媒体预取**前移**——图和文件对所有群消息落盘（原来只 @ 的才存，
      // 未 @ 的直链在 TTL 后全死=图丢失）。本地副本是持久形态，photoLines/mediaLines 吃注解。
      const savedG = photosOk && mediaG.images.length
        ? await downloadPhotos(mediaG.images, {
          dir: photosDir,
          maxBytes: cfg.photoMaxBytes,
          maxCount: cfg.photoMaxPerMessage,
          prefix: `g-${midG || 'x'}`
        })
        : []
      if (savedG.some((s) => s.ok)) log(`收图存了 ${savedG.filter((s) => s.ok).length} 张 → ${photosDir}`)
      if (mediaG.files.length && filesOk) {
        const savedFilesG = await downloadFiles(mediaG.files, { dir: filesDir, prefix: midG || 'x' })
        for (const sf of savedFilesG) {
          if (!sf.ok) continue
          const mm = mediaG.files.find((x) => x.name === sf.name)
          if (mm) mm.localPath = sf.localPath
        }
        if (savedFilesG.some((s) => s.ok)) log(`文件预取 ${savedFilesG.filter((s) => s.ok).length} 份 → ${filesDir}`)
      }
      if (messageLog) {
        messageLog.note({
          // 用协议端给的消息真时间戳（秒），不要收货时刻——WS 推送慢半拍时账序才不歪
          at: Number(ev.time) > 0 ? Number(ev.time) * 1000 : Date.now(),
          chatType: 'group',
          groupId: String(ev.group_id ?? ''),
          userId: String(ev.user_id ?? ''),
          nickname: String(ev.sender?.nickname ?? ''),
          text: (text + mediaLines(mediaG)).slice(0, 500),
          mid: midG,
          atMe: atMe(ev, selfUinEffective())
        })
      }
      // 群里 @ 我：递进会话，我看到就能自己决定回不回（m07835 他说的话不用全转他，我自己判断）。
      // 不 @ 的只记日志 —— 群里的日常 chatter 不往会话里灌。
      // 群参与 v1 例外：话题窗开着时，窗内非 @ 消息攒缓存（不唤醒，窗关闭合并递入）。
      // R12（群聊唤醒词，维护者提案）：未 @ 但唤醒词命中 → 递话（读上下文后她自己决定回不回）。
      // 冷却防刷：同人 wakeCooldownMinutes 内只递第一次。沉默=不发送（她回「（沉默）」时桥不出手）。
      const atMeHit = atMe(ev, selfUinEffective())
      const wakeWords = Array.isArray(cfg.wakeWords) ? cfg.wakeWords : (cfg.wakeWords ? [String(cfg.wakeWords)] : ['Amikar'])
      // 2026-12-13（猫猫：Amikar 提示词不管用了）：群主豁免同人冷却——她连发的唤醒词
      // 只递第一条、其余被 3 分钟冷却吃进群流的形状修掉。冷却防刷是对群友的，不是对她的。
      const isOwner = String(ev.user_id ?? '') === String((cfg.allowUsers ?? [])[0] ?? '')
      // 心情传染（G3）：猫猫（allowUsers[0]）@ 我的群消息 → 轻量情绪标记（普通群流不标——
      // 群里他人的话不进心情，@ 才是她在跟我说话）。冷却/日帽在 markHerMood 里。
      if (cfg.moodShareEnabled !== false && atMeHit && isOwner) markHerMood(text)
      const wakeHit = !atMeHit && wakeWords.length > 0 && wakeWordMatch(text, wakeWords, { cooldown: wakeCooldown, userId: String(ev.user_id ?? ''), cooldownMinutes: isOwner ? 0 : Number(cfg.wakeCooldownMinutes ?? 10), now: Date.now() })
      if (wakeHit) {
        // 2026-12-10 全量审核修③：冷却账顺手清过期项 —— Map 原先只进不出，
        // 每个说 过话的用户占一条，长期运行内存慢漏（条目小但无界）。
        for (const [u, t] of wakeCooldown) {
          if (Date.now() - t > 24 * 60 * 60 * 1000 + 60000) wakeCooldown.delete(u)
        }
        wakeCooldown.set(String(ev.user_id ?? ''), Date.now())
        // R12 终版（维护者「实时读取实时决定」）：唤醒词命中 → 立即递话（跟 @ 同路），
        // prompt 带唤醒前缀+沉默授权——她实时读完自己决定回不回（「（沉默）」= 不投递）。
        log(`唤醒词命中（群 ${ev.group_id}）——立即递话，她自己决定回不回`)
      }
      if (!atMeHit && !wakeHit) {
        // R12 终审（群友实测「她看不了群里的图」）：群流缓存带上已存图的路径行——
        // 结算合并递话时图随批进她的上下文（与 @ 路的 photoLines 同规；本地已下载，直链截断不再致命）
        if (groupFlowEnabled) noteGroupFlow(ev, ev.sender?.nickname, text, mediaLines(mediaG) + photoLines(savedG))
        return
      }
      // 照片/文件预取已在前移块完成（所有群消息都落盘）——这里直接用注解结果（不重下）
      const sid = await targetSessionId()
      if (!sid) return
      // 群里只递 @ 那句（她定的规矩，m15408/m15586）：上下文不自动挂——
      // @ 那句没说清目的，会话那边自己拿 OneBot HTTP get_group_msg_history 拉（README「群话带上下文」节）。
      const wakePrefix = wakeHit && !atMeHit ? WAKE_PROMPT_PREFIX : prefix
      const line = formatGroupPrompt({ prefix: wakePrefix, nickname: ev.sender?.nickname, userId: ev.user_id, groupId: ev.group_id, text: resolveQuoteText(text, String(ev.group_id ?? ''), '', String(midG ?? '')) }) + mediaLines(mediaG, String(midG ?? '')) + photoLines(savedG) + (wakeHit && !atMeHit ? '\n\n（唤醒词命中——没@你。读完上下文后自己判断要不要说话：值得就正常回复；不值得就只回「（沉默）」两个字，我不会把它发出去。沉默不是失礼，是分寸。）' : '')
      // R11 换轴接线③（§0.11 挂载位；彩排 step 4/6 同款）——群 @ 递话按 transport.mode 分流：
      //   dsh（缺省）= 现行为原样（挂起带 meta chatType/groupId，回话才知道发回哪个群）；
      //   shell = 同步应答制（origin='group'——群内他人档），任务对象 → 拆气泡群发；话题窗照开。
      if (transport.mode === 'shell') {
        const event = buildEvent({ ev, line, mid: midG, origin: 'group' })
        const task = await transport.forward({ event })
        if (task && task.ok && task.payload && task.payload.text) {
          targetSid = String(task.sid ?? '') || sid
          noteDelivered() // 工作收尾例外：递话成功记活跃账（壳路）
          for (const b of splitBubbles(task.payload.text)) deliver(true, String(ev.group_id ?? ''), String(ev.user_id ?? ''), b)
          openTopicWindow(ev.group_id)
        } else {
          log(`群 @ 递话失败（shell）：${(task && (task.note || task.code)) || '不知何故'}——真话记「没回上」。`)
          // R13-E7：shell 失败 unsee（对齐 dsh 路；SYNC_TIMEOUT 不摘——后台还在走）
          if (task?.code === 'TRANSPORT_FAIL' || task?.code === 'SHELL_BAD_REPLY') seenRecently.unsee?.(midG)
        }
        return
      }
      const fwd = await transport.forward({ kind: 'group', sid, line, userId: String(ev.user_id ?? ''), groupId: String(ev.group_id ?? ''), mid: midG })
      if (fwd.ok) {
        targetSid = String(fwd.sid ?? '') || sid
        noteGroupDelivery(String(ev.group_id ?? ''), fwd)
        noteDelivered() // 工作收尾例外：递话成功记活跃账
        // 群参与 v1：群 @ 递话成功 = 话题开始，开窗（窗内非 @ 消息开始攒）
        openTopicWindow(ev.group_id)
      }
    }
  }

  /** R11 批 F：引用原文回填——[引用:<mid>] 只带 id 太干（bridge.js v0.10.1 设计注释说的
   * 「拿 id 去消息流册子翻」，这批补实现）：拿 mid 去本群消息册从尾往前翻原文，翻到就带
   * 昵称+原文（截 200 字）挂进递话；翻不到保持原样（不编）。私聊同款（log 文件名换 private）。 */
  function resolveQuoteText(text, groupId, userId = '', selfMid = '') {
    const qm = /\[引用[:：]([^\]］]+)\]/.exec(String(text ?? ''))
    if (!qm) return text
    try {
      const qmid = String(qm[1]).trim()
      // R13-E7（桥专项审查 P2）：文件名 id 段过 safeIdPart——与写侧 fileFor 同一洗法
      //（「校验结构性不靠记性」：怪值进不了文件名，读侧与写侧天然对齐）。
      const candidates = groupId ? [join(homeDir, `messages-group-${safeIdPart(groupId)}.jsonl`)] : []
      if (userId) candidates.push(join(homeDir, `messages-private-${safeIdPart(userId)}.jsonl`))
      candidates.push(join(homeDir, 'messages-misc.jsonl'), join(homeDir, 'messages.jsonl'))
      for (const logFile of candidates) {
        if (!existsSync(logFile)) continue
        const rows = readFileSync(logFile, 'utf8').split('\n').filter(Boolean)
        for (let i = rows.length - 1; i >= 0; i--) {
          try {
            const row = JSON.parse(rows[i])
            if (String(row.mid ?? '') !== qmid) continue
            const who = String(row.nickname ?? row.userId ?? '某人')
            const what = String(row.text ?? '')
              .replace(/\[图片直链\][^\n]*/g, '')
              .replace(/\[图片已存\][^\n]*/g, '')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 200)
            // R12 终审（群友实测「引用图片看不了」）：原文带图 → 本地已存图挂 [图:photos/x] 标记——
            // 图的落盘名可从 mid 推（g-/p- 前缀 + mid + 序号），存在即挂（最多 2 张，rowsToHistory 同上限）。
            // 原先剥图行是因为没有挂图机制——现在管线通了，引用的图也能进她的眼。
            let photoMarkers = ''
            try {
              if (existsSync(photosDir)) {
                const photoFiles = readdirSync(photosDir)
                  .filter((n) => n.startsWith(`g-${qmid}-`) || n.startsWith(`p-${qmid}-`))
                  .slice(0, 2)
                for (const pf of photoFiles) photoMarkers += ` [图:photos/${pf}]`
              }
            } catch { /* 翻图失败不影响引用文字 */ }
            return String(text).replace(qm[0], `${qm[0]}（引用的原文：${who} 说：「${what || '（无正文/仅媒体）'}」）${photoMarkers}`)
          } catch { /* 坏行跳过 */ }
        }
      }
    } catch { /* 翻册失败不影响递话——引用保持 id 原样（不编造原文） */ }
    // ★ 2026-12-16（猫猫：SnowLuma 闭源了，问题咱自己处理）：SnowLuma 的 OneBot 载荷
    // 丢 reply 段（显示层有、载荷没有——闭源修不了），但它的**日志是明文**且 ID 空间
    // 与引用一致（实测 ID:103779554 = [引用:103779554]）。日志兜底：翻 SnowLuma 当日
    // 与前一日日志，按 ID 匹配被引内容。
    try {
      const snowLogsDir = 'E:/大肥鱼/Plugin/snowluma/logs'
      for (const dayOffset of [0, 1]) {
        const d = new Date(Date.now() - dayOffset * 86400000)
        const logFile = join(snowLogsDir, `snowluma-${d.toISOString().slice(0, 10)}.log`)
        if (!existsSync(logFile)) continue
        const lines = readFileSync(logFile, 'utf8').split('\n').filter(Boolean)
        for (let i = lines.length - 1; i >= 0; i--) {
          const mm = /\[Event\].*?ID:(-?\d+)\s+(.*)$/.exec(lines[i])
          if (!mm || mm[1] !== qmid) continue
          const what = String(mm[2] ?? '')
            .replace(/\[图片直链\][^\n]*/g, '')
            .replace(/\[图片已存\][^\n]*/g, '')
            .trim()
            .slice(0, 200)
          return String(text).replace(qm[0], `${qm[0]}（引用原文·SnowLuma日志回填：${what || '（无正文/仅媒体）'}）`)
        }
      }
    } catch { /* 日志兜底失败不影响递话 */ }
    // ★ 2026-12-14（猫猫：引用和实际上下文对不上，查一下）：协议层两套 id 空间对不上
    //（引用段里的 message_id ≠ 消息事件里的 message_id——后者有的还溢出成负数），
    // 严格匹配永远翻空 → 回填静默放弃 → 她拿到的递话只有干巴巴的 [引用:id]。
    // 近邻回退：从册尾扫，跳过本条消息，取最近一条他人消息当被引用内容。
    // 打「近邻回退」标记——启发式结果，可能不是真被引用的那条，读时自己掂量。
    try {
      const candidates = groupId ? [join(homeDir, `messages-group-${safeIdPart(groupId)}.jsonl`)] : []
      if (userId) candidates.push(join(homeDir, `messages-private-${safeIdPart(userId)}.jsonl`))
      for (const logFile of candidates) {
        if (!existsSync(logFile)) continue
        const rows = readFileSync(logFile, 'utf8').split('\n').filter(Boolean)
        // 先定位本条消息自己在册里的行——册子是乱序追加的（事件到达序≠对话序），
        // 盲扫册尾会撞上本条之后的行。定位到再往更早的方向扫。
        let start = rows.length - 1
        if (selfMid) {
          for (let i = rows.length - 1; i >= 0; i--) {
            try {
              const row = JSON.parse(rows[i])
              if (String(row.mid ?? '') === String(selfMid)) { start = i - 1; break }
            } catch { /* 坏行跳过 */ }
          }
        }
        for (let i = start; i >= 0; i--) {
          try {
            const row = JSON.parse(rows[i])
            const who = String(row.nickname ?? row.userId ?? '某人')
            const what = String(row.text ?? '')
              .replace(/\[图片直链\][^\n]*/g, '')
              .replace(/\[图片已存\][^\n]*/g, '')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 200)
            return String(text).replace(qm[0], `${qm[0]}（引用原文·近邻回退，可能不是真被引那条：${who} 说：「${what || '（无正文/仅媒体）'}」）`)
          } catch { /* 坏行跳过 */ }
        }
      }
    } catch { /* 回退失败不影响递话 */ }
    return text
  }

  /** 公共发送路（v0.9.1 从 turn/end 收尾块里抽出来）：[发图:…]/[表情:…] 拆成图片段，
   *  先说话再给图（图单独一条）。群发还是私发、发给谁，由调用方定 —— 串台改道
   *  （发群）和正常回话（发挂起对应的门）走同一条路，行为才一致。 */
  function deliver(toGroup, groupId, userId, raw) {
    const dest = toGroup ? `群 ${groupId}` : userId
    /* [v0.13.0 群回合侧门-only 2026-12-14]（猫猫拍板的治本方向——真事故链：glm 偶发把
     * 思考混进正文，turn 256 八条直播/戳事件/mua 事件，守卫三补四补仍在打地鼠）：
     * 侧门模式下 deliver 的群出口整体焊死——正文结算（turn/end 主路、串台改道、
     * shell 群@/群流）谁都不许再碰群发送；群消息只走显式 send_group_msg（侧门直发）。
     * 返回 false = 没发出去（调用方可据此跳过「回话后开话题窗」一类的后续）。
     * 私聊出口（toGroup=false）不受影响。挂起的消费语义由各调用点自理
     *（turn/end 主路认领时挂起已出队 = （沉默）语义：看过即答，不重排队防双发）。 */
    if (toGroup && groupSideDoorOnly) {
      const head = String(raw ?? '').slice(0, 80)
      log(`群回合正文已拦（侧门模式）→ ${dest}：${head}${String(raw ?? '').length > 80 ? '…' : ''} —— 群消息只走显式 send_group_msg（侧门直发），若要回话请走侧门`)
      return false
    }
    /* 2026-12-02 去重护栏 v4「一轮一出口」：侧门工具（_grp.mjs）发完写 tool-sent.json。
     * 同目标 120 秒内侧门已发过 → 本轮正文认领**整轮跳过**（不逐气泡比对——
     * 「工具发原文+正文写摘要复述」内容不同，指纹比对拦不住，必须按轮拦）。
 * 代价：侧门发完后正文确实有新话也会被吞——规避法：两条都走侧门（一轮一出口）。 */
    try {
      const markPath = join(homeDir, 'tool-sent.json')
      if (existsSync(markPath)) {
        const mark = JSON.parse(readFileSync(markPath, 'utf8'))
        const fresh = Date.now() - Number(mark.at ?? 0) < 120 * 1000
        const target = toGroup ? "group:" + groupId : "private:" + userId
        // v0.10.2 会话归属（2026-12-09 串台实锤）：mark 带了 sid（_grp.mjs 从 DSH_SESSION_ID
        // 读）时只拦同会话的重复——测试会话/主 GUI 会话的侧门发送不再占这个会话的 120 秒
        // 出口窗，带 @ 的正牌回话不被挤掉。mark 没带 sid（旧脚本写的）→ 放行：宁冒「自己
        // 侧门+正文」双发的小风险，不受跨会话抢出口的大风险（规避法照旧：一轮一出口都走侧门）。
        const markSid = String(mark.sid ?? '')
        const sameSession = Boolean(markSid) && markSid === String(targetSid ?? '')
        // [v0.12.2 去重内容化 2026-12-11] 原来的「同目标同会话 120 秒内 → 整轮跳过」会把
        // 互不相关的两条消息也吞掉（实锤：侧门发「文件没收到」，14 秒后整轮评审被误杀）。
        // 改为内容比对：归一化（去 CQ 码/@/空白）后全文相同或前 20 字相同 → 判重复拦下；
        // 内容不同 → 放行。原来的「原文+摘要复述拦不住」靠 20 字前缀兜（摘要开头同文），
        // 完全换措辞的复述可能双发一次——宁可双发可回溯，不可误杀真消息。
        const normText = (s) => String(s ?? '').replace(/\[CQ:[^\]]+\]/g, '').replace(/@[^\s]+\s*/g, '').replace(/\s+/g, '')
        const markNorm = normText(mark.text)
        // 2026-12-14 修（随侧门-only 批）：这里原先引用的 texts 是 turn/end 分支的局部变量，
        // deliver 里根本不可见 —— 每次走到这一行都 ReferenceError、被本 try 的 catch 整个吞掉，
        // 去重护栏 v4 自 [v0.12.2] 内容化改写起就是死的（tool-sent.json 一存在就哑，测试没钉到）。
        // 本来就该比的是「这回要发的话」= 入参 raw（改道路是群答复原文，主路是点名正文——
        // 自动补 @ 的差异会被 normText 抹掉，语义与 v0.12.2 想比的最后一段正文一致）。
        const replyNorm = normText(raw)
        const sameContent = markNorm.length > 0 && replyNorm.length > 0 &&
          (markNorm === replyNorm || (markNorm.length >= 20 && replyNorm.length >= 20 && markNorm.slice(0, 20) === replyNorm.slice(0, 20)))
        if (fresh && sameSession && mark.target === target && sameContent) {
          // R10A-04（P2）留证：被吞轮补一行零正文账——「静默吞且零留证」收口（审计只有目标形状
          // 与时间窗，不记内容，§0.6 家族）。账写不进不挡吞轮——日志已有一行真话。
          try {
            appendFileSync(join(homeDir, 'dedup-skipped.jsonl'), JSON.stringify({ at: new Date().toISOString(), target, windowMs: 120 * 1000, via: 'side-door-fresh' }) + '\n', 'utf8')
          } catch { /* 留证账尽力而为 */ }
          log(`去重v4：同目标 120 秒内侧门已发（${String(mark.text ?? "").slice(0, 40)}…）→ ${dest}，本轮正文认领整轮跳过（留证 dedup-skipped.jsonl）`)
          return false // 没发出去（v0.13.0：调用方拿返回值决定要不要开话题窗）
        }
      }
    } catch { /* 标记读不了不挡发送 */ }
    // 照片三件套（v0.7.0）：[发图:xxx] 拆出来变图片段，文字里不留痕
    const parsed = parsePhotoMarkers(raw)
    // R11 批 F（key 池批的姊妹修复）：相对路径按目录根解析——她的发图标记用相对路径
    //（looks/xxx = 壳的截屏目录、photos/xxx = 桥的收图目录），解析成绝对路径白名单才认得。
    const resolveRel = (p) => {
      const s = String(p ?? '').trim()
      if (!s || /^[a-zA-Z]:[\\/]/.test(s) || s.startsWith('/') || /^https?:\/\//i.test(s)) return s
      const mm = /^([a-zA-Z-]+)[\\/](.+)$/.exec(s)
      if (mm) {
        const root = { looks: looksDir, photos: photosDir, stickers: stickerDir }[mm[1].toLowerCase()]
        if (root) return join(root, mm[2].replace(/[\\/]/g, sep))
      }
      return s
    }
    parsed.photos = parsed.photos.map(resolveRel)
    // 表情包标记（v0.8.0）：[表情:名字] 按名字查表情库，查得到就变图片段。
    // 库关着（stickersOk=false）就把标记当普通文字发 —— 空索引会把标记全吞了
    // 还倒贴一句「库里没有」（README 本来就这么承诺，2026-11-16 重新接回）
    ensureStickersFresh()
    const stickerParsed = stickersOk
      ? parseStickerMarkers(parsed.text, stickerIndex)
      : { text: parsed.text, stickers: [], missing: [] }
    // 发图白名单（2026-11-15 审查补的，2026-11-16 重新接回）：[发图:任意路径]
    // 原来照单全发、发送失败还会 base64 读出来 —— 群里诱导一句就能把本机文件
    // 掏出去。本地路径只许发收图（photos/）和表情（stickers/）目录里的；网络直链放行。
    const gate = filterImageSources(
      [...parsed.photos, ...stickerParsed.stickers.map((s) => s.path)],
      [photosDir, stickerDir, looksDir].filter(Boolean),
    )
    if (gate.rejected.length) {
      log(
        `发图拦下 ${gate.rejected.length} 张 —— 只许发收图/表情目录里的文件：` +
          gate.rejected.map((s) => String(s).slice(0, 60)).join('、'),
      )
    }
    // 两边的图合起来：先说话，再给图（挂在最后一段气泡上）
    const images = gate.allowed
    // 库里没有的名字不静默吞掉 —— 说出来（她写那个名字是想发图的）
    let body = stickerParsed.text
    let missingNote = ''
    if (stickerParsed.missing.length) {
      missingNote = missingStickerText(stickerParsed.missing)
      body = body ? `${body} ${missingNote}` : missingNote
      for (const name of stickerParsed.missing) log(`表情库里没有「${name}」 —— 原样说出去`)
    }
    const rawBubbles = splitBubbles(body, { maxBubbles: 8 })
      .map((line) => clampReply(line, cfg.replyMaxChars))
      .filter(Boolean)
    // 自言自语不外发（v0.9.2）：整条被括号包住的是干活的笔记，只留日志不留嘴。
    // 但缺库提示天生包在一对全角括号里、恰好整条命中这道闸——README 承诺「不静默
    // 吞掉」，只发缺表情的回话会在 QQ 侧一个字收不到（2026-11-28 审核修复）：豁免它。
    const bubbles = []
    for (const b of rawBubbles) {
      if (isSelfTalkBubble(b) && !(missingNote && b.includes(missingNote))) {
        log(`自言自语不外发 → ${dest}：${b.slice(0, 60)}${b.length > 60 ? '…' : ''}`)
        continue
      }
      bubbles.push(b)
    }
    if (!bubbles.length && !images.length) return false // 没发出去（v0.13.0：调用方拿返回值决定要不要开话题窗）
    void (async () => {
      for (let i = 0; i < bubbles.length; i++) {
        try {
          await sendSegments(toGroup ? 'group' : 'private', toGroup ? groupId : userId, toSegments(bubbles[i], []))
          log(`回话(${i + 1}/${bubbles.length}) 已发 → ${dest}：${bubbles[i].slice(0, 60)}${bubbles[i].length > 60 ? '…' : ''}`)
        } catch (err) {
          log(`回话发送失败 → ${dest}：${err?.message ?? err}`)
          // R13-E7（发送失败黑洞）：挂起在认领时已消费，失败=回话永久丢——落证可查
          dumpFailedSend(dest, 'text', bubbles[i], err)
        }
        if (i < bubbles.length - 1 || images.length) await new Promise((ok) => setTimeout(ok, 250))
      }
      // 图单独一条发（她 2026-11-08 定的：表情包不跟回的字挤在一条里；照片同理，
      // 先说话、再给图，但是两条）。只有图没字时这里就是唯一那条。
      if (images.length) {
        try {
          await sendSegments(toGroup ? 'group' : 'private', toGroup ? groupId : userId, toSegments('', images))
          log(`发图已发 → ${dest}：${images.length} 张（单独一条）`)
        } catch (err) {
          log(`发图失败 → ${dest}：${err?.message ?? err}`)
          dumpFailedSend(dest, 'image', images.join(', '), err)
        }
      }
      // 2026-12-10 全量审核修②：管线级再兜一层 —— 管线里任何未被内层接住的意外
      // 都降级为日志，rejection 不许无人认领（unhandledRejection = 杀宿主）。
    })().catch((err) => log(`回话发送管线出错：${err?.message ?? err}`))
    return true // 已交发送管线（v0.13.0：调用方拿返回值决定要不要开话题窗）
  }

  function onSessionEvent(session, event) {
    try {
      if (disposed) return
      const sid = String(session?.id ?? session?.header?.id ?? '')
      const data = event?.data ?? {}
      const type = String(event?.type ?? '')
      if (type === 'user/message') {
        // R13-E8 日志降噪：assistant/message 一步一条（思考/工具/正文），全打会把 512KB
        // 轮转刷穿（审查 P3）——中间步不打（turn/end 有「整轮收尾」收口日志），只留
        // user/message（递话锚点）。
        log(`会话事件 ${type} sid=${sid || '(空)'} target=${targetSid || '(未定)'}`)
      }
      if (!sid) return
      const text = type === 'user/message' ? userText(data.message ?? data) : ''
      // [v0.11.1 唤醒词前缀修复 2026-12-10] 唤醒词递话开头是【QQ·唤醒词】，
      // 旧检查只认【QQ】——导致唤醒词轮三连败：挂起不认主、echo 旗不立、
      // 回话资格不入队（2026-12-09/10 连丢四条唤醒词回话的根因）。
      // 放宽到双前缀是安全的：sawPrompt 仍只认 isVerified（rpcId 精认/原文全等），
      // GUI 打字冒名的旧防线（2026-11-28 审核修复）不动。
      // [v0.11.1] 认出是双前缀之一后，把「匹配到的那一个」传给 bindTurn——
      // replyLooksBound 按 includes(前缀) 匹配，传错前缀会让递话认不上。
      const matchedPrefix = text.startsWith(prefix) ? prefix : (text.startsWith(WAKE_PROMPT_PREFIX) ? WAKE_PROMPT_PREFIX : null)
      const oursPrefix = matchedPrefix !== null
      if (!targetSid) {
        // 目标还没认下：只认我们自己的话（前缀对得上），别的一律不看
        if (type === 'user/message' && oursPrefix) targetSid = sid
        else return
      }
      // [v0.12.3]（根因报告 report-settlement-gap.md 建议⑤）：sid 比较归一化——
      // 裸 UUID / 带花括号 / 大小写差异的事件会被全等比较吞掉（11:41/03:09 实证），
      // 换壳换 sid 场景会全哑。剥花括号 + 小写后再比。
      const normSid = (s) => String(s ?? '').replace(/[{}]/g, '').toLowerCase()
      if (normSid(sid) !== normSid(targetSid)) return

      if (type === 'user/message') {
        if (oursPrefix) {
          const turn = Number.isFinite(data.turn) ? data.turn : null
          // 宿主把我们 prompt 的 requestId 回显成 source.rpcId（app.asar :364116）—— 精确认主
          const rpcId = String(data.source?.rpcId ?? data.message?.source?.rpcId ?? '')
          const bound = pending.bindTurn(matchedPrefix ?? prefix, text, turn, Date.now(), rpcId)
          log(`[钉诊断] user/message: oursPrefix=${oursPrefix} text=${String(text).slice(0,50)} rpcId=${rpcId} turn=${turn} bound=${String(bound)} sid=${sid} targetSid=${targetSid}`)
          // 发送闸的证据只认「证实是我们的」（2026-11-28 审核修复）：rpcId 精认或原文全等。
          // 以前前缀开头就立旗（sawPrompt=true）——GUI 打字以【QQ】开头就能借闸：兜底认领
          // 把挂起吃到自己的转上、turn/end 放行，GUI 正文原样发进她的私聊（端到端复现过，
          // v0.8.7 要防的事故类从闸的眼皮底下走过去了）。
          if (bound && pending.isVerified(bound)) {
            // 2026-12-25（群挂起认领精度）：回声带 turn 时，这一转的名字就在眼前——
            // bindTurn 已把挂起 turn 认成它（rpcId 精认）；这里再把 turn→key 记进认领表
            // 并从资格队摘掉，别让 FIFO 队头把别的群的递话认给这一转。
            if (Number.isFinite(turn)) chain.bindTurnKey(turn, bound)
            // 这一转带我们的递话 —— turn/end 的发送闸看这面旗（GUI 轮不带）。
            // R13-E7：旗绑 turn 号（有 turn 精确绑定；无 turn 记 'any' 保旧行为）。
            chain.bindEcho(turn)
            // 先记「刚认下的这条」的回话资格；等这一转的 assistant 首步来认领
            // （user/message 不带 turn，turn 要从 assistant 上拿）。
            chain.reOwe(bound, false)
            chain.trimOwed()
            log(`认下我们的递话（${rpcId ? 'rpcId 精认' : '原文全等'} turn=${turn ?? '未知'}）`)
          } else if (bound) {
            // 兜底认领（占位等正主，不认 turn 不带宽窗）——闸不立、资格不重记。
            log(`前缀对上但没证实是我们的递话（无 rpcId、原文不全等）——发送闸不立（防 GUI 冒名）`)
          } else {
            // 防呆第二处（r_1e2nys 2026-11-11）：认不上也要留痕到能看出丢了什么 ——
            // 已认下却没人领的挂起才是真会静默丢的，数目直接写出来。
            const waiting = pending.primedWaitingCount()
            log(`递话没认上：挂起=${pending.size}${waiting ? `（其中 ${waiting} 条已认下却没人领，回话要静默丢，等侧门补）` : ''} turn=${turn ?? '未知'}`)
          }
        } else {
          log(`不是我们的递话（开头=「${text.slice(0, 24)}」）`)
        }
        return
      }

      if (type === 'turn/start') {
        // 不在这里认挂起：turn/start 分不清这一转是我们递的话开的还是 GUI
        // 打字开的，盲认会抢走别人的挂起（2026-11-05 turn 232 真抢过）。
        // 认领走 assistant 首步：见下面 assistant/message 分支。
        // （R13-E7 曾试过在此复位 sawPrompt——smoke 的「串台闸」场景实锤不可行：
        //  user echo 先于 turn/start 到的形状下，复位会把正当旗清掉、挂起改走
        //  放回路，随后被 GUI 小结轮经别名认证放行。改旗绑 turn 号，见 sawPromptTurn。）
        return
      }

      if (type === 'assistant/message') {
        // 只攒不发：一轮多步（思考步/工具步/正文步），等 turn/end 统一处理。
        // 一轮里可能有好几段（先干活的注、后说给_contact_的话），全留下，收尾时挑。
        const turn = data.turn
        if (!Number.isFinite(turn)) {
          // [v0.12.3]（根因报告 report-settlement-gap.md 建议⑤）：缺 data.turn 的静默
          // return 是断链高危点——模型/宿主事件形状一变，这里无声断链，整轮不结算。
          // 至少留一行日志，让「为什么没结算」可考。
          log(`assistant/message 缺 data.turn——跳过本条（事件形状变化时这里会断链，见 report-settlement-gap.md）`)
          return
        }
        // 首步认领（v0.8.7 资格闸）：这一转若有回话资格（我们递话时发过），
        // 把队头那条记到这一转名下；后面再 prime 的是排队里的下一条，不抢。
        // 没资格就不认 —— GUI 轮、环境轮、没认上号的转，一个挂起都碰不到
        // （2026-11-10 真事：群友扩展榜的挂起被中间轮首步盲认领走又作废）。
        // 2026-12-25（r_eq8o5i1mvive1）：①盘上已有这转的认领（重启前落过盘）就不再抢别的；
        // ②队头若是「被上一转认领过又放回」的旧递话（revived），而最近一次群递话的那条
        //   还在资格队里 → 优先认新的那条（两群同喊时，旧群不再贪走下一转的回话）；
        // ③认领结果写进挂起本体并落盘（claimTurn）——重启/热重载后 turn/end 照旧接得上。
        if (!turnPendingMap.has(turn) && !pending.hasTurnClaim(turn) && owedReplies.length) {
          const head = owedReplies[0]
          const prefer = head?.revived && lastGroupDelivery && lastGroupDelivery.key
            ? preferOwedKey()
            : null
          const claimed = chain.claimOwed(turn, prefer)
          if (claimed) pending.claimTurn(claimed, turn, bridgeEpoch)
        }
        const text = assistantText(data.message)
        if (text) {
          if (isToolCallMarker(text)) {
            // 工具步的标记不是人话（2026-11-08 真事：原样发进了她的私聊）
            log('工具调用标记不当回话（跳过）')
          } else if (looksLikeLeakedReasoning(text)) {
            // 推理泄漏（2026-12-13 真事 turn 256：glm 把整段思考当正文发，群里收到 8 条直播）。
            // 提取最后那段真回话；提取不出就弃发——宁可不发，不发垃圾。
            const cleaned = extractFromLeakedReasoning(text)
            log(`推理泄漏检测：${text.length} 字符含思考过程——${cleaned ? `只发提取出的回话（${cleaned.slice(0, 40)}…）` : '提取失败，弃发'}`)
            if (cleaned) {
              const entry = turnTexts.get(turn)
              const list = entry?.texts ?? []
              list.push(cleaned)
              turnTexts.set(turn, { texts: list, at: entry?.at ?? Date.now() })
            }
          } else {
            // R13-E7（桥专项审查 P2-3）：形态 { texts, at }——断流时 turn/end 不来，
            // 心跳 sweepTurnMaps 按登记年龄清扫（正文滞留比挂起 key 更占内存）。
            const entry = turnTexts.get(turn)
            const list = entry?.texts ?? []
            list.push(text)
            turnTexts.set(turn, { texts: list, at: entry?.at ?? Date.now() })
          }
        }
        return
      }

      if (type === 'turn/end') {
        const turn = Number(data?.turn)
        // 读走 echo 旗：这一转带没带我们的递话（GUI/环境轮没带，见 chain 内 sawPromptTurn）。
        // R13-E7：旗绑 turn 号——只认同转的旗（跨转借旗结构性消除）；
        // 'any' = 无 turn 的旧形状 echo（旧行为等价）；读完即清。
        const hadPrompt = chain.hadPromptAndClear(turn)
        const texts = Number.isFinite(turn) ? (turnTexts.get(turn)?.texts ?? []) : []
        if (Number.isFinite(turn)) turnTexts.delete(turn)
        log(`整轮收尾 turn=${Number.isFinite(turn) ? turn : '未知'} 攒的正文=${texts.length} 段`)
        // [v0.12.1 正门复归 2026-12-10] 退役试验一轮即止：显式发送的首次实战就漏按
        //（评审忘发，猫猫抓的）。而正门的三个死穴今晚已全部有结构性修复在位：
        // 唤醒词双前缀（三处检查收成 WAKE_PROMPT_PREFIX）、换壳兜底认领
        // （takeLatestPrimedOf + 发送闸别名认证）、自动补点名（nicknameFromDelivery）。
        // 加上 send.mjs 写 tool-sent.json 激活去重护栏——双通道现在是冗余而不是重叠。
        // 退役代码留档于 git 历史，此处恢复自动发送。
        // 取挂起只走「对得上号」的两条路：
        // ① takeReply(turn) —— turn/start 时代绑过的老路（留作兼容）；
        // ② turnPendingMap —— 这一转的 assistant 首步认领的（user/message prime 过）。
        // 不再有「按先后盲取」的兜底 —— GUI 里打字开的转、没认上号的转，
        // 一个挂起都不许动（2026-11-05 真事：盲取把给群里的答复塞进了私信）。
        let r = pending.takeReply(turn, Date.now())
        if (r && Number.isFinite(turn)) turnPendingMap.delete(turn) // 精认成功也清认领表（慢泄漏，2026-11-17 复核抓的）
        // 2026-12-25：资格认领时落盘过 turn（claimTurn）的挂起由 takeReply 取回——它不是
        // 回声精认的，仍按「认领」口径过发送闸（不冒充精认豁免）。若这个认领是上一代桥
        // 落盘的（重启/模型切换把内存里回声旗和认领表都清了，见 turnEpoch），则视同
        // 重启回填（seededKeys 同等待遇）放行——它当时就在这转名下、回声精认过。
        let how = r?.turnClaimed ? '认领' : '精认'
        const restoredClaim = Boolean(r?.turnClaimed && r.turnEpoch && r.turnEpoch !== bridgeEpoch)
        if (!r) {
          const entry = Number.isFinite(turn) ? turnPendingMap.get(turn) : null
          const k = entry?.key ?? null
          if (Number.isFinite(turn)) turnPendingMap.delete(turn)
          if (k) {
            r = pending.takeByKey(k, Date.now())
            how = '认领'
          }
        }
        if (!r && texts.length) {
          // 兜底认领（v0.8.7）：精确路都没接上，但这轮真有人话、而且资格队里
          // 还有没回的账 —— 按资格认（FIFO 队头），不按新旧盲抓。v0.8.6 的
          // takeLatestPrimed 退役成测试用例。2026-11-10 真事：她 08:15「早～」
          // 的回话静默丢（重启把内存队列清空）—— 现在重启会回填资格（见
          // owedReplies 初始化），资格在就能接上。
          // 2026-12-25（群挂起认领精度）：正文是群答复（@ 开头）时，优先取最近那次群递话
          // 对应的挂起（或同 @ 对象的那条）——两个群同时排队也不会先来后到认错门。
          const groupAnswerForPick = groupReplyText(texts)
          const pickNick = groupAnswerForPick.trim() ? ((String(groupAnswerForPick).match(/^\s*@\s*([^\s，。@]+)/) || [])[1] ?? '') : ''
          const k = chain.takeOwed(pickNick ? preferOwedKey(pickNick) : null)
          if (k) {
            r = pending.takeByKey(k, Date.now())
            if (r) how = '兜底认领'
          }
        }
        // [v0.12.3 换壳兜底窗 2026-12-12]（根因报告 report-settlement-gap.md 建议④）：
        // 私聊兜底窗默认 3 分钟，跨小时的宿主中断把它关死（当晚断流 9 小时 →
        // 换壳兜底永远够不着，挂起静默滞留）。放宽须三关齐备，缺一照旧 3 分钟：
        // ①本轮有正文（texts.length > 0）；②私聊侧「没被任何转认下」的挂起恰唯一
        //（多条分不清该发哪条，宁可不放宽——2026-11-05 盲取教训照守）；
        // ③fallbackWindowMinutes 显式配大（默认 3 = 行为不变，能力先有）。
        const privateWaitingCount = (() => {
          let n = 0
          for (const e of pending.entries()) {
            if (e.turn !== null) continue
            if (e.meta && e.meta.chatType === 'group') continue
            if (++n > 1) return n
          }
          return n
        })()
        const fallbackWide = texts.length > 0 && privateWaitingCount === 1 && FALLBACK_WINDOW_MIN > 3
        const fallbackPrivateWinMs = (fallbackWide ? FALLBACK_WINDOW_MIN : 3) * 60 * 1000
        if (!r && texts.length) {
          // [v0.11.1 换壳兜底 2026-12-10] 模型中途切换打断认领链时的最后一条路：
          // ①群——正文里有 @ 点名气泡 → 领最近 15 分钟内认下的群挂起；
          // ②私聊——正文没有群答复 → 领最近 3 分钟内认下的私聊挂起（窗口短，
          //   压住 GUI 轮误判的风险；v0.12.3 起唯一等待项 + 有正文时放宽为
          //   fallbackWindowMinutes，见上方 fallbackWide）。两个窗口都绝不翻旧账
          //   （盲取教训照守；挂起本体的过期判定 _expired 不受此键影响）。
          const groupAnswer0 = groupReplyText(texts)
          // 2026-12-10 全量审核修①：takeLatestPrimedOf 返回的是挂起条目本体（带 .key、
          // 已出队），不是 key —— 原写法把条目当 key 再喂 takeByKey，String(条目) 是
          // '[object Object]' 永远查不到 → r 恒 null，且条目已被消费 = 兜底永不生效、
          // 换壳场景的回话照样丢（审核钉见 test/model-switch-fallback.test.mjs）。
          if (groupAnswer0.trim()) {
            // 2026-12-25：多个群挂起都在等时，按回话 @ 的对象 / 最近递话的群优先挑
            // （takeLatestPrimedOf 的 prefer 只加优先、不缩窗口——没命中照旧取最新的）。
            const gNick = (String(groupAnswer0).match(/^\s*@\s*([^\s，。@]+)/) || [])[1] ?? ''
            const preferG = {
              nickname: gNick,
              groupId: lastGroupDelivery && Date.now() - lastGroupDelivery.at <= GROUP_DELIVERY_FRESH_MS ? lastGroupDelivery.groupId : '',
            }
            const cand = pending.takeLatestPrimedOf('group', Date.now(), 15 * 60 * 1000, preferG)
            if (cand) { r = cand; how = '换壳兜底' }
          } else {
            const cand = pending.takeLatestPrimedOf('private', Date.now(), fallbackPrivateWinMs)
            if (cand) {
              r = cand; how = '换壳兜底'
              if (fallbackWide) log(`换壳兜底宽窗：私聊唯一等待项 + 本轮有正文，窗放宽为 ${FALLBACK_WINDOW_MIN} 分钟（fallbackWindowMinutes）`)
            }
          }
        }
        if (!r) {
          const waiting = pending.primedWaitingCount()
          if (waiting) {
            // [v0.12.3 结算看门狗③]（根因报告 report-settlement-gap.md）「已认下却没人领」
            // 不是普通放行级日志 —— 这是回话要静默丢的现场（2026-12-12 02:16:40 turn=110
            // 四条认领路全空、6 条滞留 9 小时无人知晓）。升 ERROR 并附滞留 key 清单：
            // 丢的是哪几条、滞了多久，一眼可查，侧门补发有账可对。
            const stalledList = pending.entries()
              .filter((e) => e.turn === null && Number.isFinite(e.primedAt))
              .map((e) => `${e.key}(${Math.round((Date.now() - e.primedAt) / 60000)} 分钟)`)
              .join('、')
            log(`ERROR 回话没接上（不盲取）：turn=${Number.isFinite(turn) ? turn : '未知'} 挂起=${pending.size} —— 其中 ${waiting} 条已认下却没人领（宿主那边没接上，话会静默丢）[${stalledList}]`)
          } else {
            log(`回话没接上（不盲取）：turn=${Number.isFinite(turn) ? turn : '未知'} 挂起=${pending.size} —— 这转不是我们递的话（或没认上号），不动挂起`)
          }
          return
        }
        if (r && how !== '精认' && !hadPrompt && !seededKeys.has(r.key) && !restoredClaim) {
          // 发送闸（v0.8.7）：认领到的挂起，只有带我们递话的转才许发 ——
          // GUI 打字/环境更新开的转没带 echo，认了也只许放回队首等正主
          // （2026-11-05 turn 232 同类事故：没认上号的转把小结当回话发）。
          // 精认路（挂起上记过 turn）和重启回填的挂起不受闸限。
          // [v0.11.1 换壳兜底 2026-12-10] 递话旗被模型切换弄丢时的别名认证：
          // ①群——正文里有 @ 点名气泡（groupReplyText 非空）且挂起 15 分钟内认下；
          // ②私聊——正文无群答复且挂起 3 分钟内认下。两条件齐 = 这轮就是替 QQ
          // 回的、只是 echo 丢了 → 放行；缺一照旧放回队首（旧防线不动）。
          const isGroup = r.meta && r.meta.chatType === 'group'
          const bindStamp = Number(r.boundAt) || Number(r.primedAt) || Number(r.at) || 0
          // [v0.12.3 换壳兜底窗] 认领窗放宽时发送闸的新鲜窗同步放宽（同一 fallbackWide
          // 条件）—— 只放宽认领不放宽闸，宽窗领到的旧挂起会在闸口被弹回队首，等于白放宽。
          const gateFreshMs = (isGroup ? 15 : (fallbackWide ? FALLBACK_WINDOW_MIN : 3)) * 60 * 1000
          const freshBind = bindStamp > 0 && (Date.now() - bindStamp) < gateFreshMs
          const gateGroupOk = isGroup && groupReplyText(texts).trim() !== ''
          const gatePrivateOk = !isGroup && texts.length > 0 && groupReplyText(texts).trim() === ''
          if (freshBind && (gateGroupOk || gatePrivateOk)) {
            log(`发送闸兜底：递话旗丢失（疑似换壳断链），${isGroup ? '正文有 @ 点名' : '正文为私聊正文'} 且挂起新鲜 → 放行（${r.userId}）`)
          } else {
            pending.revive(r)
            chain.reOwe(r.key, true)
            log(`这转没带我们的递话（GUI/环境轮），挂起放回队首（${r.meta && r.meta.chatType === 'group' ? `群 ${r.meta.groupId}` : r.userId}）`)
            return
          }
        }
        if (!texts.length) {
          // 挂起被这一轮领走了，但这一轮没人话（只有工具步）：
          // v0.8.7 不再没收 —— 放回队首并重新给资格，等真正的回话轮来领
          // （下一轮真要发，还得过群点名闸/串台闸，不会发错门）。2026-11-10
          // 真事：中间轮把群友 16:14 点名的挂起领走又作废，扩展榜就没发进群。
          pending.revive(r)
          chain.reOwe(r.key, true)
          log(`这轮没有人话（只有工具步），回话作废 → 挂起放回队首（${r.meta && r.meta.chatType === 'group' ? `群 ${r.meta.groupId}` : r.userId}）`)
          return
        }
        const toGroup = r.meta && r.meta.chatType === 'group'
        log(`取挂起（${how}）：chatType=${toGroup ? '群' : '私聊'} 对象=${toGroup ? r.meta.groupId : r.userId}（挂起剩 ${pending.size}）`)
        // [v0.12.1 沉默不发 2026-12-10] 自动补点名的盲区：回话正文是（沉默）=
        // 她看了，选择不说话——一个字不发，也绝不补 @ 把沉默 @ 出去
        //（2026-12-10 实锤：「@决胜小康 （沉默）」被发进了群里，猫猫抓的）。挂起已消费：看过即答。
        if (String(texts[texts.length - 1] ?? '').trim() === '（沉默）') {
          log(`她看了，选择沉默——不发送（turn=${Number.isFinite(turn) ? turn : '未知'}）`)
          return
        }
        // 群里的回话必须点着名（@ 开头）才发 —— 我一轮里会顺手写内部小结
        // （retcode、seq 之类），那种不点名的字不该漏进群里（2026-11-05 真漏过）。
        // 私聊不设门槛 —— 那是他的私信，我的过程话他也看得到。
        let text = ''
        if (toGroup) {
          // v0.8.8：点名闸先拆气泡再认 —— 我的回话常常先有一两句写给自己的
          // 过程话，@ 的那几句在后面的气泡里；旧闸按「整段 @ 开头」判，把
          // 这样的整段作废了（2026-11-10 MC 答复没进群，同病还有四条）。
          text = groupReplyText(texts)
          if (!text.trim()) {
            // 只发图也算点名（v0.7.0）：带 [发图:...] 的段就是要发出去，不能被点名闸拦没
            // v0.8.0：只发表情也算 —— [表情:名字] 同样是「我要发这个」，闸别把它拦没
            for (let i = texts.length - 1; i >= 0; i--) {
              if (looksSendImageOrSticker(texts[i])) { text = texts[i]; log('这轮是发图/表情标记，当作点名回话'); break }
            }
          }
          if (!text.trim()) {
            // [v0.11.2 自动补点名 2026-12-10] 回话没有 @ 气泡、但这轮认下的挂起
            // 本身是 @/唤醒词点名递话 → 从挂起原文提取昵称，自动补在末段回复前。
            // 闸拦「内部小结」的原职能保留：没认领递话的轮照旧作废不补。
            // 夜的教训：评审类长回复四次漏 @，纪律救不了结构——桥自己补。
            const nick0 = nicknameFromDelivery(r.text ?? '')
            // R13-E8（审查 P3）：nick 滤 @/换行——伪造 @ 或断行补进正文会畸形（余地面窄，结构性封死）
            const nick = nick0 ? String(nick0).replace(/[@\r\n]/g, '').trim() : ''
            if (nick) {
              const lastSeg = String(texts[texts.length - 1] ?? '')
              text = `@${nick} ` + splitBubbles(lastSeg, { maxBubbles: 999 }).join('\n\n')
              log(`自动补点名：回话无 @ 气泡，按挂起对象补 @${nick}（评审类回复易漏，结构性兜底）`)
            } else {
              texts.forEach((seg, i) => log(`诊断·攒正文[${i}]=${JSON.stringify(String(seg).slice(0, 80))}`))
              log(`这轮没有点名（@ 开头）的正文，群里一个字不发（攒了 ${texts.length} 段）→ 挂起作废（群答复我用侧门补）`)
              return
            }
          }
        } else {
          // 串台闸（2026-11-05 真串过：几条消息排队时兜底取错挂起，把给群里
          // 的答复发进了私信）。v0.8.8 起与点名闸同口径：拆气泡认 @。
          // v0.9.1 改道，不再整轮连坐 —— 2026-11-11 真事：turn 647 私聊挂起的
          // 轮里攒出了 @ 群答复（判词），旧闸整轮拦没：群答复丢了、她的话也
          // 连坐作废。现在：①队里恰有一条等着回的群挂起 → 群答复改道发那个
          // 群；②没有 → 群答复原样记进日志，等侧门补。她的话（@ 前的正文）
          // 两种情况都照发；这轮真没对她说的，挂起照旧作废（话由侧门补）。
          const groupAnswer = groupReplyText(texts)
          // [2026-12-11 热修·串台闸认人] 私聊回话里 @ 了对方本人（我在私聊也按群里习惯
          // 点了名）不是串台——今晚实锤：她的私聊回话被整段改道进群、私聊挂起还被作废
          //（bridge.log 10:03:07「串台改道」+「私聊挂起作废」两连）。
          // @ 的对象跟私聊本人对上 = 这就是给她的回话：拆掉 @ 记号照发私聊，不走改道；
          // 对不上才是真串台，照旧走下面的改道/留存老路。
          const ownNick = groupAnswer.trim() ? ((String(r.text ?? '').match(/】([^\s（(]+)（/) || [])[1] ?? '') : ''
          const atTarget = groupAnswer.trim() ? ((String(groupAnswer).match(/^\s*@\s*([^\s，。@]+)/) || [])[1] ?? '') : ''
          const atSelf = Boolean(ownNick) && Boolean(atTarget) && atTarget === ownNick
          if (atSelf) log(`串台闸认人：@ 的对象就是私聊本人（${ownNick}），拆 @ 照发私聊，不改道`)
          if (groupAnswer.trim() && !atSelf) {
            const g = pending.takeWaitingGroup(Date.now())
            if (g) {
              // [v0.13.0 侧门-only] 改道发群也是正文结算的群发送——侧门模式下只拦记不群发
              //（群挂起已被 takeWaitingGroup 消费：等同（沉默）语义，不重排队防双发；
              // deliver 的群出口另有焊死闸，这里不调它，日志一行讲清）。
              if (groupSideDoorOnly) {
                const head = String(groupAnswer).slice(0, 80)
                log(`串台改道·侧门拦：群答复（群 ${g.meta.groupId}）只记日志不群发：${head}${String(groupAnswer).length > 80 ? '…' : ''} —— 挂起已消费不重排队；若要回话请走侧门`)
              } else {
                log(`串台改道：这轮攒着群答复（@ 开头），挂起是私聊的 → 群答复改道发群 ${g.meta.groupId}（v0.9.1）`)
                deliver(true, g.meta.groupId, g.userId, groupAnswer)
              }
            } else {
              log(`串台留存：这轮攒着群答复但没有等着回的群挂起，群答复先记在日志里等侧门补：\n${groupAnswer}`)
            }
            const prose = privateReplyText(texts)
            if (!prose.trim()) {
              // 这轮没有要对她说的：挂起照旧作废（串台不放回的毒丸定案不变，
              // r_1olwjlv；话由我用侧门自己补——2026-11-11 的判词就是这么补的）。
              log(`串台轮里没有对她说的正文，私聊挂起作废（${r.userId}）`)
              return
            }
            text = prose
          } else if (atSelf) {
            // 串台闸认上人了：@ 的就是私聊本人，拆掉 @ 记号，整段照发私聊
            text = String(groupAnswer).replace(/^\s*@\s*[^\s，。@]+\s*/, '')
          } else {
            text = texts[texts.length - 1] ?? ''
          }
        }
        if (!text.trim()) return
        // [v0.13.0 侧门-only] 群正文的拦截在 deliver 的群出口焊死闸里（此处调用点不管
        // 模式，闸统一认）——挂起在上面认领时已出队 = 照常消费（（沉默）语义，不重排队）。
        const sentOut = deliver(toGroup, r.meta?.groupId ?? '', r.userId, text)
        // 群参与 v1：群回话发出 = 话题还在继续，重开窗（回话后的讨论窗内继续攒）——
        // 侧门模式被拦（或去重跳过/空气泡）= 没发出去 = 不开窗（sentOut 为假）。
        if (toGroup && r.meta?.groupId && sentOut) openTopicWindow(r.meta.groupId)
      }
    } catch (err) {
      log(`处理会话事件出错：${err?.message ?? err}`)
    }
  }

  return {
    /** 冒烟/调试用：手动喂一条 OneBot 事件 */
    handleOnebotEvent,
    /** 冒烟/调试用：手动喂一条会话事件 */
    onSessionEvent,
    /**
     * [R13-E8 删除] warnOps 运维私聊告警口——2026-12-12 拍板停用（运维警报不该占
     * 猫猫的聊天框），告警只进 bridge.log（ERROR 每拍在案）；本批移除死方法与
     * onebot.sendPrivate/sendGroup 两个零引用退役件（git 历史可溯）。
     */
    targetSessionId,
    addCleanup,
    /** 表情库重读（她新分享了表情包，不用重启桥） */
    reloadStickers() {
      stickerIndex = stickersOk ? loadStickers(stickerDir, { log }) : { byName: new Map(), list: [] }
      log(`表情库重读：${stickerIndex.list.length} 张`)
      return stickerIndex
    },
    /** 冒烟/调试用：看一眼现在认得几个表情 */
    get stickerCount() {
      return stickerIndex.list.length
    },
    connect() {
      if (!disposed) onebot.connect()
    },
    get pendingSize() {
      return pending.size
    },
    /** 群参与 v1：窗过期结算（心跳每分钟兜底调用；测试可传未来时刻强制过期） */
    flushExpiredFlows(now) {
      flushExpiredFlows(Number.isFinite(now) ? now : Date.now())
    },
    /**
     * R13-E12 修正（2026-12-15 现场复检）：心跳兜底清过保留期（24h）的挂起——
     * R13-E9/E10 的 sweep 兜底原写在 apply 的 beat 里、直呼 `pending.sweep`，
     * 但 pending 在 createBridge 闭包、beat 在 apply 作用域——ReferenceError 被
     * beat 自己的 try/catch 吞掉，兜底从未执行（现场实证：群流知悉件过线 41 分钟
     * 仍未清）。改为桥对象方法，心跳改调 `bridge?.sweepExpiredPendings?.()`（与
     * flushExpiredFlows 同款模式）。清掉的条数由本方法 log 出声。
     */
    sweepExpiredPendings() {
      const before = pending.size
      pending.sweep(Date.now())
      const swept = before - pending.size
      if (swept) log(`挂起超保留期被心跳清扫：${swept} 条（久到不可能再有人认领——留证在 pending.json 历史）`)
      return swept
    },
    /** R12 终审测试面：当前窗的到期时刻（未开窗 = null）——「已开的窗不重置」的回归断言用 */
    topicWindowExpiresAt(groupId) {
      return topicWindows.get(String(groupId))?.expiresAt ?? null
    },
    /** R11 壳侧托管：状态快照（/web/bridge 面板数据源——headless 拓扑下宿主设置页不在） */
    status() {
      return {
        ok: true,
        running: !disposed,
        transport: transport.describe(),
        groupFlowEnabled,
        pendingSize: pending.size,
        cfg: {
          transport: cfg.transport ?? 'dsh',
          allowUsers: cfg.allowUsers,
          allowGroups: cfg.allowGroups,
          groupFlow: cfg.groupFlow,
          groupSideDoorOnly: cfg.groupSideDoorOnly !== false,
          sessionId: cfg.sessionId ?? '',
        },
      }
    },
    get groupFlowEnabled() {
      return groupFlowEnabled
    },
    // R13-E7：断流残账清扫（心跳每分钟调；turn/end 丢失时 turnPendingMap/turnTexts 的条目按龄出清）
    sweepTurnMaps,
    // 工作收尾例外（v0.14.0，2026-12-19 猫猫拍板）：noteDelivered = 递话成功记活跃账（各递话口调）；
    // checkWorkBatch = 心跳每分钟的批次结束判定 + 落旗标（now 可传参，测试用）。观测面只读。
    noteDelivered,
    checkWorkBatch,
    get workBatchState() {
      return { ...workBatch }
    },
    dispose() {
      disposed = true
      writeLastEventAt(Date.now()) // 停机时刻落盘——下次起来才算得出停了多久
      transport.dispose() // R11 换轴：一场一锁对称摘牌（重载/换轴后同键可再立）
      onebot.close()
      for (const fn of cleanups.splice(0)) {
        try {
          fn()
        } catch {
          /* 收尾各自安好 */
        }
      }
      log('桥停了')
    }
  }
}
