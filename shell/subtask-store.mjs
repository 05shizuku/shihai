/**
 * shell/subtask-store.mjs —— Phase 8-B/C 子任务持久化（v4.0 Phase 8）
 *
 * 职责：让真实 sub_task 的「身份 + 结果 + 状态」在进程重启后仍然存在。
 * 存储：<shellDir>/subtasks.json（原子写：tmp + rename；幂等 upsert；终态不被 running 覆盖）。
 * 原则（图纸 §3.4/§4.5）：
 *   · 结果/状态必须来自真实返回值——本模块只负责保存，不生成内容；
 *   · 重启时 running → interrupted（未续跑就如实标记中断，不伪装完成）；
 *   · 旧文件/坏文件不拖垮启动（读失败按空库起 + 日志真话）。
 */
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'

const RESULT_VERSION = 1

export function createSubtaskStore(file, log = () => {}) {
  let data = { seq: 0, tasks: {} }
  try {
    if (existsSync(file)) {
      const raw = JSON.parse(readFileSync(file, 'utf8'))
      if (raw && typeof raw === 'object') {
        data = {
          seq: Number(raw.seq) || 0,
          tasks: raw.tasks && typeof raw.tasks === 'object' ? raw.tasks : {},
        }
      }
    }
  } catch (err) {
    log(`子任务存储读失败（按空库起，真话）：${String(err?.message ?? err).slice(0, 120)}`)
  }

  const save = () => {
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(data))
    renameSync(tmp, file) // 原子替换（同卷 rename）
  }

  return {
    file,
    /** 分配稳定 ID（持久化 seq——重启不回头，旧 ID 不复用） */
    allocId() {
      data.seq += 1
      const id = `sub-${data.seq}`
      save()
      return id
    },
    /** 幂等 upsert：同 id 覆盖更新；终态（completed/failed）不被后续 running 覆盖 */
    upsert(rec) {
      if (!rec || !rec.id) return
      const cur = data.tasks[rec.id] || {}
      const terminal = cur.status === 'completed' || cur.status === 'failed'
      if (terminal && rec.status === 'running') return
      data.tasks[rec.id] = { ...cur, ...rec, resultVersion: RESULT_VERSION, updatedAt: Date.now() }
      save()
    },
    get(id) {
      return data.tasks[String(id)] || null
    },
    list() {
      return Object.values(data.tasks).sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
    },
    /** 批 UX：清理终态记录（completed/failed/interrupted 按旧→新删，留最近 keep 条；running 不动）。返回删除数。 */
    clearTerminal(keep = 50) {
      const terminal = Object.entries(data.tasks).filter(([, tk]) => tk && tk.status !== 'running').sort((a, b) => (Number(a[1].createdAt) || 0) - (Number(b[1].createdAt) || 0))
      let removed = 0
      for (const [id] of terminal) {
        if (Object.keys(data.tasks).length - removed <= keep) break
        delete data.tasks[id]
        removed += 1
      }
      if (removed) save()
      return removed
    },
    /** 8-F 启动恢复：上次在 running 的 → interrupted（不续跑不伪装） */
    recoverOnStart() {
      let n = 0
      for (const [id, tk] of Object.entries(data.tasks)) {
        if (tk && tk.status === 'running') {
          data.tasks[id] = { ...tk, status: 'interrupted', note: '进程重启——未续跑，如实标记中断', recoveredAt: Date.now() }
          n += 1
        }
      }
      if (n) save()
      return n
    },
    stats() {
      const all = Object.values(data.tasks)
      return {
        total: all.length,
        running: all.filter((t) => t.status === 'running').length,
        completed: all.filter((t) => t.status === 'completed').length,
        failed: all.filter((t) => t.status === 'failed').length,
        interrupted: all.filter((t) => t.status === 'interrupted').length,
        seq: data.seq,
      }
    },
  }
}
