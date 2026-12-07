import test from 'node:test'
import assert from 'node:assert/strict'
import { AGENT_ROLES, COLLABORATION_ROLE_IDS, HEAL_MAX_ATTEMPTS, getAgentRole, normalizeCollaborationRoles, publicAgentRoles, agentToolGuard } from '../agent-roles.mjs'

test('协作角色目录：六个席位有明确职责，主控不作为子任务重复派发', () => {
  assert.deepEqual(Object.keys(AGENT_ROLES), ['lead', 'research', 'execute', 'test', 'review', 'heal'])
  assert.equal(getAgentRole('lead').mode, 'lead')
  assert.equal(getAgentRole('research').readonly, true)
  assert.equal(getAgentRole('review').readonly, true)
  assert.deepEqual(getAgentRole('research').allowedTools, ['listDir', 'readFile', 'grepFiles', 'fileInfo'])
  assert.deepEqual(getAgentRole('review').allowedTools, ['listDir', 'readFile', 'grepFiles', 'fileInfo'])
  assert.equal(getAgentRole('test').allowedTools.includes('runCmd'), true)
  assert.equal(getAgentRole('test').allowedTools.includes('writeFile'), false)
  assert.equal(getAgentRole('execute').allowedTools.includes('deleteFile'), false)
  assert.equal(getAgentRole('heal').allowedTools.includes('deleteFile'), false)
  assert.equal(HEAL_MAX_ATTEMPTS, 2)
  assert.equal(publicAgentRoles().length, 6)
})

test('协作岗位选择：至少两个，限定首轮四个岗位并按阶段顺序规范化', () => {
  assert.deepEqual(COLLABORATION_ROLE_IDS, ['research', 'execute', 'test', 'review'])
  assert.deepEqual(normalizeCollaborationRoles(['review', 'execute', 'research', 'execute']), ['research', 'execute', 'review'])
  assert.deepEqual(normalizeCollaborationRoles(undefined), ['research', 'execute', 'test', 'review'])
  assert.throws(() => normalizeCollaborationRoles(['execute']), /至少选择两个/)
  assert.throws(() => normalizeCollaborationRoles(['research', 'execute', 'test', 'review', 'heal']), /最多选择四个/)
  assert.throws(() => normalizeCollaborationRoles(['research', 'lead']), /不支持/)
})


test('岗位二次授权：只读拒绝写面；执行限制命令和数据路径；测试/自愈限制到验证命令', () => {
  assert.equal(agentToolGuard('review', 'grepFiles', { pattern: 'TODO' }).ok, true)
  assert.equal(agentToolGuard('review', 'readFile', { path: 'data/memory.json' }).ok, false, '只读岗位也不能读取私人账本')
  assert.equal(agentToolGuard('review', 'recall', { query: '过去的私人记忆' }).ok, false, '项目审查角色不应获得个人记忆召回工具')
  assert.equal(agentToolGuard('research', 'look', {}).ok, false, '项目调研角色不应获得屏幕截图工具')
  assert.equal(agentToolGuard('review', 'readFile', { path: 'gate/config.json' }).ok, false, '保护活动配置文件')
  assert.equal(agentToolGuard('review', 'readFile', { path: 'model/model.json' }).ok, false, '保护模型凭据文件')
  assert.equal(agentToolGuard('review', 'readFile', { path: '.env.production' }).ok, false, '保护环境文件')
  assert.equal(agentToolGuard('test', 'runCmd', { cmd: 'node --check shell/test/../../data/private.mjs' }).ok, false, '测试命令不能路径穿越')
  assert.equal(agentToolGuard('review', 'writeFile', { path: 'shell/web/index.html', content: 'x' }).ok, false)
  assert.equal(agentToolGuard('execute', 'writeFile', { path: 'shell/web/index.html', content: 'x' }).ok, true)
  assert.equal(agentToolGuard('execute', 'writeFile', { path: 'data/memory.json', content: 'x' }).ok, false)
  assert.equal(agentToolGuard('execute', 'copyFile', { from: 'shell/web/index.html', to: 'shell/web/index.html.bak' }).ok, true)
  assert.equal(agentToolGuard('execute', 'runCmd', { cmd: 'git diff --check' }).ok, true)
  assert.equal(agentToolGuard('execute', 'runCmd', { cmd: 'powershell -Command Remove-Item data' }).ok, false)
  assert.equal(agentToolGuard('test', 'runCmd', { cmd: 'node --test shell/test/collaboration.test.mjs' }).ok, true)
  assert.equal(agentToolGuard('test', 'runCmd', { cmd: 'npm install' }).ok, false)
  assert.equal(agentToolGuard('heal', 'runCmd', { cmd: 'node --check shell/server.mjs' }).ok, true)
  assert.equal(agentToolGuard('heal', 'writeFile', { path: 'shell/server.mjs', content: 'x' }).ok, true)
  assert.equal(agentToolGuard('heal', 'writeFile', { path: 'data/memory.json', content: 'x' }).ok, false, '自愈岗位同样不能触碰私人账本')
  assert.equal(agentToolGuard('heal', 'copyFile', { from: 'shell/server.mjs', to: 'backup/server.mjs' }).ok, false, '自愈岗位不能把文件写入备份保护区')
})
