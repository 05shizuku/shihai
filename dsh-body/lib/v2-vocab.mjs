/**
 * v2-vocab.mjs —— 身体 v2 V2-4 · 词汇出口（生成与限幅的代码面）（身体 v2 V2-4 批，2026-12-01 落盘）
 * 落盘标记：与 test/v2-vocab.test.mjs 配对（API=rowsFromUtterances/renderFastLines/V2_STATE_KIND）。
 *
 * 本批（V2-4）只落出口代码面与测试，**不挂快层段**：挂到【刚刚】段 = 部署日随 cfg.v2.enabled
 * 翻牌一起做（与 V2-3 开关同姿势——零行为变化的上线）。v1 的 noteEvent/renderFastSection
 * 主路径零触碰。
 *
 * 消费路径（部署日形状，备妥不执行）：
 *   const r = tick(st, { nowMs, events, cfg, tzOffsetMinutes, daySeed })   // V2-1 核
 *   const rows = rowsFromUtterances(r.utterances, { nowMs })               // 本模块：utterances → body-events 行
 *   for (const row of rows) appendEvent(eventsFile, row)                   // v1 fast.js appendEvent 原样（append-only）
 *   const section = renderFastLines(readEvents(eventsFile), cfgFast)       // v1 fast.js renderFastSection 承接
 *
 * ── 行形状与 kind 裁定（§7.4「显式 'state'」的批 V2-4 落地）──
 *   核 utterance { kind, text, at, bucket? } → body-events.jsonl 行：
 *     state 句  → { at, kind:'state', text, source:'dsh-body', detail:{bucket} }
 *                 （显式 kind:'state'——§7.4 批 V2-4 拍板「倾向显式 state」落为出口直产；
 *                  **不扩 v1 FAST_KINDS**（lib/fast.js 是 v1 在役面，零触碰）：remember 侧
 *                  core/fast.js normFastEvent 未知 kind → 'other'，FAST_TO_EMOTION 无 'state'
 *                  映射 → recognizeEmotion 返回 null —— kind='state' 不进识海情绪流，
 *                  协议层防自指（C0-5 / 设计稿 §11 V2-4 行）天然成立，且 body-events 账面
 *                  保留显式 kind 供审计。standing 推导默认不参与（防双重计数回环）。）
 *     事件句    → meal/topup/missed/threshold 原样（v1 FAST_KINDS 已认的五种之一——v2 核不发
 *                  kind:'mood'，mood 类话在 v2 里全部走 'state' 桶）。
 *     其它/未知 → 不发（防御性丢弃：出口只产认识的两面）。
 *
 * ── 限幅面（出口侧三层，核内三层节流之外的双保险）──
 *   ① 零阿拉伯数字（C0-10 出口统一洗，承 v1 body.js stripDigits 口径）：出口对 text 再洗一遍
 *      ——核内 pickVariant 的池子已零数字，这里兜「未来有人往池子外塞文本」的回潮；
 *   ② 宁缺不空话：text 洗后为空 / at 非正数的 utterance 整条丢弃（v1 makeEvent 同口径）；
 *   ③ 快层段渲染限幅承 v1 config：renderFastLines 直通 v1 renderFastSection
 *      （TTL/maxLines/maxChars、最新在前、超预算按整行回退）——maxLines/maxChars 是 v1 的
 *      fastMaxLines/fastMaxChars（K-1 消化面之外的原样宿主键）。
 *
 * ── 遗留口径三件（设计稿报告 §7 留的三件，批 V2-4 落定；钉在 test/v2-vocab.test.mjs）──
 *   ① echo 无冲击回摆：v2 核的事件响应走 echoPos/echoNeg 记忆库（即时全额 + 指数衰减），
 *      库是单调衰减的——**单事件冲击不产生回摆（过冲）**；「回摆」语义由弹簧-阻尼对噪声/
 *      初始位移的欠阻尼响应承担（C0-6 钉实测在场）。事件库与弹簧分工由此成为口径。
 *   ② C0-6 周期窗 6-10h vs 拍板 κ=0.15 的 ≈18h：按 §10.1 拍板参数执行（Q3 拍板晚于 C0-6
 *      落稿）——自振周期 T=2π/√(κ−(γ/2)²)≈18.2h；C0-6 验收取「有惯性、有动量、回摆、
 *      占比显著大于零」这些不依赖周期窗的部分（V2-1 报告 §7.3 已记因，本批钉成行为测试）。
 *   ③ 想念句不占 Q6 日帽：想念句（bucket='missing'，Q4 拍板文案「有点想她了」）走事件层限幅
 *      ——长沉默事件由核内 cfg.silence.maxPerDay=2 日限，**不占 Q6 状态句日帽 6**
 *      （V2-1 核 CAPPED_BUCKETS 未列 missing + silence 计数器独立；出口按 bucket 透传不重套帽）。
 *      同理 warmed/restless 沿各自冷却限幅（核内 warmedCooldownMin/桶帽），均不占日帽。
 */

import { stripDigits } from './body-v2.mjs'
import { renderFastSection } from './fast.js'

/** v2 状态句的显式 kind（body-events 账面；remember 侧未知 kind → 'other' 不折情绪，C0-5） */
export const V2_STATE_KIND = 'state'

/** v1 FAST_KINDS 事件句面（v2 核会发的全部非 state kind） */
const EVENT_KINDS = ['meal', 'topup', 'missed', 'threshold']

/**
 * rowsFromUtterances(utterances, opts?) —— 核 tick 的 utterances → body-events.jsonl 行。
 * 纯函数：不改入参；返回新数组。opts.nowMs 仅备用（行 at 一律取 utterance.at——那是核记的时刻）。
 */
export function rowsFromUtterances(utterances, _opts = {}) {
  const rows = []
  for (const u of Array.isArray(utterances) ? utterances : []) {
    if (!u || typeof u !== 'object') continue
    const at = Number(u.at)
    // ① 出口统一洗（C0-10 双保险）：核内已零数字，出口再洗一遍防回潮
    const text = stripDigits(u.text).trim()
    // ② 宁缺不空话：洗后空串 / 时刻不真 → 整条丢弃（v1 makeEvent 同口径）
    if (!text || !Number.isFinite(at) || at <= 0) continue
    const kind = String(u.kind ?? '')
    if (kind === 'state') {
      const row = { at, kind: V2_STATE_KIND, text, source: 'dsh-body' }
      if (u.bucket) row.detail = { bucket: String(u.bucket) } // bucket 留审计（missing/warmed/restless 的限幅口径靠它验）
      rows.push(row)
    } else if (EVENT_KINDS.includes(kind)) {
      const row = { at, kind, text, source: 'dsh-body' }
      // threshold 的 what 透传（2026-12-10，plan 2B.1 配套）：核 utterance 带 what（hunger/energy）
      // → 落盘行 detail:{what}，与 v1 noteEvent 的行形状统一——remember 侧 deriveStandingBodyStates
      // 认「困」族靠 detail.what==='energy'。不带 what 的事件句（meal/topup/missed）零变化。
      const what = String(u.what ?? '').trim()
      if (what) row.detail = { what }
      rows.push(row)
    }
    // 其它/未知 kind：不发（出口只产认识的 'state' + v1 事件面）
  }
  return rows
}

/**
 * renderFastLines(rows, opts?) —— 快层【刚刚】段渲染，直通 v1 renderFastSection
 * （TTL/maxLines/maxChars、最新在前、整行回退；本模块不再加自己的截断规则——限幅单源）。
 * rows 是 readEvents 的输出（本模块 rowsFromUtterances 产出的行同形：{at, text, …}）。
 */
export function renderFastLines(rows, opts = {}) {
  return renderFastSection(rows, opts)
}
