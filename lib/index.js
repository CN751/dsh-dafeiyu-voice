// dsh-dafeiyu-voice — 把本机大肥鱼日语语音服务接成 DSH 工具。
//
// 只做三件事：探活、合成、播放。不训练模型、不打包音频、不碰 Live2D 渲染。
// 服务端是仓库里的 voice/tts-server.py（默认 127.0.0.1:61988）。
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'

const inject = ['tools', 'systemPrompt']
const DEFAULT = {
  ttsUrl: 'http://127.0.0.1:61988',
  voice: 'ja-JP-NanamiNeural',
  play: true,
  timeoutMs: 120000,
  serviceScript: '',
  python: '',
  autoStart: false,
}
let cfg = { ...DEFAULT }
let serverChild = null

function base() {
  return String(cfg.ttsUrl || DEFAULT.ttsUrl).replace(/\/+$/, '')
}
function timeout(ms = cfg.timeoutMs) {
  return AbortSignal.timeout(Math.max(3000, Number(ms) || DEFAULT.timeoutMs))
}
function publicError(e) {
  const m = String(e?.message || e)
  if (/ECONNREFUSED|fetch failed/i.test(m)) return '语音服务没在跑（先运行 scripts/start-tts.ps1，或在设置里打开自动启动）'
  if (/timeout|ETIMEDOUT/i.test(m)) return '语音服务超时（GPT-SoVITS 可能正在加载，稍后再试）'
  return m
}
async function health() {
  try {
    const r = await fetch(base() + '/health', { signal: timeout(4000) })
    if (!r.ok) return { ok: false, status: r.status, error: `HTTP ${r.status}` }
    return { ok: true, data: await r.json() }
  } catch (e) {
    return { ok: false, error: publicError(e) }
  }
}
function outputJson() {
  return {
    schema: { type: 'object', additionalProperties: true },
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
  }
}

async function startServer() {
  if (!cfg.serviceScript) return { ok: false, error: '没有配置 serviceScript（tts-server.py 路径）' }
  const existing = await health()
  if (existing.ok) return { ok: true, already: true, ...existing.data }
  const python = cfg.python || 'python'
  let port = '61988'
  try { port = new URL(base()).port || '61988' } catch {}
  try {
    serverChild = spawn(python, [cfg.serviceScript], {
      cwd: dirname(cfg.serviceScript),
      env: { ...process.env, DAFEIYU_TTS_PORT: port },
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    })
    serverChild.unref()
  } catch (e) {
    return { ok: false, error: '拉起失败：' + publicError(e) }
  }
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1200))
    const h = await health()
    if (h.ok) return { ok: true, started: true, pid: serverChild?.pid || null, ...h.data }
  }
  return { ok: false, error: '30 秒内没等到 /health（看服务窗口的报错）' }
}

function playFile(file, ext, enabled) {
  if (enabled === false || process.platform !== 'win32') return false
  try {
    if (ext === 'wav') {
      const p = String(file).replace(/'/g, "''")
      const ps = `$p=New-Object System.Media.SoundPlayer '${p}'; $p.PlaySync()`
      spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], {
        detached: true, stdio: 'ignore', windowsHide: true,
      }).unref()
    } else {
      spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', `Start-Process '${String(file).replace(/'/g, "''")}'`], {
        detached: true, stdio: 'ignore', windowsHide: true,
      }).unref()
    }
    return true
  } catch {
    return false
  }
}

async function synthesize(text, voice, playOverride) {
  const clean = String(text || '').trim()
  if (!clean) return { ok: false, error: 'text 不能为空' }
  if (clean.length > 160) return { ok: false, error: '单句最多 160 字（tts-server.py 的限制），请拆成两句' }
  if (cfg.autoStart && cfg.serviceScript) await startServer()
  const url = new URL(base() + '/tts')
  url.searchParams.set('text', clean)
  if (voice) url.searchParams.set('voice', voice)
  let res
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      res = await fetch(url, { signal: timeout() })
    } catch (e) {
      return { ok: false, error: publicError(e) }
    }
    if (res.ok) break
    if (attempt === 0 && res.status === 503) await new Promise((r) => setTimeout(r, 1800))
  }
  if (!res.ok) {
    let detail = ''
    try { detail = (await res.text()).slice(0, 160) } catch {}
    return { ok: false, status: res.status, error: `合成失败 HTTP ${res.status}${detail ? '：' + detail : ''}` }
  }
  const type = String(res.headers.get('content-type') || '').toLowerCase()
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length < 200) return { ok: false, error: '返回音频为空' }
  const ext = type.includes('mpeg') || type.includes('mp3') ? 'mp3' : 'wav'
  const dir = join(tmpdir(), 'dsh-dafeiyu-voice')
  try { mkdirSync(dir, { recursive: true }) } catch {}
  const file = join(dir, `voice-${Date.now()}.${ext}`)
  writeFileSync(file, buf)
  let ja = ''
  const raw = res.headers.get('x-tts-text') || ''
  if (raw) { try { ja = decodeURIComponent(raw) } catch { ja = raw } }
  const played = playFile(file, ext, playOverride ?? cfg.play)
  return { ok: true, file, bytes: buf.length, ja, played }
}

function startTools(ctx) {
  ctx.tools.register(defineTool({
    name: 'voice_speak',
    description: '用本机大肥鱼日语语音服务把一句中文/日文念出来，可选直接播放。返回音频文件路径、字节数、实际日语文本。单句最多 160 字。',
    parameters: {
      text: { type: 'string', required: true, description: '要念的文本（中文会先翻成日语）' },
      voice: { type: 'string', description: '可选日语声线，如 ja-JP-NanamiNeural；默认用配置里的' },
      play: { type: 'boolean', description: '是否本机播放，默认 true' },
    },
    output: outputJson(),
    async execute(args) {
      return await synthesize(args?.text, args?.voice ? String(args.voice) : '', args?.play)
    },
    presentCall: () => ({ card: 'generic', title: '大肥鱼语音', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'voice_status',
    description: '检查本机大肥鱼语音服务是否在线，返回声线、缓存数量等。',
    parameters: {},
    output: outputJson(),
    async execute() {
      const h = await health()
      return { ok: h.ok, url: base(), ...(h.ok ? h.data : { error: h.error }) }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'voice_voices',
    description: '列出本机语音服务可用的日语声线。',
    parameters: {},
    output: outputJson(),
    async execute() {
      try {
        const r = await fetch(base() + '/voices', { signal: timeout(6000) })
        const data = await r.json().catch(() => null)
        return r.ok ? { ok: true, ...(data || {}) } : { ok: false, status: r.status }
      } catch (e) { return { ok: false, error: publicError(e) } }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'voice_server',
    description: '查看或启动本机语音服务（tts-server.py）。action=status 只探活；start 在没起时拉起并等 /health。',
    parameters: {
      action: { type: 'string', required: true, enum: ['status', 'start'], description: 'status 或 start' },
    },
    output: outputJson(),
    async execute(args) {
      if (String(args?.action) === 'start') return startServer()
      const h = await health()
      return { ok: h.ok, url: base(), ...(h.ok ? h.data : { error: h.error }) }
    },
  }))
}

function apply(ctx, config) {
  if (config && typeof config === 'object') cfg = { ...DEFAULT, ...config }
  serverChild = null
  try {
    ctx.systemPrompt?.section?.({
      name: 'tool:voice',
      order: 2460,
      text: '本机有大肥鱼日语语音服务。需要出声时调用 voice_speak（中文会翻成日语再合成）；先处理文字回复，再决定是否播放。服务没开时用 voice_status/voice_server 或让用户运行 scripts/start-tts.ps1。',
    })
  } catch {}
  startTools(ctx)
}

export { apply, inject }


