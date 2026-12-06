/**
 * shell/proactive.mjs —— 主动回话路径（R6 壳批 C，施工稿 §2.6 #30 / §3.3「主动（urge 灯）」/ 说明书 §十一 L252）。
 *
 * 输入是**任务对象** kind:'proactive'（说明书 §十一任务对象 kind 值域本就含 proactive——零契约扩展，
 * 核对口径见本文件钉测试与 urge-hook 头注：事件对象值域一字不动，validateEvent 不加 proactive）。
 * 输出是任务对象 kind:'proactive'（她的回话，payload.text），originRefs = urge 票号（litAt/token 即凭据）。
 *
 * 走法（零双出口）：进程内合成一条**内部承载用** message 事件（kind:'message' 在事件对象冻结值域内，
 * 不出壳的 HTTP 面、不进两张契约——总线收到的是任务对象，合成事件只是驱动 agent-loop 的轮内载体），
 * 交批 A 的 loop.handleEvent 走同一条 收话→组装→调模型→工具循环→回话→落账 状态机（单一实现，
 * 压缩/水位/usage/会话账全继承），回来后把 reply 任务对象改写为 proactive 形：
 *   kind:'proactive' · id:`proactive-${token}` · originRefs:[token] —— scene/target/payload 原样保留。
 *
 * 会话（§2.6 #30）：壳会话（scene=private:<uid>，受众=companion 自动随 audienceOf 得出）——
 * 主动的话进她跟同伴的同一册，上下文连续。回话的去向（§3.3）：部署日经桥私聊 deliver（桥侧接线）；
 * 本批由调用方的 onReply 槽承接（缺省只落日志——本批不切生产，无外呼）。
 *
 * 失败真话：loop 的失败形状（{ok:false, code, note}）原样改写为 proactive 任务对象带回，
 * 不假装说过话；会话账里 note 行已落（loop 负责）。
 */

/** 合成事件的说话人标记（会话账 user 行的 from；灯不是人，标明来路）。 */
export const URGE_FROM = '心事灯'

/**
 * createProactive({ loop, log, now, onReply }) → { run(task) }。
 *   loop：批 A createLoop 产物（零改动复用）；onReply(task)：主动回话的去向槽（部署日接桥；
 *   缺省 null = 只返回不外呼）。run 返回 proactive 任务对象（含失败真话形状）。
 */
export function createProactive({ loop, log = () => {}, now = () => Date.now(), onReply = null } = {}) {
  if (!loop || typeof loop.handleEvent !== 'function') {
    throw new Error('proactive：loop 缺或形状不对（要批 A createLoop 产物）——主动回话不另起第二条循环。')
  }

  async function run(task) {
    const token = String(task?.originRefs?.[0] ?? '')
    const notice = String(task?.payload?.text ?? '')
    const scene = String(task?.scene ?? '')
    if (!token || !notice || !scene) {
      const bad = { v: 1, kind: 'proactive', ok: false, code: 'PROACTIVE_TASK_BAD', id: String(task?.id ?? ''), at: now(), scene, target: String(task?.target ?? ''), payload: { text: '' }, originRefs: [token], note: '主动任务缺票号/话面/场景——灯钩子组装坏了，打真话不叫醒。' }
      log(`主动回话拒行：${bad.note}`)
      return bad
    }
    // 内部承载用事件（不事件对象契约面）：kind:'message' 在冻结值域内；id 与任务同票——
    // loop 的会话内幂等（同 event.id 的 user 行在账 = 跳过）因此顺带挡住同票重启重放的双轮。
    const event = {
      v: 1,
      id: String(task.id ?? `proactive-${token}`),
      at: now(),
      kind: 'message',
      channel: 'qq',
      scene,
      from: String(task?.payload?.from ?? '').trim() || URGE_FROM, // 2026-12-07：来源可标注（子任务完成='子智能体'；缺省灯）
      text: notice,
      origin: 'self', // 灯是她自己家里的（originOfTurn 三档映射的 solo 档同款值；说明书 L239 四档在域内）
    }
    const reply = await loop.handleEvent(event)
    // reply 任务对象 → proactive 形（kind 在任务对象冻结值域内，L252；originRefs 归票号）。
    const proactive = {
      ...reply,
      kind: 'proactive',
      id: `proactive-${token}`,
      originRefs: [token],
      priority: task?.priority ?? 'urge 主动',
    }
    if (proactive.ok) {
      log(`主动回话（票 ${token.slice(0, 24)}）：${String(proactive.payload?.text ?? '').slice(0, 80)}`)
      if (typeof onReply === 'function') {
        try {
          await onReply(proactive)
        } catch (err) {
          log(`主动回话去向槽失败（onReply）：${String(err?.message ?? err).slice(0, 160)}——回话本体已落账，去向真话在此。`)
        }
      }
    } else {
      log(`主动回话没回上（票 ${token.slice(0, 24)}）：${proactive.code ?? ''} ${String(proactive.note ?? '').slice(0, 120)}`)
    }
    return proactive
  }

  return { run }
}
