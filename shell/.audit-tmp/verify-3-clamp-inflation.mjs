// 验证③：clampReceipt 的 16KB 上限二次放大（_raw_head 把截断回执再塞回对象 → 总体 > 上限）
import http from 'node:http'
import { createTools } from '../tools.mjs'

const CAP = 2048 // 用小上限让放大效应一目了然（生产 16384 同一逻辑）
const srv = http.createServer((req, res) => {
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify({ ok: true, id: 'r_x', note: 'A'.repeat(6000) }))
})
await new Promise((r) => srv.listen(0, '127.0.0.1', r))

const spilled = []
const tools = createTools({
  serviceUrl: `http://127.0.0.1:${srv.address().port}`,
  token: 't',
  spill: (t) => { spilled.push(t.length); return 'spill/audit.txt' },
  toolReceiptMaxBytes: CAP,
})

const receipt = await tools.runTool('vikarma', { seedId: 'r_1', reason: '未触发' }, { sessionId: 's', audience: 'solo' })
const finalSize = JSON.stringify(receipt).length
console.log('cap =', CAP, '; raw receipt body ≈', 6000 + 60)
console.log('final clamped receipt JSON size =', finalSize, '(x' + (finalSize / CAP).toFixed(2) + ' of cap)')
console.log('has _raw_head:', typeof receipt._raw_head === 'string', '; truncated flag:', receipt.truncated === true)
console.log('spill called:', spilled.length > 0)
console.log('INFLATED_OVER_CAP:', finalSize > CAP)
srv.close()
process.exit(0)
