/**
 * commands/os.mjs —— OS 编译器（R6 批 B，壳-施工稿 §四：规则是数据，编译器按受众出当轮 prompt 段）。
 *
 * 职责（§4.2 编译器，确定性第一版——说明书 §四 L132）：
 *   · readRules()：读 <dataDir>/os-rules.jsonl（启动读入内存 + mtime 热检；BOM 剥离 R1A-12 家族；
 *     坏行容错——跳过并在 dropped 记真话，不炸编译）；同 id 后行顶前行（plan 账先例，说明书 L38）。
 *   · compileOsSection(audience, topics, t)：零模型调用（L132）、零时钟依赖（时刻入参 t——
 *     编译输出 text/used/dropped 里没有时钟）；算法七步：
 *       1 读规则（读不出 = 真话：text 空 + dropped 带「事故口径」，〇-B L60——文件在但读不出必须响）
 *       2 过滤 enabled（同一 id 后行顶前行；停用 = 追记 enabled:false，§0.13 只增不改的软形式）
 *       3 scene 匹配（"*" 恒选；solo / private:* / group:* / group:<id> 按档，L233 scene 语义）
 *       4 topic 匹配（规则 topic 空数组恒选；否则与请求 topics 有交集才选，L132 关键词路由）
 *       5 kind 分组定序：persona → 回话纪律 → 分寸规则 → 受众规则 → 工具纪律 → 话题路由
 *         （kind 内按 id 升序——输出确定性，§4.2 步骤 5）
 *       6 渲染：每条一行 rule 原文；text 空则不挂段（无数据不挂段，L124）
 *       7 落编译日志 <dataDir>/os-compile.log.jsonl：{at, audience, topic, used, dropped, rulesMtime}
 *         （「编译结果可断言」的账，L128；at 取入参 t）
 *   · 种子落户：构造时 dataDir 无 os-rules.jsonl 则从种子源（仓内 docs/os-rules-初稿.jsonl）
 *     复制一份——初始语料随仓走，OS 层数据住服务 dataDir（§4.1）；落户后 append-only 从此开始，
 *     已存在永不覆盖（编译器对规则文件零写路径，写只属于 append 追记者）。
 *
 * 红线：
 *   · 接口唯一（L133）：所有「给 prompt 的段」走 /sections 同一出口——本模块只被服务侧调用，
 *     壳内零编译逻辑（inline 外壳是 /sections 的客户端，同调这一份实现）。
 *   · 包裹边界（§4.2 钉⑤）：OS 段不挂 untrusted 包裹——规则文本是她的思路层（origin:self 同族），
 *     不是「翻出来的回忆」；本模块渲染纯 rule 原文，不引 trust.js 包裹。
 *   · 隐私：规则文本来自拍板账（§4.3 + 过闸表并入），无真昵称/QQ 号/聊天原文；随仓公开由
 *     share-check 把门。
 *
 * R6 批 B（壳-施工稿 §五批 B 行 + §四）。
 */

import { copyFileSync, existsSync, readFileSync, statSync, appendFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** kind 定序表（§4.1 六枚举即输出序，§4.2 步骤 5）。 */
export const OS_KINDS = ['persona', '回话纪律', '分寸规则', '受众规则', '工具纪律', '话题路由']

export function createOsCompiler({ rulesPath, seedPath, log = () => {}, now = () => Date.now() }) {
  if (!rulesPath || typeof rulesPath !== 'string') {
    throw new Error('createOsCompiler：rulesPath 必填（<dataDir>/os-rules.jsonl，§4.1）')
  }
  const compileLogPath = join(dirname(rulesPath), 'os-compile.log.jsonl')
  let cache = null // { mtimeMs, rules, bad }——mtime 热检（§4.2 步骤 1）

  /**
   * 种子落户（只增不改的起点）：dataDir 无此文件且种子可读 → 原样复制；已存在永不动。
   * 种子读不出/复制失败 = 真话不挡服务（OS 段空，账本服务与它无关）。
   */
  function ensureRulesFile() {
    if (existsSync(rulesPath)) return { existed: true }
    if (!seedPath || !existsSync(seedPath)) {
      log(`OS 规则种子缺席（${seedPath ?? '（未给）'}）——os-rules.jsonl 未落户，OS 段为空（真话不挡服务）`)
      return { existed: false, seeded: false }
    }
    try {
      copyFileSync(seedPath, rulesPath)
      log(`OS 规则文件落户：${rulesPath}（种子源随仓 docs/os-rules-初稿.jsonl；append-only 从此开始）`)
      return { existed: false, seeded: true }
    } catch (err) {
      log(`OS 规则落户失败（真话不挡服务）：${String(err?.message ?? err).slice(0, 160)}`)
      return { existed: false, seeded: false, error: String(err?.message ?? err) }
    }
  }

  /**
   * 读规则（§4.2 步骤 1）。返回 { rules, bad, error, mtimeMs }：
   *   · rules = 合法行数组（原样对象；同 id 去重在编译侧做——这里保行序）；
   *   · bad = 坏行 [{line, why}]（容错：跳过 + 真话，不炸）；
   *   · error = 「文件在但读不出」的事故口径（〇-B L60），无错为 null；
   *   · 无文件 = 合法空态（rules/bad 空、error null——首次启动没有规则不是事故）。
   */
  function readRules() {
    ensureRulesFile()
    let st = null
    try {
      st = statSync(rulesPath)
    } catch {
      st = null
    }
    if (!st) return { rules: [], bad: [], error: null, mtimeMs: null }
    const mtimeMs = Math.round(st.mtimeMs)
    const sizeBytes = Number(st.size) || 0
    // R10A-09（P3）：缓存键补 size——同毫秒刻度连写两行（mtime 舍入后同值）不再漏读，
    // POST 双拍重号 id 的窗口钉死（Node v26 亚毫秒 mtime 下窗口≈0，此为加固非救火）。
    if (cache && cache.mtimeMs === mtimeMs && cache.sizeBytes === sizeBytes) return cache
    let raw
    try {
      raw = readFileSync(rulesPath, 'utf8')
    } catch (err) {
      // 文件在但读不出 = 事故，必须响（〇-B L60）——真话上交，不假装没发生
      return { rules: [], bad: [], error: `os-rules 读不出（事故口径）：${String(err?.message ?? err).slice(0, 120)}`, mtimeMs }
    }
    if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1) // BOM 剥离（R1A-12 / R1B-03 家族纪律）
    const rules = []
    const bad = []
    const lines = raw.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      const s = lines[i].trim()
      if (!s) continue
      let obj = null
      try {
        obj = JSON.parse(s)
      } catch {
        bad.push({ line: i + 1, why: '不是合法 JSON' })
        continue
      }
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
        bad.push({ line: i + 1, why: '不是对象' })
        continue
      }
      if (typeof obj.id !== 'string' || !obj.id.trim()) {
        bad.push({ line: i + 1, why: '缺 id' })
        continue
      }
      rules.push(obj)
    }
    cache = { mtimeMs, sizeBytes, rules, bad, error: null }
    return cache
  }

  /** scene 匹配（§4.2 步骤 3）："*" 恒选；否则按档——solo / private(:*) / group:* / group:<id>。 */
  function sceneHit(sceneList, audience) {
    const scenes = Array.isArray(sceneList) ? sceneList.map(String) : ['*'] // 缺 scene 容错为恒选
    if (scenes.includes('*')) return true
    const aud = String(audience ?? '').trim()
    if (!aud) return false // 不知道谁在听 → 只说恒选的话
    if (aud === 'solo') return scenes.includes('solo')
    if (aud === 'private') return scenes.some((s) => s === 'private' || s === 'private:*')
    if (aud.startsWith('group:')) return scenes.some((s) => s === 'group:*' || s === aud)
    return false
  }

  /** topic 匹配（§4.2 步骤 4）：规则 topic 空数组恒选；否则与请求 topics 有交集才选。 */
  function topicHit(topicList, topics) {
    const mine = Array.isArray(topicList) ? topicList.map(String) : [] // 缺 topic 容错为恒选
    if (!mine.length) return true
    const ask = Array.isArray(topics) ? topics.map(String) : []
    if (!ask.length) return false // 规则带词表而本轮没提取到标签 → 不选
    return mine.some((x) => ask.includes(x))
  }

  /** 编译日志（§4.2 步骤 7）：append-only 的断言账；写不进 = 真话不挡编译。 */
  function logCompile(out, audience, topics, t, mtimeMs) {
    try {
      appendFileSync(
        compileLogPath,
        JSON.stringify({
          at: new Date(t).toISOString(),
          audience: String(audience ?? ''),
          topic: Array.isArray(topics) ? topics : [],
          used: out.used,
          dropped: out.dropped,
          rulesMtime: mtimeMs,
        }) + '\n',
        'utf8',
      )
    } catch (err) {
      log(`os-compile 日志写不进（真话，不挡编译）：${String(err?.message ?? err).slice(0, 160)}`)
    }
  }

  /**
   * 编译 OS 段（§4.2 七步）。audience：'solo' | 'private' | 'group:<id>' | null（空 = 只恒选行）；
   * topics：字符串数组（壳侧提取——对规则词表的 contains 命中在壳做，这里只做交集）；
   * t：时刻入参（零时钟依赖）。返回 { text, used, dropped }——used/dropped 是编译账，不进 prompt。
   * 确定性：同输入两次调用输出逐字同（断言钉①）。
   */
  function compileOsSection(audience, topics = [], t = now()) {
    const { rules, bad, error, mtimeMs } = readRules()
    if (error) {
      const out = { text: '', used: [], dropped: [error] }
      logCompile(out, audience, topics, t, mtimeMs)
      return out
    }
    // 同 id 后行顶前行（plan 账先例）：Map 保首插位置、后 set 顶前值
    const latest = new Map()
    for (const r of rules) latest.set(String(r.id), r)
    const picked = []
    const dropped = []
    for (const [id, r] of latest) {
      if (r.enabled === false) {
        dropped.push(`${id}:enabled=false`)
        continue
      }
      if (!sceneHit(r.scene, audience)) {
        dropped.push(`${id}:scene 不匹配`)
        continue
      }
      if (!topicHit(r.topic, topics)) {
        dropped.push(`${id}:topic 不匹配`)
        continue
      }
      picked.push(r)
    }
    picked.sort((a, b) => {
      const ra = OS_KINDS.indexOf(a.kind)
      const rb = OS_KINDS.indexOf(b.kind)
      const ia = ra < 0 ? OS_KINDS.length : ra // 未知 kind 排最后（容错不定序）
      const ib = rb < 0 ? OS_KINDS.length : rb
      if (ia !== ib) return ia - ib
      return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0
    })
    const used = picked.map((r) => String(r.id))
    const text = picked
      .map((r) => String(r.rule ?? ''))
      .filter((s) => s.trim())
      .join('\n')
    for (const b of bad) dropped.push(`第${b.line}行:坏行（${b.why}）`)
    const out = { text, used, dropped }
    logCompile(out, audience, topics, t, mtimeMs)
    return out
  }

  // 构造即落户（服务启动序：种子随首次启动进 dataDir）
  ensureRulesFile()

  return { readRules, compileOsSection, rulesPath, compileLogPath }
}
