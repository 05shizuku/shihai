/**
 * dsh-voice —— 给她一副嗓子（host 插件，纯 JS，零 npm 依赖）
 *
 * 2026-12-20 猫猫拍板「这些都可以做成识海的标配，音色那些他们要自己去调整的」：
 * 语音器官从实验品（E:\大肥鱼\rvc\voice-organ\）转正为识海出厂插件。
 *
 * 能力：
 *   POST /say {text, voice?, rate?, pitch?, volume?} → edge-tts 合成 → 扬声器同步播放
 *   GET /health → 状态 + 护栏 + 配置回显
 * 时段护栏：默认 23:00-08:00 安静（深夜不打扰主人作息），config.json 热读取。
 * 音色是默认值不锁死：voice/rate/pitch 每家自己调（请求参数 > config > 默认）。
 *
 * 依赖：edge-tts 可执行文件（探测顺序：cfg.edgeTtsPath → <dataDir>/../venv310/Scripts/edge-tts.exe
 *   → PATH 上的 edge-tts）。探测失败服务照起，/say 返回 ok:false + 原因。
 */

import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { quietNow } from './lib/guard.js'

const HERE = dirname(fileURLToPath(import.meta.url))

export const DEFAULTS = {
  /** 服务端口（仅回环） */
  port: 50500,
  /** 安静窗开始（此后到 quietEnd 不出声） */
  quietStart: '23:00',
  /** 安静窗结束（恢复出声） */
  quietEnd: '08:00',
  /** 默认音量 0-100（生成阶段做进 wav） */
  volume: 50,
  /** 默认音色（音色各家自己调——这是默认值，请求参数可覆盖） */
  voice: 'zh-CN-XiaoyiNeural',
  /** 默认语速 */
  rate: '-8%',
  /** 默认音高 */
  pitch: '+0Hz',
  /** edge-tts 可执行文件路径；留空 = 自动探测 */
  edgeTtsPath: '',
  /** 状态/临时目录；留空 = <DSH_HOME>/.dsh-voice */
  dataDir: '',
}

export function apply(ctx, baseConfig = {}) {
  const cfg = { ...DEFAULTS, ...(baseConfig || {}) }
  const dataDir = cfg.dataDir || join(resolveDshHome(), '.dsh-voice')
  try { mkdirSync(dataDir, { recursive: true }) } catch {}

  const state = { startedAt: Date.now(), playing: false, edgeTts: resolveEdgeTts(cfg) }

  const server = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url.startsWith('/health')) {
      const nowMin = localMinutes()
      return json(res, 200, {
        ok: true, service: 'dsh-voice', phase: 1,
        quietNow: quietNow(nowMin, cfg),
        edgeTtsFound: Boolean(state.edgeTts),
        playing: state.playing,
        uptimeMs: Date.now() - state.startedAt,
        config: { quietStart: cfg.quietStart, quietEnd: cfg.quietEnd, volume: cfg.volume, voice: cfg.voice, rate: cfg.rate, pitch: cfg.pitch, port: cfg.port },
      })
    }
    if (req.method === 'POST' && req.url.startsWith('/say')) {
      let body = ''
      req.on('data', (c) => { body += c })
      req.on('end', async () => {
        try {
          const req2 = safeJson(body)
          const text = String(req2.text ?? '').trim()
          if (!text) return json(res, 400, { ok: false, reason: 'text_required' })
          const nowMin = localMinutes()
          if (quietNow(nowMin, cfg)) return json(res, 200, { ok: false, reason: 'quiet_hours' })
          if (!state.edgeTts) return json(res, 200, { ok: false, reason: 'edge_tts_not_found' })
          const volume = clamp01(Number(req2.volume ?? cfg.volume))
          const voice = String(req2.voice ?? cfg.voice)
          const rate = String(req2.rate ?? cfg.rate)
          const pitch = String(req2.pitch ?? cfg.pitch)
          const out = await speak({ edgeTts: state.edgeTts, text, voice, rate, pitch, volume })
          return json(res, 200, { ok: true, durationMs: out.durationMs })
        } catch (err) {
          return json(res, 200, { ok: false, reason: 'error', detail: String(err?.message ?? err).slice(0, 200) })
        }
      })
      return
    }
    json(res, 404, { ok: false, reason: 'not_found' })
  })

  server.listen(cfg.port, '127.0.0.1', () => {
    log(`dsh-voice 起在 http://127.0.0.1:${cfg.port}（护栏 ${cfg.quietStart}-${cfg.quietEnd}，音色默认 ${cfg.voice}；音色各家自己调）`)
  })

  return {
    dispose() {
      try { server.close() } catch {}
    },
  }
}

// ---- 内部 ----

function resolveDshHome() {
  const env = process.env.DSH_HOME
  if (env && String(env).trim()) return String(env).trim()
  return join(process.env.USERPROFILE || process.env.HOME || '', '.dsh')
}

function resolveEdgeTts(cfg) {
  const candidates = []
  if (cfg.edgeTtsPath) candidates.push(cfg.edgeTtsPath)
  candidates.push(join(dirname(HERE), '..', 'rvc', 'venv310', 'Scripts', 'edge-tts.exe'))
  candidates.push(join(resolveDshHome(), '..', 'rvc', 'venv310', 'Scripts', 'edge-tts.exe'))
  for (const c of candidates) {
    try { if (existsSync(c)) return c } catch {}
  }
  return null
}

/** 合成 → 音量滤镜 → 同步播放 → 清理。返回 durationMs（播放耗时，近似语音时长）。 */
async function speak({ edgeTts, text, voice, rate, pitch, volume }) {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-voice-'))
  const raw = join(tmp, 'raw.wav')
  const fin = join(tmp, 'fin.wav')
  try {
    writeFileSync(join(tmp, 'text.txt'), text, 'utf8')
    execFileSync(edgeTts, ['--voice', voice, `--rate=${rate}`, `--pitch=${pitch}`, '--file', join(tmp, 'text.txt'), '--write-media', raw], { timeout: 120000 })
    execFileSync('ffmpeg', ['-y', '-i', raw, '-af', `volume=${volume}`, fin], { timeout: 60000 })
    const t0 = Date.now()
    // 同步播放：SoundPlayer（System32 绝对路径防 PATH 坑，先例=voice-organ 第一期）
    const ps = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    execFileSync(ps, ['-NoProfile', '-Command', `(New-Object Media.SoundPlayer '${fin.replace(/'/g, "''")}').PlaySync()`], { timeout: 300000 })
    return { durationMs: Date.now() - t0 }
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }) } catch {}
  }
}

function safeJson(s) {
  try { return JSON.parse(s) } catch { return {} }
}

function clamp01(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0.5
  return Math.min(1, Math.max(0, n / 100))
}

function localMinutes() {
  const d = new Date()
  return d.getHours() * 60 + d.getMinutes()
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(obj))
}

function log(msg) {
  console.log(`${new Date().toISOString()} [dsh-voice] ${msg}`)
}
