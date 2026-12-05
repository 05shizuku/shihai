// 验证⑤：主动链两处状态机断点
//   5a：observer 会产出 evidenceRefs=[] 的候选（memory 节点 text 非空、id 空）→ intentStore.create 抛 →
//       管线候选循环无 per-candidate try → 整拍炸、水位冻结 → 之后每拍同位炸 = 永久卡死
//   5b：水位 = Date.now()（扫描完成时刻）而非已扫行 max(at) 的丢失窗口量化（用真实 deriveRows+append 复现）
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createObserver } from '../proactive-observer.mjs'
import { createIntentStore } from '../proactive-intent.mjs'
import { createSessions } from '../sessions.mjs'

const home = mkdtempSync(join(tmpdir(), 'shihai-audit2-'))
try {
  // ---- 5a ----
  const observer = createObserver({
    cfg: { observeWindowMinutes: 240 },
    sessions: null,
    service: { recallOpen: async () => [{ audience: '', text: '没结的事：给Y哥整理文档', id: '' }] }, // id 空！
    now: () => Date.now(),
    targetScene: 'private:10001',
    watermark: { get: () => 0 },
  })
  const scan = await observer.scan()
  const c = scan.candidates[0]
  console.log('5a candidate emitted:', Boolean(c), '; evidenceRefs =', JSON.stringify(c?.reason?.evidenceRefs))

  const store = createIntentStore({ dir: join(home, 'pro'), log: () => {}, now: () => Date.now() })
  try {
    store.create(c)
    console.log('5a create() did NOT throw —— 怀疑不成立')
  } catch (err) {
    console.log('5a create() THREW:', String(err.message).slice(0, 80))
    console.log('5a 结论：该候选会让 proactiveScanOnce 的候选循环在 intentStore.create 处抛出（server.mjs 无 per-candidate try）→ 本拍中止、水位不推进、下一拍同位再炸。')
  }

  // ---- 5b：水位丢失窗口复现 ----
  const sessions = createSessions({ shellDir: join(home, 'shell'), log: () => {}, error: () => {} })
  const sid = sessions.sidFor({ channel: 'qq', scene: 'private:10001' })
  sessions.open(sid)
  sessions.append(sid, { kind: 'user', text: '旧消息' })
  // 观察器视角：since = 上次水位
  let watermark = sessions.open(sid).rows[sessions.open(sid).rows.length - 1].at
  // —— 扫描开始：deriveRows 快照（T_read）
  const rowsAtScan = sessions.deriveRows(sid).rows
  // —— 扫描进行中：她说话了（新行落账，at 在 T_read 之后）
  sessions.append(sid, { kind: 'user', text: '扫描期间来的新消息（想被好奇捕获的那句：我想知道什么是丢失窗口）' })
  const newRow = sessions.open(sid).rows[sessions.open(sid).rows.length - 1]
  // —— 管线走到尾部：atomicWriteJson({watermark: Date.now()})（server.mjs L426 的口径）
  watermark = Date.now()
  // —— 下一拍扫描：scanSession 的过滤谓词 at <= since 跳过
  const rowsNext = sessions.deriveRows(sid).rows
  const visible = rowsNext.filter((r) => (Number(r.at) || 0) > watermark)
  console.log('5b 新行 at=', newRow.at, ' 水位(扫描完成时刻)=', watermark, ' at<=watermark(被永久跳过)=', newRow.at <= watermark)
  console.log('5b 下一拍可见行数 =', visible.length, '（含扫描期新消息?', visible.some((r) => r.text?.includes('丢失窗口')), '）——丢失窗口 = T_set − T_read（scanSession 快照 → 管线处理完候选/捕获/审计的全部耗时，含 N 次 /remember 无超时 HTTP 往返）')
} finally {
  try { rmSync(home, { recursive: true, force: true }) } catch {}
}
process.exit(0)
