/**
 * shell/bus.mjs —— 钩子总线（R6 批 A，施工稿 §3.2「钩子总线」行 / 说明书 §五 L135–156）。
 *
 * 注册表语义：register({ type, filter?, action, name? }) → off()。publish(event) 按注册序
 * 逐个接住；过滤器（纯函数 (event) => bool）不过滤类型外的——类型先卡，filter 再卡。
 *
 * 事件 id 幂等去重（说明书 §十一 L243「同一事件被两个钩子接住时按注册序去重，重复必须留下
 * 日志」）：publish 对见过的 event.id 直接返回 {duplicate:true}，不进任何钩子；去重环容量
 * 10000（FIFO 淘汰——内存有界，壳不是日志系统）。
 *
 * 失败可见（说明书 L244）：钩子执行失败不许静默——每个失败一个 code（承汐式分法）。
 * publish 返回逐钩子结果 {hook, ok, code?, error?}；error 文本截 200 字。
 *
 * urge 灯钩子（#30）是批 C 的乘客：本批只留注册位（register 照用），不带 urge 逻辑。
 * 消费点：server.mjs 的 /hook/qq、/chat（把事件对象投进总线）；批 C 的桥 transport 与 urge tick。
 */

const DEDUP_CAP = 10_000

export function createBus({ log = () => {} } = {}) {
  const hooks = []
  const seen = new Set()
  const seenOrder = []

  function register(spec) {
    const type = String(spec?.type ?? '').trim()
    if (!type) throw new Error('bus.register：事件类型缺——没有类型的钩子不注册。')
    if (typeof spec.action !== 'function') throw new Error(`bus.register：钩子 ${type} 的 action 不是函数。`)
    const hook = {
      name: String(spec.name ?? `${type}#${hooks.length + 1}`),
      type,
      filter: typeof spec.filter === 'function' ? spec.filter : null,
      action: spec.action,
    }
    hooks.push(hook)
    return () => {
      const i = hooks.indexOf(hook)
      if (i >= 0) hooks.splice(i, 1)
    }
  }

  function rememberId(id) {
    if (seen.has(id)) return false
    seen.add(id)
    seenOrder.push(id)
    if (seenOrder.length > DEDUP_CAP) {
      const drop = seenOrder.shift()
      seen.delete(drop)
    }
    return true
  }

  /**
   * 投递一个事件对象（v:1）。返回 { duplicate, handled, results }。
   * results: [{ name, ok, value?, code?, error? }]——value = 钩子动作的返回值
   * （同步应答制：主回话钩子的任务对象经它交回 HTTP 面）；失败必留 code（失败可见，L244）。
   */
  async function publish(event) {
    const id = String(event?.id ?? '')
    if (!id || !rememberId(id)) {
      return { duplicate: true, handled: 0, results: [] }
    }
    const results = []
    let handled = 0
    for (const hook of hooks) {
      if (hook.type !== event.kind) continue
      if (hook.filter) {
        try {
          if (!hook.filter(event)) continue
        } catch (err) {
          results.push({ name: hook.name, ok: false, code: 'FILTER_THREW', error: String(err?.message ?? err).slice(0, 200) })
          continue
        }
      }
      try {
        const value = await hook.action(event)
        results.push({ name: hook.name, ok: true, value })
        handled++
      } catch (err) {
        results.push({ name: hook.name, ok: false, code: 'HOOK_THREW', error: String(err?.message ?? err).slice(0, 200) })
        log(`总线钩子失败（${hook.name}）：${String(err?.message ?? err).slice(0, 200)}`)
      }
    }
    return { duplicate: false, handled, results }
  }

  /** 观测面（/status 用）：注册表快照 + 去重环水位。 */
  function snapshot() {
    return { hooks: hooks.map((h) => ({ name: h.name, type: h.type, filtered: Boolean(h.filter) })), dedupeSize: seen.size, dedupeCap: DEDUP_CAP }
  }

  return { register, publish, snapshot }
}
