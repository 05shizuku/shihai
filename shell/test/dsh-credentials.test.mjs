/**
 * shell/test/dsh-credentials.test.mjs —— 凭证同源 DSH（R8 壳模型管理，范围 A）钉：
 *   · 解析钉：refs 节两空格键值行收；records 节同形行不收；深层缩进不收；行尾注释剥；引号剥；
 *     BOM 剥；CRLF 容忍；文件不在 = 合法（refs 空）；文件在但读不出 = 真话（lastError）。
 *   · 热跟钉：mtime/size 变了重读——DSH 侧轮换 key 壳下一拍即用（同 reader 实例）。
 *   · 只读钉：解析器源码零写 API（writeFileSync/appendFileSync/atomicWriteJson/rename 不在场）。
 *   · 动态凭证钉：优先级（yaml ref → 本地条目）＋ describe/sourceOf/clear 语义（yaml 在管 clear
 *     不假报已清；本地 fallback 401 清本地回落缺）＋ set 委托本地credentials.json。
 *   · fail-closed 拒启钉：通道 credentialRef 指向 yaml 缺的名且本地缺 → CredentialsError；
 *     yaml 配了 / 本地兜底在 → 启动过。
 *   · sanitize 钉：credentialRef 给了就必须非空字符串（空串/非字符串拒启）；无 ref 通道对象形状
 *     零变化（不带 credentialRef 键——旧消费点零感知）。
 * 一切值都是 TEST_ 假串（判官③零真值）；真 .credentials.yaml / 生产 12742 零触碰。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDshRefsReader, createDynamicCredentials } from '../lib/dsh-credentials.mjs'
import { loadShellConfig, loadCredentials, CredentialsError } from '../config.mjs'
import { tempHome, writeCredentials, writeConfig, cleanup } from './helpers.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** TEST_ 夹具 yaml：refs 节 + 干扰节（records 同形行/深层缩进/注释——解析器只认 refs 节两空格行）。 */
function fixtureYaml(refA = 'TEST_REF_VALUE_0001', refB = 'TEST_REF_VALUE_0002') {
  return [
    'version: 1',
    'records:',
    '  not_a_ref: SHOULD_NOT_APPEAR_0000',
    '  nested:',
    '    deep_key: SHOULD_NOT_APPEAR_0001',
    'refs:',
    '  TEST_REF_KEY_1: ' + refA + ' # DSH 侧行尾注释（应被剥掉）',
    '  TEST_REF_KEY_2: "' + refB + '"',
    '  TEST_REF_SUB:',
    '    deeper: SHOULD_NOT_APPEAR_0002',
  ].join('\r\n') + '\r\n' // CRLF + BOM 由用例自行加
}

function writeYaml(home, text) {
  writeFileSync(join(home, '.credentials.yaml'), text, 'utf8')
}

/* ---------------- ① 解析钉 ---------------- */

test('refs 解析钉：只认 refs 节两空格键值行——records/深层/注释/引号/BOM/CRLF 全按口径', () => {
  const { home } = tempHome()
  try {
    writeYaml(home, '\uFEFF' + fixtureYaml()) // BOM + CRLF
    const refs = createDshRefsReader({ path: join(home, '.credentials.yaml') })
    assert.equal(refs.get('TEST_REF_KEY_1'), 'TEST_REF_VALUE_0001', 'refs 值收（行尾注释剥掉）')
    assert.equal(refs.get('TEST_REF_KEY_2'), 'TEST_REF_VALUE_0002', '成对引号剥壳')
    assert.equal(refs.get('not_a_ref'), '', 'records 节同形行不收')
    assert.equal(refs.get('deep_key'), '', '深层缩进不收')
    assert.equal(refs.get('deeper'), '', 'refs 节内更深缩进不收')
    assert.equal(refs.describe('TEST_REF_KEY_1'), '配了')
    assert.equal(refs.describe('TEST_REF_KEY_X'), '缺')
    const stats = refs.stats
    assert.equal(stats.present, true)
    assert.equal(stats.entries, 2, '只收 2 条（干扰行全剥）')
    assert.equal(stats.readError, '')
  } finally {
    cleanup(home)
  }
})

/* ---------------- ② 热跟钉：DSH 侧轮换 key，壳下一拍即用 ---------------- */

test('yaml 热跟钉：mtime/size 变了重读（同 reader 实例）——DSH 侧轮换 key 壳下一拍即用', async () => {
  const { home } = tempHome()
  try {
    writeYaml(home, fixtureYaml())
    const refs = createDshRefsReader({ path: join(home, '.credentials.yaml') })
    assert.equal(refs.get('TEST_REF_KEY_1'), 'TEST_REF_VALUE_0001')
    // 轮换 1：size 变（长值换短值）
    writeYaml(home, fixtureYaml('TEST_REF_VALUE_ROTATED_9'))
    assert.equal(refs.get('TEST_REF_KEY_1'), 'TEST_REF_VALUE_ROTATED_9', 'size 变 → 重读（热跟）')
    // 轮换 2：同 size 不同值（mtime 变）——等一拍保证 mtimeMs 推进
    await sleep(40)
    writeYaml(home, fixtureYaml('TEST_REF_VALUE_ROTATED_8'))
    assert.equal(refs.get('TEST_REF_KEY_1'), 'TEST_REF_VALUE_ROTATED_8', '同 size mtime 变 → 重读')
  } finally {
    cleanup(home)
  }
})

/* ---------------- ③ 文件不在 / 坏文件：真话不崩 ---------------- */

test('refs 缺失/读不出钉：文件不在 = 合法（refs 空）；读不出 = lastError 真话、describe 缺', () => {
  const { home } = tempHome()
  try {
    const refs = createDshRefsReader({ path: join(home, '.credentials.yaml') })
    assert.equal(refs.get('TEST_REF_KEY_1'), '')
    assert.equal(refs.describe('TEST_REF_KEY_1'), '缺')
    assert.equal(refs.stats.present, false, '文件不在 = 合法形态')
    // 文件在但读不出：目录占位（读出必败）
    mkdirSync(join(home, '.credentials.yaml'), { recursive: true })
    const refs2 = createDshRefsReader({ path: join(home, '.credentials.yaml') })
    assert.equal(refs2.get('TEST_REF_KEY_1'), '')
    assert.equal(refs2.describe('TEST_REF_KEY_1'), '缺')
    assert.match(refs2.lastError, /./, 'lastError 留真话（错误码），不假装配了')
  } finally {
    cleanup(home)
  }
})

/* ---------------- ④ yaml 只读钉：写路径不存在 ---------------- */

test('yaml 只读钉：解析器源码零写 API（writeFileSync/appendFileSync/atomicWriteJson/rename 不在场）', () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'dsh-credentials.mjs'), 'utf8')
  assert.doesNotMatch(src, /writeFileSync/, '无 writeFileSync')
  assert.doesNotMatch(src, /appendFileSync/, '无 appendFileSync')
  assert.doesNotMatch(src, /atomicWriteJson/, '无 atomicWriteJson')
  assert.doesNotMatch(src, /renameSync/, '无 renameSync')
  assert.match(src, /只读永不写/, '头注把「yaml 只读永不写」钉成纪律文本')
})

/* ---------------- ⑤ 动态凭证：优先级 + describe/sourceOf/clear/set 语义 ---------------- */

test('动态凭证钉：优先级 yaml→本地；describe/sourceOf 两源合看；clear 不假报；set 落本地', () => {
  const { home, shellDir } = tempHome()
  try {
    writeYaml(home, fixtureYaml())
    const channels = [
      { name: 'ref-ch', api: 'openai-completions', model: 'm', baseURL: 'http://127.0.0.1:9', credential: 'TEST_REF_KEY_1', credentialRef: 'TEST_REF_KEY_1' },
      { name: 'local-ch', api: 'openai-completions', model: 'm', baseURL: 'http://127.0.0.1:9', credential: 'local-key' },
      { name: 'fallback-ch', api: 'openai-completions', model: 'm', baseURL: 'http://127.0.0.1:9', credential: 'TEST_REF_KEY_MISS', credentialRef: 'TEST_REF_KEY_MISS' },
    ]
    const refs = createDshRefsReader({ path: join(home, '.credentials.yaml') })
    writeCredentials(shellDir, {
      'local-key': { apiKey: 'TEST_LOCAL_KEY_0001' },
      'TEST_REF_KEY_MISS': { apiKey: 'TEST_FALLBACK_KEY_0001' }, // ref 缺时的本地兜底
    })
    const local = loadCredentials(shellDir)
    const dyn = createDynamicCredentials({ local, refs, channels })

    // channels getter：yaml 优先，本地兜底
    assert.deepEqual(dyn.channels['TEST_REF_KEY_1'], { kind: 'apiKey', value: 'TEST_REF_VALUE_0001' }, 'ref 在 → yaml 值')
    assert.deepEqual(dyn.channels['local-key'], { kind: 'apiKey', value: 'TEST_LOCAL_KEY_0001' }, '本地条目照常')
    assert.deepEqual(dyn.channels['TEST_REF_KEY_MISS'], { kind: 'apiKey', value: 'TEST_FALLBACK_KEY_0001' }, 'ref 缺 → 本地兜底')

    // describe / sourceOf（键名与配没配是名字，值永不出）
    assert.equal(dyn.describe('TEST_REF_KEY_1'), '配了')
    assert.equal(dyn.sourceOf('TEST_REF_KEY_1'), 'dsh-refs:TEST_REF_KEY_1')
    assert.equal(dyn.sourceOf('local-key'), '本地')
    assert.equal(dyn.sourceOf('TEST_REF_KEY_MISS'), '本地', 'ref 缺、本地兜底生效 → 来源报本地（真话）')
    assert.equal(dyn.sourceOf('nope'), '缺')

    // clear：yaml 在管 → false（不假报已清）；本地 fallback → 清本地（回落缺）
    assert.equal(dyn.clear('TEST_REF_KEY_1'), false, 'yaml 只读——clear 不动 yaml 也不假报')
    assert.equal(dyn.clear('TEST_REF_KEY_MISS'), true, '本地兜底 401 → 清本地覆盖（回落「缺」）')
    assert.equal(dyn.describe('TEST_REF_KEY_MISS'), '缺', '清后真话：缺')

    // set：委托本地（credentials.json 落盘 + 内存热）
    dyn.set('local-key', 'TEST_LOCAL_KEY_HOT_0002')
    assert.deepEqual(dyn.channels['local-key'], { kind: 'apiKey', value: 'TEST_LOCAL_KEY_HOT_0002' })
    const onDisk = JSON.parse(readFileSync(join(shellDir, 'credentials.json'), 'utf8'))
    assert.equal(onDisk.channels['local-key'].apiKey, 'TEST_LOCAL_KEY_HOT_0002')
  } finally {
    cleanup(home)
  }
})

/* ---------------- ⑥ fail-closed 拒启钉（loadShellConfig 两源优先级） ---------------- */

test('fail-closed 拒启钉：ref 与本地全缺 → CredentialsError；yaml 配了 / 本地兜底在 → 启动过', () => {
  const { home, shellDir } = tempHome()
  try {
    // ① ref 指向 yaml 缺的名 + 本地缺 → 拒启（describe 真话：哪一层缺）
    writeYaml(home, fixtureYaml())
    writeCredentials(shellDir, { 'deepseek-account': { token: 'TEST_TOKEN_E2E' } })
    writeConfig(shellDir, {
      channels: [
        { name: 'good', api: 'openai-completions', model: 'm', baseURL: 'http://127.0.0.1:9', credentialRef: 'TEST_REF_KEY_1' },
        { name: 'bad', api: 'openai-completions', model: 'm', baseURL: 'http://127.0.0.1:9', credentialRef: 'TEST_REF_KEY_ABSENT' },
      ],
    })
    assert.throws(
      () => loadShellConfig(home),
      (err) => err instanceof CredentialsError && /TEST_REF_KEY_ABSENT/.test(err.message) && /\.credentials\.yaml/.test(err.message),
      '拒启真话带 refs 名与 yaml 路径（零值：不带任何 key 值）',
    )
    // ② 本地兜底在 → 启动过（credentials = 动态对象）
    writeCredentials(shellDir, { 'deepseek-account': { token: 'TEST_TOKEN_E2E' }, TEST_REF_KEY_ABSENT: { apiKey: 'TEST_FALLBACK_KEY_0002' } })
    const loaded = loadShellConfig(home)
    assert.equal(loaded.cfg.channels.length, 2)
    assert.equal(loaded.credentials.describe('TEST_REF_KEY_ABSENT'), '配了')
    assert.equal(loaded.credentials.sourceOf('TEST_REF_KEY_ABSENT'), '本地')
    assert.equal(loaded.credentials.sourceOf('TEST_REF_KEY_1'), 'dsh-refs:TEST_REF_KEY_1')
    assert.equal(loaded.refs.get('TEST_REF_KEY_1'), 'TEST_REF_VALUE_0001')
  } finally {
    cleanup(home)
  }
})

/* ---------------- ⑦ sanitize 钉：credentialRef 校验 + 无 ref 通道形状零变化 ---------------- */

test('sanitize 钉：credentialRef 空串/非字符串拒启；无 ref 通道对象形状零变化（不带 credentialRef 键）', () => {
  const { home, shellDir } = tempHome()
  try {
    writeCredentials(shellDir, { 'deepseek-account': { token: 'TEST_TOKEN_E2E' }, TEST_REF_KEY_1: { apiKey: 'TEST_REF_VALUE_0001' } })
    writeConfig(shellDir, { channels: [{ name: 'empty-ref', api: 'openai-completions', model: 'm', credentialRef: '   ' }] })
    assert.throws(() => loadShellConfig(home), /credentialRef 不合法/, '空串 = 配置写坏，宁拒启')
    writeConfig(shellDir, { channels: [{ name: 'num-ref', api: 'openai-completions', model: 'm', credentialRef: 123 }] })
    assert.throws(() => loadShellConfig(home), /credentialRef 不合法/, '非字符串 = 配置写坏，宁拒启')
    // 无 ref 通道：形状零变化（credential 缺省仍 = name；无 credentialRef 键）
    writeConfig(shellDir, { channels: [{ name: 'plain', api: 'openai-completions', model: 'm', baseURL: 'http://127.0.0.1:9' }] })
    const { cfg } = loadShellConfig(home)
    assert.deepEqual(cfg.channels[0], {
      name: 'plain',
      api: 'openai-completions',
      model: 'm',
      baseURL: 'http://127.0.0.1:9',
      credential: 'plain',
      contextWindow: 128_000,
      maxTokens: 8_192,
    }, '无 ref 通道对象与旧版逐字节同（零回归钉）')
  } finally {
    cleanup(home)
  }
})
