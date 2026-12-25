/**
 * shell/tools-specs.mjs —— 九工具静态规格（R6 批 A，施工稿 §3.2「工具面」行 / §0.7 契约 8）。
 *
 * **逐字副本**：name/description/parameters/output 逐字自 dsh-remember/index.js 的 toolSpecs
 * 区（R4 批 C 收口的单一事实源）程序化抽取生成——抽的是源码原文，不是手抄。
 * 机械对拍钉在 test/tools.test.mjs：对 index.js 源码区现抽现评（stub executes），与本副本
 * 深比 9/9（name/description/parameters DSL/output）——两边漂移任何一字，测试红。
 * 「复制不是债，是隔离的代价」——core/protocol/io.js 头注同款纪律；要改 schema 改 index.js
 * 原件，再重新生成本副本（本批零触碰 dsh-remember\*，故只能副本+钉）。
 * execute 由 shell/tools.mjs 注入（12741 HTTP 转译，回执剥 v:1 信封不剥包裹——§0.8）。
 */

import { KINDS } from '../core/memory.js'
import { EMOTION_KINDS } from '../core/emotion.js'

const defineTool = (spec) => spec

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

function toJsonSchema(dsl) {
  if (isObj(dsl) && dsl.type === 'object' && isObj(dsl.properties)) return dsl
  const prop = (spec) => {
    if (!isObj(spec)) return { type: 'string' }
    const out = {}
    for (const [k, v] of Object.entries(spec)) {
      if (k === 'required') continue
      if (k === 'items') out.items = prop(v)
      else if (k === 'properties') {
        out.properties = {}
        for (const [pk, pv] of Object.entries(v ?? {})) out.properties[pk] = prop(pv)
      } else out[k] = v
    }
    if (!out.type) out.type = 'string'
    return out
  }
  const properties = {}
  const required = []
  for (const [key, spec] of Object.entries(isObj(dsl) ? dsl : {})) {
    properties[key] = prop(spec)
    if (isObj(spec) && spec.required === true) required.push(key)
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false }
}

const VIKARMA_REASONS = ['未触发', '语气偏离', '条件不成立']

/**
 * 九工具的静态规格（R4 批 C）：name/description/parameters/output 逐字住在这一份——
 * inline 与 service 双模式共用，execute 由调用面注入。schema 一字不动（施工稿批 A 红线），
 * 回执形状由适配层渲染：inline 直调命令层，service 走 HTTP 后剥 v:1 信封。
 */
function toolSpecs(executes) {
  return [
    defineTool({
    name: 'remember',
    description:
      '把要留下的事写进自己的账本。写成一句自己认得出的话，别写成汇报。' +
      '答三问（changes/conflicts/will_do）的条才挂到明天开头；weight 0-1 重的淡得慢。' +
      'kind=self 配 slot（identity/cares/refuses/自起新名）：同槽新值顶旧值不删；比在位的轻时默认不顶只挂旁边，' +
      '想硬顶带 confirmed=true。anchor=true 挂锚必答 anchor_why（三年后还认不认），锚不被普通新值顶；' +
      '换锚是大事：先让她点头，再 replace_anchor=true。' +
      'kind=habit 配 context（场合），同场合第 2 次成立、第 3 次走快通路。' +
      'kind=curiosity 配 context（主题），answered=true 解答后退出活跃表。' +
      'kind=person 配 context（人名），同人再记=画像更新。' +
      '她的将来事（考试/复诊/生日）顺手带 eventDate+eventLabel 记进她的日子表（只记日子可省 text）。' +
      '写旧事后续带 refs 指前情，翻篇标 status=resolved；同事件旧账自动挂 refs（旧账不动）。' +
      '拿不准就记——原话层只增不改。',
    parameters: toJsonSchema({
      text: {
        type: 'string',
        required: true,
        description:
          '要留下的那件事本身。写成一句你自己认得出的话，不要写成给别人看的汇报。' +
          '（2026-12-19 改为必填：原 optional 导致调用方系统性漏掉 text 参数——参数名太普通，' +
          '在 40+ 参数的 schema 里被生成过程漏掉，连续十次「要记的是空的」。' +
          '只记日子的场景用 text:"(仅记日子)" 占位。）',
      },
      eventDate: {
        type: 'string',
        required: false,
        description:
          '「预告的关心」快捷参数：她的日子（YYYY-MM-DD，可带 HH:MM），如 2026-12-20。' +
          '带上就写进她的日子表（her-events.jsonl，不进账本本体），到点前预告段会提醒你提前说句关心。' +
          '与 eventLabel 配对用；带了 eventDate 本回执只记日子。',
      },
      eventLabel: {
        type: 'string',
        required: false,
        description:
          '「预告的关心」快捷参数：这天是什么事，一句短语，如「考试」「复诊」。配 eventDate 用。',
      },
      kind: {
        type: 'string',
        required: false,
        enum: KINDS,
        description:
          'fact 事实／decision 决定／lesson 教训／skill 会了／open 没结／self 我（自我陈述，配 slot 用）／habit 习惯（配 context 用）／curiosity 好奇（配 context 当主题用）／person 人物（配 context 用：记住一个人是谁——画像随相处更新，最新画像代表现在的认识）／principle 第一原则（骨气，配 refs 用：挂在真实经历的账本种子上，至多三条；放下带 retire）／knowledge 知识（纯知识／可吸收的观点——不淡、不看时间，单列【知识】段；不需要三问，记住即可）。默认 fact。',
      },
      source: {
        type: 'string',
        required: false,
        enum: ['user', 'tool', 'review', 'infer'],
        description:
          '这条从哪来（分层记忆 2026-12-09：条条带来源，出口会亮「来源·…」）：user 用户亲口说／tool 工具验证过／review 自己复盘掂出来的／infer 从残片推的（缝合）。不填=未标。原话、验证的条翻出来时可信度高于推断——写的时候顺手标一句，以后翻起来不用自己猜。',
      },
      slot: {
        type: 'string',
        required: false,
        description:
          'kind=self 时占哪个槽位：identity 我是谁／cares 我在意／refuses 我不做；也可以自己起新的槽位名（英文或中文都行，同一个名字归同一个槽位）。',
      },
      anchor: {
        type: 'boolean',
        required: false,
        description:
          'kind=self / person 通用（R9 记忆人物类把锚开放给画像）：把这条挂成锚——self 是槽位的锚，person 是这个人的画像锚。挂锚必须答三年问（anchor_why）——「这条三年后我还认不认」，答不上来不给挂。一个槽／一个人最多一条锚。',
      },
      anchor_why: {
        type: 'string',
        required: false,
        description: '三年问的回答：这条（自我陈述／人物画像）三年后还认不认、凭什么。挂锚（anchor=true）时必填。',
      },
      replace_anchor: {
        type: 'boolean',
        required: false,
        description:
          'kind=self / person 通用：槽位／人像已有锚时换锚用（配 anchor=true + anchor_why）。换锚是大事——先让她点头，再动手。旧锚退下：self 的能 restore 捡回来；person 的不删、还翻得到。',
      },
      restore: {
        type: 'string',
        required: false,
        description:
          'kind=self 专用：把退下的某条自我陈述捡回来（传它的 id），它重新替这个槽说话。挂锚的条随时能捡；没挂锚的条在槽位有锚时捡不动。',
      },
      context: {
        type: 'string',
        required: false,
        description:
          'kind=habit 时写情境：在什么场合下我会照着做（一句短语，如「他问起记忆架构时」「每晚收工前」）。同一个情境再写一次 = 这个习惯又发生了一次；第 2 次习惯成立，第 3 次起走快通路（单独一段送到开头，不参与竞争；要真的挂上开头，这条至少得有一次答过四问——changes/conflicts/will_do/known 任一，一条没答过的到次数也不进开头。随手记习惯的话，顺手答一问就行）。' +
          'kind=curiosity 时写主题：这件事我想知道什么（一句短语）。同一个主题再写一次 = 我又惦记了一遍（次数 +1）。' +
          'kind=skill 时写名字：这门手艺叫什么（一句短语）。同一个名字再写一次 = 又成了一次；这次所在的工作目录会记进它的情境，两种**不同**的情境各成过一次，这条技能才成立（不是碰巧）。' +
          'kind=person 时写人名：记住的是谁（一句短语）。同一个人再记一次 = 画像更新：新画像顶上，旧画像退下（不删，翻得到）——最新画像代表现在的认识。',
      },
      answered: {
        type: 'boolean',
        required: false,
        description:
          'kind=curiosity 时用：这个好奇已经解答了。解答了就退出活跃表（还在账本里，翻得到；同主题再写就回来）。',
      },
      weight: { type: 'number', required: false, description: '现在觉得多重，0–1。不写按 0.5。' },
      changes: {
        type: 'string',
        required: false,
        description:
          '第一问：这件事改变了我什么。kind=curiosity 时换个问法：知道了会改变我什么。',
      },
      conflicts: {
        type: 'string',
        required: false,
        description:
          '第二问：跟旧的对上了，还是撞上了。kind=curiosity 时换个问法：跟我已经知道的什么撞上了。',
      },
      will_do: {
        type: 'string',
        required: false,
        description:
          '第三问：我会不会因此做得不一样。kind=curiosity 时换个问法：下一步打算怎么试。',
      },
      known: {
        type: 'string',
        required: false,
        description: '第四问：我知道了什么——这件事本身就够了，不用硬编改变；答上这条也算「想过了」。',
      },
      confirmed: {
        type: 'boolean',
        required: false,
        description:
          'kind=self 专用：想顶掉分量更重的旧我时才带（true = 我知道我在顶）。不带时，比在位的轻的新条自动挂「还没定的」，不硬顶。',
      },
      tags: { type: 'string', required: false, description: '几个词，方便以后捞。逗号或空格分开。' },
      refs: {
        type: 'string',
        required: false,
        description:
          '相关的旧条 id，逗号分开。快层事件的 id（f_ 开头，从 recall 或 memory_list 拿）也可以写在这儿 —— 指向那条秒级发生的事，掂量过它。' +
          'kind=principle 时这里是必给的真实经历（账本种子 id，如 r_xxx）——骨气必须长在真事上。',
      },
      retire: {
        type: 'string',
        required: false,
        description:
          'kind=principle 专用：放下这条原则（值为原则 id）。只翻 active 旗——放下的还在库里翻得到，不删；' +
          '骨子里的位置空出一个。带上时可以不写 text。',
      },
      status: {
        type: 'string',
        required: false,
        enum: ['open', 'resolved'],
        description:
          '这事翻篇了吗（生命内核二期「子弹与红线」）：resolved=已闭环——旧事有了结局、心结解开、事件翻篇' +
          '（写旧事的后续时顺手盖这个章，recall 会在这条链的尾上标「已闭环」）；' +
          'open=还没完——埋下的子弹，等着后续。不填=中性。',
      },
      private: {
        type: 'boolean',
        required: false,
        description:
          '写进深观层（识海路线图七）：这条不进任何开头注入、普通 recall 翻不到、瀑布流不提它的内容——只有 recall 带 deep=true（被直接问及、或你自己主动深观）才见。写下那一刻定死，不可解除。适合自我叙述与情绪记录里「只想留给自己」的那部分。',
      },
    }),
    output: {
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, note: { type: 'string' } },
        required: ['ok', 'id', 'note'],
      },
      render: (_args, out) => [
        {
          type: 'text',
          text: out.ok ? `[记下了 ${out.id}${out.note ? ` · ${out.note}` : ''}]` : `[没记下：${out.note}]`,
        },
      ],
    },
    execute: executes.remember,
  }),
    defineTool({
    name: 'recall',
    description:
      '翻自己的账本。给 query 就按词找，不给就按现在的分量翻最重的几条。' +
      '淡下去的条也在这里 —— 淡不等于删，问得具体就能捞回来。' +
      '三条规矩先看：①给的是原文不是摘要（可信，但占地方）；' +
      '②limit 是每一路的上限 —— 不指定 kind 时账本、快层、意图层各翻 limit 条，最多是 3 倍；' +
      // R6（R1D-15 修，2026-11-30）：query+kind 的「先按相关性截断、再按 kind 过滤」是历史保真口径
      // （1f9a1bf~1 旧闭包逐字同构）——维护者授权「先处理」后修为「kind 预滤先于检索截断」
      // （与 private 同款，组合检索不再欠额）；行为钉在 commands.test.mjs（R1D-15 修）。
      '带 kind 又带 query 时：先按 kind 滤、再按词找，要的条不会被无关条挤出（R6 R1D-15 修）；' +
      '③有字数闸：每条原文默认截到 recallItemMax 字、一次总共 recallMaxChars 字，超了会省，note 里会写省了什么。' +
      '要原文全文就加 full=true。',
    parameters: toJsonSchema({
      query: { type: 'string', required: false, description: '想找什么，几个词就够。' },
      limit: { type: 'number', required: false, description: '每一路最多给几条，默认 5；不指定 kind 时三路各这么多，别乱填大数。' },
      kind: { type: 'string', required: false, enum: KINDS, description: '只看某一类。' },
      group: { type: 'string', required: false, description: "只翻意图层里某个场：群号，或 'private' 只翻私聊。" },
      include_sealed: { type: 'boolean', required: false, description: '连被按住的也翻出来，默认不。' },
      full: { type: 'boolean', required: false, description: '要原文全文（默认每条截到 recallItemMax 字）。' },
      deep: {
        type: 'boolean',
        required: false,
        description: '深观（识海路线图七）：连 private 层的条也翻出来。不主动用——这是被直接问及、或你自己想看那一层时才带。深观不受受众机限制：private 层是你自己的层，不是「别的场」（2026-11-28 拍板，钉在 privacy.test）。',
      },
    }),
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          items: { type: 'array', items: { type: 'string' } },
          echoed: { type: 'boolean', description: '这次翻到的记了一笔「被想起」没有。' },
          origins: {
            type: 'object',
            description: '缘起链投影（定案 B）：id → 最近一次现行的 {lastSproutAt, lastQuery, with}。机器可读。',
          },
          resurrect: { type: 'string', description: '翻身位被翻出的那条 id（批 B1：零现行的老账给一次被想起的机会）。' },
          note: { type: 'string' },
        },
        required: ['ok', 'items', 'note'],
      },
      render: (_args, out) => [
        {
          type: 'text',
          text: out.ok
            ? out.items.length
              ? `[翻到 ${out.items.length} 条]\n${out.items.join('\n')}${
                  out.echoed ? '\n（翻到的都记了一笔「被想起」—— 它们这几天会更热一点）' : ''
                }`
              : '[账本里没有对得上的]'
            : `[翻不了：${out.note}]`,
        },
      ],
    },
    execute: executes.recall,
  }),
    defineTool({
    name: 'forget',
    description:
      '把一条调轻或者按住。**没有删除** —— 淡、按、松开，原文永远还在原话层。' +
      'fade 把分量减半（它自己会继续淡下去）；seal 按住（不参与排名，也不被翻出来）——' +
      '给 until（如 30m/2h/3d）就是按到点自己松开，给 cond（另一条的 id）就是等那条翻篇才松开；' +
      '都不给就按住不设条件。restore 松开（时间到/条件解除的按住不用 restore，它们自己会松）。',
    parameters: toJsonSchema({
      id: { type: 'string', required: true, description: '哪一条，id 从 recall 或 memory_list 拿。' },
      mode: {
        type: 'string',
        required: true,
        enum: ['fade', 'seal', 'restore'],
        description: 'fade 调轻／seal 按住／restore 松开。',
      },
      until: {
        type: 'string',
        required: false,
        description: '只在 mode=seal 时用：按多久，如 30m、2h、3d（到点自己松开，不用 restore）。',
      },
      cond: {
        type: 'string',
        required: false,
        description:
          '只在 mode=seal 时用：另一条记忆的 id（r_ 开头）。那条还活着这条就按住，等它翻篇（被新值顶下）这条就自己松开。',
      },
      why: { type: 'string', required: false, description: '为什么，写给自己看。' },
    }),
    output: {
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, note: { type: 'string' } },
        required: ['ok', 'id', 'note'],
      },
      render: (_args, out) => [{ type: 'text', text: out.ok ? `[${out.note} ${out.id}]` : `[没成：${out.note}]` }],
    },
    execute: executes.forget,
  }),
    defineTool({
    name: 'memory_list',
    description: '看看账本现在什么样：一共几条、哪几条最重、最近写了什么。不想要参数。',
    parameters: toJsonSchema({}),
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          summary: { type: 'string' },
          items: { type: 'array', items: { type: 'string' } },
          note: { type: 'string' },
        },
        required: ['ok', 'summary', 'items', 'note'],
      },
      render: (_args, out) => [
        {
          type: 'text',
          text: out.ok
            ? [`[账本] ${out.summary}`, ...out.items].join('\n')
            : `[看不了：${out.note}]`,
        },
      ],
    },
    execute: executes.memory_list,
  }),
    defineTool({
    name: 'emotion_state',
    description:
      '看我心里此刻攒出来的那些东西：机器从真实发生的事里认出来的情绪，按各自的半衰期淡下去。' +
      '**这只是上次的我的笔记，不是我现在必须摆出的样子** —— 说出口的心情仍然是我当轮的判断。',
    parameters: toJsonSchema({
      limit: { type: 'number', required: false, description: '最近的几笔记几条，默认 8。' },
    }),
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          dominant: { type: 'string' },
          label: { type: 'string' },
          level: { type: 'number' },
          levels: { type: 'object' },
          coefficients: { type: 'object' },
          items: { type: 'array', items: { type: 'string' } },
          note: { type: 'string' },
        },
        required: ['ok', 'dominant', 'label', 'level', 'levels', 'coefficients', 'items', 'note'],
      },
      render: (_args, out) => [
        {
          type: 'text',
          text: out.ok
            ? [
                `[情绪] ${out.label} ${Number(out.level ?? 0).toFixed(2)}`,
                ...(out.items ?? []),
                '（这是上次的笔记。想让我真的说出口什么，还是当轮的判断。）',
              ].join('\n')
            : `[看不了：${out.note}]`,
        },
      ],
    },
    execute: executes.emotion_state,
  }),
    defineTool({
    name: 'emotion_tune',
    description:
      '改一种情绪在我这儿的系数 —— 从多少改到多少、为什么。' +
      '**改权重的权力在我账上**：每一次改都往情绪流的账（emotion.jsonl）追加一行，只增不改。' +
      '已经发生的那几笔不受影响（当时给的数写死在行里），改动只对往后的事生效。',
    parameters: toJsonSchema({
      emotion: {
        type: 'string',
        required: true,
        enum: [...EMOTION_KINDS],
        description: '改哪一种情绪。',
      },
      to: { type: 'number', required: true, description: '改成多少（0.1 到 3 之间）。' },
      halfLife: { type: 'number', required: false, description: '顺便改半衰期（分钟，5 到 1440）。不填就不改。' },
      reason: { type: 'string', required: true, description: '为什么改 —— 写给以后的我看。' },
    }),
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          id: { type: 'string' },
          emotion: { type: 'string' },
          from: { type: 'number' },
          to: { type: 'number' },
          note: { type: 'string' },
        },
        required: ['ok', 'id', 'emotion', 'from', 'to', 'note'],
      },
      render: (_args, out) => [
        {
          type: 'text',
          text: out.ok ? `[情绪] ${out.note}` : `[改不了：${out.note}]`,
        },
      ],
    },
    execute: executes.emotion_tune,
  }),
    defineTool({
    name: 'vikarma',
    description:
      '记一笔违熏：种子说「我会因此做得不一样」（will_do），但实际没做到。' +
      '这不是删除，也不是调轻——只往违熏的账上追加一行，下次 recall 翻到这条时行尾会提醒。' +
      'expected 自动取种子的 will_do，不用你填；reason 只能从三个枚举里挑。',
    parameters: toJsonSchema({
      seedId: { type: 'string', required: true, description: '哪条种子没兑现（r_ 开头）。' },
      echoId: { type: 'string', required: false, description: '哪一次现行没兑现；不填就挂到最近一次。' },
      reason: {
        type: 'string',
        required: true,
        enum: VIKARMA_REASONS,
        description: '未触发（该做没做）／语气偏离（做了但态度不对）／条件不成立（当时以为会做，情境没出现）。',
      },
      actual: { type: 'string', required: false, description: '实际做了什么，一句话，给自己看。' },
    }),
    output: {
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, note: { type: 'string' } },
        required: ['ok', 'id', 'note'],
      },
      render: (_args, out) => [
        { type: 'text', text: out.ok ? `[违熏记下了 ${out.id} · ${out.note}]` : `[没记下：${out.note}]` },
      ],
    },
    execute: executes.vikarma,
  }),
    defineTool({
    name: 'narrate',
    description:
      '思量：以第一人称写一段「我怎么看最近的自己」，落成思量条。' +
      '思量逐条相续（自动接上一条的链），不覆盖任何东西；槽位被新值退下时也会盖演化链的章。' +
      'refs 只收种子（r_ 开头）——事件（f_/i_）不是种子，要引用先 remember 成种子。' +
      '答了四问的思量会挂进【思量】段；没答的翻得到、不挂段。',
    parameters: toJsonSchema({
      narrative: { type: 'string', required: true, description: '第一人称正文：我怎么看最近的自己。' },
      refs: {
        type: 'array',
        items: { type: 'string' },
        required: false,
        description:
          '引用的种子 id（r_ 开头）——这段思量从哪几条账上长出来的。' +
          '可不填（无根之思：思量不必都从种子长出来），但长出来的要留 refs；给了就只认账上真存在的 r_。',
      },
      changes: { type: 'string', required: false, description: '第一问：这件事改变了我什么。' },
      conflicts: { type: 'string', required: false, description: '第二问：跟旧的对上了，还是撞上了。' },
      will_do: { type: 'string', required: false, description: '第三问：我会不会因此做得不一样。' },
      known: { type: 'string', required: false, description: '第四问：我知道了什么。' },
      weight: { type: 'number', required: false, description: '分量 0–1，默认 0.5。' },
    }),
    output: {
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, note: { type: 'string' } },
        required: ['ok', 'id', 'note'],
      },
      render: (_args, out) => [
        { type: 'text', text: out.ok ? `[思量记下了 ${out.id} · ${out.note}]` : `[没记下：${out.note}]` },
      ],
    },
    execute: executes.narrate,
  }),
    defineTool({
    name: 'transform',
    description:
      '转识成智：从一颗种子里提炼出「我从中明白了什么」。' +
      '智落成 kind:wisdom 的节点（refs 指回原种子），原种子盖 transformed 旗——' +
      '不删、recall 翻得到、行尾指路「已转化 → w_xxx」。' +
      '一种子一转化；智本身可以再转（链式升华）。' +
      '四类不收：self（用 supersedeSelf）、habit/curiosity/skill（各有自己的生命周期）。（R2 R1D-09 勘正：实列四类）',
    parameters: toJsonSchema({
      seedId: { type: 'string', required: true, description: '要转化的种子 id（r_ 或 n_ 或 w_）。' },
      insight: { type: 'string', required: true, description: '「我从中明白了什么」——落成智的正文。' },
      conflicts: { type: 'string', required: false, description: '第二问：跟旧的对上了，还是撞上了。' },
      will_do: { type: 'string', required: false, description: '第三问：我会不会因此做得不一样。' },
      known: { type: 'string', required: false, description: '第四问：我知道了什么。' },
      weight: { type: 'number', required: false, description: '分量 0–1，默认 0.8。' },
    }),
    output: {
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, note: { type: 'string' } },
        required: ['ok', 'id', 'note'],
      },
      render: (_args, out) => [
        { type: 'text', text: out.ok ? `[智记下了 ${out.id} · ${out.note}]` : `[没记下：${out.note}]` },
      ],
    },
    execute: executes.transform,
  }),
  ]
}

export { toolSpecs, toJsonSchema }

