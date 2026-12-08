import fs from 'node:fs'
let n = 0
const p = 'E:/大肥鱼/shihai/shell/web/index.html'
let t = fs.readFileSync(p, 'utf8')

// ① onchange 改为 handleCollabModel + 加 data-role
const old = 'onchange="collabChannelChange(this)" data-collab-channel='
const neu = 'onchange="handleCollabModel(this)" data-role='
// 不对——data-role 应该是角色名，data-collab-channel 是通道名。需要两个属性。
// 实际上 onchange 只需要调 handleCollabModel，data-role 传角色名
const old2 = 'onchange="collabChannelChange(this)"'
if (t.includes(old2)) {
  t = t.replace(old2, 'onchange="handleCollabModel(this)"')
  n += 1; console.log('✓ onchange → handleCollabModel')
}
// data-collab-channel → data-role（传角色名）
const old3 = 'data-collab-channel='
if (t.includes(old3)) {
  // 找到这一行的完整属性，改为 data-role
  // 但 data-collab-channel 的值是 agent?.model 不是角色名——需要改
  // 实际上 data-collab-channel 在 select 上，值是 model——不对，它应该存角色名
  // 最简：在 select 上加 data-role 属性
  const selTag = t.match(/<select[^>]*collab-model-sel[^>]*>/)
  if (selMatch = selTag) {
    const tag = selTag[0]
    if (!tag.includes('data-role')) {
      // 在 select 标签里加 data-role
      const newTag = tag.replace('data-collab-channel=', 'data-role="' + "'+esc(role)+'" + '" data-collab-channel=')
      t = t.replace(tag, newTag)
      n += 1; console.log('✓ data-role added')
    }
  }
}
fs.writeFileSync(p, t)
console.log('edits: ' + n)
