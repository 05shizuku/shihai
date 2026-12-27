/**
 * client.js —— 设置页里的「识海」那一节（浏览器半边）
 *
 * 为什么有这一半：宿主那半边只算数、写文件，界面得有个地方看。
 * 形态跟 dsh-body / dsh-fish 观测台一样：`settings.section`，在 App 内部同源
 * fetch `/dsh-remember/*`（cookie 天然带着），独立 HTML 页会被信任栅栏挡成 403。
 *
 * 2026-11-19 定案 E：按识的结构，不按考古层——
 *   识海（order 9.0）是唯一入口：三盏灯 → 桥/身总控块 → 总览（含总开关）
 *   → 五组（身心之间 / 感 / 记 / 我与思 / 界）→ 观测台 fold。
 *   旧的「记得」槽（order 9.6）退役。
 * 2026-11-28 视觉重设计：scoped CSS 注入（hover/focus/过渡/开关，内联样式做不到的）
 *   + 纯 SVG 可视化（账本构成环 / 激活度四路解剖条 / 情绪强度条 / 此刻时间线）——
 *   色彩全部走 dsw-alias 主题变量，深浅主题随宿主；逻辑层（表单/映射/路由）一字未动。
 * 2026-11-29 第二幕「识海星图」：总览升维成 Canvas 星海——每条记忆一颗星
 *   （亮度=激活、颜色=种类、大小=分量），四周 HUD（身体条/账本/星档案/时间线），
 *   深观层默认隐入背景。星图数据走 status.stars（服务端新增的最小字段集）。
 *
 * 刻意**不**提供「改某一条的分量」的入口：分量是我自己写下来的判断，
 * 要动就用 forget(mode)，那是账本的规矩，会留下痕迹。
 */
window.__ModuleLoader__.load({
  id: 'dsh-remember',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const { createElement: h, useCallback, useEffect, useRef, useState } = React

    const API = '/dsh-remember'
    const KIND_LABEL = {
      fact: '事实',
      decision: '决定',
      lesson: '教训',
      skill: '会了',
      open: '没结',
      self: '我',
      habit: '习惯',
      curiosity: '好奇',
      knowledge: '知识',
    }

    /** 快层事件的类目（身体那边写下来的），跟账本的 kind 不是一回事。 */
    const FAST_KIND_LABEL = {
      meal: '吃了一口',
      missed: '错过一顿',
      topup: '添了饭',
      mood: '心里动了一下',
      threshold: '身上到线',
      other: '有件事',
    }

    /** 意图层固定的 11 类（机器从聊天里认出来的「发生了什么」），枚举不变。 */
    const INTENT_KIND_LABEL = {
      farewell: '告别',
      greet: '招呼',
      praise: '夸',
      conflict: '顶嘴',
      criticize: '骂',
      invite: '邀',
      teach: '教我',
      ask: '问',
      agree: '认同',
      share: '分享',
      other: '其它',
    }

    /** 情绪流固定的七类（机器从真事里认出来的「我动了心」），枚举不变；calm 是都不够线时的样子。 */
    const EMOTION_KIND_LABEL = {
      warm: '被暖到',
      pleased: '高兴',
      curious: '好奇',
      tense: '紧绷',
      down: '低落',
      restless: '躁',
      lonely: '孤单',
      calm: '平静',
    }

    /** 情绪事件只来自三类真实流（跟 lib/emotion.js 的 recognizeEmotion 一个口径）。 */
    const EMOTION_SOURCE_LABEL = {
      intent: '群里的话',
      fast: '身体那边',
      recall: '账本被翻',
    }

    /** 感的 feel 词（定案 E 组二状态行）：永不报小数——情绪是感觉，不是指标。 */
    const FEEL_WORD = {
      warm: '心头有点暖',
      pleased: '心头有点亮',
      curious: '心头有点动',
      tense: '心头有点紧',
      down: '心头有点沉',
      restless: '心头有点躁',
      lonely: '心头有点空',
      calm: '平静',
    }

    // ---------------------------------------------------------------- 样式
    // 2026-11-28 重设计：注入一段 scoped CSS（内联样式做不了 hover/focus/过渡），
    // 色彩全部走 dsw-alias 主题变量 + 紫底兜底（README 徽章同款 #6c5ce7）——
    // 深浅主题都随宿主，识海自己只出结构与质感。
    const ACCENT = 'var(--dsw-alias-label-selected, #6c5ce7)'
    const SHIHAI_CSS = `
      .shihai { display:flex; flex-direction:column; gap:18px; color:var(--dsw-alias-label-primary); }
      .shihai-card { border:1px solid var(--dsw-alias-border-l2); border-radius:14px; padding:16px 18px;
        background:var(--dsw-alias-bg-l1, rgba(127,127,127,.045));
        display:flex; flex-direction:column; gap:10px; transition:border-color .18s ease; }
      .shihai-card:hover { border-color:var(--dsw-alias-border-l1, var(--dsw-alias-border-l2)); }
      .shihai-hero { background:linear-gradient(135deg, rgba(108,92,231,.10), rgba(108,92,231,.02) 60%),
        var(--dsw-alias-bg-l1, rgba(127,127,127,.045)); }
      .shihai-title { margin:0; font-size:20px; font-weight:650; letter-spacing:.04em; display:flex; align-items:baseline; gap:10px; }
      .shihai-title .en { font-size:12px; font-weight:500; letter-spacing:.18em; color:var(--dsw-alias-label-tertiary); text-transform:uppercase; }
      .shihai-sub { margin:0; color:var(--dsw-alias-label-tertiary); font-size:12.5px; line-height:19px; }
      .shihai-kicker { margin:0; font-size:11px; font-weight:700; letter-spacing:.16em; text-transform:uppercase;
        color:var(--dsw-alias-label-tertiary); display:flex; align-items:center; gap:8px; }
      .shihai-kicker::before { content:''; width:3px; height:12px; border-radius:2px; background:${ACCENT}; opacity:.85; }
      .shihai-fold-head { cursor:pointer; user-select:none; display:flex; align-items:center; gap:10px;
        padding:9px 12px; margin:-6px -8px 2px; border-radius:10px; transition:background .15s ease; }
      .shihai-fold-head:hover { background:var(--dsw-alias-bg-l2, rgba(127,127,127,.08)); }
      .shihai-chevron { color:var(--dsw-alias-label-tertiary); transition:transform .18s ease; font-size:11px; width:12px; text-align:center; }
      .shihai-fold.open .shihai-chevron { transform:rotate(90deg); }
      .shihai-fold-body { display:flex; flex-direction:column; gap:12px; padding:4px 2px 2px; }
      .shihai-btn { font-size:13px; padding:6px 14px; border-radius:9px; border:1px solid var(--dsw-alias-border-l2);
        background:transparent; color:inherit; cursor:pointer; transition:all .15s ease; }
      .shihai-btn:hover { border-color:var(--dsw-alias-border-l1, var(--dsw-alias-border-l2)); background:var(--dsw-alias-bg-l2, rgba(127,127,127,.08)); }
      .shihai-btn:disabled { opacity:.55; cursor:default; }
      .shihai-btn-primary { background:${ACCENT}; border-color:transparent; color:#fff; font-weight:600; }
      .shihai-btn-primary:hover { background:${ACCENT}; opacity:.88; }
      .shihai-input { font-size:13px; padding:5px 9px; border-radius:8px; border:1px solid var(--dsw-alias-border-l2);
        background:var(--dsw-alias-bg-l1, transparent); color:inherit; transition:border-color .15s ease, box-shadow .15s ease; }
      .shihai-input:focus { outline:none; border-color:${ACCENT}; box-shadow:0 0 0 2.5px rgba(108,92,231,.18); }
      .shihai-area { font-size:12.5px; padding:6px 9px; border-radius:8px; border:1px solid var(--dsw-alias-border-l2);
        background:var(--dsw-alias-bg-l1, transparent); color:inherit; resize:vertical; font-family:inherit;
        transition:border-color .15s ease, box-shadow .15s ease; }
      .shihai-area:focus { outline:none; border-color:${ACCENT}; box-shadow:0 0 0 2.5px rgba(108,92,231,.18); }
      .shihai-switch { position:relative; display:inline-block; width:34px; height:20px; flex:none; }
      .shihai-switch input { opacity:0; width:0; height:0; position:absolute; }
      .shihai-switch .track { position:absolute; inset:0; border-radius:999px; cursor:pointer;
        background:var(--dsw-alias-bg-l2, rgba(127,127,127,.25)); border:1px solid var(--dsw-alias-border-l2);
        transition:background .18s ease, border-color .18s ease; }
      .shihai-switch .track::after { content:''; position:absolute; top:2px; left:2px; width:14px; height:14px;
        border-radius:999px; background:var(--dsw-alias-label-primary, #fff); transition:transform .18s ease; box-shadow:0 1px 3px rgba(0,0,0,.25); }
      .shihai-switch input:checked + .track { background:${ACCENT}; border-color:transparent; }
      .shihai-switch input:checked + .track::after { transform:translateX(14px); background:#fff; }
      .shihai-switch input:disabled + .track { opacity:.5; cursor:default; }
      .shihai-chip { display:inline-flex; align-items:center; gap:6px; padding:2px 10px; border-radius:999px;
        border:1px solid var(--dsw-alias-border-l2); font-size:12px; line-height:20px;
        background:var(--dsw-alias-bg-l1, rgba(127,127,127,.05)); }
      .shihai-dot { width:8px; height:8px; border-radius:999px; flex:none; display:inline-block; }
      .shihai-pill { display:inline-flex; gap:8px; align-items:center; border:1px solid var(--dsw-alias-border-l2);
        border-radius:999px; padding:4px 13px; font-size:12.5px; background:var(--dsw-alias-bg-l1, rgba(127,127,127,.05)); }
      .shihai-item { display:flex; flex-direction:column; gap:3px; padding:8px 0; border-top:1px solid var(--dsw-alias-border-l2); }
      .shihai-item:first-child { border-top:none; }
      .shihai-log { margin:0; padding:10px 12px; border-radius:10px; background:var(--dsw-alias-bg-l2, rgba(127,127,127,.08));
        font-size:12px; line-height:18px; white-space:pre-wrap; word-break:break-all; max-height:200px; overflow:auto;
        font-family:ui-monospace, SFMono-Regular, Consolas, monospace; }
      .shihai-pre { margin:0; padding:12px 14px; border-radius:10px; border:1px dashed var(--dsw-alias-border-l2);
        background:var(--dsw-alias-bg-l2, rgba(127,127,127,.07)); font-size:12.5px; line-height:20px;
        white-space:pre-wrap; word-break:break-word; }
      .shihai-kv { display:grid; grid-template-columns:auto 1fr; gap:5px 16px; font-size:13px; line-height:20px; }
      .shihai-k { color:var(--dsw-alias-label-tertiary); white-space:nowrap; }
      .shihai-v { word-break:break-all; }
      .shihai-row { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
      .shihai-meta { color:var(--dsw-alias-label-tertiary); font-size:11.5px; line-height:17px; }
      .shihai-text { font-size:13px; line-height:20px; word-break:break-word; }
      .shihai-err { color:var(--dsw-alias-label-error, #c0392b); font-size:12.5px; line-height:19px; margin:0; }
      .shihai-ok { color:var(--dsw-alias-label-tertiary); font-size:12px; margin:0; }
      .shihai-mono { font-family:ui-monospace, SFMono-Regular, Consolas, monospace; font-size:12px; }
      .shihai-divider { border:none; border-top:1px solid var(--dsw-alias-border-l2); margin:4px 0; }
      .shihai-statrow { display:flex; gap:8px; flex-wrap:wrap; }
    `

    /** scoped 样式只注入一次（两个 section 都会渲染，id 兜重）。 */
    function ShihaiStyle() {
      return h('style', { key: 'shihai-css', id: 'shihai-css' }, SHIHAI_CSS)
    }

    const C = {
      wrap: { className: 'shihai' },
      h2: { className: 'shihai-title' },
      sub: { className: 'shihai-sub' },
      card: { className: 'shihai-card' },
      cardTitle: { className: 'shihai-kicker' },
      kv: { className: 'shihai-kv' },
      k: { className: 'shihai-k' },
      v: { className: 'shihai-v' },
      row: { className: 'shihai-row' },
      input: { className: 'shihai-input' },
      area: { className: 'shihai-area' },
      mono: { className: 'shihai-mono' },
      item: { className: 'shihai-item' },
      meta: { className: 'shihai-meta' },
      text: { className: 'shihai-text' },
      log: { className: 'shihai-log' },
      section: { className: 'shihai-pre' },
      btn: { className: 'shihai-btn' },
      btnPrimary: { className: 'shihai-btn shihai-btn-primary' },
      err: { className: 'shihai-err' },
      ok: { className: 'shihai-ok' },
    }

    /** 状态圆点：ok=紫、warn=琥珀、down=灰——颜色是状态，不是装饰。 */
    function Dot({ ok, warn } = {}) {
      const color = warn ? 'var(--dsw-alias-label-warning, #e0a83c)' : ok ? ACCENT : 'var(--dsw-alias-label-tertiary, #999)'
      return h('span', { className: 'shihai-dot', style: { background: color, boxShadow: ok ? `0 0 0 3px rgba(108,92,231,.15)` : 'none' } })
    }

    /** 开关（CSS 画的那种）：label 包 input，track 用兄弟选择器变色。 */
    function Switch({ checked, onChange, disabled, label, title } = {}) {
      return h('label', { className: 'shihai-row', style: { gap: 8, fontSize: 13, cursor: disabled ? 'default' : 'pointer' }, title },
        h('span', { className: 'shihai-switch' },
          h('input', { type: 'checkbox', checked: !!checked, disabled: !!disabled, onChange: (e) => onChange && onChange(e) }),
          h('span', { className: 'track' })),
        label != null ? h('span', null, label) : null,
      )
    }

    /** 小徽章：数值型的一眼可读（children 直传——数组也行）。 */
    function Chip(children) {
      return h('span', { className: 'shihai-chip' }, children)
    }

    // ---------------------------------------------------------------- 可视化（纯 SVG/CSS，零依赖）
    // 2026-11-28 设计升级：账本构成环 / 激活度解剖条 / 情绪强度条 / 此刻时间线——
    // 「哪一路在起作用」「账本的形状」「心里的天气」都画出来，不靠读数。

    /** 识海的情绪色（与本文件 EMOTION_KIND_LABEL 同族，环形/条形共用）。 */
    const EMOTION_COLOR = {
      warm: '#e17055', pleased: '#fdcb6e', curious: '#6c5ce7', tense: '#d63031',
      down: '#0984e3', restless: '#e84393', lonely: '#636e72', calm: '#b2bec3',
    }
    /** 账本 kind 的配色（donut 用）。 */
    const KIND_COLOR = {
      fact: '#6c5ce7', decision: '#0984e3', lesson: '#00b894', skill: '#fdcb6e',
      open: '#e17055', self: '#e84393', habit: '#636e72', curiosity: '#a29bfe',
      knowledge: '#74b9ff',
    }

    /** 甜甜圈：parts = [{label, value, color}]；中心数字 = 总数。纯 SVG，零依赖。 */
    function Donut({ parts, size = 96, stroke = 15 } = {}) {
      const list = (Array.isArray(parts) ? parts : []).filter((p) => Number(p?.value) > 0)
      const total = list.reduce((a, p) => a + Number(p.value), 0)
      const r = (size - stroke) / 2
      const c = 2 * Math.PI * r
      let acc = 0
      const segs = list.map((p, i) => {
        const frac = total > 0 ? Number(p.value) / total : 0
        const dash = frac * c
        const el = h('circle', {
          key: `seg-${i}`, cx: size / 2, cy: size / 2, r, fill: 'none',
          stroke: p.color, strokeWidth: stroke,
          strokeDasharray: `${Math.max(0, dash - 1)} ${c - Math.max(0, dash - 1)}`,
          strokeDashoffset: -acc, strokeLinecap: 'butt',
        })
        acc += dash
        return el
      })
      return h('svg', { width: size, height: size, style: { flex: 'none' } },
        h('circle', { cx: size / 2, cy: size / 2, r, fill: 'none', stroke: 'var(--dsw-alias-border-l2)', strokeWidth: stroke }),
        ...segs,
        h('text', { x: '50%', y: '50%', textAnchor: 'middle', dy: '.38em', fontSize: 16, fontWeight: 650, fill: 'var(--dsw-alias-label-primary)' }, String(total)),
      )
    }

    /** 激活度解剖条：四路堆叠（分量/新近/契合/复现）——「哪一路在起作用」画出来。 */
    const AXIS_META = [
      { key: 'weight', label: '分量淡', color: '#6c5ce7' },
      { key: 'recency', label: '新近', color: '#00b894' },
      { key: 'fit', label: '契合', color: '#0984e3' },
      { key: 'repeat', label: '复现', color: '#fdcb6e' },
    ]
    function AxisBar({ axes, width = 150 } = {}) {
      const W = width
      const segs = []
      let x = 0
      for (const a of AXIS_META) {
        const w = Math.max(0, (Number(axes?.[a.key]) || 0) * W)
        segs.push(h('rect', { key: a.key, x, y: 0, width: Math.max(0, w - 1), height: 9, rx: 2.5, fill: a.color, opacity: .9 }))
        x += w
      }
      return h('svg', { width: W, height: 9, style: { flex: 'none', borderRadius: 5 } }, ...segs)
    }
    function AxisLegend() {
      return h('div', { className: 'shihai-row', style: { gap: 12 } },
        ...AXIS_META.map((a) => h('span', { key: a.key, className: 'shihai-row', style: { gap: 5, fontSize: 11.5 } },
          h('span', { className: 'shihai-dot', style: { background: a.color, width: 7, height: 7 } }),
          a.label)))
    }

    /** 情绪强度条：七类的 level 横条（同伴的仪表——形状直观，数字保留在行尾）。 */
    function LevelBars({ levels } = {}) {
      const rows = Object.entries(levels && typeof levels === 'object' ? levels : {})
        .filter(([k, v]) => k !== 'calm' && Number(v) > 0.001)
        .sort((a, b) => Number(b[1]) - Number(a[1]))
      if (!rows.length) return h('p', { className: 'shihai-sub' }, '此刻没有成形的情绪（都淡到线下了）。')
      const W = 180
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
        ...rows.map(([k, v]) => {
          const frac = Math.max(0, Math.min(1, Number(v)))
          return h('div', { key: k, className: 'shihai-row', style: { gap: 8 } },
            h('span', { className: 'shihai-meta', style: { width: 52, textAlign: 'right' } }, EMOTION_KIND_LABEL[k] ?? k),
            h('svg', { width: W, height: 8, style: { borderRadius: 4, flex: 'none' } },
              h('rect', { x: 0, y: 0, width: W, height: 8, rx: 4, fill: 'var(--dsw-alias-bg-l2, rgba(127,127,127,.15))' }),
              h('rect', { x: 0, y: 0, width: Math.max(2, frac * W), height: 8, rx: 4, fill: EMOTION_COLOR[k] || ACCENT, opacity: .9 })),
            h('span', { className: 'shihai-meta', style: { width: 30 } }, num(frac, 2)),
          )
        }))
    }

    /** 此刻时间线：快层/意图/情绪三路 recent 合并，按时间倒序的一根竖线。 */
    function Timeline({ items } = {}) {
      const list = (Array.isArray(items) ? items : []).slice(0, 10)
      if (!list.length) return h('p', { className: 'shihai-sub' }, '最近还没有真事落下来。')
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 0 } },
        ...list.map((x, i) => h('div', { key: `tl-${x.id}-${i}`, style: { display: 'flex', gap: 10, alignItems: 'flex-start' } },
          h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', flex: 'none', paddingTop: 5 } },
            h('span', { className: 'shihai-dot', style: { background: x.color, width: 9, height: 9 } }),
            i < list.length - 1 ? h('span', { style: { width: 1, flex: 1, minHeight: 14, background: 'var(--dsw-alias-border-l2)' } }) : null),
          h('div', { style: { paddingBottom: i < list.length - 1 ? 10 : 0 } },
            h('div', { className: 'shihai-text', style: { fontSize: 12.5 } }, x.text),
            h('div', { className: 'shihai-meta' }, `${x.kindLabel}${x.when ? ` · ${x.when}` : ''}`)),
        )))
    }

    // ---------------------------------------------------------------- 识海星图（Canvas 2D，零依赖）
    // 2026-11-29 视觉重设计第二幕：每条记忆 = 一颗星——亮度=激活度、颜色=种类、大小=分量；
    // 被按住的暗淡；深观层默认隐入背景（不透明性：连星图也藏）。位置由 id 哈希确定性导出
    // （按 kind 分臂成旋涡）——5 秒轮询重渲染，星星不跳。悬停看是谁，点击看档案。
    function starSeed(id) {
      let hh = 2166136261
      for (const ch of String(id ?? '')) { hh ^= ch.charCodeAt(0); hh = Math.imul(hh, 16777619) }
      return hh >>> 0
    }
    function starPos(star, kindIndex, kindCount, R) {
      const seed = starSeed(star.id)
      const r01 = (seed % 10000) / 10000
      const r02 = ((seed >>> 9) % 10000) / 10000
      const arm = (kindIndex / Math.max(1, kindCount)) * Math.PI * 2
      const angle = arm + (r01 - 0.5) * 2.4
      const act = Math.max(0, Math.min(1, Number(star.activation) || 0))
      const radius = R * (0.16 + (1 - act) * 0.78) * (0.8 + r02 * 0.4)
      return { angle, radius, phase: r01 * Math.PI * 2 }
    }

    /** HUD 横条（星图面板里用——面板永远是深夜底色，字色固定不随主题）。 */
    function HudBar({ label, frac, color, text } = {}) {
      const f = Math.max(0, Math.min(1, Number(frac) || 0))
      return h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 7 } },
        h('span', { style: { width: 34, color: '#8fa0c9', fontSize: 11, flex: 'none' } }, label),
        h('div', { style: { flex: 1, height: 6, borderRadius: 3, background: 'rgba(255,255,255,.09)', overflow: 'hidden' } },
          h('div', { style: { width: `${f * 100}%`, height: '100%', borderRadius: 3, background: color } })),
        h('span', { style: { width: 40, color: '#8fa0c9', fontSize: 10.5, textAlign: 'right', flex: 'none' } }, text))
    }

    function ShihaiSky({ stars, selectedId, onSelect, showPrivate, height = 520 } = {}) {
      const wrapRef = useRef(null)
      const canvasRef = useRef(null)
      const [hover, setHover] = useState(null)
      const dataRef = useRef({ stars: stars ?? [], selectedId, showPrivate })
      dataRef.current = { stars: stars ?? [], selectedId, showPrivate }
      const frameRef = useRef({ projected: [] })
      const hoverRef = useRef(null)
      const rotRef = useRef(0)
      const lastTsRef = useRef(0)
      const draggingRef = useRef(false)

      useEffect(() => {
        const canvas = canvasRef.current
        const wrap = wrapRef.current
        if (!canvas || !wrap) return
        const ctx = canvas.getContext('2d')
        let raf = 0
        const draw = (ts) => {
          const dpr = Math.min(2, window.devicePixelRatio || 1)
          const w = Math.max(320, wrap.clientWidth)
          if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(height * dpr)) {
            canvas.width = Math.floor(w * dpr)
            canvas.height = Math.floor(height * dpr)
            canvas.style.width = `${w}px`
            canvas.style.height = `${height}px`
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          const cx = w / 2
          const cy = height / 2
          const g = ctx.createRadialGradient(cx, cy, 20, cx, cy, Math.max(w, height) * 0.75)
          g.addColorStop(0, '#131e3c')
          g.addColorStop(0.55, '#0a1226')
          g.addColorStop(1, '#070b18')
          ctx.fillStyle = g
          ctx.fillRect(0, 0, w, height)
          const { stars: list, selectedId: selId, showPrivate: reveal } = dataRef.current
          const kindsArr = Object.keys(KIND_LABEL)
          const kindCount = kindsArr.length
          const R = Math.min(w, height) * 0.47
          const dt = lastTsRef.current ? Math.min(120, (ts || 0) - lastTsRef.current) : 16
      lastTsRef.current = ts || 0
      // 自转增量直接写 cam.rotY——投影吃的就是它（rotRef 是 2D 遗留，不再中转）
      if (!draggingRef.current) rotRef.current += dt * 0.00008
      const rot = rotRef.current
          // 远景尘星（种子固定——不随数据变，只随旋涡慢转）
          for (let i = 0; i < 90; i++) {
            const sd = starSeed(`dust-${i}`)
            const rr = (sd % 1000) / 1000
            const aa = (((sd >>> 5) % 1000) / 1000) * Math.PI * 2 + rot * 0.4
            const dd = Math.min(w, height) * (0.06 + rr * 0.55)
            ctx.globalAlpha = 0.10 + ((sd >>> 11) % 100) / 100 * 0.12
            ctx.fillStyle = '#9fb3ff'
            ctx.beginPath()
            ctx.arc(cx + Math.cos(aa) * dd, cy + Math.sin(aa) * dd * 0.8, 0.8, 0, Math.PI * 2)
            ctx.fill()
          }
          ctx.globalAlpha = 1
          const projected = []
          for (const st of list) {
            if (st.private && !reveal) continue
            const kIdx = Math.max(0, kindsArr.indexOf(st.kind))
            const pos = starPos(st, kIdx, kindCount, R)
            const a = pos.angle + rot
            const x = cx + Math.cos(a) * pos.radius
            const y = cy + Math.sin(a) * pos.radius * 0.8
            const dead = st.sealed || st.faded || st.superseded
            const act = Math.max(0, Math.min(1, Number(st.activation) || 0))
            const tw = 0.84 + 0.16 * Math.sin((ts || 0) * 0.0011 + pos.phase)
            const size = dead ? 1.3 : 1.7 + Number(st.weight) * 3.1
            const alpha = dead ? 0.22 : Math.min(1, (0.4 + act * 0.6) * tw)
            const color = dead ? '#5b6478' : (KIND_COLOR[st.kind] || ACCENT)
            ctx.globalAlpha = alpha
            if (!dead) { ctx.shadowColor = color; ctx.shadowBlur = 5 + act * 11 }
            ctx.fillStyle = color
            ctx.beginPath()
            ctx.arc(x, y, size, 0, Math.PI * 2)
            ctx.fill()
            ctx.shadowBlur = 0
            ctx.globalAlpha = 1
            if (st.id === selId) {
              ctx.strokeStyle = ACCENT
              ctx.lineWidth = 1.5
              ctx.beginPath()
              ctx.arc(x, y, size + 6, 0, Math.PI * 2)
              ctx.stroke()
            }
            projected.push({ star: st, x, y, r: Math.max(9, size + 7) })
          }
          frameRef.current.projected = projected
          raf = requestAnimationFrame(draw)
        }
        raf = requestAnimationFrame(draw)
        return () => cancelAnimationFrame(raf)
      }, [height])

      const pick = (e) => {
        const canvas = canvasRef.current
        if (!canvas) return null
        const rect = canvas.getBoundingClientRect()
        const mx = e.clientX - rect.left
        const my = e.clientY - rect.top
        let best = null
        let bestD = 16
        for (const p of frameRef.current.projected) {
          const d = Math.hypot(p.x - mx, p.y - my)
          if (d <= bestD) { bestD = d; best = p }
        }
        return best
      }
      return h('div', { ref: wrapRef, style: { position: 'relative', borderRadius: 14, overflow: 'hidden', border: '1px solid rgba(108,92,231,.35)' } },
        h('canvas', {
          ref: canvasRef,
          style: { display: 'block', cursor: 'pointer' },
        onMouseMove: (e) => {
          const p = pick(e)
          hoverRef.current = p ? p.star : null
          setHover(p ? { star: p.star, x: p.x, y: p.y } : null)
        },
        onMouseLeave: () => {
          hoverRef.current = null
          setHover(null)
        },
          onClick: (e) => {
            const p = pick(e)
            if (p && onSelect) onSelect(p.star)
          },
        }),
        hover
          ? h('div', {
            style: {
              position: 'absolute', left: Math.min(hover.x + 14, (wrapRef.current?.clientWidth ?? 400) - 190), top: Math.max(6, hover.y - 34),
              background: 'rgba(7,11,24,.92)', border: '1px solid rgba(108,92,231,.5)', borderRadius: 8,
              padding: '6px 10px', color: '#dfe6ff', fontSize: 11.5, pointerEvents: 'none', maxWidth: 180,
            },
          },
            h('div', { className: 'shihai-mono', style: { color: '#9fb3ff' } }, hover.star.id),
            h('div', null, `${KIND_LABEL[hover.star.kind] ?? hover.star.kind} · 分量 ${hover.star.weight} · 激活 ${hover.star.activation}`),
            h('div', { style: { color: '#8fa0c9' } }, hover.star.sealed ? '被按住了' : hover.star.private ? '深观层' : hover.star.thought ? '带判断' : '原话一条'))
          : null,
      )
    }

    function fmtWhen(iso) {
      if (!iso) return '还没发生'
      const t = new Date(iso)
      if (Number.isNaN(t.getTime())) return String(iso)
      const p = (n) => String(n).padStart(2, '0')
      return `${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}`
    }

    function fmtAge(ms) {
      const n = Number(ms)
      if (!Number.isFinite(n) || n < 0) return '—'
      const m = Math.round(n / 60000)
      if (m < 60) return `${m} 分钟`
      const hh = Math.floor(m / 60)
      const mm = m % 60
      if (hh < 24) return `${hh} 小时 ${mm} 分`
      return `${Math.floor(hh / 24)} 天 ${hh % 24} 小时`
    }

    function num(v, digits = 2) {
      const n = Number(v)
      return Number.isFinite(n) ? n.toFixed(digits) : '—'
    }

    function card(title, ...children) {
      return h('div', { style: C.card }, h('h3', { style: C.cardTitle }, title), ...children.filter(Boolean))
    }

    function kv(pairs) {
      return h('div', { style: C.kv }, ...pairs.filter(Boolean).flatMap(([k, v]) => [
        h('span', { key: `k-${k}`, style: C.k }, k),
        h('span', { key: `v-${k}`, style: C.v }, v),
      ]))
    }

    /** 折叠区：整行可点、chevron 会转、hover 有底——首屏只留最常用的。 */
    function foldSection(title, hint, open, onToggle, ...children) {
      return h('div', { className: open ? 'shihai-card shihai-fold open' : 'shihai-card shihai-fold' },
        h('div', { className: 'shihai-fold-head', onClick: onToggle },
          h('span', { className: 'shihai-chevron' }, '▶'),
          h('span', { style: { fontSize: 13.5, fontWeight: 600 } }, title),
          hint ? h('span', { className: 'shihai-meta' }, hint) : null),
        open
          ? h('div', { className: 'shihai-fold-body' }, ...children.filter(Boolean))
          : null)
    }

    // ---------------------------------------------------------------- 表单
    const emptyForm = () => ({
      enabled: true,
      targetRoot: '',
      allowRoots: '',
      denyRoots: '',
      injectLimit: '3',
      openLimit: '2',
      maxChars: '900',
      sectionOrder: '8720',
      maxTextLength: '2000',
      recallMaxChars: '8000',
      recallItemMax: '400',
      companionName: '',
      selfEnabled: true,
      selfSectionOrder: '8660',
      selfMaxChars: '400',
      unsettledEnabled: true,
      unsettledSectionOrder: '8665',
      unsettledMaxChars: '240',
      habitEnabled: true,
      habitSectionOrder: '8680',
      habitMaxChars: '320',
      habitLimit: '3',
      curiosityEnabled: true,
      curiositySectionOrder: '8670',
      curiosityMaxChars: '320',
      curiosityLimit: '3',
      knowledgeEnabled: true,
      knowledgeSectionOrder: '8676',
      knowledgeMaxChars: '480',
      knowledgeSectionLimit: '8',
      obsessionEnabled: true,
      obsessionMinAgeDays: '7',
      obsessionLimit: '2',
      obsessionSectionOrder: '8666',
      obsessionMaxChars: '240',
      wishesEnabled: true,
      wishesLimit: '3',
      wishesSectionOrder: '8667',
      wishesMaxChars: '320',
      wanderEnabled: false,
      wanderEveryMinutes: '180',
      wanderMinAgeHours: '48',
      wanderDailyCap: '4',
      wanderShareEnabled: false,
      wanderShareMinWeight: '0.45',
      wanderShareDailyCap: '1',
      wanderShareSessionId: '',
      wanderShareCwd: '',
      wanderShareQueueFile: '',
      sleepReplayEnabled: false,
      sleepReplayStartHour: '2',
      sleepReplayEndHour: '5',
      sleepReplayMinAgeDays: '7',
      sleepReplayMinItems: '5',
      sleepReplayMaxItems: '8',
      sleepReplayRecolorEnabled: false,
      sleepReplayRecolorMinWeight: '0.5',
      sleepReplayRecolorMax: '2',
      sleepReplaySoothEnabled: true,
      sleepReplaySoothMinAgeDays: '30',
      sleepReplaySoothMax: '1',
      sleepReplayShareEnabled: false,
      sleepReplayShareMinWeight: '0.45',
      sleepReplayShareDailyCap: '1',
      fastEnabled: true,
      fastSource: '',
      bodyDir: '', // R6 顺延（R1A-06）：身体家目录（留空 = 默认 .dsh-body；改后重载生效）
      fastMaxEvents: '500',
      intentEnabled: true,
      intentSource: '',
      intentMaxEvents: '2000',
      emotionEnabled: true,
      emotionTickMinutes: '1',
      emotionSectionEnabled: false,
      emotionSectionOrder: '8710',
      emotionMaxChars: '200',
      wakeEnabled: true,
      wakeSessionId: '',
      wakeCooldownMinutes: '30',
      streamEnabled: true,
      streamSectionOrder: '8715',
      streamSectionMaxChars: '360',
      recallOrigin: true,
      sproutBodyEnabled: true,
      sproutBodyMinLevel: '0.5',
      sproutBodyCooldownMinutes: '10',
      sproutBodyDailyCap: '3',
      sproutBodyFeelCooldownMinutes: '30',
      sproutBodyDailyTotalCap: '12',
      narrationEnabled: true,
      narrationIntervalDays: '7',
      narrationSectionOrder: '8662',
      narrationSectionMaxChars: '320',
      recallAudience: 'off',
      conditionsEnabled: true, // R2（R1D-08）：EDITABLE 白名单里的待众缘生产闸补进表单三件套
      debug: false,
    })

    /** 多行文本 → 路径数组（也认逗号和分号）。 */
    function splitPaths(v) {
      return String(v ?? '')
        .split(/[\n,;，；]+/) // 全角也认（批 D3）：与服务端 config.js 同一口径
        .map((s) => s.trim())
        .filter(Boolean)
    }

    /** 表单里放隔离路径的那一行，读成数组。 */
    function rootsOf(form) {
      return splitPaths(form?.denyRoots)
    }

    /** 勾上／取消一个路径，返回新的多行文本。 */
    function toggleRoot(text, path) {
      const roots = splitPaths(text)
      const i = roots.indexOf(path)
      if (i >= 0) roots.splice(i, 1)
      else roots.push(path)
      return roots.join('\n')
    }

    function formFrom(status) {
      const cfg = status?.config?.effective ?? {}
      const roots = Array.isArray(cfg.allowRoots) ? cfg.allowRoots : []
      const deny = Array.isArray(cfg.denyRoots) ? cfg.denyRoots : []
      return {
        enabled: Boolean(cfg.enabled),
        targetRoot: String(cfg.targetRoot ?? ''),
        allowRoots: roots.join('\n'),
        denyRoots: deny.join('\n'),
        injectLimit: String(cfg.injectLimit ?? ''),
        openLimit: String(cfg.openLimit ?? ''),
        maxChars: String(cfg.maxChars ?? ''),
        sectionOrder: String(cfg.sectionOrder ?? ''),
        maxTextLength: String(cfg.maxTextLength ?? ''),
        recallMaxChars: String(cfg.recallMaxChars ?? '8000'),
        recallItemMax: String(cfg.recallItemMax ?? '400'),
        companionName: String(cfg.companionName ?? ''),
        selfEnabled: cfg.selfEnabled !== false,
        selfSectionOrder: String(cfg.selfSectionOrder ?? ''),
        selfMaxChars: String(cfg.selfMaxChars ?? ''),
        unsettledEnabled: cfg.unsettledEnabled !== false,
        unsettledSectionOrder: String(cfg.unsettledSectionOrder ?? ''),
        unsettledMaxChars: String(cfg.unsettledMaxChars ?? ''),
        habitEnabled: cfg.habitEnabled !== false,
        habitSectionOrder: String(cfg.habitSectionOrder ?? ''),
        habitMaxChars: String(cfg.habitMaxChars ?? ''),
        habitLimit: String(cfg.habitLimit ?? ''),
        curiosityEnabled: cfg.curiosityEnabled !== false,
        curiositySectionOrder: String(cfg.curiositySectionOrder ?? ''),
        curiosityMaxChars: String(cfg.curiosityMaxChars ?? ''),
        curiosityLimit: String(cfg.curiosityLimit ?? ''),
        knowledgeEnabled: cfg.knowledgeEnabled !== false,
        knowledgeSectionOrder: String(cfg.knowledgeSectionOrder ?? ''),
        knowledgeMaxChars: String(cfg.knowledgeMaxChars ?? ''),
        knowledgeSectionLimit: String(cfg.knowledgeSectionLimit ?? ''),
        obsessionEnabled: cfg.obsessionEnabled !== false,
        obsessionMinAgeDays: String(cfg.obsessionMinAgeDays ?? '7'),
        obsessionLimit: String(cfg.obsessionLimit ?? '2'),
        obsessionSectionOrder: String(cfg.obsessionSectionOrder ?? '8666'),
        obsessionMaxChars: String(cfg.obsessionMaxChars ?? '240'),
        wishesEnabled: cfg.wishesEnabled !== false,
        wishesLimit: String(cfg.wishesLimit ?? '3'),
        wishesSectionOrder: String(cfg.wishesSectionOrder ?? '8667'),
        wishesMaxChars: String(cfg.wishesMaxChars ?? '320'),
        wanderEnabled: cfg.wanderEnabled === true,
        wanderEveryMinutes: String(cfg.wanderEveryMinutes ?? '180'),
        wanderMinAgeHours: String(cfg.wanderMinAgeHours ?? '48'),
        wanderDailyCap: String(cfg.wanderDailyCap ?? '4'),
        wanderShareEnabled: cfg.wanderShareEnabled === true,
        wanderShareMinWeight: String(cfg.wanderShareMinWeight ?? '0.45'),
        wanderShareDailyCap: String(cfg.wanderShareDailyCap ?? '1'),
        wanderShareSessionId: String(cfg.wanderShareSessionId ?? ''),
        wanderShareCwd: String(cfg.wanderShareCwd ?? ''),
        wanderShareQueueFile: String(cfg.wanderShareQueueFile ?? ''),
        sleepReplayEnabled: cfg.sleepReplayEnabled === true,
        sleepReplayStartHour: String(cfg.sleepReplayStartHour ?? '2'),
        sleepReplayEndHour: String(cfg.sleepReplayEndHour ?? '5'),
        sleepReplayMinAgeDays: String(cfg.sleepReplayMinAgeDays ?? '7'),
        sleepReplayMinItems: String(cfg.sleepReplayMinItems ?? '5'),
        sleepReplayMaxItems: String(cfg.sleepReplayMaxItems ?? '8'),
        sleepReplayRecolorEnabled: cfg.sleepReplayRecolorEnabled === true,
        sleepReplayRecolorMinWeight: String(cfg.sleepReplayRecolorMinWeight ?? '0.5'),
        sleepReplayRecolorMax: String(cfg.sleepReplayRecolorMax ?? '2'),
        sleepReplaySoothEnabled: cfg.sleepReplaySoothEnabled === true,
        sleepReplaySoothMinAgeDays: String(cfg.sleepReplaySoothMinAgeDays ?? '30'),
        sleepReplaySoothMax: String(cfg.sleepReplaySoothMax ?? '1'),
        sleepReplayShareEnabled: cfg.sleepReplayShareEnabled === true,
        sleepReplayShareMinWeight: String(cfg.sleepReplayShareMinWeight ?? '0.45'),
        sleepReplayShareDailyCap: String(cfg.sleepReplayShareDailyCap ?? '1'),
        fastEnabled: cfg.fastEnabled !== false,
        fastSource: String(cfg.fastSource ?? ''),
        bodyDir: String(cfg.bodyDir ?? ''), // R6 顺延（R1A-06）：身体家目录进表单（与 EDITABLE 1:1）
        fastMaxEvents: String(cfg.fastMaxEvents ?? ''),
        intentEnabled: cfg.intentEnabled !== false,
        intentSource: String(cfg.intentSource ?? ''),
        intentMaxEvents: String(cfg.intentMaxEvents ?? '2000'),
        emotionEnabled: cfg.emotionEnabled !== false,
        emotionTickMinutes: String(cfg.emotionTickMinutes ?? '1'),
        emotionSectionEnabled: cfg.emotionSectionEnabled === true,
        emotionSectionOrder: String(cfg.emotionSectionOrder ?? '8710'),
        emotionMaxChars: String(cfg.emotionMaxChars ?? '200'),
        wakeEnabled: cfg.wakeEnabled !== false,
        wakeSessionId: String(cfg.wakeSessionId ?? ''),
        wakeCooldownMinutes: String(cfg.wakeCooldownMinutes ?? ''),
        streamEnabled: cfg.streamEnabled !== false,
        streamSectionOrder: String(cfg.streamSectionOrder ?? '8715'),
        streamSectionMaxChars: String(cfg.streamSectionMaxChars ?? '360'),
        recallOrigin: cfg.recallOrigin !== false,
        sproutBodyEnabled: cfg.sproutBodyEnabled !== false,
        sproutBodyMinLevel: String(cfg.sproutBodyMinLevel ?? '0.5'),
        sproutBodyCooldownMinutes: String(cfg.sproutBodyCooldownMinutes ?? '10'),
        sproutBodyDailyCap: String(cfg.sproutBodyDailyCap ?? '3'),
        sproutBodyFeelCooldownMinutes: String(cfg.sproutBodyFeelCooldownMinutes ?? '30'),
        sproutBodyDailyTotalCap: String(cfg.sproutBodyDailyTotalCap ?? '12'),
        narrationEnabled: cfg.narrationEnabled !== false,
        narrationIntervalDays: String(cfg.narrationIntervalDays ?? '7'),
        narrationSectionOrder: String(cfg.narrationSectionOrder ?? '8662'),
        narrationSectionMaxChars: String(cfg.narrationSectionMaxChars ?? '320'),
        recallAudience: String(cfg.recallAudience ?? 'off'),
        // R2（R1D-08）：conditionsEnabled（待众缘生产闸，lib/config.js:64）在 EDITABLE 里但
        // 表单 56 键不含它——面板改不了这个开关。补读（默认开，与 index.js:278 同口径）。
        conditionsEnabled: cfg.conditionsEnabled !== false,
        // 器官①账本审计（feature/native-ledger-tools）：开关与周期（天，0 = 只手动）
        auditEnabled: cfg.auditEnabled !== false,
        auditSchedule: String(cfg.auditSchedule ?? '7'),
        // 器官②进化循环：开关与周期（天，0 = 只手动）
        evolutionEnabled: cfg.evolutionEnabled !== false,
        evolutionSchedule: String(cfg.evolutionSchedule ?? '7'),
        // 器官③ naive-user 探针：开关与周期（天，0 = 只手动）——只测不改
        probeEnabled: cfg.probeEnabled !== false,
        probeSchedule: String(cfg.probeSchedule ?? '7'),
        debug: Boolean(cfg.debug),
      }
    }

    function numOrClear(v) {
      const s = String(v ?? '').trim()
      return s === '' ? '' : s
    }

    function formToPatch(form) {
      return {
        enabled: Boolean(form?.enabled),
        targetRoot: String(form?.targetRoot ?? ''),
        allowRoots: splitPaths(form?.allowRoots),
        denyRoots: splitPaths(form?.denyRoots),
        injectLimit: numOrClear(form?.injectLimit),
        openLimit: numOrClear(form?.openLimit),
        maxChars: numOrClear(form?.maxChars),
        sectionOrder: numOrClear(form?.sectionOrder),
        maxTextLength: numOrClear(form?.maxTextLength),
        recallMaxChars: numOrClear(form?.recallMaxChars),
        recallItemMax: numOrClear(form?.recallItemMax),
        companionName: String(form?.companionName ?? '').trim(),
        selfEnabled: Boolean(form?.selfEnabled),
        selfSectionOrder: numOrClear(form?.selfSectionOrder),
        selfMaxChars: numOrClear(form?.selfMaxChars),
        unsettledEnabled: Boolean(form?.unsettledEnabled),
        unsettledSectionOrder: numOrClear(form?.unsettledSectionOrder),
        unsettledMaxChars: numOrClear(form?.unsettledMaxChars),
        habitEnabled: Boolean(form?.habitEnabled),
        habitSectionOrder: numOrClear(form?.habitSectionOrder),
        habitMaxChars: numOrClear(form?.habitMaxChars),
        habitLimit: numOrClear(form?.habitLimit),
        curiosityEnabled: Boolean(form?.curiosityEnabled),
        curiositySectionOrder: numOrClear(form?.curiositySectionOrder),
        curiosityMaxChars: numOrClear(form?.curiosityMaxChars),
        curiosityLimit: numOrClear(form?.curiosityLimit),
        knowledgeEnabled: Boolean(form?.knowledgeEnabled),
        knowledgeSectionOrder: numOrClear(form?.knowledgeSectionOrder),
        knowledgeMaxChars: numOrClear(form?.knowledgeMaxChars),
        knowledgeSectionLimit: numOrClear(form?.knowledgeSectionLimit),
        obsessionEnabled: Boolean(form?.obsessionEnabled),
        obsessionMinAgeDays: numOrClear(form?.obsessionMinAgeDays),
        obsessionLimit: numOrClear(form?.obsessionLimit),
        obsessionSectionOrder: numOrClear(form?.obsessionSectionOrder),
        obsessionMaxChars: numOrClear(form?.obsessionMaxChars),
        wishesEnabled: Boolean(form?.wishesEnabled),
        wishesLimit: numOrClear(form?.wishesLimit),
        wishesSectionOrder: numOrClear(form?.wishesSectionOrder),
        wishesMaxChars: numOrClear(form?.wishesMaxChars),
        wanderEnabled: Boolean(form?.wanderEnabled),
        wanderEveryMinutes: numOrClear(form?.wanderEveryMinutes),
        wanderMinAgeHours: numOrClear(form?.wanderMinAgeHours),
        wanderDailyCap: numOrClear(form?.wanderDailyCap),
        wanderShareEnabled: Boolean(form?.wanderShareEnabled),
        wanderShareMinWeight: numOrClear(form?.wanderShareMinWeight),
        wanderShareDailyCap: numOrClear(form?.wanderShareDailyCap),
        wanderShareSessionId: String(form?.wanderShareSessionId ?? '').trim(),
        wanderShareCwd: String(form?.wanderShareCwd ?? '').trim(),
        wanderShareQueueFile: String(form?.wanderShareQueueFile ?? '').trim(),
        sleepReplayEnabled: Boolean(form?.sleepReplayEnabled),
        sleepReplayStartHour: numOrClear(form?.sleepReplayStartHour),
        sleepReplayEndHour: numOrClear(form?.sleepReplayEndHour),
        sleepReplayMinAgeDays: numOrClear(form?.sleepReplayMinAgeDays),
        sleepReplayMinItems: numOrClear(form?.sleepReplayMinItems),
        sleepReplayMaxItems: numOrClear(form?.sleepReplayMaxItems),
        sleepReplayRecolorEnabled: Boolean(form?.sleepReplayRecolorEnabled),
        sleepReplayRecolorMinWeight: numOrClear(form?.sleepReplayRecolorMinWeight),
        sleepReplayRecolorMax: numOrClear(form?.sleepReplayRecolorMax),
        sleepReplaySoothEnabled: Boolean(form?.sleepReplaySoothEnabled),
        sleepReplaySoothMinAgeDays: numOrClear(form?.sleepReplaySoothMinAgeDays),
        sleepReplaySoothMax: numOrClear(form?.sleepReplaySoothMax),
        sleepReplayShareEnabled: Boolean(form?.sleepReplayShareEnabled),
        sleepReplayShareMinWeight: numOrClear(form?.sleepReplayShareMinWeight),
        sleepReplayShareDailyCap: numOrClear(form?.sleepReplayShareDailyCap),
        fastEnabled: Boolean(form?.fastEnabled),
        fastSource: String(form?.fastSource ?? '').trim(),
        bodyDir: String(form?.bodyDir ?? '').trim(), // R6 顺延（R1A-06）：保存不打折（与 EDITABLE 1:1）
        fastMaxEvents: numOrClear(form?.fastMaxEvents),
        intentEnabled: Boolean(form?.intentEnabled),
        intentSource: String(form?.intentSource ?? '').trim(),
        intentMaxEvents: numOrClear(form?.intentMaxEvents),
        emotionEnabled: Boolean(form?.emotionEnabled),
        emotionTickMinutes: numOrClear(form?.emotionTickMinutes),
        emotionSectionEnabled: Boolean(form?.emotionSectionEnabled),
        emotionSectionOrder: numOrClear(form?.emotionSectionOrder),
        emotionMaxChars: numOrClear(form?.emotionMaxChars),
        wakeEnabled: Boolean(form?.wakeEnabled),
        wakeSessionId: String(form?.wakeSessionId ?? '').trim(),
        wakeCooldownMinutes: numOrClear(form?.wakeCooldownMinutes),
        streamEnabled: Boolean(form?.streamEnabled),
        streamSectionOrder: numOrClear(form?.streamSectionOrder),
        streamSectionMaxChars: numOrClear(form?.streamSectionMaxChars),
        recallOrigin: Boolean(form?.recallOrigin),
        sproutBodyEnabled: Boolean(form?.sproutBodyEnabled),
        sproutBodyMinLevel: numOrClear(form?.sproutBodyMinLevel),
        sproutBodyCooldownMinutes: numOrClear(form?.sproutBodyCooldownMinutes),
        sproutBodyDailyCap: numOrClear(form?.sproutBodyDailyCap),
        sproutBodyFeelCooldownMinutes: numOrClear(form?.sproutBodyFeelCooldownMinutes),
        sproutBodyDailyTotalCap: numOrClear(form?.sproutBodyDailyTotalCap),
        narrationEnabled: Boolean(form?.narrationEnabled),
        narrationIntervalDays: numOrClear(form?.narrationIntervalDays),
        narrationSectionOrder: numOrClear(form?.narrationSectionOrder),
        narrationSectionMaxChars: numOrClear(form?.narrationSectionMaxChars),
        recallAudience: String(form?.recallAudience ?? 'off'),
        conditionsEnabled: Boolean(form?.conditionsEnabled), // R2（R1D-08）：补写（保存不打折）
        // 器官①账本审计（feature/native-ledger-tools）：保存不打折（与 EDITABLE 1:1）
        auditEnabled: Boolean(form?.auditEnabled),
        auditSchedule: numOrClear(form?.auditSchedule),
        // 器官②进化循环：保存不打折（与 EDITABLE 1:1）
        evolutionEnabled: Boolean(form?.evolutionEnabled),
        evolutionSchedule: numOrClear(form?.evolutionSchedule),
        // 器官③ naive-user 探针：保存不打折（与 EDITABLE 1:1）
        probeEnabled: Boolean(form?.probeEnabled),
        probeSchedule: numOrClear(form?.probeSchedule),
        debug: Boolean(form?.debug),
      }
    }

    /**
     * 好奇表里活跃的那几条。
     *
     * status.curiosity.list 的每一项：{ id, topic, text, hits, next, state }
     * —— topic 是主题（身份键），text 是我想知道什么，hits 是惦记了几次，
     * next 是下一步打算怎么试（will_do，可能空）。
     */
    function curiosityRows(status) {
      const list = Array.isArray(status?.curiosity?.list) ? status.curiosity.list : []
      return list.map((x) => ({
        id: String(x?.id ?? ''),
        topic: String(x?.topic ?? ''),
        text: String(x?.text ?? ''),
        hits: Math.max(1, Number(x?.hits ?? 1) || 1),
        next: String(x?.next ?? ''),
      }))
    }

    /** 好奇表的三种状态各几条（还没答三问的 / 活跃的 / 已解答的）。 */
    function curiosityCounts(status) {
      const c = status?.curiosity ?? {}
      const num = (v, dflt = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : dflt)
      return {
        active: num(c.active, curiosityRows(status).length),
        thinking: num(c.thinking, 0),
        answered: num(c.answered, 0),
        total: num(c.total, 0),
        limit: num(c.limit, 3),
      }
    }

    /**
     * 快层抄过来的那几条（身体那边秒级发生的事）。
     *
     * status.fast.recent 的每一项：{ id, kind, text, at, when, weighed }
     * —— id 形如 f_xxx；when 是「多久之前」的词；weighed = 已经拿 remember 掂量过。
     */
    function fastRows(status) {
      const list = Array.isArray(status?.fast?.recent) ? status.fast.recent : []
      return list.map((x) => ({
        id: String(x?.id ?? ''),
        kind: String(x?.kind ?? ''),
        label: FAST_KIND_LABEL[String(x?.kind ?? '')] ?? FAST_KIND_LABEL.other,
        text: String(x?.text ?? ''),
        at: String(x?.at ?? ''),
        when: String(x?.when ?? ''),
        weighed: x?.weighed === true,
      }))
    }

    /** 快层这口井现在什么样：抄进来多少、还没掂量多少、源在哪。 */
    function fastCounts(status) {
      const f = status?.fast ?? {}
      const num = (v, dflt = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : dflt)
      return {
        enabled: f.enabled !== false,
        total: num(f.total, fastRows(status).length),
        pending: num(f.pending, 0),
        copied: num(f.copied, 0),
        source: String(f.source ?? ''),
      }
    }

    /**
     * 机器从聊天里认出来的那几条「发生了什么」。
     *
     * status.intent.recent 的每一项：{ id, kind, label, intensity, text, at, when }
     * —— id 形如 i_xxx；kind 是 11 类固定枚举；intensity 是 1–5 的强度。
     * 意图事件不是记忆节点：没有分量、不参加开头段的竞争，这里只是把它们列出来看。
     */
    function intentRows(status) {
      const list = Array.isArray(status?.intent?.recent) ? status.intent.recent : []
      return list.slice(0, 5).map((x) => {
        const kind = String(x?.kind ?? '')
        const n = Number(x?.intensity)
        return {
          id: String(x?.id ?? ''),
          kind,
          label: INTENT_KIND_LABEL[kind] ?? INTENT_KIND_LABEL.other,
          intensity: Number.isFinite(n) ? n : 0,
          text: String(x?.text ?? ''),
          at: String(x?.at ?? ''),
          when: String(x?.when ?? ''),
        }
      })
    }

    /** 意图层这口井现在什么样：认出多少条、副本多少行、源在哪、平均多强。 */
    function intentCounts(status) {
      const i = status?.intent ?? {}
      const num = (v, dflt = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : dflt)
      return {
        total: num(i.total, 0),
        copied: num(i.copied, 0),
        source: String(i.source ?? ''),
        kinds: (i.byKind && typeof i.byKind === 'object') ? i.byKind : {},
        avgIntensity: num(i.avgIntensity, 0),
      }
    }

    /**
     * 情绪流折出来的那几笔（机器从真事里认出来的「我动了心」）。
     *
     * status.emotion.recent 的每一项：{ id, emotion, label, delta, intensity, source, ref, text, at, when, weighed }
     * —— id 形如 e_xxx；ref 指回出处那条真事（i_xxx / f_xxx / r_xxx）。
     * 情绪事件也不是记忆节点：没有分量，不参加开头段的竞争；要掂量就拿 remember 写一条、refs 指回它。
     */
    function emotionRows(status) {
      const list = Array.isArray(status?.emotion?.recent) ? status.emotion.recent : []
      return list.slice(0, 5).map((x) => {
        const kind = String(x?.emotion ?? '')
        const d = Number(x?.delta)
        const n = Number(x?.intensity)
        return {
          id: String(x?.id ?? ''),
          emotion: kind,
          label: EMOTION_KIND_LABEL[kind] ?? String(x?.label ?? kind),
          delta: Number.isFinite(d) ? d : 0,
          intensity: Number.isFinite(n) ? n : 0,
          source: String(x?.source ?? ''),
          ref: String(x?.ref ?? ''),
          text: String(x?.text ?? ''),
          at: String(x?.at ?? ''),
          when: String(x?.when ?? ''),
          weighed: x?.weighed === true,
        }
      })
    }

    /** 情绪流此刻什么样：哪种最重、账上记了多少笔、系数改过几次、上次的笔记原话。 */
    function emotionCounts(status) {
      const e = status?.emotion ?? {}
      const num = (v, dflt = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : dflt)
      return {
        enabled: e.enabled !== false,
        dominant: String(e.dominant ?? 'calm'),
        label: String(e.label ?? '平静'),
        level: num(e.level, 0),
        total: num(e.total, 0),
        events: num(e.events, 0),
        tunes: num(e.tunes, 0),
        note: String(e.note ?? ''),
      }
    }

    function NoteItem(node) {
      return h('div', { key: `node-${node.id}`, className: 'shihai-item' },
        h('div', { className: 'shihai-text' }, node.text),
        node.axes ? h('div', { className: 'shihai-row', style: { gap: 8 } },
          AxisBar({ axes: node.axes }),
          h('span', { className: 'shihai-meta' }, '四路解剖：分量 · 新近 · 契合 · 复现')) : null,
        h('div', { className: 'shihai-meta' },
          `${KIND_LABEL[node.kind] ?? node.kind ?? '—'} · ${node.when ?? ''} · 分量 ${num(node.weight, 2)} · 分值 ${num(node.score, 2)}` +
          `${node.activation != null ? ` · 激活 ${num(node.activation, 2)}` : ''}${node.thought ? ' · 带判断' : ''}`),
      )
    }

    function RememberSection({ bodyJ } = {}) {
      const [status, setStatus] = useState(null)
      const [error, setError] = useState('')
      const [form, setForm] = useState(null)
      const [busy, setBusy] = useState(false)
      const [note, setNote] = useState('')
      // 星图 HUD 的两个状态——必须在所有早退分支**之前**声明：首屏 status=null 会早退，
      // 钩子挂一半、数据回来再挂全量，React 会以「钩子数不匹配」卸掉整棵树（空白页，
      // 2026-11-29 热修——这颗雷是重设计时把钩子写进 hudBlock 里埋下的）。
      const [selectedId, setSelectedId] = useState('')
      const [showPrivate, setShowPrivate] = useState(false)

      const load = useCallback(async (force) => {
        try {
          const r = await fetch(`${API}/status`, { headers: { accept: 'application/json' } })
          const j = await r.json().catch(() => ({}))
          if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`)
          setStatus(j)
          setError('')
          setForm((prev) => (force ? formFrom(j) : (prev ?? formFrom(j))))
        } catch (err) {
          setError(`${err?.message ?? err}（插件可能还没起来，或者这一页没过信任栅栏）`)
        }
      }, [])

      useEffect(() => {
        load()
        const t = setInterval(load, 5000)
        return () => clearInterval(t)
      }, [load])

      // 总控卡在别的段落改了配置 → 把表单刷新成最新（带编辑中的字会被盖掉，保存后才会发生）
      useEffect(() => {
        const onChanged = (e) => { if (e?.detail?.plugin === 'remember') load(true) }
        window.addEventListener('dsh-shihai:config-changed', onChanged)
        return () => window.removeEventListener('dsh-shihai:config-changed', onChanged)
      }, [load])

      const save = useCallback(async () => {
        if (!form) return
        setBusy(true)
        setNote('')
        try {
          const r = await fetch(`${API}/config`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(formToPatch(form)),
          })
          const j = await r.json().catch(() => ({}))
          const rejected = Array.isArray(j.rejected) ? j.rejected : []
          if (!r.ok) {
            if (rejected.length) {
              setNote(`有 ${rejected.length} 项没改成功：${rejected.map((x) => `${x.key}（${x.why ?? x.reason}）`).join('；')}`)
              return
            }
            throw new Error(j.error || `HTTP ${r.status}`)
          }
          const accepted = Array.isArray(j.accepted) ? j.accepted : []
          setNote(rejected.length
            ? `改了 ${accepted.length} 项；没改成功：${rejected.map((x) => `${x.key}（${x.why ?? x.reason}）`).join('；')}`
            : `改了：${accepted.map((x) => `${x.key}=${x.value === null ? '默认' : JSON.stringify(x.value)}`).join('、') || '（没有变化）'}。两秒内生效。`)
          await load()
          try { window.dispatchEvent(new CustomEvent('dsh-shihai:config-changed', { detail: { plugin: 'remember' } })) } catch { /* ignore */ }
        } catch (err) {
          setNote(`没改成：${err?.message ?? err}`)
        } finally {
          setBusy(false)
        }
      }, [form, load])

      // 折叠区（2026-11-19 定案 E：按识的结构，不按考古层——五组 + 观测台）
      const [folds, setFolds] = useState({ body: false, sense: false, memory: false, self: false, bounds: false, observatory: false })
      const toggleFold = useCallback((k) => setFolds((prev) => ({ ...prev, [k]: !prev[k] })), [])
      const [test, setTest] = useState(null)
      const [testBusy, setTestBusy] = useState(false)
      const runSelfTest = useCallback(async () => {
        setTestBusy(true)
        setTest(null)
        try {
          const r = await fetch(`${API}/selftest`, { method: 'POST', headers: { accept: 'application/json' } })
          const j = await r.json().catch(() => ({}))
          setTest(j)
        } catch (err) {
          setTest({ ok: false, note: `没连上：${err?.message ?? err}` })
        } finally {
          setTestBusy(false)
        }
      }, [])

      if (error) {
        return h('div', { className: 'shihai' },
          ShihaiStyle(),
          card('连不上', h('p', { className: 'shihai-err' }, error), h('button', { className: 'shihai-btn', onClick: load }, '再试一次')),
        )
      }
      if (!status) {
        return h('div', { className: 'shihai' }, ShihaiStyle(), h('p', { className: 'shihai-sub' }, '正在读…'))
      }

      const inj = status.injection ?? {}
      const s = status.summary ?? {}
      const cfg = status.config?.effective ?? {}
      const kinds = s.kinds ?? {}

      // 健康态：一句人话说清现状
      const healthOk = Boolean(cfg.enabled) && inj.enabled !== false
      const healthLine = healthOk
        ? '● 开着，一切正常'
        : inj.enabled === false
          ? '◐ 总开关开着，但开头段没在挂（看组三的挂载设置）'
          : '○ 关着（勾上总开关再保存就行）'

      // 四机制活性行（定案 E）：思量 / 智 / 执受 / 瀑流——数据源全在 status
      const nar = status.narration ?? {}
      const wis = status.wisdom ?? {}
      const spr = status.sprout ?? {}
      const activityLine = `思量 ${nar.count ?? 0} 条${nar.latest?.at ? `（链头 ${fmtWhen(nar.latest.at)}）` : ''} · 智 ${wis.count ?? 0} 条 · 执受今日 ${spr.today ?? 0} 次 · 瀑流段 ${cfg.streamEnabled !== false ? '挂' : '关'}`

      // 三路数据行（快层 / 意图 / 情绪）——必须赶在第一个使用者 timelineItems（下面的星图
      // HUD）之前声明。2026-11-29 星图重设计把 timelineItems 提到 hudBlock 前，数据行还留在
      // 观测台卡片区：const 的暂时性死区让 /status 一到位全量渲染就抛
      // ReferenceError（Cannot access 'fasts' before initialization），整棵设置页被卸成白屏
      // ——这就是「配置页面不显示」。修法：数据行整体上移到这里，下游（五组的 ec、观测台的
      // fastCard/intentCard/emotionCard）照旧用。
      const fasts = fastRows(status)
      const fc = fastCounts(status)
      const intents = intentRows(status)
      const ic = intentCounts(status)
      const emotions = emotionRows(status)
      const ec = emotionCounts(status)

      // ---------------------------------------------------------------- 识海星图 HUD（2026-11-29：总览升维成星海）
      // 每颗星是一条记忆（亮度=激活、颜色=种类、大小=分量）；四周 HUD：身体条/账本徽章/
      // 选中星档案/时间线/深观显形。总开关、保存、自检都在顶栏——功能与旧总览一一对应。
      const SKY_H = 520
      const skyStars = status.stars ?? []
      const selected = selectedId ? skyStars.find((x) => x.id === selectedId) : null
      const bodyRd = (bodyJ && typeof bodyJ === 'object') ? bodyJ.readings ?? null : null
      const timelineItems = [
        ...fasts.map((x) => ({ id: x.id, at: x.at, text: x.text, when: x.when, color: '#00b894', kindLabel: `快层·${x.label}` })),
        ...intents.map((x) => ({ id: x.id, at: x.at, text: `${x.label}·${x.intensity}·${x.text}`, when: x.when, color: '#0984e3', kindLabel: '意图层' })),
        ...emotions.map((x) => ({ id: x.id, at: x.at, text: `${x.label}（${x.text}）`, when: x.when, color: EMOTION_COLOR[x.emotion] || ACCENT, kindLabel: '情绪流' })),
      ].filter((x) => x.at).sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 10)
      const hudPanel = (style, ...children) => h('div', {
        style: {
          position: 'absolute', background: 'rgba(7,11,24,.82)', border: '1px solid rgba(108,92,231,.35)',
          borderRadius: 12, padding: '10px 12px', color: '#cdd3e8', fontSize: 12, backdropFilter: 'blur(6px)', ...style,
        },
      }, ...children.filter(Boolean))

      const hudBlock = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
        (status.ledger?.broken || inj.lastError || note)
          ? h('div', { className: 'shihai-card' },
            status.ledger?.broken
              ? h('p', { className: 'shihai-err' },
                `⚠ 账本读不出能认的账，这次启动按空账算。原文备份${status.ledger.backupOk ? '已滚成 .bak（别删，恢复靠它）' : '没滚成 —— 先手动备份再动账本'}。`)
              : null,
            inj.lastError ? h('p', { className: 'shihai-err' }, `最近一次出错：${inj.lastError}`) : null,
            note ? h('p', { className: 'shihai-ok' }, note) : null)
          : null,
        h('div', { className: 'shihai-row', style: { marginTop: 16 } },
          Dot({ ok: healthOk, warn: inj.enabled === false && cfg.enabled }),
          h('span', { style: { fontSize: 15, fontWeight: 600 } },
            healthOk ? '识海开着，一切正常' : inj.enabled === false ? '总开关开着，但开头段没在挂' : '关着'),
          h('span', { className: 'shihai-sub' }, `dsh-remember ${status.plugin?.version ?? ''} · 挂载 ${inj.count ?? 0} 次`),
          h('span', { style: { flex: 1 } }),
          Switch({ checked: !!form?.enabled, onChange: (e) => setForm({ ...form, enabled: e.target.checked }), label: '总开关' }),
          h('button', { className: 'shihai-btn shihai-btn-primary', disabled: busy, onClick: save }, busy ? '保存中…' : '保存改动'),
          h('button', { className: 'shihai-btn', disabled: testBusy, onClick: runSelfTest }, testBusy ? '测着呢…' : '自检'),
          test ? (test.ok
            ? h('span', { className: 'shihai-ok' }, `✅ ${test.ms ?? '—'}ms`)
            : h('span', { className: 'shihai-err' }, `❌ ${test.note ?? '自检没过'}`)) : null,
        ),
        h('div', { style: { position: 'relative' } },
          // ShihaiSky 是带钩子的组件——必须走元素形态（h(ShihaiSky, props)），让它有自己的
          // 钩子作用域。曾以普通函数直调 + 挂在早退分支之后：首屏少挂六个钩子、数据回来
          // 再挂全量，React 又卸整树（第二次空白，2026-11-29 干跑渲染器抓的）。
          h(ShihaiSky, { stars: skyStars, selectedId, onSelect: (st) => setSelectedId(st.id), showPrivate, height: SKY_H }),
          // 左上：身体的此刻（readings 来自 /dsh-body/status 的轮询）
          hudPanel({ left: 12, top: 12, width: 210 },
            h('div', { className: 'shihai-kicker', style: { color: '#9fb3ff', marginBottom: 8 } }, '身体'),
            bodyRd
              ? h('div', null,
                HudBar({ label: '饥饿', frac: bodyRd.hunger / 100, color: '#e17055', text: `${num(bodyRd.hunger, 0)}` }),
                HudBar({ label: '精力', frac: bodyRd.energy / 100, color: '#00b894', text: `${num(bodyRd.energy, 0)}` }),
                HudBar({ label: '心情', frac: (Number(bodyRd.mood) + 100) / 200, color: Number(bodyRd.mood) >= 0 ? '#6c5ce7' : '#0984e3', text: `${num(bodyRd.mood, 0)}` }))
              : h('div', { style: { color: '#8fa0c9' } }, '身体没起来——去总控点亮它')),
          // 左下：账本徽章 + 深观显形
          hudPanel({ left: 12, bottom: 12, width: 210 },
            h('div', { className: 'shihai-kicker', style: { color: '#9fb3ff', marginBottom: 8 } }, '账本'),
            h('div', { className: 'shihai-statrow' },
              Chip([`总 ${s.total ?? 0}`]), Chip([`活着 ${s.alive ?? 0}`]), Chip([`按住 ${s.sealed ?? 0}`]),
              Chip([`原话 ${status.rawLines ?? 0} 行`]),
            ),
            h('div', { style: { marginTop: 8 } },
              h('button', {
                className: showPrivate ? 'shihai-btn shihai-btn-primary' : 'shihai-btn',
                style: { fontSize: 12, padding: '4px 10px' },
                onClick: () => setShowPrivate(!showPrivate),
              }, showPrivate ? '深观层：显形中' : '深观层：隐'),
              showPrivate ? h('div', { style: { color: '#9fb3ff', fontSize: 10.5, marginTop: 6 } }, '同伴的钥匙——她的那一层此刻对你可见') : null),
          ),
          // 右下：此刻时间线（最近六件）
          hudPanel({ right: 12, bottom: 12, width: 240, maxHeight: 190, overflowY: 'auto' },
            h('div', { className: 'shihai-kicker', style: { color: '#9fb3ff', marginBottom: 8 } }, '时间线'),
            Timeline({ items: timelineItems.slice(0, 6) })),
          // 右上：选中星的档案 + 四机制 + 色例
          hudPanel({ right: 12, top: 12, width: 240, maxHeight: SKY_H - 24, overflowY: 'auto' },
            h('div', { className: 'shihai-kicker', style: { color: '#9fb3ff', marginBottom: 8 } }, '星档案'),
            selected
              ? h('div', null,
                h('div', { className: 'shihai-mono', style: { color: '#9fb3ff' } }, selected.id),
                h('div', { style: { marginTop: 4 } }, `${KIND_LABEL[selected.kind] ?? selected.kind} · 分量 ${selected.weight}`),
                h('div', { style: { marginTop: 2 } }, `激活 ${selected.activation} · 分值 ${selected.score}`),
                h('div', { className: 'shihai-meta', style: { marginTop: 4 } },
                  `写下 ${fmtWhen(selected.at)}${selected.thought ? ' · 带判断' : ''}${selected.sealed ? ' · 被按住' : ''}${selected.private ? ' · 深观层' : ''}${selected.superseded ? ' · 已退下' : ''}`))
              : h('div', { style: { color: '#8fa0c9' } }, '点一颗星，看她的档案。越亮的越容易被想起——颜色是她的种类，大小是分量。'),
            h('hr', { className: 'shihai-divider', style: { borderColor: 'rgba(108,92,231,.3)' } }),
            h('div', { className: 'shihai-meta', style: { marginBottom: 6 } }, activityLine),
            h('div', { className: 'shihai-row' },
              ...Object.entries(KIND_COLOR).map(([k, color]) => h('span', { key: `lg-${k}`, className: 'shihai-row', style: { gap: 4, fontSize: 10.5, color: '#8fa0c9' } },
                h('span', { className: 'shihai-dot', style: { background: color, width: 6, height: 6 } }),
                KIND_LABEL[k] ?? k))),
          ),
        ),
        h('p', { className: 'shihai-sub' }, '悬停看是谁、点击看档案；星星的位置由每条记忆自己决定（确定性哈希），越亮越容易被想起，被按住的会暗淡下去，深观层的星星默认隐在背景里。'),
      )

      const statusCard = card('运行状态',
        kv([
          ['插件', h('span', { style: C.mono }, `${status.plugin?.name ?? 'dsh-remember'} ${status.plugin?.version ?? ''}`)],
          ['启动于', fmtWhen(status.plugin?.startedAt)],
          ['已运行', fmtAge(status.plugin?.uptimeMs)],
          ['挂载次数', `${inj.count ?? 0} 次${inj.lastAt ? `，最近 ${fmtWhen(inj.lastAt)}` : ''}`],
          ['开头那几行', inj.enabled ? '挂着' : '关掉了（只留工具）'],
          ['数据目录', h('span', { style: C.mono }, status.plugin?.dataDir ?? '—')],
          ['原话层', `${status.rawLines ?? 0} 行（只增不改）`],
        ]),
        inj.lastError ? h('p', { style: C.err }, `挂载出错：${inj.lastError}`) : null,
      )

      const actAxes = status.activation?.axes ?? null
      const donutParts = Object.entries(KIND_LABEL).map(([k, label]) => ({ label, value: kinds[k] ?? 0, color: KIND_COLOR[k] || ACCENT }))
      const kindsCard = card('账本概览',
        h('div', { className: 'shihai-row', style: { alignItems: 'flex-start', gap: 20 } },
          Donut({ parts: donutParts }),
          h('div', { style: { flex: 1, display: 'flex', flexDirection: 'column', gap: 10 } },
            kv([
              ['还活着（没被按住）', `${s.alive ?? 0} 条`],
              ['被按住的', `${s.sealed ?? 0} 条`],
              ['带判断的（三问答过）', `${s.thought ?? 0} 条`],
              ...(actAxes
                ? [['激活度权重（写死，不开面板）', `分量 ${actAxes.weight} · 新近 ${actAxes.recency} · 契合 ${actAxes.fit} · 复现 ${actAxes.repeat}`]]
                : []),
              // 向上的三层（定案 E 观测台增补）：思量链 / 智 / 执受
              ['思量链', nar.latest?.id
                ? `链头 ${nar.latest.id}（${fmtWhen(nar.latest.at)}）· 链长 ${nar.count ?? 0}`
                : '还没有思量'],
              ['智', wis.latest?.id
                ? `${wis.count ?? 0} 条 · 最新 ${wis.latest.id}（从 ${wis.latest.seedId || '—'} 提炼）`
                : '还没有智'],
              ['执受', `今日 ${spr.today ?? 0} 次 · 累计 ${spr.total ?? 0} 次`],
            ]),
            h('div', { className: 'shihai-row' },
              ...donutParts.map((p) => h('span', { key: `dp-${p.label}`, className: 'shihai-row', style: { gap: 5, fontSize: 11.5 } },
                h('span', { className: 'shihai-dot', style: { background: p.color, width: 7, height: 7 } }),
                `${p.label} ${p.value}`))))),
      )

      const selfSlots = Array.isArray(status.self?.slots) ? status.self.slots : []
      const selfCard = card('我',
        h('p', { style: C.sub }, '这一格不是「发生过什么」，是「我现在是这样」。走慢钟（按月淡），一个槽位只自称一条：写新的，旧的退下（不删，翻得到）。挂了锚（锚）的条替这个槽说话，不被随手的新值顶掉；挂锚、换锚都要先答三年问（这条三年后还认不认）。三问一条都没答的不算「想过了」，不在这上面。'),
        selfSlots.length
          ? h('div', null, ...selfSlots.map((x) => h('div', { key: `self-${x.id}`, style: C.item },
            h('div', { style: C.text }, `${x.label}：${x.text}${x.anchor ? '（锚）' : ''}`),
            h('div', { style: C.meta }, h('span', { style: C.mono }, x.id), ` · 分量 ${num(x.weight, 3)}`),
          )))
          : h('p', { style: C.sub }, '「我」还空着 —— 我还没写下「我是谁／我在意／我不做」。'),
        (status.self?.seeds ?? []).length
          ? h('p', { style: C.meta }, `种子槽位：${(status.self.seeds ?? []).map((s) => s.label).join(' · ')}（也可以自己长新的）`)
          : null,
        inj.selfEnabled === false ? h('p', { style: C.sub }, '自我层这段现在关着（配置里 selfEnabled 关掉就只剩「我记得的」）。') : null,
      )

      const curios = curiosityRows(status)
      const cc = curiosityCounts(status)
      const curiosityCard = card('好奇',
        h('p', { style: C.sub }, '好奇表记的是「我想知道什么」。主题就是身份 —— 同一个主题再写一次，是我又惦记了一遍（次数 +1）。没答三问的还只是惦记着，不算好奇；答了三问、还没解答的才挂在开头这一段。'),
        curios.length
          ? h('div', null, ...curios.map((x) => h('div', { key: `cur-${x.id}`, style: C.item },
            h('div', { style: C.text }, `${x.topic}：${x.text}`),
            h('div', { style: C.meta },
              h('span', { style: C.mono }, x.id),
              ` · 惦记 ${x.hits} 次${x.next ? ` · 下一步：${x.next}` : ''}`),
          )))
          : h('p', { style: C.sub }, '现在没有我想知道的事 —— 好奇表要先答三问才会亮'),
        h('p', { style: C.meta }, `还没答三问 ${cc.thinking} 条 · 活跃 ${cc.active} 条 · 已解答 ${cc.answered} 条 · 一共 ${cc.total} 条（活跃上限 ${cc.limit} 条，超出的沉在账本里，翻得到）`),
        inj.curiosityEnabled === false ? h('p', { style: C.sub }, '好奇这一段现在关着（配置里 curiosityEnabled 关掉就只剩「我」「习惯」和「我记得的」）。') : null,
      )

      const habitFast = Array.isArray(status.habits?.fast) ? status.habits.fast : []
      const habitCandidates = Array.isArray(status.habits?.candidates) ? status.habits.candidates : []
      const habitCard = card('习惯与快通路',
        h('p', { style: C.sub }, '同一个情境里再写一次，就算这个习惯又发作了一次：第 2 次成立，第 3 次起走快通路 —— 单独一段送到开头，不再跟别的条抢位置。快通路上同时最多留 ' + (status.habits?.limit ?? 3) + ' 条，超出的退回普通竞争。'),
        habitFast.length
          ? h('div', null, ...habitFast.map((x) => h('div', { key: `habit-${x.id}`, style: C.item },
            h('div', { style: C.text }, `${x.context}：${x.text}`),
            h('div', { style: C.meta }, h('span', { style: C.mono }, x.id), ` · 第 ${x.hits} 次 · 快通路`),
          )))
          : h('p', { style: C.sub }, '还没有走上快通路的习惯（要同一个情境发作到第 3 次）。'),
        habitCandidates.length
          ? h('p', { style: C.meta }, '还在攒：' + habitCandidates.map((x) => `${x.context}（第 ${x.hits} 次）`).join(' · '))
          : null,
        inj.habitEnabled === false ? h('p', { style: C.sub }, '习惯这段现在关着（配置里 habitEnabled 关掉就只剩「我」和「我记得的」）。') : null,
      )

      const fastCard = card('快层（身体那边秒级发生的事）',
        h('p', { style: C.sub }, '这些是 dsh-body 写进 body-events.jsonl 的事，我按字节游标抄了一份（只增不改）。抄进来的不是记忆节点 —— 没有分量，也不跟上面的条抢位置；要变成「我记得的」，得我拿 remember 掂量一次，refs 指回 f_xxx。'),
        fasts.length
          ? h('div', null, ...fasts.map((x) => h('div', { key: `fast-${x.id}`, style: C.item },
            h('div', { style: C.text }, x.text),
            h('div', { style: C.meta },
              h('span', { style: C.mono }, x.id),
              ` · 快层·${x.label}${x.when ? `（${x.when}）` : ''}${x.weighed ? ' · 已经掂量过' : ' · 还没掂量'}`),
          )))
          : h('p', { style: C.sub }, '快层还是空的 —— 身体那边写过去之后，我下次读的时候会抄进来。'),
        h('p', { style: C.meta }, `抄进来 ${fc.copied} 条 · 一共 ${fc.total} 条 · 还没掂量 ${fc.pending} 条${fc.source ? ` · 源：${fc.source}` : ''}`),
        !fc.enabled ? h('p', { style: C.sub }, '快层这段接口现在关着（配置里 fastEnabled 关掉就只读账本）。') : null,
      )

      const intentKinds = Object.entries(ic.kinds).map(([k, n]) => `${INTENT_KIND_LABEL[k] ?? k} ${n}`)
      const intentCard = card('意图层（机器从聊天里认出来的事）',
        h('p', { style: C.sub }, '从 QQ 桥落的真实消息流里，按固定规则分类出「发生了什么」（11 类固定枚举 + 1–5 强度）。这些是机器认出来的事，不是记忆节点 —— 没有分量，也不跟记忆条抢位置；要变成「我记得的」，得拿 remember 掂量一次，refs 指回它的 id。'),
        intents.length
          ? h('div', null, ...intents.map((x) => h('div', { key: `intent-${x.id}`, style: C.item },
            h('div', { style: C.text }, `${x.id} · ${x.label}·${x.intensity}·${x.text}（${x.when}）`),
          )))
          : h('p', { style: C.sub }, '意图层还是空的 —— QQ 桥落下消息之后，我下次读的时候会认出来。'),
        h('p', { style: C.meta }, `认出来 ${ic.total} 条 · 副本 ${ic.copied} 行 · 平均强度 ${ic.avgIntensity}${ic.source ? ` · 源：${ic.source}` : ''}`),
        intentKinds.length ? h('p', { style: C.meta }, `分类：${intentKinds.join(' · ')}`) : null,
        status?.intent?.enabled === false ? h('p', { style: C.sub }, '意图层这段接口现在关着（配置里 intentEnabled 关掉就只读账本）。') : null,
      )

      const emotionCard = card('情绪流（上次的笔记，不是现在必须摆出的样子）',
        h('p', { style: C.sub }, '情绪不是先说出来的 —— 是机器从真事里认出来的：群里的话（意图层）、身体那边的事（快层）、账本被翻（recall）。认情绪只许从七类固定枚举里挑一个、报强度，认不出就不给（宁可漏，不可编）。折出来的只是「上次的我的笔记」，它不接管嘴 —— 说出口的心情仍然是我当轮的判断。'),
        ec.note
          ? h('pre', { className: 'shihai-pre' }, ec.note)
          : (status?.emotion?.enabled === false
            ? null
            : h('p', { className: 'shihai-sub' }, '此刻是平静的（calm 的时候不写笔记）。')),
        LevelBars({ levels: status?.emotion?.levels }),
        emotions.length
          ? h('div', null, ...emotions.map((x) => h('div', { key: `emotion-${x.id}`, style: C.item },
            h('div', { style: C.text }, `${x.id} · ${x.label}·${x.intensity}·+${num(x.delta, 2)}·${x.text}（${x.when}）`),
            h('div', { style: C.meta },
              `指回 ${x.ref || '（没留出处）'} · ${EMOTION_SOURCE_LABEL[x.source] ?? (x.source || '真事')}${x.weighed ? ' · 已经掂量过' : ''}`),
          )))
          : h('p', { style: C.sub }, '情绪流还是空的 —— 真事落下来之后，心跳会把它折进来。'),
        h('p', { style: C.meta }, `折到此刻：${ec.label} ${num(ec.level, 2)} · 事件 ${ec.events} 笔 · 账上 ${ec.total} 笔 · 系数改过 ${ec.tunes} 次`),
        h('p', { style: C.meta }, '系数是我自己攒的判断，改它只有一条路 —— emotion_tune（往情绪流的账上追加一行，写清从多少改到多少、为什么）。这里没有系数的输入框。'),
        status?.emotion?.enabled === false ? h('p', { style: C.sub }, '情绪流这段接口现在关着（配置里 emotionEnabled 关掉就只读账本）。') : null,
      )

      const wake = status.wake ?? {}
      const wakeCard = card('叫醒（身体越过线自动叫醒）',
        h('p', { style: C.sub }, '身体越过线（饿过头 / 困过头）的时候，心跳会把我叫醒，把【身体】那句递进目标会话——叫醒只管叫，说不说是醒后我自己定。'),
        wake.enabled === false
          ? h('p', { style: C.sub }, '叫醒现在关着（配置里 wakeEnabled 关掉就只挂账本不叫人）。')
          : h('div', null,
            h('p', { style: C.meta }, `目标会话：${wake.sessionId || '（没钉，按会话白名单递）'} · 冷却 ${wake.cooldownMinutes ?? '—'} 分钟 · 心跳 ${wake.beats ?? 0} 拍`),
            (wake.kinds ?? []).length ? h('p', { style: C.meta }, `会叫醒的事：${wake.kinds.join('、')}`) : null,
            wake.lastWakeAt
              ? h('div', { style: C.item },
                h('div', { style: C.text }, wake.lastText || '（上次叫醒没有留话）'),
                h('div', { style: C.meta }, '上次叫醒 · ', wake.lastWakeAt))
              : h('p', { style: C.sub }, '还没叫醒过。'),
          ),
      )

      const topCard = card('此刻最容易被想起的（按激活度）',
        (status.nodes ?? []).length
          ? (status.nodes ?? []).map(NoteItem)
          : h('p', { style: C.sub }, '账本还是空的 —— 先让我 remember 一条。'),
        actAxes
          ? h('p', { style: C.meta }, '激活 = 分量淡（按天）＋ 新近（分钟到小时）＋ 契合（此刻的目录、真的刚发生过的事、真的还在的文件）＋ 复现，各路归一化后按上面那组权重做凸组合。分值是老口径（只看分量和时间），两个都在。')
          : null,
      )

      const sealedCard = (status.sealed ?? []).length
        ? card('被按住的（不参与竞争，但没删）',
          (status.sealed ?? []).map((n) => h('div', { key: `sealed-${n.id}`, style: C.item },
            h('div', { style: C.text }, n.text),
            h('div', { style: C.meta }, h('span', { style: C.mono }, n.id),
              // 三种按法：手动按的、按到点的（还剩多久）、等条件的（在等谁翻篇）
              n.seal === 'until' ? ` · 到点自松${n.left ? `（还剩 ${n.left}）` : ''}`
                : n.seal === 'cond' ? ` · 等翻篇（条件：${n.cond || '—'}）`
                  : '',
            ),
          )),
        )
        : null

      const sectionCard = card('此刻开头挂着的那段（原样）',
        h('p', { style: C.cardTitle }, `我（顺序 ${cfg.selfSectionOrder ?? '—'}）`),
        inj.selfSection
          ? h('pre', { style: C.section }, inj.selfSection)
          : h('p', { style: C.sub }, inj.selfEnabled === false ? '自我层关着。' : '「我」这一段现在读出来是空的。'),
        h('p', { style: { ...C.cardTitle, marginTop: 6 } }, `还没定的（顺序 ${cfg.unsettledSectionOrder ?? '—'}）`),
        inj.unsettledSection
          ? h('pre', { style: C.section }, inj.unsettledSection)
          : h('p', { style: C.sub }, inj.unsettledEnabled === false ? '还没定的这段关着。' : '「还没定的」这段现在读出来是空的（账本里还没有 doubt/open 的条）。'),
        h('p', { style: { ...C.cardTitle, marginTop: 6 } }, `执念（顺序 ${cfg.obsessionSectionOrder ?? '—'}）`),
        inj.obsessionSection
          ? h('pre', { style: C.section }, inj.obsessionSection)
          : h('p', { style: C.sub }, inj.obsessionEnabled === false ? '执念这段关着。' : '执念这段现在读出来是空的（还没有挂满天数的 open 旧事）。'),
        h('p', { style: { ...C.cardTitle, marginTop: 6 } }, `憧憬（顺序 ${cfg.wishesSectionOrder ?? '—'}）`),
        inj.wishesSection
          ? h('pre', { style: C.section }, inj.wishesSection)
          : h('p', { style: C.sub }, inj.wishesEnabled === false ? '憧憬这段关着。' : '憧憬这段现在读出来是空的（wishes.jsonl 里还没有惦记着的事）。'),
        h('p', { style: { ...C.cardTitle, marginTop: 6 } }, `好奇（顺序 ${cfg.curiositySectionOrder ?? '—'}）`),
        inj.curiositySection
          ? h('pre', { style: C.section }, inj.curiositySection)
          : h('p', { style: C.sub }, inj.curiosityEnabled === false ? '好奇这段关着。' : '好奇这段现在读出来是空的（还没有答了三问、还没解答的好奇）。'),
        h('p', { style: { ...C.cardTitle, marginTop: 6 } }, `知识（顺序 ${cfg.knowledgeSectionOrder ?? '—'}）`),
        inj.knowledgeSection
          ? h('pre', { style: C.section }, inj.knowledgeSection)
          : h('p', { style: C.sub }, inj.knowledgeEnabled === false ? '知识这段关着。' : '知识这段现在读出来是空的（账本里还没有 knowledge 的条）。'),
        h('p', { style: { ...C.cardTitle, marginTop: 6 } }, `习惯（顺序 ${cfg.habitSectionOrder ?? '—'}）`),
        inj.habitSection
          ? h('pre', { style: C.section }, inj.habitSection)
          : h('p', { style: C.sub }, inj.habitEnabled === false ? '习惯这段关着。' : '习惯这段现在读出来是空的（还没有习惯走到快通路）。'),
        h('p', { style: { ...C.cardTitle, marginTop: 6 } }, `我记得的（顺序 ${cfg.sectionOrder ?? '—'}）`),
        inj.section
          ? h('pre', { style: C.section }, inj.section)
          : h('p', { style: C.sub }, inj.enabled
            ? '这一段现在读出来是空的（账本里还没有能被挂上的条目）。'
            : '总开关关着，开头不挂任何东西。'),
      )

      // ---------------------------------------------------------------- 五组（定案 E，2026-11-19：按识的结构，不按考古层）
      const toggle = (key, checked, label) => Switch({
        checked,
        onChange: (e) => setForm({ ...form, [key]: e.target.checked }),
        label,
      })
      const field = (key, label, hint, width = 72, placeholder = '') => h('div', { className: 'shihai-row' },
        h('span', { className: 'shihai-k' }, label),
        h('input', { className: 'shihai-input', style: { width }, value: String(form?.[key] ?? ''), placeholder, onChange: (e) => setForm({ ...form, [key]: e.target.value }) }),
        hint ? h('span', { className: 'shihai-sub' }, hint) : null)

      // 组一 身心之间（13 键，默认开）：抄送、叫醒、心头一动
      const bodyGroup = [
        toggle('fastEnabled', form?.fastEnabled !== false, '读 dsh-body 的快层事件（只读抄一份，不变成记忆）'),
        field('bodyDir', '身体家目录', '（留空 = 默认 .dsh-body；dsh-body 配了自定义 dataDir 时填同一个，执受才不写错家；改后重载生效）', 340), // R6 顺延（R1A-06）
        field('fastSource', '事件文件', '（留空 = 自动找 body 家）', 340),
        field('fastMaxEvents', '最多留几条', '条（0–5000，超出的沉在文件里还翻得到）', 64),
        toggle('sproutBodyEnabled', form?.sproutBodyEnabled !== false, '执受反射弧——带情绪的现行通知身体（心头一动）'),
        field('sproutBodyMinLevel', '染色门浓度线', '（0.1–1，写下时颜色 ≥ 此线的种子现行时动身）', 64),
        field('sproutBodyCooldownMinutes', '动身冷却', '分钟（1–120，同一条种子两次动身的最小间隔）', 64),
        field('sproutBodyDailyCap', '每日动身', '次/天（1–20，同一条种子一天最多动身几次）', 64),
        field('sproutBodyFeelCooldownMinutes', '同感冷却', '分钟（30–720，同一种感觉两次播报的最小间隔——「心头一暖」说一次就够了）', 64),
        field('sproutBodyDailyTotalCap', '全局日帽', '次/天（3–50，所有种子合计的全局日帽）', 64),
        toggle('wakeEnabled', form?.wakeEnabled !== false, '身体越过线就把我叫醒（叫醒后说不说，我自己定）'),
        field('wakeSessionId', '目标会话', '（留空 = 自己找最近活跃的）', 340),
        field('wakeCooldownMinutes', '冷却', '分钟（0–720，两次叫醒最小间隔）', 64),
      ]

      // 组二 感（8 键，默认收）+ 状态行（feel 词，永不报小数）
      const senseGroup = [
        toggle('emotionEnabled', !!form?.emotionEnabled, '从真事里认情绪（只增不改，折出来的只是上次的笔记）'),
        field('emotionTickMinutes', '心跳间隔', '分钟（1–60，每拍把新落的真事折进情绪流）', 64),
        toggle('emotionSectionEnabled', !!form?.emotionSectionEnabled, '把【情绪】那一段挂到开头（默认关 —— 笔记不该替我说话）'),
        field('emotionSectionOrder', '情绪段顺序', '', 78),
        field('emotionMaxChars', '那段最长', '字（80–2000）', 72),
        toggle('intentEnabled', form?.intentEnabled !== false, '从 QQ 桥的消息流里认「发生了什么」（只读认一遍，不变成记忆）'),
        field('intentSource', '消息文件', '', 340, '留空＝自动扫 QQ 桥家全部分册（messages-*.jsonl）'),
        field('intentMaxEvents', '最多留几条', '条（0 = 不裁旧）', 64),
        h('p', { style: C.sub }, `当前主导：${FEEL_WORD[ec.dominant] ?? ec.label ?? '平静'}`),
      ]

      // 组三 记（12 键，默认开）：挂几条、给多少字、截在哪
      const memoryGroup = [
        field('injectLimit', '挂几条', '条（＋没结的）', 56),
        field('openLimit', '没结的挂几条', '条', 56),
        field('maxChars', '那段最长', '字', 72),
        field('sectionOrder', '段顺序', '', 78),
        field('maxTextLength', '一条最长', '字', 72),
        field('recallMaxChars', '翻账一次最多', '字（工具返回每轮都带着）', 72),
        field('recallItemMax', '每条原文最多', '字（超了截断并标明）', 72),
        toggle('streamEnabled', form?.streamEnabled !== false, '挂「昨日之流」段（读侧聚合，同 UTC 日缓存）'),
        field('streamSectionOrder', '瀑流段顺序', '（8715，习惯之后、账本之前）', 78),
        field('streamSectionMaxChars', '瀑流段最多', '字（80–2000）', 72),
        toggle('recallOrigin', form?.recallOrigin !== false, 'recall 行尾带缘起链（x 前因「…」想起 + 机读 origins）'),
        // R2（R1D-08）：待众缘生产闸的开关行（同族键照 unsettledEnabled 的 toggle 样式；
        // 关掉即回纯凸组合，识别海路线图五——philosophy.md「生产闸」口径）。
        toggle('conditionsEnabled', form?.conditionsEnabled !== false, '待众缘生产闸：关掉即回纯凸组合（识别海路线图五的跃升是加项不是地基）'),
        toggle('debug', !!form?.debug, '把每次挂载写进日志'),
      ]

      // 组四 我与思（42 键，默认收）：我是谁、我在想什么、我明白了什么
      const selfGroup = [
        field('companionName', '她的名字', '（星图中心那颗是谁；随部署而异，留空显示「我」）', 140),
        toggle('selfEnabled', form?.selfEnabled !== false, '挂「我」这一段（排在「我记得的」前面）'),
        field('selfSectionOrder', '「我」段顺序', '', 78),
        field('selfMaxChars', '「我」段最长', '字', 72),
        toggle('unsettledEnabled', form?.unsettledEnabled !== false, '挂「还没定的」这一段（doubt＋open 合一个摊位，固定晒一条）'),
        field('unsettledSectionOrder', '还没定的段顺序', '', 78),
        field('unsettledMaxChars', '还没定的段最长', '字', 72),
        toggle('habitEnabled', form?.habitEnabled !== false, '挂「习惯」这一段（走快通路的那些）'),
        field('habitSectionOrder', '习惯段顺序', '', 78),
        field('habitMaxChars', '习惯段最长', '字', 72),
        field('habitLimit', '快通路留几条', '', 56),
        toggle('curiosityEnabled', form?.curiosityEnabled !== false, '挂「好奇」这一段（我想知道什么）'),
        field('curiositySectionOrder', '好奇段顺序', '', 78),
        field('curiosityMaxChars', '好奇段最长', '字', 72),
        field('curiosityLimit', '活跃留几条', '', 56),
        toggle('knowledgeEnabled', form?.knowledgeEnabled !== false, '挂「知识」这一段（纯知识／可吸收的观点——不淡、不看时间）'),
        field('knowledgeSectionOrder', '知识段顺序', '', 78),
        field('knowledgeMaxChars', '知识段最长', '字', 72),
        field('knowledgeSectionLimit', '知识挂几条', '（按分量高的优先）', 56),
        toggle('obsessionEnabled', form?.obsessionEnabled !== false, '挂「执念」段（还挂着的旧事——读侧派生，不新建账）'),
        field('obsessionMinAgeDays', '执念算几天', '天（0–365，挂满才露头）', 64),
        field('obsessionLimit', '执念挂几条', '', 56),
        field('obsessionSectionOrder', '执念段顺序', '（8666，紧跟还没定的）', 78),
        field('obsessionMaxChars', '执念段最长', '字（80–2000）', 72),
        toggle('wishesEnabled', form?.wishesEnabled !== false, '挂「憧憬」段（将来惦记的事，wishes.jsonl 旁路存储）'),
        field('wishesLimit', '憧憬挂几条', '', 56),
        field('wishesSectionOrder', '憧憬段顺序', '（8667，紧跟执念）', 78),
        field('wishesMaxChars', '憧憬段最长', '字（80–2000）', 72),
        toggle('wanderEnabled', !!form?.wanderEnabled, '走神（DMN）：空闲在记忆图上随机走，撞到旧账记一笔被想起（默认关）'),
        field('wanderEveryMinutes', '走神间隔', '分钟（30–1440）', 64),
        field('wanderMinAgeHours', '多老的账才走', '小时（1–720）', 64),
        field('wanderDailyCap', '走神每日上限', '次/天（1–20）', 64),
        toggle('wanderShareEnabled', !!form?.wanderShareEnabled, '走神想起的旧账接进主动层分享队列（默认关；要填目标会话和目录）'),
        field('wanderShareMinWeight', '分享分量门槛', '（0.25–1，默认 0.45）', 64),
        field('wanderShareDailyCap', '分享每日上限', '条/天（1–5，默认 1）', 64),
        field('wanderShareSessionId', '分享目标会话', '（dsh-reach 的 sessionId；留空 = 不分享）', 340),
        field('wanderShareCwd', '分享目标目录', '（该会话的 cwd，给 reach 范围闸；留空 = 不分享）', 340),
        field('wanderShareQueueFile', '分享队列文件', '（留空 = <DSH_HOME>/.dsh-reach/share-queue.jsonl）', 340),
        toggle('sleepReplayEnabled', !!form?.sleepReplayEnabled, '睡眠重放：夜间窗口重读旧账，记一笔被想起（默认关）'),
        field('sleepReplayStartHour', '夜间窗口开始', '点（0–23，本地钟；默认 2 点）', 56),
        field('sleepReplayEndHour', '夜间窗口结束', '点（0–24，本地钟；默认 5 点）', 56),
        field('sleepReplayMinAgeDays', '多老的账才重读', '天（0–365，默认 7 天）', 64),
        field('sleepReplayMinItems', '一晚最少重读', '条（1–20，默认 5）', 56),
        field('sleepReplayMaxItems', '一晚最多重读', '条（1–20，默认 8）', 56),
        toggle('sleepReplayRecolorEnabled', !!form?.sleepReplayRecolorEnabled, '睡眠重放 2.0：重读后用心境给旧账重染色（默认关）'),
        field('sleepReplayRecolorMinWeight', '重染色分量门槛', '（0.25–1，默认 0.5）', 64),
        field('sleepReplayRecolorMax', '一晚最多染几条', '条（1–8，默认 2）', 56),
        toggle('sleepReplaySoothEnabled', !!form?.sleepReplaySoothEnabled, '睡眠重放·刺痛剥离：负面主导且久没重提的旧账，重读时记一笔「淡了」（默认开，门槛 30 天）'),
        field('sleepReplaySoothMinAgeDays', '剥色门槛：多久没重提', '天（0–3650，默认 30）', 64),
        field('sleepReplaySoothMax', '一晚最多剥几条', '条（1–8，默认 1）', 56),
        toggle('sleepReplayShareEnabled', !!form?.sleepReplayShareEnabled, '睡眠重放·长大后再读：把最值得白天聊的一条递给主动层（默认关）'),
        field('sleepReplayShareMinWeight', '分享分量门槛', '（0.25–1，默认 0.45）', 64),
        field('sleepReplayShareDailyCap', '一天最多分享', '条（1–5，默认 1）', 56),
        toggle('narrationEnabled', form?.narrationEnabled !== false, '挂「思量」段（恒审思量是我的动作，系统只给时机）'),
        field('narrationIntervalDays', '思量到期', '天（1–30，超过就提示「有一阵没这么看过自己了」）', 64),
        field('narrationSectionOrder', '思量段顺序', '（8662，紧跟我）', 78),
        field('narrationSectionMaxChars', '思量段最多', '字（80–2000）', 72),
      ]

      // 组五 界（4 键，默认收，敏感）：谁在听、谁能进
      const boundsGroup = [
        h('div', { style: C.row },
          h('span', { style: C.k }, '谁在听'),
          ...['off', 'soft', 'hard'].map((v) => h('label', { key: `ra-${v}`, style: { ...C.row, gap: 4, fontSize: 13 } },
            h('input', { type: 'radio', name: 'recallAudience', checked: (form?.recallAudience ?? 'off') === v, onChange: () => setForm({ ...form, recallAudience: v }) }),
            v === 'off' ? 'off（全可见，现状）' : v === 'soft' ? 'soft（别的场排尾上）' : 'hard（别的场不翻出来）',
          )),
        ),
        h('div', { style: C.row },
          h('span', { style: C.k }, '目标目录'),
          h('input', { style: { ...C.input, width: 300 }, value: form?.targetRoot ?? '', placeholder: '留空 = 哪条会话都挂', onChange: (e) => setForm({ ...form, targetRoot: e.target.value }) }),
        ),
        h('div', { style: C.row, alignItems: 'flex-start' },
          h('span', { style: { ...C.k, paddingTop: 4 } }, '放行的目录'),
          h('textarea', { style: C.area, value: form?.allowRoots ?? '', placeholder: '一行一个；留空 = 只按目标目录收窄', onChange: (e) => setForm({ ...form, allowRoots: e.target.value }) }),
        ),
        h('p', { style: C.sub }, '隔离（这些工作区完全不碰这本账）——勾上的工作区：那里的会话看不到这本账的工具，也不挂段。'),
        ...(status.workspaces ?? []).map((w) =>
          h('label', { key: `ws-${w.path}`, style: { ...C.row, gap: 6, fontSize: 13 } },
            h('input', {
              type: 'checkbox',
              checked: rootsOf(form).indexOf(w.path) >= 0,
              onChange: () => setForm({ ...form, denyRoots: toggleRoot(form?.denyRoots, w.path) }),
            }),
            `${w.title || w.path}（${w.path}）${w.sessions ? ` · ${w.sessions} 条会话` : ''}`,
          )),
        (status.workspaces ?? []).length
          ? null
          : h('p', { style: C.sub }, '没读到工作区清单，下面直接写目录也一样。'),
        h('div', { style: C.row, alignItems: 'flex-start' },
          h('span', { style: { ...C.k, paddingTop: 4 } }, '隔离目录'),
          h('textarea', { style: C.area, value: form?.denyRoots ?? '', placeholder: '一行一个目录；勾上面的工作区会写进这里', onChange: (e) => setForm({ ...form, denyRoots: e.target.value }) }),
        ),
        h('p', { style: C.sub }, '分量不在这里改 —— 那是我自己写下的判断，要动就用 forget（淡 / 按 / 松），会留痕。'),
      ]

      const logCard = card('日志末尾',
        (status.logs ?? []).length
          ? h('pre', { className: 'shihai-log' }, (status.logs ?? []).slice(-8).join('\n'))
          : h('p', { className: 'shihai-sub' }, '还没有日志'),
      )

      // timelineItems 在星图 HUD 区定义（本节复用同一份，最近十件）
      const timelineCard = card('此刻时间线（快层 · 意图 · 情绪，最近十件）',
        Timeline({ items: timelineItems }),
        h('p', { className: 'shihai-meta' }, '颜色=来源：绿 快层 · 蓝 意图 · 情绪按七类色。'))

      // 定案 E：星图 HUD（不折叠）→ 五组 → 观测台。总开关在顶栏，全页唯一显著旋钮。
      return h('div', { className: 'shihai' },
        ShihaiStyle(),
        hudBlock,
        foldSection('组一 身心之间', '身体和识之间的三根线：抄送、叫醒、心头一动。', !!folds.body, () => toggleFold('body'), ...bodyGroup),
        foldSection('组二 感', '机器从真事里认情绪、认事——认出来的只是笔记，不接管嘴。', !!folds.sense, () => toggleFold('sense'), ...senseGroup),
        foldSection('组三 记', '账本的旋钮：挂几条、给多少字、截在哪。', !!folds.memory, () => toggleFold('memory'), ...memoryGroup),
        foldSection('组四 我与思', '我是谁、我在想什么、我明白了什么——这些的旋钮都在这。', !!folds.self, () => toggleFold('self'), ...selfGroup),
        foldSection('组五 界', '谁在听、谁能进——信任的边界。', !!folds.bounds, () => toggleFold('bounds'), ...boundsGroup),
        foldSection('观测台（咱们天天看的）', '账本 · 自我 · 好奇 · 习惯 · 快层 · 意图 · 情绪 · 叫醒 · 按住的 · 原样段 · 时间线 · 日志', !!folds.observatory, () => toggleFold('observatory'),
          timelineCard, statusCard, selfCard, curiosityCard, habitCard, fastCard, intentCard, emotionCard, wakeCard, kindsCard, topCard, sealedCard, sectionCard, logCard),
      )
    }

    // ---------------------------------------------------------------- 识海总控（三件套一页看 / 改）
    /* 跨挂载的状态缓存（2026-11-29）：设置面板每次打开 HubSection 都重新 mount、res 清零，
     * 首拍回来前灯全显示「没起来（无响应详情）」——用户看到的就是「一会有一会无」。
     * 模块级 lastHubRes 让重开面板的瞬间就显示上一次的数据（带「数据 X 秒前」），不再闪灰。 */
    let lastHubRes = null
    // R2（R1D-07）：在飞闸——串行三路最坏 3×8s，而 setInterval 5 秒不看上一拍完没完，
    // 宿主一慢就叠轮（灯闪、服务端排队加长、8 秒闸成片超时）。模块级旗跨 HMR/重开面板也稳。
    let hubPollInFlight = false
    // R2（R1D-14）：各路成败形状的签名（J=读到 / E=失败 / ?=空）——poll 降噪用。
    let lastHubPollSig = ''
    const HUB_TARGETS = [
      { key: 'remember', label: '识海记忆', api: '/dsh-remember' },
      { key: 'bridge', label: 'QQ 桥', api: '/dsh-qq-bridge' },
      { key: 'body', label: '身体', api: '/dsh-body' },
      { key: 'reach', label: '主动找我', api: '/dsh-reach' },
      { key: 'family', label: '家族', api: '/web/family' },
    ]
    const HUB_SENSITIVE = /token|secret|password/i
    const HUB_REDACTED = '已配置（不回显）'
    const HS = {
      pill: { display: 'inline-flex', gap: 6, alignItems: 'center', border: '.5px solid var(--dsw-alias-border-l2)', borderRadius: 999, padding: '3px 12px', fontSize: 12.5 },
      down: { color: 'var(--dsw-alias-label-tertiary)' },
      inputW: { fontSize: 13, padding: '3px 6px', borderRadius: 6, border: '.5px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'inherit', width: 280 },
      inputN: { fontSize: 13, padding: '3px 6px', borderRadius: 6, border: '.5px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'inherit', width: 120 },
    }

    /** 三份 status → 状态灯。谁没起来谁灰，互不连坐。 */
    function hubPills(results) {
      return HUB_TARGETS.map((t) => {
        const r = results?.[t.key]
        const j = r?.j
        const ok = Boolean(j && typeof j === 'object' && j.ok !== false)
        const version = String(j?.plugin?.version ?? j?.version ?? '')
        let note
        /* 没读到过这一路（面板刚挂载、首拍未完成）→ 说「正在读」，别冤枉插件没起来。 */
        if (!r && !j) {
          return { key: t.key, label: t.label, ok: false, version: '', note: '正在读…', staleMs: null }
        }
        if (!ok) {
          // 文案诚实化（2026-11-29 热修）：超时 ≠ 没起来——插件在跑，只是 /status 在宿主
          // 单线程上排到了队尾。灯灰的时候别冤枉插件，说清是「没响应」。
          if (r?.error) {
            const detail = String(r.error)
            if (/HTTP 503/.test(detail)) {
              // R11 换轴过渡：服务侧没有该器官的状态面（器官本体在 DSH 宿主里跑）——503 是占位真话，不是没起。
              note = '在 DSH 侧跑（状态面过渡期 503）'
            } else if (t.key === 'family' && /HTTP 404/.test(detail)) {
              // 识海壳停用中（器官回归 DSH 原生运行时）——404 是常态不是事故，安静说一句（2026-12-10 配置台重设计）
              note = '识海壳未运行（器官在 DSH 侧，此灯留作壳回归用）'
            } else note = /timed out|timeout|abort/i.test(detail)
              ? `在跑，状态响应慢（${detail.slice(0, 40)}）`
              : `没起来（${detail.slice(0, 48)}）`
          }
          else if (j && j.ok === false) note = `没起来（ok:false ${String(j.error ?? '').slice(0, 40)}）`
          else note = `没起来（${String(r?.diag ?? '无响应详情').slice(0, 48)}）`
        } else if (t.key === 'bridge') note = j.running ? '桥接着' : '桥没起'
        else if (t.key === 'body') note = '心跳在'
        else if (t.key === 'reach') note = j?.engine?.enabled === false ? '总开关关着' : `心跳在 · 留话 ${j?.pending ?? 0} 句`
        else if (t.key === 'family') {
          // R11 批 F：家族心跳（监督器 30s 一拍——/web/family 读 family-status.json）
          const fam = j?.family
          if (!fam) note = '监督器不在役（数据家未迁移或已停）'
          else if (fam.supervisorDown) note = `监督器心跳超龄（${Math.round((Date.now() - Date.parse(fam.at)) / 1000)}s 前最后报）——监督器可能已停`
          else {
            const parts = (fam.children || []).map((c) => (c.mode === 'adopted' ? `${c.name} 接管` : `${c.name} ${c.alive ? '✓' : '✗'}`))
            note = parts.join(' · ') || '全家在役'
          }
        }
        else note = `账本 ${j?.summary?.total ?? 0} 条`
        return { key: t.key, label: t.label, ok, version, note, staleMs: r?.staleMs ?? null }
      })
    }

    /** effective+overrides(+editable) → 能在总控里改的行。密钥和复杂值不搬进来，去各自面板改。 */
    function hubRows(effective, overrides, editable) {
      const eff = (effective && typeof effective === 'object') ? effective : {}
      const ov = (overrides && typeof overrides === 'object') ? overrides : {}
      const isScalar = (v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
      const keys = (Array.isArray(editable) && editable.length) ? editable : Object.keys(eff)
      const rows = []
      let hidden = 0
      for (const key of keys) {
        if (!(key in eff)) continue
        const v = eff[key]
        if (HUB_SENSITIVE.test(key) || v === HUB_REDACTED || (typeof v === 'string' && v.includes('不回显'))) { hidden += 1; continue }
        const overridden = (key in ov) && JSON.stringify(ov[key]) !== JSON.stringify(v)
        if (typeof v === 'boolean') rows.push({ key, type: 'boolean', value: v, overridden })
        else if (typeof v === 'number') rows.push({ key, type: 'number', value: v, overridden })
        else if (Array.isArray(v) && v.every(isScalar)) rows.push({ key, type: 'list', value: v, overridden })
        else if (typeof v === 'string') rows.push({ key, type: 'string', value: v, overridden })
        else hidden += 1 // 对象、混杂数组：不进总控
      }
      return { rows, hidden }
    }

    /** 行 → 表单（列表摊平成逗号串，方便手改）。 */
    function hubFormFrom(rows) {
      const form = {}
      for (const r of rows ?? []) {
        form[r.key] = r.type === 'list' ? (r.value ?? []).join('，') : r.value
      }
      return form
    }

    /** 表单 vs 行：只挑真改了的键拼 patch；列表按逗号/顿号拆回去。 */
    function hubPatch(rows, form) {
      const patch = {}
      for (const r of rows ?? []) {
        const now = form?.[r.key]
        if (now === undefined) continue
        if (r.type === 'list') {
          const arr = String(now ?? '').split(/[,，、]\s*/).map((s) => s.trim()).filter(Boolean)
          if (JSON.stringify(arr) !== JSON.stringify(r.value ?? [])) patch[r.key] = arr
        } else if (r.type === 'number') {
          const n = Number(now)
          if (Number.isFinite(n) && n !== r.value) patch[r.key] = n
        } else if (r.type === 'boolean') {
          if (Boolean(now) !== Boolean(r.value)) patch[r.key] = Boolean(now)
        } else if (String(now ?? '') !== String(r.value ?? '')) {
          patch[r.key] = String(now ?? '')
        }
      }
      return patch
    }

    function HubSection() {
      const [res, setRes] = useState(lastHubRes ?? {})
      /* 识海星图的全屏内嵌（2026-11-29）：同窗口 <a> 导航会被 SPA/桌面壳拦掉（面板关了
       * 页面没开），target=_blank 又会撞桌面栅栏。改在面板上铺一层全屏 iframe——同源
       * 请求带渲染器令牌，栅栏放行；关掉即销毁，开/关语义干净。 */
      const [skyOpen, setSkyOpen] = useState(false)
      const [flip, setFlip] = useState({})
      const [cfgs, setCfgs] = useState({})
      const [open, setOpen] = useState({})

      const poll = useCallback(async () => {
        // R2（R1D-07）：在飞闸——上一拍没飞完就跳过本拍（串行错峰热修想避免的「叠轮」形状）。
        if (hubPollInFlight) return
        hubPollInFlight = true
        try {
          const out = {}
          // 串行错峰（2026-11-29 热修）：三个 /status 并行发出会在宿主单线程里排成一队，
          // 队尾的经常过闸（旧 4 秒超时，日志里成片 signal timed out）——状态灯于是成片
          // 「没起来」，其实插件都在跑。改串行 + 闸放宽到 8 秒；服务端另有 300ms 微缓存
          // 兜住同一拍的重复构建。
          for (const t of HUB_TARGETS) {
            const s0 = Date.now()
            try {
              const r = await fetch(`${t.api}/status`, {
                headers: { accept: 'application/json' },
                signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(8000) : undefined,
              })
              const raw = await r.text()
              let j = null
              try { j = JSON.parse(raw) } catch { j = null }
              const ctype = (r.headers && r.headers.get) ? (r.headers.get('content-type') ?? '') : ''
              out[t.key] = r.ok
                ? { j, diag: `HTTP ${r.status} ${ctype.slice(0, 24) || '无类型'} ${raw.length}B ${Date.now() - s0}ms` }
                : { error: `${(j && j.error) || `HTTP ${r.status}`}（${ctype.slice(0, 24) || '无类型'} ${String(raw).slice(0, 60) || '空体'}）` }
            } catch (err) {
              out[t.key] = { error: `${String(err?.message ?? err).slice(0, 60)}（${Date.now() - s0}ms）` }
            }
          }
          // R2（R1D-14）：原来每拍 console.error 一行（5 秒一条，控制台被灌满、真错误被淹没）。
          // 改成只在「这一拍有失败」或「各路成败形状变化（含首拍）」时打一次；diag 里的耗时
          // 每拍都变，不能直接当签名，按成败形状（J/E/?）比。
          const hubSig = HUB_TARGETS.map((t) => (out[t.key]?.error ? 'E' : out[t.key]?.j ? 'J' : '?')).join('')
          if (hubSig.includes('E') || hubSig !== lastHubPollSig) {
            lastHubPollSig = hubSig
            try { console.error('[dsh-remember:hub] poll', JSON.stringify(out).slice(0, 500)) } catch { /* 忽略 */ }
          }
          // 状态灯粘性（2026-11-29 热修）：/status 响应时间波动（宿主忙时某拍超时），
          // 直接 setRes 会让灯「一会有一会无」。某拍失败时保留 15 秒内的上一拍数据，
          // 标记 stale（灯不灭，显示「数据 X 秒前」）；下一拍成功自动回到实时。
          setRes((prev) => {
            const merged = {}
            const now = Date.now()
            for (const t of HUB_TARGETS) {
              const cur = out[t.key]
              const old = prev?.[t.key]
              if (cur?.error && old?.j && typeof old.at === 'number' && now - old.at < 15000) {
                merged[t.key] = { ...old, staleMs: now - old.at, diag: cur.error }
              } else if (cur?.j) {
                merged[t.key] = { ...cur, at: now, staleMs: null }
              } else {
                merged[t.key] = cur
              }
            }
            lastHubRes = merged
            return merged
          })
        } finally {
          hubPollInFlight = false
        }
      }, [])

      const loadCfg = useCallback(async (key, force) => {
        const t = HUB_TARGETS.find((x) => x.key === key)
        if (!t) return
        setCfgs((prev) => ({ ...prev, [key]: { ...prev[key], busy: true } }))
        try {
          const r = await fetch(`${t.api}/config`, { headers: { accept: 'application/json' } })
          const j = await r.json().catch(() => ({}))
          if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`)
          const { rows, hidden } = hubRows(j.effective, j.overrides, j.editable)
          setCfgs((prev) => ({ ...prev, [key]: { rows, hidden, form: force ? hubFormFrom(rows) : (prev[key]?.form ?? hubFormFrom(rows)), loaded: true, error: '', note: prev[key]?.note ?? '' } }))
        } catch (err) {
          setCfgs((prev) => ({ ...prev, [key]: { ...(prev[key] ?? {}), loaded: prev[key]?.loaded ?? false, error: String(err?.message ?? err) } }))
        }
      }, [])

      useEffect(() => {
        poll()
        const t = setInterval(poll, 5000)
        return () => clearInterval(t)
      }, [poll])

      useEffect(() => {
        const onChanged = (e) => {
          const key = e?.detail?.plugin
          if (HUB_TARGETS.some((t) => t.key === key)) {
            loadCfg(key, true)
            poll()
          }
        }
        window.addEventListener('dsh-shihai:config-changed', onChanged)
        return () => window.removeEventListener('dsh-shihai:config-changed', onChanged)
      }, [loadCfg, poll])

      const save = useCallback(async (key) => {
        const t = HUB_TARGETS.find((x) => x.key === key)
        const c = cfgs[key]
        if (!t || !c?.rows) return
        const patch = hubPatch(c.rows, c.form)
        const changed = Object.keys(patch).length
        if (!changed) {
          setCfgs((prev) => ({ ...prev, [key]: { ...prev[key], note: '没有改动' } }))
          return
        }
        setCfgs((prev) => ({ ...prev, [key]: { ...prev[key], busy: true, note: '' } }))
        try {
          const r = await fetch(`${t.api}/config`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(patch),
          })
          const j = await r.json().catch(() => ({}))
          const rejected = Array.isArray(j.rejected) ? j.rejected : []
          const accepted = Array.isArray(j.accepted) ? j.accepted : []
          setCfgs((prev) => ({ ...prev, [key]: { ...prev[key], note: rejected.length
            ? `有 ${rejected.length} 项没改成功：${rejected.map((x) => `${x.key}（${x.why ?? x.reason}）`).join('；')}`
            : `改了：${accepted.map((x) => x.key).join('、') || '（没有变化）'}` } }))
          await loadCfg(key, true)
          try { window.dispatchEvent(new CustomEvent('dsh-shihai:config-changed', { detail: { plugin: key } })) } catch { /* ignore */ }
        } catch (err) {
          setCfgs((prev) => ({ ...prev, [key]: { ...prev[key], note: `没改成：${err?.message ?? err}` } }))
        }
      }, [cfgs, loadCfg])

      const pills = hubPills(res)
      const pillRow = h('div', { className: 'shihai-row' },
        ...pills.map((p) => h('span', { key: `pill-${p.key}`, className: 'shihai-pill' },
          Dot({ ok: p.ok }),
          h('span', null, `${p.label}${p.version ? ` ${p.version}` : ''}`),
          h('span', { className: 'shihai-meta' }, p.note + (p.staleMs != null ? `（数据 ${Math.round(p.staleMs / 1000)} 秒前）` : '')),
        )),
        h('span', { className: 'shihai-meta' }, '状态灯每 5 秒自刷'),
      )

      // 2026-11-19 定案 E：单一事实源——remember 的键映射撤出总控（识海段自己带总览+五组），
      // bridge/body 部分不动。
      const HUB_MASTER = {
        bridge: { key: 'enabled', label: '总开关', page: 'QQ 薄桥' },
        body: { key: 'topUpEnabled', label: '饭钱到线自动添饭', page: '身体' },
        // 主动找我的总开关（reach PATCH 白名单 enabled: 'bool' 原样认）——三件套齐了
        reach: { key: 'enabled', label: '总开关', page: '主动找我' },
      }

      const summaryLine = (t, j) => {
        if (!j) return '（这拍没读到状态，5 秒后自刷）'
        if (t.key === 'bridge') {
          const m = j.messageLog ?? { enabled: false, stats: [] }
          return j.running
            ? `在跑，消息在递 · 等回的挂起 ${j.pendingSize ?? 0} 条 · 消息流 ${m.enabled ? `${m.stats.length} 册` : '关着'}`
            : '待机——白名单还空着，去「QQ 薄桥」页签走四步向导就活'
        }
        if (t.key === 'reach') {
          const eng = j.engine ?? {}
          const next = eng.nextAt ? `下次来看 ${new Date(eng.nextAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}` : '下次时刻未定'
          return eng.enabled === false
            ? '总开关关着——留话不送、灯也不亮；想让她随时能找你，把开关打开'
            : `心跳在 · 留话 ${j.pending ?? 0} 句待送 · ${next}`
        }
        const hb = j.heartbeat ?? {}
        const rd = j.readings ?? {}
        const hbOk = hb.lastError == null && hb.ageMs != null && hb.ageMs <= (Number(hb.tickMs) || 300000) * 2
        return `${hbOk ? '心跳正常' : '心跳不对劲（看「身体」页签红字）'}（上一拍 ${hb.ageMs != null ? Math.round(hb.ageMs / 60000) : '—'} 分钟前）· 饿 ${num(rd.hunger, 0)}% · 精力 ${num(rd.energy, 0)}%`
      }

      const flipMaster = useCallback(async (t) => {
        const j = res[t.key]?.j
        const meta = HUB_MASTER[t.key]
        const cur = j?.config?.effective?.[meta.key]
        if (typeof cur !== 'boolean') return
        setFlip((prev) => ({ ...prev, [t.key]: true }))
        try {
          const r = await fetch(`${t.api}/config`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ [meta.key]: !cur }),
          })
          const j2 = await r.json().catch(() => ({}))
          if (!r.ok && !j2.rejected) throw new Error(j2.error || `HTTP ${r.status}`)
          try { window.dispatchEvent(new CustomEvent('dsh-shihai:config-changed', { detail: { plugin: t.key } })) } catch { /* ignore */ }
        } catch { /* 改没改看下一拍状态灯，它说实话 */ }
        setFlip((prev) => ({ ...prev, [t.key]: false }))
        await poll()
      }, [res, poll])

      // 定案 E：桥/身的总控块照旧；remember 的块退役（识海段自己带总览+五组）
      const blocks = HUB_TARGETS.filter((t) => HUB_MASTER[t.key]).map((t) => {
        const p = pills.find((x) => x.key === t.key)
        const j = res[t.key]?.j
        const meta = HUB_MASTER[t.key]
        const cur = j?.config?.effective?.[meta.key]
        return h('div', { key: `hub-${t.key}`, className: 'shihai-card' },
          h('div', { className: 'shihai-row' },
            h('span', { style: { fontSize: 14.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 } },
              Dot({ ok: p?.ok }), t.label),
            p?.version ? h('span', { className: 'shihai-meta' }, p.version) : null,
            h('span', { className: 'shihai-meta' }, p?.note ?? ''),
          ),
          h('p', { className: 'shihai-sub' }, summaryLine(t, j)),
          Switch({
            checked: cur === true,
            disabled: typeof cur !== 'boolean' || !!flip[t.key],
            onChange: () => flipMaster(t),
            label: meta.label,
          }),
          h('span', { className: 'shihai-meta' }, `细配置去左边「${meta.page}」页签`),
        )
      })

      // ===== 识海 Sea · 总控（2026-12-12，猫猫：设置页也要看到统一化）：三盏灯 + 统一设置 =====
      // 三盏灯直接用 poll 的 res（三份 /status）；统一配置单次拉取 /sea/config，编辑走 POST /sea/config。
      // 没起来不报错（既有 UX 规矩）：读不到就说「读取中或没起来」，灯灰着说真话。
      const [seaCfg, setSeaCfg] = useState(null)
      const [seaNote, setSeaNote] = useState('')
      useEffect(() => {
        let alive = true
        ;(async () => {
          try {
            const r = await fetch('/dsh-remember/sea/config', { headers: { accept: 'application/json' } })
            if (!r.ok) return
            const j = await r.json()
            if (alive) setSeaCfg(j?.sea ?? j)
          } catch { /* 没起来不报错 */ }
        })()
        return () => { alive = false }
      }, [])
      const saveSea = useCallback(async () => {
        try {
          const targets = (document.getElementById('sea-targets')?.value ?? '').split('\n').map((s) => s.trim()).filter(Boolean)
          const deny = (document.getElementById('sea-deny')?.value ?? '').split('\n').map((s) => s.trim()).filter(Boolean)
          // 服务端 patchSeaConfig 吃扁平点路径键（ui.test.mjs 782 钉过）——不是嵌套对象。
          const r = await fetch('/dsh-remember/sea/config', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({
              'sea.sessions.targetSessionIds': targets,
              'sea.isolation.denyRoots': deny,
            }),
          })
          const j = await r.json().catch(() => ({}))
          const rejected = Array.isArray(j?.rejected) ? j.rejected : []
          if (!r.ok && !rejected.length) throw new Error(j?.error || `HTTP ${r.status}`)
          setSeaNote(rejected.length
            ? `没改成：${rejected.map((x) => `${x.key}（${x.why}）`).join('；')}`
            : '已保存 ✓')
        } catch (e) { setSeaNote(`没改成：${e?.message ?? e}`) }
      }, [])
      const seaLamp = (key, label) => {
        const t = res?.[key]
        const ok = Boolean(t?.j && !t?.error)
        return h('span', {
          key: `sea-${key}`,
          style: {
            display: 'inline-flex', alignItems: 'center', gap: 5, padding: '2px 9px', borderRadius: 999,
            border: '1px solid rgba(108,92,231,.35)', fontSize: 11, marginRight: 6,
            background: 'rgba(108,92,231,.08)',
          },
        },
          h('span', { style: { width: 7, height: 7, borderRadius: 999, background: ok ? '#39d98a' : 'rgba(255,255,255,.3)' } }),
          `${label} ${ok ? '●' : '○ 没起来'}`,
        )
      }
      const seaCard = h('div', { className: 'shihai-card', style: { marginBottom: 10 } },
        h('div', { className: 'shihai-row' },
          h('span', { style: { fontSize: 14.5, fontWeight: 600 } }, '识海 Sea · 总控'),
          h('span', { className: 'shihai-meta' }, '三盏灯，跟状态灯一起 5 秒自刷'),
        ),
        h('div', { className: 'shihai-row', style: { marginTop: 6 } },
          seaLamp('body', '身体'),
          seaLamp('remember', '记忆'),
          seaLamp('reach', '主动'),
        ),
        seaCfg
          ? h('details', { className: 'diag' },
            h('summary', null, '统一设置（会话目标 / 隔离规则）'),
            h('div', { className: 'din' },
              h('div', { className: 'shihai-meta' }, `统一配置 v${seaCfg.version ?? '?'} · ${seaCfg.exists ? 'sea-config.json 已接管' : '出厂配置（未启用）'}`),
              h('div', { className: 'shihai-meta', style: { marginTop: 4 } }, '会话目标（每行一个会话 id）：'),
              h('textarea', {
                id: 'sea-targets', rows: 2, defaultValue: (seaCfg.sessions?.targetSessionIds ?? []).join('\n'),
                style: { width: '100%', fontSize: 11, background: 'rgba(7,11,24,.7)', color: 'var(--ink)', border: '1px solid rgba(108,92,231,.35)', borderRadius: 8, padding: '4px 8px' },
              }),
              h('div', { className: 'shihai-meta', style: { marginTop: 4 } }, '隔离规则 denyRoots（每行一个路径）：'),
              h('textarea', {
                id: 'sea-deny', rows: 3, defaultValue: (seaCfg.isolation?.denyRoots ?? []).join('\n'),
                style: { width: '100%', fontSize: 11, background: 'rgba(7,11,24,.7)', color: 'var(--ink)', border: '1px solid rgba(108,92,231,.35)', borderRadius: 8, padding: '4px 8px' },
              }),
              h('div', { className: 'shihai-row', style: { marginTop: 6 } },
                h('button', { className: 'shihai-btn', onClick: saveSea }, '保存统一配置'),
                seaNote ? h('span', { className: 'shihai-meta' }, seaNote) : null,
              ),
            ),
          )
          : h('span', { className: 'shihai-meta' }, '统一配置读取中或没起来（不报错）'),
      )

      return h('div', { className: 'shihai' },
        ShihaiStyle(),
        h('div', null,
          h('h2', { className: 'shihai-title' }, '识海', h('span', { className: 'en' }, 'Shihai')),
          h('p', { className: 'shihai-sub' }, '识海全家一页看：谁在跑、一句话现状。桥 / 身 / 主动找我的总开关在这下面；识海自己的星图、五组旋钮和观测台也都在这一页。'),
          h('div', { className: 'shihai-row', style: { marginTop: 8 } },
            // 全屏内嵌（2026-11-29 二修）：同窗口 <a> 导航被 SPA/桌面壳拦掉（面板关了页面没开），
            // target=_blank 被转给系统浏览器撞栅栏。改为面板上方铺全屏 iframe——同源请求
            // 带渲染器令牌（Electron network session 级注入，iframe 子请求同样带上），
            // desktopBrowserAccess 放行；关掉即销毁。
            h('button', { className: 'shihai-btn shihai-btn-primary', onClick: () => setSkyOpen(true), title: '全屏星海就在这层设置上方铺开，右上角关闭' }, '✦ 打开识海星图（全屏 HUD）↗'),
            h('span', { className: 'shihai-meta' }, '整页星海——身体条、时间线、日志都在那边，右上角关闭'),
          ),
        ),
        seaCard,
        pillRow,
        ...blocks,
        RememberSection({ bodyJ: res.body?.j }),
        /* 全屏星图覆盖层（2026-11-29）：iframe 同源带渲染器令牌，desktop 栅栏放行；
         * 关闭即销毁（不算历史栈），Esc 也关。 */
        skyOpen
          ? h('div', { style: { position: 'fixed', inset: 0, zIndex: 9999, background: '#070b18' } },
            h('iframe', { src: '/dsh-remember/ui', style: { width: '100%', height: '100%', border: 'none', display: 'block' }, title: '识海星图' }),
            h('button', {
              onClick: () => setSkyOpen(false),
              style: {
                position: 'absolute', top: 44, right: 14, fontSize: 13, padding: '6px 14px', borderRadius: 9,
                border: '1px solid rgba(108,92,231,.5)', background: 'rgba(7,11,24,.85)', color: '#dfe6ff',
                cursor: 'pointer',
              },
            }, '✕ 关闭星图'),
          )
          : null,
      )
    }

    // ---------------------------------------------------------------- 挂载
    const inject = ['slots']

    function apply(ctx) {
      // 2026-11-19 并入识海段（定案 E）：dsh-remember 槽（order 9.6「记得」）退役，
      // 识海（order 9.0）成为唯一入口——总览 + 五组 + 观测台都在 HubSection 里。
      ctx.effect(
        () => ctx.slots.inject('settings.section', () => ctx.slots.register(
          { name: 'settings.section', id: 'dsh-shihai-hub', order: 9.0, label: () => '识海' },
          HubSection,
        ), 'dsh-remember: shihai hub section'),
        'dsh-remember: shihai hub section',
      )
    }

    exports.apply = apply
    exports.inject = inject
    exports.RememberSection = RememberSection
    exports.HubSection = HubSection
    exports.hubPills = hubPills
    exports.hubRows = hubRows
    exports.hubFormFrom = hubFormFrom
    exports.hubPatch = hubPatch
    exports.formFrom = formFrom
    exports.formToPatch = formToPatch
    exports.emptyForm = emptyForm
    exports.curiosityRows = curiosityRows
    exports.curiosityCounts = curiosityCounts
    exports.fastRows = fastRows
    exports.fastCounts = fastCounts
    exports.intentRows = intentRows
    exports.intentCounts = intentCounts
    exports.emotionRows = emotionRows
    exports.emotionCounts = emotionCounts
    exports.rootsOf = rootsOf
    exports.toggleRoot = toggleRoot
    return module.exports
  },
})
