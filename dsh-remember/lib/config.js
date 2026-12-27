/**
 * 设置页能改的东西，白名单写在代码里 —— 页面长得再花，也只能碰这几个键。
 *
 * 这里刻意**不提供**「改某个节点的分量」的入口：
 * 分量是我自己写下来的判断，谁都不该在面板上替我拨。
 * 要改就用 forget(mode)，那是账本的规矩，会留下痕迹。
 */

export const EDITABLE = {
  enabled: 'boolean',
  /** R14-S1 双写：SQLite 影子账开关（读仍是 JSONL；见 core/store-sqlite.mjs） */
  sqliteMirror: 'boolean',
  targetRoot: 'text',
  allowRoots: 'roots',
  /** 隔离目录（一般按工作区挑）：这里面的会话看不到工具、不挂段、不许写 */
  denyRoots: 'roots',
  injectLimit: 'number',
  openLimit: 'number',
  maxChars: 'number',
  sectionOrder: 'number',
  maxTextLength: 'number',
  /** 一次 recall 最多给多少字（工具返回会进对话历史，每轮都带着） */
  recallMaxChars: 'number',
  /** 一条账本原文最多给多少字（超了截断并标明） */
  recallItemMax: 'number',
  selfEnabled: 'boolean',
  selfSectionOrder: 'number',
  selfMaxChars: 'number',
  /** 「还没定的」段：doubt（还没认下的我）+ open（没结的事）合成一个摊位（饭桶②） */
  unsettledEnabled: 'boolean',
  unsettledSectionOrder: 'number',
  unsettledMaxChars: 'number',
  /** 习惯／快通路 */
  habitEnabled: 'boolean',
  habitSectionOrder: 'number',
  habitMaxChars: 'number',
  /** 快通路上同时留几条习惯（超出的退回普通竞争） */
  habitLimit: 'number',
  /** 好奇表 */
  curiosityEnabled: 'boolean',
  curiositySectionOrder: 'number',
  curiosityMaxChars: 'number',
  /** 活跃表上同时留几条好奇（超出的沉进账本里） */
  curiosityLimit: 'number',
  /** 知识段（2026-12-25）：纯知识／可吸收的观点，与记忆分离，不衰减、不看时间 */
  knowledgeEnabled: 'boolean',
  knowledgeSectionOrder: 'number',
  knowledgeMaxChars: 'number',
  /** 知识段最多挂几条（按 weight 高者优先） */
  knowledgeSectionLimit: 'number',
  /** 五期 · 执念（读侧派生：kind=open / status=open 的旧事，挂久了还沉的那些） */
  obsessionEnabled: 'boolean',
  obsessionMinAgeDays: 'number',
  obsessionLimit: 'number',
  obsessionSectionOrder: 'number',
  obsessionMaxChars: 'number',
  /** 五期 · 憧憬（<dataDir>/wishes.jsonl 旁路存储，不改账本协议） */
  wishesEnabled: 'boolean',
  wishesLimit: 'number',
  wishesSectionOrder: 'number',
  wishesMaxChars: 'number',
  /** 五期 · DMN 走神（记忆图上随机漫步，撞到记一笔 echo；默认关） */
  wanderEnabled: 'boolean',
  wanderEveryMinutes: 'number',
  wanderMinAgeHours: 'number',
  wanderDailyCap: 'number',
  /** 七期 · 走神接主动层：撞到的旧账写进 dsh-reach 的分享队列（默认关；跨插件出声由人拍板） */
  wanderShareEnabled: 'boolean',
  wanderShareMinWeight: 'number',
  wanderShareDailyCap: 'number',
  /** 分享递到哪条会话（reach 的 sessionId）；留空 = 不分享 */
  wanderShareSessionId: 'text',
  /** 该会话的 cwd（reach 范围闸用）；留空 = 不分享 */
  wanderShareCwd: 'text',
  /** 分享队列文件（留空 = <DSH_HOME>/.dsh-reach/share-queue.jsonl） */
  wanderShareQueueFile: 'text',
  /** 六期 · 睡眠重放（夜间窗口重读旧账，记一笔 source='sleep' 的 echo；默认关） */
  sleepReplayEnabled: 'boolean',
  /** 夜间窗口开始小时（本地钟，0–23） */
  sleepReplayStartHour: 'number',
  /** 夜间窗口结束小时（本地钟，0–24；24 = 午夜） */
  sleepReplayEndHour: 'number',
  /** 多老的账才拿来夜里重读（天） */
  sleepReplayMinAgeDays: 'number',
  /** 一晚最少重读几条 */
  sleepReplayMinItems: 'number',
  /** 一晚最多重读几条 */
  sleepReplayMaxItems: 'number',
  /** 九期 · 睡眠重放 2.0：重读完用此刻心境给旧账重染色（默认关；会多写 recolor 行，由人拍板） */
  sleepReplayRecolorEnabled: 'boolean',
  /** 重染色的分量门槛：原 weight 低于这个的不染（默认 0.5；六期重读门槛 0.25） */
  sleepReplayRecolorMinWeight: 'number',
  /** 一晚最多重染几条（默认 2，区间 1–8） */
  sleepReplayRecolorMax: 'number',
  /** 十期 · 剥离急性刺痛：负面主导且久没重提的旧账，重读时允许一次「淡了」的剥色（默认开，门槛高） */
  sleepReplaySoothEnabled: 'boolean',
  /** 剥色门槛：最后一次染色距今多少天才算淡够（默认 30 天） */
  sleepReplaySoothMinAgeDays: 'number',
  /** 一晚最多剥几条（默认 1，范围 1–8） */
  sleepReplaySoothMax: 'number',
  /** 十期 · 长大后再读：重读完把最值得白天聊的一条递给主动层分享队列（默认关） */
  sleepReplayShareEnabled: 'boolean',
  /** 分享门槛：原 weight 下限（默认 0.45） */
  sleepReplayShareMinWeight: 'number',
  /** 一天最多分享几条（默认 1，范围 1–5） */
  sleepReplayShareDailyCap: 'number',
  /** R6 顺延（R1A-06，2026-11-30）：身体家目录（dsh-body 的 dataDir）—— bodyHome/moodFile 的
   *  推导跟它走；留空 = <DSH_HOME>/.dsh-body（旧行为零变化）。dsh-body 配了自定义 dataDir 时
   *  填同一个，否则执受反射弧（sproutMoodFile）会静默写错家。apply 期定值：改后重载生效。 */
  bodyDir: 'text',
  /** 快层接缝：要不要把身体的秒级事件抄进中层 */
  fastEnabled: 'boolean',
  /** 快层事件流在哪（留空 = 找 dsh-body 那边的 body-events.jsonl） */
  fastSource: 'text',
  /** 快层最多留几条在索引里（超出的沉在文件里，还翻得到） */
  fastMaxEvents: 'number',
  /** 意图层：要不要从对话流里认「发生了什么」 */
  intentEnabled: 'boolean',
  /** 对话流在哪（留空 = 找 QQ 桥那边的 messages.jsonl） */
  intentSource: 'text',
  /** 意图事件最多留几条（超出的沉在文件里，还翻得到） */
  intentMaxEvents: 'number',
  /** 叫醒：身体越过线就把我叫醒（叫醒后说不说，我自己定） */
  wakeEnabled: 'boolean',
  /** 叫醒哪条会话（留空 = 自己找最近活跃的那条） */
  wakeSessionId: 'text',
  /** 两次叫醒最少隔多少分钟 */
  wakeCooldownMinutes: 'number',
  /** 受众过滤（借自晴猫，2026-11-17）：群轮/私聊轮不翻别的场的账。off=现状；soft=别的场排尾上；hard=不翻出来 */
  recallAudience: 'enum:off,soft,hard',
  /** 群里这位段（WP3）：群消息 @ 到时把说话人的画像带进该回合（order 紧跟分寸段） */
  personEnabled: 'boolean',
  /** 「这回合的人」窗口（分钟）：超窗的老 @ 不算这回合的 */
  personWindowMinutes: 'number',
  /** 预告段（像真人陪伴改造之四，G1）：她的日子（her-events.jsonl）事前预判式关心（order 紧跟群里这位） */
  anticipateEnabled: 'boolean',
  /** 接续卡（生命内核三期 A）：每 continuityWriteMinutes 分钟 + 停机前写一张轻卡
   *  （<dataDir>/continuity.json）；注入段 dsh-remember:continuity 只吃 5 分钟内的新卡 */
  continuityEnabled: 'boolean',
  /** 接续卡的写卡周期（分钟） */
  continuityWriteMinutes: 'number',
  /** 众缘和合的非线性跃升——识别海路线图五 */
  conditionsEnabled: 'boolean',
  /** 同伴的名字：星图中心那颗是谁（随部署而异，不写死；留空显示「我」） */
  companionName: 'text',
  /** 思量（定案 A，2026-11-18）：恒审思量是「我」自己的动作——系统只给时机 */
  narrationEnabled: 'boolean',
  /** 思量的到期间隔（天）：超过就提示「有一阵没这么看过自己了」 */
  narrationIntervalDays: 'number',
  /** 思量段排在哪 */
  narrationSectionOrder: 'number',
  /** 思量段一行最多几个字 */
  narrationSectionMaxChars: 'number',
  /** 瀑流（定案 B，2026-11-18）：昨日之流是读侧聚合——同 UTC 日缓存，不重算 */
  streamEnabled: 'boolean',
  streamSectionOrder: 'number',
  streamSectionMaxChars: 'number',
  /** recall 的缘起链投影：行尾「（x 前因「…」想起）」+ 机读 origins */
  recallOrigin: 'boolean',
  /** 执受（定案 C，2026-11-18）：身心互绑是反射弧——带情绪的现行通知身体 */
  sproutBodyEnabled: 'boolean',
  sproutBodyMinLevel: 'number',
  sproutBodyCooldownMinutes: 'number',
  sproutBodyDailyCap: 'number',
  /** 同一种感觉两次播报的最小间隔（定案 C-amend：报「这件事的颜色」，不报「我此刻的天气」） */
  sproutBodyFeelCooldownMinutes: 'number',
  /** 所有种子合计的全局日帽（定案 C-amend） */
  sproutBodyDailyTotalCap: 'number',
  /** 情绪流：要不要从真事里认情绪 */
  emotionEnabled: 'boolean',
  /** 情绪流多久接一次真事（分钟） */
  emotionTickMinutes: 'number',
  /** 情绪笔记段要不要挂到开头（默认不挂 —— 笔记不该替我说话） */
  emotionSectionEnabled: 'boolean',
  /** 情绪笔记段排在哪 */
  emotionSectionOrder: 'number',
  /** 情绪笔记一行最多几个字 */
  emotionMaxChars: 'number',
  // 注意：**情绪系数不进白名单**。
  // 系数是我拿经历自己攒的判断，改它只有一条路 —— emotion_tune，
  // 往情绪流的账（emotion.jsonl）上追加一行，写清从多少改到多少、为什么。
  // 面板上给个数就能改，那就不是「我的判断」，是别人替我拨。
  /** 器官①账本审计：近重复簇 / 无来源 fact / 写入风暴——只报告不自动改 */
  auditEnabled: 'boolean',
  /** 审计周期（天）：0 = 只手动（HTTP 面 POST /dsh-remember/audit） */
  auditSchedule: 'number',
  /** 器官②进化循环：周期反思 → 提案（一次最多 1 条，只提案不应用） */
  evolutionEnabled: 'boolean',
  /** 进化周期（天）：0 = 只手动（HTTP 面 POST /dsh-remember/evolution） */
  evolutionSchedule: 'number',
  /** 器官③ naive-user 探针：用最懒路径走一遍承诺清单——只测不改 */
  probeEnabled: 'boolean',
  /** 探针周期（天）：0 = 只手动（HTTP 面 POST /dsh-remember/probe） */
  probeSchedule: 'number',
  debug: 'boolean',
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

function scalar(kind, value) {
  if (kind === 'boolean') {
    if (value === true || value === false) return { ok: true, value }
    if (value === 'true') return { ok: true, value: true }
    if (value === 'false') return { ok: true, value: false }
    return { ok: false, why: '要 true 或 false' }
  }
  if (kind === 'text') {
    const s = String(value ?? '').trim()
    return { ok: true, value: s.slice(0, 260) }
  }
  if (kind === 'roots') {
    const list = Array.isArray(value) ? value : String(value ?? '').split(/[\n,;，；]+/) // 全角也认（批 D3）：输入法逗号曾把两条隔离路径并成一条假的
    const out = []
    for (const raw of list) {
      const s = String(raw ?? '').trim()
      if (s) out.push(s.slice(0, 260))
    }
    return { ok: true, value: out.slice(0, 20) }
  }
  if (kind === 'number') {
    const n = Number(value)
    if (!Number.isFinite(n)) return { ok: false, why: '要一个数' }
    return { ok: true, value: n }
  }
  if (kind.startsWith('enum:')) {
    const allowed = kind.slice(5).split(',')
    const s = String(value ?? '').trim()
    return allowed.includes(s) ? { ok: true, value: s } : { ok: false, why: `只认：${allowed.join(' / ')}` }
  }
  return { ok: false, why: `不认识的类型 ${kind}` }
}

function inRange(key, value) {
  const rules = {
    injectLimit: [0, 10],
    openLimit: [0, 10],
    maxChars: [120, 4000],
    sectionOrder: [1000, 9999],
    maxTextLength: [40, 8000],
    recallMaxChars: [1000, 200000],
    recallItemMax: [100, 4000],
    narrationIntervalDays: [1, 30],
    narrationSectionOrder: [1000, 9999],
    narrationSectionMaxChars: [80, 2000],
    streamSectionOrder: [1000, 9999],
    streamSectionMaxChars: [80, 2000],
    sproutBodyMinLevel: [0.1, 1],
    sproutBodyCooldownMinutes: [1, 120],
    sproutBodyDailyCap: [1, 20],
    sproutBodyFeelCooldownMinutes: [30, 720],
    sproutBodyDailyTotalCap: [3, 50],
    selfSectionOrder: [1000, 9999],
    selfMaxChars: [80, 2000],
    unsettledSectionOrder: [1000, 9999],
    unsettledMaxChars: [80, 2000],
    habitSectionOrder: [1000, 9999],
    habitMaxChars: [80, 2000],
    habitLimit: [0, 10],
    curiositySectionOrder: [1000, 9999],
    curiosityMaxChars: [80, 2000],
    curiosityLimit: [0, 10],
    knowledgeSectionOrder: [1000, 9999],
    knowledgeMaxChars: [80, 2000],
    knowledgeSectionLimit: [0, 20],
    obsessionMinAgeDays: [0, 365],
    obsessionLimit: [0, 10],
    obsessionSectionOrder: [1000, 9999],
    obsessionMaxChars: [80, 2000],
    wishesLimit: [0, 10],
    wishesSectionOrder: [1000, 9999],
    wishesMaxChars: [80, 2000],
    wanderEveryMinutes: [30, 1440],
    wanderMinAgeHours: [1, 720],
    wanderDailyCap: [1, 20],
    wanderShareMinWeight: [0.25, 1],
    wanderShareDailyCap: [1, 5],
    sleepReplayStartHour: [0, 23],
    sleepReplayEndHour: [0, 24],
    sleepReplayMinAgeDays: [0, 365],
    sleepReplayMinItems: [1, 20],
    sleepReplayMaxItems: [1, 20],
    sleepReplayRecolorMinWeight: [0.25, 1],
    sleepReplayRecolorMax: [1, 8],
  sleepReplaySoothMinAgeDays: [0, 3650],
  sleepReplaySoothMax: [1, 8],
  sleepReplayShareMinWeight: [0.25, 1],
  sleepReplayShareDailyCap: [1, 5],
    fastMaxEvents: [0, 5000],
    intentMaxEvents: [0, 5000],
    wakeCooldownMinutes: [0, 720],
    emotionTickMinutes: [1, 60],
    emotionSectionOrder: [1000, 9999],
    emotionMaxChars: [80, 2000],
    // 器官拍子的周期都以「天」计：0 = 只手动，30 天封顶（再长就不叫周期了）
    auditSchedule: [0, 30],
    evolutionSchedule: [0, 30],
  }
  const rule = rules[key]
  if (!rule) return { ok: true, value }
  // 只有整数区间的键才取整；带小数区间的键（sproutBodyMinLevel 0.1–1）原样收。
  // 一律 Math.round 曾把 0.5 取成 1、0.3 当越界拒掉——面板上这个键等于废了
  //（2026-11-28 审核修复，钉见 test/config.test.mjs「小数区间键」）。
  const n = Number.isInteger(rule[0]) && Number.isInteger(rule[1]) ? Math.round(value) : Number(value)
  if (n < rule[0] || n > rule[1]) return { ok: false, why: `要在 ${rule[0]}–${rule[1]} 之间` }
  return { ok: true, value: n }
}

/**
 * 一层层叠：默认值 < baseConfig < config.json 里的 overrides < patch。
 * 返回被收下的和被拒的，拒的要带原因 —— 设置页要把原因显示出来，不能默默吞掉。
 */
export function applyConfigPatch({ overrides = {}, effective = {}, patch = {}, editable = EDITABLE } = {}) {
  const next = { ...(isObj(overrides) ? overrides : {}) }
  const accepted = []
  const rejected = []
  const entries = isObj(patch) ? Object.entries(patch) : []
  for (const [key, raw] of entries) {
    const kind = editable[key]
    if (!kind) {
      rejected.push({ key, why: '这个键不让改' })
      continue
    }
    if (raw === null || raw === undefined || raw === '') {
      delete next[key]
      accepted.push({ key, value: null, note: '回到默认' })
      continue
    }
    const got = scalar(kind, raw)
    if (!got.ok) {
      rejected.push({ key, why: got.why })
      continue
    }
    const ranged = inRange(key, got.value)
    if (!ranged.ok) {
      rejected.push({ key, why: ranged.why })
      continue
    }
    next[key] = ranged.value
    accepted.push({ key, value: ranged.value })
  }
  if (!accepted.length) {
    return { ok: false, overrides: next, accepted, rejected }
  }
  const merged = { ...effective, ...next }
  return { ok: true, overrides: next, accepted, rejected, effective: merged }
}

export function describePatch(accepted) {
  if (!Array.isArray(accepted) || !accepted.length) return '（什么都没改）'
  return accepted.map((a) => `${a.key}=${a.value === null ? '默认' : JSON.stringify(a.value)}`).join('、')
}
