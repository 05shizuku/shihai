/**
 * shell/prompt.mjs —— OS 组装器（R6 批 A，施工稿 §3.2「OS 组装器」行 / §0.2 契约 2 / §0.3 契约 3 / §4.4）。
 *
 * **prompt 段唯一出口**（§0.2）：壳的 system prompt 组装只认识海服务 /sections——壳不发明、
 * 不自带任何一段纪律文本。固定顺序（§4.4）：
 *   [OS 段] → [情绪/身体段] → [账本段（七段）] → [工具纪律段]
 *   · OS 段 / 工具纪律段 = **批 B 组装位**（本批留空位 + 接线注释；OS 编译器是批 B 的
 *     /sections?os=1 增量——接口面见本文件 assemble 的 os 键形状，壳侧到时候只多传两个查询参数）。
 *   · 情绪/身体段 = sections.emotion（/sections）+ 身体只读行（/dsh-body/status 的 readings 渲染——
 *     数据行不是纪律文本；服务 503/无数据 = 不挂段，L124「无数据不挂段」）。
 *   · 账本段 = main/self/unsettled/curiosity/habit/stream/narration 七段原样（空段跳过，契约 3）。
 *
 * 受众显式传参（§0.3）：scene → audience（solo / private / group:<id>），/sections 与 recall
 * 同一值（A-0005：会话概念由适配器显式传参；壳不自己猜受众）。
 *
 * /sections 连不上 → PromptError（真话上抛，组装不出假空 prompt——没有段就没有轮）。
 */

export class PromptError extends Error {}

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// M-B-4 有界核心文档（Tobs 式双件——MIT 设计借鉴，docs/独立系统-任务书融合路线.md §四½）：
//   SOUL.md（她是谁——性格/原则/身份红线，很少改）+ MEMORY.md（核心记忆索引——索引不是仓库，
//   细节在账本）。字符上限（不是 token——字符自己能数）；超限**不删减**：截断 + 一行提示
//   （完整文件在盘上）。每轮 assemble 读一次——文件不变则前缀稳定（prompt cache 友好）；
//   改动下一轮自然生效（壳每轮重组，无 Session 冻结概念，文件内容相同即前缀相同）。
const SOUL_LIMIT = 5_000
const MEMORY_LIMIT = 3_000

function boundedDoc(file, limit, label) {
  try {
    if (!file || !existsSync(file)) return ''
    const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim()
    if (!raw) return ''
    if (raw.length <= limit) return `【${label}】\n${raw}`
    return `【${label}】\n${raw.slice(0, limit)}\n（以上已截断：原文 ${raw.length} 字符超上限 ${limit}——请维护者精简；完整文件在盘上：${file}）`
  } catch { return '' } // 读不出真话跳过（不挂假段）
}

/** scene → audience（值域冻结：solo | private:<id> | group:<id> → solo | private | group:<id>）。 */
export function audienceOf(scene) {
  const s = String(scene ?? '')
  if (s === 'solo') return 'solo'
  if (s.startsWith('private')) return 'private'
  if (s.startsWith('group:')) return s // group:<id> 原样——服务 parseAudience 认这个形状
  throw new PromptError(`scene 不在冻结值域（solo | private:<id> | group:<id>），收到：${s.slice(0, 40)}`)
}

async function fetchJson(url, headers, fetchImpl) {
  let res
  try {
    try {
      res = await fetchImpl(url, { headers })
    } catch (err) {
      // R11 追记：QQ 在壳上跑之后每轮都打 12741（tools+sections）——瞬时 connect 失败（服务同步
      // 忙段/accept 队列瞬满）重试一次；仍失败才上真话（LOOP_THREW 家族——真话纪律不破，只是
      // 不让一次瞬断变成一轮「没回上」）。
      await new Promise((r) => setTimeout(r, 250))
      res = await fetchImpl(url, { headers })
    }
  } catch (err) {
    throw new PromptError(`识海服务连不上：${String(err?.message ?? err).slice(0, 140)}`)
  }
  let json = null
  try {
    json = await res.json()
  } catch {
    json = null
  }
  return { status: res.status, json }
}

/**
 * createPrompt({ serviceUrl, token, fetchImpl }) → { assemble({ scene }) }。
 * assemble 返回 { system, at, audience, used, os }：
 *   · system = 拼好的 system prompt（段间 '\n\n'，全空段 = 报错而非空串——没有段就没有轮）；
 *   · used = 实际挂上的段名（审计面）；
 *   · os = 批 B 组装位接口形状：{ text:'', used:[], dropped:[], note }——批 B 把
 *     GET /sections?audience=<aud>&os=1&topic=<csv> 的响应 os 键原样填进 text，
 *     assemble 拼装时 os.text 排最前（§4.4 顺序钉）；批 A 恒空（缺省不带 os=1，
 *     响应字节级零变化——§0.2 请求驱动的增量）。
 */
export function createPrompt({ serviceUrl, token, fetchImpl = fetch, soulDir = null } = {}) {
  if (!serviceUrl || !token) throw new Error('prompt：serviceUrl / token 缺——组装器只认识海服务出口（§0.2）。')
  const base = String(serviceUrl).replace(/\/+$/, '')
  const headers = { 'x-shihai-token': token }

  /** 身体只读行（数据渲染，非纪律文本；503/无数据 = 不挂段）。 */
  async function bodyLine() {
    const { status, json } = await fetchJson(`${base}/dsh-body/status`, headers, fetchImpl)
    if (status !== 200 || !json?.ok || !json?.readings) return ''
    const r = json.readings
    const fmt = (v) => (Number.isFinite(Number(v)) ? String(Math.round(Number(v) * 10) / 10) : null)
    const hunger = Number(r.hunger)
    const parts = [
      ['精力', fmt(r.energy)],
      ['饱', Number.isFinite(hunger) ? fmt(5 - hunger) : null],
      ['心情', fmt(r.mood)],
    ].filter(([, v]) => v !== null)
    if (!parts.length) return ''
    return `身体（此刻）：${parts.map(([k, v]) => `${k} ${v}/5`).join(' · ')}`
  }

  async function assemble({ scene }) {
    const audience = audienceOf(scene)
    const { status, json } = await fetchJson(`${base}/sections?audience=${encodeURIComponent(audience)}&os=1`, headers, fetchImpl)
    if (status !== 200 || !json?.ok || !json?.sections) {
      throw new PromptError(`/sections 拿不到段（HTTP ${status}）——prompt 段唯一出口不可达就没有轮（§0.2）。`)
    }
    const s = json.sections
    // ---- 固定顺序（§4.4 + M-B-4 扩展）：SOUL/MEMORY 段（身份根最锚）→ OS 段 → 情绪/身体段 → 账本段 → 工具纪律段 ----
    const used = []
    const parts = []
    // [SOUL/MEMORY 段]（M-B-4：Tobs 式双件常驻——身份根最锚；无文件/空文件不挂段，契约 3 同款）
    const soulText = boundedDoc(soulDir ? join(soulDir, 'SOUL.md') : '', SOUL_LIMIT, '她的灵魂')
    if (soulText) {
      parts.push(soulText)
      used.push('soul')
    }
    const memoryText = boundedDoc(soulDir ? join(soulDir, 'MEMORY.md') : '', MEMORY_LIMIT, '核心记忆索引')
    if (memoryText) {
      parts.push(memoryText)
      used.push('memory')
    }
    // [OS 段] —— R7 批 B+F2 接线（彩排发现 F2）：/sections?os=1 的响应 os={text,used,dropped} 直接消费
    //（§4.2 编译账不进 prompt；响应缺 os 键时回退空形状——旧 mock/旧服务兼容，不挂空段）
    const os = json.os ?? { text: '', used: [], dropped: [] }
    if (os.text) {
      parts.push(os.text)
      used.push('os')
    }
    // [情绪/身体段]
    const emotion = String(s.emotion ?? '').trim()
    if (emotion) {
      parts.push(emotion)
      used.push('emotion')
    }
    const body = await bodyLine()
    if (body) {
      parts.push(body)
      used.push('body')
    }
    // [账本段（七段）]
    for (const key of ['main', 'self', 'unsettled', 'curiosity', 'habit', 'stream', 'narration']) {
      const text = String(s[key] ?? '').trim()
      if (!text) continue // 空面不挂（契约 3）
      parts.push(text)
      used.push(key)
    }
    // [工具纪律段] —— 批 B 组装位：OS 规则 工具纪律 kind 的编译段随 os=1 一起到，
    // 到时按 §4.2 定序排进 os.text（persona → 回话纪律 → … → 工具纪律 → 话题路由）。
    // 本批留位不挂段。
    // 全空 ≠ 拒发：账本刚醒（健康空）八段合法为空——无数据不挂段（L124），空 system 照走轮；
    // 服务不可达在上面已真话上抛（那才是「没有段」）。
    return { system: parts.join('\n\n'), at: json.at ?? new Date().toISOString(), audience, used, os }
  }

  return { assemble }
}
