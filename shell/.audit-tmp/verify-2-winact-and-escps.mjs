// 验证②：localAct click 的 winNote 变量遮蔽（回执丢失「已把窗口提到最前」）+ escPs 对敌意 title 的实际防护
import { createTools } from '../tools.mjs'
import { execFile } from 'node:child_process'

const scripts = []
const tools = createTools({
  serviceUrl: 'http://127.0.0.1:9', // 不会真的请求
  token: 't',
  localTools: {
    actEnabled: true,
    psExec: async (script) => { scripts.push(script); return 'OK' },
    audit: () => {},
  },
})

// ---- 2a：click 带 window —— 回执应含「已把标题含…提到最前」（怀疑：内层 let winNote 遮蔽，回执拿不到）----
const r = await tools.runTool('act', { action: 'click', x: 10, y: 20, window: '记事本' })
console.log('2a receipt:', JSON.stringify(r))
const clickScript = scripts[scripts.length - 1] ?? ''
console.log('2a script-has-SetForegroundWindow:', clickScript.includes('SetForegroundWindow'))
console.log('2a note-lost(winNote shadowed):', !String(r.note).includes('提到最前'))

// ---- 2b：winRead 敌意 title 的 PS 注入实弹（真 powershell 跑一遍 winRead 生成的脚本形状）----
const tools2 = createTools({
  serviceUrl: 'http://127.0.0.1:9',
  token: 't',
  localTools: {
    psExec: async (script) => new Promise((resolve, reject) => {
      execFile('powershell.exe', ['-NoProfile', '-Command', script], { timeout: 20000, windowsHide: true }, (err, stdout) => {
        if (err) reject(err); else resolve(String(stdout ?? '').trim())
      })
    }),
    audit: () => {},
  },
})
const evil = "x'); Write-Output 'PWNED'; $('$(whoami)"); // 经典单引号逃逸尝试
const r2 = await tools2.runTool('winRead', { action: 'tree', title: evil })
console.log('2b receipt-note:', String(r2.note).slice(0, 140))
console.log('2b injected(PWNED in receipt => escPs 失守):', JSON.stringify(r2).includes('PWNED') || JSON.stringify(r2).includes('\\'))
process.exit(0)
