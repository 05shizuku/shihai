/**
 * 深观层（private）的端到端钉（识海路线图七，2026-11-28）。
 *
 * 走真 harness（apply → 工具壳 → 落盘 → 路由），因为深观层的承诺全是跨层形状：
 * 写入进节点 + 原话层行 + 回执；普通 recall 不翻、deep 才翻；注入段（含 solo）
 * 不看——solo 那条钉的是 hardAudNodes 早退分支曾把 private 内容整个挂进【我】的洞。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply } from '../index.js'

function harness(extraCfg = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'privacy-'))
  const realHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir // 密封：别让真家的快层/意图流串进测试
  const tools = new Map()
  const routes = new Map()
  const created = []
  const ctx = {
    tools: { register(def) { tools.set(def.name, def); return () => {} } },
    effect(fn) { try { fn()?.() } catch { /* 忽略 */ } },
    on(event, handler) { if (event === 'agent/created') created.push(handler); return () => {} },
    get(key) {
      if (key === 'webServer') return { register(route) { routes.set(route.path, route); return () => {} } }
      if (key === 'connection') return { requestRejection: () => null }
      return null
    },
  }
  apply(ctx, { dataDir: join(dir, 'book'), targetRoot: join(dir, 'house'), ...extraCfg })
  created.forEach((fn) => fn({ agent: { session: { header: { id: 'char', cwd: join(dir, 'house') } } } }))
  const exec = { agent: { session: { header: { id: 'char', cwd: join(dir, 'house') } } } }
  const fakeRes = () => { const r = { statusCode: 0, body: '', setHeader() {}, writeHead() {}, end(s) { this.body = s } }; return r }
  const status = async () => { const r = fakeRes(); await routes.get('/dsh-remember/status').handler({ method: 'GET' }, r); return JSON.parse(r.body) }
  const cleanup = () => {
    if (realHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = realHome
    rmSync(dir, { recursive: true, force: true })
  }
  return { dir, tools, exec, status, cleanup }
}

const PRIVATE_TEXT = '只想留给自己的那段话，深夜里写的'

test('remember private 写入：节点带 private、原话层行盖旗、回执说明深观层', async () => {
  const h = harness()
  try {
    const w = await h.tools.get('remember').execute(
      { text: PRIVATE_TEXT, kind: 'self', slot: 'identity', changes: '三年后我也认', private: true },
      h.exec,
    )
    assert.equal(w.ok, true, `写入成功（${w.note}）`)
    assert.ok(w.note.includes('深观层'), `回执说明可见面（${w.note.slice(0, 80)}）`)
    const mem = JSON.parse(readFileSync(join(h.dir, 'book', 'memory.json'), 'utf8'))
    const node = (mem.nodes ?? []).find((n) => n.id === w.id)
    assert.equal(node?.private, true, '节点字段写死（只增不改：没有解除操作）')
    const lineRow = readFileSync(join(h.dir, 'book', 'lines.jsonl'), 'utf8')
      .split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l))
      .find((r) => r.id === w.id)
    assert.equal(lineRow?.private, true, '原话层行盖 private 旗（旧行没这字段 = 不是深观）')
  } finally {
    h.cleanup()
  }
})

test('普通 recall 不翻 private；deep=true 才翻，note 带深观计数', async () => {
  const h = harness()
  try {
    await h.tools.get('remember').execute(
      { text: PRIVATE_TEXT, kind: 'fact', changes: 'x', private: true },
      h.exec,
    )
    const normal = await h.tools.get('recall').execute({ query: '留给自己的那段话' }, h.exec)
    assert.equal(normal.ok, true)
    assert.ok(!normal.items.some((x) => x.includes('留给自己的那段话')), `普通 recall 不翻 private（${normal.items.join(' ┃ ').slice(0, 120)}）`)
    const deep = await h.tools.get('recall').execute({ query: '留给自己的那段话', deep: true }, h.exec)
    assert.equal(deep.ok, true)
    assert.ok(deep.items.some((x) => x.includes('留给自己的那段话')), `deep 才翻出来（${deep.items.join(' ┃ ').slice(0, 120)}）`)
    assert.ok(deep.items.some((x) => x.includes('深观')), '行尾带「深观」标签（见了要出声）')
    assert.ok(String(deep.note).includes('深观 1 条'), `note 带深观计数（${deep.note}）`)
  } finally {
    h.cleanup()
  }
})

test('注入段不看 private——含 solo 轮（早退分支曾把深观层整个挂进【我】，2026-11-28 审核堵的洞）', async () => {
  const h = harness()
  try {
    await h.tools.get('remember').execute(
      { text: PRIVATE_TEXT, kind: 'self', slot: 'identity', changes: '三年后我也认', private: true },
      h.exec,
    )
    const st = await h.status()
    assert.ok(!String(st.injection?.section ?? '').includes('留给自己的那段话'), '主池段不挂 private')
    assert.ok(!String(st.injection?.selfSection ?? '').includes('留给自己的那段话'), `【我】段不挂 private（${String(st.injection?.selfSection ?? '').slice(0, 80)}）`)
    assert.ok(String(st.injection?.selfSection ?? '').length === 0, 'solo 轮整个【我】段只剩这条 private 时为空（不挂空话）')
    assert.ok(st.privacy?.count >= 1, `同伴的仪表盘看得见这一层存在（privacy.count=${st.privacy?.count}）`)
  } finally {
    h.cleanup()
  }
})

test('memory_list：private 不列、行尾质性激活词（对她的回执不报分数）', async () => {
  const h = harness({ recallAudience: 'off' })
  try {
    await h.tools.get('remember').execute({ text: PRIVATE_TEXT, kind: 'fact', changes: 'x', private: true }, h.exec)
    await h.tools.get('remember').execute({ text: '公开的一条普通账', kind: 'fact', changes: 'x' }, h.exec)
    const out = await h.tools.get('memory_list').execute({}, h.exec)
    assert.equal(out.ok, true)
    assert.ok(!out.items.some((l) => l.includes('留给自己的那段话')), `private 不列（${out.items.join(' ┃ ').slice(0, 160)}）`)
    const scored = out.items.find((l) => l.includes('公开的一条普通账'))
    assert.match(scored ?? '', / · (最近常被想起|偶尔浮上来|快沉下去了)$/, `行尾质性词（${(scored ?? '').slice(-40)}）`)
  } finally {
    h.cleanup()
  }
})

// 深观层的两条侧缝（2026-11-28 审核堵漏）：
test('缘起链不漏 private 正文：deep 与公开种子同批现行后，普通 recall 的「一起浮上来」不带 private 原文', async () => {
  const h = harness()
  try {
    await h.tools.get('remember').execute({ text: '河边散步的傍晚很安静', kind: 'fact', changes: 'x' }, h.exec)
    await h.tools.get('remember').execute({ text: '河边散步时不敢说的那句心事', kind: 'fact', changes: 'x', private: true }, h.exec)
    const deep = await h.tools.get('recall').execute({ query: '河边散步', deep: true }, h.exec)
    assert.ok(deep.items.length >= 2, `deep 同批现行两条（${deep.items.length}）`)
    const normal = await h.tools.get('recall').execute({ query: '河边散步' }, h.exec)
    assert.equal(normal.ok, true)
    assert.ok(normal.items.some((x) => x.includes('河边散步的傍晚')), '公开条照常翻到')
    assert.ok(!normal.items.some((x) => x.includes('不敢说的那句')), `缘起链不漏 private 正文（${normal.items.join('\n').slice(0, 200)}）`)
  } finally {
    h.cleanup()
  }
})

test('情绪流照记深观的动静、不落 private 正文：text 打码「（深观）」', async () => {
  const h = harness()
  try {
    const w = await h.tools.get('remember').execute({ text: PRIVATE_TEXT, kind: 'fact', changes: 'x', private: true }, h.exec)
    assert.equal(w.ok, true)
    await h.tools.get('recall').execute({ query: '留给自己的那段话', deep: true }, h.exec)
    // 哲学复审改的刀口（2026-11-28）：echo/身体/染色三个面都有迹，情绪流单面哑火
    // 比整笔瞒更不诚实——照记，text 打码（藏正文不藏动静）
    const emoRows = readFileSync(join(h.dir, 'book', 'emotion.jsonl'), 'utf8')
      .split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l))
    assert.ok(
      emoRows.some((r) => r.ref === w.id && r.text === '（深观）'),
      `深观现行的情绪照记、正文打码（${JSON.stringify(emoRows.map((r) => ({ ref: r.ref, text: r.text })))}）`,
    )
    assert.ok(!emoRows.some((r) => String(r.text ?? '').includes('留给自己的那段话')), `正文绝不落情绪流（${JSON.stringify(emoRows.map((r) => r.text))}）`)
    // 熏习照记：deep recall 也是现行——echo 行的 text 只含她自己敲的查询词（设计如此）
    const echoRows = readFileSync(join(h.dir, 'book', 'echo.jsonl'), 'utf8')
      .split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l))
    assert.ok(echoRows.some((r) => (r.refs ?? []).includes(w.id)), '熏习照记（deep recall 也是现行）')
    assert.ok(
      echoRows.every(
        (r) => !String(r.text ?? '').includes('留给自己的那段话') || String(r.text ?? '').startsWith('被想起：「留给自己的那段话」'),
      ),
      `echo 行只带她自己敲的查询词（${JSON.stringify(echoRows.map((r) => r.text))}）`,
    )
  } finally {
    h.cleanup()
  }
})

test('缘起链的深观来源打码：query 是 private 原文时，普通 recall 显「（深观）」不显字；deep 全见', async () => {
  const h = harness()
  try {
    await h.tools.get('remember').execute({ text: '那段话我一直记得', kind: 'fact', changes: 'x' }, h.exec)
    await h.tools.get('remember').execute({ text: '留给自己的那段话', kind: 'fact', changes: 'x', private: true }, h.exec)
    // 深观：query 就是 private 原文，与公开种子同批现行（echo 行盖 deep 旗）
    const deep1 = await h.tools.get('recall').execute({ query: '留给自己的那段话', deep: true }, h.exec)
    assert.ok(deep1.items.length >= 2, `deep 同批现行两条（${deep1.items.length}）`)
    // 普通 recall：公开条照翻，但缘起链上的 query 打码——不把 private 原文带出来
    const normal = await h.tools.get('recall').execute({ query: '那段话' }, h.exec)
    assert.equal(normal.ok, true)
    assert.ok(normal.items.some((x) => x.includes('那段话我一直记得')), '公开条照常翻到')
    assert.ok(
      !normal.items.some((x) => x.includes('留给自己的那段话')),
      `query 不打码就会从这里漏（${normal.items.join('\n').slice(0, 240)}）`,
    )
    assert.ok(normal.items.some((x) => x.includes('前因「（深观）」想起')), '打码占位出声（不装没发生过）')
    // 深观面全见：同一份缘起链，deep recall 显示真实 query
    const deep2 = await h.tools.get('recall').execute({ query: '那段话', deep: true }, h.exec)
    assert.ok(deep2.items.some((x) => x.includes('前因「留给自己的那段话」想起')), 'deep 面看得到真实的缘')
  } finally {
    h.cleanup()
  }
})

// 过滤先于截断（2026-11-28 审核修的洞）：深观条是刚写的重条，若在 limit 截断后才滤，
// top5 全 private 会把公开匹配静默挤光——「淡不等于删，问得具体就能捞回来」根本承诺。
test('深观重条占满检索窗时，公开账仍翻得出（过滤先于截断，2026-11-28 回归钉）', async () => {
  const h = harness()
  try {
    for (let i = 1; i <= 5; i++) {
      await h.tools.get('remember').execute(
        { text: `深夜心事第${i}则，写给自己看的私语与心事`, kind: 'fact', weight: 0.9, changes: 'x', private: true },
        h.exec,
      )
    }
    await h.tools.get('remember').execute({ text: '火锅店排队攻略，_public_六毛家的锅底', kind: 'fact', weight: 0.5, changes: 'x' }, h.exec)
    const normal = await h.tools.get('recall').execute({ query: '火锅店', limit: 3 }, h.exec)
    assert.equal(normal.ok, true)
    assert.ok(normal.items.some((x) => x.includes('火锅店排队攻略')), `公开账没被深观重条挤光（${normal.items.join(' ┃ ').slice(0, 160)}）`)
    assert.ok(!normal.items.some((x) => x.includes('深夜心事')), '普通 recall 仍不带 private')
    const deep = await h.tools.get('recall').execute({ query: '深夜心事', limit: 8, deep: true }, h.exec)
    assert.ok(deep.items.length >= 5, `deep 面照常全见（${deep.items.length}）`)
  } finally {
    h.cleanup()
  }
})

test('forget 的留痕行盖 private 旗（write 留痕路不丢旗，2026-11-28 审核补）', async () => {
  const h = harness()
  try {
    const w = await h.tools.get('remember').execute({ text: PRIVATE_TEXT, kind: 'fact', changes: 'x', private: true }, h.exec)
    assert.equal(w.ok, true)
    const f = await h.tools.get('forget').execute({ id: w.id, mode: 'fade' }, h.exec)
    assert.equal(f.ok, true, `fade 成（${f.note}）`)
    const rows = readFileSync(join(h.dir, 'book', 'lines.jsonl'), 'utf8')
      .split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l))
    const forgetRow = rows.find((r) => r.note === 'forget:fade' && r.id === w.id)
    assert.ok(forgetRow, '留痕行在')
    assert.equal(forgetRow.private, true, '留痕行盖 private 旗（旗在留痕路不丢）')
  } finally {
    h.cleanup()
  }
})

// 深观层的出口不继承（2026-11-28 设计复审拍板）：智/思量是新的公开条目——
// 转化与思量是她的落笔，不硬限制；但回执要出声让她知道种子在深观层
test('transform/narrate 的回执为深观种子出声（出口不继承，2026-11-28 回归钉）', async () => {
  const h = harness()
  try {
    const seed = await h.tools.get('remember').execute({ text: PRIVATE_TEXT, kind: 'fact', changes: 'x', private: true }, h.exec)
    assert.equal(seed.ok, true)
    const tr = await h.tools.get('transform').execute({ seedId: seed.id, insight: '明白了：藏起来的话也有分量', known: 'x' }, h.exec)
    assert.equal(tr.ok, true, `转化成（${tr.note}）`)
    assert.ok(tr.note.includes('深观'), `transform 回执出声（${tr.note}）`)
    const nar = await h.tools.get('narrate').execute({ narrative: '最近把一句心里话收进了那一层。', refs: [seed.id], changes: 'x' }, h.exec)
    assert.equal(nar.ok, true, `思量成（${nar.note}）`)
    assert.ok(nar.note.includes('深观'), `narrate 回执出声（${nar.note}）`)
    // 智不继承 private：它是新的公开条目（普通 recall 翻得到智）
    const normal = await h.tools.get('recall').execute({ query: '藏起来的话也有分量' }, h.exec)
    assert.ok(normal.items.some((x) => x.includes('藏起来的话也有分量')), '智是新的公开条目（普通 recall 翻得到）')
  } finally {
    h.cleanup()
  }
})

// R5 批 P②-B（权限门 P0② 契约 7，施工稿 §2.2）privacy 延伸：origin 写时归属不改可见性——
// 节点带上 origin 字段后，深观层的可见面逐字不变（private 照藏、deep 照见、注入段照空）；
// origin 管「这字是谁的」，可见性归受众与深观旗管（两道 AND 不同义，§四红线 3）。
test('origin 写时归属不改可见性：节点带 origin 后深观层可见面逐字不变（P②-B 延伸）', async () => {
  const h = harness()
  try {
    const w = await h.tools.get('remember').execute(
      { text: PRIVATE_TEXT, kind: 'fact', changes: 'x', private: true },
      h.exec,
    )
    assert.equal(w.ok, true)
    const mem = JSON.parse(readFileSync(join(h.dir, 'book', 'memory.json'), 'utf8'))
    const node = (mem.nodes ?? []).find((n) => n.id === w.id)
    assert.equal(node?.origin, 'self', 'solo 窗写下的账 origin=self（写时打标在 e2e 面在位）')
    assert.equal(node?.private, true, 'private 旗原样（origin 与它两道 AND 不同义）')
    const lineRow = readFileSync(join(h.dir, 'book', 'lines.jsonl'), 'utf8')
      .split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l))
      .find((r) => r.id === w.id)
    assert.equal(lineRow?.origin, 'self', '原话层行同拍同值（写时打标）')
    const normal = await h.tools.get('recall').execute({ query: '留给自己的那段话' }, h.exec)
    assert.ok(!normal.items.some((x) => x.includes('留给自己的那段话')), '普通 recall 照藏（origin 不改可见性）')
    const deep = await h.tools.get('recall').execute({ query: '留给自己的那段话', deep: true }, h.exec)
    assert.ok(deep.items.some((x) => x.includes('留给自己的那段话')), 'deep 照见（origin 不改可见性）')
    const st = await h.status()
    assert.ok(!String(st.injection?.section ?? '').includes('留给自己的那段话'), '注入段照藏（origin 不改可见性）')
    assert.ok(!String(st.injection?.section ?? '').includes('companion'), '注入段零 origin 字样（新字段不进任何回执/段面，§五风险表）')
  } finally {
    h.cleanup()
  }
})
