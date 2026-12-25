/**
 * lib/claim-chain.mjs —— 认领链状态机（R13-E8，2026-12-13，桥专项审查 P2「首刀」：从
 * index.js createBridge 闭包抽出的认领链全部状态与动作，单实现可测）。
 *
 * 职责（六版事故史的资产收拢）：
 *   · owedReplies 资格队 —— 「有句话还没回」的名单：只有资格在，认领才发生；没资格的转
 *     （GUI 小结、环境更新、没认上号的）一个挂起都碰不到（2026-11-05/11-10 两次真事）。
 *   · turnPendingMap —— assistant 首步把资格记到转名下（turn/end 走「认领」路查这张表）；
 *     value { key, at } 带登记时间，sweep 按龄清（turn/end 是唯一正常删除点，断流靠兜）。
 *   · sawPromptTurn —— echo 旗绑 turn 号（R13-E7）：turn/end 只认同转的旗，跨转借旗
 *     结构性消除；无 turn 的旧形状 echo 记 'any' 保旧行为等价。
 *   · seededKeys —— 重启回填过的挂起（递话本来就带过 echo，发送闸放行）。
 *
 * 边界：本模块**不含** turn/end 的结算编排（takeReply/takeByKey/换壳兜底/发送闸判定——
 * 它们与 texts/groupReplyText/FALLBACK_WINDOW 纠缠，留在 index.js）；也不含 pending 本体
 * （注入）。依赖：pending（挂起池，读 entries 回填+外部消费）、log。
 */

export function createClaimChain({
  pending,
  log = () => {},
  now = () => Date.now(),
  primedMax = 32,
  owedFreshMs = 15 * 60 * 1000,
  primedFallbackMs = 5 * 60 * 1000,
  sweepKeepMs = 24 * 60 * 60 * 1000,
} = {}) {
  if (!pending || typeof pending.entries !== 'function') {
    throw new Error('createClaimChain：pending 必填注入（挂起池，回填读 entries）')
  }

  /** 资格队（owed = 「有句话还没回」的资格名单，FIFO）。 */
  const owedReplies = []
  const turnPendingMap = new Map()
  const seededKeys = new Set()
  let sawPromptTurn = null

  // 重启/热重载后回填资格：刚认下没多久（兜底窗内）的挂起，重新给认领资格 ——
  // 2026-11-10 早上真事：宿主重启把内存队列清空，她 08:15 的「早～」没了认领人，
  // 回话静默丢。老挂起（几小时前的）不回填 —— 过期判定会拦，别把旧账翻出来发。
  // 回填过的记入 seededKeys：这些挂起的递话本来就带过 echo，发送闸给它们放行。
  for (const it of pending.entries()) {
    const stamp = Number.isFinite(it.boundAt) ? it.boundAt : it.primedAt
    if (Number.isFinite(stamp) && now() - stamp <= primedFallbackMs) {
      owedReplies.push({ key: it.key, at: stamp })
      seededKeys.add(it.key)
    }
  }
  owedReplies.sort((a, b) => a.at - b.at)

  /** 从资格队取一条：过期的资格直接丢（挂起本体还在，sweep 会收），取到就给。
   *  [v0.12.3 结算看门狗②] 丢弃 stale 资格必须可见——2026-12-12 02:16 claimOwed(110)
   *  把滞留 9 小时的资格整队静默排空、全程零日志的事故，这行日志就是断点证据。 */
  const takeOwed = (preferKey = null) => {
    const grab = (i) => {
      const [entry] = owedReplies.splice(i, 1)
      if (now() - entry.at > owedFreshMs) {
        log(`回话资格过期丢弃：${entry.key}（认下已 ${Math.round((now() - entry.at) / 60000)} 分钟，超 ${owedFreshMs / 60000} 分钟新鲜窗）——资格没了，挂起本体还在（等侧门/换壳兜底）`)
        return null
      }
      return entry.key
    }
    // 2026-12-25（r_eq8o5i1mvive1 群挂起认领精度）：给了首选 key 且它还在资格队里 →
    // 跳过队头先取它（两个群同时排队时，「这一转实际来自的群」靠最近递话/回声认出来）。
    if (preferKey) {
      const i = owedReplies.findIndex((o) => o.key === preferKey)
      if (i >= 0) {
        const k = grab(i)
        if (k) return k
        // 首选那条的资格过期被丢了 → 退回 FIFO 继续找
      }
    }
    while (owedReplies.length) {
      const k = grab(0)
      if (k) return k
    }
    return null
  }

  /** 资格去重后再入队（同一条挂起在队里只留一份，防 GUI 轮放回 + 重绑后双份）。
   *  revived=true = 这条是「被某个转认领过又放回」的（不是新递话）——下一转认领时
   *  它不该挡在队头抢走别的群的新递话（2026-12-25 群挂起认领精度）。 */
  const reOwe = (key, front) => {
    const i = owedReplies.findIndex((o) => o.key === key)
    if (i >= 0) owedReplies.splice(i, 1)
    const entry = { key, at: now(), revived: Boolean(front) }
    if (front) owedReplies.unshift(entry)
    else owedReplies.push(entry)
  }

  /** assistant 首步用：把资格记到这一转名下（turn/end 走「认领」路要查这张表）。
   *  value { key, at } 带登记时间——turn/end 是唯一正常删除点，断流靠 sweep 兜。 */
  const claimOwed = (turn, preferKey = null) => {
    const k = takeOwed(preferKey)
    if (k && Number.isFinite(turn)) turnPendingMap.set(turn, { key: k, at: now() })
    return k
  }

  /** 2026-12-25：user/message 回声带 turn 时，直接把这转绑到回声认准的那条挂起
   *  （rpcId 精认：requestId → 挂起 → 群号），并从资格队摘掉，别再让队头认错门。 */
  const bindTurnKey = (turn, key) => {
    if (!Number.isFinite(turn) || !key) return false
    const i = owedReplies.findIndex((o) => o.key === key)
    if (i >= 0) owedReplies.splice(i, 1)
    turnPendingMap.set(turn, { key, at: now() })
    return true
  }

  /** 资格队容量闸（user/message 认下后修剪，PRIMED_MAX=32）。 */
  const trimOwed = () => {
    while (owedReplies.length > primedMax) owedReplies.shift()
  }

  /** echo 旗（R13-E7）：user/message 立旗——有 turn 精确绑定，无 turn 记 'any'（旧行为等价）。 */
  const bindEcho = (turn) => {
    sawPromptTurn = Number.isFinite(turn) ? turn : 'any'
  }

  /** turn/end 读旗+清：只认同转的旗（跨转借旗结构性消除）；'any' 保旧行为等价。 */
  const hadPromptAndClear = (turn) => {
    const had = sawPromptTurn !== null && (sawPromptTurn === 'any' || sawPromptTurn === turn)
    sawPromptTurn = null
    return had
  }

  /** 断流残账清扫（心跳每分钟调）：turn/end 丢失时 turnPendingMap/turnTexts 类映射的
   *  条目按登记年龄出清（sweepKeepMs，对齐挂起保留期）。返回清扫数供日志出声。 */
  const sweep = () => {
    const nowMs = now()
    let swept = 0
    for (const [t, entry] of turnPendingMap) {
      if (nowMs - (entry?.at ?? 0) > sweepKeepMs) { turnPendingMap.delete(t); swept += 1 }
    }
    return swept
  }

  return {
    owedReplies,
    turnPendingMap,
    seededKeys,
    takeOwed,
    reOwe,
    claimOwed,
    bindTurnKey,
    trimOwed,
    bindEcho,
    hadPromptAndClear,
    sweep,
  }
}
