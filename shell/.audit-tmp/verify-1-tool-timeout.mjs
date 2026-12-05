// 验证①：九件 HTTP 工具的 toolTimeoutMs 是否真的生效（怀疑：AbortController 未接进 svcJson）
import http from 'node:http'
import { createTools } from '../tools.mjs'

const srv = http.createServer(() => { /* 收下连接但永不应答——模拟挂死的 12741 */ })
await new Promise((r) => srv.listen(0, '127.0.0.1', r))
const port = srv.address().port

const tools = createTools({
  serviceUrl: `http://127.0.0.1:${port}`,
  token: 'audit-token',
  toolTimeoutMs: 1000,
  toolReceiptMaxBytes: 16000,
  log: () => {},
})

const t0 = Date.now()
const RACE_MS = 6000
const raced = await Promise.race([
  tools.runTool('memory_list', {}, { sessionId: 's', audience: 'solo' }).then((r) => ({ done: true, r })),
  new Promise((r) => setTimeout(() => r({ done: false }), RACE_MS)),
])
const elapsed = Date.now() - t0
if (!raced.done) {
  console.log(`RESULT: HUNG — runTool ${elapsed}ms 还没返回（toolTimeoutMs=1000 完全没生效，AbortController 死代码）`)
} else {
  console.log(`RESULT: RETURNED in ${elapsed}ms — receipt: ${JSON.stringify(raced.r).slice(0, 220)}`)
  console.log(elapsed < 3000 ? 'RESULT: timeout 生效（与怀疑相反）' : 'RESULT: 返回但远超 toolTimeoutMs——超时闸形同虚设')
}
srv.close()
process.exit(0)
