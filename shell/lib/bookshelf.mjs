/**
 * shell/lib/bookshelf.mjs —— 册架件（R9 D-4）：测试册元数据读写 + 导出 TXT 落盘。
 *
 * 独立成件的记因：web.mjs 有两条源码钉（web.test.mjs：剥注释后「无裸文件写（无
 * writeFileSync/appendFileSync）」+「唯一 atomicWriteJson 调用 = web-token 原子写」）——
 * D0-4 家族「壳不写不该写的文件」的形状不变量。D-4 新立两个合法写面（sessions/books-meta.json
 * 与 sessions/.trash/export/*.txt），照 lib/channel-test.mjs 先例独立成件承载，web.mjs 的
 * 零写调用形状照旧成立。
 *
 * 隐私钉（D-4 四件公共纪律的本件半边）：本件只往 sessions/books-meta.json 与
 * sessions/.trash/export/ 落盘；导出正文只进 trash 目录（运行时数据，不进仓）——
 * 永不进日志、不进审计（审计只有 sid/行数/文件名，归调用方）。
 */

import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { atomicWriteJson, readJsonSafe } from '../../dsh-remember/lib/store.js'
import { readBalance } from '../../dsh-body/lib/store.js'

/** 测试册标记元数据文件名（相对 <shellDir>/sessions/）。 */
export const BOOKS_META_FILE = 'books-meta.json'

export function booksMetaFile(shellDir) {
  return join(String(shellDir), 'sessions', BOOKS_META_FILE)
}

/** 读面：不是对象形状就当空（残文件不炸列表——L60 家族「不存在/不成形都按空走」的宽读面）。 */
export function readBooksMeta(shellDir) {
  const m = readJsonSafe(booksMetaFile(shellDir), null)
  return m && typeof m === 'object' && !Array.isArray(m) ? m : {}
}

/** 写面：0600 原子写（store.atomicWriteJson 单实现——temp+rename+chmod 都在它家）。 */
export function writeBooksMeta(shellDir, meta) {
  atomicWriteJson(booksMetaFile(shellDir), meta, 0o600)
}

/**
 * 导出 TXT 落盘（purge-test export=true 的逐册落盘半边；单册导出走 HTTP 响应不经这里）。
 * 落点 <shellDir>/sessions/.trash/export/（目录不存在则建）；同名（同日同名册名）加 .1/.2 序号
 * ——不覆盖已落盘的历史。返回文件名（basename；调用方进回执——只有名字，零内容）。
 */
export function writeExportTxt({ shellDir, content, baseName }) {
  const dir = join(String(shellDir), 'sessions', '.trash', 'export')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const base = String(baseName ?? '').trim() || 'export.txt'
  let dest = join(dir, base)
  for (let i = 1; existsSync(dest); i++) dest = join(dir, base.replace(/(\.txt)$/, `.${i}$1`))
  writeFileSync(dest, String(content ?? ''), 'utf8')
  return dest
}

/* ---------------- R11 D-5 发图落盘 + §2.6④ 撤回系统行（web.mjs 零裸文件写钉的两个新写面承载） ---------------- */

/** 壳照片目录名（相对 <shellDir>/ ——运行时数据，不进仓）。 */
export const PHOTO_DIR = 'photos'

let photoSeq = 0

/**
 * 发图落盘（R11 D-5 §2.6③）：字节已过魔数校验（调用方认格式），本件只管落盘与命名。
 * 落点 <shellDir>/photos/（目录不存在则建）；文件名全生成制
 * web-<日>-<时分秒>-<序号>.<ext>——**用户原始文件名零落盘零日志**（文件名可能带人话，隐私纪律）。
 * 返回相对路径 photos/<file>（占位 [图:photos/<file>] 的材料）。
 */
export function savePhoto({ shellDir, buf, ext }) {
  const dir = join(String(shellDir), PHOTO_DIR)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const d = new Date()
  const p = (x) => String(x).padStart(2, '0')
  const ymd = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
  const hms = `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
  const cleanExt = String(ext ?? 'bin').replace(/[^a-z0-9]/gi, '')
  // R11R-04：'wx' 独占创建 + 0600——同秒撞名不再覆盖（序号顺延），权限收口
  for (let i = 1; ; i++) {
    photoSeq += 1
    const name = `web-${ymd}-${hms}-${photoSeq}.${cleanExt}`
    try {
      writeFileSync(join(dir, name), buf, { flag: 'wx', mode: 0o600 })
      return `${PHOTO_DIR}/${name}`
    } catch (err) {
      if (err && err.code === 'EEXIST' && i < 100) continue // 撞名顺延（理论不到：序号单调）
      throw err
    }
  }
}

/**
 * 撤回系统行（R11 §2.6④「前端删 DOM + 记系统行」的服务半边）：向册文件追一行 system/withdraw
 * （append-only——被撤的 user 行**原样在账**，targetId 认领；显示面投影负责隐藏，账不撒谎）。
 * 直接落盘不经会话账内存句柄（web 面无 store 依赖——记因：内存视图漏这行的窗口是显示级 benign，
 * 折叠/收尾都以 at 为键不受影响；真账零触碰，撤的是壳自己的会话账）。
 */
export function appendWithdrawRow(shellDir, sid, { targetId }) {
  const dir = join(String(shellDir), 'sessions')
  const row = { at: Date.now(), kind: 'system', sub: 'withdraw', targetId: String(targetId ?? ''), text: '撤回了一条消息' }
  appendFileSync(join(dir, `${sid}.jsonl`), JSON.stringify(row) + '\n', 'utf8')
  return row
}

/**
 * photos/ 30 天 TTL 清扫（R11R-03：图片生命周期——册有 trash 30 天族纪律，photos 不做孤儿）。
 * 扫 <shellDir>/photos/，mtime 超 TTL 的删掉，每件记一行审计（调用方传 appendAudit——本件不认审计）。
 * 返回删了几件。与 sweepTrash 同族口径：记文件名不记内容。
 */
export function sweepPhotos(shellDir, ttlMs, isExpired) {
  const dir = join(String(shellDir), PHOTO_DIR)
  if (!existsSync(dir)) return []
  const gone = []
  for (const e of readdirSync(dir)) {
    const f = join(dir, e)
    try {
      if (!statSync(f).isFile()) continue
      if (!isExpired(statSync(f).mtimeMs)) continue
      rmSync(f)
      gone.push(e)
    } catch { /* 单件读不动就跳过（下拍再算） */ }
  }
  return gone
}

/**
 * sweepLooks(shellDir, ttlMs, isExpired) —— looks/ 一次性截屏清扫（R11 批 F：维护者「截图什么
 * 一次性数据自动删除」）。截屏是「看一眼」的一次性产物：她看过就进上下文了，文件只是留证——
 * 24 小时后真删（每件审计一行，归调用方）。与 sweepPhotos 同族（photos 30 天）。
 */
export function sweepLooks(shellDir, ttlMs, isExpired) {
  const dir = join(shellDir, 'looks')
  const gone = []
  try {
    if (!existsSync(dir)) return gone
    for (const name of readdirSync(dir)) {
      if (!/\.jpe?g$/i.test(name)) continue
      const p = join(dir, name)
      try {
        if (!statSync(p).isFile()) continue
        if (isExpired(statSync(p).mtimeMs)) {
          rmSync(p, { force: true })
          gone.push(`looks/${name}`)
        }
      } catch { /* 单件读不动就跳过（下拍再算） */ }
    }
  } catch { /* 目录读不动就算了 */ }
  return gone
}

/**
 * sweepSpill(shellDir, ttlMs, isExpired) —— spill/ 回执溢出全文清扫（R11 批 F：7 天）。
 * 上下文里只留指针（#15 截断纪律），全文是留证——7 天后真删（每件审计一行，归调用方）。
 */
export function sweepSpill(shellDir, ttlMs, isExpired) {
  const dir = join(shellDir, 'spill')
  const gone = []
  try {
    if (!existsSync(dir)) return gone
    for (const name of readdirSync(dir)) {
      if (!/\.txt$/i.test(name)) continue
      const p = join(dir, name)
      try {
        if (!statSync(p).isFile()) continue
        if (isExpired(statSync(p).mtimeMs)) {
          rmSync(p, { force: true })
          gone.push(`spill/${name}`)
        }
      } catch { /* 单件读不动就跳过（下拍再算） */ }
    }
  } catch { /* 目录读不动就算了 */ }
  return gone
}

/**
 * readGroupNames(shellDir) / updateGroupName(shellDir, gid, name) —— QQ 群名缓存
 * （R11 批 F：维护者「QQ 群名也弄上」——群册标题【QQ】<群名>（<群号>））。
 * 缓存文件 <shellDir>/group-names.json 0600 形状：{ v:1, names: { <gid>: { name, at } } }；
 * 刷新（OneBot get_group_info）由 web.mjs 背景触发，写面经本件（web.mjs 零裸写形状照旧）。
 */
export function readGroupNames(shellDir) {
  const j = readJsonSafe(join(shellDir, 'group-names.json'), null)
  return j && typeof j === 'object' && j.names && typeof j.names === 'object' ? j.names : {}
}

export function updateGroupName(shellDir, gid, name) {
  const f = join(shellDir, 'group-names.json')
  const cur = readJsonSafe(f, null) || { v: 1, names: {} }
  cur.v = 1
  cur.names = cur.names && typeof cur.names === 'object' ? cur.names : {}
  cur.names[String(gid)] = { name: String(name), at: Date.now() }
  atomicWriteJson(f, cur)
}

/**
 * bumpBalance(balanceFile, amount) —— 加饭写面（R11 批 F：维护者「关 DSH 后加饭不好加」）。
 * 钱包账（.dshw-usage.json 的 lastBalance）+amount，原子写 0600；身体托管下一拍 readBalance
 * 认出涨额 → topup 事件喂核（档位按涨额——一大勺/一勺/半勺/一点，核内整条链现成）。
 * 这是钱包文件唯一的壳侧写面（加饭按钮专用）；她身体状态文件（state.json/mood）永不经此。
 * 两个世界读同一份钱包账：DSH 开着时宿主钱包记账、关着时这份按钮顶上——接口天然统一。
 */
export function bumpBalance(balanceFile, amount) {
  if (!balanceFile || typeof balanceFile !== 'string') throw new Error('bumpBalance：balanceFile 缺。')
  const rise = Number(amount)
  if (!Number.isFinite(rise) || rise <= 0) throw new Error('bumpBalance：amount 必须是正数。')
  // readBalance 返回数值（lastBalance 元）或 null——不是对象（store.js:197）
  const base = Number(readBalance(balanceFile, null)) || 0
  const next = base + rise
  atomicWriteJson(balanceFile, { lastBalance: next })
  return { base, next, rise }
}
