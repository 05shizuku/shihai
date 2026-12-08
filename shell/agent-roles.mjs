/**
 * shell/agent-roles.mjs —— Amikar 协作角色目录。
 * 角色是子循环的工作策略，不是独立人格或独立模型账号。
 * 主控由当前 Amikar 会话承担；其余角色复用现有 sub_task / budget / usage 路径。
 */

export const AGENT_ROLES = Object.freeze({
  lead: Object.freeze({
    id: 'lead', name: '主控', title: '主控智能体', subtitle: '规划 · 派发 · 汇总',
    description: '由当前 Amikar 会话承担，负责拆解目标、协调阶段、处理分歧与最终验收。',
    mode: 'lead',   model: '', // 2026-12-08：角色独立模型（空=跟随全局主力链）
    readonly: true, allowedTools: null,
  }),
  research: Object.freeze({
    id: 'research', name: '调研', title: '调研智能体', subtitle: '只读分析',
    description: '检查项目结构、原始资料与现有实现，提供带证据的事实和风险。',
    mode: 'readonly',   model: '', // 2026-12-08：角色独立模型（空=跟随全局主力链）
    readonly: true, allowedTools: ['listDir', 'readFile', 'grepFiles', 'fileInfo'],
    system: '你的岗位是【调研智能体】。你处于冷上下文，只能依据本任务目标与明确传入的材料工作。先检查原文和实际代码，不推测未读取的内容；所有结论尽量附文件路径、函数名、行号或可复核证据。只做调研、分析和建议，不修改文件、不执行写操作。报告按「发现 / 证据 / 影响 / 建议」组织。',
    mission: '独立调查目标涉及的现状、结构、依赖和关键风险。不要修改任何文件；将事实与推断分开，给出路径和证据。 【读法纪律】大文件先 fileInfo 看大小，再用 readFile 的 offset/limit 分页读（每次 ~400 行）；8-12 轮预算内先规划读哪些段，别一轮读一个超长文件的全局。',
  }),
  execute: Object.freeze({
    id: 'execute', name: '执行', title: '执行智能体', subtitle: '定点实现',
    description: '根据调研结果实施限定范围内的修改，保留原有架构和回滚路径。',
    mode: 'write',   model: '', // 2026-12-08：角色独立模型（空=跟随全局主力链）
    readonly: false, allowedTools: ['listDir', 'readFile', 'grepFiles', 'fileInfo', 'writeFile', 'copyFile', 'runCmd'],
    system: '你的岗位是【执行智能体】。你处于独立冷上下文，只能依据任务目标和传入的调研报告工作。先读取目标文件原文，再做最小范围修改；不要覆盖无关改动，不碰 data/state/log/凭证/.git/node_modules，不执行发布、删除或不可逆操作。完成后报告实际修改的文件、关键改动、未完成项和可直接运行的验证命令。不要声称没有实际执行的测试已经通过。',
    mission: '在调研报告和任务边界内完成实现。先读原文，最小改动，说明改了什么、未改什么，以及建议如何验证。',
  }),
  test: Object.freeze({
    id: 'test', name: '测试', title: '测试智能体', subtitle: '验证执行结果',
    description: '在执行阶段结束后运行针对性测试，只拥有文件读取、搜索和命令验证工具。',
    mode: 'test',   model: '', // 2026-12-08：角色独立模型（空=跟随全局主力链）
    readonly: false,
    allowedTools: ['listDir', 'readFile', 'grepFiles', 'fileInfo', 'runCmd'],
    system: '你的岗位是【测试智能体】。你处于冷上下文，只负责验证，不负责修复。允许读取文件、搜索和运行验证命令；不要写入、删除或移动文件，不安装依赖、不提交、不发布。先检查项目提供的测试脚本，再运行最相关的测试；记录实际命令、退出码、通过/失败摘要和失败证据。若测试环境不足，明确说明未验证，不得把未运行写成通过。',
    mission: '独立验证执行结果。先确认已有测试命令，再运行相关测试与必要的语法检查；只读验证，不修复代码。',
  }),
  review: Object.freeze({
    id: 'review', name: '审查', title: '审查智能体', subtitle: '独立冷审核',
    description: '不继承执行者的解释，只根据真实改动和原始目标检查逻辑、安全与回归风险。',
    mode: 'readonly',   model: '', // 2026-12-08：角色独立模型（空=跟随全局主力链）
    readonly: true, allowedTools: ['listDir', 'readFile', 'grepFiles', 'fileInfo'],
    system: '你的岗位是【审查智能体】。这是独立冷审核：不要信任执行者的自述，必须检查真实文件或 diff，并对照原始目标与验收标准。只读，不修改文件、不运行写操作。按严重度列出发现，必须包含证据路径/代码位置、触发条件、影响和建议；没有发现也要说明实际检查范围，不可凭空制造问题。',
    mission: '在执行阶段结束后独立审查实际改动，重点检查逻辑、安全、权限、边界条件和回归风险。只读，不依赖执行者的解释。 【读法纪律】大文件先 fileInfo 看大小，再用 readFile 的 offset/limit 分页读（每次 ~400 行）；8-12 轮预算内先规划读哪些段，别一轮读一个超长文件的全局。',
  }),
  heal: Object.freeze({
    id: 'heal', name: '自愈', title: '自愈智能体', subtitle: '人工触发 · 最多两轮',
    description: '在测试或审查发现问题后，由维护者明确触发的定点修复角色。',
    mode: 'write',   model: '', // 2026-12-08：角色独立模型（空=跟随全局主力链）
    readonly: false, allowedTools: ['listDir', 'readFile', 'grepFiles', 'fileInfo', 'writeFile', 'copyFile', 'runCmd'],
    system: '你的岗位是【自愈智能体】。只有在维护者明确触发后才执行定点修复。先复现并理解测试/审查指出的问题，再做最小修复；不得扩大改动范围，不碰 data/state/log/凭证/.git/node_modules，不执行发布或不可逆操作。修复后必须尝试运行相关验证，并如实报告命令和退出码。若两次修复仍无法通过，停止并上报，不得无限循环。',
    mission: '针对测试或审查报告中的已证实问题做定点修复。先确认失败证据，再修复并复测；不要扩大范围。',
  }),
})

const PROTECTED_PATH = /(^|[\\/])(data|state|log|logs|backup|archive|node_modules|\.git)([\\/]|$)/i
const SECRET_PATH = /(^|[\\/])(?:\.env(?:\.[^\\/]*)?|[^\\/]*(?:credential|secret|token)[^\\/]*|[^\\/]+\.(?:key|pem|p12|pfx))$/i
const KNOWN_SECRET_PATH = /(^|[\\/])(?:gate[\\/]config\.json|model[\\/](?:model|tavily)\.json)$/i

function safeRepoPath(value) {
  const p = String(value ?? '').trim()
  const segments = p.split(/[\\/]+/).filter(Boolean)
  return Boolean(p) && !segments.includes('..') && !PROTECTED_PATH.test(p) && !SECRET_PATH.test(p) && !KNOWN_SECRET_PATH.test(p)
}

function safeDiagnosticCommand(cmd) {
  const value = String(cmd ?? '').trim().replace(/\s+/g, ' ')
  return /^(?:git status --short|git diff --check|git diff --stat|git diff --no-ext-diff --check|git diff --no-ext-diff --stat)$/i.test(value)
}

function safeTestCommand(cmd) {
  const value = String(cmd ?? '').trim().replace(/\s+/g, ' ')
  // 不允许用 shell/test/../data 之类的路径穿越逃出验证目录。
  if (/(^|[\\/])\.\.([\\/]|$)/.test(value)) return false
  if (/^git (?:status --short|diff --check|diff --stat)$/i.test(value)) return true
  if (/^node --test(?:\s+shell\/test\/[\w./*\\-]+)*$/i.test(value)) return true
  if (/^node --check\s+shell\/[\w./\\-]+\.m?js$/i.test(value)) return true
  return false
}

/** 工具真正执行前的岗位二次授权；模型 schema 白名单之外，再约束命令与写入路径。 */
/** 2026-12-08（维护者「这留个需要单独配置模型」）：每个角色配独立模型——写回 roles 对象。 */
export function setRoleModel(roleId, model) {
  const key = String(roleId ?? '').trim()
  if (!Object.hasOwn(AGENT_ROLES, key)) throw new Error(`未知角色：${key}`)
  AGENT_ROLES[key].model = String(model ?? '').trim()
  return AGENT_ROLES[key]
}

export function agentToolGuard(roleId, name, args = {}) {
  const role = getAgentRole(roleId)
    // 2026-12-07 修（sub-49 高1）：default deny—— roleId 不在六席位枚举内一律拒绝（原型链残余防线）
    if (!role || !['lead', 'research', 'execute', 'test', 'review', 'heal'].includes(role.id)) return { ok: false, note: '未知岗位——工具拒绝（default deny）。' }
  if (!role || role.id === 'lead') return { ok: false, note: '当前任务没有可执行的子智能体岗位权限。' }
  const tool = String(name ?? '')
  // 所有协作岗位都不能通过读工具触碰私人账本、运行状态、日志、备份或密钥。
  if (['listDir', 'readFile', 'fileInfo'].includes(tool) && !safeRepoPath(args?.path)) {
    return { ok: false, note: '协作岗位不能读取数据、状态、日志、备份、凭证或密钥保护区，也不能使用路径穿越。' }
  }
    // 2026-12-07 修（sub-49 高4）：allowedTools 全角色生效（不只 readonly）——test 岗曾借 readonly:false 跳过白名单
  if (Array.isArray(role.allowedTools)) {
        const allowedRead = new Set(role.allowedTools ?? ['listDir', 'readFile', 'grepFiles', 'fileInfo'])
    if (!allowedRead.has(name) && !(name === 'task_card' && String((args ?? {}).action ?? '') === 'list')) return { ok: false, note: '岗位工具白名单不含 ' + (name || '未知工具') + '（全角色生效）。' }
  }
  // 2026-12-07：readonly 分支已并入上方「allowedTools 全角色生效」（sub-49 高4 修复的收尾——白名单对只读角色同样覆盖）
  if (role.id === 'execute' && tool === 'runCmd' && !safeDiagnosticCommand(args?.cmd)) {
    return { ok: false, note: '执行岗位只允许 git status --short、git diff --check、git diff --stat 等只读诊断命令；测试命令交给测试岗位。' }
  }
  if (['execute', 'heal'].includes(role.id)) {
    if (tool === 'writeFile' || tool === 'appendFile') {
      if (!safeRepoPath(args?.path)) return { ok: false, note: '写入路径属于数据、状态、日志、备份、凭证或密钥保护区，岗位权限拒绝。' }
    }
    if (tool === 'copyFile') {
      if (!safeRepoPath(args?.from) || !safeRepoPath(args?.to)) return { ok: false, note: '复制路径属于数据、状态、日志、备份、凭证或密钥保护区，岗位权限拒绝。' }
    }
  }
  if (['test', 'heal'].includes(role.id) && tool === 'runCmd' && !safeTestCommand(args?.cmd)) {
    return { ok: false, note: `${role.name}岗位只允许 node --test shell/test/...、node --check shell/... 和只读 git 检查命令。` }
  }
  return { ok: true }
}

export const COLLABORATION_ROLE_IDS = Object.freeze(['research', 'execute', 'test', 'review'])
export const HEAL_MAX_ATTEMPTS = 2

export function getAgentRole(id) {
  const key = String(id ?? '').trim()
  // 2026-12-07 修（审核舰队 sub-49 高1）：原型链绕过——getAgentRole("constructor") 曾返回 truthy，白名单全线失效
  return Object.hasOwn(AGENT_ROLES, key) ? AGENT_ROLES[key] : null
}

export function normalizeCollaborationRoles(value) {
  const input = Array.isArray(value) ? value : COLLABORATION_ROLE_IDS
  const roles = [...new Set(input.map((x) => String(x ?? '').trim()))]
  if (roles.length < 2) throw new Error('至少选择两个协作角色（调研/执行/测试/审查）。')
  if (roles.length > COLLABORATION_ROLE_IDS.length) throw new Error('首轮协作最多选择四个角色。自愈在发现问题后单独触发。')
  for (const role of roles) {
    if (!COLLABORATION_ROLE_IDS.includes(role)) throw new Error(`不支持的首轮协作角色：${role || '空'}`)
  }
  return roles.sort((a, b) => COLLABORATION_ROLE_IDS.indexOf(a) - COLLABORATION_ROLE_IDS.indexOf(b))
}

export function publicAgentRoles() {
  return Object.values(AGENT_ROLES).map(({ id, name, title, subtitle, description, mode, readonly, allowedTools }) => ({ id, name, title, subtitle, description, mode, readonly, allowedTools: Array.isArray(allowedTools) ? [...allowedTools] : null }))
}
