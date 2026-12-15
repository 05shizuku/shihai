#!/usr/bin/env node
/**
 * share-check.mjs —— 隐私分享面检查器（R2 新建，2026-11-29）。
 *
 * 背景：本仓公开在 github.com/05shizuku/shihai，R1 已清两批 pii（R1E-01/R1E-02/R1B-12）。
 * 本工具防回潮：只扫 `git ls-files` 列出的跟踪文件，七查——
 *   ① 号码候选：手机号形 1[3-9]\d{9} ＋ ≥6 位连续独立数字串（先收独立 token 再按
 *      tools/share-check-allowlist.json 过滤：端口 / 精确占位号 / 形匹配）。
 *   ② 历史泄漏哨兵：已知泄漏字符串的「打码形」黑名单（原文已从历史清理 R1B-12，
 *      黑名单只放打码形——每个 * 通配一个字，原文形态与打码形态都能命中）。
 *   ③ Windows 用户名绝对路径：[A-Za-z]:[\\/]Users[\\/] 形。
 *   ④ 敏感文件名被追踪：*_token*、*.key、service-token.json、credentials.json（壳凭证，
 *      R6 壳批 E——真值只住 <home>/shihai-shell/credentials.json 0600，仓里出现同名即红）、
 *      messages-private-<6位以上数字>*。
 *   ⑤ 不该追踪的路径被追踪：data/、*.log、photos/、stickers/、*.cursor.json（git ls-files 实测）。
 *   ⑥ 密钥形值（只对跟踪中的 .json/.md）：token/key/secret 类键名赋 ≥16 位字面量、
 *      sk- 前缀长串、Bearer + 长串——只抓值不抓键名（桥 README 合法记载 httpToken 键名）。
 *   ⑦ git log 邮箱抽查：基线（GIT_EMAIL_BASELINE，出处 = ADR-0008 追记 R1E-02 处置：
 *      未来提交切 @users.noreply.github.com）之后的提交，作者邮箱只许 @users.noreply.github.com。
 *      git 可执行文件 = 环境变量 GHD_GIT → %LOCALAPPDATA%\GitHubDesktop\app-*\resources\app\git\cmd\git.exe
 *      取最新（PATH 里的 git 作最后兜底，注释在此备案）。
 *
 * 用法：
 *   node tools/share-check.mjs            # 扫当前仓，违规清单 → exit 0/1
 *   node tools/share-check.mjs --json     # 同上，机读输出
 *   node tools/share-check.mjs --selftest # 临时目录注入夹具：逐项验证「能抓到」＋干净夹具「不误报」
 *
 * 退出码：无违规 = 0；有违规或工具自身故障（git 定位失败等，fail-closed）= 1。
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ALLOWLIST_FILE = join(REPO_ROOT, 'tools', 'share-check-allowlist.json')

/** 自家文件排除扫描：本工具与配置里天生带着检查模式串与哨兵打码形，扫自己必自咬。 */
const SELF_EXCLUDE = new Set(['tools/share-check.mjs', 'tools/share-check-allowlist.json'])

/** ⑦ 基线：此日之后的提交只许 @users.noreply.github.com。出处 = ADR-0008 追记
 * （审计总账 R1E-02 处置：未来提交切 noreply，历史不动）。按本地时区取基线次日零点。
 * R3B-07（2026-11-29）：日粒度基线对「当日晚间回潮」结构性失明（当晚两笔 QQ 邮箱提交曾漏过），
 * 主口径改哈希锚 GIT_EMAIL_ANCHOR_HASH（noreply 身份首航提交 313b28a）；日基线降级为锚找不到时的回退。 */
const GIT_EMAIL_BASELINE_DAY = '2026-11-29'
/** ⑦ 锚：旧身份时代终点（R3B-07 追改：313b28a 首航后，R2 两笔 3088519/94479cb 曾回潮 QQ 邮箱——
 *  按「历史不动」拍板不重写，锚后移至最后一句 QQ 提交 94479cb；它之后的提交只许 @users.noreply.github.com。 */
const GIT_EMAIL_ANCHOR_HASH = '94479cb'

// ---------------------------------------------------------------- 白名单

function loadAllowlist() {
  const raw = JSON.parse(readFileSync(ALLOWLIST_FILE, 'utf8'))
  const ports = new Set((raw?.numbers?.ports ?? []).map((p) => String(p)))
  const exact = new Set(Object.keys(raw?.numbers?.exact ?? {}))
  const patterns = Object.entries(raw?.numbers?.patterns ?? {}).map(([re]) => new RegExp(re))
  const masked = raw?.maskedBlacklist?.entries ?? []
  // R13-E12（2026-12-15 修复）：gitAuthorAllow 一直没被加载返回——⑦查的接受集
  // （2026-11-29 拍板「维护者 QQ 邮箱 = GHD 通道明示可用」）在 allowlist 里写了 26 天，
  // 但本函数从未把带出去，⑦查对着空接受集跑，维护者邮箱一直被当第三方邮箱报。
  const gitAuthorAllow = raw?.gitAuthorAllow ?? null
  const secretLineAllow = new Set((raw?.secretLineAllow?.values ?? []).map((v) => String(v)))
  return { ports, exact, patterns, masked, gitAuthorAllow, secretLineAllow }
}

/** 数字令牌是否在白名单内（先收独立 token，再过滤） */
function tokenAllowed(token, allow) {
  if (allow.ports.has(token)) return true
  if (allow.exact.has(token)) return true
  for (const re of allow.patterns) {
    if (re.test(token)) return true
  }
  return false
}

/** ② 的打码形 → 正则：除 * 外全转义，* 通配一个字。原文形与打码形都命中。 */
function maskedToRegex(entry) {
  const esc = entry.replace(/[.*+?^${}()|[\]\\]/g, (ch) => (ch === '*' ? '\u0000' : `\\${ch}`))
  return new RegExp(esc.replaceAll('\u0000', '.'))
}

// ---------------------------------------------------------------- 逐行/逐路径检查

// 独立数字 token：两侧不贴字母/数字/下划线（小数点不在边界类里——
// R2 实测注明：private-10001.jsonl 这类「长数字紧跟点+字母」的文件名形态
// 若把点当边界会被整体漏过，那正是第④查点名的敏感文件名家族）。浮点/版本段的
// 误报在 checkLine 里用「数字.数字 夹住」的十进制形态豁免（0.0000001 的分数段）。
const DIGIT_TOKEN_RE = /(?<![0-9A-Za-z_])([0-9]+)(?![0-9A-Za-z_])/g
const PHONE_RE = /^1[3-9]\d{9}$/
const WIN_USERS_RE = /[A-Za-z]:[\\/]Users[\\/][^\s"'）)】》]+/g
/** R1E-01 已占位化的安全形（C:\Users\<用户名>\…）不算命中——真用户名不会以 < 开头。 */
const WIN_USERS_PLACEHOLDER_RE = /^[A-Za-z]:[\\/]Users[\\/]<[^>]*>/

/** 十进制字面量豁免：token 被「数字.数字」夹住（如 0.0000001 的 0000001）→ 不是独立号。
 *  只认点另一侧还是数字的形态；点另一侧是字母（private-10001.jsonl）照样报。 */
function isDecimalFragment(line, idx, len) {
  const prev = idx > 0 ? line[idx - 1] : ''
  const prev2 = idx > 1 ? line[idx - 2] : ''
  const end = idx + len
  const next = end < line.length ? line[end] : ''
  const next2 = end + 1 < line.length ? line[end + 1] : ''
  return (prev === '.' && /[0-9]/.test(prev2)) || (next === '.' && /[0-9]/.test(next2))
}
const SECRET_KEY_VALUE_RE = /(["']?)([\w.\-]{0,40}?)\1\s*[:=]\s*["']([^"'\s]{16,})["']/g
const SECRET_KEY_NAME_RE = /(?:token|secret|passw|pwd|key|apikey)$/i
const BEARER_RE = /Bearer\s+([A-Za-z0-9_\-.=+/]{16,})/g
const SK_RE = /\bsk-([A-Za-z0-9_\-]{16,})/g

function checkLine(checks, file, lineNo, line, allow) {
  // ① 号码候选
  for (const m of line.matchAll(DIGIT_TOKEN_RE)) {
    const token = m[1]
    if (isDecimalFragment(line, m.index, token.length)) continue // 浮点/版本分数段豁免
    const isPhone = token.length === 11 && PHONE_RE.test(token)
    if ((isPhone || token.length >= 6) && !tokenAllowed(token, allow)) {
      checks.push({ check: '①-号码候选', file, line: lineNo, match: token })
    }
  }
  // ③ Windows 用户名绝对路径（R1E-01 占位化形 <用户名> 豁免——那是修完的样子，不是泄漏）
  for (const m of line.matchAll(WIN_USERS_RE)) {
    if (WIN_USERS_PLACEHOLDER_RE.test(m[0])) continue
    checks.push({ check: '③-Windows用户路径', file, line: lineNo, match: m[0] })
  }
}

function checkSecretLine(checks, file, lineNo, line, secretLineAllow = new Set()) {
  // ⑥ 密钥形值（.json/.md 专用；只抓值不抓键名）
  for (const m of line.matchAll(SECRET_KEY_VALUE_RE)) {
    const keyName = m[2] ?? ''
    const value = m[3] ?? ''
    // R13-E14（审查 P3 误咬）：单值精确豁免（allowlist.secretLineAllow）——
    // 实咬案 = superagent 参考文档的全大写常量名 DSH_SUPERAGENT_WEBHOOK_CONVERSATION
    //（标识符不是秘密）。不做「全大写即豁免」的宽豁免——真 API key 也常是全大写下划线形
    //（selftest 的 credentials 夹具实锤），宽豁免=漏报真密钥。
    if (secretLineAllow.has(value)) continue
    if (SECRET_KEY_NAME_RE.test(keyName) && value.length >= 16) {
      checks.push({ check: '⑥-密钥形值', file, line: lineNo, match: `${keyName}=<${value.length} 位字面量>` })
    }
  }
  for (const m of line.matchAll(BEARER_RE)) {
    checks.push({ check: '⑥-密钥形值', file, line: lineNo, match: `Bearer +${m[1].length} 位串` })
  }
  for (const m of line.matchAll(SK_RE)) {
    checks.push({ check: '⑥-密钥形值', file, line: lineNo, match: `sk- 前缀 ${m[1].length} 位串` })
  }
}

function checkMaskedLine(checks, file, lineNo, line, maskedRegexes) {
  // ② 历史泄漏哨兵
  for (const { entry, re } of maskedRegexes) {
    if (re.test(line)) {
      checks.push({ check: '②-历史泄漏哨兵', file, line: lineNo, match: entry })
    }
  }
}

/** ④/⑤ 对「被 git 追踪的路径」本身做检查（file 为正斜杠相对路径） */
function checkTrackedPath(checks, file) {
  const base = file.slice(file.lastIndexOf('/') + 1)
  if (/(^|[-_])token/i.test(base) || /^token[-_.]/i.test(base) || /^service-token\.json$/i.test(base)) {
    checks.push({ check: '④-敏感文件名', file, line: 0, match: base })
  }
  if (/^credentials\.json$/i.test(base)) {
    // R6 壳批 E：壳凭证文件名（<home>/shihai-shell/credentials.json）进黑名单——
    // 壳施工稿 §0 契约 6「share-check 密钥黑名单追加壳凭证文件名」的落刀行。
    checks.push({ check: '④-敏感文件名', file, line: 0, match: base })
  }
  if (/\.key$/i.test(base)) {
    checks.push({ check: '④-敏感文件名', file, line: 0, match: base })
  }
  if (/messages-private-\d{6,}/i.test(file)) {
    checks.push({ check: '④-敏感文件名', file, line: 0, match: base })
  }
  if (/(^|\/)data\//i.test(file) || /\.log$/i.test(base) || /(^|\/)photos\//i.test(file) ||
      /(^|\/)stickers\//i.test(file) || /\.cursor\.json$/i.test(base)) {
    checks.push({ check: '⑤-不该追踪的路径', file, line: 0, match: file })
  }
}

// ---------------------------------------------------------------- git 面

/** git 可执行文件定位：GHD_GIT → GHD 内嵌 git 最新版 → PATH 兜底。找不到返回 null（fail-closed）。 */
export function resolveGitExe() {
  const envGit = String(process.env.GHD_GIT ?? '').trim()
  if (envGit && existsSync(envGit)) return envGit
  const lad = String(process.env.LOCALAPPDATA ?? '').trim()
  if (lad) {
    const ghdRoot = join(lad, 'GitHubDesktop')
    if (existsSync(ghdRoot)) {
      try {
        const apps = readdirSync(ghdRoot)
          .filter((n) => /^app-/.test(n))
          .sort()
        for (const app of apps.reverse()) {
          const exe = join(ghdRoot, app, 'resources', 'app', 'git', 'cmd', 'git.exe')
          if (existsSync(exe)) return exe
        }
      } catch {
        /* 读不了就当下一个来源 */
      }
    }
  }
  return 'git' // PATH 兜底
}

function listTrackedFiles(git, root) {
  const r = spawnSync(git, ['ls-files', '-z'], { cwd: root, encoding: 'buffer' })
  if (r.status !== 0) return null
  return r.stdout.toString('utf8').split('\u0000').filter(Boolean)
}

function gitAuthorEmails(git, root) {
  const r = spawnSync(git, ['log', '--format=%at|%ae|%H'], { cwd: root, encoding: 'buffer' })
  if (r.status !== 0) return null
  return r.stdout.toString('utf8').split('\n').filter(Boolean)
}

function gitConfigValue(git, root, key) {
  // R3B-07：只查 --local——仓内现值才是 GHD 写回回潮的现场；全局身份是已知独立事项
  const r = spawnSync(git, ['config', '--local', key], { cwd: root, encoding: 'buffer' })
  if (r.status !== 0) return null
  return r.stdout.toString('utf8').trim() || null
}

// ---------------------------------------------------------------- 主扫

export function scan(repoRoot, git, allow, { emailAnchorHash = GIT_EMAIL_ANCHOR_HASH } = {}) {
  const checks = []
  const files = listTrackedFiles(git, repoRoot)
  if (files == null) {
    checks.push({ check: '工具故障', file: '(repo)', line: 0, match: 'git ls-files 失败（不是 git 仓或 git 不可用）' })
    return checks
  }
  const maskedRegexes = (allow.masked ?? []).map((entry) => ({ entry, re: maskedToRegex(entry) }))
  const baselineAt = new Date(`${GIT_EMAIL_BASELINE_DAY}T00:00:00`) // 本地时区
  const baselineEnd = baselineAt.getTime() + 24 * 3600 * 1000 // 基线日之后（不含基线当日）

  for (const file of files) {
    if (SELF_EXCLUDE.has(file.replaceAll('\\', '/'))) continue
    checkTrackedPath(checks, file)
    let text = ''
    try {
      const buf = readFileSync(join(repoRoot, file))
      if (buf.slice(0, 8000).includes(0)) {
        // R13-E14：二进制资源（icon/图片/压缩包等）头部含 NUL 是**正常形态**，不再报
        // 编码异常（⑩ 的本意是抓「UTF-16 文本混进仓」——二进制扩展名白名单跳过）。
        if (/\.(ico|png|jpg|jpeg|gif|webp|bmp|zst|gz|zip|woff2?|ttf|eot|mp3|mp4)$/i.test(file)) continue
        checks.push({ check: '⑩-编码异常', file, line: 0, match: '文件头部含 NUL（UTF-16 形）——七查扫不了它，人工过目或转 UTF-8' }) // R3A-007：不再静默跳过
        continue
      }
      text = buf.toString('utf8')
    } catch {
      continue // 读不了的不硬读（tracked 但此刻被占）
    }
    const isJsonOrMd = /\.(json|md)$/i.test(file) // ⑥ 只对 .json/.md
    const lines = text.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      checkLine(checks, file, i + 1, lines[i], allow) // ①③：全部文本面
      checkMaskedLine(checks, file, i + 1, lines[i], maskedRegexes) // ②：全部文本面
      if (isJsonOrMd) checkSecretLine(checks, file, i + 1, lines[i], allow.secretLineAllow)
      // R13-E14(审查 P3):全大写下划线常量名(如 DSH_SUPERAGENT_WEBHOOK_CONVERSATION)是标识符不是秘密——⑥查的 35 位字面量误咬豁免
      // (superagent 参考文档实咬案,2026-12-15)。
    }
  }

  // ⑦ git log 邮箱抽查（R3B-07：主口径 = 哈希锚，日基线降级为回退；另补 config 现值查）
  const logs = gitAuthorEmails(git, repoRoot)
  if (logs == null) {
    checks.push({ check: '⑦-git邮箱', file: '(repo)', line: 0, match: 'git log 失败（fail-closed，不许哑扫）' })
  } else {
    const anchorIdx = logs.findIndex((row) => (row.split('|')[2] ?? '').startsWith(emailAnchorHash))
    const effective = anchorIdx >= 0
      ? logs.slice(0, anchorIdx) // log 新→旧：切到锚为止 = 锚之后（不含锚）的提交
      : logs.filter((row) => {
          const at = Number(row.split('|')[0]) * 1000
          return Number.isFinite(at) && at >= baselineEnd // 回退：锚找不到时用日基线口径
        })
    for (const row of effective) {
      const ae = row.split('|')[1]
      // R3（2026-11-29 维护者指示）：接受集 = @users.noreply.github.com（lead 通道）
      //   + 维护者 QQ 邮箱（GHD 通道，维护者明示可用，接受集外置 allowlist.gitAuthorAllow）
      //   —— 第三方邮箱仍违规；config 现值查撤销（该值归 GHD 管，lead 提交走 -c 覆盖闸不 infect）
      // R13-E12（2026-12-15 脱敏改造）：接受集条目支持 sha256:<hex> 形——开源仓不落
      // 真邮箱原文，比对时对作者邮箱算同款哈希（R3「邮箱哈希锚」家族同款手法）。
      const aeHash = createHash('sha256').update(String(ae ?? '').toLowerCase()).digest('hex').slice(0, 32)
      const okAuthor = /^[^@\s]+@users\.noreply\.github\.com$/i.test(ae ?? '')
        || (allow.gitAuthorAllow?.emails ?? []).some((e) => {
          const t = String(e)
          return t.toLowerCase() === String(ae ?? '').toLowerCase()
            || (t.startsWith('sha256:') && t.slice(7) === aeHash)
        })
      if (!okAuthor) {
        checks.push({ check: '⑦-git邮箱', file: '(git log)', line: 0, match: `${ae}（锚后提交）` })
      }
    }
  }
  return checks
}

// ---------------------------------------------------------------- selftest

function gitRun(git, args, cwd, env = {}) {
  return spawnSync(git, args, { cwd, encoding: 'buffer', env: { ...process.env, ...env } })
}

function initRepo(git, dir) {
  const r = gitRun(git, ['init'], dir)
  if (r.status !== 0) throw new Error(`git init 失败：${r.stderr.toString('utf8')}`)
}

function commitAll(git, dir, { email, date, message }) {
  gitRun(git, ['add', '-A'], dir)
  const ident = ['-c', 'user.name=selftest', '-c', `user.email=${email}`]
  const env = {
    GIT_AUTHOR_NAME: 'selftest',
    GIT_AUTHOR_EMAIL: email,
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: 'selftest',
    GIT_COMMITTER_EMAIL: email,
    GIT_COMMITTER_DATE: date,
  }
  const r = gitRun(git, [...ident, 'commit', '-m', message, '--allow-empty'], dir, env)
  if (r.status !== 0) throw new Error(`git commit 失败：${r.stderr.toString('utf8')}`)
}

const FUTURE_NOREPLY = { email: 'someone@users.noreply.github.com', date: '2030-01-01T08:00:00 +0800' }

export function selftest() {
  const results = []
  const expect = (name, cond) => {
    results.push({ name, ok: Boolean(cond) })
  }
  const git = resolveGitExe()
  expect('⑦-前置：git 可执行文件定位得到', git != null)

  // ---- 脏夹具仓：七查每查都要抓到 ----
  const dirty = mkdtempSync(join(tmpdir(), 'share-check-dirty-'))
  try {
    initRepo(git, dirty)
    writeFileSync(join(dirty, 'clean-seed.md'), '先落一笔干净的，把 3000 端口和 1767000000000 时间戳都放进来。\n', 'utf8')
    commitAll(git, dirty, { ...FUTURE_NOREPLY, message: 'seed' })
    writeFileSync(join(dirty, 'fix.md'), [
      '联系 13812345678 或者单号 9876543。',
      '提决某某小康那件事。',
      '路径在 C:\\Users\\somebody\\AppData\\Local。',
      'Authorization: Bearer abcdef0123456789abcdef',
      'openai 的钥匙形如 sk-abc123456789012345xyz。',
      '浮点 0.1234567 是小数段不算号；但 private-7654321.jsonl 文件名里的要抓。',
    ].join('\n') + '\n', 'utf8')
    writeFileSync(join(dirty, 'config.json'), JSON.stringify({ httpToken: 'a1b2c3d4e5f6g7h8i9j0' }, null, 2) + '\n', 'utf8')
    writeFileSync(join(dirty, 'service-token.json'), '{}\n', 'utf8')
    // R6 壳批 E：壳凭证夹具（credentials 形值进扫即红——④ 文件名 + ⑥ 密钥形值双红）
    mkdirSync(join(dirty, 'shihai-shell'), { recursive: true })
    writeFileSync(join(dirty, 'shihai-shell', 'credentials.json'), JSON.stringify({ v: 1, channels: { 'deepseek-account': { token: 'TEST_SELFTOKEN_DRILL_9F2C' } } }, null, 2) + '\n', 'utf8')
    writeFileSync(join(dirty, 'appkey.key'), 'not-a-real-key\n', 'utf8')
    writeFileSync(join(dirty, 'messages-private-123456.jsonl'), '{}\n', 'utf8')
    mkdirSync(join(dirty, 'data'), { recursive: true })
    writeFileSync(join(dirty, 'data', 'cache.log'), 'log\n', 'utf8')
    writeFileSync(join(dirty, '.cursor.json'), '{}\n', 'utf8')
    commitAll(git, dirty, { email: 'leaker@example.com', date: '2030-01-02T08:00:00 +0800', message: 'dirty' })
    const got = scan(dirty, git, loadAllowlist())
    const has = (check) => got.some((v) => v.check === check)
    expect('①-抓到手机号', got.some((v) => v.check === '①-号码候选' && v.match === '13812345678'))
    expect('①-抓到 ≥6 位独立数字串', got.some((v) => v.check === '①-号码候选' && v.match === '9876543'))
    expect('①-抓到文件名形态长号（private-7654321.jsonl）', got.some((v) => v.check === '①-号码候选' && v.match === '7654321'))
    expect('①-浮点分数段豁免（0.1234567 不报）', !got.some((v) => v.check === '①-号码候选' && v.match === '1234567'))
    expect('②-抓到打码哨兵（原文形）', has('②-历史泄漏哨兵'))
    expect('③-抓到 Windows 用户路径', has('③-Windows用户路径'))
    expect('④-抓到 service-token.json', got.some((v) => v.check === '④-敏感文件名' && /service-token\.json$/.test(v.file)))
    expect('④-抓到壳凭证 credentials.json（R6 壳批 E）', got.some((v) => v.check === '④-敏感文件名' && /credentials\.json$/i.test(v.file)))
    expect('⑥-壳凭证密钥形值被扫红（credentials 形值进扫即红，R6 壳批 E）', got.some((v) => v.check === '⑥-密钥形值' && /credentials\.json$/i.test(v.file)))
    expect('④-抓到 *.key', got.some((v) => v.check === '④-敏感文件名' && /\.key$/i.test(v.file)))
    expect('④-抓到 messages-private-<6位+>', has('④-敏感文件名'))
    expect('⑤-抓到 data/*.log', got.some((v) => v.check === '⑤-不该追踪的路径' && /data\/cache\.log$/.test(v.file)))
    expect('⑤-抓到 .cursor.json', got.some((v) => v.check === '⑤-不该追踪的路径' && /\.cursor\.json$/.test(v.file)))
    expect('⑥-抓到键名赋长值', got.some((v) => v.check === '⑥-密钥形值' && /httpToken/.test(v.match)))
    expect('⑥-抓到 Bearer 长串', got.some((v) => v.check === '⑥-密钥形值' && v.match.startsWith('Bearer')))
    expect('⑥-抓到 sk- 前缀', got.some((v) => v.check === '⑥-密钥形值' && v.match.startsWith('sk-')))
    expect('⑦-抓到基线后非 noreply 邮箱', got.some((v) => v.check === '⑦-git邮箱' && /leaker@example\.com/.test(v.match)))
    // R3B-07 锚路径：以 leaker 提交自身为锚 → 锚后无提交 → 日志违规消失（锚前豁免）
    {
      const anchorFull = gitRun(git, ['rev-parse', 'HEAD'], dirty).stdout.toString('utf8').trim()
      const gotAnchored = scan(dirty, git, loadAllowlist(), { emailAnchorHash: anchorFull })
      expect('⑦-锚路径：锚前提交豁免（R3B-07）', !gotAnchored.some((v) => v.check === '⑦-git邮箱' && /git log/.test(v.match)))
    }
    expect('①-白名单口径：夹具里的 3000/1767000000000 不报', !got.some((v) => v.check === '①-号码候选' && (v.match === '1767000000000')))
  } finally {
    rmSync(dirty, { recursive: true, force: true })
  }

  // ---- 干净夹具仓：一查都不许误报 ----
  const clean = mkdtempSync(join(tmpdir(), 'share-check-clean-'))
  try {
    initRepo(git, clean)
    writeFileSync(join(clean, 'notes.md'), [
      '端口 3000 与 5099；时间戳 1767000000000；占位号 10001、111111111、222222222。',
      'httpToken 键名照写：`"httpToken": ""`（空值合法）。',
      '版本 v0.28.0；家目录 <DSH_HOME>/.dsh-remember。',
    ].join('\n') + '\n', 'utf8')
    commitAll(git, clean, { ...FUTURE_NOREPLY, message: 'clean' })
    const got = scan(clean, git, loadAllowlist())
    expect('干净夹具零误报', got.length === 0)
    if (got.length) results.push({ name: '干净仓误报明细', ok: false, detail: JSON.stringify(got) })
  } finally {
    rmSync(clean, { recursive: true, force: true })
  }

  return results
}

// ---------------------------------------------------------------- 入口

function main() {
  const args = process.argv.slice(2)
  if (args.includes('--selftest')) {
    const results = selftest()
    let allOk = true
    for (const r of results) {
      console.log(`${r.ok ? '✔' : '✖'} ${r.name}${r.detail ? ` → ${r.detail}` : ''}`)
      if (!r.ok) allOk = false
    }
    console.log(allOk ? `share-check selftest：${results.length} 项全过` : 'share-check selftest：有红')
    process.exitCode = allOk ? 0 : 1
    return
  }
  const asJson = args.includes('--json')
  const allow = loadAllowlist()
  const git = resolveGitExe()
  const checks = scan(REPO_ROOT, git, allow)
  if (asJson) {
    console.log(JSON.stringify(checks, null, 2))
  } else if (checks.length === 0) {
    console.log('share-check：七查全过，分享面干净（exit 0）')
  } else {
    for (const v of checks) {
      console.log(`[${v.check}] ${v.file}:${v.line} → ${v.match}`)
    }
    console.log(`share-check：${checks.length} 处命中（exit 1）`)
  }
  process.exitCode = checks.length > 0 ? 1 : 0
}

main()
