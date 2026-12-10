/**
 * client.js —— 设置页里的「身体」那一节（浏览器半边）· 配置台全量版（2026-12-10）
 *
 * 为什么有这一半：宿主那半边只负责算数和写文件，界面得有个地方看。
 * 形态选 `settings.section`（跟 dsh-fish 的观测台一样）：在 App 内部同源
 * fetch `/dsh-body/*` 是通的（cookie 天然带着），独立 HTML 页会被信任栅栏挡成 401。
 *
 * 本版（身体 v2 部署日接线之后的配置台重设计）：
 *   ① 看：心跳、注入、五驱力此刻读数、她真正读到的那段字、日志末尾；
 *   ② 改：**全部功能性配置都有入口**——
 *      · 总控（v2 总开关 / 性格纪元 / 调试 / 全会话）；
 *      · 作息与三餐（睡眠窗 / 三餐时间与窗 / 错过宽限 / 补算上限）；
 *      · 五驱力动力学（v2：饥饿 / 精力 / 心情 / 烦躁 / 低落 / 深夜放大 / 状态增益）；
 *      · 性格层（v2：五项特征的基准与漂移幅度）；
 *      · 事件冲击面（v2：§6 触发表全部档位）；
 *      · 长沉默与词汇节流（v2）；
 *      · 饭钱档位（v2：餐四档 + 加饭四档）；
 *      · 快层与事件账（v1 面：TTL / 行数 / 字数 / 段名 / 顺序）；
 *      · 注入与隔离（目标 / 白名单 / 黑名单 / 段名顺序）。
 *   不提供任何"直接改她饥饿值"的开关：那是身体的事，不是配置。
 *
 * 保存纪律（升级友好）：
 *   · v1 键面照旧全量发（键少，服务端白名单再校验一遍）；
 *   · v2 参数面**只发你改过的键**（输入框没动过的键不落盘）——config.json 里不堆
 *     「跟默认值一样的冗余键」，以后核调拍板值时不会被旧默认值盖住；
 *   · 输入框显示的基准值 = `status.config.v2`（mergeV2Cfg 出口 = 核内真正生效的参数，
 *     含 DEFAULTS_V2 默认），你改过的键才显示自己的值并打上「已改」标。
 */

window.__ModuleLoader__.load({
  id: 'dsh-body',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const { createElement: h, useCallback, useEffect, useMemo, useState } = React

    const API = '/dsh-body'

    // ---------------------------------------------------------------- 样式
    const C = {
      wrap: { display: 'flex', flexDirection: 'column', gap: 14, color: 'var(--dsw-alias-label-primary)' },
      h2: { margin: 0, fontSize: 16, fontWeight: 500, lineHeight: '24px' },
      sub: { margin: 0, color: 'var(--dsw-alias-label-tertiary)', fontSize: 12.5, lineHeight: '19px' },
      card: { border: '.5px solid var(--dsw-alias-border-l2)', borderRadius: 10, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 8 },
      cardTitle: { margin: 0, fontSize: 12, fontWeight: 600, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--dsw-alias-label-tertiary)' },
      kv: { display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '5px 14px', fontSize: 13, lineHeight: '19px' },
      k: { color: 'var(--dsw-alias-label-tertiary)', whiteSpace: 'nowrap' },
      v: { wordBreak: 'break-all' },
      row: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' },
      input: { fontSize: 13, padding: '3px 6px', borderRadius: 6, border: '.5px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'inherit', width: 88 },
      inputDirty: { border: '1px solid var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-l2, rgba(127,127,127,.06))' },
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', fontSize: 12 },
      bar: { position: 'relative', height: 6, borderRadius: 3, background: 'var(--dsw-alias-border-l2)', overflow: 'hidden', flex: '1 1 120px', minWidth: 120 },
      fill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 3, background: 'var(--dsw-alias-label-primary)', opacity: 0.55 },
      fillMood: { position: 'absolute', top: 0, bottom: 0, borderRadius: 3, background: 'var(--dsw-alias-label-primary)', opacity: 0.55 },
      log: { margin: 0, padding: 10, borderRadius: 8, background: 'var(--dsw-alias-bg-l2, rgba(127,127,127,.08))', fontSize: 12, lineHeight: '18px', whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: 180, overflow: 'auto' },
      btn: { fontSize: 13, padding: '4px 12px', borderRadius: 7, border: '.5px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'inherit', cursor: 'pointer' },
      btnGhost: { fontSize: 12, padding: '2px 8px', borderRadius: 6, border: '.5px dashed var(--dsw-alias-border-l2)', background: 'transparent', color: 'var(--dsw-alias-label-tertiary)', cursor: 'pointer' },
      err: { color: 'var(--dsw-alias-label-error, #c0392b)', fontSize: 12.5, lineHeight: '19px', margin: 0 },
      ok: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 12, margin: 0 },
      meta: { margin: 0, color: 'var(--dsw-alias-label-tertiary)', fontSize: 12, lineHeight: '19px' },
      text: { fontSize: 13, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
      badge: { fontSize: 11, padding: '1px 8px', borderRadius: 99, border: '.5px solid var(--dsw-alias-border-l2)', color: 'var(--dsw-alias-label-tertiary)', whiteSpace: 'nowrap' },
      badgeOn: { fontSize: 11, padding: '1px 8px', borderRadius: 99, border: '1px solid var(--dsw-alias-label-primary)', fontWeight: 600, whiteSpace: 'nowrap' },
      saveBar: { position: 'sticky', bottom: 0, zIndex: 5, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '8px 12px', borderRadius: 10, border: '.5px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-l1, rgba(127,127,127,.05))', backdropFilter: 'blur(6px)' },
      grid2: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '6px 18px' },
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

    function num(v, digits = 1) {
      const n = Number(v)
      return Number.isFinite(n) ? n.toFixed(digits) : '—'
    }

    function meter(label, value, hint) {
      const v = Math.max(0, Math.min(100, Number(value) || 0))
      return h('div', { style: { display: 'flex', gap: 10, alignItems: 'center', fontSize: 13 } },
        h('span', { style: { ...C.k, width: 42 } }, label),
        h('div', { style: C.bar }, h('div', { style: { ...C.fill, width: `${v}%` } })),
        h('span', { style: { ...C.mono, width: 46, textAlign: 'right' } }, num(v)),
        hint ? h('span', { style: { ...C.sub, fontSize: 12 } }, hint) : null,
      )
    }

    /** 心情是 [−100,100] 的轴：中间是平的，左沉右扬——横条从中间往两边长。 */
    function moodMeter(value) {
      const v = Math.max(-100, Math.min(100, Number(value) || 0))
      const half = Math.abs(v) / 2
      const side = v >= 0
      return h('div', { style: { display: 'flex', gap: 10, alignItems: 'center', fontSize: 13 } },
        h('span', { style: { ...C.k, width: 42 } }, '心情'),
        h('div', { style: { ...C.bar, display: 'flex' } },
          h('div', { style: { width: '50%', display: 'flex', justifyContent: 'flex-end' } },
            !side ? h('div', { style: { ...C.fillMood, width: `${half}%` } }) : null),
          h('div', { style: { width: '50%' } },
            side ? h('div', { style: { ...C.fillMood, width: `${half}%` } }) : null)),
        h('span', { style: { ...C.mono, width: 46, textAlign: 'right' } }, num(v, 0)),
        h('span', { style: { ...C.sub, fontSize: 12 } }, '中间是平的'),
      )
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

    /** 折叠区：首屏只留最常用的，其余收进这里（跟「记得」页签同一个规矩）。 */
    function foldSection(title, hint, open, onToggle, ...children) {
      return h('div', { style: C.card },
        h('div', { style: C.row },
          h('button', { style: C.btn, onClick: onToggle }, `${open ? '▾' : '▸'} ${title}`),
          hint ? h('span', { style: C.meta }, hint) : null,
          children.length > 1 ? h('span', { style: { ...C.meta, marginLeft: 'auto' } }, `${children.length} 项`) : null,
        ),
        open
          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14, marginTop: 8 } }, ...children.filter(Boolean))
          : null,
      )
    }

    // ---------------------------------------------------------------- 配置表单工具
    /** 多行文本读成路径数组（换行 / 逗号 / 分号都算分隔，对齐 dsh-remember）。 */
    function splitPaths(v) {
      return String(v ?? '')
        .split(/[\n,;，；]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    }

    /** 表单里放隔离路径的那一块，读成数组。 */
    function rootsOf(form) {
      return splitPaths(form?.denyRoots)
    }

    /** 勾上／取消一个工作区，返回新的多行文本。 */
    function toggleRoot(text, path) {
      const roots = splitPaths(text)
      const i = roots.indexOf(path)
      if (i >= 0) roots.splice(i, 1)
      else roots.push(path)
      return roots.join('\n')
    }

    /** 按点路径取嵌套值（核内生效参数树）。 */
    function getPath(obj, path) {
      let cur = obj
      for (const k of String(path).split('.')) {
        if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return undefined
        cur = cur[k]
      }
      return cur
    }

    /** 按点路径写嵌套值（构补丁树用）。 */
    function setPath(obj, path, value) {
      const keys = String(path).split('.')
      let cur = obj
      for (let i = 0; i < keys.length - 1; i++) {
        const k = keys[i]
        if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {}
        cur = cur[k]
      }
      cur[keys[keys.length - 1]] = value
    }

    /** v1 面表单（照旧全量发）。 */
    function formFrom(status) {
      const cfg = status?.config?.effective ?? {}
      const meals = Array.isArray(cfg.meals) ? cfg.meals : []
      return {
        sleepStart: cfg.sleep?.start ?? '',
        sleepEnd: cfg.sleep?.end ?? '',
        meals: meals.map((m) => ({ id: m.id, label: m.label, at: m.at, windowMinutes: String(m.windowMinutes ?? '') })),
        maxCatchUpHours: String(cfg.maxCatchUpHours ?? 12),
        missedGraceMinutes: String(cfg.missedGraceMinutes ?? 5),
        topUpEnabled: Boolean(cfg.topUpEnabled),
        debug: Boolean(cfg.debug),
        applyToAll: Boolean(cfg.applyToAll),
        allowRoots: (Array.isArray(cfg.allowRoots) ? cfg.allowRoots : []).join('\n'),
        denyRoots: (Array.isArray(cfg.denyRoots) ? cfg.denyRoots : []).join('\n'),
        sectionName: String(cfg.sectionName ?? 'dsh-body'),
        sectionOrder: String(cfg.sectionOrder ?? 8800),
        eventsFile: String(cfg.eventsFile ?? ''),
        eventsEnabled: cfg.eventsEnabled !== false,
        fastEnabled: cfg.fastEnabled !== false,
        fastSectionName: String(cfg.fastSectionName ?? 'dsh-body:fast'),
        fastSectionOrder: String(cfg.fastSectionOrder ?? 8750),
        fastTtlMinutes: String(cfg.fastTtlMinutes ?? 120),
        fastMaxLines: String(cfg.fastMaxLines ?? 5),
        fastMaxChars: String(cfg.fastMaxChars ?? 300),
        targetRoot: String(cfg.targetRoot ?? ''),
        targetSessionIds: (Array.isArray(cfg.targetSessionIds) ? cfg.targetSessionIds : []).join('\n'),
        // v2 面：只存你改过的键（path → 输入框原文）；没改的键显示核内生效值、不落盘
        v2Vals: {},
      }
    }

    /** 保存补丁：v1 面全量（服务端白名单再校验），v2 面只发改动过的键。 */
    function formToPatch(form) {
      const patch = {
        sleep: { start: form.sleepStart, end: form.sleepEnd },
        meals: form.meals.map((m) => {
          const row = { id: m.id, at: m.at }
          const win = String(m.windowMinutes ?? '').trim()
          if (win) row.windowMinutes = win
          if (m.label != null && String(m.label).trim()) row.label = String(m.label).trim()
          return row
        }),
        maxCatchUpHours: form.maxCatchUpHours,
        missedGraceMinutes: form.missedGraceMinutes,
        topUpEnabled: form.topUpEnabled,
        debug: form.debug,
        applyToAll: form.applyToAll,
        allowRoots: splitPaths(form.allowRoots),
        denyRoots: splitPaths(form.denyRoots),
        sectionName: form.sectionName,
        sectionOrder: form.sectionOrder,
        eventsFile: form.eventsFile,
        eventsEnabled: form.eventsEnabled,
        fastEnabled: form.fastEnabled,
        fastSectionName: form.fastSectionName,
        fastSectionOrder: form.fastSectionOrder,
        fastTtlMinutes: form.fastTtlMinutes,
        fastMaxLines: form.fastMaxLines,
        fastMaxChars: form.fastMaxChars,
        targetRoot: form.targetRoot,
        targetSessionIds: splitPaths(form.targetSessionIds),
      }
      // v2：只发 dirty 的路径（空串 = 放弃这个键，不改）；布尔直接发
      const v2Patch = {}
      let v2Count = 0
      for (const [path, raw] of Object.entries(form.v2Vals ?? {})) {
        if (typeof raw === 'boolean') {
          setPath(v2Patch, path, raw)
          v2Count++
          continue
        }
        const s = String(raw ?? '').trim()
        if (!s) continue
        setPath(v2Patch, path, s)
        v2Count++
      }
      if (v2Count) patch.v2 = v2Patch
      return { patch, v2Count }
    }

    // ---------------------------------------------------------------- 配置控件
    /**
     * 数字参数行：显示核内生效值做底（placeholder），改过才显示自己的值 + 高亮边。
     * props: path（v2 点路径）、label、unit、hint、width。
     */
    function numRow(ctx, path, label, unit, hint, width = 92) {
      const eff = getPath(ctx.eff, path)
      const dirty = Object.prototype.hasOwnProperty.call(ctx.form.v2Vals ?? {}, path)
      const val = dirty ? String(ctx.form.v2Vals[path]) : ''
      return h('div', { key: path, style: { ...C.row, flexWrap: 'nowrap', alignItems: 'baseline' }, title: hint ? `${label}：${hint}` : label },
        h('span', { style: { ...C.k, width: ctx.labelWidth ?? 150, flexShrink: 0 } }, label),
        h('input', {
          style: { ...C.input, width, ...(dirty ? C.inputDirty : {}) },
          value: val,
          placeholder: eff != null ? String(eff) : '默认',
          onChange: (e) => ctx.setV2(path, e.target.value),
        }),
        unit ? h('span', { style: { ...C.sub, fontSize: 11.5, whiteSpace: 'nowrap' } }, unit) : null,
        hint ? h('span', { style: { ...C.sub, fontSize: 11.5, flex: '1 1 auto', minWidth: 120 } }, hint) : null,
      )
    }

    /** 布尔参数行（checkbox）。 */
    function boolRow(ctx, path, label, hint) {
      const eff = getPath(ctx.eff, path)
      const dirty = Object.prototype.hasOwnProperty.call(ctx.form.v2Vals ?? {}, path)
      const checked = dirty ? Boolean(ctx.form.v2Vals[path]) : Boolean(eff)
      return h('div', { key: path, style: { ...C.row, flexWrap: 'nowrap' }, title: hint || label },
        h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' } },
          h('input', {
            type: 'checkbox',
            checked,
            onChange: (e) => ctx.setV2(path, e.target.checked),
          }),
          h('span', { style: { ...C.k, width: ctx.labelWidth ?? 150, whiteSpace: 'normal' } }, label),
        ),
        hint ? h('span', { style: { ...C.sub, fontSize: 11.5, flex: '1 1 auto', minWidth: 120 } }, hint) : null,
      )
    }

    /** 区头：标题 + 本区改动数 + 「还原本区」。 */
    function zoneHead(title, paths) {
      const n = paths.filter((p) => Object.prototype.hasOwnProperty.call(ctx0.form?.v2Vals ?? {}, p)).length
      return h('div', { style: { ...C.row, marginBottom: 4 } },
        h('span', { style: { ...C.cardTitle, textTransform: 'none', letterSpacing: 0, fontSize: 13 } }, title),
        n ? h('span', { style: { ...C.badgeOn } }, `已改 ${n} 项`) : null,
        n ? h('button', { style: C.btnGhost, onClick: () => ctx0.revert(paths) }, '还原本区') : null,
      )
    }

    // ctx0：numRow/boolRow/zoneHead 的当前帧上下文（BodySection 每次渲染重绑）
    let ctx0 = { form: null, eff: {}, setV2: () => {}, revert: () => {}, labelWidth: 150 }

    function BodySection() {
      const [status, setStatus] = useState(null)
      const [error, setError] = useState('')
      const [form, setForm] = useState(null)
      const [busy, setBusy] = useState(false)
      const [note, setNote] = useState('')
      const [test, setTest] = useState(null)
      const [testBusy, setTestBusy] = useState(false)
      const [folds, setFolds] = useState({
        master: true, schedule: false, hunger: false, energy: false, mood: false,
        angerSad: false, night: false, traits: false, shocks: false, silenceVocab: false,
        tiers: false, fast: false, injection: false, observatory: false,
      })
      const toggleFold = useCallback((k) => setFolds((prev) => ({ ...prev, [k]: !prev[k] })), [])

      const load = useCallback(async (force) => {
        try {
          const r = await fetch(`${API}/status`, { headers: { accept: 'application/json' } })
          const j = await r.json().catch(() => ({}))
          if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`)
          setStatus(j)
          setError('')
          setForm((prev) => (force ? formFrom(j) : (prev ?? formFrom(j))))
        } catch (err) {
          setError(`${err?.message ?? err}（插件可能还没重启，或者这一页没被信任栅栏放行）`)
        }
      }, [])

      useEffect(() => {
        load()
        const t = setInterval(load, 5000)
        return () => clearInterval(t)
      }, [load])

      const eff = useMemo(() => status?.config?.v2 ?? {}, [status])

      const setV2 = useCallback((path, value) => {
        setForm((prev) => {
          const next = { ...prev, v2Vals: { ...prev.v2Vals, [path]: value } }
          return next
        })
      }, [])

      const revert = useCallback((paths) => {
        setForm((prev) => {
          const vals = { ...prev.v2Vals }
          for (const p of paths) delete vals[p]
          return { ...prev, v2Vals: vals }
        })
      }, [])

      const ctx = useMemo(() => ({ form, eff, setV2, revert, labelWidth: 170 }), [form, eff, setV2, revert])
      ctx0 = ctx

      const save = useCallback(async () => {
        if (!form) return
        setBusy(true)
        setNote('')
        try {
          const { patch, v2Count } = formToPatch(form)
          const r = await fetch(`${API}/config`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(patch),
          })
          const j = await r.json().catch(() => ({}))
          const rejected = Array.isArray(j.rejected) ? j.rejected : []
          if (!r.ok) {
            setNote(rejected.length
              ? `有 ${rejected.length} 项没改成功：${rejected.map((x) => `${x.key}（${x.reason}）`).join('；')}${Array.isArray(j.accepted) && j.accepted.length ? `；其余 ${j.accepted.length} 项也因此未落盘` : ''}`
              : `没改成：${j.error || `HTTP ${r.status}`}`)
            return
          }
          const v2Acc = (j.accepted ?? []).filter((k) => String(k).startsWith('v2.')).length
          setNote(rejected.length
            ? `有 ${rejected.length} 项没改成功：${rejected.map((x) => `${x.key}（${x.reason}）`).join('；')}`
            : `改了 ${j.accepted?.length ?? 0} 项${v2Count ? `（v2 参数 ${v2Acc} 项）` : ''}。两秒内生效。`)
          await load(true)
          try { window.dispatchEvent(new CustomEvent('dsh-shihai:config-changed', { detail: { plugin: 'body' } })) } catch { /* ignore */ }
        } catch (err) {
          setNote(`没改成：${err?.message ?? err}`)
        } finally {
          setBusy(false)
        }
      }, [form, load])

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

      const head = h('div', null,
        h('div', { style: { ...C.row, gap: 8 } },
          h('h2', { style: { ...C.h2, marginRight: 0 } }, '身体'),
          status && status.config?.v2?.enabled === true
            ? h('span', { style: C.badgeOn }, 'v2 运行中')
            : h('span', { style: C.badge }, 'v1 兼容模式（v2 未开）'),
        ),
        h('p', { style: C.sub }, status
          ? `dsh-body ${status.plugin?.version ?? ''} · 已经在跑 · ${status.plugin?.dataDir ?? ''}`
          : '给她的那一小副身体：一日三餐看饭钱，精力随作息，心情按听见的话涨落。'),
      )

      if (error) {
        return h('div', { style: C.wrap }, head,
          card('连不上', h('p', { style: C.err }, error), h('button', { style: C.btn, onClick: load }, '再试一次')),
        )
      }
      if (!status || !form) {
        return h('div', { style: C.wrap }, head, h('p', { style: C.sub }, '正在读…'))
      }

      const hb = status.heartbeat ?? {}
      const inj = status.injection ?? {}
      const rd = status.readings ?? {}
      const ml = status.meals ?? {}
      const tp = status.topUp ?? {}
      const cfg = status.config?.effective ?? {}
      const tg = status.targets ?? {}
      const v2On = eff.enabled === true
      const st = status.state ?? null

      // 首屏健康卡：一句人话说清身体现状（v2 下五驱力全量显示）
      const hbOk = hb.lastError == null && hb.ageMs != null && hb.ageMs <= (Number(hb.tickMs) || 300000) * 2
      const healthCard = card('身体现在怎么样',
        h('p', { style: { ...C.text, fontSize: 14.5 } },
          hbOk
            ? `● 心跳正常（每 ${fmtAge(hb.tickMs)} 一拍，上一拍 ${fmtAge(hb.ageMs)} 前）`
            : hb.lastError
              ? '● 心跳在报错（红字在下面）'
              : '◐ 心跳还没落过地（刚起来？等一拍再看）'),
        v2On
          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
            meter('饥饿', rd.hunger),
            meter('精力', rd.energy),
            moodMeter(rd.mood),
            meter('烦躁', rd.anger, '渲染门槛 45——稀有但真实'),
            meter('低落', rd.sadness, '渲染门槛 45'),
          )
          : h('p', { style: C.sub },
            `饿 ${num(rd.hunger, 0)}% · 精力 ${num(rd.energy, 0)}% · 心情 ${num((Number(rd.mood) || 0) + 50, 0)}% · 身体记在 ${status.plugin?.dataDir ?? '默认位置'}`),
        hb.lastError ? h('p', { style: C.err }, `上次心跳出错：${hb.lastError}`) : null,
        inj.lastError ? h('p', { style: C.err }, `注入出错：${inj.lastError}`) : null,
      )

      // ---- 区定义（全部功能性配置；v2 参数用 numRow/boolRow 铺）----

      // ① 总控与核心开关
      const masterPaths = ['enabled', 'traitsEpoch']
      const masterZone = foldSection('总控与核心开关', v2On ? 'v2 运行中——关掉即回 v1，不回滚代码' : 'v2 未开——打开走 v2 核（五驱力/性格漂移/状态生长句）',
        !!folds.master, () => toggleFold('master'),
        h('div', null, zoneHead('核心开关', [...masterPaths])),
        boolRow(ctx, 'enabled', '启用身体 v2', '开着走 v2 核（状态迁移自动做，读数零跳变）；关掉回 v1，一键的事'),
        numRow(ctx, 'traitsEpoch', '性格纪元', '', '换一个数 = 性格层重新摇（胃口/韧性/社交/敏感/底色全部按新种子重抽）——想让她「换个脾气」就 +1', 110),
        h('div', { style: C.row },
          h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' } },
            h('input', { type: 'checkbox', checked: !!form.debug, onChange: (e) => setForm({ ...form, debug: e.target.checked }) }),
            '调试：把每次注入的原文写进日志'),
          h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' } },
            h('input', { type: 'checkbox', checked: !!form.applyToAll, onChange: (e) => setForm({ ...form, applyToAll: e.target.checked }) }),
            '所有会话都挂身体'),
        ),
      )

      // ② 作息与三餐（v1 键面——v2 的三餐锚从它消化，K-2）
      const scheduleZone = foldSection('作息与三餐', '睡眠窗 · 三餐时间与窗 · 错过宽限 · 补算上限',
        !!folds.schedule, () => toggleFold('schedule'),
        h('div', { style: C.row },
          h('span', { style: C.k }, '睡眠窗'),
          h('input', { style: C.input, value: form.sleepStart, placeholder: '23:00', onChange: (e) => setForm({ ...form, sleepStart: e.target.value }) }),
          h('span', { style: C.k }, '→'),
          h('input', { style: C.input, value: form.sleepEnd, placeholder: '08:00', onChange: (e) => setForm({ ...form, sleepEnd: e.target.value }) }),
          h('span', { style: C.sub }, '跨天写 23:00 → 08:00；睡着回精力、饿涨得慢'),
        ),
        ...(form.meals ?? []).map((m, i) => h('div', { key: `meal-${m.id}`, style: C.row },
          h('span', { style: { ...C.k, width: 42 } }, m.label),
          h('input', {
            style: C.input, value: m.at ?? '', placeholder: '08:30',
            onChange: (e) => { const meals = [...form.meals]; meals[i] = { ...meals[i], at: e.target.value }; setForm({ ...form, meals }) },
          }),
          h('span', { style: C.sub }, '窗'),
          h('input', {
            style: { ...C.input, width: 56 }, value: m.windowMinutes ?? '', placeholder: '90',
            onChange: (e) => { const meals = [...form.meals]; meals[i] = { ...meals[i], windowMinutes: e.target.value }; setForm({ ...form, meals }) },
          }),
          h('span', { style: C.sub }, '分钟'),
          h('input', {
            style: { ...C.input, width: 90 }, value: m.label ?? '', placeholder: '名字（不带数字）',
            onChange: (e) => { const meals = [...form.meals]; meals[i] = { ...meals[i], label: e.target.value }; setForm({ ...form, meals }) },
          }),
        )),
        h('div', { style: C.row },
          h('span', { style: C.k }, '错过宽限'),
          h('input', { style: { ...C.input, width: 64 }, value: form.missedGraceMinutes, onChange: (e) => setForm({ ...form, missedGraceMinutes: e.target.value }) }),
          h('span', { style: C.sub }, '分钟——饭点窗关了再等这么久才记「没吃上」'),
          h('span', { style: { ...C.k, marginLeft: 16 } }, '补算上限'),
          h('input', { style: { ...C.input, width: 64 }, value: form.maxCatchUpHours, onChange: (e) => setForm({ ...form, maxCatchUpHours: e.target.value }) }),
          h('span', { style: C.sub }, '小时——关机很久后最多补算多少，免得一口气饿死'),
        ),
        h('div', { style: C.row },
          h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' } },
            h('input', { type: 'checkbox', checked: !!form.topUpEnabled, onChange: (e) => setForm({ ...form, topUpEnabled: e.target.checked }) }),
            '饭钱涨了就算加饭（不等饭点，当场吃）'),
        ),
      )

      // ③ 饥饿（v2）
      const hungerZone = foldSection('饥饿动力学（v2）', 'θ 涨速 · σ 阵发——饿意是一阵一阵的（Q1 拍板 B）',
        !!folds.hunger, () => toggleFold('hunger'),
        h('div', null, zoneHead('饥饿', ['hunger.theta', 'hunger.sigma'])),
        numRow(ctx, 'hunger.theta', '基础涨速 θ', '/h', '越高饿得越快；拍板 0.8'),
        numRow(ctx, 'hunger.sigma', '阵发强度 σ', '', '每次心跳附加的随机波动幅度——大就是「一阵一阵」更明显；拍板 5.0'),
      )

      // ④ 精力（v2）
      const energyPaths = ['energy.theta', 'energy.thetaSleepMul', 'energy.sigma', 'energy.baselineInSleep', 'energy.workPerHour', 'energy.restPerHour', 'energy.sleepRecoverPerHour', 'energy.workWindowMin']
      const energyZone = foldSection('精力动力学（v2）', '慢烧慢回（Q2 拍板 B）；干活掉、休息回、睡觉大回血',
        !!folds.energy, () => toggleFold('energy'),
        h('div', null, zoneHead('精力', energyPaths)),
        numRow(ctx, 'energy.theta', '消耗速率 θ', '/h', '拍板 1.2'),
        numRow(ctx, 'energy.thetaSleepMul', '睡眠时 θ 倍数', '×', '睡眠窗内消耗×这个倍数（变相回血）；拍板 2', 70),
        numRow(ctx, 'energy.sigma', '波动 σ', '', '拍板 3.5'),
        numRow(ctx, 'energy.baselineInSleep', '睡中基线', '%', '睡着时精力往这条线靠；拍板 96', 70),
        numRow(ctx, 'energy.workPerHour', '干活消耗', '/h', '宿主来取身体段＝在动：每掉多少（负数）；默认 −5'),
        numRow(ctx, 'energy.restPerHour', '休息恢复', '/h', '没干活时慢慢回；默认 4'),
        numRow(ctx, 'energy.sleepRecoverPerHour', '睡眠回血', '/h', '睡眠窗里额外回的量；默认 15'),
        numRow(ctx, 'energy.workWindowMin', '工作计费窗', '分钟', '取一次段算多久的「在动」；拍板 30', 70),
      )

      // ⑤ 心情（v2）
      const moodPaths = ['mood.kappa', 'mood.gamma', 'mood.sigma', 'mood.vMax', 'mood.eventClamp', 'mood.dayNetClamp', 'mood.halfLifePosH', 'mood.halfLifeNegH']
      const moodZone = foldSection('心情动力学（v2）', '二阶欠阻尼弹簧 + 事件记忆库——有惯性、有动量、会回摆',
        !!folds.mood, () => toggleFold('mood'),
        h('div', null, zoneHead('心情', moodPaths)),
        numRow(ctx, 'mood.kappa', '弹簧 κ', '/h²', '越大越想弹回基线；拍板 0.15（自振周期 ≈18h）'),
        numRow(ctx, 'mood.gamma', '阻尼 γ', '/h', '越大回摆停得越快；拍板 0.35（包络半存期 ≈4h）'),
        numRow(ctx, 'mood.sigma', '噪声 σ', '', '每天的无名起伏量；拍板 2.2'),
        numRow(ctx, 'mood.vMax', '动量钳位', '', '心情变化速度的上限（§5.4 之二）；拍板 12', 70),
        numRow(ctx, 'mood.eventClamp', '单事件钳位', '', '一件事最多掀多少（防一言毁一天）；拍板 18', 70),
        numRow(ctx, 'mood.dayNetClamp', '日净变幅钳位', '', '一天之内事件推动的总量上限（防情绪化失真）；拍板 45', 70),
        numRow(ctx, 'mood.halfLifePosH', '暖的半存期', 'h', '被暖到的事件多久淡一半（Q3 拍板：暖 4h+）', 70),
        numRow(ctx, 'mood.halfLifeNegH', '怼的半存期', 'h', '被怼的事件多久淡一半（Q3 拍板：怼 2-3h——不对称韧性）', 70),
      )

      // ⑥ 烦躁与低落（v2）
      const angerSadPaths = ['anger.theta', 'anger.accelDiv', 'anger.sigma', 'sadness.theta', 'sadness.accelDiv', 'sadness.sigma']
      const angerSadZone = foldSection('烦躁与低落（v2）', '高值加速：越气越容易更气（÷accelDiv 变速）',
        !!folds.angerSad, () => toggleFold('angerSad'),
        h('div', null, zoneHead('烦躁 / 低落', angerSadPaths)),
        numRow(ctx, 'anger.theta', '烦躁回线 θ', '', '往这条线贴地游走；拍板 0.55'),
        numRow(ctx, 'anger.accelDiv', '加速除数', '', 'θ_eff = θ×(1+X÷这个数)——越小高值时越刹不住；拍板 60', 80),
        numRow(ctx, 'anger.sigma', '波动 σ', '', '拍板 1.2'),
        numRow(ctx, 'sadness.theta', '低落回线 θ', '', '拍板 0.28'),
        numRow(ctx, 'sadness.accelDiv', '加速除数', '', '拍板 80', 80),
        numRow(ctx, 'sadness.sigma', '波动 σ', '', '拍板 0.9'),
      )

      // ⑦ 深夜与状态增益（v2）
      const nightPaths = ['night.enabled', 'night.fromHour', 'night.toHour', 'night.mul', 'stateGain.hungerThr', 'stateGain.hungerK', 'stateGain.hungerDiv', 'stateGain.moodThr', 'stateGain.moodK', 'stateGain.moodDiv', 'stateGain.cap']
      const nightZone = foldSection('深夜放大与状态增益（v2）', '深夜情绪放大 ×1.2（Q8）；饿着被怼最狠 ×1.8、心情好被暖最顺 ×1.5',
        !!folds.night, () => toggleFold('night'),
        h('div', null, zoneHead('深夜 / 状态增益', nightPaths)),
        boolRow(ctx, 'night.enabled', '启用深夜放大', '深夜窗里的情绪冲击按倍率放大（Q8 拍板 A）'),
        numRow(ctx, 'night.fromHour', '深夜从', '点', '拍板 23', 60),
        numRow(ctx, 'night.toHour', '深夜到', '点', '拍板 1（跨午夜）', 60),
        numRow(ctx, 'night.mul', '放大倍率', '×', '拍板 1.2', 70),
        numRow(ctx, 'stateGain.hungerThr', '饿增益线', '%', '饿过这条线，负面事件放大开始（§5.3）；拍板 60', 80),
        numRow(ctx, 'stateGain.hungerK', '饿增益斜率 K', '', '拍板 0.8', 60),
        numRow(ctx, 'stateGain.hungerDiv', '饿增益除数', '', '×(1+0.8·max(0,hunger−60)/40) → 饿着被怼最多 ×1.8；拍板 40', 80),
        numRow(ctx, 'stateGain.moodThr', '心情增益线', '', '心情好过这条线，正面事件放大开始；拍板 20', 80),
        numRow(ctx, 'stateGain.moodK', '心情增益斜率 K', '', '拍板 0.5', 60),
        numRow(ctx, 'stateGain.moodDiv', '心情增益除数', '', '×(1+0.5·max(0,mood−20)/80) → 心情好被暖最多 ×1.5；拍板 80', 80),
        numRow(ctx, 'stateGain.cap', '连乘封顶', '×', '多重增益乘在一起的上限（§5.3）；拍板 2.5', 70),
      )

      // ⑧ 性格层（v2）
      const traitPaths = ['traits.appetite.mu', 'traits.appetite.spread', 'traits.resilience.mu', 'traits.resilience.spread', 'traits.sociability.mu', 'traits.sociability.spread', 'traits.sensitivity.mu', 'traits.sensitivity.spread', 'traits.moodBase.mu', 'traits.moodBase.spread']
      const traitsZone = foldSection('性格层（v2）', '每天按种子重摇的底色——有蔫日有旺日，但不判若两人（Q5 ±15% 档）',
        !!folds.traits, () => toggleFold('traits'),
        h('div', null, zoneHead('性格五项', traitPaths)),
        h('p', { style: C.meta }, 'mu = 这项特征的基准强度（1 = 标准人）；spread = 每天漂移幅度（0 = 恒定，±15% 档是拍板）。改完想让她换个脾气，去「总控」把性格纪元 +1。'),
        numRow(ctx, 'traits.appetite.mu', '胃口 · 基准', '', '低胃口日会真的吃不下（词汇桶「胃口不振」的因）；拍板 1'),
        numRow(ctx, 'traits.appetite.spread', '胃口 · 漂移', '', '拍板 0.15', 70),
        numRow(ctx, 'traits.resilience.mu', '韧性 · 基准', '', '负向冲击 ÷韧性——韧性高挨得住事；拍板 1'),
        numRow(ctx, 'traits.resilience.spread', '韧性 · 漂移', '', '拍板 0.15', 70),
        numRow(ctx, 'traits.sociability.mu', '社交 · 基准', '', '长沉默阈值 ×社交（独处时的想念节奏）；拍板 1'),
        numRow(ctx, 'traits.sociability.spread', '社交 · 漂移', '', '拍板 0.15', 70),
        numRow(ctx, 'traits.sensitivity.mu', '敏感 · 基准', '', '正向情绪 ×敏感——容易被暖到也容易被撩动；拍板 1'),
        numRow(ctx, 'traits.sensitivity.spread', '敏感 · 漂移', '', '拍板 0.15', 70),
        numRow(ctx, 'traits.moodBase.mu', '心情底色 · 基准', '', '每天的基准心情线（−8~10）；拍板 1'),
        numRow(ctx, 'traits.moodBase.spread', '心情底色 · 漂移', '', '拍板 6（非比值特征，按值域折算）', 70),
      )

      // ⑨ 事件冲击面（v2 §6 全表）
      const shockPaths = [
        'shocks.missed.aMin', 'shocks.missed.aMax', 'shocks.missed.sMin', 'shocks.missed.sMax',
        'shocks.hungerEdge.threshold', 'shocks.hungerEdge.rearmBelow', 'shocks.hungerEdge.aMin', 'shocks.hungerEdge.aMax',
        'shocks.tense.levelGate', 'shocks.tense.aMin', 'shocks.tense.aMax',
        'shocks.lonely.sMin', 'shocks.lonely.sMax',
        'shocks.warmCalm.aMin', 'shocks.warmCalm.aMax', 'shocks.warmCalm.sMin', 'shocks.warmCalm.sMax',
        'shocks.praise.mood', 'shocks.praise.anger', 'shocks.praise.sadness',
        'shocks.insult.mood', 'shocks.insult.anger',
        'shocks.sadEvent.mood', 'shocks.sadEvent.sadness',
        'shocks.meal.energy', 'shocks.meal.calmAnger', 'shocks.meal.calmSadness', 'shocks.meal.calmFillAtLeast',
        'shocks.topup.energy', 'shocks.topup.calmAnger',
      ]
      const shocksZone = foldSection('事件冲击面（v2）', '一句话进来，五驱力动多少——§6 触发表全部档位',
        !!folds.shocks, () => toggleFold('shocks'),
        h('div', null, zoneHead('事件冲击', shockPaths)),
        h('p', { style: C.meta }, 'a = 烦躁轴冲击量，s = 低落轴冲击量；区间 [min,max] 每次抽一个数（带性格与深夜缩放）。'),
        h('p', { style: { ...C.cardTitle, marginTop: 2 } }, '错过一顿'),
        numRow(ctx, 'shocks.missed.aMin', '烦躁 [下限', '', '拍板 12', 70),
        numRow(ctx, 'shocks.missed.aMax', '烦躁 上限]', '', '拍板 18', 70),
        numRow(ctx, 'shocks.missed.sMin', '低落 [下限', '', '拍板 8', 70),
        numRow(ctx, 'shocks.missed.sMax', '低落 上限]', '', '拍板 12', 70),
        h('p', { style: { ...C.cardTitle, marginTop: 2 } }, '饿到线且当餐已错过（§6 行二：烦成 anger）'),
        numRow(ctx, 'shocks.hungerEdge.threshold', '触发线', '%', '饿过这条线武装；拍板 75', 70),
        numRow(ctx, 'shocks.hungerEdge.rearmBelow', '回装线', '%', '饿回这条线以下重新武装（防反复触发）；拍板 65', 70),
        numRow(ctx, 'shocks.hungerEdge.aMin', '烦躁 [下限', '', '拍板 6', 70),
        numRow(ctx, 'shocks.hungerEdge.aMax', '烦躁 上限]', '', '拍板 10', 70),
        h('p', { style: { ...C.cardTitle, marginTop: 2 } }, '心头一动（remember 染色：紧绷/坐立 → anger 轴）'),
        numRow(ctx, 'shocks.tense.levelGate', '强度门槛', '', 'Q7 拍板：level ≥ 0.6 才进 anger 轴（双层闸之一）', 70),
        numRow(ctx, 'shocks.tense.aMin', '烦躁 [下限', '', '拍板 8', 70),
        numRow(ctx, 'shocks.tense.aMax', '烦躁 上限]', '', '拍板 14', 70),
        h('p', { style: { ...C.cardTitle, marginTop: 2 } }, '心头一动（孤独/低落 → sadness 轴）'),
        numRow(ctx, 'shocks.lonely.sMin', '低落 [下限', '', '拍板 10', 70),
        numRow(ctx, 'shocks.lonely.sMax', '低落 上限]', '', '拍板 16', 70),
        h('p', { style: { ...C.cardTitle, marginTop: 2 } }, '被暖到（好事件是双轴的解药）'),
        numRow(ctx, 'shocks.warmCalm.aMin', '烦躁 [下限', '', '负值=解药：拍板 −6（填负数）', 70),
        numRow(ctx, 'shocks.warmCalm.aMax', '烦躁 上限]', '', '拍板 −10（填负数）', 70),
        numRow(ctx, 'shocks.warmCalm.sMin', '低落 [下限', '', '拍板 −4（填负数）', 70),
        numRow(ctx, 'shocks.warmCalm.sMax', '低落 上限]', '', '拍板 −8（填负数）', 70),
        h('p', { style: { ...C.cardTitle, marginTop: 2 } }, '外部手写行（v1 兼容直通）'),
        numRow(ctx, 'shocks.praise.mood', '被夸 · 心情', '', '拍板 12', 70),
        numRow(ctx, 'shocks.praise.anger', '被夸 · 烦躁', '', '拍板 −8', 70),
        numRow(ctx, 'shocks.praise.sadness', '被夸 · 低落', '', '拍板 −5', 70),
        numRow(ctx, 'shocks.insult.mood', '被骂 · 心情', '', '拍板 −10', 70),
        numRow(ctx, 'shocks.insult.anger', '被骂 · 烦躁', '', '拍板 18', 70),
        numRow(ctx, 'shocks.sadEvent.mood', '丧事 · 心情', '', '拍板 −14', 70),
        numRow(ctx, 'shocks.sadEvent.sadness', '丧事 · 低落', '', '拍板 15', 70),
        h('p', { style: { ...C.cardTitle, marginTop: 2 } }, '吃饭解压 / 加饭解压（§6 行八九）'),
        numRow(ctx, 'shocks.meal.energy', '吃饭 · 回精力', '', '拍板 6', 70),
        numRow(ctx, 'shocks.meal.calmAnger', '吃饭 · 平烦躁', '', '拍板 −5', 70),
        numRow(ctx, 'shocks.meal.calmSadness', '吃饭 · 平低落', '', '拍板 −3', 70),
        numRow(ctx, 'shocks.meal.calmFillAtLeast', '解压门槛 fill', '', '这顿吃到多少以上才解压（吃不饱不解压）；拍板 10', 80),
        numRow(ctx, 'shocks.topup.energy', '加饭 · 回精力', '', '拍板 4', 70),
        numRow(ctx, 'shocks.topup.calmAnger', '加饭 · 平烦躁', '', '拍板 −3', 70),
      )

      // ⑩ 长沉默与词汇节流（v2）
      const silenceVocabPaths = ['silence.baseHours', 'silence.maxPerDay', 'silence.sadMin', 'silence.sadMax', 'silence.moodMin', 'silence.moodMax', 'vocab.dailyCap', 'vocab.minIntervalMin', 'vocab.textCooldownH', 'vocab.warmedCooldownMin']
      const silenceVocabZone = foldSection('长沉默与词汇节流（v2）', '多久没说话算「想她」；状态句一天最多说几句',
        !!folds.silenceVocab, () => toggleFold('silenceVocab'),
        h('div', null, zoneHead('沉默 / 词汇', silenceVocabPaths)),
        h('p', { style: { ...C.cardTitle, marginTop: 2 } }, '长沉默（Q4 拍板 B：阈值 6h · 日限 2 · 文案「有点想她了」）'),
        numRow(ctx, 'silence.baseHours', '沉默阈值', 'h', '这么久没她的动静就算「长沉默」（壳侧计时 ×社交）', 70),
        numRow(ctx, 'silence.maxPerDay', '日上限', '次', '一天最多触发几次想念', 60),
        numRow(ctx, 'silence.sadMin', '低落 [下限', '', '拍板 6', 70),
        numRow(ctx, 'silence.sadMax', '低落 上限]', '', '拍板 12', 70),
        numRow(ctx, 'silence.moodMin', '心情 [下限', '', '拍板 3', 70),
        numRow(ctx, 'silence.moodMax', '心情 上限]', '', '拍板 6', 70),
        h('p', { style: { ...C.cardTitle, marginTop: 2 } }, '词汇节流（Q6 拍板 B：日帽 6 · 间隔 ≥90 分 · 同句 24h 不复用）'),
        numRow(ctx, 'vocab.dailyCap', '状态句日帽', '句', '计入帽的七个桶；想念句不占帽（事件层另限）', 60),
        numRow(ctx, 'vocab.minIntervalMin', '最小间隔', '分钟', '两句状态句之间至少隔多久', 70),
        numRow(ctx, 'vocab.textCooldownH', '同句冷却', 'h', '同一句话多久内不复用', 70),
        numRow(ctx, 'vocab.warmedCooldownMin', '被暖到冷却', '分钟', '「被暖到」桶的读侧冷却', 80),
      )

      // ⑪ 饭钱档位（v2 量纲）
      const mealTierPaths = ['tiers.meal.feast.fill', 'tiers.meal.feast.mood', 'tiers.meal.full.fill', 'tiers.meal.full.mood', 'tiers.meal.light.fill', 'tiers.meal.light.mood', 'tiers.meal.snack.fill', 'tiers.meal.snack.mood']
      const topupRows = getPath(eff, 'tiers.topup') ?? []
      const tiersZone = foldSection('饭钱档位（v2）', '这顿吃成几分饱、加饭档怎么分——R11 量纲随动后的值',
        !!folds.tiers, () => toggleFold('tiers'),
        h('div', null, zoneHead('餐档', mealTierPaths)),
        h('p', { style: C.meta }, 'fill = 这顿减掉的饥饿；mood = 心情加成。档位名（feast/full/light/snack）由壳侧按饭钱在 v1 tiers 上判定后传入，这里只调每档的量。'),
        numRow(ctx, 'tiers.meal.feast.fill', ' feast · 吃掉', '饿', '拍板 14', 64),
        numRow(ctx, 'tiers.meal.feast.mood', 'feast · 心情', '', '拍板 6', 64),
        numRow(ctx, 'tiers.meal.full.fill', ' full · 吃掉', '饿', '拍板 10', 64),
        numRow(ctx, 'tiers.meal.full.mood', 'full · 心情', '', '拍板 4', 64),
        numRow(ctx, 'tiers.meal.light.fill', ' light · 吃掉', '饿', '拍板 5', 64),
        numRow(ctx, 'tiers.meal.light.mood', 'light · 心情', '', '拍板 2', 64),
        numRow(ctx, 'tiers.meal.snack.fill', ' snack · 吃掉', '饿', '拍板 2', 64),
        numRow(ctx, 'tiers.meal.snack.mood', 'snack · 心情', '', '拍板 0', 64),
        h('div', { style: { ...C.row, marginTop: 6 } },
          h('span', { style: C.cardTitle }, '加饭档（饭钱涨多少 → 记哪一档）'),
          h('button', {
            style: C.btnGhost,
            onClick: () => {
              const rows = [...topupRows.map((r) => ({ ...r }))]
              rows.push({ min: 0, fill: 0, mood: 0, label: '新档' })
              ctx.setV2('tiers.topup', JSON.stringify(rows))
            },
          }, '加一档'),
        ),
        h('p', { style: C.meta }, 'min 按从大到小匹配（饭钱 ≥ min 就认这一档）；label 别带数字。'),
        ...topupRows.map((row, i) => h('div', { key: `topup-${i}`, style: C.row },
          h('span', { style: { ...C.k, width: 30 } }, `#${i + 1}`),
          h('span', { style: C.sub }, '≥¥'),
          h('input', {
            style: { ...C.input, width: 64 },
            value: String(row.min ?? ''),
            onChange: (e) => {
              const rows = topupRows.map((r) => ({ ...r }))
              rows[i] = { ...rows[i], min: e.target.value === '' ? '' : Number(e.target.value) }
              ctx.setV2('tiers.topup', JSON.stringify(rows))
            },
          }),
          h('span', { style: C.sub }, '吃掉'),
          h('input', {
            style: { ...C.input, width: 56 },
            value: String(row.fill ?? ''),
            onChange: (e) => {
              const rows = topupRows.map((r) => ({ ...r }))
              rows[i] = { ...rows[i], fill: e.target.value === '' ? '' : Number(e.target.value) }
              ctx.setV2('tiers.topup', JSON.stringify(rows))
            },
          }),
          h('span', { style: C.sub }, '心情'),
          h('input', {
            style: { ...C.input, width: 56 },
            value: String(row.mood ?? ''),
            onChange: (e) => {
              const rows = topupRows.map((r) => ({ ...r }))
              rows[i] = { ...rows[i], mood: e.target.value === '' ? '' : Number(e.target.value) }
              ctx.setV2('tiers.topup', JSON.stringify(rows))
            },
          }),
          h('input', {
            style: { ...C.input, width: 90 },
            value: String(row.label ?? ''),
            onChange: (e) => {
              const rows = topupRows.map((r) => ({ ...r }))
              rows[i] = { ...rows[i], label: e.target.value }
              ctx.setV2('tiers.topup', JSON.stringify(rows))
            },
          }),
          h('button', {
            style: C.btnGhost,
            onClick: () => {
              const rows = topupRows.filter((_, j) => j !== i)
              if (!rows.length) return
              ctx.setV2('tiers.topup', JSON.stringify(rows))
            },
          }, '删'),
        )),
        Object.prototype.hasOwnProperty.call(ctx.form.v2Vals ?? {}, 'tiers.topup')
          ? h('div', { style: C.row }, h('button', { style: C.btnGhost, onClick: () => ctx.revert(['tiers.topup']) }, '还原加饭档')) 
          : null,
      )

      // ⑫ 快层与事件账（v1 面）
      const fastZone = foldSection('快层与事件账（v1 面）', '【刚刚】段：TTL / 行数 / 字数 / 段名 / 顺序；事件账开关',
        !!folds.fast, () => toggleFold('fast'),
        h('div', { style: C.row },
          h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' } },
            h('input', { type: 'checkbox', checked: !!form.eventsEnabled, onChange: (e) => setForm({ ...form, eventsEnabled: e.target.checked }) }),
            '写事件账（body-events.jsonl——v1/v2 的事件与状态句都落这里）'),
          h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' } },
            h('input', { type: 'checkbox', checked: !!form.fastEnabled, onChange: (e) => setForm({ ...form, fastEnabled: e.target.checked }) }),
            '挂【刚刚】段'),
        ),
        h('div', { style: C.row },
          h('span', { style: C.k }, '事件账路径'),
          h('input', { style: { ...C.input, width: 300 }, value: form.eventsFile, placeholder: '留空 = <dataDir>/body-events.jsonl', onChange: (e) => setForm({ ...form, eventsFile: e.target.value }) }),
        ),
        h('div', { style: C.row },
          h('span', { style: C.k }, '段名'),
          h('input', { style: { ...C.input, width: 130 }, value: form.fastSectionName, onChange: (e) => setForm({ ...form, fastSectionName: e.target.value }) }),
          h('span', { style: C.sub }, '顺序'),
          h('input', { style: { ...C.input, width: 76 }, value: form.fastSectionOrder, onChange: (e) => setForm({ ...form, fastSectionOrder: e.target.value }) }),
          h('span', { style: C.sub }, '（账本段 8720 之后、身体段 8800 之前）'),
        ),
        h('div', { style: C.row },
          h('span', { style: C.k }, '新鲜窗 TTL'),
          h('input', { style: { ...C.input, width: 64 }, value: form.fastTtlMinutes, onChange: (e) => setForm({ ...form, fastTtlMinutes: e.target.value }) }),
          h('span', { style: C.sub }, '分钟（0 = 不限）'),
          h('span', { style: { ...C.k, marginLeft: 16 } }, '最多几行'),
          h('input', { style: { ...C.input, width: 56 }, value: form.fastMaxLines, onChange: (e) => setForm({ ...form, fastMaxLines: e.target.value }) }),
          h('span', { style: { ...C.k, marginLeft: 16 } }, '整段最多'),
          h('input', { style: { ...C.input, width: 64 }, value: form.fastMaxChars, onChange: (e) => setForm({ ...form, fastMaxChars: e.target.value }) }),
          h('span', { style: C.sub }, '字'),
        ),
      )

      // ⑬ 注入与隔离（v1 面）
      const injectionZone = foldSection('注入与隔离', '只挂给谁 · 白名单 / 黑名单 · 段名与顺序',
        !!folds.injection, () => toggleFold('injection'),
        h('div', { style: C.row, alignItems: 'flex-start' },
          h('span', { style: { ...C.k, paddingTop: 4 } }, '目标目录'),
          h('input', { style: { ...C.input, width: 320 }, value: form.targetRoot, placeholder: '留空 = 自动用她的家（fishHome）', onChange: (e) => setForm({ ...form, targetRoot: e.target.value }) }),
        ),
        h('div', { style: C.row, alignItems: 'flex-start' },
          h('span', { style: { ...C.k, paddingTop: 4 } }, '目标会话'),
          h('textarea', { style: { ...C.input, height: 40, width: 320 }, value: form.targetSessionIds, placeholder: '一行一个 sessionId；留空 = 读她 home.json 里的', onChange: (e) => setForm({ ...form, targetSessionIds: e.target.value }) }),
        ),
        h('div', { style: C.row },
          h('span', { style: C.k }, '段名 / 顺序'),
          h('input', { style: { ...C.input, width: 130 }, value: form.sectionName, onChange: (e) => setForm({ ...form, sectionName: e.target.value }) }),
          h('span', { style: { ...C.input, border: 'none', width: 8, padding: 0, background: 'transparent' } }),
          h('input', { style: { ...C.input, width: 76 }, value: form.sectionOrder, onChange: (e) => setForm({ ...form, sectionOrder: e.target.value }) }),
          h('span', { style: C.sub }, '（身份类段 8500–8700 之后）'),
        ),
        h('p', { style: C.sub }, '隔离（denyRoots）优先于一切放行——命中的会话连身体段都不挂，先隔离、后放行。'),
        ...(status.workspaces ?? []).map((w) =>
          h('label', { key: `ws-${w.path}`, style: { ...C.row, gap: 6, fontSize: 13 } },
            h('input', {
              type: 'checkbox',
              checked: rootsOf(form).indexOf(w.path) >= 0,
              onChange: () => setForm({ ...form, denyRoots: toggleRoot(form?.denyRoots, w.path) }),
            }),
            `${w.title || w.path}（${w.path}）${w.sessions ? ` · ${w.sessions} 条会话` : ''}`)),
        (status.workspaces ?? []).length
          ? null
          : h('p', { style: C.sub }, '没读到工作区清单，直接在下面写目录也一样。'),
        h('div', { style: C.row, alignItems: 'flex-start' },
          h('span', { style: { ...C.k, paddingTop: 4 } }, '隔离目录'),
          h('textarea', { style: { ...C.input, height: 44, width: 340 }, value: form.denyRoots, placeholder: '一行一个目录；勾上面的工作区会写进这里', onChange: (e) => setForm({ ...form, denyRoots: e.target.value }) }),
        ),
        h('div', { style: C.row, alignItems: 'flex-start' },
          h('span', { style: { ...C.k, paddingTop: 4 } }, '放行目录'),
          h('textarea', { style: { ...C.input, height: 44, width: 340 }, value: form.allowRoots, placeholder: '一行一个；留空 = 按目标目录收窄', onChange: (e) => setForm({ ...form, allowRoots: e.target.value }) }),
        ),
      )

      // ⑭ 观测台
      const heartbeatCard = card('运行状态',
        kv([
          ['插件', h('span', { style: C.mono }, `${status.plugin?.name ?? 'dsh-body'} ${status.plugin?.version ?? ''}`)],
          ['核', v2On ? '身体 v2（五驱力 + 性格层 + 状态生长句）' : '身体 v1（现役兼容面）'],
          ['启动于', fmtWhen(status.plugin?.startedAt)],
          ['已运行', fmtAge(status.plugin?.uptimeMs)],
          ['上次心跳', `${fmtWhen(hb.lastAt)}${hb.ageMs != null ? `（${fmtAge(hb.ageMs)}前）` : ''}`],
          ['下次心跳', fmtWhen(hb.nextAt)],
          ['心跳间隔', fmtAge(hb.tickMs)],
          ['注入次数', `${inj.renderCount ?? 0} 次${inj.lastRenderAt ? `，最近 ${fmtWhen(inj.lastRenderAt)}` : ''}`],
          ['挂着的会话', (inj.sessions ?? []).length
            ? (inj.sessions ?? []).map((s) => `${s.sessionId}${s.cwd ? ` @ ${s.cwd}` : ''}`).join('；')
            : '还没有会话挂上（她要先开一次对话）'],
        ]),
      )
      const readCard = card('此刻',
        v2On
          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
            meter('饥饿', rd.hunger),
            meter('精力', rd.energy),
            moodMeter(rd.mood),
            meter('烦躁', rd.anger),
            meter('低落', rd.sadness))
          : (h('div', null,
            meter('饥饿', rd.hunger),
            meter('精力', rd.energy),
            moodMeter(rd.mood),
            rd.anger ? meter('生气', rd.anger) : null,
            rd.sadness ? meter('难过', rd.sadness) : null)),
        kv([
          ['饭钱', rd.balance == null ? '读不到（没有用量账本）' : `¥${num(rd.balance, 3)}`],
          ['这顿吃成', rd.tier?.label ?? '—'],
          ['最近一餐', ml.lastMeal ? `${ml.lastMeal.label ?? ml.lastMeal.id ?? '一餐'} · ${fmtWhen(ml.lastMeal.at ?? ml.lastMeal.atMs)}` : '还没吃过'],
          ['下一顿', ml.next ? `${ml.next.label} ${ml.next.at}` : '今天没了'],
          ['错过的', (ml.missed ?? []).length ? (ml.missed ?? []).join('、') : '没有'],
          [
            '最近加饭',
            tp.last
              ? `+¥${num(tp.last.amount, 2)}（${tp.last.tierLabel || '添了些'}）· ${fmtWhen(tp.last.at ?? tp.last.atMs)}`
              : tp.enabled
                ? '还没添过'
                : '已关掉（饭钱涨了也不加）',
          ],
        ]),
        status.bodyText
          ? h('div', null,
            h('p', { style: { ...C.cardTitle, marginTop: 4 } }, '她此刻读到的（原样）'),
            h('pre', { style: C.log }, status.bodyText))
          : null,
      )
      const logCard = card('日志末尾',
        status.logs?.length
          ? h('pre', { style: C.log }, status.logs.slice(-8).join('\n'))
          : h('p', { style: C.sub }, '还没有日志'),
      )
      const observatoryZone = foldSection('观测台', '运行状态 · 此刻读数 · 日志 · 自检',
        !!folds.observatory, () => toggleFold('observatory'),
        heartbeatCard, readCard, logCard,
        h('div', { style: C.row },
          h('button', { style: C.btn, disabled: testBusy, onClick: runSelfTest }, testBusy ? '测着呢…' : '测一下：心跳和读写'),
          test
            ? (test.ok
              ? h('span', { style: C.ok }, `✅ ${test.note ?? '都通'}（${test.ms ?? '—'} 毫秒）`)
              : h('span', { style: C.err }, `❌ ${test.note ?? '自检没过'}`))
            : h('span', { style: C.meta }, '按一下当场验证：心跳新鲜、数据目录写得进。'),
        ),
      )

      // 保存条：改动计数 + 全部还原 + 保存
      const v2DirtyCount = Object.keys(form.v2Vals ?? {}).length
      const saveBar = h('div', { style: C.saveBar },
        h('button', { style: { ...C.btn, fontWeight: 600 }, disabled: busy, onClick: save }, busy ? '保存中…' : '保存全部改动'),
        v2DirtyCount ? h('span', { style: C.badgeOn }, `v2 参数改了 ${v2DirtyCount} 项`) : null,
        v2DirtyCount ? h('button', { style: C.btnGhost, onClick: () => setForm({ ...form, v2Vals: {} }) }, '全部还原') : null,
        note ? h('span', { style: note.includes('没改成功') || note.includes('没改成') ? C.err : C.ok }, note) : null,
        !note ? h('span', { style: C.meta }, '输入框里灰字是核内生效值；只有你改过的键才落盘。') : null,
      )

      return h('div', { style: C.wrap },
        head,
        healthCard,
        saveBar,
        masterZone,
        scheduleZone,
        foldSection('五驱力动力学（v2）', '五个子区：饥饿 / 精力 / 心情 / 烦躁与低落 / 深夜与状态增益——各自点开调', !!folds.dynamics, () => toggleFold('dynamics'),
          h('div', { style: C.grid2 },
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } }, hungerZone, angerSadZone),
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } }, energyZone, moodZone, nightZone),
          ),
        ),
        traitsZone,
        shocksZone,
        silenceVocabZone,
        tiersZone,
        fastZone,
        injectionZone,
        observatoryZone,
      )
    }

    // ---------------------------------------------------------------- 挂载
    const inject = ['slots']

    function apply(ctx) {
      ctx.effect(
        () => ctx.slots.inject('settings.section', () => ctx.slots.register(
          { name: 'settings.section', id: 'dsh-body', order: 8, label: () => '身体' },
          BodySection,
        ), 'dsh-body: settings section'),
        'dsh-body: settings section',
      )
    }

    module.exports = { apply, inject }
    return module.exports
  },
})
