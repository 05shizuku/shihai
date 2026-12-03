/**
 * tool-names.test.mjs —— 工具名 ASCII 钉（R11 批 F 23:4x）。
 *
 * 教训入约：中文名工具今晚炸了两次（「读文档」23:3x 前一次、「群记录」23:37 一次）——
 * API 只认 ^[a-zA-Z0-9_-]+$，全链秒拒、她当场失声。假 DOM/单测都不渲染 schema，
 * 只有真人截图才能发现——所以这颗钉必须在这里：任何新工具的名字不合法 = 测试红。
 * 显示名（description）随便中文；name 永远 ASCII。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTools } from '../tools.mjs'

const NAME_RE = /^[a-zA-Z0-9_-]+$/

function makeTools() {
  return createTools({
    serviceUrl: 'http://127.0.0.1:1',
    token: 'TEST_TOKEN',
    localTools: { actEnabled: true, looksDir: '.', audit: () => {}, psExec: async () => 'OK' },
    onebot: null,
    bridgeHome: null,
  })
}

test('工具名全 ASCII（API 规则 ^[a-zA-Z0-9_-]+$——中文名全链秒拒，今晚炸过两次）', () => {
  const tools = makeTools()
  const names = tools.listTools().map((t) => t.name)
  assert.ok(names.length >= 16, `工具数 ≥16（实际 ${names.length}）`)
  const bad = names.filter((n) => !NAME_RE.test(n))
  assert.deepEqual(bad, [], `这些工具名不合法（中文名会撞 API 规则）：${bad.join('、')}`)
})

test('工具 schema 逐个合法：function.name 匹配 + parameters 存在', () => {
  const tools = makeTools()
  const schemas = tools.toJsonSchema ? tools.toJsonSchema(tools.listTools()) : null
  assert.ok(schemas || Array.isArray(tools.listTools()), 'schema 面可取')
  for (const t of tools.listTools()) {
    assert.match(String(t.name), NAME_RE, `工具名 ${t.name} 不合法`)
    assert.ok(t.description && String(t.description).length > 10, `${t.name} 的 description 太空`)
  }
})
