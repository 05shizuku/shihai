/**
 * shell/estimate.mjs —— 预算估算（R6 批 A，施工稿 §3.2「预算估算」行 / §0.10）。
 *
 * 估算口径与万卷 tokenizer.mjs **常数同源复制**（CJK 1.2 / 其他 0.25 / 谚文 2.0 / 假名归 CJK 档；
 * charCodeAt 迭代——代理对拆两个 other，比 for...of 更保守偏大，对水位是「偏早折叠」的安全方向）。
 * 「复制不是债，是隔离的代价」——io.js 头注纪律同款；双源钉逐字比对在 test/estimate.test.mjs
 * （抽万卷真身 src/tokenizer.mjs 源文本关键行，断言本文件逐字含同样常数）。
 *
 * 水位（§0.10）：每轮组装前估 token；水位 ≥ thresholdRatio（0.8，compaction-basic 同族阈值）
 * 先压缩再发——**不许裸发超窗请求**。窗口 = 通道 contextWindow，输出预留 = 通道 maxTokens
 * （缺省回落：窗口 128_000 / 输出 8_192，万卷 estimate.mjs UNKNOWN_WINDOW/UNKNOWN_OUTPUT 同源）。
 *
 * 消费点（R6A-001/002 教训头注）：estimateTok / estimateTurn / waterRatio / shouldCompress
 * 全部只被 agent-loop.mjs 消费；本文件不读任何文件（纯函数，确定性第一版）。
 */

// ---- 万卷 src/tokenizer.mjs 同源复制区（改口径要两边一起改，双源钉盯着）----

function extractText(blocks) {
  let out = ''
  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue
    if (typeof b.text === 'string') out += b.text
    else if (typeof b.thinking === 'string') out += b.thinking
    else if (b.type === 'tool-call') out += (b.name ?? '') + (typeof b.arguments === 'string' ? b.arguments : JSON.stringify(b.arguments ?? ''))
    else if (typeof b.content === 'string') out += b.content
    else if (Array.isArray(b.content)) out += extractText(b.content)
  }
  return out
}

function countImages(blocks, depth = 0) {
  if (depth > 8) return 0; // 复审 R11（片C ⑦）：同 extractText 环检测
  let n = 0;
  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'image') n++;
    else if (Array.isArray(b.content)) n += countImages(b.content, depth + 1);
  }
  return n;
}

function _estimateString(s) {
  let weighted = 0
  let other = 0
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i)
    if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf) ||
        (code >= 0x3000 && code <= 0x303f) || (code >= 0xff00 && code <= 0xffef)) weighted += 1.2
    else if (code >= 0x3040 && code <= 0x30ff) weighted += 1.2
    else if (code >= 0xac00 && code <= 0xd7af) weighted += 2.0
    else other++
  }
  return Math.max(1, Math.ceil(weighted + other * 0.25))
}

/**
 * 估算 content 的 token 数。三种形态：string 按字符；块数组拼 text/tool-call 后估算
 * （image 块按常量 1100 tok/张）；其他返回 1（最小非零值）。
 */
export function estimateTok(content) {
  if (typeof content === 'string' && content.length > 0) {
    return _estimateString(content)
  }
  if (Array.isArray(content)) {
    const text = extractText(content)
    // 万卷 v0.7.7 E1-P2-2 同形：images 先计数，主式 images * 1100（改口径两边一起改，双源钉盯着）。
    const images = Array.isArray(content) ? countImages(content) : 0;
    return Math.max(1, _estimateString(text) + images * 1100);
  }
  return 1
}

// ---- 壳侧水位（窗口/输出预留缺省 = 万卷 estimate.mjs UNKNOWN_WINDOW/UNKNOWN_OUTPUT 同源）----

export const UNKNOWN_WINDOW = 128_000
export const UNKNOWN_OUTPUT = 8_192

/**
 * 一轮请求的估算：system 字符串 + 消息数组（{role, content}，content 为 string）
 * + 工具 schema（name/description/parameters 序列化计入）。
 * 确定性：同输入同输出（无随机、无时钟）。
 */
export function estimateTurn({ system = '', messages = [], tools = [] }) {
  let total = estimateTok(typeof system === 'string' ? system : JSON.stringify(system ?? ''))
  for (const m of messages) {
    total += estimateTok(typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content ?? ''))
    // R11 批 F：图片入上下文（维护者拍板「一两张可以」）——每张按 countImages 同源常数 1100 计
    if (m?.image) total += 1100
  }
  if (Array.isArray(tools) && tools.length) {
    total += estimateTok(JSON.stringify(tools))
  }
  return total
}

/** 水位 = est / (window - output)。window 非法回落 UNKNOWN_WINDOW（真话进 note）。 */
export function waterRatio(est, window, output) {
  const w = Number.isFinite(Number(window)) && Number(window) > 0 ? Number(window) : UNKNOWN_WINDOW
  const o = Number.isFinite(Number(output)) && Number(output) > 0 ? Number(output) : UNKNOWN_OUTPUT
  const room = w - o
  if (room <= 0) return { ratio: 1, window: w, output: o, note: '窗口减输出预留非正——配置有病，按满水位处理' }
  return { ratio: est / room, window: w, output: o, note: '' }
}

/** 水位闸（§0.10：≥thresholdRatio 先压后发）。threshold 落 [0.1,0.99]。 */
export function shouldCompress(est, window, output, thresholdRatio = 0.8) {
  const t = Number.isFinite(Number(thresholdRatio)) ? Math.min(0.99, Math.max(0.1, Number(thresholdRatio))) : 0.8
  const { ratio } = waterRatio(est, window, output)
  return { compress: ratio >= t, ratio, threshold: t }
}
