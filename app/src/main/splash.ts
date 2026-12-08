import { BrowserWindow } from 'electron'
import { centeredBounds, SPLASH_SIZE, type Rect } from './windowLayout'

const ICON = `<svg aria-hidden="true" viewBox="0 0 1024 1024"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6366f1"/><stop offset="1" stop-color="#4338ca"/></linearGradient></defs><rect x="32" y="32" width="960" height="960" rx="200" fill="url(#g)"/><g transform="translate(243.2,243.2) scale(22.4)" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19v3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><rect x="9" y="2" width="6" height="13" rx="3"/></g></svg>`

const BARS = [0.55, 0.9, 0.7, 1, 0.6, 0.8, 0.45]

export function splashHtml(version: string): string {
  const bars = BARS.map((height, index) => `<i style="height:${Math.round(height * 100)}%;animation-delay:${index * 0.12}s"></i>`).join('')
  return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>thebooth</title><style>
html,body{margin:0;height:100%;overflow:hidden}
body{font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic","Segoe UI",sans-serif;-webkit-user-select:none;user-select:none;cursor:default;-webkit-app-region:drag;color:#1e1b4b;
background:radial-gradient(circle at 88% 18%,#c7d2fe 0,rgba(199,210,254,0) 46%),radial-gradient(circle at 70% 110%,#e0e7ff 0,rgba(224,231,255,0) 50%),#fff}
main{box-sizing:border-box;height:100%;padding:40px 44px 30px;display:flex;flex-direction:column;justify-content:space-between;position:relative}
.brand{display:flex;align-items:center;gap:18px}.brand svg{width:68px;height:68px;filter:drop-shadow(0 8px 18px rgba(67,56,202,.28))}
h1{margin:0;font-size:36px;font-weight:800;letter-spacing:-.03em}.sub{margin-top:4px;font-size:13px;color:#64748b}
.eq{position:absolute;right:48px;top:46px;height:72px;display:flex;align-items:flex-end;gap:7px}
.eq i{display:block;width:9px;border-radius:5px;background:linear-gradient(#818cf8,#4338ca);transform-origin:bottom;animation:pulse 1.1s ease-in-out infinite alternate}
@keyframes pulse{from{transform:scaleY(.35)}to{transform:scaleY(1)}}
.status{display:flex;justify-content:space-between;font-size:12px;color:#475569;margin-bottom:10px}
.bar{height:3px;border-radius:2px;background:#e0e7ff;overflow:hidden}.bar i{display:block;width:32%;height:100%;border-radius:2px;background:#4f46e5;animation:slide 1.4s ease-in-out infinite}
@keyframes slide{from{transform:translateX(-100%)}to{transform:translateX(320%)}}
</style></head><body><main>
<div class="brand">${ICON}<div><h1>thebooth</h1><div class="sub">노래방 반주 만들기</div></div></div>
<div class="eq">${bars}</div>
<div><div class="status"><span>준비하는 중…</span><span>v${version}</span></div><div class="bar"><i></i></div></div>
</main></body></html>`
}

export function createSplash(version: string, workArea: Rect): BrowserWindow {
  const splash = new BrowserWindow({
    ...centeredBounds(SPLASH_SIZE, workArea),
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    show: false,
    backgroundColor: '#ffffff',
    title: 'thebooth',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, javascript: false }
  })
  splash.webContents.on('will-navigate', (event) => event.preventDefault())
  splash.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  splash.once('ready-to-show', () => { if (!splash.isDestroyed()) splash.show() })
  void splash.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(splashHtml(version))}`)
  return splash
}
