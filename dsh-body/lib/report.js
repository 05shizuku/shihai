/**
 * report.js —— 设置页要的那份读数，以及"改配置"的校验（纯函数，零依赖）
 *
 * 边界：这个文件只负责两件事
 *   ① 把散在插件内存里和磁盘上的东西拼成一份**给人看**的 JSON；
 *   ② 把设置页递上来的补丁**校验后**合并进 config.json 的覆盖层。
 *
 * 它不读文件、不写文件（tailLines 例外：只读日志尾部），也不碰插件状态 ——
 * 这样 `node --test` 里可以只喂数据就能验。
 */

import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs'
import { parseHHMM } from './body.js'

/** 允许从设置页改的键（白名单，别的键一律拒） */
export const EDITABLE = [
  'sleep.start',
  'sleep.end',
  'meals',
  'maxCatchUpHours',
  'missedGraceMinutes',
  'topUpEnabled',
  'debug',
  'applyToAll',
  'targetRoot',
  'targetSessionIds',
  'allowRoots',
  'denyRoots',
  'sectionName',
  'sectionOrder',
  'eventsFile',
  'eventsEnabled',
  'fastEnabled',
  'fastSectionName',
  'fastSectionOrder',
  'fastTtlMinutes',
  'fastMaxLines',
  'fastMaxChars',
  'v2',
]

/**
 * 身体 v2 核参数面（cfg.v2.* 深合并覆盖 DEFAULTS_V2）——设置页可改的路径白名单。
 * 点路径 → [min, max]（§10.1 拍板值的操作档位：比拍板值宽、但不许把动力学改炸）。
 * v2 的三餐/睡眠锚走 v1 键消化面（K-2：v1 meals 平移即生效），这里不重复给入口。
 */
export const V2_NUMBER_PATHS = {
  // ── 总控 ──
  traitsEpoch: [0, 1e9],
  // ── 饥饿（Q1 拍板 B：一阵一阵） ──
  'hunger.theta': [0.05, 5],
  'hunger.sigma': [0.2, 20],
  // ── 精力（Q2 拍板 B：慢烧慢回） ──
  'energy.theta': [0.05, 5],
  'energy.thetaSleepMul': [1, 6],
  'energy.sigma': [0.2, 20],
  'energy.baselineInSleep': [40, 100],
  'energy.workPerHour': [-40, 0],
  'energy.restPerHour': [0, 40],
  'energy.sleepRecoverPerHour': [0, 80],
  'energy.workWindowMin': [5, 240],
  // ── 心情（Q3 弹簧 + 记忆库） ──
  'mood.kappa': [0, 2],
  'mood.gamma': [0.02, 4],
  'mood.sigma': [0, 20],
  'mood.vMax': [1, 60],
  'mood.eventClamp': [1, 100],
  'mood.dayNetClamp': [5, 200],
  'mood.halfLifePosH': [0.5, 96],
  'mood.halfLifeNegH': [0.25, 96],
  // ── 烦躁 / 低落（高值加速） ──
  'anger.theta': [0, 3],
  'anger.accelDiv': [10, 600],
  'anger.sigma': [0.1, 12],
  'sadness.theta': [0, 3],
  'sadness.accelDiv': [10, 600],
  'sadness.sigma': [0.1, 12],
  // ── 深夜放大（Q8） ──
  'night.fromHour': [0, 23],
  'night.toHour': [0, 23],
  'night.mul': [1, 4],
  // ── 状态增益（§5.3） ──
  'stateGain.hungerThr': [0, 100],
  'stateGain.hungerK': [0, 5],
  'stateGain.hungerDiv': [1, 300],
  'stateGain.moodThr': [0, 100],
  'stateGain.moodK': [0, 5],
  'stateGain.moodDiv': [1, 400],
  'stateGain.cap': [1, 6],
  // ── 性格层（Q5 ±15% 档；mu 是基准强度，spread 是逐日漂移幅度） ──
  'traits.appetite.mu': [0.5, 2],
  'traits.appetite.spread': [0, 0.6],
  'traits.resilience.mu': [0.5, 2],
  'traits.resilience.spread': [0, 0.6],
  'traits.sociability.mu': [0.3, 2.5],
  'traits.sociability.spread': [0, 0.6],
  'traits.sensitivity.mu': [0.5, 2],
  'traits.sensitivity.spread': [0, 0.6],
  'traits.moodBase.mu': [-18, 18],
  'traits.moodBase.spread': [0, 20],
  // ── 长沉默（Q4） ──
  'silence.baseHours': [1, 48],
  'silence.maxPerDay': [0, 12],
  'silence.sadMin': [0, 40],
  'silence.sadMax': [0, 40],
  'silence.moodMin': [0, 20],
  'silence.moodMax': [0, 20],
  // ── 词汇节流（Q6） ──
  'vocab.dailyCap': [0, 30],
  'vocab.minIntervalMin': [0, 720],
  'vocab.textCooldownH': [0, 168],
  'vocab.warmedCooldownMin': [0, 720],
  // ── 事件冲击（§6 触发表） ──
  'shocks.missed.aMin': [0, 60],
  'shocks.missed.aMax': [0, 60],
  'shocks.missed.sMin': [0, 40],
  'shocks.missed.sMax': [0, 40],
  'shocks.hungerEdge.aMin': [0, 40],
  'shocks.hungerEdge.aMax': [0, 40],
  'shocks.hungerEdge.threshold': [40, 95],
  'shocks.hungerEdge.rearmBelow': [30, 90],
  'shocks.tense.aMin': [0, 60],
  'shocks.tense.aMax': [0, 60],
  'shocks.tense.levelGate': [0, 1],
  'shocks.lonely.sMin': [0, 60],
  'shocks.lonely.sMax': [0, 60],
  'shocks.warmCalm.aMin': [0, 40],
  'shocks.warmCalm.aMax': [0, 40],
  'shocks.warmCalm.sMin': [0, 40],
  'shocks.warmCalm.sMax': [0, 40],
  'shocks.praise.mood': [-40, 40],
  'shocks.praise.anger': [-40, 40],
  'shocks.praise.sadness': [-40, 40],
  'shocks.insult.mood': [-40, 40],
  'shocks.insult.anger': [-40, 40],
  'shocks.sadEvent.mood': [-40, 40],
  'shocks.sadEvent.sadness': [-40, 40],
  'shocks.meal.energy': [0, 30],
  'shocks.meal.calmAnger': [-20, 0],
  'shocks.meal.calmSadness': [-20, 0],
  'shocks.meal.calmFillAtLeast': [0, 100],
  'shocks.topup.energy': [0, 20],
  'shocks.topup.calmAnger': [-20, 0],
  // ── 饭钱档位（v2 量纲；餐 fill 14/10/5/2） ──
  'tiers.meal.feast.fill': [0, 100],
  'tiers.meal.feast.mood': [-20, 20],
  'tiers.meal.full.fill': [0, 100],
  'tiers.meal.full.mood': [-20, 20],
  'tiers.meal.light.fill': [0, 100],
  'tiers.meal.light.mood': [-20, 20],
  'tiers.meal.snack.fill': [0, 100],
  'tiers.meal.snack.mood': [-20, 20],
}

/** v2 布尔路径（enabled 是总开关，night.enabled 是深夜放大闸）。 */
export const V2_BOOL_PATHS = ['enabled', 'night.enabled']

/** v2 加饭档位表（cfg.v2.tiers.topup 数组，整体校验整体替换；label 沿用身体段的零数字口径）。 */
export const V2_TOPUP_LIMITS = { count: [1, 8], min: [0, 1e6], fill: [0, 100], mood: [-20, 20] }

/** 按点路径取嵌套值（缺路径返回 undefined）。 */
function getPath(obj, path) {
  let cur = obj
  for (const k of String(path).split('.')) {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return undefined
    cur = cur[k]
  }
  return cur
}

/** 按点路径写嵌套值（中途遇到标量就换成本地对象——覆盖语义）。 */
function setPath(obj, path, value) {
  const keys = String(path).split('.')
  let cur = obj
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i]
    if (!cur[k] || typeof cur[k] !== 'object' || Array.isArray(cur[k])) cur[k] = {}
    cur = cur[k]
  }
  cur[keys[keys.length - 1]] = value
}

/**
 * v2 补丁归一化：嵌套补丁树 → 只含合法路径的嵌套树（深合并语义的补丁形状）。
 * 未知路径 / 越界值 / 坏形状逐键记 rejected，合法键照常收——一错不全拒，
 * 但 ok 仍看 rejected.length（对齐白名单「明确拒绝」口径）。
 */
export function normalizeV2Patch(patch, rejected) {
  const out = {}
  const accepted = []
  const walk = (node, prefix) => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return
    for (const [k, v] of Object.entries(node)) {
      const path = prefix ? `${prefix}.${k}` : k
      if (V2_NUMBER_PATHS[path]) {
        const [min, max] = V2_NUMBER_PATHS[path]
        const n = normNumber(v, min, max)
        if (n == null) rejected.push({ key: `v2.${path}`, reason: `要落在 ${min}–${max}` })
        else {
          setPath(out, path, n)
          accepted.push(`v2.${path}`)
        }
      } else if (V2_BOOL_PATHS.includes(path)) {
        const b = normBool(v)
        if (b == null) rejected.push({ key: `v2.${path}`, reason: '只能是 true / false' })
        else {
          setPath(out, path, b)
          accepted.push(`v2.${path}`)
        }
      } else if (path === 'tiers.topup') {
        // 加饭档位表：整体校验整体替换（min/fill/mood/label 四列；至少留一档）
        if (!Array.isArray(v) || v.length < V2_TOPUP_LIMITS.count[0] || v.length > V2_TOPUP_LIMITS.count[1]) {
          rejected.push({ key: 'v2.tiers.topup', reason: `要是 ${V2_TOPUP_LIMITS.count[0]}–${V2_TOPUP_LIMITS.count[1]} 条的数组` })
          continue
        }
        const rows = []
        let rowBad = false
        for (const row of v) {
          if (!row || typeof row !== 'object' || Array.isArray(row)) {
            rejected.push({ key: 'v2.tiers.topup', reason: '每条要是一个对象' })
            rowBad = true
            continue
          }
          const min = normNumber(row.min, V2_TOPUP_LIMITS.min[0], V2_TOPUP_LIMITS.min[1])
          const fill = normNumber(row.fill, V2_TOPUP_LIMITS.fill[0], V2_TOPUP_LIMITS.fill[1])
          const mood = normNumber(row.mood, V2_TOPUP_LIMITS.mood[0], V2_TOPUP_LIMITS.mood[1])
          const label = String(row.label ?? '').trim()
          if (min == null || fill == null || mood == null || !label || label.length > 12 || /[0-9０-９]/.test(label)) {
            rejected.push({ key: 'v2.tiers.topup', reason: 'min/fill/mood 数字要合范围，label 别带数字、不超过十二个字' })
            rowBad = true
            continue
          }
          rows.push({ min, fill, mood, label })
        }
        if (!rowBad) {
          setPath(out, 'tiers.topup', rows)
          accepted.push('v2.tiers.topup')
        }
      } else if (v && typeof v === 'object' && !Array.isArray(v)) {
        walk(v, path) // 中间节点：继续下钻（前端可以整棵发）
      } else {
        rejected.push({ key: `v2.${path}`, reason: '这个键不让改（v2 白名单外）' })
      }
    }
  }
  walk(patch, '')
  return { value: out, accepted, rejected }
}

/** v2 覆盖层深合并（overrides.v2 旧值 ← 新补丁；对象递归，标量与数组覆盖）。 */
function deepMergeV2(base, patch) {
  const out = { ...(base && typeof base === 'object' && !Array.isArray(base) ? base : {}) }
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
      out[k] = deepMergeV2(out[k], v)
    } else {
      out[k] = v
    }
  }
  return out
}

function normTime(v) {
  if (typeof v !== 'string') return null
  const s = v.trim()
  // 设置页里手打的 "7:5" / "7：05" 也认 —— 只要落点是真的一天里的某个时刻
  const m = /^(\d{1,2})\s*[:：]\s*(\d{1,2})$/.exec(s)
  if (!m) return null
  const hh = Number(m[1])
  const mm = Number(m[2])
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh > 23 || mm > 59) return null
  if (parseHHMM(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`) == null) return null
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

function normBool(v) {
  return typeof v === 'boolean' ? v : null
}

function normNumber(v, min, max) {
  // 空串 / null / undefined 是「没填」，不是 0 —— Number('') === 0 的老陷阱在这里挡死
  // （2026-12-10 配置台重设计审核补：饭钱基准清零同族，设置页空输入框会静默写 0）
  if (v == null || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n) || n < min || n > max) return null
  return n
}

function clone(obj) {
  try {
    return JSON.parse(JSON.stringify(obj ?? {}))
  } catch {
    return {}
  }
}

/**
 * 把设置页的补丁合并进覆盖层。
 *
 * @param {object} input
 * @param {object} input.overrides   现在磁盘上的覆盖层（config.json 原文）
 * @param {object} input.effective   合并后的生效配置（改三餐时要拿它当底）
 * @param {object} input.patch       设置页递上来的补丁
 * @returns {{ok:boolean, overrides:object, accepted:string[], rejected:{key:string,reason:string}[]}}
 */
export function applyConfigPatch({ overrides = {}, effective = {}, patch = {} } = {}) {
  const next = clone(overrides)
  const accepted = []
  const rejected = []
  const p = patch && typeof patch === 'object' ? patch : {}

  // ---- 白名单外的键一律明确拒绝（2026-11-15 对齐 dsh-qq-bridge —— 不许静默吞：
  //      打错键名的人得知道没改成，而不是以为改好了） ----
  const known = new Set(['sleep', 'v2', ...EDITABLE.filter((k) => !k.startsWith('sleep.') && k !== 'v2')])
  for (const key of Object.keys(p)) {
    if (!known.has(key)) rejected.push({ key, reason: '这个键不让改（白名单外）' })
  }

  // ---- 睡眠窗 ----
  if (p.sleep && typeof p.sleep === 'object') {
    const sleep = { ...(next.sleep && typeof next.sleep === 'object' ? next.sleep : {}) }
    for (const k of ['start', 'end']) {
      if (p.sleep[k] === undefined) continue
      const t = normTime(p.sleep[k])
      if (!t) {
        rejected.push({ key: `sleep.${k}`, reason: '要写成 HH:MM（24 小时制）' })
        continue
      }
      sleep[k] = t
      accepted.push(`sleep.${k}`)
    }
    if (accepted.some((k) => k.startsWith('sleep.'))) next.sleep = sleep
  }

  // ---- 三餐 ----
  if (p.meals !== undefined) {
    if (!Array.isArray(p.meals)) {
      rejected.push({ key: 'meals', reason: '要是一个数组' })
    } else {
      const base = Array.isArray(effective.meals) ? effective.meals.map((m) => ({ ...m })) : []
      const byId = new Map(base.map((m) => [String(m.id), m]))
      let touched = false
      for (const item of p.meals) {
        if (!item || typeof item !== 'object') continue
        const id = String(item.id ?? '')
        const meal = byId.get(id)
        if (!meal) {
          rejected.push({ key: `meals.${id || '?'}`, reason: '没有这一顿' })
          continue
        }
        if (item.at !== undefined) {
          const t = normTime(item.at)
          if (!t) {
            rejected.push({ key: `meals.${id}.at`, reason: '要写成 HH:MM' })
            continue
          }
          meal.at = t
          touched = true
        }
        if (item.windowMinutes !== undefined) {
          const n = normNumber(item.windowMinutes, 0, 360)
          if (n == null) {
            rejected.push({ key: `meals.${id}.windowMinutes`, reason: '要落在 0–360 分钟' })
            continue
          }
          meal.windowMinutes = Math.round(n)
          touched = true
        }
        if (item.label !== undefined) {
          const s = String(item.label).trim()
          if (!s || s.length > 12) {
            rejected.push({ key: `meals.${id}.label`, reason: '不超过十二个字' })
            continue
          }
          // 注入文本的硬不变量：身体段里不许有阿拉伯数字——餐名是配置里来的字符串，
          // 带 0-9 的名字（如「加班餐9点」）会被数字不变量测试拦下，这里当场拒（2026-11-28 审核补）。
          if (/[0-9０-９]/.test(s)) {
            rejected.push({ key: `meals.${id}.label`, reason: '别带数字——身体段里不报数字' })
            continue
          }
          meal.label = s
          touched = true
        }
        accepted.push(`meals.${id}`)
      }
      if (touched) next.meals = base
    }
  }

  // ---- 标量 ----
  if (p.maxCatchUpHours !== undefined) {
    const n = normNumber(p.maxCatchUpHours, 0, 72)
    if (n == null) rejected.push({ key: 'maxCatchUpHours', reason: '要落在 0–72 小时' })
    else {
      next.maxCatchUpHours = n
      accepted.push('maxCatchUpHours')
    }
  }

  if (p.missedGraceMinutes !== undefined) {
    const n = normNumber(p.missedGraceMinutes, 0, 720)
    if (n == null) rejected.push({ key: 'missedGraceMinutes', reason: '要落在 0–720 分钟' })
    else {
      next.missedGraceMinutes = Math.round(n)
      accepted.push('missedGraceMinutes')
    }
  }

  for (const key of ['debug', 'applyToAll', 'topUpEnabled']) {
    if (p[key] === undefined) continue
    const b = normBool(p[key])
    if (b == null) {
      rejected.push({ key, reason: '只能是 true / false' })
      continue
    }
    next[key] = b
    accepted.push(key)
  }

  if (p.targetRoot !== undefined) {
    if (typeof p.targetRoot !== 'string') {
      rejected.push({ key: 'targetRoot', reason: '要是一个路径字符串' })
    } else {
      next.targetRoot = p.targetRoot.trim()
      accepted.push('targetRoot')
    }
  }

  if (p.targetSessionIds !== undefined) {
    if (!Array.isArray(p.targetSessionIds)) {
      rejected.push({ key: 'targetSessionIds', reason: '要是一个数组' })
    } else {
      next.targetSessionIds = p.targetSessionIds.map((s) => String(s).trim()).filter(Boolean)
      accepted.push('targetSessionIds')
    }
  }

  // ---- 隔离工作区（对齐 dsh-remember 的 allowRoots／denyRoots） ----
  // denyRoots 优先于一切放行（applyToAll 也拦），先隔离、后放行；
  // allowRoots 是显式白名单，填了就按名单来（targetRoot 不再兼职放行）。
  for (const key of ['allowRoots', 'denyRoots']) {
    if (p[key] === undefined) continue
    if (!Array.isArray(p[key])) {
      rejected.push({ key, reason: '要是一个路径数组' })
      continue
    }
    next[key] = p[key].map((s) => String(s).trim()).filter(Boolean)
    accepted.push(key)
  }

  if (p.sectionName !== undefined) {
    const s = String(p.sectionName).trim()
    if (!/^[A-Za-z0-9._:-]{1,64}$/.test(s)) {
      rejected.push({ key: 'sectionName', reason: '只能用字母数字和 ._:-，不超过 64 字符' })
    } else {
      next.sectionName = s
      accepted.push('sectionName')
    }
  }

  if (p.sectionOrder !== undefined) {
    const n = normNumber(p.sectionOrder, 0, 100000)
    if (n == null) rejected.push({ key: 'sectionOrder', reason: '要落在 0–100000' })
    else {
      next.sectionOrder = Math.round(n)
      accepted.push('sectionOrder')
    }
  }

  // ---- 快层：刚刚发生的事 ----
  if (p.eventsFile !== undefined) {
    if (typeof p.eventsFile !== 'string') {
      rejected.push({ key: 'eventsFile', reason: '要是一个路径字符串（留空 = 默认位置）' })
    } else {
      next.eventsFile = p.eventsFile.trim()
      accepted.push('eventsFile')
    }
  }

  for (const key of ['eventsEnabled', 'fastEnabled']) {
    if (p[key] === undefined) continue
    const b = normBool(p[key])
    if (b == null) {
      rejected.push({ key, reason: '只能是 true / false' })
      continue
    }
    next[key] = b
    accepted.push(key)
  }

  if (p.fastSectionName !== undefined) {
    const s = String(p.fastSectionName).trim()
    if (!/^[A-Za-z0-9._:-]{1,64}$/.test(s)) {
      rejected.push({ key: 'fastSectionName', reason: '只能用字母数字和 ._:-，不超过 64 字符' })
    } else {
      next.fastSectionName = s
      accepted.push('fastSectionName')
    }
  }

  if (p.fastSectionOrder !== undefined) {
    const n = normNumber(p.fastSectionOrder, 0, 100000)
    if (n == null) rejected.push({ key: 'fastSectionOrder', reason: '要落在 0–100000' })
    else {
      next.fastSectionOrder = Math.round(n)
      accepted.push('fastSectionOrder')
    }
  }

  if (p.fastTtlMinutes !== undefined) {
    const n = normNumber(p.fastTtlMinutes, 0, 10080)
    if (n == null) rejected.push({ key: 'fastTtlMinutes', reason: '要落在 0–10080 分钟（一星期）' })
    else {
      next.fastTtlMinutes = Math.round(n)
      accepted.push('fastTtlMinutes')
    }
  }

  if (p.fastMaxLines !== undefined) {
    const n = normNumber(p.fastMaxLines, 1, 20)
    if (n == null) rejected.push({ key: 'fastMaxLines', reason: '要落在 1–20 行' })
    else {
      next.fastMaxLines = Math.round(n)
      accepted.push('fastMaxLines')
    }
  }

  if (p.fastMaxChars !== undefined) {
    const n = normNumber(p.fastMaxChars, 80, 2000)
    if (n == null) rejected.push({ key: 'fastMaxChars', reason: '要落在 80–2000 字' })
    else {
      next.fastMaxChars = Math.round(n)
      accepted.push('fastMaxChars')
    }
  }

  // ---- 身体 v2（cfg.v2.* 核参数面；mergeV2Cfg 深合并覆盖 DEFAULTS_V2）----
  // 深合并语义：只写递上来的合法路径，overrides.v2 旧值原样保留——设置页只发改动过的键，
  // config.json 里不会堆一堆「跟默认值一样的冗余键」（核调了拍板值时不会被旧默认盖住）。
  if (p.v2 !== undefined) {
    if (!p.v2 || typeof p.v2 !== 'object' || Array.isArray(p.v2)) {
      rejected.push({ key: 'v2', reason: '要是一个对象' })
    } else {
      const v2 = normalizeV2Patch(p.v2, rejected)
      accepted.push(...v2.accepted)
      if (v2.accepted.length) next.v2 = deepMergeV2(next.v2, v2.value)
    }
  }

  return { ok: rejected.length === 0 && accepted.length > 0, overrides: next, accepted, rejected }
}

/**
 * 读文件末尾几行（日志用）。大文件只读尾部 64KB，不会把内存吃掉。
 * 坏文件/不存在一律返回空数组 —— 设置页读不到日志不该变红。
 */
export function tailLines(file, n = 8, maxBytes = 65536) {
  if (!file || !existsSync(file)) return []
  let text = ''
  try {
    const size = statSync(file).size
    if (size <= 0) return []
    const fd = openSync(file, 'r')
    try {
      if (size <= maxBytes) {
        const buf = Buffer.alloc(size)
        readSync(fd, buf, 0, size, 0)
        text = buf.toString('utf8')
      } else {
        const buf = Buffer.alloc(maxBytes)
        readSync(fd, buf, 0, maxBytes, size - maxBytes)
        text = buf.toString('utf8')
        const cut = text.indexOf('\n')
        if (cut >= 0) text = text.slice(cut + 1) // 第一行大概率是半截，丢掉
      }
    } finally {
      closeSync(fd)
    }
  } catch {
    return []
  }
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  return lines.slice(-Math.max(1, n))
}
