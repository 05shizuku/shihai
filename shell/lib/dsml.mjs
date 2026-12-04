/**
 * lib/dsml.mjs —— GLM 工具调用私有标记（<|DSML|>）兜底解析器（R11 批 F）。
 *
 * 背景：GLM flash 系模型偶发把工具调用写成自家 DSML 标记文本（<|DSML|> invoke/parameter），
 * 而不是走 API 正规的 tool_calls 字段——工具没执行、标记漏进同伴回复（她实测多次）。
 * 本解析器把标记块还原成标准 toolCalls 形状 [{id, name, args}]，模型意图不因格式问题被吞。
 *
 * 形态史（实战样本持续收编）：
 *   · 开闭标记的斜杠时有时无（<|DSML|> invoke> 也会出现）
 *   · 渲染把 <| 拆成 < | ||（TAG 用「尖括号内含 DSML 就认」的宽容形状）
 *   · 08:35 实测（本版新增）：关键字被塞进标记**内部**且断行——< | | DSML | | invoke\nname="look">
 *     → normalizeDsml() 先归一化（标记与关键字分离），解析器结构假设就能接住
 *   · 终道防线：任何残存 DSML 标记痕迹的行不进同伴可见文本（08:35 泄漏的第二课）
 */

/** 宽容匹配 DSML 标记：尖括号内含 DSML 字样就认（<|DSML|>、< | ||DSML|| > 全过）。 */
const TAG = String.raw`<[^<>]*DSML[^<>]*>`

/** 退化形态归一化：模型会把关键字（invoke/parameter/calls）塞进标记内部、断行、掺装饰管道——
 *  统一拆成 规范标记 + 关键字分离，让解析器的结构假设（标记是标记、关键字是内容）成立。 */
function normalizeDsml(s) {
  return String(s ?? '').replace(/<[^<>]*DSML[^<>]*>/gi, (tag) => {
    const m = /\b(invoke|parameter|calls)\b([\s\S]*)$/i.exec(tag)
    if (!m) return '<|DSML|>'
    // m[2] 已含闭尖括号（TAG 全匹配含 >）——不重复补，防 >> 孤儿
    const tail = m[2].endsWith('>') ? m[2] : m[2] + '>'
    return `<|DSML|> ${m[1]}${tail}`
  })
}

/** 从文本里解析 DSML 工具调用块。没有就返回 null（调用方零成本判断）。 */
export function parseDsmlToolCalls(text) {
  const s = normalizeDsml(text)
  if (!s.includes('DSML')) return null
  const out = []
  const invokeRe = new RegExp(`${TAG}\\s*invoke\\s+name="([^"]+)"\\s*>([\\s\\S]*?)${TAG}\\s*\\/?\\s*invoke\\s*>`, 'gi')
  let m
  while ((m = invokeRe.exec(s))) {
    const name = m[1].trim()
    if (!name) continue
    const args = {}
    const paramRe = new RegExp(`${TAG}\\s*parameter\\s+name="([^"]+)"[^>]*>([\\s\\S]*?)${TAG}\\s*\\/?\\s*parameter\\s*>`, 'gi')
    let p
    while ((p = paramRe.exec(m[2]))) {
      const key = p[1].trim()
      if (!key) continue
      args[key] = p[2].trim()
    }
    out.push({ id: `dsml_${Date.now().toString(36)}_${out.length}`, name, args })
  }
  return out.length ? out : null
}

/** 剥掉文本里的全部 DSML 痕迹（无论解析成败——内部标记不是同伴可见内容）。
 *  有序多道：①自含关键字标签（归一化后形态）②经典块（标记…标记闭）③裸标记 ④行级防线。 */
export function stripDsml(text) {
  let s = normalizeDsml(String(text ?? ''))
  if (!s.includes('DSML')) return s
  s = s
    // ① 归一化后的自含标签：<|DSML|> invoke\nname="look"> 整个拿掉（lazy 到第一个 >）
    .replace(new RegExp(`${TAG}\\s*(?:invoke|parameter|calls)[\\s\\S]*?>`, 'gi'), '')
    // ② 经典块：标记…内容…标记闭
    .replace(new RegExp(`${TAG}[\\s\\S]*?(?:${TAG}\\s*\\/?\\s*(?:calls|invoke|parameter)\\s*>|$)`, 'gi'), '')
    // ③ 裸标记清扫
    .replace(new RegExp(TAG, 'gi'), '')
  // ④ 行级防线（08:35 泄漏第二课）：残存 DSML 标记痕迹的行整行去——她可能正经讨论解析器，
  //    所以只剥「长得像标记」的行（尖括号开头的 DSML 残片），不剥普通文字里的 DSML 字样。
  s = s.split('\n').filter((line) => !/^\s*<[^>]*DSML/i.test(line) && !/<\s*[|｜]+\s*DSML/i.test(line)).join('\n')
  return s.replace(/[ \t]+\n/g, '\n').trim()
}
