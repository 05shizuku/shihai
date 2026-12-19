/**
 * gate.js —— 注意门控 v1（生命内核三期，2026-12-19）
 *
 * 设计稿：Plugin/knowledge/life-kernel-design.md §三·2「喂给大脑时……同时联动注意门控」。
 * 7 通道读数 → 一句「回复倾向」人话，挂进身体段（「· 回复倾向：…」行）。
 *
 * 硬线（三期范围只做提示不做硬闸）：
 *   · 这是给我自己看的倾向提示，不是闸门——说不说、何时说，仍由当轮的我自己判断；
 *   · 本模块只产出一行文本，绝不拦截、改写、延迟任何消息路径；
 *   · 通道缺省 / v1 旧状态无 channels → snapshot 为 null → 返回 ''，不占行。
 *
 * 输入取 channelSnapshot() 的读数（0–100 数，六通道 + energy）：规则表里的阈值是
 * 确数（皮质醇>60 且 精力<40 这类），落在读数上判，不落在 high/low 档上判——
 * 档位阈值（emotion-palette RULES）是「底色翻译」的口径，跟「回复倾向」的口径
 * 各是各的表，不互相借数。
 *
 * 规则表可配：表本体单实现住这里（GATE_RULES），DEFAULTS_V2.gate 引用同一份；
 * 运行时 cfg.v2.gate 经 mergeV2Cfg 深合并覆盖，renderBody 出口消费——坏形配置
 * 由 resolveGateRules 兜回默认表，渲染绝不因为配置炸掉。
 *
 * 文本零阿拉伯数字（承 body.js 的硬线；test/gate.test.mjs 有断言）。
 * 纯函数、无 import、不读钟。
 */

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/**
 * 默认规则表（拍板值，2026-12-19 三期任务书）：按序取第一条命中的；
 * when 里每个通道条件都成立才算命中（gt = 严格大于，lt = 严格小于）。
 * 没有任何规则命中（含全中性）→ fallback。
 */
export const GATE_RULES = {
  rules: [
    { when: { cortisol: { gt: 60 }, energy: { lt: 40 } }, text: '有点烦又累，别指望秒回' },
    { when: { dopamine: { gt: 60 } }, text: '兴致高，可能会主动找话说' },
    { when: { oxytocin: { gt: 50 } }, text: '现在很愿意聊' },
  ],
  fallback: { text: '平淡，正常节奏' },
}

/**
 * 规则表清洗：cfg.v2.gate 深合并出来的形状不保证干净——只认「rules 是数组且每条
 * 带 when 对象 + 非空 text」的条目，fallback 只认「对象 + 非空 text」；整表不认
 * （非对象 / 没有 rules 数组）→ 回默认表。绝不抛错。
 */
export function resolveGateRules(raw, defaults = GATE_RULES) {
  if (!isObj(raw) || !Array.isArray(raw.rules)) return defaults
  const rules = raw.rules
    .filter((r) => isObj(r) && isObj(r.when) && typeof r.text === 'string' && r.text.trim())
    .map((r) => ({ when: { ...r.when }, text: r.text }))
  const fb = isObj(raw.fallback) && typeof raw.fallback.text === 'string' && raw.fallback.text.trim()
    ? { text: raw.fallback.text }
    : (isObj(defaults?.fallback) ? { ...defaults.fallback } : { text: '' })
  return { rules, fallback: fb }
}

/** 单个通道条件的判定：认 gt/lt 两个算子，坏算子按不成立算（fail-closed，规则不命中） */
function condOk(value, cond) {
  const n = Number(value)
  if (!Number.isFinite(n)) return false
  if (isObj(cond)) {
    if (cond.gt != null && !(n > Number(cond.gt))) return false
    if (cond.lt != null && !(n < Number(cond.lt))) return false
    return true
  }
  const bound = Number(cond)
  return Number.isFinite(bound) ? n > bound : false
}

/**
 * 通道读数 → 回复倾向一句人话。
 * @param snapshot channelSnapshot() 的读数（null = 旧状态无通道，返回 ''）
 * @param rules    规则表（缺省 GATE_RULES；cfg.v2.gate 覆盖后经 resolveGateRules 清洗过）
 */
export function gateReplyLine(snapshot, rules = GATE_RULES) {
  if (!isObj(snapshot)) return '' // 通道缺省/旧状态：不凭空造倾向
  const table = resolveGateRules(rules)
  for (const rule of table.rules) {
    let hit = true
    for (const k of Object.keys(rule.when)) {
      if (!condOk(snapshot[k], rule.when[k])) {
        hit = false
        break
      }
    }
    if (hit) return rule.text
  }
  return table.fallback.text || ''
}
