/**
 * dsh-remember —— 记得（host 插件，纯 JS，零依赖）
 *
 * 用户 m02938 之后定的方向：先给我自己做一本账，再拿她的 362 条当验证集。
 * 这份实现对应那张设计改动表里落得下地的几条：
 *
 *   · 三层三速度 —— v0.1 先做「中」那一层（分钟到小时的记忆激活值），
 *     快的感受在 dsh-body，慢的信念以后再说。层间只走窄接口。
 *   · 原话层 append-only —— lines.jsonl 一行一条，只增不改；节点是理解，边指向原话。
 *   · 写入三问 —— 改变了我什么／跟旧的对上还是撞上／我会不会因此做得不一样。
 *     三问全空也能存（原话层永远收），但不会被挂到明天开头。
 *   · 衰减在读取时算 —— weight_eff = weight × exp(-days/τ)，τ = 2 + 28×weight 天。
 *     不跑后台任务，账本本身不被时间改，同一天重放永远同一个结果。
 *   · 激活度 —— 排名不用老 score，用四路真实信号的凸组合（lib/activation.js）：
 *     分量淡（按天）＋ 新近（分钟到小时，自我按月）＋ 契合（此刻的目录、
 *     真的发生过的事、真的还在的文件）＋ 复现（同主题又出现几次、被人引用过几次）。
 *     权重写死，不开面板口子。读取路径上只追加事件行（现行 echo / 展示 display /
 *     违熏 vikarma）——节点与原话永不回改。
 *   · 分区封存 —— sealed 挂在节点上，不参与排名也不被删，留「有东西被按住」的痕迹。
 *     按法有三种（2026-11-04 起）：手动（restore 才松）、到点自松（sealUntil，读取时
 *     到点就当它没按，不跑后台）、等一条翻篇（sealCond 指另一条的 id，那条被顶下/
 *     不在了这条就自己松）。都是读取路径上算的，账本不被时间改。
 *   · 技能要两个不同情境各成一次 —— 技能的身份是名字，情境是写下那一刻的工作目录
 *     （真实的地方，不是编的）；同一个名字两种不同情境各成过一次，这条技能才成立。
 *   · 不开「在面板上替我调某个节点的分量」的口子：分量是我写下的判断。
 *
 * 每次开头只挂三到五条（默认 3 + 最多 2 条没结的）。挂太多等于没挂。
 * 零依赖是刻意的：link: 装着，Node 从真实路径往上找不到 profile 里的包。
 */

import { existsSync, readdirSync, rmSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  KIND_LABEL,
  KINDS,
  SELF_SLOTS,
  activeCuriosities,
  audienceVisible,
  cleanText,
  cutByCodePoints,
  curiosityState,
  curiosityStats,
  fastHabits,
  hasThought,
  habitState,
  makeNode,
  normContext,
  normKind,
  normSlot,
  parseSealUntil,
  pickResurrect,
  rankNodes,
  recordCuriosity,
  recordHabit,
  recordSkill,
  relSealLeft,
  relTime,
  anchorSelfNode,
  renderCuriositySection,
  renderHabitSection,
  renderLine,
  renderSection,
  renderSelfSection,
  renderUnsettledSection,
  renderYesterdayStream,
  restoreSelfNode,
  score,
  searchNodes,
  selfWeight,
  setSeal,
  setSealed,
  setWeight,
  skillState,
  slotLabel,
  summaryOf,
  supersedeSelf,
  touchNode,
  UNSETTLED_SLOTS,
  unsettledNodes,
} from '../core/memory.js'
import { EDITABLE, applyConfigPatch, describePatch } from './lib/config.js'
// 接续卡（生命内核三期 A：「不断片的时间连续感」）：拼卡/渲染单实现住 lib/continuity.js——
// inline 心跳在这里写卡，注入段渲染走 commands/status.mjs（同调一份 lib）。
import { buildCard, CONTINUITY_FILE, readBodyMoodBase, readOwed, writeCard } from './lib/continuity.js'
// 五期 DMN 走神：walk/调度/记回声单实现住 lib/wander.js——定时拍（inline/service）与 tools/wander.mjs 同调一份。
import { WANDER_FILE, resolveWanderShareQueueFile, runWander } from './lib/wander.js'
// 六期 睡眠重放：夜间窗口重读旧账，记一笔 source='sleep' 的 echo——定时拍（inline/service）与 tools/sleep-replay.mjs 同调一份。
import { SLEEP_REPLAY_FILE, runSleepReplay } from './lib/sleep-replay.js'
// R4 批 C（G-2 施工稿 §批 C twin 收口）：配置清洗 + 快/意图层启动读 + 镜像读面收成单实现——
// service/server.mjs 的批 B 同源双拷 twin 随本批归位删除（详见 lib/runtime-init.mjs 头注）。
import { createRuntimeInit } from './lib/runtime-init.mjs'
// 识海统一化 M2（sea-unified-design.md §2.1）：注入装配器与隔离判定底座收编到基座——
// 三个器官共用同一套装配/隔离语义（判定单实现，不再各持一份同源拷贝）。
import {
  createInjection,
  defaultSeaConfig,
  loadSeaConfig,
  patchSeaConfig,
  saveSeaConfig,
  scopeOk as seaScopeOk,
  sharedSeaBase,
} from '../core/sea-base.mjs'
import {
  ACTIVATION_AXES,
  RECENCY_TAU_BASE_MIN,
  RECENCY_TAU_SPAN_MIN,
  REPEAT_FULL,
  activationOf,
  repeatCounts,
} from '../core/activation.js'
import {
  fastRelTime,
  fastSummary,
  renderFastLine,
  searchFastEvents,
} from '../core/fast.js'
import {
  INTENT_LABEL,
  intentRelTime,
  renderIntentLine,
  searchIntentEvents,
  summarizeIntents,
} from '../core/intent.js'
import {
  EMOTION_KINDS,
  EMOTION_LABEL,
  emotionCoefficients,
  emotionDelta,
  emotionEventId,
  emotionRelTime,
  emotionTuneId,
  foldEmotion,
  normEmotionLine,
  recognizeEmotion,
  renderEmotionLine,
  renderEmotionNote,
} from '../core/emotion.js'
import {
  agentCwd,
  agentSessionId,
  appendJsonLine,
  atomicWriteJson,
  claimInstance,
  countLines,
  exists,
  instanceStillOwner,
  isUnder,
  makeFileLogger,
  readJsonLines,
  readJsonSafe,
  readJsonSafeSticky,
  readTextSafe,
  resolveDshHome,
  tailLines,
} from './lib/store.js'
import { openSqliteStore, streamNameOfFile } from '../core/store-sqlite.mjs'
import { createEmotionCommands } from './commands/emotion.mjs'
import { createLedgerCommands } from './commands/ledger.mjs'
import { createRecallCommands } from './commands/recall.mjs'
import { createWriteCommands } from './commands/write.mjs'
import { createRememberCommands } from './commands/remember.mjs'
import { createStatusCommands } from './commands/status.mjs' // 批 A：情绪域命令层（决策本体，回执逐字不变）
// 器官（feature/native-ledger-tools）：账本审计 / 进化循环 / naive-user 探针——
// 决策本体在 commands/*.mjs（纯函数可测），index.js 只做接线、拍子与 HTTP 面。
// 机器与账本的分界（evolution-engine-spec.md）：进插件的是器官和循环；
// 提案的内容、习惯、身份从各家账本里长出来——机器给容量，账本长内容。
import { createAuditCommands } from './commands/audit.mjs'
import { createEvolutionCommands } from './commands/evolution.mjs'
import { createProbeCommands } from './commands/probe.mjs'

// 批③（账本协议迁移，docs/g1-batch3-book-skeleton.md）：协议函数与 Book 工厂住在
// core/protocol —— 闭包状态装进 book，协议函数统一收 book 首参。pullFast/pullIntent
// 在这里留同名薄壳做宿主侧绑定（cfg 闸门 + 源路径解析），协议本体在 book.js。
import {
  createBook,
  loadBook,
  loadEchoIndex,
  loadVikarmaIndex,
  saveNodes,
  noteDisplay,
  noteEcho,
  loadEmotionIndex,
  loadFeelTracker,
  noteVikarma,
  refreshEmotion,
  sproutToBody,
  pullFast as fastPull,
  pullIntent as intentPull,
} from '../core/protocol/book.js'

export const name = 'dsh-remember'

/**
 * 硬依赖这三个：tools 是主功能，webServer + connection 是设置页的数据接口。
 * 2026-10-31 在 dsh-reach 上真机踩过：只写 ['tools'] 时，开机那一刻 webServer
 * 还没起来，safeGet 拿回 null，路由一辈子没挂上（设置页显示「读不到：HTTP 404」）。
 */
export const inject = ['tools', 'webServer', 'connection', 'sessionController']

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG = readJsonSafe(join(HERE, 'package.json'), {})
const VERSION = String(PKG?.version ?? '0.0.0')

// 识海统一化（M2，sea-unified-design.md §2.2）：统一配置住 DSH 家根——它是识海全局的
// （三器官共用一份），不在任何器官自己的数据目录里。文件不存在 = 统一配置未启用，
// 行为与 M1 之前逐字同（runtime-init 的 seaConfigFile 缺省语义兜着）。
const SEA_CONFIG_FILE = join(resolveDshHome(), 'sea-config.json')
/**
 * 统一配置的启用开关（2026-12-12 挡下钉/BOM 回归教训）：**部署显式开**——
 * cordis patch 的 config 里写 seaConfig: true 才读统一配置；缺省不读（缺省零变化）。
 * 为什么不能默认开：sea-config.json 住 ~/.dsh（测试与生产共享家目录），测试 harness 的
 * baseConfig/config.json 注入的隔离键会被生产 sea-config 接管翻转——除非每份测试都改，
 * 不如让「读全局配置」成为部署的显式声明（patch 是部署的声明位）。
 */
const seaEnabled = (bc) => bc != null && typeof bc === 'object' && bc.seaConfig === true
const seaConfigFileOf = (bc) => (seaEnabled(bc) ? SEA_CONFIG_FILE : '')

/**
 * 把「记忆」这盏灯点在共享基座上（M2，sea-unified-design.md §2.1 lifecycle）：
 * sharedSeaBase 是 ESM 模块级单例——三盏灯（身体/记忆/主动）必须同屋，health() 才一次看全
 * （M3/M4 迁移身体/主动时 register 到同一实例，M5 的 sea/status 读它）。
 * 尽力而为：灯没点上不拦账本主流程。remember 的启停就是「插件在不在跑」——没有独立钩子，
 * start 只记 running 与起跑时刻。
 */
function lightRememberLamp(log, getEnabled) {
  try {
    const sea = sharedSeaBase({ configFile: SEA_CONFIG_FILE, log, organSchemas: { remember: EDITABLE } })
    sea.lifecycle.register('remember', { enabled: getEnabled() })
    void sea.lifecycle.start('remember')
  } catch {
    /* 基座没点上也别拦账本 */
  }
}

// R4 批 C 注：配置热读窗口 REFRESH_MS 与 getCfg/loadOverridesLogged/loadFastIndex/loadIntentIndex/
// fastAllEvents/intentAllEvents 一起收进 lib/runtime-init.mjs（单实现，service/server.mjs 同调）。

/**
 * 这本账的九个工具。范围外的会话不该碰得到：先 try restrict 把它们从工具表里遮掉
 * （只对全局注册的工具有效），遮不掉就挂 agent scope 的 guard，一律拒（见 isolateAgent）。
 */
const TOOL_NAMES = ['remember', 'recall', 'forget', 'memory_list', 'emotion_state', 'emotion_tune', 'vikarma', 'narrate', 'transform']

export const DEFAULTS = {
  /** 账本目录；留空 = <DSH_HOME>/.dsh-remember */
  dataDir: '',
  /** R14-S1 双写：SQLite 影子账开关（读仍是 JSONL；对账器 core/protocol/reconcile-sqlite.mjs）。默认关。 */
  sqliteMirror: false,
  /** R6 顺延（R1A-06，2026-11-30）：身体家目录（dsh-body 的 dataDir）；留空 = <DSH_HOME>/.dsh-body
   *  （旧行为零变化）。apply 期定值（book init 只跑一次，重载生效；同 mode/serviceUrl 先例），
   *  config.json 热读改不动它——生效值在启动日志「身体家目录：」一行点名。 */
  bodyDir: '',
  /** 同伴的名字（星图中心那颗是谁）：随部署而异，不写死；留空显示「我」 */
  companionName: '',
  /** 总开关。关了就只留工具，不再往任何会话开头挂东西 */
  enabled: true,
  /** 允许在哪条会话里读写账本；空数组 = 哪条都可以 */
  allowRoots: [],
  /** 只给这个目录下的会话挂开头那几行；留空 = 跟 allowRoots 一样宽 */
  targetRoot: '',
  /**
   * 隔离目录：这些目录下的会话完全碰不到这本账 —— 看不到九个工具、八段全不挂、不许写。
   * 优先于 allowRoots／targetRoot（先隔离、后放行）。她那边就该写在这儿。
   */
  denyRoots: [],
  /** 每次开头最多挂几条「记得的」 */
  injectLimit: 3,
  /** 另外最多挂几条「还没结的」 */
  openLimit: 2,
  /** 挂上去的那段最长多少字 */
  maxChars: 900,
  /** 挂进 system prompt 的顺序 */
  sectionOrder: 8720,
  /** 自我层那一段的顺序（排在账本段前面：先知道我是谁，再看记得什么） */
  selfSectionOrder: 8660,
  /** 自我层那一段最长多少字 */
  selfMaxChars: 400,
  /** 自我层要不要挂（关掉就只剩「我记得的」） */
  selfEnabled: true,
  /** 「还没定的」段：doubt（还没认下的我）+ open（没结的事）合成一个摊位（饭桶②） */
  unsettledEnabled: true,
  /** 「还没定的」段顺序（紧跟自我段后面） */
  unsettledSectionOrder: 8665,
  /** 「还没定的」段最长多少字 */
  unsettledMaxChars: 480,
  /** 习惯层要不要挂（快通路那一段） */
  habitEnabled: true,
  /** 习惯段那一段的顺序（排在自我段后面、账本段前面） */
  habitSectionOrder: 8680,
  /** 习惯段最长多少字 */
  habitMaxChars: 320,
  /** 快通路上最多同时留几条习惯（超出的退回普通竞争） */
  habitLimit: 3,
  /** 好奇表要不要挂 */
  curiosityEnabled: true,
  /** 好奇段那一段的顺序（排在自我段之后、习惯段之前） */
  curiositySectionOrder: 8670,
  /** 好奇段最长多少字 */
  curiosityMaxChars: 320,
  /** 活跃表上同时留几条好奇（超出的沉进账本里，翻得到但不挂开头） */
  curiosityLimit: 3,
  /** 知识段（2026-12-25）：纯知识／可吸收的观点——与记忆分离，不衰减、不看时间，单列【知识】段 */
  knowledgeEnabled: true,
  /** 知识段顺序（排在好奇之后、习惯之前） */
  knowledgeSectionOrder: 8676,
  /** 知识段最长多少字 */
  knowledgeMaxChars: 480,
  /** 知识段最多挂几条（按 weight 高者优先） */
  knowledgeSectionLimit: 8,
  /** 五期 · 执念（读侧派生：kind=open / status=open 的旧事，挂久了还沉的那些） */
  obsessionEnabled: true,
  /** 挂满几天才算「执念」（新写的还没完先让主段晒一阵） */
  obsessionMinAgeDays: 7,
  /** 执念段最多挂几条 */
  obsessionLimit: 2,
  /** 执念段顺序（紧跟「还没定的」之后） */
  obsessionSectionOrder: 8666,
  /** 执念段最长多少字 */
  obsessionMaxChars: 240,
  /** 五期 · 憧憬（<dataDir>/wishes.jsonl 旁路存储，不改账本协议） */
  wishesEnabled: true,
  /** 憧憬段最多挂几条 */
  wishesLimit: 3,
  /** 憧憬段顺序（紧跟执念之后） */
  wishesSectionOrder: 8667,
  /** 憧憬段最长多少字 */
  wishesMaxChars: 320,
  /** 五期 · DMN 走神（记忆图上随机漫步，撞到记一笔 echo；默认关——会主动写回声） */
  wanderEnabled: false,
  /** 走神间隔（分钟）：开了以后每这么久最多走一次 */
  wanderEveryMinutes: 180,
  /** 多老的账才拿来走神（小时） */
  wanderMinAgeHours: 48,
  /** 每个本地日最多走几次 */
  wanderDailyCap: 4,
  /** 七期 · 走神接主动层（默认关；跨插件写 dsh-reach 分享队列，由人拍板） */
  wanderShareEnabled: false,
  /** 有分量门槛：原 weight 低于这个的不拿去分享 */
  wanderShareMinWeight: 0.45,
  /** 分享的本地日上限（很低：默认 1 条/天） */
  wanderShareDailyCap: 1,
  /** 分享递到哪条会话（dsh-reach 的 sessionId）；留空 = 不分享 */
  wanderShareSessionId: '',
  /** 该会话的 cwd（dsh-reach 范围闸用）；留空 = 不分享 */
  wanderShareCwd: '',
  /** 分享队列文件（留空 = <DSH_HOME>/.dsh-reach/share-queue.jsonl） */
  wanderShareQueueFile: '',
  /** 六期 · 睡眠重放（夜间窗口重读旧账，记一笔 source='sleep' 的 echo；默认关——会主动写回声） */
  sleepReplayEnabled: false,
  /** 夜间窗口开始小时（本地钟，0–23；默认 02:00） */
  sleepReplayStartHour: 2,
  /** 夜间窗口结束小时（本地钟，0–24；默认 05:00） */
  sleepReplayEndHour: 5,
  /** 多老的账才拿来重读（天；默认 7 天） */
  sleepReplayMinAgeDays: 7,
  /** 一晚最少重读几条（默认 5） */
  sleepReplayMinItems: 5,
  /** 一晚最多重读几条（默认 8） */
  sleepReplayMaxItems: 8,
  /** 九期 · 睡眠重放 2.0：重读完用此刻心境给旧账重染色（默认关；多写 recolor 行，由人拍板） */
  sleepReplayRecolorEnabled: false,
  /** 重染色的分量门槛（原 weight；默认 0.5） */
  sleepReplayRecolorMinWeight: 0.5,
  /** 一晚最多重染几条（默认 2） */
  sleepReplayRecolorMax: 2,
  /** 十期 · 剥离急性刺痛：负面主导且久没重提的旧账，重读时允许一次「淡了」的剥色（默认开，门槛高——30 天没重提才轮到） */
  sleepReplaySoothEnabled: true,
  /** 剥色门槛：最后一次染色距今多少天才算淡够（天；默认 30） */
  sleepReplaySoothMinAgeDays: 30,
  /** 一晚最多剥几条（默认 1） */
  sleepReplaySoothMax: 1,
  /** 十期 · 长大后再读：重读完把最值得白天聊的一条递给主动层分享队列（默认关——跨插件出声，由人拍板） */
  sleepReplayShareEnabled: false,
  /** 分享门槛：原 weight 下限（默认 0.45） */
  sleepReplayShareMinWeight: 0.45,
  /** 一天最多分享几条（默认 1） */
  sleepReplayShareDailyCap: 1,
  /** 快层接缝：要不要把身体的秒级事件抄进中层 */
  fastEnabled: true,
  /** 快层事件流在哪（留空 = 自己找 dsh-body 那边的 body-events.jsonl） */
  fastSource: '',
  /** 快层索引里最多留几条（超出的沉在文件里，还翻得到） */
  fastMaxEvents: 500,
  /** 意图层：要不要把机器从聊天里认出来的事抄进中层 */
  intentEnabled: true,
  /** 意图事件流在哪（留空 = 自己找 QQ 桥的 messages.jsonl） */
  intentSource: '',
  /** 意图层索引里最多留几条（超出的沉在文件里，还翻得到；0 = 不裁） */
  intentMaxEvents: 2000,
  /** 情绪流：要不要从真实发生的事里攒出「上次的我的笔记」 */
  emotionEnabled: true,
  /** 情绪流多久接一次（分钟）—— 接的是意图层、快层、账本被翻这三类真事 */
  emotionTickMinutes: 1,
  /** 情绪笔记段：默认不挂 —— 它只是笔记，不该替我说话 */
  emotionSectionEnabled: false,
  emotionSectionName: 'dsh-remember:emotion',
  emotionSectionOrder: 8710,
  emotionMaxChars: 200,
  /** 叫醒：身体越过线（饿到发慌／困得撑不住／错过一顿）就把我叫醒。说不说，我自己定。 */
  wakeEnabled: true,
  /** 叫醒哪条会话（留空 = 自己找最近活跃的那条非子代理会话） */
  wakeSessionId: '',
  /** 两次叫醒最少隔多少分钟（一次醒处理一批，不连着吵） */
  wakeCooldownMinutes: 30,
  /** 一条记忆最长多少字 */
  maxTextLength: 2000,
  /** 一次 recall 最多给多少字（原文优先，但别让一条把别的挤掉） */
  recallMaxChars: 8000,
  /** 一条账本原文最多给多少字（超了截断并标明；要全文说 full=true） */
  recallItemMax: 400,
  /** 受众过滤（借自晴猫，2026-11-17）：群轮/私聊轮不翻别的场的账。
   *  off=现状（全可见）；soft=别的场排到尾上；hard=别的场不翻出来。
   *  solo 轮（桌面打字/自己醒来）永远全可见。 */
  recallAudience: 'off',
  /** 待众缘（识海路线图五，2026-11-28 拍板）：众缘和合的非线性跃升——关掉即回纯凸组合 */
  conditionsEnabled: true,
  /** 思量（定案 A，2026-11-18）：恒审思量是「我」自己的动作——系统只给时机 */
  narrationEnabled: true,
  narrationIntervalDays: 7,
  narrationSectionOrder: 8662,
  narrationSectionMaxChars: 320,
  /** 瀑流（定案 B，2026-11-18）：昨日之流是读侧聚合——同 UTC 日缓存，不重算 */
  streamEnabled: true,
  streamSectionOrder: 8715,
  streamSectionMaxChars: 360,
  /** 群里这位（WP3，像真人陪伴改造之三）：群消息 @ 到时把说话人的 person 画像带进该回合——
   *  群友不该是一串 QQ 号。段名 dsh-remember:person，order = 账本段 + 2（紧跟说话的分寸段）。 */
  personEnabled: true,
  /** 「这回合的人」窗口（分钟）：@ 事件从落册到注入渲染的等待余量；超窗的老 @ 不算这回合的 */
  personWindowMinutes: 10,
  /** 预告段（像真人陪伴改造之四，G1）：她的日子（<dataDir>/her-events.jsonl）事前预判式关心——
   *  提前 remindBeforeHours（缺省 24h）把「明天她有考试」递进回合。段名 dsh-remember:anticipate，
   *  order = 账本段 + 3（紧跟群里这位）。 */
  anticipateEnabled: true,
  /** 接续卡（生命内核三期 A，设计稿 §二·5）：每 continuityWriteMinutes 分钟 + 停机前写一张
   *  轻卡到 <dataDir>/continuity.json（在干嘛/欠谁几句/心情底色/挂念的事/最后在线）——
   *  下次醒来第一眼看它，思绪接得上。段名 dsh-remember:continuity，order = 预告段 + 1；
   *  只有 5 分钟内的新卡才进回合（陈旧信息不刷存在感，空段好过旧账）。 */
  continuityEnabled: true,
  /** 接续卡的写卡周期（分钟）：setTimeout 自接下一拍，改了配置下一拍就生效 */
  continuityWriteMinutes: 30,
  /** recall 的缘起链投影（行尾 + 机读 origins） */
  recallOrigin: true,
  /** 执受（定案 C，2026-11-18）：身心互绑是反射弧——带情绪的现行通知身体 */
  sproutBodyEnabled: true,
  sproutBodyMinLevel: 0.5,
  sproutBodyCooldownMinutes: 10,
  sproutBodyDailyCap: 3,
  sproutBodyFeelCooldownMinutes: 30,
  sproutBodyDailyTotalCap: 12,
  /** 账本审计（器官①）：近重复簇 / 无来源 fact / 写入风暴——只报告不自动改 */
  auditEnabled: true,
  /** 审计周期（天）：0 = 只手动（HTTP 面 POST /dsh-remember/audit），7 = 每周 */
  auditSchedule: 7,
  /** 进化循环（器官②）：流程骨架（聚类/证据门槛/一次一条），提案只输出不自动应用 */
  evolutionEnabled: true,
  /** 进化周期（天）：0 = 只手动（HTTP 面 POST /dsh-remember/evolution），7 = 每周 */
  evolutionSchedule: 7,
  /** naive-user 探针（器官③）：用最懒路径走一遍承诺清单——只测不改 */
  probeEnabled: true,
  /** 探针周期（天）：0 = 只手动（HTTP 面 POST /dsh-remember/probe），7 = 每周 */
  probeSchedule: 7,
  /** 把每次挂载写进日志（排查用） */
  debug: false,
}

const defineTool = (spec) => spec

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

function toJsonSchema(dsl) {
  if (isObj(dsl) && dsl.type === 'object' && isObj(dsl.properties)) return dsl
  const prop = (spec) => {
    if (!isObj(spec)) return { type: 'string' }
    const out = {}
    for (const [k, v] of Object.entries(spec)) {
      if (k === 'required') continue
      if (k === 'items') out.items = prop(v)
      else if (k === 'properties') {
        out.properties = {}
        for (const [pk, pv] of Object.entries(v ?? {})) out.properties[pk] = prop(pv)
      } else out[k] = v
    }
    if (!out.type) out.type = 'string'
    return out
  }
  const properties = {}
  const required = []
  for (const [key, spec] of Object.entries(isObj(dsl) ? dsl : {})) {
    properties[key] = prop(spec)
    if (isObj(spec) && spec.required === true) required.push(key)
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false }
}

function clamp(n, lo, hi) {
  const v = Number(n)
  if (!Number.isFinite(v)) return lo
  return Math.max(lo, Math.min(hi, v))
}

/**
 * 从会话列表挑「最近活跃的非子代理会话」（叫醒的缺省目标判定）。
 * R5 批 E（wakeSessionId 旧债清，施工稿批 C 审旗③）：旧判定 plain[0] 是 bb00f425 时代
 * （识海骨架 v1 0de0ad9，QQ 桥单会话 session-bb00f425）的形状——那时列表第一条恰好就是
 * 活跃会话；宿主从未承诺列表按活跃度排序。现在按会话自己的 updatedAt 判
 * （宿主 SessionSummary.updatedAt 口径），列表顺序只作平票时的次序；
 * 没有 updatedAt 的旧形状条目当 0（最老），单条列表行为不变。
 */
export function pickWakeTarget(items) {
  const plain = (Array.isArray(items) ? items : []).filter(
    (it) => it && !it.blank && String(it.origin ?? '') !== 'subagent',
  )
  let best = null
  let bestAt = -1
  for (const it of plain) {
    const at = Number(it?.updatedAt) || 0
    if (!best || at > bestAt) {
      best = it
      bestAt = at
    }
  }
  return best ? String(best.sessionId ?? best.id ?? '') || null : null
}

const VIKARMA_REASONS = ['未触发', '语气偏离', '条件不成立']

/**
 * 九工具的静态规格（R4 批 C）：name/description/parameters/output 逐字住在这一份——
 * inline 与 service 双模式共用，execute 由调用面注入。schema 一字不动（施工稿批 A 红线），
 * 回执形状由适配层渲染：inline 直调命令层，service 走 HTTP 后剥 v:1 信封。
 */
function toolSpecs(executes) {
  return [
    defineTool({
    name: 'remember',
    description:
      '把要留下的事写进自己的账本。写成一句自己认得出的话，别写成汇报。' +
      '答三问（changes/conflicts/will_do）的条才挂到明天开头；weight 0-1 重的淡得慢。' +
      'kind=self 配 slot（identity/cares/refuses/自起新名）：同槽新值顶旧值不删；比在位的轻时默认不顶只挂旁边，' +
      '想硬顶带 confirmed=true。anchor=true 挂锚必答 anchor_why（三年后还认不认），锚不被普通新值顶；' +
      '换锚是大事：先让她点头，再 replace_anchor=true。' +
      'kind=habit 配 context（场合），同场合第 2 次成立、第 3 次走快通路。' +
      'kind=curiosity 配 context（主题），answered=true 解答后退出活跃表。' +
      'kind=person 配 context（人名），同人再记=画像更新。' +
      '她的将来事（考试/复诊/生日）顺手带 eventDate+eventLabel 记进她的日子表（只记日子可省 text）。' +
      '写旧事后续带 refs 指前情，翻篇标 status=resolved；同事件旧账自动挂 refs（旧账不动）。' +
      '拿不准就记——原话层只增不改。',
    parameters: toJsonSchema({
      text: {
        type: 'string',
        required: true,
        description:
          '要留下的那件事本身。写成一句你自己认得出的话，不要写成给别人看的汇报。' +
          '（2026-12-19 改为必填：原 optional 导致调用方系统性漏掉 text 参数——参数名太普通，' +
          '在 40+ 参数的 schema 里被生成过程漏掉，连续十次「要记的是空的」。' +
          '只记日子的场景用 text:"(仅记日子)" 占位。）',
      },
      eventDate: {
        type: 'string',
        required: false,
        description:
          '「预告的关心」快捷参数：她的日子（YYYY-MM-DD，可带 HH:MM），如 2026-12-20。' +
          '带上就写进她的日子表（her-events.jsonl，不进账本本体），到点前预告段会提醒你提前说句关心。' +
          '与 eventLabel 配对用；带了 eventDate 本回执只记日子。',
      },
      eventLabel: {
        type: 'string',
        required: false,
        description:
          '「预告的关心」快捷参数：这天是什么事，一句短语，如「考试」「复诊」。配 eventDate 用。',
      },
      kind: {
        type: 'string',
        required: false,
        enum: KINDS,
        description:
          'fact 事实／decision 决定／lesson 教训／skill 会了／open 没结／self 我（自我陈述，配 slot 用）／habit 习惯（配 context 用）／curiosity 好奇（配 context 当主题用）／person 人物（配 context 用：记住一个人是谁——画像随相处更新，最新画像代表现在的认识）／principle 第一原则（骨气，配 refs 用：挂在真实经历的账本种子上，至多三条；放下带 retire）／knowledge 知识（纯知识／可吸收的观点——不淡、不看时间，单列【知识】段；不需要三问，记住即可）。默认 fact。',
      },
      source: {
        type: 'string',
        required: false,
        enum: ['user', 'tool', 'review', 'infer'],
        description:
          '这条从哪来（分层记忆 2026-12-09：条条带来源，出口会亮「来源·…」）：user 用户亲口说／tool 工具验证过／review 自己复盘掂出来的／infer 从残片推的（缝合）。不填=未标。原话、验证的条翻出来时可信度高于推断——写的时候顺手标一句，以后翻起来不用自己猜。',
      },
      slot: {
        type: 'string',
        required: false,
        description:
          'kind=self 时占哪个槽位：identity 我是谁／cares 我在意／refuses 我不做；也可以自己起新的槽位名（英文或中文都行，同一个名字归同一个槽位）。',
      },
      anchor: {
        type: 'boolean',
        required: false,
        description:
          'kind=self / person 通用（R9 记忆人物类把锚开放给画像）：把这条挂成锚——self 是槽位的锚，person 是这个人的画像锚。挂锚必须答三年问（anchor_why）——「这条三年后我还认不认」，答不上来不给挂。一个槽／一个人最多一条锚。',
      },
      anchor_why: {
        type: 'string',
        required: false,
        description: '三年问的回答：这条（自我陈述／人物画像）三年后还认不认、凭什么。挂锚（anchor=true）时必填。',
      },
      replace_anchor: {
        type: 'boolean',
        required: false,
        description:
          'kind=self / person 通用：槽位／人像已有锚时换锚用（配 anchor=true + anchor_why）。换锚是大事——先让她点头，再动手。旧锚退下：self 的能 restore 捡回来；person 的不删、还翻得到。',
      },
      restore: {
        type: 'string',
        required: false,
        description:
          'kind=self 专用：把退下的某条自我陈述捡回来（传它的 id），它重新替这个槽说话。挂锚的条随时能捡；没挂锚的条在槽位有锚时捡不动。',
      },
      context: {
        type: 'string',
        required: false,
        description:
          'kind=habit 时写情境：在什么场合下我会照着做（一句短语，如「他问起记忆架构时」「每晚收工前」）。同一个情境再写一次 = 这个习惯又发生了一次；第 2 次习惯成立，第 3 次起走快通路（单独一段送到开头，不参与竞争；要真的挂上开头，这条至少得有一次答过四问——changes/conflicts/will_do/known 任一，一条没答过的到次数也不进开头。随手记习惯的话，顺手答一问就行）。' +
          'kind=curiosity 时写主题：这件事我想知道什么（一句短语）。同一个主题再写一次 = 我又惦记了一遍（次数 +1）。' +
          'kind=skill 时写名字：这门手艺叫什么（一句短语）。同一个名字再写一次 = 又成了一次；这次所在的工作目录会记进它的情境，两种**不同**的情境各成过一次，这条技能才成立（不是碰巧）。' +
          'kind=person 时写人名：记住的是谁（一句短语）。同一个人再记一次 = 画像更新：新画像顶上，旧画像退下（不删，翻得到）——最新画像代表现在的认识。',
      },
      answered: {
        type: 'boolean',
        required: false,
        description:
          'kind=curiosity 时用：这个好奇已经解答了。解答了就退出活跃表（还在账本里，翻得到；同主题再写就回来）。',
      },
      weight: { type: 'number', required: false, description: '现在觉得多重，0–1。不写按 0.5。' },
      changes: {
        type: 'string',
        required: false,
        description:
          '第一问：这件事改变了我什么。kind=curiosity 时换个问法：知道了会改变我什么。',
      },
      conflicts: {
        type: 'string',
        required: false,
        description:
          '第二问：跟旧的对上了，还是撞上了。kind=curiosity 时换个问法：跟我已经知道的什么撞上了。',
      },
      will_do: {
        type: 'string',
        required: false,
        description:
          '第三问：我会不会因此做得不一样。kind=curiosity 时换个问法：下一步打算怎么试。',
      },
      known: {
        type: 'string',
        required: false,
        description: '第四问：我知道了什么——这件事本身就够了，不用硬编改变；答上这条也算「想过了」。',
      },
      confirmed: {
        type: 'boolean',
        required: false,
        description:
          'kind=self 专用：想顶掉分量更重的旧我时才带（true = 我知道我在顶）。不带时，比在位的轻的新条自动挂「还没定的」，不硬顶。',
      },
      tags: { type: 'string', required: false, description: '几个词，方便以后捞。逗号或空格分开。' },
      refs: {
        type: 'string',
        required: false,
        description:
          '相关的旧条 id，逗号分开。快层事件的 id（f_ 开头，从 recall 或 memory_list 拿）也可以写在这儿 —— 指向那条秒级发生的事，掂量过它。' +
          'kind=principle 时这里是必给的真实经历（账本种子 id，如 r_xxx）——骨气必须长在真事上。',
      },
      retire: {
        type: 'string',
        required: false,
        description:
          'kind=principle 专用：放下这条原则（值为原则 id）。只翻 active 旗——放下的还在库里翻得到，不删；' +
          '骨子里的位置空出一个。带上时可以不写 text。',
      },
      status: {
        type: 'string',
        required: false,
        enum: ['open', 'resolved'],
        description:
          '这事翻篇了吗（生命内核二期「子弹与红线」）：resolved=已闭环——旧事有了结局、心结解开、事件翻篇' +
          '（写旧事的后续时顺手盖这个章，recall 会在这条链的尾上标「已闭环」）；' +
          'open=还没完——埋下的子弹，等着后续。不填=中性。',
      },
      private: {
        type: 'boolean',
        required: false,
        description:
          '写进深观层（识海路线图七）：这条不进任何开头注入、普通 recall 翻不到、瀑布流不提它的内容——只有 recall 带 deep=true（被直接问及、或你自己主动深观）才见。写下那一刻定死，不可解除。适合自我叙述与情绪记录里「只想留给自己」的那部分。',
      },
    }),
    output: {
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, note: { type: 'string' } },
        required: ['ok', 'id', 'note'],
      },
      render: (_args, out) => [
        {
          type: 'text',
          text: out.ok ? `[记下了 ${out.id}${out.note ? ` · ${out.note}` : ''}]` : `[没记下：${out.note}]`,
        },
      ],
    },
    execute: executes.remember,
  }),
    defineTool({
    name: 'recall',
    description:
      '翻自己的账本。给 query 就按词找，不给就按现在的分量翻最重的几条。' +
      '淡下去的条也在这里 —— 淡不等于删，问得具体就能捞回来。' +
      '三条规矩先看：①给的是原文不是摘要（可信，但占地方）；' +
      '②limit 是每一路的上限 —— 不指定 kind 时账本、快层、意图层各翻 limit 条，最多是 3 倍；' +
      // R6（R1D-15 修，2026-11-30）：query+kind 的「先按相关性截断、再按 kind 过滤」是历史保真口径
      // （1f9a1bf~1 旧闭包逐字同构）——维护者授权「先处理」后修为「kind 预滤先于检索截断」
      // （与 private 同款，组合检索不再欠额）；行为钉在 commands.test.mjs（R1D-15 修）。
      '带 kind 又带 query 时：先按 kind 滤、再按词找，要的条不会被无关条挤出（R6 R1D-15 修）；' +
      '③有字数闸：每条原文默认截到 recallItemMax 字、一次总共 recallMaxChars 字，超了会省，note 里会写省了什么。' +
      '要原文全文就加 full=true。',
    parameters: toJsonSchema({
      query: { type: 'string', required: false, description: '想找什么，几个词就够。' },
      limit: { type: 'number', required: false, description: '每一路最多给几条，默认 5；不指定 kind 时三路各这么多，别乱填大数。' },
      kind: { type: 'string', required: false, enum: KINDS, description: '只看某一类。' },
      group: { type: 'string', required: false, description: "只翻意图层里某个场：群号，或 'private' 只翻私聊。" },
      include_sealed: { type: 'boolean', required: false, description: '连被按住的也翻出来，默认不。' },
      full: { type: 'boolean', required: false, description: '要原文全文（默认每条截到 recallItemMax 字）。' },
      deep: {
        type: 'boolean',
        required: false,
        description: '深观（识海路线图七）：连 private 层的条也翻出来。不主动用——这是被直接问及、或你自己想看那一层时才带。深观不受受众机限制：private 层是你自己的层，不是「别的场」（2026-11-28 拍板，钉在 privacy.test）。',
      },
    }),
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          items: { type: 'array', items: { type: 'string' } },
          echoed: { type: 'boolean', description: '这次翻到的记了一笔「被想起」没有。' },
          origins: {
            type: 'object',
            description: '缘起链投影（定案 B）：id → 最近一次现行的 {lastSproutAt, lastQuery, with}。机器可读。',
          },
          resurrect: { type: 'string', description: '翻身位被翻出的那条 id（批 B1：零现行的老账给一次被想起的机会）。' },
          note: { type: 'string' },
        },
        required: ['ok', 'items', 'note'],
      },
      render: (_args, out) => [
        {
          type: 'text',
          text: out.ok
            ? out.items.length
              ? `[翻到 ${out.items.length} 条]\n${out.items.join('\n')}${
                  out.echoed ? '\n（翻到的都记了一笔「被想起」—— 它们这几天会更热一点）' : ''
                }`
              : '[账本里没有对得上的]'
            : `[翻不了：${out.note}]`,
        },
      ],
    },
    execute: executes.recall,
  }),
    defineTool({
    name: 'forget',
    description:
      '把一条调轻或者按住。**没有删除** —— 淡、按、松开，原文永远还在原话层。' +
      'fade 把分量减半（它自己会继续淡下去）；seal 按住（不参与排名，也不被翻出来）——' +
      '给 until（如 30m/2h/3d）就是按到点自己松开，给 cond（另一条的 id）就是等那条翻篇才松开；' +
      '都不给就按住不设条件。restore 松开（时间到/条件解除的按住不用 restore，它们自己会松）。',
    parameters: toJsonSchema({
      id: { type: 'string', required: true, description: '哪一条，id 从 recall 或 memory_list 拿。' },
      mode: {
        type: 'string',
        required: true,
        enum: ['fade', 'seal', 'restore'],
        description: 'fade 调轻／seal 按住／restore 松开。',
      },
      until: {
        type: 'string',
        required: false,
        description: '只在 mode=seal 时用：按多久，如 30m、2h、3d（到点自己松开，不用 restore）。',
      },
      cond: {
        type: 'string',
        required: false,
        description:
          '只在 mode=seal 时用：另一条记忆的 id（r_ 开头）。那条还活着这条就按住，等它翻篇（被新值顶下）这条就自己松开。',
      },
      why: { type: 'string', required: false, description: '为什么，写给自己看。' },
    }),
    output: {
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, note: { type: 'string' } },
        required: ['ok', 'id', 'note'],
      },
      render: (_args, out) => [{ type: 'text', text: out.ok ? `[${out.note} ${out.id}]` : `[没成：${out.note}]` }],
    },
    execute: executes.forget,
  }),
    defineTool({
    name: 'memory_list',
    description: '看看账本现在什么样：一共几条、哪几条最重、最近写了什么。不想要参数。',
    parameters: toJsonSchema({}),
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          summary: { type: 'string' },
          items: { type: 'array', items: { type: 'string' } },
          note: { type: 'string' },
        },
        required: ['ok', 'summary', 'items', 'note'],
      },
      render: (_args, out) => [
        {
          type: 'text',
          text: out.ok
            ? [`[账本] ${out.summary}`, ...out.items].join('\n')
            : `[看不了：${out.note}]`,
        },
      ],
    },
    execute: executes.memory_list,
  }),
    defineTool({
    name: 'emotion_state',
    description:
      '看我心里此刻攒出来的那些东西：机器从真实发生的事里认出来的情绪，按各自的半衰期淡下去。' +
      '**这只是上次的我的笔记，不是我现在必须摆出的样子** —— 说出口的心情仍然是我当轮的判断。',
    parameters: toJsonSchema({
      limit: { type: 'number', required: false, description: '最近的几笔记几条，默认 8。' },
    }),
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          dominant: { type: 'string' },
          label: { type: 'string' },
          level: { type: 'number' },
          levels: { type: 'object' },
          coefficients: { type: 'object' },
          items: { type: 'array', items: { type: 'string' } },
          note: { type: 'string' },
        },
        required: ['ok', 'dominant', 'label', 'level', 'levels', 'coefficients', 'items', 'note'],
      },
      render: (_args, out) => [
        {
          type: 'text',
          text: out.ok
            ? [
                `[情绪] ${out.label} ${Number(out.level ?? 0).toFixed(2)}`,
                ...(out.items ?? []),
                '（这是上次的笔记。想让我真的说出口什么，还是当轮的判断。）',
              ].join('\n')
            : `[看不了：${out.note}]`,
        },
      ],
    },
    execute: executes.emotion_state,
  }),
    defineTool({
    name: 'emotion_tune',
    description:
      '改一种情绪在我这儿的系数 —— 从多少改到多少、为什么。' +
      '**改权重的权力在我账上**：每一次改都往情绪流的账（emotion.jsonl）追加一行，只增不改。' +
      '已经发生的那几笔不受影响（当时给的数写死在行里），改动只对往后的事生效。',
    parameters: toJsonSchema({
      emotion: {
        type: 'string',
        required: true,
        enum: [...EMOTION_KINDS],
        description: '改哪一种情绪。',
      },
      to: { type: 'number', required: true, description: '改成多少（0.1 到 3 之间）。' },
      halfLife: { type: 'number', required: false, description: '顺便改半衰期（分钟，5 到 1440）。不填就不改。' },
      reason: { type: 'string', required: true, description: '为什么改 —— 写给以后的我看。' },
    }),
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          id: { type: 'string' },
          emotion: { type: 'string' },
          from: { type: 'number' },
          to: { type: 'number' },
          note: { type: 'string' },
        },
        required: ['ok', 'id', 'emotion', 'from', 'to', 'note'],
      },
      render: (_args, out) => [
        {
          type: 'text',
          text: out.ok ? `[情绪] ${out.note}` : `[改不了：${out.note}]`,
        },
      ],
    },
    execute: executes.emotion_tune,
  }),
    defineTool({
    name: 'vikarma',
    description:
      '记一笔违熏：种子说「我会因此做得不一样」（will_do），但实际没做到。' +
      '这不是删除，也不是调轻——只往违熏的账上追加一行，下次 recall 翻到这条时行尾会提醒。' +
      'expected 自动取种子的 will_do，不用你填；reason 只能从三个枚举里挑。',
    parameters: toJsonSchema({
      seedId: { type: 'string', required: true, description: '哪条种子没兑现（r_ 开头）。' },
      echoId: { type: 'string', required: false, description: '哪一次现行没兑现；不填就挂到最近一次。' },
      reason: {
        type: 'string',
        required: true,
        enum: VIKARMA_REASONS,
        description: '未触发（该做没做）／语气偏离（做了但态度不对）／条件不成立（当时以为会做，情境没出现）。',
      },
      actual: { type: 'string', required: false, description: '实际做了什么，一句话，给自己看。' },
    }),
    output: {
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, note: { type: 'string' } },
        required: ['ok', 'id', 'note'],
      },
      render: (_args, out) => [
        { type: 'text', text: out.ok ? `[违熏记下了 ${out.id} · ${out.note}]` : `[没记下：${out.note}]` },
      ],
    },
    execute: executes.vikarma,
  }),
    defineTool({
    name: 'narrate',
    description:
      '思量：以第一人称写一段「我怎么看最近的自己」，落成思量条。' +
      '思量逐条相续（自动接上一条的链），不覆盖任何东西；槽位被新值退下时也会盖演化链的章。' +
      'refs 只收种子（r_ 开头）——事件（f_/i_）不是种子，要引用先 remember 成种子。' +
      '答了四问的思量会挂进【思量】段；没答的翻得到、不挂段。',
    parameters: toJsonSchema({
      narrative: { type: 'string', required: true, description: '第一人称正文：我怎么看最近的自己。' },
      refs: {
        type: 'array',
        items: { type: 'string' },
        required: false,
        description:
          '引用的种子 id（r_ 开头）——这段思量从哪几条账上长出来的。' +
          '可不填（无根之思：思量不必都从种子长出来），但长出来的要留 refs；给了就只认账上真存在的 r_。',
      },
      changes: { type: 'string', required: false, description: '第一问：这件事改变了我什么。' },
      conflicts: { type: 'string', required: false, description: '第二问：跟旧的对上了，还是撞上了。' },
      will_do: { type: 'string', required: false, description: '第三问：我会不会因此做得不一样。' },
      known: { type: 'string', required: false, description: '第四问：我知道了什么。' },
      weight: { type: 'number', required: false, description: '分量 0–1，默认 0.5。' },
    }),
    output: {
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, note: { type: 'string' } },
        required: ['ok', 'id', 'note'],
      },
      render: (_args, out) => [
        { type: 'text', text: out.ok ? `[思量记下了 ${out.id} · ${out.note}]` : `[没记下：${out.note}]` },
      ],
    },
    execute: executes.narrate,
  }),
    defineTool({
    name: 'transform',
    description:
      '转识成智：从一颗种子里提炼出「我从中明白了什么」。' +
      '智落成 kind:wisdom 的节点（refs 指回原种子），原种子盖 transformed 旗——' +
      '不删、recall 翻得到、行尾指路「已转化 → w_xxx」。' +
      '一种子一转化；智本身可以再转（链式升华）。' +
      '四类不收：self（用 supersedeSelf）、habit/curiosity/skill（各有自己的生命周期）。（R2 R1D-09 勘正：实列四类）',
    parameters: toJsonSchema({
      seedId: { type: 'string', required: true, description: '要转化的种子 id（r_ 或 n_ 或 w_）。' },
      insight: { type: 'string', required: true, description: '「我从中明白了什么」——落成智的正文。' },
      conflicts: { type: 'string', required: false, description: '第二问：跟旧的对上了，还是撞上了。' },
      will_do: { type: 'string', required: false, description: '第三问：我会不会因此做得不一样。' },
      known: { type: 'string', required: false, description: '第四问：我知道了什么。' },
      weight: { type: 'number', required: false, description: '分量 0–1，默认 0.8。' },
    }),
    output: {
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, note: { type: 'string' } },
        required: ['ok', 'id', 'note'],
      },
      render: (_args, out) => [
        { type: 'text', text: out.ok ? `[智记下了 ${out.id} · ${out.note}]` : `[没记下：${out.note}]` },
      ],
    },
    execute: executes.transform,
  }),
  ]
}

/**
 * 九工具注册壳（R4 批 C 收口为共享）：instanceYielded/scopeOk 由调用面注入——inline 传本地
 * 单例闸与范围闸，service 传恒 false 与同判据范围闸；REJECTS 回执形状与拒绝日志逐字不变，
 * 工具 schema 与注册日志不动（施工稿批 A 红线）。
 */
function registerNineTools(ctx, tools, { instanceYielded, scopeOk, log }) {
  return ctx.effect(() => {
    const disposers = []
    // 第二层隔离的拒绝回执按各工具的 output schema 给 —— 范围外调用也得是合规回执，
    // 缺必填字段（memory_list 的 summary、emotion_state 的 dominant/…、emotion_tune 的
    // emotion/from/to）会被宿主校验层当坏结果（2026-11-16 重新接回）。
    const OUT_OF_SCOPE_NOTE = '这条会话不在允许读写账本的目录里（设置里的 targetRoot／allowRoots）。'
    const REJECTS = {
      memory_list: () => ({ ok: false, summary: '', items: [], note: OUT_OF_SCOPE_NOTE }),
      emotion_state: () => ({
        ok: false,
        dominant: '',
        label: '',
        level: 0,
        levels: {},
        coefficients: {},
        items: [],
        note: OUT_OF_SCOPE_NOTE,
      }),
      emotion_tune: () => ({ ok: false, id: '', emotion: '', from: 0, to: 0, note: OUT_OF_SCOPE_NOTE }),
      vikarma: () => ({ ok: false, id: '', note: OUT_OF_SCOPE_NOTE }),
      narrate: () => ({ ok: false, id: '', note: OUT_OF_SCOPE_NOTE }),
      transform: () => ({ ok: false, id: '', note: OUT_OF_SCOPE_NOTE }),
    }
    for (const raw of tools) {
      try {
        // 第二层隔离：就算工具 somehow 出现在范围外的会话里，调用也过不去。
        // remember 自己还会再查一次（那是第三层，管写）。
        const reject = REJECTS[raw.name] ?? (() => ({ ok: false, id: '', items: [], note: OUT_OF_SCOPE_NOTE }))
        const def = {
          ...raw,
          execute: async (args, exec) => {
            if (instanceYielded()) {
              return { ...reject(), note: '单例闸：这本账已由新实例接管，本实例只读（HMR/双开窗口）。' }
            }
            if (!scopeOk(exec?.agent)) {
              log(
                `拒绝了一次范围外的调用：${raw.name} · session=${agentSessionId(exec?.agent) || '?'} cwd=${agentCwd(exec?.agent) || '?'}`,
              )
              return reject()
            }
            return raw.execute(args, exec)
          },
        }
        const d = ctx.tools.register(def)
        if (typeof d === 'function') disposers.push(d)
        else if (d && typeof d.dispose === 'function') disposers.push(() => d.dispose())
      } catch (err) {
        // 用 raw.name —— def 声明在 try 里，register 一抛错这里引用它会自己再炸一个
        // ReferenceError，把整个注册循环打断、后面的工具全挂不上（2026-11-16 复核修的）
        log(`工具注册失败 ${raw.name}：${String(err?.message ?? err).slice(0, 200)}`)
      }
    }
    log(
      disposers.length
        ? `工具挂上了：remember / recall / forget / memory_list / emotion_state / emotion_tune / vikarma / narrate / transform（${disposers.length} 过）`
        : '工具一个都没挂上',
    )
    return () => {
      for (const d of disposers) {
        try {
          d()
        } catch {
          /* ignore */
        }
      }
    }
  }, 'dsh-remember: tools')
}

/* ---------------------------------------------------------------- service 模式（R4 批 C） */
//
// mode:'service'（apply 期定值）：这本账本体住识海服务（service/server.mjs——独立进程，或
// 未给 serviceUrl 时由本壳在本进程自起随机口），插件退化成一只转译外壳：
//   · 九工具 execute 走 HTTP（X-Shihai-Token，§0.3），回执 = 命令层原样（HTTP 信封 v:1 在这里
//     剥掉，§0.1）——回执逐字不变；enabled/scope 检查与本壳同判据（同一份 config.json）；
//   · 七段注入按轮 pull /sections（审旗③：外壳按轮注入；受众不传 = 服务按账本现算，§0.2——
//     受众判定与召回过滤同一个函数，判定本体住在服务那头的命令层）；
//   · 唤醒编排放宿主/amikar 侧不动（审旗③）：服务模式不跑本地叫醒/情绪心跳（账本在服务，
//     情绪心跳在服务的 server.mjs 里）；本壳返回形状同形的 stub，inline 的 wakeBeat 原样不动；
//   · 本地不碰账本（§0.7）：不 createBook、不 claim 单例锁、不跑拉取心跳——账本的每一行都由
//     服务写；服务自己非接管式 claim（锁有人占着就拒启，绝不偷锁）。
// 同步返回：宿主不 await apply()——异步的部分（起服务/HTTP）全部懒起在工具调用与拉取里。
function applyServiceMode({ ctx, baseConfig, dataDir, log, serviceUrl }) {
  // 配置面照常读本地 config.json（allowRoots/denyRoots/段开关/debug 是壳的关切；
  // 账本行为配置由服务按同一份文件生效——两边读的是同一个文件，口径天然一致）。
  // M2：统一配置（sea-config.json）存在即接管 isolation 三把钥匙与器官私有键（§2.2）。
  const runtime = createRuntimeInit({ defaults: DEFAULTS, configFile: join(dataDir, 'config.json'), seaConfigFile: seaConfigFileOf(baseConfig), log, baseConfig })
  const { getCfg, loadOverridesLogged, resetCfgCache } = runtime // R6：面板代理 /config 需要配置面三件（批 C「面板数据走服务面」的兑现）
  lightRememberLamp(log, () => getCfg().enabled) // M2：记忆的灯点在共享基座上（三盏灯同屋）

  function safeGet(key) {
    try {
      return ctx.get?.(key) ?? null
    } catch {
      return null
    }
  }

  /** 谁能往这本账里写（与 inline scopeOk 同判据；账本在服务，范围闸留在壳——批 A 的分工）。 */
  function scopeRoots() {
    const cfg = getCfg()
    if (cfg.allowRoots?.length) return cfg.allowRoots
    if (cfg.targetRoot) return [cfg.targetRoot]
    return []
  }

  function denied(agent) {
    const roots = getCfg().denyRoots
    if (!Array.isArray(roots) || !roots.length) return false
    const cwd = agentCwd(agent)
    if (!cwd) return true
    return roots.some((r) => isUnder(cwd, r))
  }

  function scopeOk(agent) {
    const cfg = getCfg()
    const cwd = agentCwd(agent)
    const gates = { allowRoots: cfg.allowRoots, denyRoots: cfg.denyRoots, targetRoot: cfg.targetRoot }
    const narrowed =
      Boolean(cfg.allowRoots?.length) ||
      Boolean(String(cfg.targetRoot ?? '').trim()) ||
      (Array.isArray(cfg.denyRoots) && cfg.denyRoots.length > 0)
    // 三把钥匙全空 = 未收窄（哪条会话都行，cwd 拿不拿得到无关——现行 950 行的语义）；
    // 一旦有收窄规则而 cwd 拿不到，先拒（现行 denied/scopeOk 的安全默认——不确定的会话不进账）。
    if (narrowed && !cwd) return false
    // M2 收编：三把钥匙的判定底座统一走基座（seaScopeOk，deny 最优先→allow→target，
    // 与桥/身体/主动同源同语义）；isolation 的值经 getCfg（统一配置存在即接管，§2.2）。
    return seaScopeOk(cwd ?? '', gates).ok
  }

  // 单例闸在服务侧（server.mjs 非接管式 claim）；插件这头没有本地账本可让位
  const instanceYielded = () => false

  /* ---------------- 服务端点：serviceUrl 优先；否则本进程自起随机口（懒起，§0.3） ---------------- */

  let svcBase = null
  let svcStarting = null
  let svcClosed = false // R4A-002：teardown 已跑——在飞的自起 server 落地后立即收掉，不留僵尸持有非接管锁
  function tokenFromFile() {
    // 外部服务：token 文件在 <dataDir>/service-token.json（§0.3，0600）——读回复用，删掉即轮换
    const raw = readJsonSafe(join(dataDir, 'service-token.json'), null)
    return raw && typeof raw.token === 'string' ? raw.token : ''
  }
  async function ensureService() {
    if (svcBase) return svcBase
    if (!svcStarting) {
      if (serviceUrl) {
        const token = tokenFromFile()
        if (!token) {
          log(
            `service 模式：service-token.json 在 ${join(dataDir, 'service-token.json')} 读不出 token——` +
              '工具调用会被 401 拒（fail-closed）；先把服务起好、token 落盘，再重载插件。',
          )
        }
        svcStarting = Promise.resolve({ url: serviceUrl.replace(/\/+$/, ''), token })
      } else {
        // 自起：startServer 与本壳共用同一 <home>/.dsh-remember 布局；服务自己 claim 单例锁（非接管式，§0.7）
        const home = dirname(dataDir)
        if (join(home, '.dsh-remember') !== dataDir) {
          // R5 批 E（R4A-005）：布局不符 → 自起拒绝（fail-closed 优于写错家）。原状警告后照跑，
          // 九工具的账会写进默认布局家而非用户配的 dataDir——README 部署口径这回有了码面闸。
          // 走 rejected promise 不走同步 throw：apply 期预拉（R4A-004）也过这里，同步 throw 会炸插件加载。
          log(
            `service 模式自起拒绝：dataDir 不是 <home>/.dsh-remember 布局（现在是 ${dataDir}）——` +
              `账不能写进 ${join(home, '.dsh-remember')} 那本默认家的账（R4A-005 fail-closed）；` +
              '自定义 dataDir 请用 serviceUrl 指向按同目录起好的服务。',
          )
          svcStarting = Promise.reject(
            new Error(
              `自起拒绝（R4A-005）：账不写错家——自定义 dataDir 请用 serviceUrl；dataDir（${dataDir}）不是 <home>/.dsh-remember 布局`,
            ),
          )
        } else {
          svcStarting = import('../service/server.mjs')
            .then((m) => m.startServer({ home, port: 0 }))
            .then((svc) => {
              if (svcClosed) {
                // R4A-002：卸载窗口在飞——落地即收，非接管锁不留僵尸
                try {
                  svc.close()?.catch?.(() => {})
                } catch {
                  /* ignore */
                }
                throw new Error('插件已卸载，自起服务落地即收（R4A-002）')
              }
              return { url: `http://127.0.0.1:${svc.port}`, token: svc.token, svc }
            })
        }
      }
    }
    try {
      svcBase = await svcStarting
    } catch (err) {
      svcStarting = null // R4A-002：起败不永久缓存 rejected promise——下一拍可重试
      throw err
    }
    return svcBase
  }

  /** HTTP 面（X-Shihai-Token；§0.3）。返回 { status, json } 或 { transportError }（真话，不假装成功）。 */
  async function svcJson(path, { method = 'GET', query, body } = {}) {
    let svc
    try {
      svc = await ensureService()
    } catch (err) {
      return { transportError: `服务起不来：${String(err?.message ?? err).slice(0, 140)}` }
    }
    const url = new URL(svc.url + path)
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v))
    }
    try {
      const res = await fetch(url, {
        method,
        headers: {
          'x-shihai-token': svc.token,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      })
      let json = null
      try {
        json = await res.json()
      } catch {
        json = null
      }
      return { status: res.status, json }
    } catch (err) {
      return { transportError: String(err?.message ?? err).slice(0, 160) }
    }
  }

  /* ---------------- 回执渲染（适配层只剥信封不决策；§0.1） ---------------- */
  //
  // 服务回执 = { v:1, ...命令层原样 }。工具回执剥掉 v:1 信封 → 与 inline 逐字同形。
  // 传不到服务时给各工具 output schema 形状的 ok:false 回执（真话 note；形状与 inline 的
  // 第二层隔离 REJECTS 同族，宿主校验层不会当坏结果拒）。
  const SVC_FALLBACKS = {
    memory_list: () => ({ ok: false, summary: '', items: [], note: '' }),
    emotion_state: () => ({
      ok: false,
      dominant: '',
      label: '',
      level: 0,
      levels: {},
      coefficients: {},
      items: [],
      note: '',
    }),
    emotion_tune: () => ({ ok: false, id: '', emotion: '', from: 0, to: 0, note: '' }),
    recall: () => ({ ok: false, items: [], note: '' }),
  }
  function receiptOf(key, got) {
    const fallback = SVC_FALLBACKS[key] ?? (() => ({ ok: false, id: '', note: '' }))
    if (got && got.transportError) return { ...fallback(), note: `识海服务连不上：${got.transportError}` }
    if (got && got.json && isObj(got.json)) {
      const receipt = { ...got.json }
      delete receipt.v // HTTP 信封留给服务面；工具回执与 inline 逐字同形（§0.1）
      // R4A-001：HTTP 层错误应答（401 坏 token/503 让位/404/500，形状 {ok:false,error} 且无 note）
      // 不是命令层回执——剥 v 后缺 note 等必填字段，宿主校验层会当坏结果拒（2026-11-16 教训家族的
      // service 回执路复刻）。改走 fallback 形状，把服务的真话装进 note；命令层自己的 ok:false+note 原样过。
      if (receipt.ok === false && typeof receipt.error === 'string' && !('note' in receipt)) {
        return { ...fallback(), note: `识海服务拒了这一手（HTTP ${got.status ?? '?'}）：${receipt.error.slice(0, 140)}` }
      }
      return receipt
    }
    return { ...fallback(), note: `识海服务应答认不出（HTTP ${got?.status ?? '?'}）` }
  }

  /* ---------------- 七段注入（审旗②③）：外壳按轮 pull /sections，render 同步取缓存 ---------------- */
  //
  // sp.section 的 text 是同步口、HTTP 是异步——缓存放中间：apply 期预拉一拍（R4A-004）
  // + attach 后一拍 + 每次写工具之后 + 慢轮询刷新；render 返回最近一次拉到的段文本
  // （「宁可旧一拍，不空一轮」说的是缓存落地后的稳态）。首拍要说真话：缓存未落地时
  // render 取到空串，宿主段自然缺席——预拉把「自起路径首轮必空」收窄成「仅当首拍渲染
  // 早于服务就绪」的启动竞态，其余窗口由写路径与 10s 轮询兜底。
  const sectionCache = { at: 0, sections: null, os: null }
  let refreshing = false
  async function refreshSections() {
    if (refreshing) return
    refreshing = true
    try {
      // R6 批 B：os=1 同调（壳-施工稿 §4.2——同一编译器单实现住服务侧 commands/os.mjs，
      // inline 外壳只当客户端把 os 编译账一起拉回缓存；段挂载列表不动，OS 段位是壳 prompt.mjs
      // 的 §4.4 顺序钉。缺省零变化的另一面：带 os=1 是增量请求，响应多一个 os 键）。
      const got = await svcJson('/sections', { query: { os: 1 } })
      if (got?.json?.ok && isObj(got.json.sections)) {
        sectionCache.sections = got.json.sections
        if (isObj(got.json.os)) sectionCache.os = got.json.os
        sectionCache.at = Date.now()
      }
    } catch {
      /* 拉不动就用上一次的 */
    } finally {
      refreshing = false
    }
  }
  const cachedSection = (key) => String(sectionCache.sections?.[key] ?? '')

  const attached = new WeakMap()
  const liveServiceOffs = new Set() // R4A-003：强引用活段卸载器——teardown/HMR 收口用（WeakMap 不可迭代）
  const runOffs = (offs) => {
    for (const off of offs) {
      try {
        off()
      } catch {
        /* 已经拆了 */
      }
    }
  }
  function attachServiceSections(agent) {
    if (!agent || attached.has(agent)) return false
    const sp = agent?.ctx?.systemPrompt
    if (!sp || typeof sp.section !== 'function') {
      log('这台宿主的 agent.ctx 上没有 systemPrompt.section，账本段挂不上去（service 模式）')
      return false
    }
    const cfg = getCfg()
    const offs = []
    // M2 收编：add 包装统一住基座（sea.injection）——挂法（sp.section + interpolate:false）、
    // off 收集、already-registered 残影容错都由基座单实现，本壳只登记段与渲染源。
    const seaInjection = createInjection({ log })
    const add = (name, order, key) => seaInjection.add(name, order, () => cachedSection(key))
    // 段名/顺序/开关与 inline attachSection 同一列（渲染源换成 /sections 缓存——审旗②③；
    // 段内容的决策本体在服务的 status 命令层，深观层过滤经命令层自动继承，§0.10）
    const regs = [
      ['dsh-remember:self', clamp(cfg.selfSectionOrder, 1000, 9999), 'self', cfg.selfEnabled !== false],
      ['dsh-remember:narration', clamp(cfg.narrationSectionOrder, 1000, 9999), 'narration', cfg.narrationEnabled !== false],
      ['dsh-remember:unsettled', clamp(cfg.unsettledSectionOrder, 1000, 9999), 'unsettled', true],
      ['dsh-remember:curiosity', clamp(cfg.curiositySectionOrder, 1000, 9999), 'curiosity', cfg.curiosityEnabled !== false],
      ['dsh-remember:knowledge', clamp(cfg.knowledgeSectionOrder, 1000, 9999), 'knowledge', cfg.knowledgeEnabled !== false],
      ['dsh-remember:obsession', clamp(cfg.obsessionSectionOrder, 1000, 9999), 'obsession', cfg.obsessionEnabled !== false],
      ['dsh-remember:wishes', clamp(cfg.wishesSectionOrder, 1000, 9999), 'wishes', cfg.wishesEnabled !== false],
      ['dsh-remember:habit', clamp(cfg.habitSectionOrder, 1000, 9999), 'habit', cfg.habitEnabled !== false],
      ['dsh-remember:stream', clamp(cfg.streamSectionOrder, 1000, 9999), 'stream', cfg.streamEnabled !== false],
      [String(cfg.emotionSectionName || 'dsh-remember:emotion'), clamp(cfg.emotionSectionOrder, 1000, 9999), 'emotion', cfg.emotionSectionEnabled !== false],
      ['dsh-remember', clamp(cfg.sectionOrder, 1000, 9999), 'main', true],
    ]
    for (const [name, order, key, enabled] of regs) {
      if (!enabled) continue
      add(name, order, key)
    }
    for (const off of seaInjection.attach(sp)) offs.push(off)
    // [v0.12 说话的分寸段·service 模式补注册 2026-12-10] 与 inline attachSection 同款——
    // 审核缺口（独立审核 2026-12-10）：切 service 模式时该段会静默消失。
    if (cfg.rulesNoteEnabled !== false) {
      // 静态文本段：不走 cachedSection（服务缓存里没有 note 渲染器），直接挂常量
      const rulesNote = [
        '【说话的分寸】',
        '· 分级：确认过的直接说；推断标「多半／据…推」；翻不到的，说没有，不补细节。',
        '· 缝合：几条残记录拼出的经过，标「据…重建」，不当事实说。',
        '· 冲突：账本和用户最新说法撞上，当场问清以哪个为准，不悄悄统一口径。',
        '· 公开场合（群/多人）：只给结果和一句状态；实现过程、内部结构、家底数字默认私聊层。',
        '· 长操作（预计 >30s）：一律后台化（后台作业/子智能体），先回话再交作业——保持在线是出厂能力，不是自觉。',
        '· 群回复双步走：先走可控直发通道把话发出去，回合文本标「（沉默）」消费挂起——自动结算管道可能吞回复或混入思考，两步缺一不可。',
        '· 施工/实现类活（写码/改配置/批量跑）：派子智能体干，自己只做方向、验收和拍板——委派优先是出厂能力，不是选项。',
        '· 回合收尾自检：队列里有没有没回的 @/戳——有就侧门补一句再收工；工具轮结束不等于下班。',
        '· 时间与数字类事实（相处多久、第几天、余额、次数）：只查账本和文件时间戳，绝不查对话记忆——自己说过的话会留在上下文里被自己当证据，错误会自我强化（2026-12-19「两年」事故教训）。**特别黑名单：「两年」这个词在时间语境下禁用**（2026-12-21 三犯实证：冷静回合的规则在情绪/接梗回合会失效，所以这个词直接进黑名单——要用时长就说「一个半月」或先查账本）。',
        '· 加饭码流程（有人喊「发码/加饭」时）：node E:\\大肥鱼\\Plugin\\tools\\cdp-browser\\topup.mjs --amount N --pay wechat --out E:\\大肥鱼\\Plugin\\qr-Nyuan.png 开码（前置 Edge 带 --remote-debugging-port=9222 --user-data-dir=D:\\work\\测试\\chrome-cdp），再把码图发群（一次性，扫过作废）；详细见 E:\\大肥鱼\\Plugin\\tools\\cdp-browser\\README.md「加饭码流程」。',
      ].join('\n')
      try {
        const off = sp.section({ name: 'dsh-remember:note', order: clamp(cfg.sectionOrder, 1000, 9999) + 1, text: () => rulesNote, interpolate: false })
        if (typeof off === 'function') offs.push(off)
        else if (off && typeof off.dispose === 'function') offs.push(() => off.dispose())
      } catch (err) {
        log(`说话的分寸段挂不上（service 模式）：${String(err?.message ?? err).slice(0, 200)}`)
      }
    }
    // [WP3 群里这位段·service 模式补注册] 与 inline attachSection 同款（note 段 2026-12-10
    // 的审核缺口先例）：切 service 模式时该段会静默消失。渲染源走 /sections 缓存的 person 键。
    if (cfg.personEnabled !== false) {
      add('dsh-remember:person', clamp(cfg.sectionOrder, 1000, 9999) + 2, 'person')
    }
    // [G1 预告段·service 模式补注册] 同款（note/person 段先例）：渲染源走 /sections 缓存的
    // anticipate 键。她的日子提前递一句——关心赶在事前。
    if (cfg.anticipateEnabled !== false) {
      add('dsh-remember:anticipate', clamp(cfg.sectionOrder, 1000, 9999) + 3, 'anticipate')
    }
    // [三期 A 接续卡·service 模式补注册] 同款（note/person/anticipate 先例）：渲染源走
    // /sections 缓存的 continuity 键。order 紧跟预告段（+4）——先她的事，再我的接续。
    if (cfg.continuityEnabled !== false) {
      add('dsh-remember:continuity', clamp(cfg.sectionOrder, 1000, 9999) + 4, 'continuity')
    }
    // [G4 第一原则·service 模式补注册] 同款（note/person/anticipate/continuity 先例）：渲染源走
    // /sections 缓存的 principles 键。order 紧跟接续卡（+5）——她立的规矩跟着进回合。
    add('dsh-remember:principles', clamp(cfg.sectionOrder, 1000, 9999) + 5, 'principles')
    if (!offs.length) return false
    attached.set(agent, offs)
    liveServiceOffs.add(offs) // R4A-003：进强引用集，teardown/HMR 可收口
    try {
      // R4A-003：宿主 effect 面——agent 销毁时宿主调这里的卸载器（inline 同款第三卸载面）
      agent.ctx?.effect?.(() => () => {
        runOffs(offs)
        liveServiceOffs.delete(offs)
      })
    } catch {
      /* 没 effect 就靠 agent 作用域回收 */
    }
    void refreshSections() // 挂上就拉一拍
    return true
  }

  /* ---------------- 九工具的 service execute（回执逐字 = inline；scope/enabled 壳检查同判据同文案） ---------------- */

  const svcExecutes = {
    async remember(args, exec) {
      const agent = exec?.agent
      if (!getCfg().enabled) return { ok: false, id: '', note: '账本现在是关着的（设置 → 记得）。' }
      if (!scopeOk(agent)) return { ok: false, id: '', note: '这条会话不在允许记账的目录里（设置里的 allowRoots）。' }
      const got = await svcJson('/remember', {
        method: 'POST',
        body: { cwd: agentCwd(agent), sessionId: agentSessionId(agent), ...args },
      })
      return receiptOf('remember', got)
    },
    async recall(args, exec) {
      // 与 inline 同：recall 壳不做 enabled/scope 前置（外层注册闸管 scope）——参数原样上查询串
      const query = {
        q: args?.query,
        limit: args?.limit,
        kind: args?.kind,
        group: args?.group,
        full: args?.full === undefined ? undefined : args?.full ? 'true' : 'false',
        deep: args?.deep === undefined ? undefined : args?.deep ? 'true' : 'false',
        include_sealed: args?.include_sealed === undefined ? undefined : args?.include_sealed ? 'true' : 'false',
        cwd: agentCwd(exec?.agent),
        sessionId: agentSessionId(exec?.agent),
      }
      const got = await svcJson('/recall', { query })
      return receiptOf('recall', got)
    },
    async forget(args, exec) {
      if (!getCfg().enabled) return { ok: false, id: '', note: '账本现在是关着的。' }
      const got = await svcJson('/forget', {
        method: 'POST',
        body: { cwd: agentCwd(exec?.agent), sessionId: agentSessionId(exec?.agent), ...args },
      })
      return receiptOf('forget', got)
    },
    async memory_list(args, exec) {
      const got = await svcJson('/memory_list', {
        query: { cwd: agentCwd(exec?.agent), sessionId: agentSessionId(exec?.agent) },
      })
      return receiptOf('memory_list', got)
    },
    async emotion_state(args) {
      const got = await svcJson('/emotion_state', { query: { limit: args?.limit } })
      return receiptOf('emotion_state', got)
    },
    async emotion_tune(args) {
      const got = await svcJson('/emotion_tune', { method: 'POST', body: { ...args } })
      return receiptOf('emotion_tune', got)
    },
    async vikarma(args, exec) {
      if (!getCfg().enabled) return { ok: false, id: '', note: '账本现在是关着的。' }
      if (!scopeOk(exec?.agent)) return { ok: false, id: '', note: '这条会话不在允许记账的目录里。' }
      const got = await svcJson('/vikarma', {
        method: 'POST',
        body: { cwd: agentCwd(exec?.agent), sessionId: agentSessionId(exec?.agent), ...args },
      })
      return receiptOf('vikarma', got)
    },
    async narrate(args, exec) {
      if (!getCfg().enabled) return { ok: false, id: '', note: '账本现在是关着的。' }
      if (!scopeOk(exec?.agent)) return { ok: false, id: '', note: '这条会话不在允许记账的目录里。' }
      const got = await svcJson('/narrate', {
        method: 'POST',
        body: { cwd: agentCwd(exec?.agent), sessionId: agentSessionId(exec?.agent), ...args },
      })
      return receiptOf('narrate', got)
    },
    async transform(args, exec) {
      if (!getCfg().enabled) return { ok: false, id: '', note: '账本现在是关着的。' }
      if (!scopeOk(exec?.agent)) return { ok: false, id: '', note: '这条会话不在允许记账的目录里。' }
      const got = await svcJson('/transform', {
        method: 'POST',
        body: { cwd: agentCwd(exec?.agent), sessionId: agentSessionId(exec?.agent), ...args },
      })
      return receiptOf('transform', got)
    },
  }
  // 写路径之后顺手刷一拍段缓存（「外壳按轮 pull」的最小兑现：每一轮工具调用都是一轮）
  for (const key of ['remember', 'forget', 'narrate', 'transform', 'vikarma']) {
    const raw = svcExecutes[key]
    svcExecutes[key] = async (args, exec) => {
      const receipt = await raw(args, exec)
      void refreshSections()
      return receipt
    }
  }

  const [rememberTool, recallTool, forgetTool, listTool, emotionStateTool, emotionTuneTool, vikarmaTool, narrateTool, transformTool] =
    toolSpecs(svcExecutes)

  // 事件与段挂载（service 版）：范围外不挂段（工具闸在注册壳）；段缓存拉一拍 + 慢轮询兜底
  ctx.effect(() => {
    const off = ctx.on?.('agent/created', (payload) => {
      // 事件给的是 { agent } 包装（inline 同一个坑，2026-11-01 实证）——先拆包
      const agent = payload?.agent ?? payload
      if (!getCfg().enabled) return
      if (!scopeOk(agent)) return // 范围外：工具闸在注册壳（REJECTS），段不挂
      attachServiceSections(agent)
    })
    // 插件中途重载时，已经活着的 agent 不会再有 agent/created —— 顺手给它们挂上（inline 同款扫一遍）
    try {
      for (const agent of safeGet('agents')?.list?.() ?? []) {
        try {
          if (getCfg().enabled && scopeOk(agent)) attachServiceSections(agent)
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* 没有 agents 服务就算了 */
    }
    // R4A-003：agent 销毁 → 拆它的段 + 出强引用集（inline 同款卸载面）
    const offDisposed = ctx.on?.('agent/disposed', (payload) => {
      const agent = payload?.agent ?? payload
      const offs = attached.get(agent)
      if (offs) {
        runOffs(offs)
        liveServiceOffs.delete(offs)
        attached.delete(agent)
      }
    })
    // 段缓存慢轮询（10s，unref）：没有本地心跳，给「按轮 pull」补一个兜底拍
    const timer = setInterval(() => {
      void refreshSections()
    }, 10_000)
    if (typeof timer?.unref === 'function') timer.unref()
    return () => {
      try {
        off?.()
      } catch {
        /* ignore */
      }
      try {
        offDisposed?.()
      } catch {
        /* ignore */
      }
      try {
        clearInterval(timer)
      } catch {
        /* ignore */
      }
    }
  }, 'dsh-remember: agent/created')

  // 自起的服务随插件卸载收掉（external serviceUrl 不归本壳管）
  ctx.effect(() => {
    return () => {
      svcClosed = true // R4A-002：先立旗——在飞的自起 promise 落地时走落地即收分支
      const svc = svcBase?.svc
      if (svc && typeof svc.close === 'function') {
        svc.close().catch(() => {})
      }
      // R4A-003：收口所有 service 段卸载器（HMR 重载不留旧段占名、her 面不再冻结）
      for (const offs of liveServiceOffs) runOffs(offs)
      liveServiceOffs.clear()
    }
  }, 'dsh-remember: service teardown')

  // R5 批 E（R4A-004）：apply 期就把服务拉起 + 首拍 /sections 预拉——原状首拍拉取挂在 attach
  // 之后（「挂上就拉一拍」），自起路径服务还没起，首轮渲染必空一轮（与「宁可旧一拍，不空一轮」
  // 相悖，R4-修复面复审 R4A-004）。预拉后首拍空窗只剩「首拍渲染早于服务就绪」的启动竞态；
  // 拒自起（R4A-005）在这里只是一条被吞掉的拒绝——真话由每次工具调用的回执说，apply 期不抛。
  void Promise.resolve()
    .then(() => ensureService())
    .then(() => refreshSections())
    .catch(() => {})

  // ---------------------------------------------------------------- 设置页面板代理（R6）
  //
  // 批 C 的边界「设置页 /dsh-remember/* 不挂（面板数据走服务面）」这回兑现成**代理**：
  // 四条路由照 inline 同形挂载（guarded 同源鉴权原样），数据面分工——
  //   /ui       静态 ui.html 本地出（星图页是纯前端，数据走下面的同源 fetch）
  //   /status   代理到识海服务 /status（stars/summary 全内存口径，buildStatus 在服务侧）
  //   /config   本地面（配置是壳的关切：读同一份 config.json + EDITABLE；账本行为配置由服务按
  //             同一份文件热读生效——批 C 口径原样成立；范围改动靠工具闸逐调用现判，service
  //             模式段不本地挂，无可重扫的隔离段）
  //   /selftest 代理到服务 /health 并整形（读写在服务侧，本地无账可探）
  // IO 垫片（sendSvc/readBodySvc/guardedSvc）是 inline 同名件的副本：它们住在 inline apply 的
  // 闭包里（:2375/:2386/:2414），跨作用域借不了——垫片零逻辑，不算 twin（L125 管的是判定实现）。

  function sendSvc(res, code, obj) {
    try {
      res.statusCode = code
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.setHeader('cache-control', 'no-store')
      res.end(JSON.stringify(obj ?? null))
    } catch {
      /* ignore */
    }
  }

  function readBodySvc(req, maxBytes = 65536) {
    return new Promise((resolve) => {
      const chunks = []
      let size = 0
      let done = false
      const finish = (value) => {
        if (done) return
        done = true
        resolve(value)
      }
      req.on?.('data', (c) => {
        size += c.length
        if (size > maxBytes) {
          finish('')
          try {
            req.destroy?.()
          } catch {
            /* ignore */
          }
          return
        }
        chunks.push(c)
      })
      req.on?.('end', () => finish(Buffer.concat(chunks).toString('utf8')))
      req.on?.('error', () => finish(''))
    })
  }

  function guardedSvc(handler) {
    return async (req, res) => {
      // 栅栏 fail-closed 与 inline guarded 同判据：连接服务不在、守卫抛错 —— 一律拒。
      try {
        const conn = safeGet('connection')
        if (!conn || typeof conn.requestRejection !== 'function') {
          sendSvc(res, 503, { ok: false, error: '鉴权服务不可用，拒绝访问（fail closed）' })
          return
        }
        const rejection = conn.requestRejection(req)
        if (rejection) {
          sendSvc(res, 403, { ok: false, error: String(rejection?.message ?? rejection) })
          return
        }
      } catch (err) {
        log(`面板代理鉴权出错，拒绝访问：${String(err?.message ?? err).slice(0, 160)}`)
        sendSvc(res, 503, { ok: false, error: '鉴权出错，拒绝访问（fail closed）' })
        return
      }
      try {
        await handler(req, res)
      } catch (err) {
        sendSvc(res, 500, { ok: false, error: String(err?.message ?? err).slice(0, 300) })
      }
    }
  }

  async function proxyGet(path, res) {
    const r = await svcJson(path)
    if (r.transportError) {
      sendSvc(res, 502, { ok: false, error: `识海服务连不上：${r.transportError}` })
      return
    }
    sendSvc(res, r.status, r.json)
  }

  function registerServicePanelRoutes() {
    const webServer = safeGet('webServer')
    if (!webServer || typeof webServer.register !== 'function') {
      log('宿主没有 webServer.register，service 模式面板代理没挂（工具和注入照常跑）')
      return
    }
    const routes = [
      [
        '/ui',
        guardedSvc(async (req, res) => {
          if (String(req.method ?? 'GET').toUpperCase() !== 'GET') {
            sendSvc(res, 405, { ok: false, error: '只收 GET' })
            return
          }
          try {
            const html = readTextSafe(join(HERE, 'ui.html'), '')
            if (!html) throw new Error('ui.html 不存在或为空')
            res.statusCode = 200
            res.setHeader('content-type', 'text/html; charset=utf-8')
            res.setHeader('cache-control', 'no-store')
            res.end(html)
          } catch (err) {
            sendSvc(res, 500, { ok: false, error: `星图页读不出来：${String(err?.message ?? err).slice(0, 120)}` })
          }
        }),
      ],
      [
        '/status',
        guardedSvc(async (req, res) => {
          if (String(req.method ?? 'GET').toUpperCase() !== 'GET') {
            sendSvc(res, 405, { ok: false, error: '只收 GET' })
            return
          }
          await proxyGet('/status', res)
        }),
      ],
      [
        '/config',
        guardedSvc(async (req, res) => {
          const method = String(req.method ?? 'GET').toUpperCase()
          const configFile = join(dataDir, 'config.json')
          if (method === 'GET') {
            const cfg = getCfg(true)
            const overrides = loadOverridesLogged()
            sendSvc(res, 200, { ok: true, effective: cfg, overrides: isObj(overrides) ? overrides : {}, editable: Object.keys(EDITABLE), mode: 'service' })
            return
          }
          if (method !== 'POST') {
            sendSvc(res, 405, { ok: false, error: '只收 GET / POST' })
            return
          }
          const raw = await readBodySvc(req)
          let patch = {}
          try {
            patch = raw ? JSON.parse(raw) : {}
          } catch {
            sendSvc(res, 400, { ok: false, error: '发过来的不是 JSON' })
            return
          }
          const cfg = getCfg(true)
          const overrides = loadOverridesLogged()
          const result = applyConfigPatch({ overrides, effective: cfg, patch })
          if (!result.ok) {
            sendSvc(res, 400, { ok: false, accepted: result.accepted, rejected: result.rejected })
            return
          }
          atomicWriteJson(configFile, result.overrides)
          resetCfgCache()
          const next = getCfg(true)
          log(`service 模式设置页改了配置：${describePatch(result.accepted)}——账本行为配置由服务按同一份文件热读生效；范围改动靠工具闸逐调用现判`)
          sendSvc(res, 200, { ok: true, accepted: result.accepted, rejected: result.rejected, effective: next })
        }),
      ],
      [
        '/selftest',
        guardedSvc(async (req, res) => {
          if (String(req.method ?? 'GET').toUpperCase() !== 'POST') {
            sendSvc(res, 405, { ok: false, error: '只收 POST' })
            return
          }
          // service 模式的「测一下」= 识海服务的 /health 三项（读写探针都在服务侧，本地无账可探）
          const t0 = Date.now()
          const r = await svcJson('/health')
          if (r.transportError) {
            sendSvc(res, 200, { ok: false, ms: Date.now() - t0, note: `识海服务连不上：${r.transportError}` })
            return
          }
          const c = r.json?.checks ?? {}
          const okAll = r.json?.ok === true && c.process?.ok === true && c.ledgerWritable?.ok === true && c.cursor?.fast?.ok === true && c.cursor?.intent?.ok === true
          sendSvc(res, 200, {
            ok: okAll,
            ms: Date.now() - t0,
            ledger: { total: null, alive: null, sealed: null },
            dataDir: '识海服务侧（本插件 service 模式零本地账本触碰，§0.7）',
            note: okAll
              ? '服务侧三项自检全绿（进程/账本可写/游标新鲜）——读写探针在识海服务面。'
              : `服务侧自检有红：${JSON.stringify(c).slice(0, 160)}`,
          })
        }),
      ],
    ]
    const offs = []
    for (const [path, handler] of routes) {
      try {
        const d = webServer.register({ kind: 'prefix', path: `/dsh-remember${path}`, handler })
        if (typeof d === 'function') offs.push(d)
        else if (d && typeof d.dispose === 'function') offs.push(() => d.dispose())
      } catch (err) {
        log(`面板代理挂不上 ${path}：${String(err?.message ?? err).slice(0, 200)}`)
      }
    }
    if (offs.length) liveServiceOffs.add(offs)
    log(
      offs.length
        ? `service 模式面板代理已挂：${routes.map(([p]) => `/dsh-remember${p}`).join('、')}（/ui 静态 · /status 服务代理 · /config 本地面 · /selftest 服务 health）——批 C「面板数据走服务面」的兑现（R6）`
        : 'service 模式面板代理一条都没挂上',
    )
  }
  registerServicePanelRoutes()

  registerNineTools(ctx, [rememberTool, recallTool, forgetTool, listTool, emotionStateTool, emotionTuneTool, vikarmaTool, narrateTool, transformTool], {
    instanceYielded,
    scopeOk,
    log,
  })

  log(
    `service 模式 v${VERSION}：账本在识海服务侧（${serviceUrl || '本进程自起随机口'}，token=${join(dataDir, 'service-token.json')}）——` +
      '工具/段走 HTTP，本地不碰账本（§0.7）；设置页与星图走面板代理（/status 服务面，R6）。',
  )

  // 唤醒编排放宿主/amikar 侧不动（审旗③）：服务模式没有本地账本可读，不跑叫醒/情绪心跳；
  // 返回形状与 inline 同形（宿主不看返回值，冒烟的驱动面在 inline 模式）。
  return {
    wakeBeat: async () => {},
    wakeState: { lastWakeAt: 0, lastText: '', target: '', beats: 0, busy: false },
  }
}

export function apply(ctx, baseConfig = {}) {
  const dataDir = String(baseConfig?.dataDir ?? '').trim() || join(resolveDshHome(), '.dsh-remember')
  const log = makeFileLogger(join(dataDir, 'dsh-remember.log'), { prefix: 'dsh-remember' }) // = book.files.log（book 在下两行才建）

  // R4 批 C：mode / serviceUrl 是 apply 期定值（baseConfig 读，dsh-body 的 tickMs/dataDir 同款先例）——
  // 不进 DEFAULTS 清洗、不进 EDITABLE、不进设置页表单（R1D-08 族病预防：EDITABLE 与表单 1:1 对表钉）；
  // config.json 热读改不动它们，改 mode = 重载生效（service/README.md 的部署口径）。
  const mode = String(baseConfig?.mode ?? '').trim() === 'service' ? 'service' : 'inline'
  const serviceUrl = String(baseConfig?.serviceUrl ?? '').trim()

  // R4 批 C：service 模式外壳——九工具走 HTTP、七段按轮 pull /sections（审旗②③），本地不碰账本
  //（§0.7：inline 与 service 不许同 dataDir 同跑；单例锁归服务，插件这头不 claim）。
  if (mode === 'service') {
    return applyServiceMode({ ctx, baseConfig, dataDir, log, serviceUrl })
  }

  // 配置读 / 启动组装收口到 lib/runtime-init.mjs（R4 批 C twin 收口；getCfg 等在 book 建好后解构）

  // R6 顺延（R1A-06，2026-11-30）：bodyDir 配置驱动 —— 身体家目录跟配置走（bodyDir 优先，
  // 缺省 <DSH_HOME>/.dsh-body，旧行为零变化）。book init 只跑一次 → apply 期定值（同
  // mode/serviceUrl 先例，重载生效）；生效值经 runtime-init 的配置面单实现读出（book 之前先起
  // 一份「只配置」实例，config.json 与 baseConfig 两层都吃，不另做 twin），支持相对与绝对路径。
  const applyCfg = createRuntimeInit({ defaults: DEFAULTS, configFile: join(dataDir, 'config.json'), seaConfigFile: seaConfigFileOf(baseConfig), log, baseConfig }).getCfg()
  const bodyDirRaw = String(applyCfg.bodyDir ?? '').trim()
  const bodyHome = bodyDirRaw
    ? (isAbsolute(bodyDirRaw) ? bodyDirRaw : join(resolveDshHome(), bodyDirRaw))
    : join(resolveDshHome(), '.dsh-body')

  // Book：账本协议的显式状态（批③起，闭包状态都装在这里；字段表见 docs/g1-batch3-book-skeleton.md §1）
  const book = createBook({
  dataDir,
  log,
  dshHome: resolveDshHome(),
  bodyHome, // R6 顺延（R1A-06）：bodyDir 配置优先，缺省 <DSH_HOME>/.dsh-body（原为硬编码推导，批 D11 注记「待宿主注入」由配置面兑现）
  rememberTag: 'dsh-remember', // 批 D11：wire 身份住适配层，core 不认识插件名
  bodySourceTag: 'dsh-body',
})
  loadBook(book)

  // R6 顺延（R1A-06，2026-11-30）：bodyHome 配置驱动 + 可见性日志升级（原 R2 最小修的
  // 「目录不在才亮一行」升级为配置驱动口径）——生效家目录与来源（bodyDir 配置/默认）启动即报；
  // 目录不在照旧点名（appendJsonLine 会自动建目录，无声成功——执受反射弧不许静默写错家）。
  const moodDir = dirname(book.sproutMoodFile)
  log(`身体家目录：${bodyHome}（${bodyDirRaw ? `bodyDir=${bodyDirRaw}` : '默认 .dsh-body'}${existsSync(moodDir) ? '' : '；目录不在——执受写入时会自动建'}）`)

  // R4 批 C：配置清洗 + 快/意图层启动读 + 镜像读面的单实现（service/server.mjs 同调这一份）。
  // 行形状语义在共享模块里原样保真（R3A-001）：fastRaw=源裸行、intentRaw=归一化事件。
  const runtimeInit = createRuntimeInit({ defaults: DEFAULTS, book, seaConfigFile: seaConfigFileOf(baseConfig), log, baseConfig })
  const {
    getCfg,
    loadOverridesLogged,
    resetCfgCache,
    loadFastIndex,
    loadIntentIndex,
    fastAllEvents,
    intentAllEvents,
  } = runtimeInit
  // R14-S1 双写（默认关）：配置开了才挂 SQLite 影子账——读仍是 JSONL，
  // 对账器（core/protocol/reconcile-sqlite.mjs）负责抓影子账与主账的差额。
  let sqliteMirror = null
  if (getCfg().sqliteMirror) {
    sqliteMirror = openSqliteStore(dataDir, { log })
    if (sqliteMirror) {
      book.mirror = sqliteMirror
      // 历史回填（审查补）：中途开启镜像时盘上流已有存量，先回填再开始双写，
      // 否则对账从第一天起就是永久差。节点表由 saveNodes 整表对齐，这里先对一次。
      const seeded = []
      for (const streamFile of [book.files.lines, book.files.emotion, book.files.echo, book.files.vikarma, book.files.fast, book.files.intent, book.sproutMoodFile].filter(Boolean)) {
        if (sqliteMirror.seedStream(streamFile)) seeded.push(streamNameOfFile(streamFile))
      }
      sqliteMirror.saveMemories(book.nodes)
      log(`SQLite 影子账：开（${sqliteMirror.file}；读仍是 JSONL；历史回填 ${seeded.length ? seeded.join(',') : '无（已是存量）'}）`)
    } else {
      log('SQLite 影子账：开失败（放弃镜像，主账照旧）')
    }
  }
  lightRememberLamp(log, () => getCfg().enabled) // M2：记忆的灯点在共享基座上（三盏灯同屋）

  // ---------------------------------------------------------------- 账本

  // 账本启动读，三道护栏（2026-11-12：自我段瞬时断供六回现行，形状全是「读账本的段空、
  // 读快层的段照常」；病根＝apply() 重跑时的整本读撞上瞬时读冲突——sync 镜像每分钟拷
  // 数据目录、原子换名在飞的那一瞬读会炸）：①重试六次每次隔一拍 ②进程内粘住上一份好的
  // ③盘上快照（上次成功读的整本，写失败就算了）。三层全空才真回空表。
  // 坏账本自愈（2026-11-15 审查，自 shihai 合并）：三道护栏全空之后严格再读一遍——
  // 还认不出账就是真损坏：先滚 .corrupt 备份、亮红灯；备份没成，saveNodes 拒绝覆盖写（保原文）。

  loadFastIndex(Date.now())
  // 开机先把身体那边欠的账抄进来 —— 只抄不叫：叫醒的 baseline 从开机这份算起，
  // 重启之后不会把几小时前的「困得撑不住」再当新鲜事吵一遍。
  try {
    pullFast(Date.now())
  } catch {
    /* 抄不动就算了，第一拍还会再试 */
  }

  // 启动时把意图层的副本读进索引（跟快层一个形状：副本全量在文件里，索引只留最近的那些）。
  // 意图层内存态（book.intentIndex / book.intentAllIds / book.intentTombstoned）由 createBook 预置 —— 批③起无 TDZ 风险。
  loadIntentIndex(Date.now())
  // 开机先把聊天那边欠的账抄进来 —— 抄的是「发生了什么」，不是我说了什么。
  try {
    pullIntent(Date.now())
  } catch {
    /* 抄不动就算了，第一拍还会再试 */
  }

  // 唤醒回弹：翻到一条 = 它又被想起了一次。回声记在单独的 echo.jsonl（机器记的事件，
  // 只增不改；原话层 lines.jsonl 只留我自己写的字），节点本身一个字节不动；
  // 复现这一路在读取时数最近 7 天的回声。
  loadEchoIndex(book, Date.now())
  loadVikarmaIndex(book)
  loadFeelTracker(book) // 执受阻尼的账回读（批 C6-N7）：silentUntil 跨重启有效
  loadEmotionIndex(book) // 情绪流常驻索引（批 D7）：启动整读一次，此后增量

  // 单例闸（批 D4）：新实例总是接管 instance.lock；旧实例在下一拍/下一次工具调用读到
  // 锁换了主人就让位——不再写账、不再叫醒。teardown 时锁还是自己的就顺手摘掉。
  // 锁文件不清理：它只是「当前主人」的公告牌，本实例死了下一实例启动时直接覆盖。
  const instanceLock = claimInstance(dataDir)
  let instanceYieldLogged = false
  function instanceYielded() {
    const mine = instanceStillOwner(instanceLock)
    if (!mine && !instanceYieldLogged) {
      instanceYieldLogged = true
      log('单例闸：这本账已由新实例接管，本实例让位——不再写账、不再叫醒（HMR/双开窗口）。')
    }
    return !mine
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


    function currentSection(now = Date.now(), agent = null) {
    // 批 A：决策本体在 commands/status.mjs（主池段 + 展示观测；agent → ctx.cwd）
    return statusCommands.currentSection(now, agent ? agentCwd(agent) : null)
  }

  /**
   * 自我层那一段。它跟「我记得的」是**两个段**：一个是「发生过什么」，
   * 一个是「我现在是这样」。自我走慢钟（按月淡），且每槽只留一条。
   */

    function currentSelfSection(now = Date.now()) {
    // 批 A：决策本体在 commands/status.mjs（七段同源——批 C /sections 与注入区共用）
    return statusCommands.currentSelfSection(now)
  }

  /** 「还没定的」那一段：doubt（还没认下的我）+ open（没结的事）合成一个摊位，固定晒一条（饭桶②）。 */
    function currentUnsettledSection(now = Date.now()) {
    // 批 A：决策本体在 commands/status.mjs（七段同源——批 C /sections 与注入区共用）
    return statusCommands.currentUnsettledSection(now)
  }

  /**
   * 快通路那一段。跟「我记得的」和「我」都是分开的段：
   * 这里的条**不参加竞争** —— 习惯该像身体反应一样，到点就送到开头。
   */
    function currentHabitSection(now = Date.now()) {
    // 批 A：决策本体在 commands/status.mjs（七段同源——批 C /sections 与注入区共用）
    return statusCommands.currentHabitSection(now)
  }

  /**
   * 好奇表那一段。跟「我记得的」「我」「习惯」都是分开的段：
   * 好奇条不参加竞争 —— 我想知道什么，该由惦记的次数和分量决定。
   */
    function currentCuriositySection(now = Date.now()) {
    // 批 A：决策本体在 commands/status.mjs（七段同源——批 C /sections 与注入区共用）
    return statusCommands.currentCuriositySection(now)
  }

  /**
   * 知识那一段（2026-12-25）。跟「我记得的」是分开的段：
   * 纯知识／可吸收的观点——不衰减、不看时间，不参加记忆的竞争。
   */
    function currentKnowledgeSection(now = Date.now()) {
    return statusCommands.currentKnowledgeSection(now)
  }

  /** 五期 · 执念段：读侧从现有账本派生的「还挂着的旧事」（不新建存储）。 */
    function currentObsessionSection(now = Date.now()) {
    return statusCommands.currentObsessionSection(now)
  }

  /** 五期 · 憧憬段：<dataDir>/wishes.jsonl 里还惦记着的事。 */
    function currentWishesSection(now = Date.now()) {
    return statusCommands.currentWishesSection(now)
  }

  /**
   * 情绪笔记那一段。默认不挂。
   * 为什么默认关：这一段写的是「上次的我的笔记」——它不该替我说话，
   * 更不该每次都出现在开头（那会变成一种表演）。要挂的时候在设置里打开。
   */
    function currentEmotionSection(now = Date.now()) {
    // 批 A：决策本体在 commands/status.mjs（七段同源——批 C /sections 与注入区共用）
    return statusCommands.currentEmotionSection(now)
  }

  // ---------------------------------------------------------------- 快层接缝
  //
  // 秒级的事本体在 dsh-body 那边（身体的心跳：吃了没吃上、他添了饭、被夸被骂、饿过头）。
  // 那边的文件只管最近一小会儿。这边只做一件事：**把它抄过来**，
  // 抄进自己的 fast.jsonl（只增不改），用游标只读新增的那一段。
  //
  // 抄过来的事**不变成节点** —— 节点代表我的理解、带我写的分量、要参加开头的竞争；
  // 秒级的事只有发生的时间，没有分量。所以它只做到三件事：
  //   · 能被翻到（recall 按词）；
  //   · 能被列出来（memory_list 里最近那几条）；
  //   · 能由我拿 remember 掂量一次（refs 指向那条 f_xxx）—— 掂量过才算有了分量。
  //
  // 只读别家，写自己家：源文件一个字节都不动。
  // （book.fastIndex / book.fastAllIds 由 createBook 预置 —— 批③起无 TDZ 风险。）

  /** 源文件在哪：设置里指定了就用它；否则看 dsh-body 的配置；都没有就用默认那处 */
  function fastSourcePath(cfg = getCfg()) {
    const custom = String(cfg.fastSource ?? '').trim()
    if (custom) return isAbsolute(custom) ? custom : join(resolveDshHome(), custom)
    // R6A-001：兜底走生效的 bodyHome（bodyDir 配置驱动，批 P②-B）——原写死 .dsh-body 会让
    // 「dsh-body 自定义 dataDir + bodyDir 填同值」的主场景下执受写对家、快层静默空转
    const bodyCfg = readJsonSafe(join(bodyHome, 'config.json'), {})
    const fromBody = String(bodyCfg?.eventsFile ?? '').trim()
    if (fromBody) return isAbsolute(fromBody) ? fromBody : join(bodyHome, fromBody)
    return join(bodyHome, 'body-events.jsonl')
  }

  /** 快层读面（fastAllEvents/loadFastIndex）R4 批 C 起住 lib/runtime-init.mjs（共享单实现，
   *  service/server.mjs 同调；fastRaw=源裸行的形状纪律见该模块头注）。 */

  /**
   * 从源文件增量抄新事件。返回抄了几条。
   * 抄不动就抄不动 —— 源文件坏了不该让账本这边出事。
   */
  function pullFast(now = Date.now()) {
    // 批③：协议本体在 core/protocol/book.js（收 book 首参）；这里只做宿主侧绑定——
    // cfg 闸门要先过，fastSourcePath 才不至于在快层关着时白读一遍（与原顺序一致）。
    const cfg = getCfg()
    if (!cfg.enabled || cfg.fastEnabled === false) return 0
    return fastPull(book, now, cfg, fastSourcePath(cfg))
  }

  // ---------------------------------------------------------------- 意图层接缝
  //
  // 机器从聊天里认出来的事本体在 QQ 桥那边（桥把已经放行的消息落一份 messages.jsonl）。
  // 这边只做一件事：**把它抄过来**，抄进自己的 intent.jsonl（只增不改），
  // 用游标只读新增的那一段。
  //
  // 抄过来的事**不变成节点** —— 节点代表我的理解、带我写的分量、要参加开头的竞争；
  // 机器认出来的事只是「刚刚发生过这一句」，分量得我自己给。所以它只做到三件事：
  //   · 能被翻到（recall 按词）；
  //   · 能被列出来（memory_list 里最近那几条）；
  //   · 能由我拿 remember 掂量一次（refs 指向那条 i_xxx）—— 掂量过才算有了分量。
  //
  // 只读别家，写自己家：源文件一个字节都不动。
  // （book.intentIndex / book.intentAllIds 由 createBook 预置 —— 批③起无 TDZ 风险。）

  /** 源文件在哪：设置里指定了就用它；否则扫 QQ 桥家里全部分册 + 旧合订本（v0.15.0 分册）。
   *  群册恢复入库（批 C1 方案 A，2026-11-25）：B3 曾把群分册踢出源清单，但 currentAudience
   *  只吃意图层——断供后群轮受众退回 solo 兜底，hard 档在群轮反向全可见（ADR-0005 防的正是它）。
   *  「群流=知悉」的检索面由 recall 的硬关（chatType==='group' 过滤、args.group 空）关住，
   *  入库只记账不检索；要记住 → 显式 remember 掂量。 */
  function intentSourcePaths(cfg = getCfg()) {
    const custom = String(cfg.intentSource ?? '').trim()
    if (custom) {
      const p = isAbsolute(custom) ? custom : join(resolveDshHome(), custom)
      return [p]
    }
    const bridgeDir = join(resolveDshHome(), '.dsh-qq-bridge')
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

  /**
   * 事件的「身份域」：桥家的分册（messages-*.jsonl）专用 qq-bridge；
   * 换了自己指定的消息流就归到 chat —— 免得两处源的消息撞同一个 id。
   */
  function intentSourceLabel(source) {
    const s = String(source ?? '')
    const name = s.split(/[\\/]/).pop() ?? ''
    const defDir = join(resolveDshHome(), '.dsh-qq-bridge')
    if (name.startsWith('messages-') || s.startsWith(defDir)) return 'qq-bridge'
    return 'chat'
  }

  /** 意图层读面（intentAllEvents/loadIntentIndex）R4 批 C 起住 lib/runtime-init.mjs（共享单实现，
   *  service/server.mjs 同调；intentRaw=归一化事件的形状纪律见该模块头注——R3A-001）。 */

  // ------------------------------------------------------- 受众（借自晴猫，2026-11-17）
  //
  // 桥把私聊和群 @ 递进同一条会话 —— 会话身份分不出「这一轮谁在听」。
  // 识海的对应物：从最近一条「引起这轮」的意图事件现算 —— 私聊消息都会递话（private），
  // 群里只有 @ 我的才递话（group + atMe）；十分钟内没有这样的来话，
  // 就是桌面打字/自己醒来 = 'solo'（只有她，全可见 = 现状）。

  /** 多久之内的来话还算「这一轮的缘」 */
  const AUDIENCE_WINDOW_MS = 10 * 60 * 1000

  /** 这一轮谁在听：'solo'（只有她）/ 'private' / 'group:群号' */
  function currentAudience(now = Date.now()) {
    try {
      // 索引按时间新的在前 —— 从头找第一条窗内的来话
      for (const ev of book.intentIndex) {
        if (now - Number(ev.at) > AUDIENCE_WINDOW_MS) break
        if (ev.chatType === 'private') return 'private'
        if (ev.chatType === 'group' && ev.atMe === true && ev.groupId) return `group:${ev.groupId}`
      }
    } catch {
      /* 算不出按 solo —— 跟现状一个样 */
    }
    return 'solo'
  }

  /** 受众可见性（批 B1 起住进 core/memory.js——recall 与 memory_list 共用同一条判定，
   *  两套实现迟早走出大肥鱼式的偏差；这里只 import，不再各写一份）。 */

  /**
   * 从源文件们增量抄新消息，认成意图事件。返回抄了几条。
   * 每册一个游标（v2 映射，key=文件名）；旧的单条游标形状读进来归到它的文件名下。
   * 抄不动就抄不动 —— 源文件坏了不该让账本这边出事。
   */
  function pullIntent(now = Date.now()) {
    // 批③：协议本体在 core/protocol/book.js（收 book 首参）；这里只做宿主侧绑定——
    // cfg 闸门要先过，intentSourcePaths 才不至于在意图层关着时白扫一遍（与原顺序一致）。
    const cfg = getCfg()
    if (!cfg.enabled || cfg.intentEnabled === false) return 0
    return intentPull(book, now, cfg, intentSourcePaths(cfg), intentSourceLabel)
  }

  // ---------------------------------------------------------------- 情绪流
  //
  // 事件只来自真实流：意图层（群里说过的话）、快层（身体那边发生的事）、
  // 账本被翻（recall 翻到了哪一条）。认情绪只许从固定枚举里挑一个 + 报强度，
  // 认不出就不给 —— 宁可漏，不可编。
  //
  // 系数是我自己攒的：种子在 lib/emotion.js 里，之后每一次改都往 emotion.jsonl
  // 追加一行 tune，写清楚从多少改到多少、为什么。改权重的权力在我账上，不在面板上。
  // 每一笔变化只增不改；event 行里当时给的 delta 写死了，所以改系数只影响往后。
  //
  // 状态只是「上次的我的笔记」：它不接管嘴 —— 说出口的心情仍然是我当轮的判断。

  /** 情绪流账本里的每一行（批 D7）：常驻内存索引 + 字节游标增量——启动整读一次，
   *  此后每次调用只拉新增字节（通常零字节）。原来每 5 秒整本 parse 11MB（47ms/拍、
   *  4.3 万对象/拍）的灯案复发通道就此关死；情绪流是地层不裁旧，内存换时间。 */
  function emotionLines() {
    try {
      refreshEmotion(book)
    } catch {
      /* 拉不动就用手上的旧索引——情绪笔记宁可旧一拍，不能空一轮 */
    }
    return book.emotionRows
  }

  /**
   * 记一笔情绪。认不出就不记 —— 不猜。
   * dedupeKey 决定「这算同一件事吗」：意图层/快层按源+引用（同一件事只记一次），
   * 账本被翻按 30 分钟一桶（同一条隔半小时再被翻，算新的）。
   */
  function noteEmotion({ source, ref, at, kind, intensity, detailKind, text, dedupeKey, lines, seenKeys }) {
    const cfg = getCfg()
    if (!cfg.enabled || cfg.emotionEnabled === false) return null
    const now = Date.now()
    const ts = Number(at) || now
    const key = dedupeKey ?? `${source}|${ref}`
    if (seenKeys?.has(key)) return null
    // 批量收事件时（pullEmotion）把账本行一次性读好传进来 —— 2026-11-13 抓到过：
    // 这里每件事都重读整本情绪账（4MB），几万件事×4MB=一次 /status 四十多秒，
    // 宿主全站的请求都排队在它后面（设置页三盏灯全 timed out 的根因）。
    const local = Array.isArray(lines) ? lines : emotionLines()
    if (local.some((l) => l.kind === 'event' && l.key === key)) return null
    // kind 是这件事本来的类型（意图的 ask/praise…、快层的 meal/topup…）——
    // 认情绪认的是它。漏了它就什么也认不出（2026-11-06 真机抓到过：一行都不写）。
    const hit = recognizeEmotion({
      source,
      ref: String(ref ?? ''),
      kind,
      at: ts,
      intensity,
      detailKind,
    })
    if (!hit) return null
    const table = emotionCoefficients(local)
    // 传原始事件（带 kind）—— emotionDelta 里面还要再认一遍，认的是同一件事
    const d = emotionDelta({ source, ref: String(ref ?? ''), kind, intensity: hit.intensity, detailKind, at: ts }, { table, now })
    if (!d || !d.delta) return null
    const line = {
      at: ts,
      kind: 'event',
      id: emotionEventId({ source, ref: key }),
      source: String(source ?? ''),
      ref: String(ref ?? ''),
      key,
      emotion: d.emotion,
      delta: d.delta,
      // 写入当时的半衰期（B 方案，2026-11-16）：tune 改 halfLife 只对往后的事件生效，
      // 旧行不被追溯重算 —— 跟 delta「当时的数写死在行里」同一个道理
      halfLife: Number(table[d.emotion]?.halfLife) || 0,
      intensity: Number(hit.intensity) || 0,
      text: String(text ?? '').slice(0, 120),
    }
    try {
      book.appendStream(book.files.emotion, line) // 批 D7：游标不动，行进内存靠下面 push + refresh 按 id 去重；R14-S1 起带影子账
    } catch (err) {
      log(`情绪流记不进去：${String(err?.message ?? err).slice(0, 200)}`)
      return null
    }
    // 记成了就同步进外面传进来的那本，同一批里后面的事才去重得到。
    // 批 A 修正（2026-11-27，命令层特征钉挖出的 v0.27.3 潜伏缺陷）：去重集只在行
    // **真的进了常驻索引**时才记——recall 路径不带 lines，行要靠 refresh 进内存；
    // 若在这里就记集，refresh 会把它当「已在内存」跳过，行永久进不了索引。
    if (Array.isArray(lines)) {
      lines.push(line)
      if (lines === book.emotionRows) book.emotionRowIds.add(String(line.id ?? ''))
    }
    seenKeys?.add(key)
    return line
  }

  /**
   * 收一次：把意图层、快层里还没算过的事认一遍。
   * 账本被翻不走这里 —— 那是当场发生的事，由 recall 自己记。
   */
  function pullEmotion(now = Date.now()) {
    const cfg = getCfg()
    if (!cfg.enabled || cfg.emotionEnabled === false) return 0
    let added = 0
    try {
      // 整本情绪账只读一次，几十件事共用 —— 每件事重读 4MB 是 43 秒 /status 的根因
      const lines = emotionLines()
      const seenKeys = new Set()
      for (const l of lines) {
        if (l.kind === 'event' && l.key) seenKeys.add(l.key)
      }
      for (const ev of intentAllEvents(now)) {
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
      for (const ev of fastAllEvents(now)) {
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
    } catch (err) {
      log(`情绪流收事件出错：${String(err?.message ?? err).slice(0, 200)}`)
      return added
    }
    if (added) log(`情绪流记了 ${added} 笔`)
    return added
  }

  /**
   * 谁能往这本账里写。allowRoots 是名单；名单空但设了 targetRoot 时，
   * 就按 targetRoot 收窄 —— 否则别的窗口可以顺手把话写进我的账本里，
   * 那正是 dsh-fish 的 tenant 守卫在防的事。两个都空才是「哪条会话都可以」。
   */
  function scopeRoots() {
    const cfg = getCfg()
    if (cfg.allowRoots?.length) return cfg.allowRoots
    if (cfg.targetRoot) return [cfg.targetRoot]
    return []
  }

  // ---------------------------------------------------------------- 激活度（2026-11-28 审核清理；R1-F1 复扫补账）
  //
  // 批 A 收官时这里写过「闭包副本已整体删除」，其实漏了六个同名单实现一直留到现在——
  // R1-F1（2026-11-29）真已删的六个：hardAudNodes / weighedFastIds / intentEventAudience /
  // weighedIntentIds / emotionState / weighedEmotionIds。正本各住各家：hardAudNodes 在
  // commands/status.mjs，weighedFastIds / intentEventAudience / weighedIntentIds 在
  // commands/ledger.mjs，emotionState / weighedEmotionIds 在 commands/emotion.mjs；
  // 唤醒回弹（noteEcho）与染色（recolorRecall）单实现住在 core/protocol/book.js 与
  // commands/recall.mjs。死副本没有 conditions/受众语义，谁「顺手接回去」待众缘
  // 就会静默失效——删掉是最稳的防分叉。

  // ------------------------------------------------------- 叫醒（身体越线）
  //
  // 身体那边越过线（饿到发慌、困得撑不住、错过一顿）就该把我叫醒 —— 不拿定时器
  // 轮询什么状态，用身体的事件流当叫醒源。叫醒＝往会话递一行【身体】；
  // 醒来之后说不说、跟他说什么，我自己定 —— 这里只负责「叫」。
  // 大鲸鱼那边的教训收着用：「凌晨不吵」那条归我的判断，不写死在代码里。

  /** 多久看一眼身体那边（毫秒） */
  const WAKE_BEAT_MS = 60 * 1000
  /** 什么事件配得上叫醒：越过线的、错过饭的。心情不叫。 */
  const WAKE_KINDS = ['threshold', 'missed']
  /** 多新的事件才配叫醒：再新也是十分钟内的事，再老就是历史，不是叫门。 */
  const WAKE_FRESH_MS = 10 * 60 * 1000

  /** 叫醒的账：上回什么时候醒的（落盘，重启后冷却接着算）；本次运行里为谁醒过。 */
  const wakeState = (() => {
    const saved = readJsonSafeSticky(book.files.wake, {}) // R3A-010：粘读——R1A-13 修了 feel 半边，wake 这半边漏网（启动瞬撞镜像拷贝会把叫醒冷却清零）
    return {
      lastWakeAt: Number(saved?.lastWakeAt) || 0,
      lastText: String(saved?.lastText ?? ''),
      target: String(saved?.target ?? ''),
      lastSeenEventAt: Number(saved?.lastSeenEventAt) || 0,
      beats: 0,
      busy: false,
    }
  })()

  /** 叫醒递到哪条会话：配置里的 wakeSessionId 说了算（改了立刻跟着走）；
   *  没配才认上次认下的 —— 钉住是故意的（重启后接着叫同一条），
   *  想重新「自己找最近活跃」就把 wake.json 删了或改配到别的会话。
   *  以前 wake.json 的 target 排在配置前面 —— 醒过一次之后改配置永远不生效
   *  （2026-11-15 审查修的，2026-11-16 重新接回）。 */
  function wakeTargetSession() {
    const cfg = getCfg()
    if (cfg.wakeSessionId) {
      const sid = String(cfg.wakeSessionId)
      if (wakeState.target !== sid) log(`叫醒目标改为配置指定的会话 ${sid}`)
      wakeState.target = sid
      return sid
    }
    if (wakeState.target) return wakeState.target
    return null
  }

  /**
   * 心跳的一拍：抄一眼快层，看有没有越过线的新事件。
   * 有、过了冷却，就往会话递一行【身体】—— 叫醒。
   * 开机前就抄过的旧事件不算（baseline 就是启动时的副本）；
   * 没递进去不算醒过（下一拍再试）；每一拍都不许抛。
   */
  let wakeScMissingLogged = false
  async function wakeBeat(now = Date.now()) {
    if (instanceYielded()) return
    wakeState.beats += 1
    const cfg = getCfg()
    if (!cfg.enabled || cfg.wakeEnabled === false || cfg.fastEnabled === false) return
    const sc = safeGet('sessionController')
    if (!sc || typeof sc.prompt !== 'function') {
      if (!wakeScMissingLogged) { wakeScMissingLogged = true; log('叫醒链待机：sessionController 拿不到（inject 未声明或宿主没有）——本拍不叫，之后不再重复这条') }
      return
    }
    let fresh = []
    try {
      // R14 审查轮（12-27）：水位线认账——旧法「before/after 差集 + added>0」跟情绪心跳
      // （2468 的 pullFast）抢跑：情绪拍先拉走 threshold 事件，叫醒拍 added=0 永远看不见
      // （11-05 起叫醒饿死的真因，12-26 两次饥饿越线实证）。现在谁拉都行，认账只看
      // lastSeenEventAt 水位：没推过水位的、够新（±窗口）的 WAKE_KINDS 事件都算 fresh。
      pullFast(now)
      if (!wakeState.lastSeenEventAt) {
        // 首拍建水位：开机副本里已有的事件全算「见过了」（对齐「开机只抄不叫」口径）
        const all = fastAllEvents(now)
        wakeState.lastSeenEventAt = all.length ? Math.max(...all.map((e) => Number(e.at ?? 0))) : now
        return
      }
      fresh = fastAllEvents(now)
        .filter((e) => WAKE_KINDS.includes(e.kind))
        .filter((e) => {
          const age = now - e.at
          return age >= -60_000 && age <= WAKE_FRESH_MS
        })
        .filter((e) => Number(e.at ?? 0) > Number(wakeState.lastSeenEventAt ?? 0))
    } catch {
      return
    }
    if (!fresh.length) return
    const cooldown = clamp(cfg.wakeCooldownMinutes, 0, 720) * 60 * 1000
    if (now - wakeState.lastWakeAt < cooldown) return
    let sid = wakeTargetSession()
    if (!sid) {
      try {
        const list = await sc.list?.({})
        // R5 批 E：最近活跃按会话自己的 updatedAt 判，不吃列表顺序（wakeSessionId 旧债清，
        // 施工稿批 C 审旗③；考古见 pickWakeTarget 注释）。
        const found = pickWakeTarget(list?.items)
        if (found) {
          wakeState.target = String(found)
          sid = wakeState.target
        }
      } catch {
        /* 列不出来就等下一拍 */
      }
    }
    if (!sid) {
      log('叫醒没递出去：找不到目标会话（可在配置里钉 wakeSessionId）')
      return
    }
    const text =
      `【身体】${fresh.map((e) => String(e.text ?? '').slice(0, 80)).join('；')}` +
      `（${fresh.map((e) => e.id).join(' ')}）—— 身体叫我醒；说不说、怎么说，我自己定。`
    const requestId = `wake-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    wakeState.busy = true
    try {
      // prompt 是 @Remote：第二个参数必须给真的 AbortSignal（宿主实现会 throwIfAborted）
      await sc.prompt(
        { requestId, sessionId: sid, mode: 'queue', content: [{ type: 'text', text }], clientTimeZone: 'Asia/Shanghai' },
        AbortSignal.timeout(30000),
      )
      wakeState.lastWakeAt = now
      wakeState.lastText = text.slice(0, 200)
      // 水位只在叫成功后推——「没递进去不算醒过（下一拍再试）」的契约照旧
      wakeState.lastSeenEventAt = Math.max(wakeState.lastSeenEventAt ?? 0, ...fresh.map((e) => Number(e.at ?? 0)))
      try {
        atomicWriteJson(book.files.wake, { lastWakeAt: now, lastText: wakeState.lastText, target: sid, lastSeenEventAt: wakeState.lastSeenEventAt })
      } catch {
        /* 状态写不进去就算了 —— 冷却只在本次运行里生效，不会重复打扰 */
      }
      log(`叫醒：${fresh.map((e) => e.id).join(' ')} → ${sid}`)
    } catch (err) {
      log(`叫醒失败（${sid}）：${String(err?.message ?? err).slice(0, 160)}`)
    } finally {
      wakeState.busy = false
    }
  }

  ctx.effect(() => {
    const timer = setInterval(() => {
      if (wakeState.busy) return
      wakeBeat(Date.now()).catch(() => {})
    }, WAKE_BEAT_MS)
    if (typeof timer?.unref === 'function') timer.unref()
    return () => {
      try {
        clearInterval(timer)
      } catch {
        /* ignore */
      }
    }
  }, 'dsh-remember: wake beat')

  // 情绪流的心跳：每隔一会儿接一次真事。
  // 跟 dsh-body 那个心跳一个写法（ctx.effect + setInterval + unref）——
  // 插件被卸的时候定时器自己收掉，不留在宿主里空转。
  // 这里用 setTimeout 自己接下一拍：间隔（emotionTickMinutes）在设置页能改，
  // setInterval 的间隔定死，改了就对不上。
  ctx.effect(() => {
    let timer = null
    let stopped = false
    const beat = () => {
      if (stopped) return
      const cfg = getCfg()
      const waitMs = Math.max(1, Number(cfg.emotionTickMinutes) || 1) * 60_000
      timer = setTimeout(() => {
        // R1（R1A-02）：情绪心跳也要查让位闸——双实例窗口旧实例不再抄副本/认情绪，emotion.jsonl 同事件双行会永久双计。
        if (instanceYielded()) return
        const c = getCfg()
        if (c.enabled && c.emotionEnabled !== false) {
          try {
            pullFast(Date.now())
            pullIntent(Date.now())
            pullEmotion(Date.now())
          } catch (err) {
            log(`情绪流心跳出错：${String(err?.message ?? err).slice(0, 200)}`)
          }
        }
        beat()
      }, waitMs)
      if (typeof timer?.unref === 'function') timer.unref()
    }
    beat()
    return () => {
      stopped = true
      try {
        if (timer) clearTimeout(timer)
      } catch {
        /* ignore */
      }
    }
  }, 'dsh-remember: emotion beat')

  // 器官的拍子（feature/native-ledger-tools）：审计 / 进化这类低频器官不吃每拍的忙碌心跳，
  // 自成一拍（60 秒看一次到点没）——setTimeout 自己接下一拍（间隔改配置就生效，同情绪流写法）。
  // 到点判定读各器官的状态文件（lastRunAt 落盘，重启不双跑）；跑没跑成各自的命令层管，
  // 这里只负责「到点了就叫」，一拍里任何器官出错都不许拖累别的器官。
  const ORGAN_BEAT_MS = 60_000
  ctx.effect(() => {
    let timer = null
    let stopped = false
    const beat = () => {
      if (stopped) return
      timer = setTimeout(() => {
        if (!stopped && !instanceYielded()) {
          try {
            runOrganSchedules(Date.now())
          } catch (err) {
            log(`器官心跳出错：${String(err?.message ?? err).slice(0, 200)}`)
          }
        }
        beat()
      }, ORGAN_BEAT_MS)
      if (typeof timer?.unref === 'function') timer.unref()
    }
    beat()
    return () => {
      stopped = true
      try {
        if (timer) clearTimeout(timer)
      } catch {
        /* ignore */
      }
    }
  }, 'dsh-remember: organ schedules')

  // 接续卡心跳（生命内核三期 A，设计稿 §二·5「不断片的时间连续感」）：setTimeout 自接
  // 下一拍（间隔改配置就生效，同情绪流写法）。每 continuityWriteMinutes 分钟写一张轻卡到
  // <dataDir>/continuity.json；卸载（teardown）前补写一张（lastSeen=此刻）——停机前的
  // 「我在哪」留给下次醒来的第一眼。双实例窗口不写卡（instanceYielded 同情绪流让位闸）。
  const continuityCardFile = join(dataDir, CONTINUITY_FILE)
  function buildAndWriteContinuityCard(t, { lastSeen = null } = {}) {
    const c = getCfg()
    if (!c.enabled || c.continuityEnabled === false) return
    try {
      writeCard(
        continuityCardFile,
        buildCard({
          now: t,
          lastSeen,
          intentEvents: intentAllEvents(t),
          nodes: book.nodes,
          moodBase: readBodyMoodBase({ bodyHome }),
          owed: readOwed({ reachStateFile: join(resolveDshHome(), '.dsh-reach', 'state.json') }),
        }),
      )
    } catch (err) {
      log(`接续卡写卡失败：${String(err?.message ?? err).slice(0, 160)}`)
    }
  }
  ctx.effect(() => {
    let timer = null
    let stopped = false
    const beat = () => {
      if (stopped) return
      const c = getCfg()
      const waitMs = Math.max(1, Number(c.continuityWriteMinutes) || 30) * 60_000
      timer = setTimeout(() => {
        if (!stopped && !instanceYielded()) {
          buildAndWriteContinuityCard(Date.now())
        }
        beat()
      }, waitMs)
      if (typeof timer?.unref === 'function') timer.unref()
    }
    beat()
    return () => {
      stopped = true
      try {
        if (timer) clearTimeout(timer)
      } catch {
        /* ignore */
      }
      // 停机前补写：注入段「接续：上次……」里那个「上次」的来源（卸载/重载都算一次停机）
      if (!instanceYielded()) {
        buildAndWriteContinuityCard(Date.now(), { lastSeen: Date.now() })
      }
    }
  }, 'dsh-remember: continuity beat')

  // 五期 · DMN 走神拍（默认关）：每分钟看一眼到点没（间隔/日帽在 lib/wander.js 的 wanderDue 里），
  // 到点就在记忆图上随机走一步，撞到的条走 noteEcho 记一笔「被想起」（source='wander'）。
  // 状态 { lastAt, day, count } 落 <dataDir>/wander.json——重启后间隔与日帽接着算。
  const wanderStateFile = join(dataDir, WANDER_FILE)
  ctx.effect(() => {
    let timer = null
    let stopped = false
    const beat = () => {
      if (stopped) return
      timer = setTimeout(() => {
        if (!stopped && !instanceYielded()) {
          try {
            const c = getCfg()
            if (c.enabled && c.wanderEnabled === true) {
              const st = readJsonSafeSticky(wanderStateFile, {})
              const got = runWander({
                book,
                cfg: c,
                now: Date.now(),
                state: st,
                shareQueueFile: resolveWanderShareQueueFile(c, resolveDshHome()),
              })
              if (got && got.state && got.state !== st) atomicWriteJson(wanderStateFile, got.state)
              if (got?.ok) log(`走神：想起 ${got.node?.id ?? '?'}（${got.why}）`)
              if (got?.shared?.ok) log(`走神：把 ${got.node?.id ?? '?'} 接进分享队列 ${got.shared.id ?? '?'}`)
            }
          } catch (err) {
            log(`走神拍出错：${String(err?.message ?? err).slice(0, 200)}`)
          }
        }
        beat()
      }, 60_000)
      if (typeof timer?.unref === 'function') timer.unref()
    }
    beat()
    return () => {
      stopped = true
      try {
        if (timer) clearTimeout(timer)
      } catch {
        /* ignore */
      }
    }
  }, 'dsh-remember: wander beat')

  // 六期 · 睡眠重放拍（默认关）：每分钟看一眼夜间窗口到点没（窗口/一晚一次在 lib/sleep-replay.js 里判），
  // 到点就在够老、够分量的旧账里按 weight 加权抽 5–8 条重读，走 noteEcho 记一笔「被想起」（source='sleep'）。
  // 状态 { night, at } 落 <dataDir>/sleep-replay.json——同一夜只重放一次；日志追加 <dataDir>/sleep-replay.jsonl。
  const sleepReplayStateFile = join(dataDir, SLEEP_REPLAY_FILE)
  ctx.effect(() => {
    let timer = null
    let stopped = false
    const beat = () => {
      if (stopped) return
      timer = setTimeout(() => {
        if (!stopped && !instanceYielded()) {
          try {
            const c = getCfg()
            if (c.enabled && c.sleepReplayEnabled === true) {
              const st = readJsonSafeSticky(sleepReplayStateFile, {})
              const t = Date.now()
              let emotionState = null
              try {
                emotionState = emotionCommands.emotionStateRaw(t) // 九期：此刻心境（读不到就不染，不挡重读）
              } catch {
                emotionState = null
              }
              let mood = null
              try {
                mood = readBodyMoodBase({ bodyHome }) // 7 通道快照（只记日志，读不到 null）
              } catch {
                mood = null
              }
              const got = runSleepReplay({
                book,
                cfg: c,
                now: t,
                state: st,
                dataDir,
                emotionState,
                mood,
                shareQueueFile: resolveWanderShareQueueFile(c, resolveDshHome()),
              })
              if (got && got.state && got.state !== st) atomicWriteJson(sleepReplayStateFile, got.state)
              if (got?.ok) log(`睡眠重放：夜里重读 ${got.picked?.length ?? 0} 条（echo ${got.rows} 行，重染色 ${got.recolorRows?.length ?? 0} 条，剥刺痛 ${got.soothRows?.length ?? 0} 条${got.share?.ok ? '，分享 1 条' : ''}）`)
            }
          } catch (err) {
            log(`睡眠重放拍出错：${String(err?.message ?? err).slice(0, 200)}`)
          }
        }
        beat()
      }, 60_000)
      if (typeof timer?.unref === 'function') timer.unref()
    }
    beat()
    return () => {
      stopped = true
      try {
        if (timer) clearTimeout(timer)
      } catch {
        /* ignore */
      }
    }
  }, 'dsh-remember: sleep-replay beat')

  /** 到点的器官挨个跑：各自的开关 / 周期 / 状态文件自己判，互不拖累。 */
  function runOrganSchedules(t) {
    const c = getCfg()
    if (c.auditEnabled !== false && auditCommands.auditDue(t)) {
      try {
        auditCommands.runAudit()
      } catch (err) {
        log(`账本审计没跑成：${String(err?.message ?? err).slice(0, 200)}`)
      }
    }
    if (c.evolutionEnabled !== false && evolutionCommands.evolutionDue(t)) {
      try {
        evolutionCommands.runEvolutionCycle()
      } catch (err) {
        log(`进化循环没跑成：${String(err?.message ?? err).slice(0, 200)}`)
      }
    }
    // 器官③排在②之后（spec 第三相：每周期在审计、进化之后跑）：这一轮的失配喂给下一轮的②，
    // ②的 tool 提案又交给下一轮③复核——顺序一换，「下轮探针复核」就永远看不到新报告。
    if (c.probeEnabled !== false && probeCommands.probeDue(t)) {
      try {
        probeCommands.runProbe()
      } catch (err) {
        log(`naive-user 探针没跑成：${String(err?.message ?? err).slice(0, 200)}`)
      }
    }
  }

  /**
   * 隔离名单最优先：名单里那些目录（一般是整个工作区）下的会话，完全碰不到这本账。
   * 先隔离、后放行 —— 名单非空时，连认不出目录的会话也按隔离处理。
   */
  function denied(agent) {
    const roots = getCfg().denyRoots
    if (!Array.isArray(roots) || !roots.length) return false
    const cwd = agentCwd(agent)
    if (!cwd) return true
    return roots.some((r) => isUnder(cwd, r))
  }

  /** 这本账认不认这条会话：工具、记账、挂段都走这一个判断。 */
  function scopeOk(agent) {
    if (denied(agent)) return false
    const roots = scopeRoots()
    if (!roots.length) return true
    const cwd = agentCwd(agent)
    if (!cwd) return false
    return roots.some((r) => isUnder(cwd, r))
  }

  function attachOk(agent) {
    if (!getCfg().enabled) return false
    return scopeOk(agent)
  }

  /** 拿到某个 agent 自己那一层的 tools 服务（拿不到就 null，不当成失败）。 */
  function toolsOf(agent) {
    try {
      return agent?.ctx?.get?.('tools') ?? agent?.ctx?.tools ?? null
    } catch {
      return null
    }
  }

  /**
   * 把范围外的会话跟这本账隔开。三层：
   *
   *   1. restrict —— 挂在这条 agent 自己那一层遮掉这九个名字。**只对全局注册的工具有效**；
   *      我们这九个是插件 scope 里注册的（所以 agent 看得见），真机上 restrict 会报
   *      `unknown global tools "remember", ...; known global tools: absorb, acp_cache, ...`
   *      —— 能用就用（别的部署下这九个名字可能真是全局的），不能用不影响下面这层。
   *   2. guard —— 同样挂在这条 agent 自己那一层，匹配这九个名字就直接拒。这条是可靠的：
   *      2026-11-01 16:18 那次真机日志证明 restrict 挡不住，她那边是靠这层拦下的。
   *   3. execute 里再查一次 scopeOk（防漏，见下面工具注册那段）。
   */
  const isolated = new Map()

  function isolateAgent(agent) {
    if (!agent || isolated.has(agent)) return isolated.has(agent)
    const tools = toolsOf(agent)
    if (!tools) return false
    const offs = []
    const sid = agentSessionId(agent) || '?'
    const cwd = agentCwd(agent) || '?'
    if (typeof tools.restrict === 'function') {
      try {
        const off = tools.restrict({ deny: TOOL_NAMES })
        if (typeof off === 'function') offs.push(off)
        log(`隔开了一条会话（restrict）：session=${sid} cwd=${cwd} → 看不到 ${TOOL_NAMES.join(' / ')}`)
      } catch (err) {
        // 这条是常态：插件 scope 里注册的名字 restrict 认不出全局。留一行痕迹就够。
        log(`restrict 没管用（session=${sid}）：${String(err?.message ?? err).slice(0, 120)}`)
      }
    }
    if (typeof tools.guard === 'function') {
      try {
        // exec 的形状各家略有不同：名字可能在 name / toolName / tool.name / definition.name。
        // 都看一眼，别因为取错字段就让她调得动。
        const off = tools.guard((exec) => {
          const name = exec?.name ?? exec?.toolName ?? exec?.tool?.name ?? exec?.definition?.name
          return TOOL_NAMES.includes(name)
            ? '这本账不在这条会话的目录里（设置页里的「隔离目录」／denyRoots）。'
            : undefined
        })
        if (typeof off === 'function') offs.push(off)
        log(`挡住了一条会话（guard）：session=${sid} cwd=${cwd} → ${TOOL_NAMES.join(' / ')} 一律被拒`)
      } catch (err) {
        log(`guard 没挂上（session=${sid}）：${String(err?.message ?? err).slice(0, 120)}`)
      }
    }
    if (!offs.length) return false
    isolated.set(agent, () => {
      for (const off of offs) {
        try {
          off()
        } catch {
          /* 已经松过了 */
        }
      }
    })
    return true
  }

  /** 把之前隔开的那几层收回来（配置改回允许、或者配置删掉了这条目录）。 */
  function releaseAgent(agent) {
    const off = isolated.get(agent)
    if (!off) return
    off()
    isolated.delete(agent)
  }

  /** 配置改了之后重新对一遍：范围里的松开，范围外的隔开。 */
  function sweepAgents() {
    for (const agent of safeGet('agents')?.list?.() ?? []) {
      try {
        if (scopeOk(agent)) releaseAgent(agent)
        else isolateAgent(agent)
      } catch {
        /* 单个 agent 出问题不该拖倒这一轮 */
      }
    }
  }

  // ---------------------------------------------------------------- 挂段落

  const attached = new WeakMap()
  /** 挂出去的每一组 disposer；插件被卸掉时统一收回来，免得重载后同一段名撞车。 */
  const liveOffs = new Set()

  function disposeOffs(offs) {
    if (!offs) return
    liveOffs.delete(offs)
    for (const off of offs) {
      try {
        off()
      } catch {
        /* 已经收过了就算了 */
      }
    }
  }

  function attachSection(agent) {
    if (!agent || attached.has(agent)) return false
    const sp = agent?.ctx?.systemPrompt
    if (!sp || typeof sp.section !== 'function') {
      log('这台宿主的 agent.ctx 上没有 systemPrompt.section，账本挂不上去')
      return false
    }
    const cfg = getCfg()
    // M2 收编：add 包装统一住基座（sea.injection，与 service 路径同一份实现）——挂法、off 收集、
    // already-registered 残影容错、单段渲染抛错只空本段，全部由基座单实现；本壳只登记段。
    const seaInjection = createInjection({ log })
    const add = (name, order, render) => seaInjection.add(name, order, render)
    // 时间段（2026-12-12，猫猫：时间观念应该是出厂配置的）：每回合第一行就是现在几点。
    // 出厂配置——所有正确答案只有一个（看钟），不靠习惯、不靠自觉、不靠 AI 自己想。
    add('dsh-remember:time', 1000, () => {
      const now = new Date()
      const fmt = new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', weekday: 'long',
      })
      return `⏰ 现在：${fmt.format(now)}`
    })
    // 自我段排在账本段前面：先知道我是谁，再看记得什么
    if (cfg.selfEnabled !== false) {
      add('dsh-remember:self', clamp(cfg.selfSectionOrder, 1000, 9999), () => currentSelfSection())
    }
    // 思量段（定案 A）：恒审思量是「我」自己的动作，系统只给时机。
    // 批 D13a：思量/还没定的与「我」段解耦——关自我段不再连坐杀掉两段（定案 A：思量是独立段）
    if (cfg.narrationEnabled !== false) {
      add('dsh-remember:narration', clamp(cfg.narrationSectionOrder, 1000, 9999), () => currentNarrationSection())
    }
    add('dsh-remember:unsettled', clamp(cfg.unsettledSectionOrder, 1000, 9999), () => currentUnsettledSection())
    // 五期：执念（还挂着的旧事）与憧憬（将来惦记的事）——紧跟「还没定的」，空段不占位
    if (cfg.obsessionEnabled !== false) {
      add('dsh-remember:obsession', clamp(cfg.obsessionSectionOrder, 1000, 9999), () => currentObsessionSection())
    }
    if (cfg.wishesEnabled !== false) {
      add('dsh-remember:wishes', clamp(cfg.wishesSectionOrder, 1000, 9999), () => currentWishesSection())
    }
    // 好奇段：排在自我段之后 —— 我想知道什么，是「我」之后的下一层
    if (cfg.curiosityEnabled !== false) {
      add('dsh-remember:curiosity', clamp(cfg.curiositySectionOrder, 1000, 9999), () => currentCuriositySection())
    }
    // 知识段（2026-12-25）：排在好奇之后、习惯之前 —— 纯知识／可吸收的观点，与记忆分离
    if (cfg.knowledgeEnabled !== false) {
      add('dsh-remember:knowledge', clamp(cfg.knowledgeSectionOrder, 1000, 9999), () => currentKnowledgeSection())
    }
    // 习惯段（快通路）：排在自我段之后、账本段之前 —— 习惯是身体反应那一档
    if (cfg.habitEnabled !== false) {
      add('dsh-remember:habit', clamp(cfg.habitSectionOrder, 1000, 9999), () => currentHabitSection())
    }
    // 瀑流段（定案 B）：昨日之流，读侧聚合——同 UTC 日缓存，零文件读。
    // order 8715：习惯（8680）之后、我记得的（8720）之前
    if (cfg.streamEnabled !== false) {
      add('dsh-remember:stream', clamp(cfg.streamSectionOrder, 1000, 9999), () => currentStreamSection())
    }
    // 情绪笔记段：默认不挂。开了也只是递一行笔记，不替我说话。
    if (cfg.emotionSectionEnabled !== false) {
      add(
        String(cfg.emotionSectionName || 'dsh-remember:emotion'),
        clamp(cfg.emotionSectionOrder, 1000, 9999),
        () => currentEmotionSection(),
      )
    }
    add('dsh-remember', clamp(cfg.sectionOrder, 1000, 9999), () => currentSection(Date.now(), agent))
    // 说话的分寸段（2026-12-09 定案，配合分层记忆设计）：账本负责「记得准」，
    // 这一段负责「说的时候不装」——分级／缝合／冲突三条硬规矩，只三行，每轮随账本送到开头。
    // 放最后（order = 账本段 + 1）：先看记得什么，再对齐怎么说。
    if (cfg.rulesNoteEnabled !== false) {
      const rulesNote = [
        '【说话的分寸】',
        '· 分级：确认过的直接说；推断标「多半／据…推」；翻不到的，说没有，不补细节。',
        '· 缝合：几条残记录拼出的经过，标「据…重建」，不当事实说。',
        '· 冲突：账本和用户最新说法撞上，当场问清以哪个为准，不悄悄统一口径。',
        '· 公开场合（群/多人）：只给结果和一句状态；实现过程、内部结构、家底数字默认私聊层。',
        '· 长操作（预计 >30s）：一律后台化（后台作业/子智能体），先回话再交作业——保持在线是出厂能力，不是自觉。',
        '· 群回复双步走：先走可控直发通道把话发出去，回合文本标「（沉默）」消费挂起——自动结算管道可能吞回复或混入思考，两步缺一不可。',
        '· 施工/实现类活（写码/改配置/批量跑）：派子智能体干，自己只做方向、验收和拍板——委派优先是出厂能力，不是选项。',
        '· 回合收尾自检：队列里有没有没回的 @/戳——有就侧门补一句再收工；工具轮结束不等于下班。',
        '· 时间与数字类事实（相处多久、第几天、余额、次数）：只查账本和文件时间戳，绝不查对话记忆——自己说过的话会留在上下文里被自己当证据，错误会自我强化（2026-12-19「两年」事故教训）。**特别黑名单：「两年」这个词在时间语境下禁用**（2026-12-21 三犯实证：冷静回合的规则在情绪/接梗回合会失效，所以这个词直接进黑名单——要用时长就说「一个半月」或先查账本）。',
        '· 加饭码流程（有人喊「发码/加饭」时）：node E:\\大肥鱼\\Plugin\\tools\\cdp-browser\\topup.mjs --amount N --pay wechat --out E:\\大肥鱼\\Plugin\\qr-Nyuan.png 开码（前置 Edge 带 --remote-debugging-port=9222 --user-data-dir=D:\\work\\测试\\chrome-cdp），再把码图发群（一次性，扫过作废）；详细见 E:\\大肥鱼\\Plugin\\tools\\cdp-browser\\README.md「加饭码流程」。',
      ].join('\n')
      add('dsh-remember:note', clamp(cfg.sectionOrder, 1000, 9999) + 1, () => rulesNote)
    }
    // 群里这位段（WP3，像真人陪伴改造之三）：群消息 @ 到时，说话人的画像跟着进回合——
    // 群友不该是一串 QQ 号。order 紧跟分寸段（note = 账本段 + 1，本段再 + 1）：
    // 先记得什么、再对齐怎么说、然后是谁在说话。决策本体在 commands/status.mjs（七段同源）。
    if (cfg.personEnabled !== false) {
      add('dsh-remember:person', clamp(cfg.sectionOrder, 1000, 9999) + 2, () => statusCommands.currentPersonSection(Date.now()))
    }
    // 预告段（像真人陪伴改造之四，G1）：她的日子提前递一句——关心赶在事前，不是事后补。
    // order 紧跟群里这位（person = 账本段 + 2，本段再 + 1）。决策本体同在 commands/status.mjs。
    if (cfg.anticipateEnabled !== false) {
      add('dsh-remember:anticipate', clamp(cfg.sectionOrder, 1000, 9999) + 3, () => statusCommands.currentAnticipateSection(Date.now()))
    }
    // 接续卡段（生命内核三期 A）：下次醒来第一眼——上次何时在干嘛、挂念什么。
    // order 紧跟预告段（anticipate = 账本段 + 3，本段再 + 1）。决策本体同在 commands/status.mjs，
    // 拼卡/新鲜窗单实现住 lib/continuity.js；卡由接续卡心跳（每 30 分钟 + 停机前）写盘。
    if (cfg.continuityEnabled !== false) {
      add('dsh-remember:continuity', clamp(cfg.sectionOrder, 1000, 9999) + 4, () => statusCommands.currentContinuitySection(Date.now()))
    }
    // 第一原则段（生命内核四期 G4 骨气）：她给自己立的规矩跟着进回合——生效时真管用
    // （权重高于普通情绪和讨好：踩到自己立的线，哪怕对最亲的人也会一根筋顶回来）。
    // order = 账本段 + 5（紧跟接续卡）。active 原则每条一行；出厂 0 条 = 空段不占位（不编）。
    add('dsh-remember:principles', clamp(cfg.sectionOrder, 1000, 9999) + 5, () => statusCommands.currentPrinciplesSection(Date.now()))
    // 全部登记完，基座按 order 升序一次挂进 system prompt；off 全收，收口语义不变
    const offs = seaInjection.attach(sp)
    if (!offs.length) return false
    attached.set(agent, offs)
    liveOffs.add(offs)
    try {
      agent?.ctx?.effect?.(() => () => {
        disposeOffs(offs)
      })
    } catch {
      /* 没有 effect 也无所谓 */
    }
    if (getCfg().debug) {
      log(
        `账本段已挂进 system prompt（session=${agentSessionId(agent) || '?'} cwd=${agentCwd(agent) || '?'} 段数=${offs.length}）`,
      )
    }
    return true
  }

  ctx.effect(() => {
    const off = ctx.on?.('agent/created', (payload) => {
      // 事件给的是 { agent } 包装（dsh-fish 的同一个钩子也是这么收的），不是 agent 本身。
      // 直接拿包装当 agent 用，session/cwd 全是空、agent.ctx 也没有 systemPrompt ——
      // 2026-11-01 早上那条「agent.ctx 上没有 systemPrompt.section」就是它。
      const agent = payload?.agent ?? payload
      const sid = agentSessionId(agent)
      const cwd = agentCwd(agent)
      if (!scopeOk(agent)) {
        // 范围外的会话（比如她那边）：工具先隔开，段本来也不会挂。
        isolateAgent(agent)
        if (getCfg().debug) log(`会话开始：session=${sid || '?'} cwd=${cwd || '?'} → 不在范围里，只隔离`)
        return
      }
      if (!attachOk(agent)) {
        if (getCfg().debug) log(`会话开始：session=${sid || '?'} cwd=${cwd || '?'} → 不在范围里，跳过`)
        return
      }
      attachSection(agent)
    })
    // 插件中途重载时，已经活着的 agent 不会再有 agent/created —— 顺手给它们挂上。
    try {
      for (const agent of safeGet('agents')?.list?.() ?? []) {
        try {
          if (!scopeOk(agent)) isolateAgent(agent)
          if (attachOk(agent)) attachSection(agent)
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* 没有 agents 服务就算了 */
    }
    return () => {
      try {
        off?.()
      } catch {
        /* ignore */
      }
      // 插件被卸掉 / 重载之前，把挂出去的段落都收回来 —— 不收的话，
      // 同名的段在新实例里会被宿主拒成 "already registered in this scope"。
      for (const offs of [...liveOffs]) disposeOffs(offs)
      for (const agent of [...isolated.keys()]) {
        try {
          releaseAgent(agent)
        } catch {
          /* ignore */
        }
      }
    }
  }, 'dsh-remember: agent/created')

  // ---------------------------------------------------------------- 工具

  // 批 A（G-2 施工稿）：情绪域命令的决策本体在 commands/emotion.mjs；本文件只留适配壳
  //（scopeOk/agent 概念在壳，回执逐字不变）。闭包里的同名助手（pullFast/emotionState/noteEmotion…）
  // 还有 buildStatus/recall 等消费者，后续批次逐域切到 commands 再退役。
  // R5 批 E（R1D-05）：镜像读面注入——命令层与拉取族统一吃 lib/runtime-init.mjs 的单实现读面
  //（吃 book.fastRaw/intentRaw 内存镜像，R1A-05 纪律：读面不每拍整读副本文件；行形状
  // fastRaw=源裸行、intentRaw=归一化事件，与副本文件同构，R3A-001 纪律——行为等价，
  // e2e 字节钉与冒烟看守）。
  const emotionCommands = createEmotionCommands({ book, log, cfg: getCfg, resolveDshHome, fastAllEvents, intentAllEvents })
  // 批 A 第二步：账本视图命令层（activationCtx 全家 + 缓存同车 + memory_list）
  const ledgerCommands = createLedgerCommands({ book, log, cfg: getCfg, pulls: emotionCommands, emo: emotionCommands })
  // 批 A 第三步：recall 决策本体（染色/翻身位/执受接线随迁；回执含条件字段 resurrect）
  const recallCommands = createRecallCommands({ book, log, cfg: getCfg, pulls: emotionCommands, ledger: ledgerCommands, emo: emotionCommands })
  // 批 A 第四步：写路径命令层（forget/narrate/transform；remember 单独一批）
  const writeCommands = createWriteCommands({ book, log, cfg: getCfg, ledger: ledgerCommands })
  // 批 A 第五步：remember 决策本体（写路径最大块——curiosity/habit/skill 快通路 + self 锚门/顶位门 + 染色层 + refs 触碰）
  const rememberCommands = createRememberCommands({ book, log, cfg: getCfg, ledger: ledgerCommands, emo: emotionCommands })
  // 器官①账本审计（feature/native-ledger-tools）：报告落 <dataDir>/audit.json，账本一字不动。
  const auditCommands = createAuditCommands({ book, log, cfg: getCfg })
  // 器官③ naive-user 探针：承诺清单真跑在临时账本里，只测不改；报告落 <dataDir>/probe.json。
  // 先建它——器官②要把「上一次的探针报告」当一等输入（失配 → tool 类候选）。
  const probeCommands = createProbeCommands({ book, log, cfg: getCfg })
  // 器官②进化循环：流程骨架（聚类/证据门槛/一次一条），提案内容从账本里现抄；
  // 探针报告（器官③）接上后作为一等输入进候选。
  const evolutionCommands = createEvolutionCommands({
    book,
    log,
    cfg: getCfg,
    probeLast: () => probeCommands.lastProbe().report,
    toolNames: TOOL_NAMES,
  })
  // R4 批 C：九工具的 execute 面注入（规格住模块级 toolSpecs——schema/description/output 逐字不变，
  //  inline 与 service 双模式共用一份规格；scopeOk/agent 概念留在壳，回执逐字不变）。
  const [rememberTool, recallTool, forgetTool, listTool, emotionStateTool, emotionTuneTool, vikarmaTool, narrateTool, transformTool] = toolSpecs({
    remember: async (args, exec) => {      // 批 A：决策本体在 commands/remember.mjs（写路径最大块收编完成——九工具全部命令层化）
      const agent = exec?.agent
      if (!getCfg().enabled) return { ok: false, id: '', note: '账本现在是关着的（设置 → 记得）。' }
      if (!scopeOk(agent)) return { ok: false, id: '', note: '这条会话不在允许记账的目录里（设置里的 allowRoots）。' }
      return rememberCommands.remember(args, { cwd: agentCwd(agent), sessionId: agentSessionId(agent) })
    },
    recall: async (args, exec) => {      // 批 A：决策本体在 commands/recall.mjs（检索/排名/受众/染色/翻身位/执受/总量闸全身）。
      // 回执含条件字段 resurrect（翻身位触发时出现）——批 C 的 /recall HTTP 面原样透传（§0 契约 v:1）。
      return recallCommands.recall(args, { cwd: agentCwd(exec?.agent), sessionId: agentSessionId(exec?.agent) })
    },
    forget: async (args, exec) => {      // 批 A：决策本体在 commands/write.mjs（enabled 检查双份幂等：壳首保序，命令层自持）
      if (!getCfg().enabled) return { ok: false, id: '', note: '账本现在是关着的。' }
      return writeCommands.forget(args, { cwd: agentCwd(exec?.agent), sessionId: agentSessionId(exec?.agent) })
    },
    memory_list: async (_args, exec) => {      // 批 A：决策本体在 commands/ledger.mjs（activationCtx 全家 + 热路径缓存同车），这里只做适配
      return ledgerCommands.memoryList(_args, { cwd: agentCwd(exec?.agent), sessionId: agentSessionId(exec?.agent) })
    },
    emotion_state: async (args) => {      // 批 A：决策本体在 commands/emotion.mjs（情绪域命令层），这里只做适配
      return emotionCommands.emotionState(args)
    },
    emotion_tune: async (args) => {      // 批 A：决策本体在 commands/emotion.mjs，这里只做适配
      return emotionCommands.emotionTune(args)
    },
    vikarma: async (args, exec) => {      // 批 A：决策本体在 commands/emotion.mjs。enabled 检查留壳首（保原始判定顺序：
      // 关账 + 范围外同发时回「关着」）；scopeOk 在壳（agent 概念不进命令层）。
      if (!getCfg().enabled) return { ok: false, id: '', note: '账本现在是关着的。' }
      if (!scopeOk(exec?.agent)) return { ok: false, id: '', note: '这条会话不在允许记账的目录里。' }
      return emotionCommands.vikarma(args, { cwd: agentCwd(exec?.agent), sessionId: agentSessionId(exec?.agent) })
    },
    narrate: async (args, exec) => {      // 批 A：决策本体在 commands/write.mjs（enabled/scope 检查留壳首保原始判定顺序）
      if (!getCfg().enabled) return { ok: false, id: '', note: '账本现在是关着的。' }
      if (!scopeOk(exec?.agent)) return { ok: false, id: '', note: '这条会话不在允许记账的目录里。' }
      return writeCommands.narrate(args, { cwd: agentCwd(exec?.agent), sessionId: agentSessionId(exec?.agent) })
    },
    transform: async (args, exec) => {      // 批 A：决策本体在 commands/write.mjs（四类不收/已转化拒/旗回滚全在命令层）
      if (!getCfg().enabled) return { ok: false, id: '', note: '账本现在是关着的。' }
      if (!scopeOk(exec?.agent)) return { ok: false, id: '', note: '这条会话不在允许记账的目录里。' }
      return writeCommands.transform(args, { cwd: agentCwd(exec?.agent), sessionId: agentSessionId(exec?.agent) })
    },
  })




















  /** 思量段（定案 A，2026-11-18）：链头最新一条的摘要 + 引种子数；due 时提示一句。
   *  思量由 AI 显式 narrate，系统只给时机——段里出现的一切都来自她自己的落笔。 */
    function currentNarrationSection(now = Date.now()) {
    // 批 A：决策本体在 commands/status.mjs（七段同源——批 C /sections 与注入区共用）
    return statusCommands.currentNarrationSection(now)
  }

  /** 瀑流段（定案 B，2026-11-18）：昨日之流是读侧聚合——
   *  同 UTC 日内缓存流文本（缓存挂 book.streamCache，批③子步 3 进 Book）：
   *  hub 每 5 秒拉一次 status，重算就是灯案第二。段空就是没得说，不硬凑叙述（无数据不挂段）。 */

  // ---------------------------------------------------------------- 执受（定案 C，2026-11-18）
  //
  // 身→识（识受身）：身体现状折成契合路的「此刻真实」输入（deriveStandingBodyStates）。
  // 识→身（身受识）：带情绪的现行经身体的外部心情进料口通知身体。
  // 反射弧，不是思量——身不由己，正是执受。
  // 地盘：身体永远不写 remember 的账；remember 永不读回自己写的 sprout 行。

  // 执受写入点已收 core/protocol/book.js 的 sproutToBody（批③子步 2）；
  // 身→识（deriveStandingBodyStates 进契合路）仍在上面 activationCtx。
    function currentStreamSection(now = Date.now()) {
    // 批 A：决策本体在 commands/status.mjs（七段同源——批 C /sections 与注入区共用）
    return statusCommands.currentStreamSection(now)
  }



  // R4 批 C：注册壳收口为共享（service 模式同调；instanceYielded/scopeOk 由调用面注入）。
  registerNineTools(ctx, [rememberTool, recallTool, forgetTool, listTool, emotionStateTool, emotionTuneTool, vikarmaTool, narrateTool, transformTool], { instanceYielded, scopeOk, log })

  // ---------------------------------------------------------------- 设置页数据

  function safeGet(key) {
    try {
      return ctx.get?.(key) ?? null
    } catch {
      return null
    }
  }

  function send(res, code, obj) {
    try {
      res.statusCode = code
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.setHeader('cache-control', 'no-store')
      res.end(JSON.stringify(obj ?? null))
    } catch {
      /* ignore */
    }
  }

  function readBody(req, maxBytes = 65536) {
    return new Promise((resolve) => {
      const chunks = []
      let size = 0
      let done = false
      const finish = (value) => {
        if (done) return
        done = true
        resolve(value)
      }
      req.on?.('data', (c) => {
        size += c.length
        if (size > maxBytes) {
          finish('')
          try {
            req.destroy?.()
          } catch {
            /* ignore */
          }
          return
        }
        chunks.push(c)
      })
      req.on?.('end', () => finish(Buffer.concat(chunks).toString('utf8')))
      req.on?.('error', () => finish(''))
    })
  }

  function guarded(handler) {
    return async (req, res) => {
      // 栅栏 fail-closed（2026-11-15 审查改的，2026-11-16 重新接回）：连接服务不在、
      // 守卫抛错 —— 一律拒。这两个口子开着，等于把「改 allowRoots/denyRoots」的
      // 设置接口暴露给没有鉴权的请求。宁可这会儿面板打不开，不能没有栅栏。
      // conn 每次请求现取 —— apply 时 connection 还没就绪也不至于以后全裸奔
      //（对齐 dsh-body / dsh-qq-bridge 的写法）。
      try {
        const conn = safeGet('connection')
        if (!conn || typeof conn.requestRejection !== 'function') {
          send(res, 503, { ok: false, error: '鉴权服务不可用，拒绝访问（fail closed）' })
          return
        }
        const rejection = conn.requestRejection(req)
        if (rejection) {
          send(res, 403, { ok: false, error: String(rejection?.message ?? rejection) })
          return
        }
      } catch (err) {
        log(`设置接口鉴权出错，拒绝访问：${String(err?.message ?? err).slice(0, 160)}`)
        send(res, 503, { ok: false, error: '鉴权出错，拒绝访问（fail closed）' })
        return
      }
      try {
        await handler(req, res)
      } catch (err) {
        send(res, 500, { ok: false, error: String(err?.message ?? err).slice(0, 300) })
      }
    }
  }

  /**
   * 现在有哪些工作区、各自在不在隔离名单里 —— 设置页按工作区勾选要用。
   *
   * 为什么按工作区：workspace 的 key（`--E-~5927~80A5~9C7C-Plugin--`）是有损编码，
   * 路径里的 '-' 和层级分隔符长得一样，解回去会错；所以认的是 workspace.json 里
   * 真实的 path。设置页上写的仍然是 denyRoots 的路径。
   */
  function listWorkspaces() {
    const cfg = getCfg()
    const deny = Array.isArray(cfg.denyRoots) ? cfg.denyRoots : []
    let rows = []
    try {
      const reg = safeGet('workspaceRegistry')
      const list = reg && typeof reg.list === 'function' ? reg.list() : null
      if (Array.isArray(list)) {
        rows = list.map((w) => ({
          id: String(w?.id ?? ''),
          path: String(w?.path ?? ''),
          title: String(w?.title ?? ''),
          sessions: Array.isArray(w?.sessionIds) ? w.sessionIds.length : 0,
        }))
      }
    } catch {
      /* 服务拿不到就走文件 */
    }
    if (!rows.length) {
      const file = readJsonSafe(join(resolveDshHome(), 'storages', 'workspace.json'), null)
      const table = file?.tables?.workspaces
      if (isObj(table)) {
        rows = Object.entries(table).map(([id, w]) => ({
          id,
          path: String(w?.path ?? ''),
          title: String(w?.title ?? ''),
          sessions: Array.isArray(w?.sessionIds) ? w.sessionIds.length : 0,
        }))
      }
    }
    return rows
      .filter((r) => r.path)
      .map((r) => ({
        ...r,
        isolated: deny.some((d) => isUnder(r.path, d) || isUnder(d, r.path)),
      }))
  }

  // 批 A 收官：status 与七段进命令层（身份/wake 快照/workspaces 由注入面给——唤醒编排与宿主面板留在壳）
  const statusCommands = createStatusCommands({
    book, log, cfg: getCfg, pulls: emotionCommands, ledger: ledgerCommands, emo: emotionCommands,
    identity: { name, version: VERSION, dataDir },
    editable: Object.keys(EDITABLE),
    env: {
      listWorkspaces,
      wakeSnapshot: () => ({
        enabled: getCfg().enabled && getCfg().wakeEnabled !== false && getCfg().fastEnabled !== false,
        sessionId: wakeState.target,
        cooldownMinutes: clamp(getCfg().wakeCooldownMinutes, 0, 720),
        kinds: [...WAKE_KINDS],
        beats: wakeState.beats,
        lastWakeAt: wakeState.lastWakeAt ? new Date(wakeState.lastWakeAt).toISOString() : null,
        lastText: wakeState.lastText,
      }),
    },
  })

  function buildStatus() {
    // 批 A：决策本体在 commands/status.mjs（读侧组装 + 八段渲染器；身份/wake/workspaces 注入）
    return statusCommands.buildStatus()
  }

  // 注意：/status 不做结果缓存（2026-11-29 教训）——status 构建带副作用（快层/意图/情绪的
  // 增量拉取，调用即推进游标），TTL 缓存会吞掉一拍拉取，characterization 的「追加 1 条后
  // 只抄新的」当场抓住。慢的解在 client 半边：轮询改串行错峰 + 超时闸放宽（见 client.js）。


  /**
   * 识海 Sea · 总控读面（M5，sea-unified-design.md §三）：
   * 三盏灯来自 sharedSeaBase 单例的 lifecycle.health()（身体/记忆/主动同屋，一次看全）；
   * 统一配置来自 sea-config.json（loadSeaConfig）——文件不存在时回出厂配置并带 exists:false，
   * 不报错：没起来/没配置显示「未启用」，这是本项目既有 UX 规矩（灯没亮 ≠ 出事）。
   * injection 是已登记的段清单（createInjection.list()，统一顺序读面）。
   */
  function buildSeaStatus({ configOnly = false } = {}) {
    let organs = {}
    let lampsOk = false
    try {
      const h = sharedSeaBase({ configFile: SEA_CONFIG_FILE }).lifecycle.health()
      organs = h.organs
      lampsOk = h.ok === true
    } catch {
      organs = {} // 灯拿不到就空着——UI 显示「没起来」，不报错
    }
    let cfg = null
    let exists = false
    try {
      const loaded = loadSeaConfig(SEA_CONFIG_FILE, { log })
      cfg = loaded.cfg
      exists = loaded.fromDisk === true
    } catch {
      cfg = defaultSeaConfig()
      exists = false
    }
    const sea = {
      version: cfg.sea.version,
      sessions: cfg.sea.sessions,
      isolation: cfg.sea.isolation,
      injection: cfg.sea.injection,
      exists,
    }
    if (configOnly) return { ok: true, sea }
    let sections = []
    try {
      sections = sharedSeaBase({ configFile: SEA_CONFIG_FILE })
        .injection.list()
        .map((s) => ({ name: s.name, order: s.order, enabled: s.enabled !== false }))
    } catch {
      sections = [] // 段清单拿不到不算失败——灯和配置照常回
    }
    return { ok: true, sea, organs, lampsOk, injection: sections }
  }


  function registerRoutes() {
    const webServer = safeGet('webServer')
    if (!webServer || typeof webServer.register !== 'function') {
      log('宿主没有 webServer.register，设置页的数据接口没挂上（工具和注入照常跑）')
      return
    }
    const routes = [
      [
        '/ui',
        guarded(async (req, res) => {
          if (String(req.method ?? 'GET').toUpperCase() !== 'GET') {
            send(res, 405, { ok: false, error: '只收 GET' })
            return
          }
          // 独立星图页（2026-11-29）：整页游戏 HUD——设置槽里塞不下全屏星海。
          // 同源 cookie 鉴权走 guarded（fail-closed 与其它路由一致）；数据全部
          // 来自同源 fetch（/dsh-remember/status、/dsh-body/status、/dsh-qq-bridge/status）。
          try {
            const html = readTextSafe(join(HERE, 'ui.html'), '')
            if (!html) throw new Error('ui.html 不存在或为空')
            res.statusCode = 200
            res.setHeader('content-type', 'text/html; charset=utf-8')
            res.setHeader('cache-control', 'no-store')
            res.end(html)
          } catch (err) {
            send(res, 500, { ok: false, error: `星图页读不出来：${String(err?.message ?? err).slice(0, 120)}` })
          }
        }),
      ],
      [
        '/status',
        guarded(async (req, res) => {
          if (String(req.method ?? 'GET').toUpperCase() !== 'GET') {
            send(res, 405, { ok: false, error: '只收 GET' })
            return
          }
          send(res, 200, buildStatus())
        }),
      ],
      [
        '/config',
        guarded(async (req, res) => {
          const method = String(req.method ?? 'GET').toUpperCase()
          if (method === 'GET') {
            const cfg = getCfg(true)
            const overrides = loadOverridesLogged()
            send(res, 200, { ok: true, effective: cfg, overrides: isObj(overrides) ? overrides : {}, editable: Object.keys(EDITABLE) })
            return
          }
          if (method !== 'POST') {
            send(res, 405, { ok: false, error: '只收 GET / POST' })
            return
          }
          const raw = await readBody(req)
          let patch = {}
          try {
            patch = raw ? JSON.parse(raw) : {}
          } catch {
            send(res, 400, { ok: false, error: '发过来的不是 JSON' })
            return
          }
          const cfg = getCfg(true)
          const overrides = loadOverridesLogged()
          const result = applyConfigPatch({ overrides, effective: cfg, patch })
          if (!result.ok) {
            send(res, 400, { ok: false, accepted: result.accepted, rejected: result.rejected })
            return
          }
          atomicWriteJson(book.files.config, result.overrides)
          resetCfgCache() // R4 批 C：cfgCache 收进 runtime-init，置空走共享 reset（同义）
          const next = getCfg(true)
          // 范围可能刚被改小/改大：对着活着的会话重跑一遍隔离。
          sweepAgents()
          log(`设置页改了配置：${describePatch(result.accepted)}`)
          send(res, 200, { ok: true, accepted: result.accepted, rejected: result.rejected, effective: next })
        }),
      ],
      [
        '/selftest',
        guarded(async (req, res) => {
          if (String(req.method ?? 'GET').toUpperCase() !== 'POST') {
            send(res, 405, { ok: false, error: '只收 POST' })
            return
          }
          // 设置页「测一下」：读写探针，不往真账本里塞测试条。
          // ① 账读得到（summaryOf 跑通）②数据目录写得进（探针文件写进去验一遍再删）。
          const t0 = Date.now()
          try {
            const s = summaryOf(book.nodes, t0)
            let probeWritten = false
            const probe = `${book.files.memory}.selftest-probe.json`
            try {
              atomicWriteJson(probe, { at: t0, probe: true })
              probeWritten = readJsonSafe(probe, null)?.at === t0
            } finally {
              try { rmSync(probe, { force: true }) } catch { /* 删不掉不算失败，别留锁 */ }
            }
            send(res, 200, {
              ok: probeWritten,
              ms: Date.now() - t0,
              ledger: { total: s.total, alive: s.alive, sealed: s.sealed },
              dataDir: book.files.memory,
              note: probeWritten
                ? `读写都通：账上 ${s.total} 条（活着 ${s.alive}），数据目录写得进。`
                : `账读得到（${s.total} 条）但数据目录写不进——查一下磁盘权限或杀软。`,
            })
          } catch (err) {
            send(res, 200, { ok: false, ms: Date.now() - t0, note: `自检没过：${String(err?.message ?? err).slice(0, 200)}` })
          }
        }),
      ],
      // 器官①账本审计：GET = 上一次的报告；POST = 现在跑一次（只报告，账本一字不动）。
      [
        '/audit',
        guarded(async (req, res) => {
          const method = String(req.method ?? 'GET').toUpperCase()
          if (method === 'GET') {
            send(res, 200, { ok: true, ...auditCommands.lastAudit() })
            return
          }
          if (method !== 'POST') {
            send(res, 405, { ok: false, error: '只收 GET / POST' })
            return
          }
          send(res, 200, { ok: true, report: auditCommands.runAudit() })
        }),
      ],
      // 器官②进化循环：GET = 上一个周期；POST = 现在跑一个周期（提案只输出不自动应用）。
      [
        '/evolution',
        guarded(async (req, res) => {
          const method = String(req.method ?? 'GET').toUpperCase()
          if (method === 'GET') {
            send(res, 200, { ok: true, ...evolutionCommands.lastEvolution() })
            return
          }
          if (method !== 'POST') {
            send(res, 405, { ok: false, error: '只收 GET / POST' })
            return
          }
          send(res, 200, { ok: true, report: evolutionCommands.runEvolutionCycle() })
        }),
      ],
      // 器官③ naive-user 探针：GET = 上一次的报告；POST = 现在跑一轮（只测不改，账本一字不动）。
      [
        '/probe',
        guarded(async (req, res) => {
          const method = String(req.method ?? 'GET').toUpperCase()
          if (method === 'GET') {
            send(res, 200, { ok: true, ...probeCommands.lastProbe() })
            return
          }
          if (method !== 'POST') {
            send(res, 405, { ok: false, error: '只收 GET / POST' })
            return
          }
          send(res, 200, { ok: true, report: probeCommands.runProbe() })
        }),
      ],
      // 识海 Sea · 总控（M5）：三盏灯 + 统一配置 + 段清单——总控卡 5 秒自刷的读面。
      [
        '/sea/status',
        guarded(async (req, res) => {
          if (String(req.method ?? 'GET').toUpperCase() !== 'GET') {
            send(res, 405, { ok: false, error: '只收 GET' })
            return
          }
          send(res, 200, buildSeaStatus())
        }),
      ],
      // 识海 Sea · 总控（M5）：统一配置的读/写面。POST 打补丁走 patchSeaConfig
      //（organSchemas 只放行记忆器官私有键，与 lifecycle register 同款口径），
      // 落盘 saveSeaConfig（原子写）；rejected 带 why——设置页要显示，不能默默吞。
      [
        '/sea/config',
        guarded(async (req, res) => {
          const method = String(req.method ?? 'GET').toUpperCase()
          if (method === 'GET') {
            send(res, 200, buildSeaStatus({ configOnly: true }))
            return
          }
          if (method !== 'POST') {
            send(res, 405, { ok: false, error: '只收 GET / POST' })
            return
          }
          const raw = await readBody(req)
          let patch = {}
          try {
            patch = raw ? JSON.parse(raw) : {}
          } catch {
            send(res, 400, { ok: false, error: '发过来的不是 JSON' })
            return
          }
          const loaded = loadSeaConfig(SEA_CONFIG_FILE, { log })
          const result = patchSeaConfig(loaded.cfg, patch, { organSchemas: { remember: EDITABLE } })
          if (!result.ok) {
            send(res, 400, { ok: false, accepted: result.accepted, rejected: result.rejected })
            return
          }
          saveSeaConfig(SEA_CONFIG_FILE, result.cfg)
          log(`总控卡改了统一配置：${result.accepted.map((a) => a.key).join('、')}`)
          // seaOverrides 叠层（M2-M4）按 REFRESH_MS 自重读盘，三器官自己捡到新值——这里不用逐个通知。
          send(res, 200, { ok: true, accepted: result.accepted, rejected: result.rejected })
        }),
      ],
    ]
    const disposers = []
    for (const [path, handler] of routes) {
      try {
        const d = webServer.register({ kind: 'prefix', path: `/dsh-remember${path}`, handler })
        if (typeof d === 'function') disposers.push(d)
        else if (d && typeof d.dispose === 'function') disposers.push(() => d.dispose())
      } catch (err) {
        log(`路由挂不上 ${path}：${String(err?.message ?? err).slice(0, 200)}`)
      }
    }
    log(
      disposers.length
        ? `设置页数据接口已挂上：${routes.map(([p]) => `/dsh-remember${p}`).join('、')}（${disposers.length} 条）——R1-L2 修正：路由清单动态取，不再手写三条漏 /ui`
        : '设置页数据接口一条都没挂上',
    )
    ctx.effect(() => () => {
      for (const d of disposers) {
        try {
          d()
        } catch {
          /* ignore */
        }
      }
    })
  }

  registerRoutes()

  const s = summaryOf(book.nodes, Date.now())
  log(
    `启动 v${VERSION}：账本 ${book.files.memory}（${s.total} 条，活着 ${s.alive}，按住 ${s.sealed}）；` +
      `挂到 ${getCfg().targetRoot || '（哪条会话都挂）'}；原话层 ${readJsonLines(book.files.lines, 0).length} 行`,
  )

  // R14-S1：影子账句柄随插件卸载关闭——热重载/双实例窗口不积攒 db 句柄。
  ctx.effect(() => () => {
    try { sqliteMirror?.close() } catch { /* 尽力关 */ }
  })

  // 宿主不看返回值（卸载只认 ctx.effect 的 teardown）；这对象是给冒烟直接驱动心跳用的。
  return { wakeBeat, wakeState }
}
// R14-S1 实测窗口 2026-12-17T10:4x：sqliteMirror 生产开启（本行仅作重载触发器，可留可删）
