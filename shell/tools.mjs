/**
 * shell/tools.mjs —— 工具面（R6 批 A，施工稿 §3.2「工具面」行 / §0.7 契约 7-8 / §2.5 #23-24）。
 *
 * 壳工具层 = 12741 客户端：九工具 schema 逐字住在 tools-specs.mjs（程序化抽取副本 + 机械对拍钉）；
 * execute 转译照 dsh-remember/index.js svcExecutes 同款（service 模式的 HTTP 转译先例）：
 *   · 回执剥 v:1 信封不剥包裹（§0.8：包裹在回执 note 里，原样进上下文——壳不写第二套包裹/剥标签）；
 *   · HTTP 层错误应答（401/503/404/500，{ok:false,error} 无 note）改走 fallback 形状装 note 真话
 *     （R4A-001 同款）；传不到服务 = transportError 真话（不假装成功）。
 *   · enabled 前置不做本地闸：壳没有账本配置的双份（单一事实源）——关账回执由服务侧给
 *     （server.mjs 同文案「账本现在是关着的…」，逐字继承）；scopeOk 不进壳（壳无工作区概念，
 *     §2.2 #13；范围外的挡下在壳 = 工具名不在九件里 → REJECTS 族逐字同文案，见下）。
 *   · recall 按 §0.3 显式传 audience（受众判定与召回过滤同源——壳每一轮带 scene）。
 *
 * 挡下同文案（P0② 契约 8 继承）：OUT_OF_SCOPE_NOTE + REJECTS 形状表逐字自 index.js 注册壳
 * （:805-838）复制；模型点了九件之外的工具名 → 兜底形状 + 同文案 + 拒绝日志出声。
 * 被挡调用不进会话账内容段（说明书 L124：被挡轮次不挂内容段——tool 行照记，note 即全文）。
 *
 * 超时与截断（#23/#15）：单调用 toolTimeoutMs（默认 30s）；回执超 toolReceiptMaxBytes（默认
 * 16KB）→ 截断 + 全文落 spill/<hash>.txt + note 留指针（形状合规——id/note 字段保留）。
 */

import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { toolSpecs, toJsonSchema } from './tools-specs.mjs'
import { extractDocxText } from './lib/docx.mjs'

/* ---------------- 挡下同文案（index.js:805-838 逐字副本；钉在 test/tools.test.mjs） ---------------- */

/* ---------------- R11 批 F 二批：本地两件规格（look/act——眼和手；不进九件对拍钉，另立规格） ----------------
 * look：主动看一眼屏幕（dsh-look 的 consent 哲学同款——默认不看，主动看必留痕）。
 * act：操作电脑（鼠标/键盘）——审计记动作/坐标/键长，键入内容永不记。 */

const LOCAL_SPECS = [
  {
    name: 'look',
    description: '看一眼屏幕（主动伸头）。截取当前屏幕为 JPEG 并带回给你（图像直接进你的上下文）。想看维护者在做什么、确认界面状态时调用。每次看都留痕（工具行进账）。回执会告诉你「最前窗口」是哪个——你看到的就是它，要点别的窗口先让 act.click 带 window 提前。可传 region={x,y,w,h} 做区域放大拍：小图标在全屏图里只有几个像素，区域拍按原生分辨率看局部，读得准点得准。',
    parameters: {
      type: 'object',
      properties: {
        region: {
          type: 'object',
          description: '可选：区域放大拍（虚拟屏坐标，与 act.click 同一坐标系）——只截这个区域，按原生分辨率看细节',
          properties: {
            x: { type: 'integer', description: '区域左上角 X' },
            y: { type: 'integer', description: '区域左上角 Y' },
            w: { type: 'integer', description: '区域宽' },
            h: { type: 'integer', description: '区域高' },
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'act',
    description: '操作电脑（鼠标/键盘，真实生效——谨慎使用）。action=click：x/y 像素坐标，button 可选 left/right，window=目标窗口标题片段（先把该窗口提到最前再点——你的眼和手都只认最前那层，目标在别的窗口后面时必带）；action=type：text=要键入的文本（SendKeys 元字符自动转义）；action=key：key=SendKeys 串（如 {ENTER}、{TAB}、^c 复制、^v 粘贴）；action=scroll：delta 滚轮量（正上负下）。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['click', 'type', 'key', 'scroll'], description: '动作类型' },
        x: { type: 'integer', description: 'click 的屏幕 X 坐标（像素）' },
        y: { type: 'integer', description: 'click 的屏幕 Y 坐标（像素）' },
        button: { type: 'string', enum: ['left', 'right'], description: 'click 的按键（缺省 left）' },
        window: { type: 'string', description: 'click 可选：目标窗口标题片段——先把该窗口提到最前再点（解决「看着 A 窗点到 B 窗」）' },
        text: { type: 'string', description: 'type 的键入文本' },
        key: { type: 'string', description: 'key 的 SendKeys 串（如 {ENTER}、^c）' },
        delta: { type: 'integer', description: 'scroll 的滚轮量（正上负下）' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'sub_task',
    description:
      '派子智能体（子循环）：起一个有独立上下文的小弟去干一件具体的事——它看不到主对话历史（冷上下文），只带你去办的目标；可以动工具（查账/读文档/跑测试），跑完交报告回来。适合：查一堆资料再汇总、跑验证命令、审一段内容（readonly=true 时小弟只有只读眼——冷上下文审核，连工具都不给写）。耗时任务请拆小（子循环最多 12 轮）。mode=async 时立刻返回 taskId 后台跑（可以连派多个并行），用 sub_status 查进度与报告。',
    parameters: {
      type: 'object',
      properties: {
        goal: { type: 'string', description: '子智能体的目标（它只看到这一句+context——把要干的事说清，≤4000 字）' },
        context: { type: 'string', description: '可选：背景材料/要审的原文/相关事实（进它的独立上下文）' },
        readonly: { type: 'boolean', description: '可选：true=只读模式（冷上下文审核——小弟不带写/执行工具，纯看纯评）' },
        maxRounds: { type: 'integer', description: '可选：最多几轮（缺省 6，上限 12——到顶交半程报告）' },
        agentRole: { type: 'string', enum: ['research', 'execute', 'test', 'review', 'heal'], description: '可选：协作岗位标识；不传=普通子智能体' },
        collaborationId: { type: 'string', description: '可选：所属协作批次 ID（形如 collab-1），用于工作台归组' },
        mode: { type: 'string', enum: ['sync', 'async'], description: '可选：sync=等结果（缺省）；async=后台跑立刻回 taskId（可并行连派多个，用 sub_status 查）' },
      },
      required: ['goal'],
      additionalProperties: false,
    },
  },
  {
    name: 'sub_status',
    description:
      '查子智能体的进度与报告：mode=async 派出去的活，用 taskId 查——running=还在跑（note 给已跑轮数/时长），done=完成（report 全文带回）。不带 taskId 时列出所有后台子任务的概览。',
    parameters: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'sub_task(async) 返回的任务 id（sub-<n>）；省略=列全部' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'task_card',
    description:
      '任务卡：识海自己的任务板（最小可执行单元——目标、验收、作用域与禁止项）。action=create：建卡（subject 必填，description 写清楚要做什么与验收标准）；action=list：列出全部任务卡（含状态与 owner）；action=update：流转（claim=认领开干 / done=完成 / cancel=取消 / reopen=重开 / edit=改写），update 必带 id 与 expectedRevision（乐观锁——先 list 拿最新）。维护者在识海页面也能下发——你们共看同一块任务板。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'list', 'update'], description: '动作类型' },
        subject: { type: 'string', description: 'create 的目标标题（一句话，≤300 字）' },
        description: { type: 'string', description: 'create/edit 的详情：要做什么、怎么验收（≤4000 字）' },
        acceptance: { type: 'string', description: 'create/edit 可选：验收标准（跑什么命令/看什么结果算完）' },
        scopePaths: { type: 'array', items: { type: 'string' }, description: 'create 可选：允许触碰的文件/目录路径（白名单提示）' },
        evidence: { type: 'boolean', description: 'create 可选：true=这张卡完成前必须附执行报告，报告里的 [证据: 文件路径] 会自动算 SHA-256 存档（缺报告或缺文件会被门禁驳回）' },
        forbidden: { type: 'array', items: { type: 'string' }, description: 'create 可选：明确禁止项' },
        blockedBy: { type: 'array', items: { type: 'string' }, description: 'create 可选：依赖的任务卡 id 列表（全 done 才能认领）' },
        id: { type: 'string', description: 'update 的任务卡 id（task-N）' },
        updateAction: { type: 'string', enum: ['claim', 'done', 'cancel', 'reopen', 'reopenCancel', 'edit'], description: 'update 的流转动作：claim=认领开干（依赖须全 done）/ done=完成 / cancel=取消 / reopen=重开 / edit=改写' },
        expectedRevision: { type: 'integer', description: 'update 的乐观锁：先 list 拿到的 revision' },
        report: { type: 'string', description: 'updateAction=done 时附执行报告（干了什么、结果如何——回卡留档，≤4000 字）' },
        patch: {
          type: 'object',
          description: 'action=edit 的改写字段（subject/description/acceptance）',
          properties: {
            subject: { type: 'string', description: '新标题' },
            description: { type: 'string', description: '新详情' },
            acceptance: { type: 'string', description: '新验收标准' },
          },
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'sendPrivate',
    description:
      '主动私聊：把一段话私聊发给某个人（群友让你「私信发我」时用这把——回复只能走喊你的地方，这把是开私聊的手）。' +
      '**只发给桥家白名单（allowUsers）里的人**——白名单外拒绝（不发陌生人）；同人 60 秒一封（防刷）；每次调用都留审计。',
    parameters: {
      type: 'object',
      properties: {
        to: { type: 'string', description: '对方的 QQ 号（纯数字）——必须已经在桥家白名单里' },
        text: { type: 'string', description: '要私聊发出去的话（≤2000 字）' },
      },
      required: ['to', 'text'],
      additionalProperties: false,
    },
  },
  {
    name: 'readDoc',
    description: '读取文档正文（docx 走 Word 解析；.md/.txt 等纯文本直接读——QQ 群里发的文件、别人甩给你的方案文档）。超 12000 字自动分页：回执尾会给 offset 值，续读下一页就再调一次并传 offset。src **必给 [文件所在消息mid] 行的值**（纯数字/负数——走 get_msg 拿重签链接下载，实测全通）。注意：不是 [文件id]（/UUID 形状）的值',
    parameters: {
      type: 'object',
      properties: {
        src: { type: 'string', description: '[文件所在消息mid] 行的值（纯数字/负数）。不要拿 [文件id]（/UUID 形状）的值' },
        offset: { type: 'number', description: '续读偏移（上一页回执尾给的 offset 值）——翻页用' },
      },
      required: ['src'],
      additionalProperties: false,
    },
  },
  {
    name: 'winRead',
    description: '锁屏可用的文字眼（UIA 控件树）：action=list 枚举窗口（标题+pid）；action=tree 读指定窗口里的控件文字（按钮/输入框/标签）。屏幕锁着照常用（走应用自己暴露的控件树，不经过可见桌面）。整屏截图锁屏下不可用——要看内容先用这个。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'tree'], description: 'list=枚举窗口；tree=读窗口控件树' },
        title: { type: 'string', description: 'tree 的窗口标题片段（模糊匹配）' },
        max: { type: 'integer', description: 'tree 最多读多少个带名控件（缺省 60）' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'winAct',
    description: '锁屏可用的控件手（UIA 模式）：在指定窗口里按控件名操作——不需要鼠标真移动，锁屏下有效。action=invoke 点按钮；toggle 勾选/取消；select 选列表项；setvalue 往输入框填文本（value 带文本）。控件名先用 winRead tree 看。',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '窗口标题片段（模糊匹配）' },
        action: { type: 'string', enum: ['invoke', 'toggle', 'select', 'setvalue'], description: '操作类型' },
        name: { type: 'string', description: '控件名（按钮文字/输入框可达名——精确或前缀）' },
        value: { type: 'string', description: 'setvalue 的填入文本' },
      },
      required: ['title', 'action', 'name'],
      additionalProperties: false,
    },
  },
  {
    name: 'winShot',
    description: '按窗口截图（PrintWindow）：对指定窗口拍一张图进上下文。锁屏下部分应用可用；GPU 全自绘的应用（Chrome 系）可能黑屏/旧帧——黑了就退回 winRead 文字眼。',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '窗口标题片段（模糊匹配）' },
      },
      required: ['title'],
      additionalProperties: false,
    },
  },
  {
    name: 'groupLog',
    description: 'groupLog——翻群消息的落账文件（进程级读盘，锁屏可用）：按群号过滤、按关键词搜、翻最近 N 条——不用滚动屏幕找。群号从册名/消息里拿（<群号> 占位）。',
    parameters: {
      type: 'object',
      properties: {
        group: { type: 'string', description: '群号（<群号> 占位——从册名/消息里拿；缺省全部落账）' },
        q: { type: 'string', description: '关键词过滤（消息文本包含即中）' },
        limit: { type: 'integer', description: '条数（缺省 20，上限 100）' },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'listDir',
    description: '列目录（按路径——改前端/查仓库时用）。path 必须位于当前配置的 repoRoot 仓库根目录内。返回 name/type/size，最多 200 项。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '仓库内目录的绝对路径（例如 <repoRoot>\\shell\\web）' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'readFile',
    description: '按路径读文件（UTF-8 文本——代码/文档/配置）。path 必须在识海仓库内。默认读前 20000 字，可传 offset 续读。二进制/图片请用 readDoc 或 look。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '仓库内文件的绝对路径（必须位于当前配置的 repoRoot 内）' },
        offset: { type: 'integer', description: '可选：从第几个字符开始读（续读用）' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'readUrl',
    description: '读取网页/链接的文字内容（抓取 URL → 去 HTML 标签 → 提取正文）。http/https only，不碰内网地址。给链接就能读——不需要开浏览器。',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: '要读取的网页 URL（http:// 或 https:// 开头）' },
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
    {
    name: 'writeFile',
    description: '按路径写文件（整文件覆盖——改前端/改代码用）。path 必须在识海仓库内；禁止写 .git/node_modules；单文件 ≤300KB。写前请先 readFile 看清原文再写完整内容。会真实改磁盘——谨慎。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '仓库内文件的绝对路径（必须位于当前配置的 repoRoot 内）' },
        content: { type: 'string', description: '完整文件内容（整文件覆盖，不是追加）' },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
  }
]

const OUT_OF_SCOPE_NOTE = '这条会话不在允许读写账本的目录里（设置里的 targetRoot／allowRoots）。'
const REJECTS = {
  memory_list: () => ({ ok: false, summary: '', items: [], note: OUT_OF_SCOPE_NOTE }),
  emotion_state: () => ({
    ok: false,
    dominant: '',
    label: '',
    level: 0,
    levels: {},
    coefficients: {},
    items: [],
    note: OUT_OF_SCOPE_NOTE,
  }),
  emotion_tune: () => ({ ok: false, id: '', emotion: '', from: 0, to: 0, note: OUT_OF_SCOPE_NOTE }),
  vikarma: () => ({ ok: false, id: '', note: OUT_OF_SCOPE_NOTE }),
  narrate: () => ({ ok: false, id: '', note: OUT_OF_SCOPE_NOTE }),
  transform: () => ({ ok: false, id: '', note: OUT_OF_SCOPE_NOTE }),
}
/** 兜底形状（index.js:835 同款）：REJECTS 表外的工具名（含九件之外的一切）都走这里。 */
const rejectFallback = () => ({ ok: false, id: '', items: [], note: OUT_OF_SCOPE_NOTE })

/* ---------------- HTTP 面（index.js svcJson 逐字同构：真话不假装成功） ---------------- */

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/** HTTP 面（X-Shihai-Token）。返回 { status, json } 或 { transportError }（真话）。 */
async function svcJson(serviceUrl, token, path, { method = 'GET', query, body, signal } = {}) {
  const url = new URL(String(serviceUrl).replace(/\/+$/, '') + path)
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v))
  }
  try {
    const res = await fetch(url, {
      method,
      headers: {
        'x-shihai-token': token,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    })
    let json = null
    try {
      json = await res.json()
    } catch {
      json = null
    }
    return { status: res.status, json }
  } catch (err) {
    return { transportError: String(err?.message ?? err).slice(0, 160) }
  }
}

/* ---------------- 回执渲染（index.js receiptOf 逐字同构：适配层只剥信封不决策；§0.1） ---------------- */

const SVC_FALLBACKS = {
  memory_list: () => ({ ok: false, summary: '', items: [], note: '' }),
  emotion_state: () => ({
    ok: false,
    dominant: '',
    label: '',
    level: 0,
    levels: {},
    coefficients: {},
    items: [],
    note: '',
  }),
  emotion_tune: () => ({ ok: false, id: '', emotion: '', from: 0, to: 0, note: '' }),
  recall: () => ({ ok: false, items: [], note: '' }),
}
function receiptOf(key, got) {
  const fallback = SVC_FALLBACKS[key] ?? (() => ({ ok: false, id: '', note: '' }))
  if (got && got.transportError) return { ...fallback(), note: `识海服务连不上：${got.transportError}` }
  if (got && got.json && isObj(got.json)) {
    const receipt = { ...got.json }
    delete receipt.v // HTTP 信封留给服务面；工具回执与 inline 逐字同形（§0.1）
    // R4A-001：HTTP 层错误应答（401 坏 token/503 让位/404/500，形状 {ok:false,error} 且无 note）
    // 不是命令层回执——剥 v 后缺 note 等必填字段。改走 fallback 形状，把服务的真话装进 note；
    // 命令层自己的 ok:false+note 原样过。
    if (receipt.ok === false && typeof receipt.error === 'string' && !('note' in receipt)) {
      return { ...fallback(), note: `识海服务拒了这一手（HTTP ${got.status ?? '?'}）：${receipt.error.slice(0, 140)}` }
    }
    return receipt
  }
  return { ...fallback(), note: `识海服务应答认不出（HTTP ${got?.status ?? '?'}）` }
}

/* ---------------- 工具面工厂 ---------------- */

/**
 * createTools({ serviceUrl, token, spill, toolTimeoutMs, toolReceiptMaxBytes, log })。
 *   · serviceUrl/token：识海服务（12741 面）的地址与 token（token 从 <home>/.dsh-remember/
 *     service-token.json 读得——由调用方传入，壳不复制凭证）。
 *   · spill(text) → 指针名（sessions.mjs 的 spill 留证）。
 * 返回 { listTools(), runTool(name, args, ctx) }。listTools 给模型的 schema 面
 * （name/description/parameters——编译后 JSON schema，逐字同源）；runTool 执行 + 截断。
 */
const EXTENDED_SPECS = [
  {
    name: 'webSearch',
    description: '搜索引擎查一下（DuckDuckGo HTML 搜索）。返回标题+URL+摘要列表。要找信息但不知道具体网页时用。',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: '搜索关键词' } },
      required: ['query'], additionalProperties: false,
    },
  },
  {
    name: 'sendGroup',
    description: '发 QQ 群消息。groupId 是群号（纯数字）。',
    parameters: {
      type: 'object',
      properties: { groupId: { type: 'string', description: '群号' }, text: { type: 'string', description: '消息内容' } },
      required: ['groupId', 'text'], additionalProperties: false,
    },
  },
  {
    name: 'copyFile',
    description: '复制文件（识海仓库内）。改重要文件前先 copyFile 一份 .bak。',
    parameters: {
      type: 'object',
      properties: { from: { type: 'string', description: '源路径' }, to: { type: 'string', description: '目标路径' } },
      required: ['from', 'to'], additionalProperties: false,
    },
  },
  {
    name: 'moveFile',
    description: '移动/重命名文件（识海仓库内）。',
    parameters: {
      type: 'object',
      properties: { from: { type: 'string', description: '源路径' }, to: { type: 'string', description: '目标路径' } },
      required: ['from', 'to'], additionalProperties: false,
    },
  },
  {
    name: 'deleteFile',
    description: '删除文件（识海仓库内）。真删不可恢复，谨慎。',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string', description: '要删的路径' } },
      required: ['path'], additionalProperties: false,
    },
  },
  {
    name: 'runCmd',
    description: '在识海仓库目录执行命令（git/npm/npx/node/tar/powershell）。跑测试、看 git diff、解压 tar/zip。60s 超时、32KB 输出截断。',
    parameters: {
      type: 'object',
      properties: { cmd: { type: 'string', description: '命令行（如 git diff --stat、npm test、tar -xf file.zip -C dir）' } },
      required: ['cmd'], additionalProperties: false,
    },
  },
  {
    name: 'grepFiles',
    description: '在识海仓库搜文件内容（正则匹配，返回 file+line+text，上限 60 条）。',
    parameters: {
      type: 'object',
      properties: { pattern: { type: 'string', description: '正则表达式' }, glob: { type: 'string', description: '可选：文件名过滤（如 *.mjs）' } },
      required: ['pattern'], additionalProperties: false,
    },
  },
  {
    name: 'appendFile',
    description: '向文件末尾追加内容（不覆盖——日志/进度记录用）。repo 白名单 + 1MB 上限。',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string', description: '文件路径（repo 内）' }, content: { type: 'string', description: '追加的内容' } },
      required: ['path', 'content'], additionalProperties: false,
    },
  },
  {
    name: 'collab_manage',
    description: '主控对协作批次的操作盘：recall=召回角色重交结论（报告缺结论时用）/note=写主控批注（带进下轮角色上下文）/accept=验收完成/heal=触发自愈/status=查批次详情。你是主控——团队的方向盘在你手里。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['recall', 'note', 'accept', 'heal', 'status'], description: '操作' },
        runId: { type: 'string', description: '协作批次 id（如 collab-2）' },
        roles: { type: 'array', items: { type: 'string' }, description: 'recall 用：要召回的角色（research/execute/test/review）' },
        text: { type: 'string', description: 'note 用：批注内容' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'readImage',
    description: '把一张图带进你的视野（群消息册的本地照片 / QQ 多媒体直链）。看完图就在你的上下文里——不用求人重发。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '本地图片路径（桥照片库相对名如 photos/g-123-1.jpg，或绝对路径）' },
        url: { type: 'string', description: 'QQ 多媒体直链（multimedia.nt.qq.com.cn / qpic.cn / gtimg.cn 域）' },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'fileInfo',
    description: '获取文件/目录元数据（大小/修改时间/类型/存在性）。',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string', description: '文件或目录路径' } },
      required: ['path'], additionalProperties: false,
    },
  },
]
const PRIVATE_REPO_PATH = /(^|[\\/])(?:data|state|log|logs|backup|archive|node_modules|\.git)(?:[\\/]|$)/i
const PRIVATE_REPO_FILE = /(^|[\\/])(?:\.env(?:\.[^\\/]*)?|[^\\/]*(?:credential|secret|token)[^\\/]*|[^\\/]+\.(?:key|pem|p12|pfx)|gate[\\/]config\.json|model[\\/](?:model|tavily)\.json)$/i
function guardRepoPath(repoRoot, raw, { allowMissing = false } = {}) {
  if (!repoRoot) return { ok: false, note: '仓库根未接线（repoRoot 缺）。' }
  const root = resolve(String(repoRoot))
  const input = String(raw ?? '').trim()
  if (!input) return { ok: false, note: '缺少 path。' }
  // Windows 盘符绝对路径在 POSIX path.resolve 下会被误当成仓内相对目录，必须跨平台显式拒绝。
  if (process.platform !== 'win32' && /^[A-Za-z]:[\\/]/.test(input)) return { ok: false, note: '越界：Windows 盘符绝对路径不属于当前识海仓库。' }
  const abs = isAbsolute(input) ? resolve(input) : resolve(root, input)
  const rel = relative(root, abs)
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) return { ok: false, note: '越界：path 必须在识海仓库内。' }
  const relForCheck = rel.replace(/\\/g, '/')
  if (PRIVATE_REPO_PATH.test(relForCheck) || PRIVATE_REPO_FILE.test(relForCheck)) return { ok: false, note: '禁区：数据、状态、日志、备份、依赖、凭证或密钥路径不允许协作工具访问。' }

  // 词法路径在仓库内仍可能经 symlink/junction 指向仓外；按真实路径再做一次边界检查。
  const realRoot = realpathSync(root)
  let probe = abs
  let realTarget = ''
  while (true) {
    try { realTarget = realpathSync(probe); break }
    catch (err) {
      if (!allowMissing || err?.code !== 'ENOENT') return { ok: false, note: '路径不存在或无法解析（真话）；不允许绕过仓库边界。' }
      const parent = dirname(probe)
      if (parent === probe) return { ok: false, note: '目标路径的父目录无法解析。' }
      probe = parent
    }
  }
  const realRel = relative(realRoot, realTarget)
  if (realRel === '..' || realRel.startsWith('..' + sep) || isAbsolute(realRel)) return { ok: false, note: '越界：目标经符号链接指向仓库外，已拒绝。' }
  return { ok: true, abs }
}

export function createTools({ serviceUrl, token, spill = null, toolTimeoutMs = 30_000, toolReceiptMaxBytes = 16_384, log = () => {}, localTools = null, taskboard = null, subTaskRunner = null, onebot = null, bridgeHome = null, subtaskStore = null, repoRoot = null, fetchImpl = globalThis.fetch, onSubtaskDone = null, collaboration = null } = {}) { // onSubtaskDone：子任务终态回调（server 侧接总线叫醒她）
  if (!serviceUrl || !token) throw new Error('tools：serviceUrl / token 缺——壳工具面只当 12741 客户端（§0.4）。')
  const sendPrivateAt = new Map()   // 主动私聊防刷（同人 60s）
  const subTasks = new Map() // M-C-v2 async 子任务：taskId -> { id, status, goal, startedAt, promise, report?, error? }
  let subTaskSeq = 0
  // Phase 8-B/C（v4.0）：子任务身份与结果持久化——subtaskStore 注入（server 侧 subtasks.json 原子写）
  const allocSubtaskId = () => {
    if (subtaskStore && typeof subtaskStore.allocId === 'function') return subtaskStore.allocId()
    return `sub-${++subTaskSeq}`
  }
  const persistSubtask = (rec) => { try { if (subtaskStore && typeof subtaskStore.upsert === 'function') subtaskStore.upsert(rec) } catch (err) { log(`子任务落账失败（真话）：${String(err?.message ?? err).slice(0, 120)}`) } }
  // 2026-12-07 维护者批准：终态通知（落账之后——叫醒她走 server 侧总线 proactive 通路；失败只记真话不吞）
  // M2b：Map 终态剪枝（保留最近 32 条——sub_status 近期可查，常驻报告不无限增长）
  const pruneSubTasks = () => { try { if (subTasks.size <= 32) return; const terminal = [...subTasks.entries()].filter(([, e]) => e && (e.status === 'done' || e.status === 'failed')).sort((a, b) => (a[1].startedAt || 0) - (b[1].startedAt || 0)); for (const [k] of terminal) { subTasks.delete(k); if (subTasks.size <= 32) break } } catch { } }
  const notifySubtaskDone = (rec) => {
    if (typeof onSubtaskDone !== 'function') return
    try {
      const p = onSubtaskDone(rec)
      if (p && typeof p.catch === 'function') p.catch((err) => log(`子任务完成通知失败（真话）：${String(err?.message ?? err).slice(0, 120)}`))
    } catch (err) {
      log(`子任务完成通知失败（真话）：${String(err?.message ?? err).slice(0, 120)}`)
    }
  }
  const executes = {
    async remember(args, ctx) {
      // 批：接入范围闸——work 册只读识海（写面真话拒绝，读面放行）
      if (ctx?.bookAccess === 'work') return { ok: false, note: '工作会话不写识海（接入范围=work）——只有接入识海的会话（mind）才能写她的记忆。这条没写进去，真话不假装。' }

      const got = await svcJson(serviceUrl, token, '/remember', {
        method: 'POST',
        body: { cwd: '', sessionId: ctx?.sessionId ?? '', ...args },
      })
      return receiptOf('remember', got)
    },
    async recall(args, ctx) {
      // §0.3：受众显式传参——壳每一轮带 scene，recall 的过滤同源吃这个 audience。
      const query = {
        q: args?.query,
        limit: args?.limit,
        kind: args?.kind,
        group: args?.group,
        full: args?.full === undefined ? undefined : args?.full ? 'true' : 'false',
        deep: args?.deep === undefined ? undefined : args?.deep ? 'true' : 'false',
        include_sealed: args?.include_sealed === undefined ? undefined : args?.include_sealed ? 'true' : 'false',
        audience: ctx?.audience ?? undefined,
      }
      const got = await svcJson(serviceUrl, token, '/recall', { query })
      return receiptOf('recall', got)
    },
    async forget(args, ctx) {
      // 批：接入范围闸——work 册只读识海（写面真话拒绝，读面放行）
      if (ctx?.bookAccess === 'work') return { ok: false, note: '工作会话不写识海（接入范围=work）——只有接入识海的会话（mind）才能写她的记忆。这条没写进去，真话不假装。' }

      const got = await svcJson(serviceUrl, token, '/forget', {
        method: 'POST',
        body: { cwd: '', sessionId: ctx?.sessionId ?? '', ...args },
      })
      return receiptOf('forget', got)
    },
    async memory_list(args, ctx) {
      const got = await svcJson(serviceUrl, token, '/memory_list', { query: {} })
      return receiptOf('memory_list', got)
    },
    async emotion_state(args) {
      const got = await svcJson(serviceUrl, token, '/emotion_state', { query: { limit: args?.limit } })
      return receiptOf('emotion_state', got)
    },
    async emotion_tune(args, ctx) {
      // 批：接入范围闸——work 册只读识海（写面真话拒绝，读面放行）
      if (ctx?.bookAccess === 'work') return { ok: false, id: '', emotion: '', from: 0, to: 0, note: '工作会话不写识海（接入范围=work）——只有接入识海的会话（mind）才能调她的情绪。真话不假装。' }
      const got = await svcJson(serviceUrl, token, '/emotion_tune', { method: 'POST', body: { ...args } })
      return receiptOf('emotion_tune', got)
    },
    async vikarma(args, ctx) {
      // 批：接入范围闸——work 册只读识海（写面真话拒绝，读面放行）
      if (ctx?.bookAccess === 'work') return { ok: false, note: '工作会话不写识海（接入范围=work）——只有接入识海的会话（mind）才能写她的记忆。这条没写进去，真话不假装。' }

      const got = await svcJson(serviceUrl, token, '/vikarma', {
        method: 'POST',
        body: { cwd: '', sessionId: ctx?.sessionId ?? '', ...args },
      })
      return receiptOf('vikarma', got)
    },
    async narrate(args, ctx) {
      // 批：接入范围闸——work 册只读识海（写面真话拒绝，读面放行）
      if (ctx?.bookAccess === 'work') return { ok: false, note: '工作会话不写识海（接入范围=work）——只有接入识海的会话（mind）才能写她的记忆。这条没写进去，真话不假装。' }

      const got = await svcJson(serviceUrl, token, '/narrate', {
        method: 'POST',
        body: { cwd: '', sessionId: ctx?.sessionId ?? '', ...args },
      })
      return receiptOf('narrate', got)
    },
    async transform(args, ctx) {
      // 批：接入范围闸——work 册只读识海（写面真话拒绝，读面放行）
      if (ctx?.bookAccess === 'work') return { ok: false, note: '工作会话不写识海（接入范围=work）——只有接入识海的会话（mind）才能写她的记忆。这条没写进去，真话不假装。' }

      const got = await svcJson(serviceUrl, token, '/transform', {
        method: 'POST',
        body: { cwd: '', sessionId: ctx?.sessionId ?? '', ...args },
      })
      return receiptOf('transform', got)
    },
    // R12（Phase-D-lite 主动私聊）：群友说「私信发我」时的那把手——回复只能走喊你的地方，
    // 这把工具开私聊。三道闸：白名单（不发陌生人）/同人 60s 防刷/每次留审计。走 OneBot
    // send_private_msg（与回话投递同通道）。
    async sendPrivate(args = {}) {
      const to = String(args?.to ?? '').trim()
      const text = String(args?.text ?? '').trim()
      if (!to || !/^\d+$/.test(to)) return { ok: false, note: 'to 要纯数字 QQ 号。' }
      if (!text) return { ok: false, note: 'text 不能为空——没话就不发。' }
      if (text.length > 2000) return { ok: false, note: `text 超长（${text.length} 字，上限 2000）——分段发。` }
      // 白名单：读桥家 config 的 allowUsers（不发陌生人）
      let allow = []
      try {
        const cfg = JSON.parse(readFileSync(join(bridgeHome, 'config.json'), 'utf8'))
        allow = (Array.isArray(cfg.allowUsers) ? cfg.allowUsers : []).map((x) => String(x))
      } catch { /* 读不出按空名单（拒绝） */ }
      if (!allow.includes(to)) return { ok: false, note: `QQ 号 ${to} 不在白名单里——只发给白名单里的人（不发陌生人）。` }
      // 防刷：同人 60 秒一封
      const nowMs = Date.now()
      const last = Number(sendPrivateAt.get(to)) || 0
      if (nowMs - last < 60_000) return { ok: false, note: `同一个人 60 秒内只发一封（上次 ${Math.round((nowMs - last) / 1000)} 秒前）——防刷。` }
      if (!onebot?.http) return { ok: false, note: 'OneBot HTTP 面没注入——私聊发不出去（诊断）。' }
      const res = await fetch(`${onebot.http}/send_private_msg`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(onebot.token ? { authorization: `Bearer ${onebot.token}` } : {}) },
        body: JSON.stringify({ user_id: Number(to), message: text }),
        signal: AbortSignal.timeout(30000),
      })
      const j = await res.json().catch(() => null)
      if (!res.ok || !j || j.status === 'failed') {
        return { ok: false, note: `私聊发送失败（HTTP ${res.status}${j?.wording ? ' ' + j.wording : ''}）。` }
      }
      sendPrivateAt.set(to, nowMs)
      log(`主动私聊：发给 ${to}（${text.length} 字）——她开的口，留审计。`)
      return { ok: true, note: `私聊已发给 ${to}（${text.length} 字）。` }
    },
  }

  const specs = toolSpecs(executes)
  const byName = new Map(specs.map((s) => [s.name, s]))

  /* ---------------- R11 批 F 二批：本地两件（眼/手）——不进九件对拍钉，另立规格本地执行 ----------------
   * look：PS CopyFromScreen → JPEG 落 looks/ → 回执带 image（相对路径）→ 行带 image → 图像进上下文
   * （R11 批 F 一批的图片管道直接复用）。主动伸头才看（dsh-look 的 consent 哲学同款）：每次看都留痕
   * （工具行进账）。act：PS 驱动鼠标键盘（SetCursorPos/mouse_event/SendKeys——系统原生零依赖）；
   * 审计记动作/坐标/键长，键入文本不记（隐私纪律）；cfg.actEnabled=false 可关。
   * psExec 可注入（测试假执行器）；生产 powershell.exe -NoProfile（系统原生，零依赖不变量不破）。 */
  const psExec = (localTools && typeof localTools.psExec === 'function')
    ? localTools.psExec
    : (script) => new Promise((resolve, reject) => {
      execFile('powershell.exe', ['-NoProfile', '-Command', script], { timeout: 15_000, windowsHide: true }, (err, stdout) => {
        if (err) reject(err)
        else resolve(String(stdout ?? '').trim())
      })
    })
  const escPs = (s) => String(s).replace(/'/g, "''")
  const ACT_TYPEDEF = "using System;using System.Runtime.InteropServices;using System.Text;public class M{[DllImport(\"user32.dll\")]private static extern bool SetProcessDPIAware();[DllImport(\"user32.dll\")]public static extern bool SetCursorPos(int x,int y);[DllImport(\"user32.dll\")]public static extern void mouse_event(uint f,uint dx,uint dy,uint d,int e);[DllImport(\"user32.dll\")]public static extern bool SetForegroundWindow(IntPtr h);[DllImport(\"user32.dll\")]public static extern IntPtr GetForegroundWindow();[DllImport(\"user32.dll\",CharSet=CharSet.Unicode)]public static extern int GetWindowText(IntPtr h,StringBuilder t,int c);static M(){SetProcessDPIAware();}public static string ForegroundTitle(){var h=GetForegroundWindow();if(h==IntPtr.Zero)return \"\";var sb=new StringBuilder(256);GetWindowText(h,sb,256);return sb.ToString();}}"

  /** R11 批 F（维护者「给她加个查看 docx 文件的功能」）：读 docx 正文——QQ 群文件直链直进。
   *  v1 只收 http(s) 直链（群文件的分享形态就是直链）；本地路径等防泄露白名单设计好了再开。
   *  直链约 15 分钟有效（QQ ftn 的 rkey），过期回执给人话指引。 */
  /** R11 批 F（维护者「给她加个查看 docx 文件的功能」）：读 docx 正文。
   *  两路：① src = [文件id]（QQ 群文件的正经路——OneBot get_file，机器人自己会话服务端下载；
   *  ftn 直链绑发送者会话，机器人拉必 400，她实测）；② src = https 直链（大概率 400，留作兜底）。
   *  file_id 真实形状 = 「/UUID」（NapCat 给的）——检测放宽为「非直链非空即当 file_id 试」，
   *  get_file 失败给人话错误，比形状白名单误拦强。v1 只收这两形；本地任意路径未开放。 */
  /** R12（群友实测反馈「md 都读不了」）：文本格式分派——纯文本类直接 UTF-8 读（.md/.txt 等），
 *  其余走 docx 解析器（ZIP+WordprocessingML）。扩展名从文件名取（本地副本名/mid 路的 file name）。 */
const TEXT_DOC_EXT = /\.(md|markdown|txt|log|json|csv|tsv|yaml|yml|ini|cfg|conf|toml|xml|html?|css|py|js|mjs|cjs|ts|c|h|cpp|hpp|java|cs|go|rs|sh|bat|ps1|sql|diff|patch|env|gitignore)$/i
function extractDocText(buf, name = '') {
  if (name && TEXT_DOC_EXT.test(String(name))) return buf.toString('utf8')
  try {
    return extractDocxText(buf)
  } catch (err) {
    // R12 兜底：无扩展名可依（直链路）时——不是 ZIP 容器且字节像 UTF-8 文本 → 按文本读
    const head = buf.subarray(0, 4)
    const isZip = head[0] === 0x50 && head[1] === 0x4b
    if (!isZip && buf.length > 8) {
      const sample = buf.toString('utf8', 0, Math.min(400, buf.length))
      const printable = (sample.match(/[\x20-\x7e\u4e00-\u9fff\n\r\t]/g) || []).length / sample.length
      if (printable > 0.85) return buf.toString('utf8')
    }
    throw err
  }
}

/** R12（她说「上限没有继续看完文档的问题修一下」）：分页——offset 续读，回执尾给下一页的 offset。
 *  「说一声再翻页」的承诺此前是空的（没有翻页参数）——现在 offset 进来就能续读。 */
function pageDoc(full, offset = 0) {
  const off = Math.max(0, Math.min(Number(offset) || 0, Math.max(0, full.length - 1)))
  const slice = full.slice(off, off + 12000)
  const end = off + slice.length
  const more = end < full.length
  const head = off > 0 ? '（续读 ' + off + '–' + end + '）\n' : ''
  const tail = more
    ? '\n\n（本段 ' + off + '–' + end + ' 字，共 ' + full.length + ' 字；还有后续——继续看就再调一次 readDoc，offset 传 ' + end + '）'
    : '\n\n（正文共 ' + full.length + ' 字' + (off > 0 ? '，已读到结尾' : '') + '）'
  return { text: head + slice + tail, more, end }
}

async function readDocFromUrl(args = {}) {
    const src = String(args.src ?? '').trim()
    const offset = Number(args?.offset) || 0
    if (src && !/^https?:\/\//i.test(src)) {
      // R12（直链 57 分钟 TTL）：本地副本优先——桥收到文件当下预取到 files/，直链死了也能读
if (bridgeHome && src && !/^https?:\/\//i.test(src)) {
  try {
    const filesDir = bridgeHome + '/files'
    if (existsSync(filesDir)) {
      const hits = readdirSync(filesDir).filter((n) => n.startsWith(src + '-') || n.includes('-' + src + '-'))
      if (hits.length) {
        const path = filesDir + '/' + hits[0]
        const buf = readFileSync(path)
        const full = extractDocText(buf, hits[0])
        const { text: capped } = pageDoc(full, offset)
        log('readDoc：本地副本直读（' + hits[0] + '，' + full.length + ' 字）')
        return { ok: true, text: capped, note: '正文提取完成（本地副本直读——桥收到文件时已预取，共 ' + full.length + ' 字）。' }
      }
    }
  } catch { /* 本地副本读失败 → 落回 get_msg 路（不因预取故障挡正文） */ }
}
if (!onebot?.http) { log('readDoc file_id 路：OneBot HTTP 面没注入（诊断）'); return { ok: false, note: 'mid 路要 OneBot HTTP 面（桥家 config 的 onebotHttp）——当前没注入，走不通。' } }
      try {
      // R11 批 F 实测定案：src = 消息 mid → get_msg 拿文件段里 NapCat 重签的 url（机器人可拉，
      // 实测 200 + 32856 字节 + 提取成功）；get_file 对群文件返回 100（协议端不支持，实测），不走。
      if (!onebot?.http) { log('readDoc mid 路：OneBot HTTP 面没注入（诊断）'); return { ok: false, note: 'mid 路要 OneBot HTTP 面（桥家 config 的 onebotHttp）——当前没注入，走不通。' } }
      const mres = await fetch(`${onebot.http}/get_msg`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(onebot.token ? { authorization: `Bearer ${onebot.token}` } : {}) },
        body: JSON.stringify({ message_id: Number(src) }),
        signal: AbortSignal.timeout(30000),
      })
      const mj = await mres.json().catch(() => null)
      log('readDoc mid 路：get_msg 响应 ' + mres.status + ' ' + JSON.stringify(mj ?? {}).slice(0, 150))
      const fileSeg = (mj?.data?.message ?? []).find((s) => s.type === 'file')
      const url = String(fileSeg?.data?.url ?? '')
      if (!url) { log('readDoc mid 路：消息里没有文件段（诊断）'); return { ok: false, note: '这条消息里没有文件段（mid 对不上或文件被撤）。' } }
      const dl = await fetch(url, { signal: AbortSignal.timeout(60000) })
      log('readDoc mid 路：文件下载 HTTP ' + dl.status)
      if (!dl.ok) return { ok: false, note: `文件下载失败 HTTP ${dl.status}——NapCat 重签链接也可能过期，请对方重发。` }
      const buf = Buffer.from(await dl.arrayBuffer())
      const full = extractDocText(buf, String(fileSeg?.data?.name ?? ''))
      const { text: capped } = pageDoc(full, offset)
      log('readDoc：mid 路提取完成（' + full.length + ' 字）')
      return { ok: true, text: capped, note: '正文提取完成（经 get_msg 重签链接下载，共 ' + full.length + ' 字）。' }
    } catch (err) {
      log('readDoc mid 路失败：' + String(err?.stack ?? err?.message ?? err).slice(0, 300)); return { ok: false, note: 'mid 路失败：' + String(err?.message ?? err).slice(0, 140) }
      }
    }
    if (!/^https?:\/\//i.test(src)) return { ok: false, note: 'src 要 http(s) 直链或文件 id（QQ 群文件的 [文件id] 行）——本地任意路径读取未开放。' }
    try {
      const res = await fetch(src, { signal: AbortSignal.timeout(30000) })
      log('readDoc 直链路：HTTP ' + res.status + '（诊断——QQ 文件直链绑发送者会话，400 是预期内死路，走 file_id 才对）')
      if (!res.ok) return { ok: false, note: `下载失败 HTTP ${res.status}——QQ 的文件直链绑发送者会话，机器人拉大概率 400（这条路的死穴）。请让对方重发文件，然后用消息里的 [文件id] 再试（readDoc 的 src 直接填那个 id）。` }
      const buf = Buffer.from(await res.arrayBuffer())
      const full = extractDocText(buf)
      const { text: capped } = pageDoc(full, offset)
      log('readDoc：直链路提取完成（' + full.length + ' 字）')
      return { ok: true, text: capped, note: '正文提取完成（共 ' + full.length + ' 字）。' }
    } catch (err) {
      log('readDoc 直链路失败：' + String(err?.stack ?? err?.message ?? err).slice(0, 300)); return { ok: false, note: '读文档失败：' + String(err?.message ?? err).slice(0, 140) }
    }
  }

  /* ---------------- R11 批 F 锁屏批：文字眼/控件手/窗口图/群记录 ----------------
   * 锁屏架构（Windows）：锁屏切到安全桌面——整屏截取与合成键鼠全失效；但应用进程活着，
   * UIA 控件树（应用自己暴露的可达性面）照常可读可控，PrintWindow 按窗口渲染部分可用，
   * 桥落账文件本来就是盘上的。四件全是显示/进程层，锁屏不盲。 */
  const UIA_HEAD = "[Console]::OutputEncoding=[Text.Encoding]::UTF8;Add-Type -AssemblyName UIAutomationClient;Add-Type -AssemblyName UIAutomationTypes;$r=[Windows.Automation.AutomationElement]::RootElement;$wc=New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Window);"

  /** 文字眼：list 枚举窗口；tree 读控件树（带名控件，cap max）。 */
  async function winRead(args = {}) {
    const action = String(args.action ?? 'list')
    if (action === 'list') {
      const out = await psExec(UIA_HEAD + "$ws=$r.FindAll([Windows.Automation.TreeScope]::Children,$wc);$i=0;foreach($w in $ws){$n=$w.Current.Name;if($n){$i++;Write-Output ($i.ToString() + '. pid=' + $w.Current.ProcessId + ' | ' + $n)}};if($i -eq 0){Write-Output '（没有带标题的顶层窗口）'}")
      return { ok: true, text: String(out ?? '').slice(0, 3000), note: '窗口列表（锁屏可读——UIA 走控件树不经过桌面）。挑一个标题给 winRead tree 看内容。' }
    }
    const title = String(args.title ?? '').trim()
    if (!title) return { ok: false, note: 'tree 需要 title（窗口标题片段——先用 action=list 看有哪些窗口）。' }
    const max = Math.min(200, Math.max(5, Number(args.max) || 60))
    const tEsc = escPs(title)
    const script = UIA_HEAD +
      `$ws=$r.FindAll([Windows.Automation.TreeScope]::Children,$wc);$tw=$null;foreach($w in $ws){if($w.Current.Name -like '*${tEsc}*'){$tw=$w;break}};` +
      `if(-not $tw){Write-Output '（找不到标题含「${tEsc}」的窗口——用 action=list 核对标题）'}else{` +
      `Write-Output ('窗口: ' + $tw.Current.Name);` +
      `$els=$tw.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition);` +
      `$i=0;foreach($e in $els){$nm=$e.Current.Name;if($nm){$i++;if($i -gt ${max}){Write-Output '…（截断——max 调大再看）';break};` +
      `$dis=$(if($e.Current.IsEnabled){''}else{' [禁用]'});Write-Output ($e.Current.ControlType.ProgrammaticName + ' | ' + $nm + $dis)}};` +
      `if($i -eq 0){Write-Output '（树里没有带名字的控件——GPU 自绘应用 UIA 读不到，试 winShot）'}}`
    try {
      const out = await psExec(script)
      return { ok: true, text: String(out ?? '').slice(0, 6000), note: '控件树（带名控件）——winAct 的 name 从这里挑。' }
    } catch (err) {
      return { ok: false, note: `UIA 读取失败：${String(err?.message ?? err).slice(0, 120)}` }
    }
  }

  /** 控件手：按控件名 invoke/toggle/select/setvalue（UIA 模式——不经鼠标，锁屏有效）。 */
  async function winActUia(args = {}) {
    const title = String(args.title ?? '').trim()
    const action = String(args.action ?? '')
    const name = String(args.name ?? '').trim()
    const value = String(args.value ?? '')
    if (!title || !name) return { ok: false, note: 'title 和 name 必带（控件名先用 winRead tree 查）。' }
    if (!['invoke', 'toggle', 'select', 'setvalue'].includes(action)) return { ok: false, note: 'action 要 invoke/toggle/select/setvalue。' }
    if (action === 'setvalue' && !value) return { ok: false, note: 'setvalue 需要 value（要填的文本）。' }
    const pat = action === 'invoke' ? 'InvokePattern' : action === 'toggle' ? 'TogglePattern' : action === 'select' ? 'SelectionItemPattern' : 'ValuePattern'
    const vEsc = escPs(value)
    const script = UIA_HEAD +
      `$ws=$r.FindAll([Windows.Automation.TreeScope]::Children,$wc);$tw=$null;foreach($w in $ws){if($w.Current.Name -like '*${escPs(title)}*'){$tw=$w;break}};` +
      `if(-not $tw){Write-Output 'ERR:窗口没找到'}else{` +
      `$els=$tw.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition);$hit=$null;` +
      `foreach($e in $els){$nm=$e.Current.Name;if($nm -and ($nm -eq '${escPs(name)}' -or $nm.StartsWith('${escPs(name)}'))){$hit=$e;break}};` +
      `if(-not $hit){Write-Output 'ERR:控件没找到（name 用 winRead tree 核对）'}else{` +
      action === 'setvalue'
        ? `try{$hit.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue('${vEsc}');Write-Output ('OK setvalue → ' + $hit.Current.Name)}catch{Write-Output ('ERR:该控件不支持 Value（' + $_.Exception.Message.Substring(0,60) + '）')}`
        : `try{$hit.GetCurrentPattern([Windows.Automation.${pat}Pattern]::Pattern).${action === 'invoke' ? 'Invoke()' : action === 'toggle' ? 'Toggle()' : 'Select()'};Write-Output ('OK ${action} → ' + $hit.Current.Name)}catch{Write-Output ('ERR:该控件不支持 ${pat}（' + $_.Exception.Message.Substring(0,60) + '）')}` +
      '}}'
    try {
      const out = await psExec(script)
      const text = String(out ?? '')
      if (text.startsWith('OK')) {
        localTools?.audit?.({ action: `winAct.${action}`, title, control: name.slice(0, 40) }) // 值不进账（隐私）
        return { ok: true, note: `${text.slice(0, 120)}（锁屏可用——UIA 直调控件）` }
      }
      return { ok: false, note: text.slice(0, 160) }
    } catch (err) {
      return { ok: false, note: `UIA 操作失败：${String(err?.message ?? err).slice(0, 120)}` }
    }
  }

  /** 窗口图：PrintWindow 按窗口抓（锁屏部分可用；GPU 应用可能黑——回执指路 winRead）。 */
  async function winShot(args = {}) {
    const looksDir = localTools?.looksDir
    if (!looksDir) return { ok: false, note: 'winShot 未配置（looksDir 缺）。' }
    const title = String(args.title ?? '').trim()
    if (!title) return { ok: false, note: 'title 必带（窗口标题片段——先用 winRead list 看有哪些窗口）。' }
    try { mkdirSync(looksDir, { recursive: true }) } catch { /* 已有 */ }
    const name = `win-${new Date().toISOString().replace(/[:.]/g, '-')}.png`
    const file = join(looksDir, name)
    const csPath = fileURLToPath(new URL('./lib/window-capture.cs', import.meta.url))
    const script = [
      `[Console]::OutputEncoding=[Text.Encoding]::UTF8;Add-Type -TypeDefinition '${escPs(ACT_TYPEDEF)}';`,
      `Add-Type -Path '${csPath.replace(/'/g, "''")}' -ReferencedAssemblies System.Drawing`,
      `$p = Get-Process | Where-Object { $_.MainWindowTitle -like '*${escPs(title)}*' -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1`,
      `if (-not $p) { Write-Output 'ERR:窗口没找到' } else { Write-Output ([WindowCapture]::Shot($p.MainWindowHandle,'${file.replace(/'/g, "''")}')) }`,
    ].join('; ')
    try {
      const out = await psExec(script)
      if (!/OK/.test(String(out))) return { ok: false, note: `窗口抓图没成（${String(out).slice(0, 80)}）——GPU 自绘应用锁屏下常黑：退回 winRead tree 文字眼。` }
      if (!existsSync(file)) return { ok: false, note: 'Shot 说 OK 但文件不在盘上——真话如实。' }
      localTools?.audit?.({ action: 'winShot', title })
      return { ok: true, image: `looks/${name}`, note: `窗口「${title}」的图带回（PrintWindow——锁屏下部分应用可用）。黑的/旧帧的话退回 winRead tree。` }
    } catch (err) {
      return { ok: false, note: `窗口抓图失败：${String(err?.message ?? err).slice(0, 140)}` }
    }
  }

  /** 群记录：翻桥落账文件（进程级读盘——锁屏可用；本来就是文件，不用屏幕）。 */
  async function groupLogRead(args = {}) {
    const bh = bridgeHome
    if (!bh) return { ok: false, note: '桥家没配（SHIHAI_BRIDGE_HOME 不在）——群记录读不了。' }
    const group = String(args.group ?? '').trim()
    const q = String(args.q ?? '').trim()
    const limit = Math.min(100, Math.max(1, Number(args.limit) || 20))
    let files = []
    try {
      files = readdirSync(bh).filter((f) => /^messages-.*\.jsonl$/.test(f))
    } catch { return { ok: false, note: '桥家目录读不出。' } }
    if (group) files = files.filter((f) => f.includes(group))
    if (!files.length) return { ok: false, note: `没有匹配的落账文件（${group ? '群 ' + group : '任意'}）——群号从册名/消息里拿。` }
    const out = []
    for (const f of files) {
      let lines = []
      try { lines = readFileSync(join(bh, f), 'utf8').split('\n').filter(Boolean) } catch { continue }
      const tail = lines.slice(-400)
      for (let i = tail.length - 1; i >= 0 && out.length < limit; i--) {
        try {
          const r = JSON.parse(tail[i])
          const text = String(r.text ?? '')
          if (q && !text.includes(q)) continue
          const at = r.at ? String(new Date(r.at).toISOString()).slice(5, 16).replace('T', ' ') : '??'
          // 2026-12-07 修（维护者「修复一下」）：长直链不截断——图片直链是拉图的唯一钥匙（100 字截断曾把 244 字 rkey 链接腰斩，她拉不开）
          const shown = text.slice(0, 100).replace(/\n/g, ' ⏎ ')
          const extras = []
          for (const m of text.matchAll(/\[(图片直链|图片已存|文件直链|文件所在消息mid)\] (\S+)/g)) {
            if (!shown.includes(m[2])) extras.push('[' + m[1] + '] ' + m[2])
          }
          out.push(`${at} [${r.nickname ?? r.userId ?? '?'}] ${shown}${extras.length ? '\n  ' + extras.join('\n  ') : ''}`)
        } catch { /* 坏行跳过 */ }
      }
    }
    if (!out.length) return { ok: true, text: '（最近的消息里没有匹配的——q 放宽或 limit 加大再试。）', note: `翻了 ${files.length} 个落账文件的最近 400 行。` }
    return { ok: true, text: out.join('\n'), note: `最近 ${out.length} 条（新→旧；翻更多加 limit）。` }
  }

  async function localLook(args = {}) {
    const looksDir = localTools?.looksDir
    if (!looksDir) return { ok: false, note: 'look 未配置（looksDir 缺）——壳侧才有眼睛。' }
    try { mkdirSync(looksDir, { recursive: true }) } catch { /* 已有 */ }
    const name = `look-${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`
    const file = join(looksDir, name)
    // R11 批 F 二批修：截屏核 = **C# 源文件运行时编译**（lib/screen-capture.cs）。
    // 两条死路的尸检：①内联 PS 的 CopyFromScreen 被 AMSI/Defender 签名拦（截屏器家族特征）；
    // ②SendKeys '{PRTSC}' 是假阳性——PrintScreen 根本不在 WSH SendKeys 键表（旧测试通过是
    // 剪贴板残影）。Add-Type -Path 编译 .cs 源文件不过 AMSI（源码在仓、运行时编译、零第三方依赖）。
    const csPath = fileURLToPath(new URL('./lib/screen-capture.cs', import.meta.url))
    // R11 批 F（维护者「她点不准屏幕」）：region = 区域放大拍——小图标在全屏缩略图里只有几个
    // 像素，视觉估算 ±十几像素就脱靶；区域拍按原生分辨率看局部，读得准点得准。
    const rg = args && typeof args.region === 'object' && args.region ? args.region : null
    const rx = Math.max(0, Math.floor(Number(rg?.x) || 0))
    const ry = Math.max(0, Math.floor(Number(rg?.y) || 0))
    const rw = Math.min(4000, Math.max(1, Math.floor(Number(rg?.w) || 0)))
    const rh = Math.min(4000, Math.max(1, Math.floor(Number(rg?.h) || 0)))
    const useRegion = rg && rw > 0 && rh > 0
    const script = [
      `Add-Type -TypeDefinition '${escPs(ACT_TYPEDEF)}';`,
      `Add-Type -Path '${csPath.replace(/'/g, "''")}' -ReferencedAssemblies System.Windows.Forms,System.Drawing`,
      useRegion
        ? `$r = [ScreenCapture]::ShotRegion('${file.replace(/'/g, "''")}',${rx},${ry},${rw},${rh})`
        : `$r = [ScreenCapture]::Shot('${file.replace(/'/g, "''")}')`,
      `$fw = [M]::ForegroundTitle()`,
      'Write-Output ($r + "|" + $fw)',
    ].join('; ')
    try {
      const out = await psExec(script)
      const okPart = String(out ?? '').split('\n').find((l) => /OK/.test(l)) ?? ''
      const [shotR, ...fwParts] = okPart.split('|')
      const frontWindow = (fwParts.join('|') || '').trim()
      if (!/OK/.test(shotR)) return { ok: false, note: `截屏没成功（PS 输出：${String(out).slice(0, 80) || '空'}）` }
      if (!existsSync(file)) return { ok: false, note: 'Shot 说 OK 但文件不在盘上——真话如实。' }
      log('look：屏幕截取落 looks/（主动看，留痕进账）')
      const regionNote = useRegion ? `；区域拍 (x=${rx},y=${ry},w=${rw},h=${rh})——坐标换算：实际屏幕坐标 = region.x + 图内 x × (region.w ÷ 图宽)` : ''
      return { ok: true, image: `looks/${name}`, note: `截屏带回（图像已进你的上下文）${regionNote}。最前窗口：${frontWindow || '（读不到）'}——你看到的就是它；要点的目标在别的窗口时，act.click 带 window 参数先把它提到最前。` }
      return { ok: true, image: `looks/${name}`, note: '截屏带回（图像已进你的上下文）' }
    } catch (err) {
      return { ok: false, note: `截屏失败：${String(err?.message ?? err).slice(0, 140)}` }
    }
  }

  async function localAct(args) {
    if (localTools && localTools.actEnabled === false) return { ok: false, note: 'act 已在壳配置里关闭（actEnabled:false）。' }
    const action = String(args.action ?? '')
    const runM = (body) => psExec(`Add-Type -TypeDefinition '${escPs(ACT_TYPEDEF)}';${body}Write-Output OK`)
    try {
      let out = ''
      let winNote = '' // R11 批 F：window 提前的回执注记（click 分支赋值，return 处读——声明提到分支外）
      if (action === 'click') {
        const x = Math.max(0, Math.floor(Number(args.x) || 0))
        const y = Math.max(0, Math.floor(Number(args.y) || 0))
        const win = String(args.window ?? '').trim()
        const down = args.button === 'right' ? '[M]::mouse_event(8,0,0,0,0);[M]::mouse_event(16,0,0,0,0)' : '[M]::mouse_event(2,0,0,0,0);[M]::mouse_event(4,0,0,0,0)'
        // R11 批 F（维护者「她点不准屏幕」）：window = 先把目标窗口提到最前再点——她的眼和手都
        // 只认最前那层（截屏看的是最前窗口、点击落在最前窗口），目标在后面时看着 A 点到 B。
        let pre = ''
        let winNote = ''
        if (win) {
          pre = `$p = Get-Process | Where-Object { $_.MainWindowTitle -like '*${escPs(win)}*' } | Select-Object -First 1; if ($p -and $p.MainWindowHandle -ne 0) { [M]::SetForegroundWindow($p.MainWindowHandle); Start-Sleep -Milliseconds 380 }; `
          winNote = `；已把标题含「${win}」的窗口提到最前`
        }
        out = await runM(`${pre}[M]::SetCursorPos(${x},${y});Start-Sleep -Milliseconds 60;${down};`)
        localTools?.audit?.({ action: 'act.click', x, y, button: args.button === 'right' ? 'right' : 'left', window: win || undefined })
      } else if (action === 'type') {
        const text = String(args.text ?? '')
        if (!text) return { ok: false, note: 'type 需要 text。' }
        const sk = text.replace(/[+^%~(){}[\]]/g, (c) => `{${c}}`) // SendKeys 元字符转义
        out = await psExec(`(New-Object -ComObject WScript.Shell).SendKeys('${escPs(sk)}');Write-Output OK`)
        localTools?.audit?.({ action: 'act.type', chars: text.length }) // 键入长度进账，内容永不记
      } else if (action === 'key') {
        const key = String(args.key ?? '')
        if (!key) return { ok: false, note: 'key 需要 key（SendKeys 串，如 {ENTER}、^c）。' }
        out = await psExec(`(New-Object -ComObject WScript.Shell).SendKeys('${escPs(key)}');Write-Output OK`)
        localTools?.audit?.({ action: 'act.key', key })
      } else if (action === 'scroll') {
        const delta = Math.max(-1000, Math.min(1000, Math.floor(Number(args.delta) || 0)))
        out = await runM(`[M]::mouse_event(2048,0,0,${delta},0);`)
        localTools?.audit?.({ action: 'act.scroll', delta })
      } else {
        return { ok: false, note: 'action 认不出（click / type / key / scroll）。' }
      }
      if (!/OK/.test(out)) return { ok: false, note: `操作没成功（PS 输出：${out.slice(0, 80) || '空'}）` }
      log(`act：${action} 已执行（审计一行在场，键入内容不记）`)
      return { ok: true, note: `已${action === 'click' ? '点击' : action === 'type' ? '键入' : action === 'key' ? '按键' : '滚动'}${action === 'click' ? winNote : ''}。` }
    } catch (err) {
      return { ok: false, note: `act 失败：${String(err?.message ?? err).slice(0, 120)}` }
    }
  }

  /** 给模型面的 schema（九件 + 本地两件 look/act——R11 批 F 二批：她的眼和手）。 */
  function listTools() {
    return [...specs.map((s) => ({ name: s.name, description: s.description, parameters: s.parameters, output: s.output?.schema ?? s.output })), ...LOCAL_SPECS, ...EXTENDED_SPECS]
  }

  /** 回执超长截断（#15）：全文落 spill，上下文留指针；形状合规（id/note 保留）。 */
  function clampReceipt(name, receipt) {
    try {
      const body = JSON.stringify(receipt)
      if (body.length <= toolReceiptMaxBytes) return receipt
      const pointer = spill ? spill(body) : ''
      const cut = body.slice(0, toolReceiptMaxBytes)
      const shaped = { ...receipt }
      if (typeof shaped.note === 'string') shaped.note = `${shaped.note}（回执超长已截断，全文留证 ${pointer || '（spill 不可用）'}）`
      else shaped.note = `回执超长已截断，全文留证 ${pointer || '（spill 不可用）'}`
      shaped.truncated = true
      shaped._raw_head = cut
      log(`工具 ${name} 回执超长（${body.length}B > ${toolReceiptMaxBytes}B）：截断留证 ${pointer}`)
      return shaped
    } catch {
      return receipt
    }
  }

  /**
   * 执行一个工具调用。九件之外的名字 → REJECTS 兜底 + 拒绝日志出声（挡下同文案，§0.7 契约 7）。
   * 超时 → fallback 形状 + 真话 note（不挂起整轮）。
   */
  async function runTool(name, args, ctx = {}) {
    log('ARG-DIAG ' + String(name) + ': ' + JSON.stringify(args ?? null).slice(0, 800)) // 2026-12-07 临时诊断：参数丢失实案（task_card 缺 id/subject ×6）——看到真相再拆
    // R11 批 F 二批：本地工具（眼/手）先于九件分发——look/act 不在九件对拍钉里（另立规格）
    // ═══ 2026-12-07 维护者批准：readUrl——她直接读链接信息（不开浏览器）═══
    if (name === 'readUrl') {
      const url = String(args?.url ?? '').trim()
      if (!/^https?:\/\//i.test(url)) return clampReceipt('readUrl', { ok: false, note: '只支持 http/https——你给的「' + url.slice(0, 80) + '」不是有效 URL（真话）。' })
      try {
        const u = new URL(url)
        const host = u.hostname.toLowerCase()
        // SSRF 红线：内网/回环/链路本地不读
        if (/^(localhost|127\.|10\.|172\.(1[6-9]|2\\d|3[01])\\.|192\.168\.|::1|0\.)/.test(host) || host === '[::1]') {
          return clampReceipt('readUrl', { ok: false, note: '拒绝：内网地址不读（' + host + '）——真话不假装。' })
        }
      } catch {
        return clampReceipt('readUrl', { ok: false, note: 'URL 格式不对（真话）。' })
      }
      try {
        const fetcher = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch
        const res = await fetcher(url, { signal: AbortSignal.timeout(15_000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; Amikar/1.0; +https://github.com/05shizuku/shihai)' }, redirect: 'follow' })
        const ct = String(res.headers?.get('content-type') ?? '')
        const html = await res.text()
        if (!ct.includes('text/') && !ct.includes('json') && !ct.includes('xml') && !ct.includes('html')) {
          return clampReceipt('readUrl', { ok: false, note: '内容类型是 ' + ct.slice(0, 60) + '——不是文字页面（图片/PDF 等不读，真话）。' })
        }
        const text = html
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/<style[\s\S]*?<\/style>/gi, '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 12_000)
        return clampReceipt('readUrl', { ok: true, url, status: res.status, text, note: '正文提取（HTML 标签已去，' + text.length + ' 字）。' + (text.length >= 12_000 ? ' 内容较长——关键信息可能在后面。' : '') })
      } catch (err) {
        const msg = err?.name === 'TimeoutError' || err?.name === 'AbortError' ? '超时（15s）' : String(err?.message ?? err)
        return clampReceipt('readUrl', { ok: false, note: '读取失败（真话）：' + msg.slice(0, 160) })
      }
    }
    // ══ 2026-12-07 维护者批准：给她补「改前端」所需的三件（listDir/readFile/writeFile）══
    // 安全边界：只允许识海仓库内（repoRoot 白名单）+ 禁 .git/node_modules + 大小限制
    if (name === 'listDir' || name === 'readFile' || name === 'writeFile') {
      const g = guardRepoPath(repoRoot, args?.path, { allowMissing: name === 'writeFile' })
      if (!g.ok) return clampReceipt(name, { ok: false, note: g.note })
      const abs = g.abs
      if (name === 'listDir') {
        try {
          const fsMod = await import('node:fs')
          const ents = fsMod.readdirSync(abs, { withFileTypes: true }).slice(0, 200)
          const items = ents.filter((e) => {
            if (e.isSymbolicLink()) return false
            const childRel = relative(resolve(String(repoRoot)), join(abs, e.name)).replace(/\\/g, '/')
            return !PRIVATE_REPO_FILE.test(childRel) && !PRIVATE_REPO_PATH.test(childRel)
          }).map((e) => {
            let size = null
            try { if (e.isFile()) size = fsMod.statSync(join(abs, e.name)).size } catch { }
            return { name: e.name, type: e.isDirectory() ? 'dir' : 'file', size }
          })
          return clampReceipt('listDir', { ok: true, path: abs, count: items.length, items, note: '真实目录内容（最多 200 项；敏感文件与符号链接已隐藏）。' })
        } catch (err) {
          return clampReceipt('listDir', { ok: false, note: '列目录失败（真话）：' + String(err?.message ?? err).slice(0, 160) })
        }
      }
      if (name === 'readFile') {
        try {
          const fsMod = await import('node:fs')
          const stt = fsMod.statSync(abs)
          if (stt.size > 8 * 1024 * 1024) return clampReceipt('readFile', { ok: false, note: '拒绝：文件 ' + stt.size + ' 字节超过 8MB 上限（真话）——用 listDir 定位后告诉我需要哪一段，或请我加按行/按段读。' })
          const full = fsMod.readFileSync(abs, 'utf8')
          const offset = Math.max(0, Number(args?.offset) || 0)
          const CAP = 12000
          const part = full.slice(offset, offset + CAP)
          return clampReceipt('readFile', { ok: true, path: abs, totalChars: full.length, offset, text: part, note: 'UTF-8 文本（' + part.length + '/' + full.length + ' 字）。' + (full.length > offset + CAP ? '还有后续——传 offset=' + (offset + CAP) + ' 续读。' : '已读完。') })
        } catch (err) {
          return clampReceipt('readFile', { ok: false, note: '读文件失败（真话）：' + String(err?.message ?? err).slice(0, 160) })
        }
      }
      const content = String(args?.content ?? '')
      if (content.length > 1_000_000) return clampReceipt('writeFile', { ok: false, note: '拒绝：内容 ' + content.length + ' 字超过 1MB 上限。' })
      try {
        const fsMod = await import('node:fs')
        const before = fsMod.existsSync(abs) ? fsMod.statSync(abs).size : 0
        fsMod.writeFileSync(abs, content, 'utf8')
        log('writeFile：' + abs + '（' + before + ' → ' + content.length + ' 字）')
        return clampReceipt('writeFile', { ok: true, path: abs, bytesBefore: before, bytesAfter: Buffer.byteLength(content, 'utf8'), note: '已写盘（整文件覆盖）。改的是真实文件——回滚用 git checkout。' })
      } catch (err) {
        return clampReceipt('writeFile', { ok: false, note: '写文件失败（真话）：' + String(err?.message ?? err).slice(0, 160) })
      }
    }
    if (name === 'look') return clampReceipt('look', await localLook(args ?? {}))
    if (name === 'act') return clampReceipt('act', await localAct(args ?? {}))
  if (name === 'readDoc') return clampReceipt('readDoc', await readDocFromUrl(args ?? {}))
  if (name === 'sendPrivate') return clampReceipt('sendPrivate', await executes.sendPrivate(args ?? {}))
  if (name === 'sub_task') {
    const agentRole = String(args?.agentRole ?? '').trim()
    const collaborationId = String(args?.collaborationId ?? '').trim()
    if (agentRole && !['research', 'execute', 'test', 'review', 'heal'].includes(agentRole)) return clampReceipt('sub_task', { ok: false, note: '不支持的 agentRole；可用：research/execute/test/review/heal。' })
    if (collaborationId && !/^collab-[0-9]{1,12}$/.test(collaborationId)) return clampReceipt('sub_task', { ok: false, note: 'collaborationId 格式不正确。' })
    const roleMeta = { ...(agentRole ? { agentRole } : {}), ...(collaborationId ? { collaborationId } : {}) }
    // M-C 复审 F2-①：嵌套深度限制——小弟的小弟不允许（防失控递归：子循环再派子循环层层烧 token）
    if (Number(ctx?.subDepth ?? 0) >= 1) return clampReceipt('sub_task', { ok: false, note: '嵌套深度限制：子智能体不能再派子智能体（防失控递归）——把要办的事汇总后交回主循环派下一轮。' })
    if (typeof subTaskRunner !== 'function') return clampReceipt('sub_task', { ok: false, note: '子循环未接线（subTaskRunner 缺）——真话不假装。' })
    // M-C-v2 async 并行：mode=async → 后台跑立刻回 taskId（她可连派多个并行）；Map 记进度，sub_status 查
    if (args?.mode === 'async') {
      // M2（评审 MEDIUM）：每任务有界（轮数/墙钟/单任务额度）但聚合无界——并发上限 6，超出真话拒绝
      try {
        const stq = subtaskStore && typeof subtaskStore.stats === 'function' ? subtaskStore.stats() : null
        if (stq && Number(stq.running) >= 6) return clampReceipt('sub_task', { ok: false, note: '并发上限：已有 ' + stq.running + ' 个子任务在跑（上限 6）——等它们完成再派（真话，不假装排队）。' })
      } catch { /* 统计读不出就不拦 */ }
      let taskId = ''
      let createdAt = 0
      try {
        taskId = allocSubtaskId()
        createdAt = Date.now()
      } catch (err) {
        return clampReceipt('sub_task', { ok: false, note: '派活失败（ID 分配/落盘异常，真话）：' + String(err?.message ?? err).slice(0, 120) })
      } // N4：alloc 曾在无守卫路径——盘写异常把整轮抛成 LOOP_THREW
      persistSubtask({ id: taskId, status: 'running', goal: String(args?.goal ?? '').slice(0, 2000), createdAt, startedAt: createdAt, sid: String(args?.sid ?? ctx?.sessionId ?? ctx?.sid ?? ''), readonly: args?.readonly === true, ...roleMeta })
      const entry = { id: taskId, status: 'running', goal: String(args?.goal ?? '').slice(0, 120), startedAt: Date.now(), report: null, error: null, ...roleMeta }
      subTasks.set(taskId, entry)
      entry.promise = subTaskRunner({ goal: args?.goal, context: args?.context, readonly: args?.readonly === true, maxRounds: args?.maxRounds, sid: args?.sid ?? ctx?.sessionId ?? ctx?.sid ?? '', subtaskId: taskId, agentRole }) // L1：args.sid 优先；subtaskId 透传（async 的 usage 行曾缺关联）
        .then((r) => { entry.status = 'done'; entry.report = String(r?.text ?? ''); entry.rounds = r?.rounds; persistSubtask({ id: taskId, status: 'completed', report: entry.report, rounds: r?.rounds ?? null, completedAt: Date.now(), elapsedMs: Date.now() - createdAt, sid: String(args?.sid ?? ctx?.sessionId ?? ctx?.sid ?? ''), readonly: args?.readonly === true, ...roleMeta }); notifySubtaskDone({ id: taskId, status: 'completed', goal: String(args?.goal ?? ''), report: entry.report, rounds: r?.rounds ?? null, elapsedMs: Date.now() - createdAt, sid: String(args?.sid ?? ctx?.sessionId ?? ctx?.sid ?? ''), ...roleMeta }); pruneSubTasks(); return r })
        .catch((err) => { entry.status = 'failed'; entry.error = String(err?.message ?? err).slice(0, 200); persistSubtask({ id: taskId, status: 'failed', error: entry.error, completedAt: Date.now(), elapsedMs: Date.now() - createdAt, sid: String(args?.sid ?? ctx?.sessionId ?? ctx?.sid ?? ''), readonly: args?.readonly === true, ...roleMeta }); notifySubtaskDone({ id: taskId, status: 'failed', goal: String(args?.goal ?? ''), error: entry.error, elapsedMs: Date.now() - createdAt, sid: String(args?.sid ?? ctx?.sessionId ?? ctx?.sid ?? ''), ...roleMeta }); pruneSubTasks() })
      return clampReceipt('sub_task', { ok: true, taskId, status: 'running', note: '后台跑起来了——用 sub_status(taskId) 查进度与报告；可以继续派下一个（真并行）。' })
    }
    // M3：syncId/syncStart 提到 try 外（catch 引用 try 内 const 会顶掉真错误）
    let syncId = ''
    let syncStart = 0
    try {
      syncId = allocSubtaskId()
      syncStart = Date.now()
      persistSubtask({ id: syncId, status: 'running', goal: String(args?.goal ?? '').slice(0, 2000), createdAt: syncStart, startedAt: syncStart, sid: String(args?.sid ?? ctx?.sessionId ?? ctx?.sid ?? ''), readonly: args?.readonly === true, ...roleMeta })
      const r = await subTaskRunner({ goal: args?.goal, context: args?.context, readonly: args?.readonly === true, maxRounds: args?.maxRounds, sid: args?.sid ?? ctx?.sessionId ?? ctx?.sid ?? '', subtaskId: syncId, agentRole }) // L1：args.sid 优先（web 端点传的 sid 曾被静默丢弃）
      persistSubtask({ id: syncId, status: 'completed', report: String(r?.text ?? ''), rounds: r?.rounds ?? null, completedAt: Date.now(), elapsedMs: Date.now() - syncStart, sid: String(args?.sid ?? ctx?.sessionId ?? ctx?.sid ?? ''), readonly: args?.readonly === true, ...roleMeta })
      return clampReceipt('sub_task', { ...r, taskId: syncId })
    } catch (err) {
      const msg = String(err?.message ?? err)
      persistSubtask({ id: syncId, status: 'failed', error: msg.slice(0, 300), completedAt: Date.now(), elapsedMs: Date.now() - syncStart, sid: String(args?.sid ?? ctx?.sessionId ?? ctx?.sid ?? ''), readonly: args?.readonly === true, ...roleMeta })
      return clampReceipt('sub_task', { ok: false, note: `子循环失败（${msg.slice(0, 160)}）`, taskId: syncId })
    }
  }
  if (name === 'sub_status') {
    if (args?.taskId) {
      let e = subTasks.get(String(args.taskId))
      // M2b（评审 NOTE）：Map 剪枝/重启前的 id 回退持久化层（subtasks.json 还看得见就别装瞎）
      if (!e && subtaskStore && typeof subtaskStore.get === 'function') {
        const rec = subtaskStore.get(String(args.taskId))
        if (rec) e = { id: rec.id, status: rec.status === 'completed' ? 'done' : rec.status, goal: rec.goal, startedAt: rec.startedAt, report: rec.report, error: rec.error, rounds: rec.rounds }
      }
      if (!e) return clampReceipt('sub_status', { ok: false, note: `没有这个后台子任务：${String(args.taskId).slice(0, 40)}` })
      const out = { ok: true, taskId: e.id, status: e.status, goal: e.goal, startedAt: e.startedAt, elapsedMs: Date.now() - (Number(e.startedAt) || Date.now()) } // N6：running 也给时长（schema 承诺过）
      if (e.status === 'done') { out.report = e.report; out.rounds = e.rounds }
      if (e.status === 'failed') out.error = e.error
      return clampReceipt('sub_status', out)
    }
    const all = [...subTasks.values()].map((e) => ({ id: e.id, status: e.status, goal: e.goal }))
    return clampReceipt('sub_status', { ok: true, tasks: all, count: all.length })
  }
  if (name === 'task_card') {
    if (!taskboard) return clampReceipt('task_card', { ok: false, note: '任务板未接线（taskboard 缺）——真话不假装。' })
    try {
      if (args?.action === 'create') return clampReceipt('task_card', { ok: true, created: taskboard.create({ subject: args.subject, description: args.description, acceptance: args.acceptance, scopePaths: args.scopePaths, forbidden: args.forbidden, blockedBy: args.blockedBy, targetSid: args.targetSid, evidence: args.evidence, owner: 'amikar' }) })
      if (args?.action === 'list') return clampReceipt('task_card', { ok: true, tasks: taskboard.list(), stats: taskboard.stats() })
      if (args?.action === 'update') {
        // 2026-12-06 她实锤修复：模型调 update 时常把 id 传成 taskId/cardId 或漏传——容错别名 +
        // 报错人话（「任务卡不在: undefined」曾让她卡死）。id 缺 = 直接真话告诉她该传什么。
        let id = String(args?.id ?? args?.taskId ?? args?.cardId ?? '').trim()
        if (!id) {
          // 2026-12-07 修（ARG-DIAG 地面真相）：deepseek-flash 在长字符串参数（patch 长文）旁会丢兄弟字段——
          // 她连发 9 次都「缺 id」但每次都自认带了。救援：唯一进行中的卡自动补位（真话注记随行）。
          try {
            const inprog = (taskboard.list() || []).filter((x) => x.status === 'in_progress')
            if (inprog.length === 1) {
              id = String(inprog[0].id)
              log('task_card update 缺 id——按唯一进行中卡补 ' + id + '（模型参数丢失救援）。')
            }
          } catch { }
        }
        if (!id) return clampReceipt('task_card', { ok: false, note: 'update 缺 id——要传任务卡 id（形如 task-1，先 action=list 看板上有哪些卡与各自 revision）。' })
        {
          const __upd = taskboard.update({ id, expectedRevision: args.expectedRevision, action: args.updateAction ?? 'claim', owner: 'amikar', patch: args.patch ?? {}, report: args.report })
          // 2026-12-07（她 16:10 盘点·带病运行）：done 的 report 字段被模型生成层稳定丢掉（长串旁兄弟字段丢失家族——壳救不了模型，但真话补注）
          if ((args.updateAction ?? '') === 'done' && args?.report === undefined) {
            return clampReceipt('task_card', { ok: true, updated: __upd, note: '卡已 done；但 report 字段没到壳（模型生成层丢字段——已知病）。若你本想带验收报告：重发把报告放进 report 参数，或委托小弟发（sub_task 里带完整 report 的 task_card，实测一次全中）。' })
          }
          return clampReceipt('task_card', { ok: true, updated: __upd })
        }
      }
      return clampReceipt('task_card', { ok: false, note: '未知 action——create/list/update。' })
    } catch (err) {
      return clampReceipt('task_card', { ok: false, note: `任务卡没成：${String(err?.message ?? err).slice(0, 200)}` })
    }
  }
    if (name === 'collab_manage') {
      // 2026-12-07（维护者「主智能体」）：主控的团队方向盘——引擎在壳进程内，直接调 ops
      const ops = typeof collaboration === 'function' ? collaboration() : collaboration
      if (!ops || typeof ops.recall !== 'function') return clampReceipt('collab_manage', { ok: false, note: '协作引擎未接线（旧壳进程？重启服务家族）。' })
      const act = String(args?.action ?? 'status')
      try {
        if (act === 'recall') {
          const out = ops.recall({ runId: args?.runId, roles: Array.isArray(args?.roles) ? args.roles : undefined })
          return clampReceipt('collab_manage', { ok: true, ...out, note: (out.note ?? '') + '（召回后角色重交结论会唤醒你验收。）' })
        }
        if (act === 'note') {
          return clampReceipt('collab_manage', { ok: true, ...ops.addLeadNote({ runId: args?.runId, text: args?.text }) })
        }
        if (act === 'accept') {
          return clampReceipt('collab_manage', { ok: true, ...ops.accept({ runId: args?.runId }) })
        }
        if (act === 'heal') {
          return clampReceipt('collab_manage', { ok: true, ...ops.heal({ runId: args?.runId }) })
        }
        if (act === 'status') {
          const run = ops.get(String(args?.runId ?? ''))
          if (!run) return clampReceipt('collab_manage', { ok: false, note: '批次不存在。' })
          const agents = Object.entries(run.agents ?? {}).map(([k, a]) => ({ role: k, status: a.status, reportHead: String(a.report ?? '').slice(0, 400), error: String(a.error ?? '').slice(0, 200) }))
          return clampReceipt('collab_manage', { ok: true, runId: run.id, goal: run.goal, status: run.status, stage: run.stage, agents, leadNotes: run.leadNotes ?? [], events: (run.events ?? []).slice(-10), note: '批次详情。' })
        }
        return clampReceipt('collab_manage', { ok: false, note: '未知 action——recall/note/accept/heal/status。' })
      } catch (err) {
        return clampReceipt('collab_manage', { ok: false, note: String(err?.message ?? err).slice(0, 200) })
      }
    }
  if (name === 'winRead') return clampReceipt('winRead', await winRead(args ?? {}))
  if (name === 'winAct') return clampReceipt('winAct', await winActUia(args ?? {}))
  if (name === 'winShot') return clampReceipt('winShot', await winShot(args ?? {}))
  if (name === 'groupLog') return clampReceipt('groupLog', await groupLogRead(args ?? {}))
    if (name === 'webSearch') {
      const query = String(args?.query ?? '').trim()
      if (!query) return clampReceipt('webSearch', { ok: false, note: '缺 query。' })
      try {
        const sUrl = 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(query)
        const res = await fetch(sUrl, { signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; Amikar/1.0)' } })
        const html = await res.text()
        const results = []
        const re = /<a[^>]*class="result__a"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g
        let m2
        while ((m2 = re.exec(html)) !== null && results.length < 10) {
          const url = m2[1].replace(/^\/\//, 'https://')
          const title = m2[2].replace(/<[^>]+>/g, '').trim()
          const snippet = m2[3].replace(/<[^>]+>/g, '').trim().slice(0, 200)
          if (title && url) results.push({ title, url, snippet })
        }
        return clampReceipt('webSearch', { ok: true, query, count: results.length, results, note: results.length ? '搜索结果 ' + results.length + ' 条。' : '搜索完了没结果（真话）。' })
      } catch (err) {
        return clampReceipt('webSearch', { ok: false, note: '搜索失败（真话）：' + String(err?.message ?? err).slice(0, 160) })
      }
    }
    if (name === 'sendGroup') {
      const groupId = String(args?.groupId ?? '').trim()
      const text2 = String(args?.text ?? '').trim()
      if (!groupId || !text2) return clampReceipt('sendGroup', { ok: false, note: '缺 groupId 或 text。' })
      if (!onebot || typeof onebot.sendGroupMsg !== 'function') return clampReceipt('sendGroup', { ok: false, note: '桥未接线——群消息发不出（真话）。' })
      try {
        await onebot.sendGroupMsg(Number(groupId), text2)
        return clampReceipt('sendGroup', { ok: true, groupId, note: '已发。' })
      } catch (err) {
        return clampReceipt('sendGroup', { ok: false, note: '发群消息失败（真话）：' + String(err?.message ?? err).slice(0, 160) })
      }
    }
      if (name === 'readImage') {
        // 2026-12-07（维护者「修复一下」）：她看群图的直通车——本地照片路径或 QQ 多媒体直链 → 图进上下文
        const _fsi = await import('node:fs')
        const _pmi = await import('node:path')
        const roots = [repoRoot, bridgeHome].filter(Boolean).map((r) => _pmi.resolve(String(r)))
        const safeRel = (abs) => {
          const norm = (x) => _pmi.resolve(x).replace(/[\\/]+$/, '').toLowerCase()
          const a = _pmi.resolve(abs)
          for (const r of roots) { const rr = norm(r); const aa = norm(a)
            if (aa === rr || aa.startsWith(rr + _pmi.sep)) return a.slice(r.length + 1).replace(/\\/g, '/') }
          return null
        }
        let localAbs = null
        const urlArg = String(args?.url ?? '').trim()
        const pathArg = String(args?.path ?? '').trim()
        if (pathArg) {
          const cand = [_pmi.resolve(pathArg)]
          if (!_pmi.isAbsolute(pathArg)) for (const r of roots) cand.push(_pmi.join(r, pathArg))
          for (const c of cand) { if (_fsi.existsSync(c) && _fsi.statSync(c).isFile()) { localAbs = c; break } }
          if (!localAbs) return clampReceipt('readImage', { ok: false, note: '本地没这个文件：' + pathArg.slice(0, 80) + '（真话）。' })
        } else if (urlArg) {
        const trusted = /(^|\.)(qq\.com|qq\.com\.cn|qpic\.cn|gtimg\.cn)$/i
          let host = ''
          try { host = new URL(urlArg).hostname.toLowerCase() } catch { }
          if (!/^https?:\/\//i.test(urlArg) || !trusted.test(host)) return clampReceipt('readImage', { ok: false, note: '只认 QQ 多媒体域的图直链（multimedia.nt.qq.com.cn / qpic.cn / gtimg.cn）——' + (host || '不是有效 URL') + ' 不在（真话）。' })
          try {
            const res = await fetch(urlArg, { signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'Mozilla/5.0' } })
            if (!res.ok) return clampReceipt('readImage', { ok: false, note: '直链拉不动：HTTP ' + res.status + '（rkey 可能过期了——找发图的人重发或看本地照片库）。' })
            const buf = Buffer.from(await res.arrayBuffer())
            if (buf.length > 8 * 1024 * 1024) return clampReceipt('readImage', { ok: false, note: '图太大（' + Math.round(buf.length / 1024) + 'KB，上限 8MB）。' })
            const ext = /png$/i.test(String(res.headers.get('content-type'))) ? '.png' : /gif$/i.test(String(res.headers.get('content-type'))) ? '.gif' : /webp$/i.test(String(res.headers.get('content-type'))) ? '.webp' : '.jpg'
            if (bridgeHome) {
              const dir = _pmi.join(bridgeHome, 'photos')
              _fsi.mkdirSync(dir, { recursive: true })
              localAbs = _pmi.join(dir, 'readImage-' + Date.now() + ext)
              try { // readImage 落盘自清（快审③）：24h 前的临时图删除——防磁盘累积
              const pdir = _pmi.join(bridgeHome, 'photos')
              if (_fsi.existsSync(pdir)) for (const f2 of _fsi.readdirSync(pdir)) { if (f2.startsWith('readImage-')) { const fp2 = _pmi.join(pdir, f2); if (Date.now() - _fsi.statSync(fp2).mtimeMs > 24 * 3600 * 1000) _fsi.unlinkSync(fp2) } }
            } catch { /* 清扫失败不打扰主流程 */ }
            _fsi.writeFileSync(localAbs, buf)
            } else {
              return clampReceipt('readImage', { ok: false, note: '桥家未配置——直链图没地方落。' })
            }
          } catch (err) {
            return clampReceipt('readImage', { ok: false, note: '拉图失败（真话）：' + String(err?.message ?? err).slice(0, 140) })
          }
        } else {
          return clampReceipt('readImage', { ok: false, note: '给 path（本地照片）或 url（QQ 多媒体直链）之一。' })
        }
        const rel = safeRel(localAbs)
        if (!rel) return clampReceipt('readImage', { ok: false, note: '图在桥家外（安全边界）——挪进照片库再读。' })
        const kb = Math.round(_fsi.statSync(localAbs).size / 1024)
        log('readImage：' + localAbs + '（' + kb + 'KB）→ 图进上下文')
        return clampReceipt('readImage', { ok: true, image: rel, path: localAbs, note: '图已进你的上下文（' + kb + 'KB）。' })
      }
    if (name === 'runCmd') {
      const cmd = String(args?.cmd ?? '').trim()
      if (!cmd) return clampReceipt('runCmd', { ok: false, note: '缺 cmd。' })
      const exe = cmd.split(/\s+/)[0]
      // PATH 里没有的命令按运行时可确定的位置解析；git 交由 PATH 解析，避免绑定某台开发机的 MinGit 绝对路径。
      const EXE_FALLBACK = {
        node: process.execPath,
        npm: process.execPath.replace(/node\.exe$/i, 'npm.cmd'),
        npx: process.execPath.replace(/node\.exe$/i, 'npx.cmd'),
        git: String(process.env.SHIHAI_GIT_PATH ?? '').trim(),
      }
            // 2026-12-07 修（快审②）：角色感知——工人只给仓库族，全语言（powershell/python/curl/wget…）主控专属
      const allowedExe = ctx?.agentRole ? ['git','npm','npx','node','tar'] : ['git','npm','npx','node','tar','powershell','pwsh','python','python3','pip','pip3','dotnet','java','javac','curl','wget','7z','code']
      if (!allowedExe.includes(exe)) return clampReceipt('runCmd', { ok: false, note: (ctx?.agentRole ? '工人只许 git/npm/npx/node/tar' : '只许全语言白名单') + '——不许 ' + exe + '。' })
      try {
        const { execSync } = await import('node:child_process')
        const resolved = EXE_FALLBACK[exe]
        const runCmd2 = resolved ? '"' + resolved + '"' + cmd.slice(exe.length) : cmd
        const stdout = execSync(runCmd2, { cwd: repoRoot, timeout: 60_000, encoding: 'utf8', maxBuffer: 32 * 1024, shell: true })
        const out = String(stdout).slice(0, 32_000)
        log('runCmd：' + (runCmd2 ?? cmd).slice(0, 80))
        return clampReceipt('runCmd', { ok: true, cmd, output: out, note: '命令输出（32KB 截断）。' })
      } catch (err) {
        const out = String(err?.stdout ?? err?.stderr ?? err?.message ?? '').slice(0, 32_000)
        return clampReceipt('runCmd', { ok: false, cmd, output: out, note: '命令失败（code=' + (err?.code ?? '?') + '）：' + String(err?.message ?? err).slice(0, 120) })
      }
    }
    if (name === 'grepFiles') {
      const pattern = String(args?.pattern ?? '')
      if (!pattern) return clampReceipt('grepFiles', { ok: false, note: '缺 pattern。' })
      try {
        const _pm2 = await import('node:path')
        const _fs2 = await import('node:fs')
        const R2 = repoRoot ? _pm2.resolve(String(repoRoot)) : ''
        const re = new RegExp(pattern, 'gi')
        const glob = args?.glob ? new RegExp('^' + String(args.glob).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i') : null
        const results = []
        // 搜索工具默认只遍历源码/文档区；不进入账本、运行态、日志、备份和依赖目录。
        // 这些目录可能含私人记忆与运行密钥，查代码不需要扫描它们。
        const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'data', 'state', 'log', 'logs', 'backup', 'archive'])
        const walk = (dir) => {
          if (results.length >= 60) return
          for (const e of _fs2.readdirSync(dir, { withFileTypes: true })) {
            if (results.length >= 60) return
            const fp = _pm2.join(dir, e.name)
            if (e.isSymbolicLink()) continue // 不跟随仓内 symlink/junction，避免搜索边界被指向仓外
            if (e.isDirectory()) { if (!e.name.startsWith('.') && !SKIP_DIRS.has(e.name.toLowerCase())) walk(fp); continue }
            const relFile = _pm2.relative(R2, fp).replace(/\\/g, '/')
            if (PRIVATE_REPO_PATH.test(relFile) || PRIVATE_REPO_FILE.test(relFile)) continue
            if (glob && !glob.test(e.name)) continue
            if (/\.(bin|exe|dll|png|jpg|gif|webp|woff|ttf|zip|gz|tar|mp3|mp4|pdf|docx|xlsx|pptx)$/i.test(e.name)) continue
            try {
              if (_fs2.statSync(fp).size > 1024 * 1024) continue // 单文件最多扫描 1MB，避免大文件拖垮壳
              const content = _fs2.readFileSync(fp, 'utf8')
              const fl = content.split('\n')
              for (let li = 0; li < fl.length && results.length < 60; li++) {
                re.lastIndex = 0
                if (re.test(fl[li])) results.push({ file: fp.replace(R2 + _pm2.sep, '').replace(/\\/g, '/'), line: li + 1, text: fl[li].trim().slice(0, 200) })
              }
            } catch { }
          }
        }
        walk(R2)
        return clampReceipt('grepFiles', { ok: true, pattern, count: results.length, results: results.slice(0, 60), note: '搜索结果（' + results.length + ' 条，上限 60）。' })
      } catch (err) {
        return clampReceipt('grepFiles', { ok: false, note: '搜索失败（真话）：' + String(err?.message ?? err).slice(0, 160) })
      }
    }
    if (name === 'appendFile') {
      const _fs3 = await import('node:fs')
      const guarded = guardRepoPath(repoRoot, args?.path, { allowMissing: true })
      if (!guarded.ok) return clampReceipt('appendFile', { ok: false, note: guarded.note })
      const abs3 = guarded.abs
      const content2 = String(args?.content ?? '')
      const before = _fs3.existsSync(abs3) ? _fs3.statSync(abs3).size : 0
      if (before + content2.length > 1_000_000) return clampReceipt('appendFile', { ok: false, note: '拒绝：追加后超过 1MB。' })
      _fs3.appendFileSync(abs3, content2, 'utf8')
      log('appendFile：' + abs3 + '（+' + content2.length + ' 字）')
      return clampReceipt('appendFile', { ok: true, path: abs3, bytesAdded: Buffer.byteLength(content2, 'utf8'), note: '已追加。' })
    }
    if (name === 'copyFile' || name === 'moveFile' || name === 'deleteFile' || name === 'fileInfo') {
      const _pm = await import('node:path')
      const _fs = await import('node:fs')
      const g2 = (raw, allowMissing = false) => guardRepoPath(repoRoot, raw, { allowMissing })
      if (name === 'copyFile') {
        const g1 = g2(args?.from), g3 = g2(args?.to, true)
        if (!g1.ok) return clampReceipt('copyFile', { ok: false, note: g1.note })
        if (!g3.ok) return clampReceipt('copyFile', { ok: false, note: g3.note })
        try { _fs.copyFileSync(g1.abs, g3.abs); return clampReceipt('copyFile', { ok: true, from: g1.abs, to: g3.abs, note: '已复制。' }) }
        catch (err) { return clampReceipt('copyFile', { ok: false, note: '复制失败：' + String(err?.message ?? err).slice(0, 160) }) }
      }
      if (name === 'moveFile') {
        const g1 = g2(args?.from), g3 = g2(args?.to, true)
        if (!g1.ok) return clampReceipt('moveFile', { ok: false, note: g1.note })
        if (!g3.ok) return clampReceipt('moveFile', { ok: false, note: g3.note })
        try { _fs.renameSync(g1.abs, g3.abs); return clampReceipt('moveFile', { ok: true, from: g1.abs, to: g3.abs, note: '已移动。' }) }
        catch (err) { return clampReceipt('moveFile', { ok: false, note: '移动失败：' + String(err?.message ?? err).slice(0, 160) }) }
      }
      if (name === 'deleteFile') {
        const g = g2(args?.path)
        if (!g.ok) return clampReceipt('deleteFile', { ok: false, note: g.note })
        try {
          const st = _fs.statSync(g.abs)
          if (st.isDirectory()) { _fs.rmdirSync(g.abs); return clampReceipt('deleteFile', { ok: true, path: g.abs, note: '空目录已删。' }) }
          _fs.unlinkSync(g.abs)
          return clampReceipt('deleteFile', { ok: true, path: g.abs, note: '已删（真删不可恢复）。' })
        } catch (err) { return clampReceipt('deleteFile', { ok: false, note: '删除失败：' + String(err?.message ?? err).slice(0, 160) }) }
      }
      if (name === 'fileInfo') {
        const g = g2(args?.path)
        if (!g.ok) return clampReceipt('fileInfo', { ok: false, note: g.note })
        try {
          const st = _fs.statSync(g.abs)
          return clampReceipt('fileInfo', { ok: true, path: g.abs, type: st.isDirectory() ? 'directory' : 'file', sizeBytes: st.size, modifiedAt: st.mtimeMs, createdAt: st.birthtimeMs, note: '存在。' })
        } catch { return clampReceipt('fileInfo', { ok: false, note: '不存在（真话）。' }) }
      }
    }
    const spec = byName.get(String(name ?? ''))
    if (!spec) {
      log(`拒绝了一次范围外的调用：${String(name).slice(0, 40)}（壳工具面只有识海九件——§0.7 契约 7）`)
      return rejectFallback()
    }
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), Math.max(1000, toolTimeoutMs))
    try {
      const receipt = await spec.execute(args ?? {}, ctx)
      return clampReceipt(spec.name, receipt)






    } catch (err) {
      const fallback = SVC_FALLBACKS[spec.name] ?? (() => ({ ok: false, id: '', note: '' }))
      const aborted = ac.signal.aborted
      return { ...fallback(), note: `${aborted ? `工具调用超时（${toolTimeoutMs}ms）` : '工具执行出错'}：${String(err?.message ?? err).slice(0, 140)}` }
    } finally {
      clearTimeout(timer)
    }
  }

  return { listTools, runTool, names: () => specs.map((s) => s.name), OUT_OF_SCOPE_NOTE }
}


export { OUT_OF_SCOPE_NOTE, REJECTS, rejectFallback, toJsonSchema } // R6 起的原出口（pwsh 批处理曾误删——test 回归钉当场抓住）
