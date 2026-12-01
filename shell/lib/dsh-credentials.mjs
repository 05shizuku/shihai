/**
 * shell/lib/dsh-credentials.mjs —— 凭证同源 DSH（R8 壳模型管理，维护者原话：「跟 DSH 一样，可以有个
 * 界面专门配置模型……」的范围 A：credentialRef 机制）。
 *
 * 两件事（单实现，全壳只此一份）：
 *   ① createDshRefsReader：只读解析 DSH 家的 `.credentials.yaml`（refs 节）——壳的凭证可以指向
 *      DSH 已配的 key（credentialRef: <refs 名>），DSH 侧轮换 key 壳下一拍即用（mtime 热跟）。
 *      **yaml 只读永不写**：本模块不 import 任何写 API（node:fs 只取 stat 与 read 两个读函数），
 *      写路径不存在——§0.6 家族纪律「读凭证的执行路径存在、写凭证的执行路径不存在」。
 *   ② createDynamicCredentials：把「yaml refs（credentialRef 通道）+ 本地 credentials.json」合成
 *      model-channel 期待的凭证对象形状（channels/describe/clear/set）——model-channel.mjs:370
 *      `credentials.channels[ch.credential]` 的现取语义零改动（每次调用现取 = 热生效的根），
 *      它拿到的对象形状不变，只是值现算。
 *
 * 解析优先级（范围 A 定案）：credentialRef（yaml refs）→ credentials.json 本地条目（credential 键）
 *   → 缺 = fail-closed（loadShellConfig 拒启；运行中现取缺 → AUTH 真话）。
 *
 * yaml 解析口径（零依赖，行解析）：
 *   · 只认 `refs:` 顶级节下的**两空格缩进**键值行：`^ {2}<NAME>: <值>`（值 = 非空白连续段；
 *     成对引号剥壳；行尾注释显式剥——值后面的 ` #…` 到行尾整段剥掉，`#` 前允许空白）。
 *   · refs 节外（records: 等其它节）的同形行不收；refs 节内更深缩进（四个空格起）不收——
 *     `^ {2}` 后第三个字符是空格，键字符类 `[A-Za-z0-9_.-]+` 不吃空格，天然不匹配。
 *   · BOM 剥离（R1A-12 / R1B-03 家族教训收编）；CRLF 容忍（split /\r?\n/）。
 *   · 文件不在 = 合法（refs 空，describe：缺——壳通道可以全走本地）；文件在但读不出 = 事故口径：
 *     lastError 留真话（错误码），get 返回 ''（describe：缺）——不假装配了，也不崩壳。
 *   · 热跟：每次 get 先 stat（mtimeMs+size 为缓存键）——没变走缓存（每调用一次 stat，零 IO 重读）；
 *     变了重读（DSH 侧轮换 key → 壳下一次模型调用即用新值，不用重启壳）。
 *
 * 隐私：值永不打印——本模块不 log 不 console；describe 只报「配了/缺」；sourceOf 只报来源名
 * （refs 键名是 config 里的名字，不是值）。测试全 TEST_ 夹具 yaml（判官③零真值）。
 */

import { statSync, readFileSync } from 'node:fs'

/** refs 键名形状（DSH refs 键惯例：大写下划线/点横线也容——宽松收，值才是秘密，键名不是）。
 *  行尾注释显式剥：值后 ` #…` 整段到行尾剥掉（`#` 前允许空白）——DSH 侧手写 yaml 常带注释。 */
const REF_LINE = /^ {2}([A-Za-z0-9_.-]+):(?:[ \t]+(\S+))?[ \t]*(?:#.*)?$/

/**
 * 只读 refs 读取器。opts：{ path, statImpl, readImpl }（impl 可注入——测试假钟/假盘同族口径）。
 * 返回 { path, get(name), describe(name), lastError, stats }：
 *   · get(name) → 配了返回值字符串（**永不外泄到任何日志**——调用方自律），缺返回 ''。
 *   · describe(name) → '配了' | '缺'（describe 语义：报配没配，永不报值）。
 *   · stats → { present, entries, readError }（观测面：文件在不在/几条/读不出的真话；零值）。
 */
export function createDshRefsReader({ path, statImpl = statSync, readImpl = readFileSync } = {}) {
  let cache = { key: null, map: new Map(), readError: '' }

  function statKey() {
    try {
      const st = statImpl(path)
      return `${st.mtimeMs}:${st.size}`
    } catch {
      return null // 文件不在 = 合法形态（refs 空）
    }
  }

  function load() {
    const key = statKey()
    if (key === cache.key) return // mtime+size 未变：缓存热（热跟的根——变了才重读）
    const map = new Map()
    let readError = ''
    if (key !== null) {
      try {
        let raw = readImpl(path, 'utf8')
        if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1) // BOM 剥离（家族教训收编）
        let inRefs = false
        for (const line of raw.split(/\r?\n/)) {
          if (/^\S/.test(line)) {
            inRefs = /^refs:[ \t]*$/.test(line) // 顶级键切换：只有 refs: 节收
            continue
          }
          if (!inRefs) continue
          const m = line.match(REF_LINE)
          if (!m || !m[2]) continue
          let v = m[2]
          if (
            (v.startsWith('"') && v.endsWith('"') && v.length >= 2) ||
            (v.startsWith("'") && v.endsWith("'") && v.length >= 2)
          ) {
            v = v.slice(1, -1) // 成对引号剥壳（DSH 侧手写 yaml 的常见形状）
          }
          if (v) map.set(m[1], v)
        }
      } catch (err) {
        readError = String(err?.code ?? err?.message ?? err).slice(0, 120) // 文件在但读不出 = 事故口径，真话留档
      }
    }
    cache = { key, map, readError }
  }

  return {
    get path() {
      return path
    },
    get(name) {
      load()
      return cache.map.get(String(name ?? '')) ?? ''
    },
    describe(name) {
      return this.get(name) ? '配了' : '缺'
    },
    get lastError() {
      load()
      return cache.readError
    },
    get stats() {
      load()
      return { present: cache.key !== null, entries: cache.map.size, readError: cache.readError }
    },
  }
}

/**
 * 动态凭证对象（范围 A 第 3 条）：把 refs 与本地账合成 model-channel/web 面期待的形状。
 *   · local = loadCredentials(shellDir) 的本地账（channels/describe/clear/set/file）；
 *   · refs  = createDshRefsReader 的读取器；
 *   · channels = cfg.channels（**同一数组引用**——models-admin 原地重排/加通道后，refMap 现扫即见）。
 * 返回 { channels(getter), describe, sourceOf, refNameOf, clear, set, file }：
 *   · channels（getter，每次现算）：ref 通道 yaml 配了 → {kind:'apiKey', value: yaml 值}；
 *     否则回落本地账条目。model-channel.mjs:370 每次调用现取本 getter —— yaml 轮换/本地改写
 *     都下一拍即用（热生效的根，形状与旧 loadCredentials 返回完全一致）。
 *   · describe(key) → '配了' | '缺'（两源合看；语义与旧版同形状——web.test ⑧ 钉零回归）。
 *   · sourceOf(key) → 'dsh-refs:<NAME>' | '本地' | '缺'（/web/channels 的「凭证来源」列；键名不是值）。
 *   · clear(key)：401 清凭（§0.6）。yaml 在管（ref 配了）→ false（yaml 只读，清不动也不该清——
 *     本地覆盖即便有也被优先级遮蔽，清了不改变现状，不假报「已清」）；否则委托本地账
 *     （本地 fallback 生效中 401 → 清本地覆盖回落「缺」，真话）。
 *   · set(key, value)：委托本地账（credentials.json 0600 写面；yaml 永不经此——ref 通道的写面
 *     由 web.mjs 409 拦截，见 models-admin/web 头注）。
 */
export function createDynamicCredentials({ local, refs, channels }) {
  function refNameOf(key) {
    const k = String(key ?? '')
    for (const ch of channels) {
      if (ch && ch.credentialRef && ch.credential === k) return ch.credentialRef
    }
    return ''
  }

  function refValueOf(key) {
    const rn = refNameOf(key)
    return rn ? refs.get(rn) : ''
  }

  return {
    get file() {
      return local.file
    },
    get channels() {
      const out = {}
      for (const ch of channels) {
        if (!ch || !ch.credentialRef || !ch.credential) continue
        const v = refs.get(ch.credentialRef)
        if (v) out[ch.credential] = { kind: 'apiKey', value: v } // yaml 优先（范围 A 优先级第 1 位）
      }
      for (const [k, v] of Object.entries(local.channels)) {
        if (!out[k]) out[k] = v // 本地兜底（优先级第 2 位；ref 在管时本地条目被遮蔽）
      }
      return out
    },
    describe(key) {
      return refValueOf(key) || local.channels[String(key ?? '')] ? '配了' : '缺'
    },
    sourceOf(key) {
      const k = String(key ?? '')
      const rn = refNameOf(k)
      if (rn && refs.get(rn)) return `dsh-refs:${rn}`
      if (local.channels[k]) return '本地'
      if (rn) return `dsh-refs:${rn}` // ref 名义在、yaml 值缺：来源仍是 refs（status 由 describe 报缺）
      return '缺'
    },
    refNameOf,
    clear(key) {
      if (refValueOf(key)) return false // yaml 在管：清不动（只读），不假报已清
      return local.clear(key)
    },
    set(key, value) {
      return local.set(key, value)
    },
  }
}
