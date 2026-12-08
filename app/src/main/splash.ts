import { BrowserWindow } from 'electron'
import { centeredBounds, SPLASH_SIZE, type Rect } from './windowLayout'

const MIC = `<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19v3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><rect x="9" y="2" width="6" height="13" rx="3"/></svg>`

const WAVE = [18, 34, 52, 30, 64, 42, 24, 56, 70, 38, 22, 48, 60, 28, 16, 40, 54, 32]

const NOTES = [[8, 62, 26], [40, 48, 22], [68, 54, 18], [92, 34, 30], [128, 42, 20]]

function waveTile(): string {
  return WAVE.map((height) => `<i style="height:${height}%"></i>`).join('')
}

function notesTile(): string {
  return NOTES.map(([left, top, width]) => `<i style="left:${left}px;top:${top}%;width:${width}px"></i>`).join('')
}

export function splashHtml(version: string): string {
  return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>thebooth</title><style>
html,body{margin:0;height:100%;overflow:hidden;background:transparent}
body{font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic","Segoe UI",sans-serif;-webkit-user-select:none;user-select:none;cursor:default;-webkit-app-region:drag;color:#111827}
.card{position:absolute;left:24px;top:84px;width:470px;height:270px;box-sizing:border-box;padding:44px 40px 30px;background:#fff;border:1px solid #e5e7eb;border-radius:22px;box-shadow:0 18px 40px rgba(17,24,39,.18);display:flex;flex-direction:column;justify-content:space-between}
h1{margin:0;font-size:64px;line-height:1;font-weight:800;letter-spacing:-.045em}
.sub{margin-top:12px;font-size:14px;color:#4b5563}
.foot{font-size:11px;color:#6b7280}
.tile{position:absolute;border-radius:14px;box-shadow:0 12px 28px rgba(17,24,39,.22);overflow:hidden;box-sizing:border-box}
.mic{left:416px;top:40px;width:128px;height:128px;background:#4f46e5;transform:rotate(6deg);display:flex;align-items:center;justify-content:center}.mic svg{width:62px;height:62px}
.wave{left:470px;top:150px;width:166px;height:118px;background:#111827;transform:rotate(-4deg);display:flex;align-items:center;gap:4px;padding:0 14px}
.wave i{flex:1;border-radius:3px;background:#facc15}
.notes{left:396px;top:268px;width:176px;height:112px;background:#fef3c7;transform:rotate(3deg)}
.notes i{position:absolute;height:9px;border-radius:5px;background:#e11d48}
.notes b{position:absolute;left:0;right:0;top:50%;border-top:1px dashed #fca5a5}
.dot{position:absolute;left:560px;top:300px;width:46px;height:46px;border-radius:50%;background:#e11d48;box-shadow:0 10px 22px rgba(17,24,39,.2)}
</style></head><body>
<div class="card">
<div><h1>thebooth</h1><div class="sub">노래방 반주 만들기</div></div>
<div class="foot">준비하는 중… · v${version}</div>
</div>
<div class="tile mic">${MIC}</div>
<div class="tile wave">${waveTile()}</div>
<div class="tile notes"><b></b>${notesTile()}</div>
<div class="dot"></div>
</body></html>`
}

export function createSplash(version: string, workArea: Rect): BrowserWindow {
  const splash = new BrowserWindow({
    ...centeredBounds(SPLASH_SIZE, workArea),
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    show: false,
    title: 'thebooth',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, javascript: false }
  })
  splash.webContents.on('will-navigate', (event) => event.preventDefault())
  splash.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  splash.once('ready-to-show', () => { if (!splash.isDestroyed()) splash.show() })
  void splash.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(splashHtml(version))}`)
  return splash
}
