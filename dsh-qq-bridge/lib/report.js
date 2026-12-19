/**
 * lib/report.js —— 桥配置的白名单校验（对齐 dsh-body/lib/report.js 的口径）。
 *
 * 设置页 POST /dsh-qq-bridge/config 的正文先过这里：白名单外的键不认，
 * 坏值不写盘、给出 reason；数值越界按边界收。返回 { ok, accepted, rejected, overrides }。
 * overrides 只收「这回真的改了的键」，调用方把它合并写回 config.json。
 */

/** 键 → 校验器；返回 { value } = 收下，{ reason } = 拒收 */
export const VALIDATORS = {
  enabled: (v) => (typeof v === 'boolean' ? { value: v } : { reason: '要是 true/false' }),

  onebotHttp: (v) => {
    const s = String(v ?? '').trim()
    if (!/^https?:\/\//.test(s)) return { reason: '要 http(s):// 开头的地址' }
    return { value: s }
  },
  onebotWs: (v) => {
    const s = String(v ?? '').trim()
    if (s && !/^wss?:\/\//.test(s)) return { reason: '要 ws(s):// 开头的地址' }
    return { value: s }
  },
  httpToken: (v) => ({ value: String(v ?? '').trim() }),
  wsToken: (v) => ({ value: String(v ?? '').trim() }),
  selfUin: (v) => {
    const s = String(v ?? '').trim()
    if (s && !/^\d+$/.test(s)) return { reason: '只能是数字 QQ 号（或留空）' }
    return { value: s }
  },
  sessionId: (v) => ({ value: String(v ?? '').trim() }),
  promptPrefix: (v) => {
    const s = String(v ?? '')
    if (!s.trim()) return { reason: '不能是空的（认「这轮是替 QQ 回的」全靠它）' }
    if ([...s].length > 20) return { reason: '最长 20 个字' }
    return { value: s }
  },

  allowUsers: listVal,
  allowGroups: listVal,

  pokeBack: (v) => (typeof v === 'boolean' ? { value: v } : { reason: '要是 true/false' }),
  replyMaxChars: intBetween(1, 2000, 500),
  staleSeconds: intBetween(30, 86400, 300),

  messageLogEnabled: (v) => (typeof v === 'boolean' ? { value: v } : { reason: '要是 true/false' }),
  messageLogMaxLines: intBetween(100, 100000, 2000),

  // 表情包标记（v0.8.0）：回话里的 [表情:名字] 能不能变真图片段发出去
  stickerEnabled: (v) => (typeof v === 'boolean' ? { value: v } : { reason: '要是 true/false' }),

  // 群参与总开关（v0.10.x 起在桥芯里生效；批 A4 补进设置页白名单——
  // 以前白名单不认这个键，设置页改了也存不住）
  groupFlow: (v) => (typeof v === 'boolean' ? { value: v } : { reason: '要是 true/false' }),

  // 群回合侧门-only（v0.13.0，猫猫拍板的治本方向）：群正文结算不直发群、只拦记，
  // 群消息只走显式 send_group_msg（侧门直发）。默认 true；设 false 回退旧行为。
  groupSideDoorOnly: (v) => (typeof v === 'boolean' ? { value: v } : { reason: '要是 true/false' }),

  // 0.10.3 审查补：DEFAULTS/README 承诺可配、但设置页白名单一直不认的键——
  // POST 过来全被「白名单外的键」拒掉，只能手改 config.json。补齐校验器
  //（改完仍是热重载/重启后生效，跟别的键一个口径）：
  photoStoreEnabled: (v) => (typeof v === 'boolean' ? { value: v } : { reason: '要是 true/false' }),
  fileStoreEnabled: (v) => (typeof v === 'boolean' ? { value: v } : { reason: '要是 true/false' }),
  photoMaxBytes: intBetween(0, 64 * 1024 * 1024, 8 * 1024 * 1024),
  photoMaxPerMessage: intBetween(0, 20, 4),
  mediaRetentionDays: intBetween(0, 3650, 45),
  wakeWords: listVal,
  wakeCooldownMinutes: intBetween(0, 1440, 10),
  transport: (v) => {
    const s = String(v ?? '').trim()
    if (s && !['dsh', 'shell'].includes(s)) return { reason: '只认 dsh | shell（留空 = dsh）' }
    return { value: s }
  },
  shellUrl: (v) => {
    const s = String(v ?? '').trim()
    if (s && !/^https?:\/\//.test(s)) return { reason: '要 http(s):// 开头的地址（留空 = 壳缺省 127.0.0.1:12742）' }
    return { value: s }
  },
  syncTimeoutMs: intBetween(1000, 600000, 120000),

  targetRoot: (v) => ({ value: String(v ?? '').trim() }),
  allowRoots: listVal,
  denyRoots: listVal,

  // 工作收尾例外（v0.14.0，2026-12-19 猫猫拍板）：批次判定三旋钮——
  // 「连续活跃 N 小时后安静 M 分钟 + 无挂起未认领」= 工作批次结束，
  // 往 <DSH_HOME>/.dsh-reach/force-checkin.json 落旗标（reach 消费；4 小时一顶帽写死）。
  workBatchDetectEnabled: (v) => (typeof v === 'boolean' ? { value: v } : { reason: '要是 true/false' }),
  workBatchMinHours: intBetween(1, 24, 2),
  workBatchIdleMinutes: intBetween(1, 60, 5),
}

/** 号码/路径那一类：数组，元素转成非空字符串，坏的丢掉 */
function listVal(v) {
  if (v == null) return { value: [] }
  if (!Array.isArray(v)) return { reason: '要是数组' }
  const out = v
    .map((x) => String(x ?? '').trim())
    .filter(Boolean)
  return { value: out }
}

function intBetween(lo, hi, dflt) {
  return (v) => {
    const n = Math.floor(Number(v))
    if (!Number.isFinite(n)) return { value: dflt, clamped: `坏值，按 ${dflt} 算` }
    if (n < lo) return { value: lo, clamped: `太小，按下限 ${lo} 算` }
    if (n > hi) return { value: hi, clamped: `太大，按上限 ${hi} 算` }
    return { value: n }
  }
}

/**
 * applyConfigPatch({ overrides, effective, patch })
 * - overrides：现在 config.json 里那一份（只装「设置页改过的键」）
 * - effective：现在真正生效的那一份（DEFAULTS + profile + overrides）
 * - patch：设置页递来的正文
 * 收下的键写进 overrides；拒收的进 rejected（带 reason）；越界的收下但带 clamped 提示。
 */
export function applyConfigPatch({ overrides = {}, patch = {} } = {}) {
  const base = overrides && typeof overrides === 'object' ? { ...overrides } : {}
  const body = patch && typeof patch === 'object' ? patch : {}
  const accepted = []
  const rejected = []
  for (const [key, validate] of Object.entries(VALIDATORS)) {
    if (!(key in body)) continue
    const r = validate(body[key])
    if (r.reason) {
      rejected.push({ key, reason: r.reason })
      continue
    }
    base[key] = r.value
    accepted.push(r.clamped ? `${key}（${r.clamped}）` : key)
  }
  for (const key of Object.keys(body)) {
    if (!(key in VALIDATORS)) rejected.push({ key, reason: '白名单外的键，不认' })
  }
  return { ok: rejected.length === 0, accepted, rejected, overrides: base }
}
