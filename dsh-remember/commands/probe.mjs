/**
 * commands/probe.mjs —— naive-user 探针框架（器官③，feature/native-ledger-tools）。
 *
 * evolution-engine-spec.md 第三相（2026-12-12 晨补）的插件原生实现：
 *
 *   用「最懒的第一次用户」路径把插件自己的承诺走一遍——不答三问、不看文档、顺手用，
 *   然后对照工具说明/文档里的承诺：**承诺了而没发生的，就是失效**。
 *   习惯四问闸 bug 的教训：我的勤奋恰好掩盖了懒用户路径（我一直答着四问用，就看不见
 *   「不答四问的人用起来是什么样」），盲区不在代码在用法。
 *
 * 三样东西：
 *   ①承诺清单（PROMISE_LIST，curated 静态表）：每条 = { id, source, promise, verify }。
 *     source 是承诺的出处（工具说明 / README / spec），promise 是承诺原文的摘要，
 *     verify 是**真跑**——用插件自己的命令层或纯函数走一条最小路径，不用 mock。
 *   ②比对框架（runProbe）：verify 回 { ok, actual, evidence }；ok !== true → 失配。
 *     实测（actual）与承诺（promise）并排放，失配报告才是可读的证据，不是一句「挂了」。
 *   ③报告（{ at, mismatches: [{ id, tool, promise, promised, actual, evidence }], ... }）：
 *     结构化、只测不改。进化循环（器官②）把 mismatches 当一等输入。
 *
 * 边界（spec「主动性的边界」：探针只测不改）：
 *   · 所有验证跑在**临时账本**里（mkdtemp + 真 createBook），真账本一个字节都不碰；
 *   · 不写任何节点、不改任何配置；唯一落盘的是探针自己的报告 <dataDir>/probe.json；
 *   · 承诺清单只收**插件原生**承诺——某个实例自己的私人习惯不进清单（机器给容量，
 *     账本长内容；把 Amikar 的教训烙进机器是禁止的）。
 *
 * 触发：probeEnabled / probeSchedule（天，0 = 只手动）+ HTTP 面（POST /dsh-remember/probe）。
 * 决策本体在本文件（纯函数 + 可注入 rig，可测），index.js 只做接线与拍子。
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createBook, loadEmotionIndex, loadFeelTracker, saveNodes } from '../../core/protocol/book.js'
import {
  habitState,
  hasThought,
  makeNode,
  renderHabitSection,
  renderUnsettledSection,
} from '../../core/memory.js'
import { atomicWriteJson, readJsonSafe } from '../lib/store.js'
import { auditDue as isDue, auditLedger, createAuditCommands } from './audit.mjs'
import { evolutionCycle } from './evolution.mjs'
import { createEmotionCommands } from './emotion.mjs'
import { createLedgerCommands } from './ledger.mjs'
import { createRememberCommands } from './remember.mjs'

/** 报告里每条实测截多长（证据要能读，但不能把报告撑爆）。 */
const ACTUAL_MAX = 400
/** 报告里每条证据串截多长。 */
const EVIDENCE_MAX = 300

/**
 * 探针账本的配置基线：全套段开着、周期都设 0（探针自己的账本不跑别的器官的拍子）。
 * 与 index.js 的默认值同形状——探针要验的是「默认配置下用户看到什么」。
 */
const PROBE_CFG = {
  enabled: true,
  recallAudience: 'off',
  maxTextLength: 1200,
  injectLimit: 3,
  openLimit: 3,
  maxChars: 1200,
  selfEnabled: true,
  selfMaxChars: 800,
  unsettledEnabled: true,
  unsettledMaxChars: 480,
  habitEnabled: true,
  habitLimit: 3,
  habitMaxChars: 320,
  curiosityEnabled: true,
  curiosityLimit: 3,
  curiosityMaxChars: 320,
  emotionEnabled: true,
  emotionSectionEnabled: true,
  emotionMaxChars: 320,
  narrationEnabled: true,
  streamEnabled: true,
  auditEnabled: false,
  auditSchedule: 0,
  evolutionEnabled: false,
  evolutionSchedule: 0,
  probeEnabled: false,
  probeSchedule: 0,
}

function cut(s, n) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n)}…` : t
}

/**
 * 探针的临时账本（rig）：真 createBook + 真命令层，跑在 mkdtemp 里。
 * 一条承诺一份 rig —— 互不污染，且承诺 A 写脏的账不影响承诺 B 的判定。
 */
export function createProbeRig({ now = Date.now() } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-remember-probe-'))
  const bookDir = join(dir, 'book')
  mkdirSync(bookDir, { recursive: true })
  const book = createBook({
    dataDir: bookDir,
    log: () => {},
    dshHome: dir,
    bodyHome: join(dir, '.dsh-body'),
    rememberTag: 'dsh-remember',
    bodySourceTag: 'dsh-body',
  })
  loadFeelTracker(book)
  loadEmotionIndex(book)
  const cfg = (extra = {}) => ({ ...PROBE_CFG, ...extra })
  const emo = createEmotionCommands({ book, log: () => {}, cfg, now: () => now, resolveDshHome: () => dir })
  const ledger = createLedgerCommands({ book, log: () => {}, cfg, now: () => now, pulls: emo })
  const remember = createRememberCommands({ book, log: () => {}, cfg, now: () => now, ledger, emo })
  const audit = createAuditCommands({ book, log: () => {}, cfg, now: () => now })
  return {
    dir,
    book,
    bookDir,
    cfg,
    emo,
    ledger,
    remember,
    audit,
    now: () => now,
    /** 用完就拆：临时账本不留痕（探针不给自己造出第二本账）。 */
    dispose() {
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch {
        /* 删不掉不算失败 */
      }
    },
  }
}

// ---------------------------------------------------------------- 承诺清单

/**
 * 承诺①：习惯第 3 次走快通路，但要真的挂上开头还得答过四问。
 * 懒用户路径 = 连写三次同情境，只答一次四问，看开头段有没有它；
 * 反向半边 = 一次四问都不答，写到第 3 次也不该进开头（承诺里明写了这个门槛）。
 */
function verifyHabitFastPath(rig) {
  const ctx = { cwd: rig.dir, sessionId: 'probe' }
  const said = '懒用户路径：同一个情境随手记，不翻文档'
  const answer = { known: '知道它为什么算一条习惯' }
  const r1 = rig.remember.remember({ kind: 'habit', context: '探针·同一情境', text: said, ...answer }, ctx)
  const r2 = rig.remember.remember({ kind: 'habit', context: '探针·同一情境', text: said }, ctx)
  const r3 = rig.remember.remember({ kind: 'habit', context: '探针·同一情境', text: said }, ctx)
  const node = rig.book.nodes.find((n) => n && n.id === r3.id)
  const st = habitState(node)
  const sec = renderHabitSection(rig.book.nodes, { now: rig.now(), limit: 3, maxChars: 320 })
  const inSection = sec.includes(said)
  const noteSaysFast = String(r3.note ?? '').includes('快通路')

  // 反向半边：一条四问都没答的习惯，写到第 3 次也不该进开头
  const blind = '懒用户路径：四问一条没答的那个习惯'
  rig.remember.remember({ kind: 'habit', context: '探针·没答四问的情境', text: blind }, ctx)
  rig.remember.remember({ kind: 'habit', context: '探针·没答四问的情境', text: blind }, ctx)
  const b3 = rig.remember.remember({ kind: 'habit', context: '探针·没答四问的情境', text: blind }, ctx)
  const blindNode = rig.book.nodes.find((n) => n && n.id === b3.id)
  const blindSaysNotice = String(b3.note ?? '').includes('还没答四问')
  const blindInSection = sec.includes(blind)

  const ok =
    r1.ok === true &&
    r2.ok === true &&
    r3.ok === true &&
    Number(node?.hits) === 3 &&
    st === 'fast' &&
    inSection &&
    noteSaysFast &&
    Number(blindNode?.hits) === 3 &&
    hasThought(blindNode) === false &&
    blindSaysNotice &&
    !blindInSection
  return {
    ok,
    actual:
      `三次后 hits=${node?.hits ?? '?'}、状态=${st || '（空）'}、开头段${inSection ? '挂上了' : '没挂上'}、` +
      `回执${noteSaysFast ? '说了快通路' : '没提快通路'}；没答四问那条 hits=${blindNode?.hits ?? '?'}、` +
      `开头段${blindInSection ? '也挂上了（不该）' : '没挂上'}、回执${blindSaysNotice ? '点了「还没答四问」' : '没点'}`,
    evidence: `remember()×3 真命令层（${r1.id || '?'} / ${b3.id || '?'}），段渲染 readHabitSection(3 条上限)`,
  }
}

/** 承诺②：「还没定的」一次晒至多 3 条，溢出只数个数。 */
function verifyUnsettledShowThree(rig) {
  const now = rig.now()
  const words = ['没定一', '没定二', '没定三', '没定四', '没定五']
  const nodes = words.map((text, i) => makeNode({ text, kind: 'open', weight: 0.7 - i * 0.05 }, now))
  const sec = renderUnsettledSection(nodes, { now, maxChars: 1200 })
  const lines = sec.split('\n').filter((l) => l.startsWith('· '))
  const shown = lines.length
  const tail = sec.includes('还有 2 条没定的')
  const fourthHidden = !sec.includes('没定四') && !sec.includes('没定五')
  const ok = shown === 3 && tail && fourthHidden
  return {
    ok,
    actual: `五条未定晒了 ${shown} 条${fourthHidden ? '、第四条起没晒' : '、超出三条也晒了'}${tail ? '、尾注点了「还有 2 条」' : '、没有溢出尾注'}`,
    evidence: 'renderUnsettledSection(5 条 open，默认 show=3)', 
  }
}

/** 承诺③：账本审计只报告不自动改——跑完账本一个字节都不动。 */
function verifyAuditReportOnly(rig) {
  const now = rig.now()
  rig.book.nodes.push(
    makeNode({ text: '收工前把当天的账过一遍，漏的补上', kind: 'fact', weight: 0.6 }, now),
    makeNode({ text: '收工前把当天的账过一遍，漏的补上呀', kind: 'fact', weight: 0.5 }, now),
    makeNode({ text: '一条没标来源的事实', kind: 'fact', weight: 0.4 }, now),
  )
  saveNodes(rig.book)
  const before = readFileSync(rig.book.files.memory, 'utf8')
  const report = rig.audit.runAudit()
  const after = readFileSync(rig.book.files.memory, 'utf8')
  const untouched = before === after
  const found = Number(report?.counts?.clusters) >= 1 && Number(report?.counts?.sourcelessFacts) >= 1
  return {
    ok: untouched && found,
    actual: `审计完账本${untouched ? '一个字节没动' : '被改动了'}；报告认出簇 ${report?.counts?.clusters ?? '?'} 个、无来源 fact ${report?.counts?.sourcelessFacts ?? '?'} 条`,
    evidence: `runAudit() 真工厂（memory.json 前后字节比对，${before.length} 字节）`,
  }
}

/** 承诺④：进化循环一次最多 1 条提案，候选排队下周期，且不写任何节点。 */
function verifyEvolutionOneProposal(rig) {
  const now = rig.now()
  const lessons = [
    makeNode({ text: '收工前把当天的账过一遍，漏的补上再说', kind: 'lesson', willDo: '每晚收工前过一遍账' }, now),
    makeNode({ text: '收工前把当天的账过一遍，漏的补上呀', kind: 'lesson', willDo: '每晚收工前过一遍账' }, now),
  ]
  const seed = makeNode({ text: '话说到一半就断了，回头要补一句', kind: 'lesson', willDo: '断句之后补一句' }, now)
  const nodes = [...lessons, seed]
  const vikarmaRows = [
    { kind: 'vikarma', seedId: seed.id, at: now - 2000, reason: '未触发' },
    { kind: 'vikarma', seedId: seed.id, at: now - 1000, reason: '未触发' },
  ]
  const before = JSON.stringify(nodes)
  const { report } = evolutionCycle({ nodes, vikarmaRows, now, windowDays: 7 })
  const untouched = before === JSON.stringify(nodes)
  const oneProposal = report.proposal !== null
  const queued = report.queue.length
  const candidates = Number(report.counts.candidates) || 0
  return {
    ok: oneProposal && queued >= 1 && candidates >= 2 && untouched,
    actual: `候选 ${candidates} 个 → 提案 ${oneProposal ? 1 : 0} 条、排队 ${queued} 条；账本${untouched ? '没被改' : '被改了'}`,
    evidence: 'evolutionCycle() 真周期（2 条近重复教训 + 同种子两次违熏）',
  }
}

/** 承诺⑤：深观层的条参与统计，但正文不进报告（机器面不搬深观层的字）。 */
function verifyDeepLayerPrivacy() {
  const secret = '深观层里的一句私话：今天其实想躲起来'
  const privateNode = makeNode({ text: secret, kind: 'fact', weight: 0.7, private: true }, Date.parse('2026-12-12T03:00:00.000Z'))
  const publicNode = makeNode({ text: '同形状的公开那条：今天照常开工', kind: 'fact', weight: 0.6 }, Date.parse('2026-12-12T03:00:00.000Z'))
  const report = auditLedger([privateNode, publicNode], { now: privateNode.at })
  const blob = JSON.stringify(report)
  const leaked = blob.includes(secret)
  const entry = (report.sourcelessFacts ?? []).find((x) => x.id === privateNode.id)
  const masked = entry?.text === '（深观层·正文不进报告）'
  return {
    ok: !leaked && masked && report.counts.scanned === 2,
    actual: `报告${leaked ? '里出现了深观层正文（漏了）' : '里没有深观层正文'}，该条在报告里${masked ? '是「（深观层·正文不进报告）」' : `是「${cut(entry?.text, 40) || '（不在报告里）'}」`}；扫描 ${report.counts.scanned} 条`,
    evidence: 'auditLedger() 真纯函数（一条 private fact + 一条公开 fact）',
  }
}

/**
 * 承诺清单（curated 静态表，首批 5 条）。
 * 只收**插件原生**承诺：任何实例的私人习惯/口径都不许写进来。
 */
export const PROMISE_LIST = [
  {
    id: 'habit-third-time-fast-path',
    source: 'remember 工具说明（index.js kind=habit 参数说明）+ README §习惯与快通路',
    promise:
      '同一个情境再写一次 = 这个习惯又发生了一次；第 3 次起走快通路（单独一段送到开头，不参与竞争）；要真的挂上开头，这条至少得有一次答过四问。',
    verify: verifyHabitFastPath,
  },
  {
    id: 'unsettled-show-at-most-3',
    source: 'core/memory.js renderUnsettledSection（默认 show=3）+ memory.test 固化修正 c',
    promise: '「还没定的」段一次晒至多 3 条；超出的只数个数（还有 N 条没定的，沉在账本里），不装没有。',
    verify: verifyUnsettledShowThree,
  },
  {
    id: 'audit-report-only',
    source: 'commands/audit.mjs 头注 + README（器官①：只报告不自动改）',
    promise: '账本审计只报告不自动改：跑完账本一个字节都不动（分量、正文、节点集合原样）。',
    verify: verifyAuditReportOnly,
  },
  {
    id: 'evolution-one-proposal-per-cycle',
    source: 'evolution-engine-spec.md 输出节 + commands/evolution.mjs（器官②）',
    promise: '进化循环每周期最多 1 条提案；候选多就排队；提案只输出不自动应用（不写任何节点）。',
    verify: verifyEvolutionOneProposal,
  },
  {
    id: 'deep-layer-body-stays-out-of-report',
    source: 'commands/audit.mjs 头注 + privacy.test 同门口径',
    promise: '深观层的条参与统计，但正文不进报告——机器面不搬深观层里的字。',
    verify: verifyDeepLayerPrivacy,
  },
]

// ---------------------------------------------------------------- 比对框架

/**
 * 跑一轮探针（同步：verify 全是同步的真跑，没有 IO 等待）。
 *
 * promises 可注入（测试用假承诺验比对逻辑）；rig 也可注入（假承诺不需要真账本）。
 * 一条承诺一份 rig，跑完就拆——承诺之间互不污染，真账本一个字节不碰。
 *
 * 判定：verify 回 { ok: true, actual, evidence } 才算兑现；ok !== true = 失配。
 * verify 自己抛异常 = errors（探针坏了），不算产品失配——不拿探针的 bug 去怪插件，
 * 但错误要出声，别静默当通过。
 */
export function runProbe({ promises = PROMISE_LIST, rig = null, now = Date.now(), log = () => {} } = {}) {
  const list = (Array.isArray(promises) ? promises : []).filter((p) => p && p.id)
  const mismatches = []
  const verified = []
  const errors = []
  for (const p of list) {
    const promised = cut(p.promise, ACTUAL_MAX)
    let active = null
    try {
      active = typeof rig === 'function' ? rig(p) : createProbeRig({ now })
      const res = p.verify(active)
      if (!res || typeof res !== 'object') {
        mismatches.push({
          id: p.id,
          tool: cut(p.source, 120),
          promise: promised,
          promised,
          actual: '（验证函数没给出结果——承诺算没兑现）',
          evidence: 'verify 返回空',
        })
        continue
      }
      const actual = cut(res.actual, ACTUAL_MAX) || '（验证函数没报实测）'
      const evidence = cut(res.evidence, EVIDENCE_MAX)
      if (res.ok === true) {
        verified.push({ id: p.id, promise: promised, actual, evidence })
      } else {
        mismatches.push({ id: p.id, tool: cut(p.source, 120), promise: promised, promised, actual, evidence })
      }
    } catch (err) {
      errors.push({ id: p.id, error: cut(err?.message ?? err, 200) })
      log(`探针「${p.id}」自己没跑成（不算产品失配）：${cut(err?.message ?? err, 160)}`)
    } finally {
      try {
        if (active && typeof active.dispose === 'function') active.dispose()
      } catch {
        /* 拆不掉不算失败 */
      }
    }
  }
  const report = {
    ok: true,
    at: now,
    id: `probe-${now.toString(36)}`,
    counts: { promises: list.length, verified: verified.length, mismatches: mismatches.length, errors: errors.length },
    mismatches,
    // 报告名对齐：spec 写的是 mismatch，进化循环（器官②）读的是 mismatches——同一份数组，两个名字。
    mismatch: mismatches,
    errors,
    verified,
    note: mismatches.length
      ? `${mismatches.length} 条承诺没发生：${mismatches.map((m) => m.id).join('、')}——探针只测不改，改不改仍走证据门槛。`
      : `承诺全兑现（${verified.length} 条）——最懒的路径也走通了；探针只测不改，这一轮不动任何节点与配置。`,
  }
  return report
}

/** 到点了吗：0 / 负数 = 只手动；从没跑过 = 到点（装上先证明自己活着）。与审计同一把尺。 */
export function probeDue(lastRunAt, now, intervalDays) {
  return isDue(lastRunAt, now, intervalDays)
}

/**
 * 命令工厂：index.js 注入 { book, log, cfg }。
 * book 只用来取 dataDir（报告落 <dataDir>/probe.json）——探针**不读不写真账本**。
 */
export function createProbeCommands({ book, log, cfg, now = () => Date.now() }) {
  const stateFile = join(book.dataDir, 'probe.json')

  function readState() {
    const raw = readJsonSafe(stateFile, null)
    return raw && typeof raw === 'object' ? raw : { version: 1, lastRunAt: 0, lastReport: null }
  }

  /** 上一次的探针报告（HTTP GET 面吃这个；进化循环也吃这个当输入）。 */
  function lastProbe() {
    const st = readState()
    return { lastRunAt: Number(st.lastRunAt) || 0, report: st.lastReport ?? null }
  }

  /** 跑一轮探针（HTTP POST 面吃这个；报告落盘，账本一字不动）。 */
  function probeOnce(opts = {}) {
    const report = runProbe({ ...opts, now: now() })
    try {
      atomicWriteJson(stateFile, { version: 1, lastRunAt: report.at, lastReport: report })
    } catch (err) {
      log(`探针报告写不进 ${stateFile}（报告只在本次回执里）：${String(err?.message ?? err).slice(0, 160)}`)
    }
    log(
      report.counts.mismatches
        ? `naive-user 探针：${report.counts.mismatches} 条承诺没发生（${report.counts.promises} 条里）——只测不改`
        : `naive-user 探针：${report.counts.verified} 条承诺全兑现（${report.counts.promises} 条里）——只测不改`,
    )
    return report
  }

  /** 拍子用的到点判定（读状态文件 + 配置的 probeSchedule）。 */
  function probeDueNow(t = now()) {
    return probeDue(readState().lastRunAt, t, cfg().probeSchedule)
  }

  return { runProbe: probeOnce, lastProbe, probeDue: probeDueNow }
}
