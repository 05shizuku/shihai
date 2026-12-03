/**
 * lib/dsml.mjs —— GLM 工具调用私有标记（<|DSML|>）兜底解析器（R11 批 F）。
 *
 * 背景：GLM flash 系模型偶发把工具调用写成自家 DSML 标记文本（<|DSML|> invoke/parameter），
 * 而不是走 API 正规的 tool_calls 字段——工具没执行、标记漏进同伴回复（她实测两次）。
 * 本解析器把标记块还原成标准 toolCalls 形状 [{id, name, args}]，模型意图不因格式问题被吞。
 *
 * 真实泄漏样例（她 17:42）：开闭标记的斜杠**时有时无**（<|DSML|> invoke> 也会出现），
 * 渲染还可能把 <| 拆成 < | || ——TAG 用「尖括号内含 DSML 就认」的宽容形状，闭标记斜杠可选。
 */

/** 宽容匹配 DSML 标记：尖括号内含 DSML 字样就认（<|DSML|>、< | ||DSML|| > 全过）。 */
const TAG = String.raw`<[^<>]*DSML[^<>]*>`

/** 从文本里解析 DSML 工具调用块。没有就返回 null（调用方零成本判断）。 */
export function parseDsmlToolCalls(text) {
  const s = String(text ?? '')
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

/** 剥掉文本里的全部 DSML 块（解析成功后正文清理用）。 */
export function stripDsml(text) {
  const s = String(text ?? '')
  if (!s.includes('DSML')) return s
  return s
    .replace(new RegExp(`${TAG}[\\s\\S]*?(?:${TAG}\\s*\\/?\\s*(?:calls|invoke|parameter)\\s*>|$)`, 'gi'), '')
    .replace(new RegExp(TAG, 'gi'), '')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
}
