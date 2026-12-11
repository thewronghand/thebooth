import { createRoot } from 'react-dom/client'
import { Monitor } from '@/features/editor/Monitor'
import { SubtitleFontCache } from '@/features/editor/subtitleRenderer'
import type { Api, Song } from '@/lib/api'

const state = { fail: true, canvases: [] as HTMLCanvasElement[], destroyed: 0 }
Object.assign(window, { jassubMock: state })
const audio = { current: document.createElement('audio') }
const fontCache = new SubtitleFontCache()
const makeApi = () => ({ getFonts: async () => ({ default_font: 'test', fonts: [] }), previewSubtitles: async () => ({ ass: 'synthetic', overflow: 0 }), previewVideoUrl: () => '', previewBackgroundUrl: () => '' }) as unknown as Api
const api1 = makeApi(); const api2 = makeApi()
const song = { id: 'synthetic', has_lyrics: true, source: { video: false }, status: { alignment: 'ready' }, preview_video: null } as unknown as Song
const settings = { background: 'solid' as const, resolution: '1280x720' as const, box: false, boxOpacity: 60, boxTone: 'dark' as const }
const rootNode = document.querySelector('#root')
if (!rootNode) throw new Error('test root missing')
const root = createRoot(rootNode)
let errors = 0
window.addEventListener('error', () => { errors += 1 })
const render = (api: Api, aligned: boolean) => root.render(<Monitor api={api} song={{ ...song, status: { ...song.status, alignment: aligned ? 'ready' : 'stale' } }} settings={settings} draft={[]} semitones={0} audio={audio} playing={false} position={0} reloadKey={null} proxyFailed={false} fontCache={fontCache} />)
const waitFor = async (predicate: () => boolean) => {
  for (let i = 0; i < 250; i += 1) { if (predicate()) return; await new Promise((resolve) => setTimeout(resolve, 20)) }
  throw new Error(`canvas fixture timed out: ${JSON.stringify({ created: state.canvases.length, destroyed: state.destroyed, connected: state.canvases.map((item) => item.isConnected), text: rootNode!.textContent })}`)
}
Object.assign(window, { runCanvasLifecycle: async () => {
  render(api1, true)
  await waitFor(() => state.destroyed === 1)
  render(api1, false)
  await waitFor(() => !document.querySelector('[data-testid="editor-monitor-subtitles"]') && !rootNode!.textContent?.includes('자막 미리보기를 표시하지 못했습니다.'))
  const afterFailure = Boolean(document.querySelector('[data-testid="editor-monitor-stage"]'))
  state.fail = false
  render(api1, true)
  await waitFor(() => state.canvases.length === 2 && state.canvases[1].isConnected)
  const first = state.canvases[1]
  render(api2, true)
  await waitFor(() => state.canvases.length === 3 && state.canvases[2].isConnected)
  const replaced = first !== state.canvases[2] && !first.isConnected
  render(api2, false)
  await waitFor(() => !document.querySelector('[data-testid="editor-monitor-subtitles"]'))
  const afterUnmount = Boolean(document.querySelector('[data-testid="editor-monitor-stage"]'))
  root.unmount()
  return { afterFailure, replaced, afterUnmount, errors, created: state.canvases.length, destroyed: state.destroyed }
} })
