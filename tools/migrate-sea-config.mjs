#!/usr/bin/env node
/**
 * tools/migrate-sea-config.mjs —— 识海统一化 M6：三份旧 config.json → 一份 sea-config.json。
 * （sea-unified-design.md §2.2 / §四 M6 / §六.6）
 *
 * 用法：
 *   node tools/migrate-sea-config.mjs [--dsh-home <path>] [--force] [--dry]
 *   缺省 dsh-home = $DSH_HOME 或 ~/.dsh（与三个插件同源推导，lib/store.js resolveDshHome 同语义）
 *
 * 迁移规则（每条都为了「行为保持或从严」，逐条写明理由，报告里逐键打印）：
 *   sea.isolation.denyRoots   = 三份 denyRoots 的并集——隔离从严方向（统一后三器官共用一份，
 *                               旧配置里记忆没配隔离是「没配」不是「刻意不隔离」）。
 *   sea.isolation.allowRoots  = 三份 allowRoots 的并集（现行全空 → []）。
 *   sea.isolation.targetRoot  = ''（不搬）——三份旧值全是 session-id 形态的怪值
 *                               （body: 'session-4e5151cc…' 是 id 不是目录，cwd 判定恒不中、
 *                               真实钉子在 targetSessionIds；reach: 'session-[removed]' 是被
 *                               脱敏抹掉的失效值，cwd 判定恒 false）。搬任何一个进共享段都会
 *                               把另外两个器官的写账/挂段范围弄瘫——真会话钉由 sessions 统一接管。
 *   sea.sessions.targetSessionIds = 三份 targetSessionIds 的并集（唯一有效来源：body 钉的
 *                               Amikar 主会话）——三器官共用同一份会话目标（§2.2）。
 *   organs.body  = body config.json 的机制键（sleep/meals/v2/fast*…），剔除 isolation 四键
 *                  （allowRoots/denyRoots/targetRoot/targetSessionIds——已进 sea 段，organ 键
 *                  优先级更高，留着会用旧值顶回统一配置）。
 *   organs.reach = reach config.json 的机制键，剔除 allowRoots/denyRoots（并集接管）；
 *                  **targetRoot 保留**（失效值 'session-[removed]' 原样搬进 organ 层——organ 键
 *                  覆盖 sea 段，reach 维持现状「target 恒不中」的行为零变化；是否复活主动范围
 *                  由猫猫拍板，迁移不替她决定）。
 *   organs.remember = 无旧配置（.dsh-remember 无 config.json，64 键全默认跑）→ 出厂默认
 *                  （audit/evolution/probe 全开）。
 *   sea.injection.order = 出厂统一表（§2.3）；organs 里的段序机制键（body 的 8800 系）随
 *                  organ 搬运原样生效——统一注入序只在全新部署（无 organ 段序键）时出场，
 *                  现役部署的段序切换交猫猫拍板，迁移不悄悄改 prompt 的段落顺序。
 *
 * 安全与回滚：
 *   · 旧配置文件原地保留、一字不动（不删不改不重命名）；
 *   · 回滚 = 删掉 sea-config.json——三器官的读路「存在即接管、缺省零变化」（M2-M4 落的语义），
 *     文件一删自动回到旧配置，无需任何其他操作；
 *   · 幂等：sea-config.json 已存在时默认跳过（--force 才覆盖）；
 *   · 原子写（core/protocol/io.js 的 tmp+rename+fsync）。
 */

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defaultSeaConfig, normalizeSeaConfig, saveSeaConfig } from '../core/sea-base.mjs'

/** 读一份可能带 BOM / 可能损坏的 JSON 配置（与各插件读口同款防御；坏文件按不存在处理并报告）。 */
function readCfg(file, log) {
  if (!existsSync(file)) return { cfg: null, exists: false }
  try {
    let raw = readFileSync(file, 'utf8')
    if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1) // BOM 剥离（批 D2 家族）
    const value = JSON.parse(raw)
    return { cfg: value && typeof value === 'object' && !Array.isArray(value) ? value : null, exists: true }
  } catch (err) {
    log(`警告：${file} 解析失败（${String(err?.message ?? err).slice(0, 120)}）——按不存在处理，该器官的旧键不参与迁移`)
    return { cfg: null, exists: true }
  }
}

/** organ 搬运时要剔除的键：isolation 四键已进 sea 段（organ 键优先级更高，留着会顶回旧值）。 */
const ISOLATION_KEYS = new Set(['allowRoots', 'denyRoots', 'targetRoot', 'targetSessionIds'])

/**
 * 纯函数：三份旧配置 → 统一配置 + 迁移决策报告。路径无关，测试直接喂对象。
 * @returns {{ sea: object, report: Array<{key: string, decision: string, detail?: string}> }}
 */
export function buildSeaConfigFromOlds({ rememberCfg = null, bodyCfg = null, reachCfg = null } = {}) {
  const sea = defaultSeaConfig()
  const report = []
  const olds = [
    ['remember', rememberCfg],
    ['body', bodyCfg],
    ['reach', reachCfg],
  ]

  // isolation：deny/allow 并集（从严方向）；targetRoot 不搬（三份全是怪值，理由见头注）
  const deny = new Set()
  const allow = new Set()
  for (const [name, cfg] of olds) {
    for (const r of Array.isArray(cfg?.denyRoots) ? cfg.denyRoots : []) {
      if (typeof r === 'string' && r.trim()) deny.add(r.trim())
    }
    for (const r of Array.isArray(cfg?.allowRoots) ? cfg.allowRoots : []) {
      if (typeof r === 'string' && r.trim()) allow.add(r.trim())
    }
  }
  sea.sea.isolation.denyRoots = [...deny].sort()
  sea.sea.isolation.allowRoots = [...allow].sort()
  sea.sea.isolation.targetRoot = ''
  report.push({ key: 'sea.isolation.denyRoots', decision: '并集（从严）', detail: JSON.stringify(sea.sea.isolation.denyRoots) })
  report.push({ key: 'sea.isolation.allowRoots', decision: '并集', detail: JSON.stringify(sea.sea.isolation.allowRoots) })
  report.push({
    key: 'sea.isolation.targetRoot',
    decision: '置空（不搬）',
    detail: '三份旧值全是 session-id 形态怪值（body 是 id 非目录、reach 已被脱敏失效）——真会话钉由 sessions 接管',
  })

  // sessions：targetSessionIds 并集（三器官共用同一份会话目标）
  const ids = new Set()
  for (const [name, cfg] of olds) {
    for (const id of Array.isArray(cfg?.targetSessionIds) ? cfg.targetSessionIds : []) {
      if (typeof id === 'string' && id.trim()) ids.add(id.trim())
    }
  }
  sea.sea.sessions.targetSessionIds = [...ids]
  report.push({ key: 'sea.sessions.targetSessionIds', decision: '并集（三器官共用）', detail: JSON.stringify(sea.sea.sessions.targetSessionIds) })

  // organs：机制键搬运（剔除 isolation 四键）；reach 的 targetRoot 特例保留（行为零变化）
  for (const [name, cfg] of olds) {
    if (!cfg) continue
    const organ = {}
    for (const [k, v] of Object.entries(cfg)) {
      if (ISOLATION_KEYS.has(k)) continue
      organ[k] = v
    }
    if (name === 'reach' && typeof cfg.targetRoot === 'string') {
      // 特例：reach 的失效 targetRoot 原样保留在 organ 层（organ 键覆盖 sea 段）——
      // 迁移不替猫猫决定要不要复活主动范围；现状「target 恒不中」的行为保持。
      organ.targetRoot = cfg.targetRoot
      report.push({
        key: `organs.reach.targetRoot`,
        decision: '保留原值（特例）',
        detail: `失效值 ${JSON.stringify(cfg.targetRoot)} 原样搬进 organ 层——reach 行为零变化；是否复活由猫猫拍板`,
      })
    }
    sea.organs[name] = organ
    report.push({ key: `organs.${name}`, decision: '机制键搬运', detail: `${Object.keys(organ).length} 键（isolation 四键已剔除）` })
  }
  if (!rememberCfg) {
    report.push({ key: 'organs.remember', decision: '无旧配置 → 出厂默认', detail: 'audit/evolution/probe 全开（.dsh-remember 无 config.json）' })
  }
  report.push({ key: 'sea.injection.order', decision: '出厂统一表（§2.3）', detail: 'organ 段序机制键（body 8800 系）随 organ 生效——现役段序不悄悄切统一表，交猫猫拍板' })
  return { sea: normalizeSeaConfig(sea), report }
}

/**
 * 迁移入口（可注入 dshHome 与各器官旧配置路径，测试用临时目录跑）。
 * 各器官旧配置路径缺省 = <dshHome>/<器官目录>/config.json；
 * **可用 --remember-cfg 等单独覆盖**——部署里器官的 dataDir 由各自 cordis patch 的 config.dataDir
 * 定（与 dsh-home 无关，如记忆的 dataDir 常住 E:\大肥鱼\数据\home\.dsh-remember），迁移前先核对
 * 真实数据家，别把废弃副本当输入（2026-12-12 实测：C:\Users\10113\.dsh\.dsh-remember 下无
 * config.json，真配置在数据家——漏了它，deny 并集就少一项隔离，organs.remember 的 60 键全丢）。
 * @returns {{ done: boolean, skipped: boolean, file: string, report: Array }}
 */
export function migrate({ dshHome = '', rememberCfgFile = '', bodyCfgFile = '', reachCfgFile = '', force = false, dry = false, log = (m) => console.log(m) } = {}) {
  const home = String(dshHome || '').trim() || (String(process.env.DSH_HOME ?? '').trim() || join(homedir(), '.dsh'))
  const file = join(home, 'sea-config.json')
  const olds = {
    remember: String(rememberCfgFile || '').trim() || join(home, '.dsh-remember', 'config.json'),
    body: String(bodyCfgFile || '').trim() || join(home, '.dsh-body', 'config.json'),
    reach: String(reachCfgFile || '').trim() || join(home, '.dsh-reach', 'config.json'),
  }
  if (existsSync(file) && !force) {
    log(`已存在 ${file}——默认跳过（幂等；要覆盖加 --force）`)
    return { done: false, skipped: true, file, report: [] }
  }
  const read = {}
  for (const [name, path] of Object.entries(olds)) {
    read[name] = readCfg(path, log)
    log(`读旧配置 ${name}: ${path}${read[name].exists ? (read[name].cfg ? ' ✓' : '（解析失败，跳过）') : '（不存在，跳过）'}`)
  }
  const { sea, report } = buildSeaConfigFromOlds({
    rememberCfg: read.remember.cfg,
    bodyCfg: read.body.cfg,
    reachCfg: read.reach.cfg,
  })
  log('—— 迁移决策 ——')
  for (const r of report) log(`${r.key}: ${r.decision}${r.detail ? `（${r.detail}）` : ''}`)
  if (dry) {
    log(`--dry：不落盘。生成的统一配置预览见上；确认后去掉 --dry 再跑。`)
    return { done: false, skipped: false, file, report }
  }
  saveSeaConfig(file, sea)
  log(`统一配置已写入 ${file}`)
  log('回滚方式：删掉这个文件即可——三器官的读路是「存在即接管、缺省零变化」，删了自动回旧配置。')
  log('旧配置文件原地保留（未删未改），仅作为回滚底与对账底。')
  return { done: true, skipped: false, file, report }
}

// 直跑（被 import 时不执行）：解析 argv 跑真迁移
if (process.argv[1] && import.meta.url === new URL(`file:///${process.argv[1].replace(/\\/g, '/')}`).href) {
  const args = process.argv.slice(2)
  const getArg = (name) => {
    const i = args.indexOf(name)
    return i === -1 ? undefined : args[i + 1]
  }
  migrate({
    dshHome: getArg('--dsh-home'),
    rememberCfgFile: getArg('--remember-cfg'),
    bodyCfgFile: getArg('--body-cfg'),
    reachCfgFile: getArg('--reach-cfg'),
    force: args.includes('--force'),
    dry: args.includes('--dry'),
  })
}
