/**
 * shell/bridge-host.mjs —— QQ 桥壳侧托管（R11 批 F 第一批：桥本体出 DSH 宿主，维护者「直接关 DSH 跑测试」）。
 *
 * 桥的家当（config.json / pending.json / 消息流分册 / photos / stickers）全在
 * <home>\.dsh-qq-bridge\（宿主无关的数据——搬进壳零迁移）。本件把桥作为壳的**同进程挂载件**跑：
 *   · transport=shell（她的回话从壳的 /hook/qq 出——R11 换轴已在役）；
 *   · sessionController=null（宿主会话递送面不在）：群流·仅供知悉留证不递、邀请卡通报跳过
 *     （核内已闸，收编归批 F 二批）；认领链不接（壳模式下本就失业）；
 *   · 宿主设置页数据接口（registerRoutes）不挂——状态走 bridge.status()（/web/bridge 面板数据源）。
 *
 * 门：SHIHAI_BRIDGE_HOME 环境变量 / opts.bridgeHome 显式点名桥家才起拍（与身体托管 SHIHAI_BODY_HOME
 * 同款点名式；缺省不挂——DSH 侧桥在役时不双开）。
 *
 * 零触碰不变量：桥的家当读写全在桥自己的 homeDir；壳的账本（12741）与桥零接触（§0.4 照旧）。
 */

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULTS, makeSeenFile, makeMessageLog, createBridge } from '../dsh-qq-bridge/index.js'
import { readJsonSafe } from '../dsh-remember/lib/store.js'

export function createBridgeHost({ bridgeHome, log = () => {}, looksDir = null } = {}) {
  if (!bridgeHome || typeof bridgeHome !== 'string') {
    throw new Error('bridge-host：bridgeHome 缺——SHIHAI_BRIDGE_HOME 点名桥家才起拍。')
  }
  try {
    mkdirSync(bridgeHome, { recursive: true })
  } catch {
    /* 已有 */
  }
  let fileCfg = readJsonSafe(join(bridgeHome, 'config.json'), {}) || {}
  if (!fileCfg || typeof fileCfg !== 'object') fileCfg = {}
  // 配置合并照抄宿主包裹口径（index.js 外壳：DEFAULTS + fileCfg；baseConfig 是 DSH 插件配置，壳侧没有）
  const cfg = { ...DEFAULTS, ...fileCfg }
  if (!Array.isArray(cfg.allowUsers)) cfg.allowUsers = []
  if (!Array.isArray(cfg.allowGroups)) cfg.allowGroups = []
  cfg.replyMaxChars = Math.max(1, Math.floor(Number(cfg.replyMaxChars) || 500))
  cfg.staleSeconds = Math.max(30, Math.floor(Number(cfg.staleSeconds) || 300))
  // R11 批 F：SHIHAI_BRIDGE_HOME 点名 = 壳侧主开关——config.json 的 enabled:false 只闸 DSH 侧插件
  // （测试后回 DSH 时用它静音宿主桥、壳侧照跑，杜绝双桥抢 WS）；两侧共用同一份 config，开关分层在此。
  cfg.enabled = true
  const mode = String(cfg.transport ?? 'dsh').trim() || 'dsh'
  if (mode !== 'shell') {
    // 宁拒不带病：壳侧托管没有宿主会话面，transport=dsh 的挂起→prompt 路径必炸——
    // 把桥 config.json 的 transport 改成 "shell" 再来（回滚门方向相反：回 DSH 侧跑就改回去）。
    throw new Error(`bridge-host：壳侧托管要求桥配置 transport=shell（当前 ${mode}）——宁拒不带病。`)
  }
  log(`桥托管：桥家 ${bridgeHome}（transport=shell，白名单 ${cfg.allowUsers.length} 人 ${cfg.allowGroups.length} 群；群流留证不递/邀请通报跳过——收编归批 F 二批）`)
  const bridge = createBridge({
    cfg,
    log,
    sessionController: null, // 壳侧托管：宿主会话递送面不在（核内已闸：群流留证不递/邀请通报跳过）
    seenRecently: makeSeenFile(bridgeHome),
    homeDir: bridgeHome,
    pendingFile: join(bridgeHome, 'pending.json'),
    messageLog: cfg.messageLogEnabled === false ? null : makeMessageLog(bridgeHome, cfg.messageLogMaxLines),
    photosDir: join(bridgeHome, 'photos'),
    photosOk: cfg.photoStoreEnabled !== false,
    // R11 批 F（发图管线）：壳的截屏目录进发图白名单——她 look 的截图可以随回话发到 QQ
    //（维护者拍板「图片没有发出来，修一下」；屏幕内容外泄风险由维护者知情接受：自己人场景）
    looksDir: looksDir ?? null,
    stickerDir: join(bridgeHome, 'stickers'),
    stickersOk: cfg.stickerEnabled !== false,
  })
  const startedAt = Date.now()
  return {
    bridge,
    /** /web/bridge 面板数据源（headless 拓扑下宿主设置页不在） */
    status() {
      const base = bridge.status()
      return { ...base, uptimeMs: Date.now() - startedAt, hostedBy: 'shihai-shell' }
    },
    start() {
      bridge.connect()
      log('桥托管：OneBot WS 连接动作已发（重连由桥自愈）')
    },
    dispose() {
      try {
        bridge.dispose()
      } catch (err) {
        log(`桥托管：dispose 出错（如实）：${String(err?.message ?? err).slice(0, 120)}`)
      }
    },
  }
}
