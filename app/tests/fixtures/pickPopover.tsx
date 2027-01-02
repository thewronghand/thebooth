import { createRoot } from 'react-dom/client'
import '@thewrong/ui/styles.css'
import '@/styles.css'
import { EditorScreen } from '@/features/editor/EditorScreen'
import type { Api, Song } from '@/lib/api'
import { exportDefaults, songOf, songSource, timingBlock } from '../fixtures'

const block = timingBlock({ index: 0, key: 'a', text: '가나', show: 1, hide: 3, chars: [{ text: '가', start: 1.5, end: 2 }, { text: '나', start: 2, end: 2.5 }] })
const wave = { duration: 10, points: 2, values: [[-0.5, 0.5], [-0.2, 0.2]] }
const saves: unknown[] = []
const remakes: unknown[] = []
const noteless = window.location.search === '?noteless'
let song: Song = songOf({
  title: '시험곡', has_lyrics: true, note_count: noteless ? 0 : 2, source: songSource({ video: false }), status: { separation: 'ready', notes: 'ready', alignment: 'ready' },
  background: { filename: 'background.png', original_name: '사진.png' }, export_defaults: exportDefaults({ ...(noteless && { layout: 'strip' as const }), background: 'image', box: true, square_view: 'off', wide_view: 'bars' })
})
const api = {
  getEditorTiming: async () => ({ blocks: [block] }), getWaveform: async () => wave, getNotes: async () => ({ notes: [] }),
  getWaveformRange: async (_id: string, start: number, end: number, points: number) => ({ ...wave, start, end, points, values: Array.from({ length: points }, () => [-0.2, 0.2]) }),
  updateSong: async (_id: string, patch: { export_defaults?: object }) => { saves.push(patch); song = { ...song, export_defaults: { ...song.export_defaults, ...patch.export_defaults } as Song['export_defaults'] }; return song },
  previewSubtitles: async () => ({ ass: '', overflow: 0, areas: { lyrics: [50, 72, 1230, 589], pictures: [[0, 0, 1280, 720]] } }),
  getVisualizerScene: async () => { if ('sceneFails' in window) throw new Error('자료 없음'); return { notes: [[1, 2, 60]], levels: [], level_rate: 10, shade: [[0, 'dark']], boxes: { square: [40, 448, 300, 708], wide: [40, 598, 1240, 708] } } },
  getFonts: async () => ({ default_font: 'test', fonts: [] }), getFont: async () => { throw new Error('글꼴 없음') },
  previewBackgroundUrl: () => 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', previewVideoUrl: () => '', audioUrl: () => '', mixerTrack: async () => { throw new Error('소리 없음') }, previewPeak: async () => ({ reduction_db: 0 })
} as unknown as Api
Object.defineProperty(window, 'thebooth', { value: {} })
Object.assign(window, { jassubMock: { fail: false, canvases: [], destroyed: 0 } })
const root = createRoot(document.getElementById('root')!)
const render = (): void => root.render(<EditorScreen api={api} song={song} visible busy={false} initialIndex={0} reloadKey={null} jobProgress={null} onBack={() => {}} onSaved={(saved) => { song = saved; render() }} onChanged={() => {}} onMake={async () => true} onOpenMake={(target) => { remakes.push(target) }} onOpenExport={() => {}} />)
render()

const popover = () => document.querySelector<HTMLElement>('[role="group"][aria-label$="비주얼라이저 목록"]')
const inspector = () => document.querySelector<HTMLElement>('[aria-label="편집기 설정"]')
const rectOf = (element: HTMLElement | null | undefined) => {
  if (!element) return null
  const { left, top, right, bottom, width, height } = element.getBoundingClientRect()
  return { left, top, right, bottom, width, height }
}
const visible = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter((item) => item.getClientRects().length > 0)
const named = (name: string) => visible('button, [role="tab"]').find((item) => item.getAttribute('aria-label')?.startsWith(name) || item.textContent?.trim() === name)
const nameOf = (element: Element | null | undefined) => element instanceof HTMLInputElement ? element.getAttribute('aria-label') ?? element.value : element?.closest('button')?.getAttribute('aria-label') ?? element?.closest('button')?.textContent?.trim() ?? null
Object.assign(window, {
  pickReady: async () => {
    for (let attempt = 0; attempt < 300; attempt += 1) {
      if (named('다시 만들기') && document.querySelector('button[aria-label^="1번째 블록"]')) return
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    throw new Error('편집기가 열리지 않았습니다.')
  },
  pickAt: (x: number, y: number) => {
    const stage = document.querySelector<HTMLElement>('[data-testid="editor-monitor-stage"]')!.getBoundingClientRect()
    const point = { x: stage.left + stage.width * x / 1280, y: stage.top + stage.height * y / 720 }
    return { point, name: nameOf(document.elementFromPoint(point.x, point.y)) }
  },
  pickPoint: (name: string, block: ScrollLogicalPosition | null) => {
    const found = named(name)
    if (!found) throw new Error(`버튼이 없습니다: ${name}`)
    if (block) found.scrollIntoView({ block })
    const center = () => { const rect = found.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } }
    const footer = named('되돌리기')?.closest<HTMLElement>('.sticky')
    if (footer && footer.getBoundingClientRect().top < found.getBoundingClientRect().bottom && !footer.contains(found)) found.closest('[role="tabpanel"]')?.scrollBy(0, footer.offsetHeight)
    return center()
  },
  remakeState: () => ({
    items: [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((item) => item.innerText.split('\n').map((line) => line.trim()).filter(Boolean)),
    active: document.activeElement?.closest<HTMLElement>('[role="menuitem"], button')?.innerText.split('\n')[0].trim() ?? null, remakes: [...remakes]
  }),
  pickFocus: (name: string) => named(name)!.focus(),
  pickTitle: () => {
    const rect = popover()!.querySelector('h3')!.getBoundingClientRect()
    return { x: rect.left + 5, y: rect.top + rect.height / 2 }
  },
  pickState: () => {
    const picked = document.querySelector<HTMLElement>('[data-picked]')
    const list = popover()
    const views = list?.querySelector('[data-views]')
    return {
      tab: document.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? null, picked: picked?.querySelector('legend')?.textContent ?? null, marks: document.querySelectorAll('[data-picked]').length,
      section: rectOf(picked), panel: rectOf(visible('[role="tabpanel"]')[0]), inspector: rectOf(inspector()), drawer: inspector()?.getAttribute('role') === 'dialog',
      popover: rectOf(list?.closest<HTMLElement>('[data-ui="popover"]') ?? list), scrolls: views ? views.scrollHeight > views.clientHeight : false, scrollTop: views?.scrollTop ?? null,
      focused: nameOf(document.activeElement), inside: Boolean(list?.contains(document.activeElement)), playing: Boolean(named('일시 정지')), saves: [...saves], viewport: { width: window.innerWidth, height: window.innerHeight }
    }
  }
})
