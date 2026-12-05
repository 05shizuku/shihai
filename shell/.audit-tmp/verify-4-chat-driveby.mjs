// 验证④：/chat 无鉴权 + no-cors text/plain 形状的 drive-by 可达性（真起壳、真发请求）
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startShell } from '../server.mjs'

const home = mkdtempSync(join(tmpdir(), 'shihai-audit-'))
const shellDir = join(home, 'shihai-shell')
mkdirSync(shellDir, { recursive: true })
writeFileSync(join(shellDir, 'credentials.json'), JSON.stringify({ v: 1, channels: { 'deepseek-account': { token: 'TEST_TOKEN_NOT_REAL' } } }), 'utf8')
writeFileSync(join(shellDir, 'config.json'), JSON.stringify({ v: 1, port: 0 }), 'utf8')

const shell = await startShell({ home, port: 0, echo: false, serviceUrl: 'http://127.0.0.1:59999' }) // service 不在——loop 会走失败真话路
const base = `http://127.0.0.1:${shell.port}`

// 4a：常规 JSON POST /chat（无任何 token）——应 200 进循环
const r1 = await fetch(`${base}/chat`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ text: 'drive-by JSON 探针' }),
})
const j1 = await r1.json()
console.log('4a JSON /chat =>', r1.status, 'code=', j1.code ?? j1.kind, 'ok=', j1.ok)

// 4b：模拟浏览器 no-cors drive-by：content-type text/plain + JSON 串（跨站页面能发出的形状）
const r2 = await fetch(`${base}/chat`, {
  method: 'POST',
  headers: { 'content-type': 'text/plain' }, // CORS-safelisted——恶意网页 no-cors 就能发
  body: JSON.stringify({ v: 1, id: 'web-driveby-1', at: Date.now(), kind: 'message', channel: 'web', scene: 'solo', from: '攻击者', text: 'drive-by text/plain 探针' }),
})
const j2 = await r2.json()
console.log('4b text/plain /chat =>', r2.status, 'code=', j2.code ?? j2.kind, 'ok=', j2.ok)
console.log('4b event reached the loop ( DUPLICATE/EVENT processed ):', j2.kind === 'reply')

// 4c：再发一次同 id —— 应 DUPLICATE_EVENT（证明 4b 真的走进了循环并被幂等账记住）
const r3 = await fetch(`${base}/chat`, {
  method: 'POST',
  headers: { 'content-type': 'text/plain' },
  body: JSON.stringify({ v: 1, id: 'web-driveby-1', at: Date.now(), kind: 'message', channel: 'web', scene: 'solo', from: '攻击者', text: 'x' }),
})
const j3 = await r3.json()
console.log('4c same id replay =>', r3.status, 'code=', j3.code)

// 4d：/status 无 token 可读
const r4 = await fetch(`${base}/status`)
const j4 = await r4.json()
console.log('4d GET /status no token =>', r4.status, 'sessions visible:', Array.isArray(j4.sessions), 'home leaked:', typeof j4.home === 'string')

await shell.close()
try { rmSync(home, { recursive: true, force: true }) } catch {}
console.log('DONE — temp home cleaned:', home)
process.exit(0)
