/**
 * client.js —— 设置页里的「QQ 薄桥」那一节（浏览器半边）
 *
 * v0.11.0 全量重排（2026-12-09 迁机夜，她点题「该有的配置都要有入口，简单易懂，不缺 token」）：
 *   布局 = 健康卡 + 五段主列（连接/白名单/目标会话/回话行为/收图收文件）
 *        + 三折叠（壳侧托管/会话隔离/观测台）+ 统一保存条。
 *   30 个可配键（lib/report.js VALIDATORS 全集）每个都有入口，每个入口都带人话提示。
 *   token 两个口（HTTP/WS）都是「只写不读」：留空 = 不改，填了 = 保存时带上；值不回显。
 *   sessionId 保存后立即生效（v0.10.5 服务端热生效）；其余键热重载/重启后生效——页面上写清楚，不装作即时生效。
 */
window.__ModuleLoader__.load({
  id: 'dsh-qq-bridge',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const { createElement: h, useCallback, useEffect, useState } = React

    const API = '/dsh-qq-bridge'
    const MB = 1048576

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
      input: { fontSize: 13, padding: '3px 6px', borderRadius: 6, border: '.5px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'inherit', width: 220 },
      inputWide: { fontSize: 13, padding: '3px 6px', borderRadius: 6, border: '.5px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'inherit', width: 320 },
      area: { fontSize: 12.5, padding: '6px 8px', borderRadius: 6, border: '.5px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'inherit', width: '100%', minHeight: 54, fontFamily: 'ui-monospace, Consolas, monospace', resize: 'vertical' },
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', fontSize: 12 },
      btn: { fontSize: 13, padding: '4px 12px', borderRadius: 7, border: '.5px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'inherit', cursor: 'pointer' },
      btnPrimary: { fontSize: 13.5, padding: '6px 18px', borderRadius: 7, border: '.5px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-fill-primary, rgba(127,127,127,.14))', color: 'inherit', cursor: 'pointer', fontWeight: 600 },
      err: { color: 'var(--dsw-alias-label-error, #c0392b)', fontSize: 12.5, lineHeight: '19px', margin: 0 },
      ok: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 12, margin: 0 },
      good: { color: 'var(--dsw-alias-label-success, #2e7d32)', fontSize: 12.5, margin: 0 },
      label: { fontSize: 12.5, color: 'var(--dsw-alias-label-tertiary)' },
      badge: { fontSize: 12, padding: '2px 10px', borderRadius: 999, border: '.5px solid var(--dsw-alias-border-l2)' },
      chips: { display: 'flex', gap: 6, flexWrap: 'wrap' },
      chip: { fontSize: 11.5, padding: '2px 8px', borderRadius: 6, border: '.5px solid var(--dsw-alias-border-l2)', color: 'var(--dsw-alias-label-tertiary)' },
      dirty: { fontSize: 12, color: 'var(--dsw-alias-label-warning, #b8860b)' },
      divider: { height: 0, borderTop: '.5px solid var(--dsw-alias-border-l2)', margin: '2px 0' },
    }
    C.meta = { ...C.label, fontSize: 12 }

    function card(title, ...children) {
      return h('div', { style: C.card }, h('h3', { style: C.cardTitle }, title), ...children.filter(Boolean))
    }

    function kv(pairs) {
      return h('div', { style: C.kv }, ...pairs.filter(Boolean).flatMap(([k, v]) => [
        h('span', { key: `k-${k}`, style: C.k }, k),
        h('span', { key: `v-${k}`, style: C.v }, v),
      ]))
    }

    /** 折叠区：跟「记得」「身体」页签同一个规矩（2026-11-15 小白改版）。 */
    function foldSection(title, hint, open, onToggle, ...children) {
      return h('div', { style: C.card },
        h('div', { style: C.row },
          h('button', { style: C.btn, onClick: onToggle }, `${open ? '▾' : '▸'} ${title}`),
          hint ? h('span', { style: C.meta }, hint) : null,
        ),
        open
          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14, marginTop: 8 } }, ...children.filter(Boolean))
          : null,
      )
    }

    /** 统一字段行：标签在上、控件在中、人话提示在下。 */
    function field(label, control, hint) {
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 3 } },
        h('span', { style: C.label }, label),
        control,
        hint ? h('span', { style: C.meta }, hint) : null,
      )
    }

    function textRow(label, value, onChange, placeholder, hint, wide) {
      return field(label,
        h('input', { style: wide ? C.inputWide : C.input, value, placeholder: placeholder || '', onChange: (e) => onChange(e.target.value) }),
        hint)
    }

    function passRow(label, value, onChange, placeholder, hint) {
      return field(label,
        h('input', { style: C.inputWide, type: 'password', value, placeholder: placeholder || '', onChange: (e) => onChange(e.target.value), autoComplete: 'new-password' }),
        hint)
    }

    function areaRow(label, value, onChange, hint, placeholder) {
      return field(label,
        h('textarea', { style: C.area, value, placeholder: placeholder || '', onChange: (e) => onChange(e.target.value) }),
        hint)
    }

    function checkRow(label, checked, onChange, hint) {
      return h('label', { style: { display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 } },
        h('input', { type: 'checkbox', checked, onChange: (e) => onChange(e.target.checked) }),
        h('span', null, label),
        hint ? h('span', { style: C.label }, hint) : null,
      )
    }

    function numRow(label, value, onChange, hint, width) {
      return field(label,
        h('input', { style: { ...C.input, width: width || 110 }, value, inputMode: 'numeric', onChange: (e) => onChange(e.target.value.replace(/[^\d.]/g, '')) }),
        hint)
    }

    // ---------------------------------------------------------------- 工具
    /** 相对时间（侧门出口/心跳的新鲜度用，v0.10.2）。 */
    function agoText(ts) {
      const s = Math.max(0, Date.now() - Number(ts ?? 0))
      if (s < 60000) return `${Math.round(s / 1000)} 秒前`
      if (s < 3600000) return `${Math.round(s / 60000)} 分钟前`
      return `${Math.round(s / 3600000)} 小时前`
    }

    /** 多行文本读成数组（换行 / 逗号 / 分号都算分隔，对齐 dsh-remember）。 */
    function splitLines(v) {
      return String(v ?? '')
        .split(/[\n,;，；]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    }

    /** 表单里隔离目录那一行读成数组（对齐 dsh-remember）。 */
    function rootsOf(form) {
      return splitLines(form?.denyRoots)
    }

    /** 勾上／取消一个工作区路径，返回新的多行文本。 */
    function toggleRoot(text, path) {
      const roots = splitLines(text)
      const i = roots.indexOf(path)
      if (i >= 0) roots.splice(i, 1)
      else roots.push(path)
      return roots.join('\n')
    }

    /** 有效配置 → 表单。缺省键按「用点现场」的默认值显示，所见即所得。 */
    function formFrom(effective) {
      const c = effective ?? {}
      return {
        enabled: c.enabled !== false,
        // ① 连接
        onebotHttp: c.onebotHttp ?? 'http://127.0.0.1:3000',
        onebotWs: c.onebotWs ?? 'ws://127.0.0.1:3001',
        selfUin: c.selfUin ?? '',
        // ② 白名单
        allowUsers: (c.allowUsers ?? []).join('\n'),
        allowGroups: (c.allowGroups ?? []).join('\n'),
        groupFlow: c.groupFlow === true,
        // 侧门-only（v0.13.0）：默认开——缺省按开算，只有显式 false 才显示为关
        groupSideDoorOnly: c.groupSideDoorOnly !== false,
        wakeWords: (c.wakeWords ?? ['Amikar']).join('\n'),
        wakeCooldownMinutes: String(c.wakeCooldownMinutes ?? 10),
        // ③ 目标会话
        sessionId: c.sessionId ?? '',
        // ④ 回话行为
        promptPrefix: c.promptPrefix ?? '【QQ】',
        pokeBack: c.pokeBack !== false,
        replyMaxChars: String(c.replyMaxChars ?? 500),
        staleSeconds: String(c.staleSeconds ?? 300),
        // ⑤ 收图收文件
        photoStoreEnabled: c.photoStoreEnabled !== false,
        photoMaxBytesMb: String(Math.round(((Number(c.photoMaxBytes ?? 8 * MB)) / MB) * 10) / 10),
        photoMaxPerMessage: String(c.photoMaxPerMessage ?? 4),
        fileStoreEnabled: c.fileStoreEnabled !== false,
        mediaRetentionDays: String(c.mediaRetentionDays ?? 45),
        stickerEnabled: c.stickerEnabled !== false,
        // 消息流两键（2026-12-10 全量审核补回）：v0.11.0 重排时丢了入口，
        // formToPatch 一直引用着 formFrom 里不存在的字段——POST 时变 undefined
        // 被 JSON.stringify 丢弃，设置页既看不到也改不了这两个键。
        messageLogEnabled: c.messageLogEnabled !== false,
        messageLogMaxLines: String(c.messageLogMaxLines ?? 2000),
        // 进阶：壳侧托管
        transport: c.transport ?? '',
        shellUrl: c.shellUrl ?? '',
        syncTimeoutMs: String(c.syncTimeoutMs ?? 120000),
        // 会话隔离
        targetRoot: c.targetRoot ?? '',
        allowRoots: (c.allowRoots ?? []).join('\n'),
        denyRoots: (c.denyRoots ?? []).join('\n'),
      }
    }

    /** 表单 → POST 正文。token 只写不读：填了才带上；空串键照发（validator 认空串）。 */
    function formToPatch(form, httpToken, wsToken) {
      const patch = {
        enabled: form.enabled,
        onebotHttp: form.onebotHttp,
        onebotWs: form.onebotWs,
        selfUin: form.selfUin,
        sessionId: form.sessionId,
        promptPrefix: form.promptPrefix,
        allowUsers: splitLines(form.allowUsers),
        allowGroups: splitLines(form.allowGroups),
        groupFlow: form.groupFlow,
        groupSideDoorOnly: form.groupSideDoorOnly,
        wakeWords: splitLines(form.wakeWords),
        wakeCooldownMinutes: form.wakeCooldownMinutes,
        pokeBack: form.pokeBack,
        replyMaxChars: form.replyMaxChars,
        staleSeconds: form.staleSeconds,
        messageLogEnabled: form.messageLogEnabled,
        messageLogMaxLines: form.messageLogMaxLines,
        photoStoreEnabled: form.photoStoreEnabled,
        photoMaxBytes: Math.round(Number(form.photoMaxBytesMb || 0) * MB),
        photoMaxPerMessage: form.photoMaxPerMessage,
        fileStoreEnabled: form.fileStoreEnabled,
        mediaRetentionDays: form.mediaRetentionDays,
        stickerEnabled: form.stickerEnabled,
        transport: form.transport || '',
        shellUrl: form.shellUrl || '',
        syncTimeoutMs: form.syncTimeoutMs,
        targetRoot: form.targetRoot,
        allowRoots: splitLines(form.allowRoots),
        denyRoots: splitLines(form.denyRoots),
      }
      const ht = String(httpToken ?? '').trim()
      const wt = String(wsToken ?? '').trim()
      if (ht) patch.httpToken = ht
      if (wt) patch.wsToken = wt
      return patch
    }

    function BridgeSection() {
      const [status, setStatus] = useState(null)
      const [error, setError] = useState('')
      const [form, setForm] = useState(null)
      const [busy, setBusy] = useState(false)
      const [note, setNote] = useState('')
      const [failed, setFailed] = useState([]) // 保存被拒的键
      const [savedSnap, setSavedSnap] = useState('') // 已保存形态的指纹（脏检查）
      const [httpToken, setHttpToken] = useState('') // 只写不读
      const [wsToken, setWsToken] = useState('')   // 只写不读
      const [test, setTest] = useState(null)
      const [testBusy, setTestBusy] = useState(false)
      const [folds, setFolds] = useState({ shell: false, fence: false, obs: false })
      const toggleFold = useCallback((k) => setFolds((prev) => ({ ...prev, [k]: !prev[k] })), [])

      const load = useCallback(async (force) => {
        try {
          const r = await fetch(`${API}/status`, { headers: { accept: 'application/json' } })
          const j = await r.json().catch(() => ({}))
          if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`)
          setStatus(j)
          setError('')
          setForm((prev) => {
            if (prev && !force) return prev
            const f = formFrom(j?.config?.effective)
            setSavedSnap(JSON.stringify(f))
            return f
          })
        } catch (err) {
          setError(`${err?.message ?? err}（桥可能没起，或这一页没被信任栅栏放行）`)
        }
      }, [])

      useEffect(() => {
        load()
        const t = setInterval(load, 5000)
        return () => clearInterval(t)
      }, [load])

      const save = useCallback(async () => {
        if (!form) return
        setBusy(true)
        setNote('')
        setFailed([])
        try {
          const patch = formToPatch(form, httpToken, wsToken)
          const r = await fetch(`${API}/config`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(patch),
          })
          const j = await r.json().catch(() => ({}))
          if (!r.ok && !j.rejected) throw new Error(j.error || `HTTP ${r.status}`)
          const rejected = Array.isArray(j.rejected) ? j.rejected : []
          setFailed(rejected)
          const accepted = j.accepted ?? []
          if (rejected.length) {
            setNote(`有 ${rejected.length} 项没改成功，其余已写盘。`)
          } else {
            const f2 = formFrom(j?.overrides ?? status?.config?.effective)
            setSavedSnap(JSON.stringify(f2))
            setNote(`改了 ${accepted.length || 0} 项：sessionId 立即生效；其余键热重载/重启后生效。`)
          }
          setHttpToken('')
          setWsToken('')
          await load()
          try { window.dispatchEvent(new CustomEvent('dsh-shihai:config-changed', { detail: { plugin: 'bridge' } })) } catch { /* ignore */ }
        } catch (err) {
          setNote(`没改成：${err?.message ?? err}`)
        } finally {
          setBusy(false)
        }
      }, [form, httpToken, wsToken, load, status])

      const runSelfTest = useCallback(async () => {
        setTestBusy(true)
        setTest(null)
        try {
          const r = await fetch(`${API}/selftest`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({
              onebotHttp: form?.onebotHttp ?? '',
              // HTTP token 框填了就用新值试；留空 = 用 config.json 里已配好的
              httpToken: (httpToken ?? '').trim(),
            }),
          })
          const j = await r.json().catch(() => ({}))
          setTest(j)
        } catch (err) {
          setTest({ ok: false, note: `没连上：${err?.message ?? err}` })
        } finally {
          setTestBusy(false)
        }
      }, [form, httpToken])

      const head = h('div', null,
        h('div', { style: C.row },
          h('h2', { style: C.h2 }, 'QQ 薄桥'),
          status
            ? h('span', { style: { ...C.badge, color: status.running ? 'var(--dsw-alias-label-success, #2e7d32)' : 'var(--dsw-alias-label-tertiary)' } },
                status.running ? '● 在跑' : '○ 待机')
            : null,
          status ? h('span', { style: C.meta }, `v${status.plugin?.version ?? ''}`) : null,
        ),
        h('p', { style: C.sub }, '收 QQ 的私聊和群 @，递进会话；回话按挂起精确认主发回去。改完记得点最底下的「保存全部改动」。'),
      )

      if (error) {
        return h('div', { style: C.wrap }, head,
          card('连不上', h('p', { style: C.err }, error), h('button', { style: C.btn, onClick: load }, '再试一次')),
        )
      }
      if (!status || !form) {
        return h('div', { style: C.wrap }, head, h('p', { style: C.sub }, '正在读…'))
      }

      const set = (key) => (v) => setForm((f) => ({ ...f, [key]: v }))
      const ml = status.messageLog ?? { enabled: false, stats: [] }
      const fence = status.fence ?? {}
      const hb = status.heartbeat ?? null
      const sd = status.sideDoor ?? null
      const eff = status.config?.effective ?? {}

      // 脏检查：跟最近一次保存/加载的形态比
      const dirty = savedSnap !== JSON.stringify(form) || httpToken.trim() || wsToken.trim()

      // 健康卡 chips
      const targetTitle = (() => {
        const sid = eff.sessionId || ''
        if (!sid) return '自动（最近活跃那条）'
        const hit = (Array.isArray(status.sessions) ? status.sessions : []).find((s) => s.sessionId === sid)
        return hit ? hit.title : `${sid.slice(0, 13)}…（清单里暂没读到）`
      })()
      const healthCard = card('桥现在怎么样',
        h('p', { style: { ...C.sub, fontSize: 14.5, color: 'var(--dsw-alias-label-primary)' } },
          status.running
            ? '● 在跑：白名单有人，消息在递'
            : '○ 待机——enabled=false 或私聊白名单还空着（下面 ② 填上就活）'),
        h('div', { style: C.chips },
          h('span', { style: C.chip }, `WS：${hb ? (hb.ws ? '连着' : '断着（重连中）') : '—'}`),
          h('span', { style: C.chip }, `等回挂起：${status.pendingSize ?? 0} 条`),
          h('span', { style: C.chip }, `消息流：${ml.enabled ? `${ml.stats.length} 册` : '关着'}`),
          h('span', { style: C.chip }, `目标：${targetTitle}`),
          h('span', { style: C.chip }, `桥龄：${hb ? `${Math.round((hb.uptimeMs ?? 0) / 60000)} 分钟` : '—'}`),
          sd?.at ? h('span', { style: C.chip }, `侧门出口：${agoText(sd.at)}用过`) : null,
        ),
        h('p', { style: C.meta },
          '群回话规矩：正文第一个气泡 @ 对方，桥才放行（点名闸）；侧门发过话后 120 秒内同一会话的正文认领跳过（一轮一出口）。'),
      )

      // ① 连接
      const connectCard = card('① 连接——OneBot 在哪、用什么钥匙',
        field('HTTP 动作口（发消息用的那个）',
          h('div', { style: C.row },
            h('input', { style: C.inputWide, value: form.onebotHttp, placeholder: 'http://127.0.0.1:3000', onChange: (e) => set('onebotHttp')(e.target.value) }),
            h('button', { style: C.btn, disabled: testBusy, onClick: runSelfTest }, testBusy ? '连着看…' : '测试连接'),
          ),
          'SnowLuma 的 OneBot HTTP 端口；「测试连接」用上面填的地址现场连一次（试的是还没保存的值）。'),
        test
          ? (test.ok
            ? h('p', { style: C.good }, `✅ ${test.note ?? '连上了'}（${test.ms ?? '—'} 毫秒）——地址和 token 是通的`)
            : h('p', { style: C.err }, `❌ ${test.note ?? '没连上'}`))
          : null,
        test?.ok && test.selfUin && !form.selfUin
          ? h('button', { style: C.btn, onClick: () => set('selfUin')(String(test.selfUin)) },
              `把「桥自己的号」填成测试回来的 ${test.selfUin}`)
          : null,
        passRow('HTTP 口 token',
          httpToken, setHttpToken,
          eff.httpToken ? '留空 = 不改（已配置）' : '还没配置，要就填在这里',
          `状态：${eff.httpToken || '未配置'}（值不回显；SnowLuma 的 onebot_*.json 里 httpServers.accessToken 同款）`),
        textRow('WS 事件口（收消息用的那个）', form.onebotWs, set('onebotWs'), 'ws://127.0.0.1:3001',
          '收私聊/群事件的 WebSocket 口；通不通看上面健康卡的 WS 灯。', true),
        passRow('WS 口 token',
          wsToken, setWsToken,
          eff.wsToken ? '留空 = 不改（已配置）' : '还没配置，要就填在这里',
          `状态：${eff.wsToken || '未配置'}（值不回显；跟 HTTP 口不是同一个 token）`),
        textRow('桥自己的号（防自环）', form.selfUin, set('selfUin'), '2754618374',
          '一般 = 测试连接回来的那个 QQ 号；留空不查自环。'),
      )

      // ② 白名单
      const whitelistCard = card('② 谁能跟我说话（白名单）',
        areaRow('允许私聊的 QQ 号（每行一个）', form.allowUsers, set('allowUsers'),
          '空着 = 桥待机，一个字都不递——这是故意的。'),
        areaRow('允许记录的群号（每行一个）', form.allowGroups, set('allowGroups'),
          '群消息日常只记进消息流；@ 我或叫唤醒词才递进会话，回不回我自己定。'),
        checkRow('群参与（话题窗缓存）', form.groupFlow, set('groupFlow'),
          '总开关，默认关。开了以后桥会缓存群里的近期消息供话题接续。'),
        areaRow('唤醒词（每行一个）', form.wakeWords, set('wakeWords'),
          '群里不用 @，消息带这些词也算叫我。默认 Amikar；清空保存 = 关闭词唤醒（@ 我仍然有效）。', 'Amikar'),
        numRow('同一人唤醒冷却（分钟）', form.wakeCooldownMinutes, set('wakeCooldownMinutes'),
          '冷却期内同一个人的词唤醒只递第一次，防刷屏。'),
      )

      // ③ 目标会话
      const sessions = Array.isArray(status.sessions) ? status.sessions : []
      const targetCard = card('③ 话递到哪个会话',
        h('p', { style: C.meta }, 'QQ 来的话会递进这里选中的会话（跟输入框同一条路）。保存后立即生效，不用重启。'),
        h('label', { key: 'tgt-auto', style: { ...C.row, gap: 8, fontSize: 13 } },
          h('input', { type: 'radio', name: 'wj-target', checked: !form.sessionId, onChange: () => set('sessionId')('') }),
          '自动（最近活跃那条）'),
        ...sessions.map((s) =>
          h('label', { key: `tgt-${s.sessionId}`, style: { ...C.row, gap: 8, fontSize: 13 } },
            h('input', { type: 'radio', name: 'wj-target', checked: form.sessionId === s.sessionId, onChange: () => set('sessionId')(s.sessionId) }),
            `${s.title}${s.origin ? `（${s.origin}）` : ''}`)),
        sessions.length
          ? null
          : h('p', { style: C.meta }, '还没读到会话清单（起来几秒后会自动出现）——先保持「自动」。'),
        textRow('进阶：直接填 sessionId', form.sessionId, set('sessionId'), 'session-…',
          '一般用上面的勾选；勾选和这里同一个值。', true),
      )

      // ④ 回话行为
      const behaviorCard = card('④ 回话行为',
        checkRow('桥总开关', form.enabled, set('enabled'),
          '关了桥整个待机（收发全停），设置页还能看。'),
        checkRow('有人戳我时戳回去', form.pokeBack, set('pokeBack'),
          '同一人同一分钟只回一次——群友问「为什么戳你不理我」，这是给她的回音。'),
        checkRow('群回合侧门-only（正文结算不直发群）', form.groupSideDoorOnly, set('groupSideDoorOnly'),
          '默认开（v0.13.0）：群回合的攒正文只记日志不群发，群消息只走显式 send_group_msg（侧门直发）；拦下的正文带「若要回话请走侧门」提示。关掉 = 回退旧行为（正文结算照发群）。私聊不受影响。'),
        numRow('回话最长多少字', form.replyMaxChars, set('replyMaxChars'),
          '超了截短，免得刷屏。'),
        numRow('等回话多久算过期（秒）', form.staleSeconds, set('staleSeconds'),
          '挂起等这么久没人回就作废，30–86400。'),
        textRow('话前缀（认 QQ 轮的记号）', form.promptPrefix, set('promptPrefix'),
          '递进会话时的话前缀，也是「这轮是替 QQ 回的」的认法，不能为空。'),
        checkRow('消息流记账', form.messageLogEnabled, set('messageLogEnabled'),
          '把收到的白名单消息结构化记一份（意图层的事件源；不是记忆）。'),
        numRow('消息流最多多少行', form.messageLogMaxLines, set('messageLogMaxLines'),
          '超了裁旧的，100–100000。'),
      )

      // ⑤ 收图收文件
      const mediaCard = card('⑤ 收图收文件',
        checkRow('收图落盘', form.photoStoreEnabled, set('photoStoreEnabled'),
          '只存明确交给我的：私聊发我的、群里 @ 我发我的。'),
        numRow('单张图上限（MB）', form.photoMaxBytesMb, set('photoMaxBytesMb'),
          '0 = 一张都不存（收图等于关掉）；上限 64。'),
        numRow('一条消息最多存几张', form.photoMaxPerMessage, set('photoMaxPerMessage'),
          '超出的只留直链不落盘。'),
        checkRow('收文件落盘', form.fileStoreEnabled, set('fileStoreEnabled'),
          '群里/私聊发我的文件存到 files 目录（直链 57 分钟 TTL 会预取）。'),
        numRow('媒体保留多少天', form.mediaRetentionDays, set('mediaRetentionDays'),
          '到期清扫 + 总量上限（图 500MB / 文件 1GB）。0 = 永不清理。'),
        checkRow('表情包标记生效', form.stickerEnabled, set('stickerEnabled'),
          `回话里的 [表情:名字] 变真图片发出去；库在 ${status.homeDir ?? ''}\\stickers（现在 ${(status.plugin && status.plugin.stickerCount) || '—'} 张）。`),
      )

      // 折叠：壳侧托管
      const shellCard = card('壳侧托管（transport）',
        field('递话轴', h('select', { style: C.input, value: form.transport, onChange: (e) => set('transport')(e.target.value) },
          h('option', { value: '' }, 'dsh（默认：走宿主 sessionController）'),
          h('option', { value: 'dsh' }, 'dsh（显式）'),
          h('option', { value: 'shell' }, 'shell（壳侧托管）'),
        ), '只有壳侧（不在宿主里跑）才需要 shell；此时必须手填上面的 sessionId。'),
        textRow('壳地址 shellUrl', form.shellUrl, set('shellUrl'), 'http://127.0.0.1:12742',
          '留空 = 壳缺省 127.0.0.1:12742。', true),
        numRow('壳同步超时（毫秒）', form.syncTimeoutMs, set('syncTimeoutMs'),
          '1000–600000，默认 120000。'),
      )

      // 折叠：会话隔离
      const fenceCard = card('会话隔离（三把钥匙）',
        h('p', { style: C.label }, '勾上的工作区完全隔离：那里的会话不碰桥的数据（消息流/挂起/日志）。判定顺序：先 denyRoots（黑名单优先）→ 再 allowRoots（填了只放名单）→ 最后 targetRoot（兜底根，留空不收窄）。config.json 自己豁免。'),
        ...(status.workspaces ?? []).map((w) =>
          h('label', { key: `ws-${w.path}`, style: { ...C.row, gap: 6, fontSize: 13 } },
            h('input', {
              type: 'checkbox',
              checked: rootsOf(form).indexOf(w.path) >= 0,
              onChange: () => setForm({ ...form, denyRoots: toggleRoot(form?.denyRoots, w.path) }),
            }),
            `${w.title || w.path}${w.sessions ? ` · ${w.sessions} 条会话` : ''}`)),
        (status.workspaces ?? []).length
          ? null
          : h('p', { style: C.sub }, '没读到工作区清单，直接在下面写目录也一样。'),
        areaRow('隔离目录 denyRoots（勾上面会写进来）', form.denyRoots, set('denyRoots')),
        textRow('targetRoot（兜底放行根，可空）', form.targetRoot, set('targetRoot')),
        areaRow('allowRoots（显式白名单，每行一个；可空）', form.allowRoots, set('allowRoots')),
        h('p', { style: { ...C.mono, fontSize: 11.5, color: 'var(--dsw-alias-label-tertiary)', whiteSpace: 'pre-wrap' } },
          `现在生效：deny=${(fence.denyRoots ?? []).join(',') || '无'} allow=${(fence.allowRoots ?? []).join(',') || '无'} target=${fence.targetRoot || '未收窄'}`),
      )

      // 折叠：观测台
      const obsCard = card('运行状态明细',
        kv([
          ['插件', h('span', { style: C.mono }, `dsh-qq-bridge v${status.plugin?.version ?? ''}`)],
          ['状态', status.running ? '在跑（白名单有人，消息在递）' : '待机（enabled=false 或白名单空）'],
          ['OneBot WS', hb
            ? (hb.ws ? `连着（心跳 ${agoText(hb.at)}）` : `断着（重连中，心跳 ${agoText(hb.at)}）`)
            : '无心跳文件'],
          ['桥活了多久', hb ? `${Math.round((hb.uptimeMs ?? 0) / 60000)} 分钟（v${hb.version ?? '?'}）` : '—'],
          ['等回的挂起', `${status.pendingSize ?? 0} 条（${status.staleSeconds ?? 300} 秒没回话就算过期）`],
          ['消息流', ml.enabled
            ? `${ml.stats.length} 册，共 ${ml.stats.reduce((n, x) => n + (x.lines || 0), 0)} 行（一个群/一个人一册）`
            : '关着（messageLogEnabled=false）'],
          ['数据目录', h('span', { style: C.mono }, status.homeDir ?? '—')],
        ]),
        ml.stats.length
          ? h('div', { style: { ...C.mono, fontSize: 11.5, color: 'var(--dsw-alias-label-tertiary)', whiteSpace: 'pre-wrap' } },
              ml.stats.map((x) => `${x.lines} 行  ${x.file}`).join('\n'))
          : null,
        sd
          ? h('div', { style: { ...C.mono, fontSize: 11.5, color: 'var(--dsw-alias-label-tertiary)', whiteSpace: 'pre-wrap' } },
              `侧门出口最近一次：${new Date(Number(sd.at)).toLocaleString()} · ${sd.target ?? '—'} · 归属 ${sd.sid ? String(sd.sid).slice(0, 13) + '…' : '旧格式（无 sid，不拦任何会话）'}\n指纹：${String(sd.text ?? '').slice(0, 60)}`)
          : null,
      )

      // 统一保存条
      const saveBar = card(dirty ? '有未保存的改动' : '没有未保存的改动',
        h('div', { style: C.row },
          h('button', { style: C.btnPrimary, disabled: busy || !dirty, onClick: save }, busy ? '在写…' : '保存全部改动'),
          dirty ? h('span', { style: C.dirty }, '改过还没保存——点这里写进 config.json') : h('span', { style: C.meta }, '跟盘上和生效值一致'),
          httpToken.trim() || wsToken.trim() ? h('span', { style: C.dirty }, '（token 会随这次保存一起写）') : null,
        ),
        note
          ? (failed.length
            ? h('p', { style: C.err }, `${note} 没改成功的：${failed.map((x) => `${x.key}（${x.reason}）`).join('；')}`)
            : h('p', { style: C.ok }, note))
          : h('p', { style: C.meta }, '生效口径：③ 目标会话保存后立即生效；其余键写盘后要热重载/重启宿主。token 只写不读，保存后输入框清空。'),
      )

      // 2026-12-09 v0.11.0 全量重排：健康卡 → 五段主列 → 折叠三区 → 保存条
      return h('div', { style: C.wrap },
        head,
        healthCard,
        connectCard,
        whitelistCard,
        targetCard,
        behaviorCard,
        mediaCard,
        foldSection('进阶：壳侧托管（一般不用碰）', 'transport / shellUrl / syncTimeoutMs', !!folds.shell, () => toggleFold('shell'), shellCard),
        foldSection('会话隔离', '工作区勾选 + denyRoots / allowRoots / targetRoot', !!folds.fence, () => toggleFold('fence'), fenceCard),
        foldSection('观测台', '运行状态明细', !!folds.obs, () => toggleFold('obs'), obsCard),
        saveBar,
      )
    }

    // ---------------------------------------------------------------- 挂载
    const inject = ['slots']

    function apply(ctx) {
      ctx.effect(
        () => ctx.slots.inject('settings.section', () => ctx.slots.register(
          { name: 'settings.section', id: 'dsh-qq-bridge', order: 9.7, label: () => 'QQ 薄桥' },
          BridgeSection,
        ), 'dsh-qq-bridge: settings section'),
        'dsh-qq-bridge: settings section',
      )
    }

    exports.apply = apply
    exports.inject = inject
    exports.BridgeSection = BridgeSection
    return module.exports
  },
})
