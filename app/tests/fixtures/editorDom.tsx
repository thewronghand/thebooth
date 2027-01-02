import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@thewrong/ui/styles.css'
import '@/styles.css'
import { TruncatedText } from '@thewrong/ui'
import { EditorScreen } from '@/features/editor/EditorScreen'
import { SongJobProgress } from '@/features/songs/SongJobProgress'
import type { Api, JobSnapshot, Song, TimingBlock, TimingUpdate } from '@/lib/api'
import { snapshot, songOf, songSource, timingBlock } from '../fixtures'

let song: Song = songOf({ id: 'test', title: '긴 제목으로 상단 바가 접히는 편집기 시험곡', unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null, background: null, source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'test', size: 1 }), make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null })
const initial: TimingBlock = timingBlock({ index: 0, key: 'a', occurrence: 0, text: '가나', show: 1, hide: 3, modified: false, chars: [{ text: '가', start: 1.5, end: 2 }, { text: '나', start: 2, end: 2.5 }] })
let updates: TimingUpdate[] = []
const originalSong = song
const savedTitles: unknown[] = []
let titleFails = false
const wave = { duration: 10, points: 2, values: [[-0.5, 0.5], [-0.2, 0.2]] }
function silentWav(): ArrayBuffer {
  const samples = 44100
  const bytes = new ArrayBuffer(44 + samples * 2)
  const view = new DataView(bytes)
  const text = (offset: number, value: string) => [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)))
  text(0, 'RIFF'); view.setUint32(4, 36 + samples * 2, true); text(8, 'WAVE'); text(12, 'fmt ')
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, 44100, true); view.setUint32(28, 88200, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  text(36, 'data'); view.setUint32(40, samples * 2, true)
  return bytes
}
const api = {
  getEditorTiming: async () => ({ blocks: [initial] }), getWaveform: async () => wave,
  getNotes: async () => ({ notes: [] }), getWaveformRange: async (_id: string, start: number, end: number, points: number) => ({ ...wave, start, end, points, values: Array.from({ length: points }, () => [-0.2, 0.2]) }),
  saveTimingBlocks: async (_id: string, body: TimingUpdate[]) => {
    updates = body
    return { blocks: [{ ...initial, show: 1.05, hide: 3.05, modified: true, chars: initial.chars.map((char) => ({ ...char, start: char.start + 0.05, end: char.end + 0.05 })) }], problems: [{ index: 0, level: 'warning', code: 'hide_shortened', message: '1번째 블록이 일찍 사라집니다.', seconds: 0.1 }] }
  },
  updateSong: async (_id: string, patch: Partial<Song>) => { savedTitles.push(patch.title); if (titleFails) throw new Error('저장 실패'); return { ...song, ...patch } },
  getLyricsEditor: async () => ({ text: '가나', language: 'ko', ruby: false, format: 'lines', blocks: [{ ruby: [] }] }),
  parseLyrics: async () => ({ blocks: [{ number: 1, original: '가나', pronunciation: '', translation: null, ruby: [], syllables: 0, pronunciation_syllables: 0, error: null }], format: 'lines', ruby: false, removed_sections: 0, removed_notes: 0 }),
  audioUrl: () => '', mixerTrack: async () => ({ data: silentWav(), gain: 1 }),
  previewPeak: async () => ({ reduction_db: 0 })
} as unknown as Api
Object.defineProperty(window, 'thebooth', { value: { showAlignmentLog: async () => {} } })
let captures = 0
let pointerTarget = ''
let captured: { element: Element; pointerId: number } | null = null
document.addEventListener('pointerdown', (event) => { pointerTarget = (event.target as HTMLElement).getAttribute('aria-label') ?? '' }, true)
const originalCapture = Element.prototype.setPointerCapture
Element.prototype.setPointerCapture = function (pointerId: number) { captures += 1; captured = { element: this, pointerId }; originalCapture.call(this, pointerId) }
const root = document.getElementById('root')
if (!root) throw new Error('테스트 루트가 없습니다.')
const renderer = createRoot(root)
let jobError: string | null = null
let job: JobSnapshot | null = null
const runningExport: JobSnapshot = snapshot({ id: 'job', kind: 'export', created_at: '2026-12-11T00:00:00Z', status: 'running', stage: 'render', progress: 0.45, message: null, result: null, error: null, cancel_requested: false, partial: null })
const renderEditor = (): void => renderer.render(<StrictMode><EditorScreen api={api} song={song} visible busy={false} initialIndex={0} reloadKey={null} jobProgress={job && <SongJobProgress state={{ snapshot: job, lastSequence: 0, error: null }} fallback={null} compact onCancel={() => {}} />} jobError={jobError} onBack={() => {}} onSaved={(saved) => { song = saved; renderEditor() }} onChanged={() => {}} onMake={async () => true} onOpenMake={() => {}} onOpenExport={() => {}} /></StrictMode>)
renderEditor()

const waitFor = async (predicate: () => boolean): Promise<void> => {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`화면이 준비되지 않았습니다(창 ${window.innerWidth}×${window.innerHeight}): ${predicate.toString()}`)
}
function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => (item.textContent?.trim() === label || item.getAttribute('aria-label') === label) && item.getClientRects().length > 0)
  if (!found) throw new Error(`버튼이 없습니다: ${label}`)
  return found
}
const startInput = () => [...document.querySelectorAll('label')].find((item) => item.textContent === '줄 시작(첫 글자)')?.control as HTMLInputElement | null | undefined
function canSave(): boolean {
  const save = document.querySelector<HTMLButtonElement>('button[aria-label="저장"]')
  return Boolean(save && !save.disabled)
}
function blockButton(): HTMLButtonElement {
  const found = document.querySelector<HTMLButtonElement>('button[aria-label^="1번째 블록 가나 0:"]')
  if (!found) throw new Error('블록이 없습니다.')
  return found
}
const section = () => {
  const element = document.querySelector<HTMLElement>('[aria-label="타임라인"]')
  if (!element) throw new Error('타임라인이 없습니다.')
  return element.getBoundingClientRect()
}
const bounds = (element: HTMLElement) => {
  const rect = element.getBoundingClientRect()
  return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height }
}
const center = (element: HTMLElement) => {
  const rect = element.getBoundingClientRect()
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
}
const LONG_PATH = '/Users/me/projects/a-very-long-folder-name-without-any-spaces-at-all/another-long-folder-name/곡.booth'
const truncatedHost = document.createElement('div')
const truncatedRoot = createRoot(truncatedHost)
document.body.append(truncatedHost)
const layout = () => {
  const monitor = document.querySelector<HTMLElement>('[data-testid="editor-monitor-stage"]')
  const controls = document.querySelector<HTMLElement>('[aria-label="재생 컨트롤"]')
  const mixer = document.querySelector<HTMLElement>('[aria-label="믹서"]')
  const header = document.querySelector<HTMLElement>('header')
  const timeline = document.querySelector<HTMLElement>('[aria-label="타임라인"]')
  const minimap = document.querySelector<HTMLElement>('[aria-label="곡 전체 미니맵"]')
  const detail = document.querySelector<HTMLElement>('[aria-label="상세 타임라인"]')
  if (!header || !controls || !mixer || !timeline || !minimap || !detail) throw new Error('화면 영역이 없습니다.')
  return { monitor: monitor ? bounds(monitor) : null, header: bounds(header), controls: bounds(controls), mixer: bounds(mixer), mixerOverflow: mixer.scrollWidth > mixer.clientWidth, timeline: bounds(timeline), minimap: bounds(minimap), detail: bounds(detail) }
}

Object.assign(window, { editorPanelCrash: async () => {
  await waitFor(() => window.innerHeight === 760)
  await waitFor(() => Boolean(document.querySelector('[aria-label="인스펙터"], [role="tab"]')) && Boolean(document.querySelector('button[aria-label^="1번째 블록 가나"]')))
  const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((item) => item.firstElementChild?.textContent ?? '')
  const healthy = song
  const label = () => blockButton().getAttribute('aria-label')
  const original = label()
  blockButton().focus()
  blockButton().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  await waitFor(() => label() !== original && canSave())
  song = { ...healthy, background: Object.defineProperty({}, 'original_name', { get: () => { throw new Error('시험') } }) } as unknown as Song
  renderEditor()
  await waitFor(() => alerts().length > 0)
  const crashed = { alerts: alerts(), timeline: Boolean(document.querySelector('[aria-label="타임라인"]')), dirty: canSave() }
  button('실행 취소').click()
  await waitFor(() => label() === original)
  song = healthy
  renderEditor()
  const retry = [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === '다시 시도')
  retry!.click()
  await waitFor(() => alerts().length === 0)
  return { crashed, recovered: document.querySelector('[aria-label="미리보기 배경"]') !== null }
}, editorReady: async () => {
  await waitFor(() => Boolean(document.querySelector('button[aria-label^="1번째 블록 가나 0:"]')))
}, editorProbe: async (height: number) => {
  await waitFor(() => window.innerHeight === height)
  await new Promise((resolve) => setTimeout(resolve, 70))
  return Boolean(document.querySelector('[data-testid="editor-monitor-stage"]') && startInput())
}, editorFlips: async (height: number) => {
  await waitFor(() => window.innerHeight === height)
  const open = () => Boolean(document.querySelector('[data-testid="editor-monitor-stage"]'))
  await new Promise((resolve) => setTimeout(resolve, 120))
  let last = open()
  let flips = 0
  const until = performance.now() + 250
  while (performance.now() < until) {
    await new Promise((resolve) => requestAnimationFrame(resolve))
    if (open() !== last) { flips += 1; last = !last }
  }
  return flips
}, editorMixerGrow: async (height: number) => {
  await waitFor(() => window.innerHeight === height)
  const open = () => Boolean(document.querySelector('[data-testid="editor-monitor-stage"]'))
  const settle = () => new Promise((resolve) => setTimeout(resolve, 150))
  await settle()
  const before = open()
  const status = document.querySelector('[aria-label="믹서"] [role=status]')!
  const shown = document.createElement('span')
  shown.textContent = '내보내면 전체 −2.5 dB'
  status.append(shown)
  const wrapsOnlyBesideInspector = status.getBoundingClientRect().right - shown.getBoundingClientRect().right + 100
  const extra = document.createElement('div')
  extra.style.width = `${wrapsOnlyBesideInspector}px`; extra.style.height = '16px'
  status.append(extra)
  await settle()
  const grown = open()
  extra.remove(); shown.remove()
  await settle()
  return [before, grown, open()]
}, editorStability: async () => {
  const input = startInput()
  const header = document.querySelector<HTMLElement>('header')
  if (!input || !header) throw new Error('인스펙터 입력이 없습니다.')
  input.focus()
  const before = { focused: document.activeElement === input, headerHeight: header.getBoundingClientRect().height }
  jobError = '저장 후 표시되는 긴 오류 안내가 있습니다. '.repeat(5)
  renderEditor()
  await waitFor(() => document.querySelector('header')?.textContent?.includes('저장 후 표시되는 긴 오류 안내') === true)
  await new Promise((resolve) => setTimeout(resolve, 120))
  const after = { focused: document.activeElement === input, connected: input.isConnected, monitor: Boolean(document.querySelector('[data-testid="editor-monitor-stage"]')), drawer: Boolean(document.querySelector('[role="dialog"][aria-label="편집기 설정"]')), headerHeight: header.getBoundingClientRect().height }
  jobError = null
  renderEditor()
  await waitFor(() => document.querySelector('header')?.textContent?.includes('저장 후 표시되는 긴 오류 안내') === false)
  return { before, after }
}, editorWide: async () => {
  await waitFor(() => window.innerHeight === 760)
  await new Promise((resolve) => setTimeout(resolve, 100))
  await waitFor(() => Boolean(document.querySelector('button[aria-label^="1번째 블록 가나 0:"]')))
  await waitFor(() => [...document.querySelectorAll('canvas')].some((canvas) => canvas.width > 300))
  const timeline = section()
  const inspector = document.querySelector<HTMLElement>('[aria-label="편집기 설정"]')
  if (!inspector) throw new Error('인스펙터가 없습니다.')
  const inspectorWidth = inspector.getBoundingClientRect().width
  blockButton().focus()
  blockButton().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  await waitFor(canSave)
  button('저장').click()
  await waitFor(() => updates.length > 0 && document.body.textContent?.includes('1번째 블록이 일찍 사라집니다.') === true)
  const wideLayout = layout()
  return { width: window.innerWidth, timelineWidth: timeline.width, timelineBottom: timeline.bottom, canvasCount: document.querySelectorAll('canvas').length, inspectorWidth, layout: wideLayout, update: updates[0] }
}, editorTitleState: () => {
  const title = document.querySelector<HTMLElement>('header button[aria-label^="곡 제목:"], header input[aria-label="곡 제목"]')!
  const active = document.activeElement
  return { point: center(title), editing: title instanceof HTMLInputElement, focused: active === title, tooltip: document.querySelector('[role="tooltip"]')?.textContent ?? null, shown: title.textContent, savedTitles: [...savedTitles] }
}, editorFailTitle: (fails: boolean) => { titleFails = fails }, editorRestoreTitle: () => { song = originalSong; renderEditor() }, editorSeparator: (label: string) => {
  const separator = document.querySelector<HTMLElement>(`[role="separator"][aria-label="${label}"]`)!
  const tooltip = document.querySelector<HTMLElement>('[role="tooltip"]')
  return { point: center(separator), separator: bounds(separator), frame: bounds(separator.parentElement!.parentElement!), tooltip: tooltip ? { ...bounds(tooltip), text: tooltip.textContent } : null }
}, editorTruncated: async (width: number) => {
  truncatedHost.style.cssText = `position:fixed;left:40px;top:300px;z-index:100;display:flex;width:${width}px;background:white`
  truncatedRoot.render(<><TruncatedText role="status" className="flex-1 text-right">{LONG_PATH}</TruncatedText><span data-neighbor style={{ flexShrink: 0, width: 40 }}>옆</span></>)
  await waitFor(() => truncatedHost.querySelector('[data-neighbor]') !== null)
  await new Promise((resolve) => setTimeout(resolve, 50))
  const status = truncatedHost.querySelector<HTMLElement>('[role="status"]')!
  const text = [...status.querySelectorAll<HTMLElement>('span')].find((item) => item.children.length === 0)!
  return { point: center(text), host: bounds(truncatedHost), status: bounds(status), text: bounds(text), neighbor: bounds(truncatedHost.querySelector<HTMLElement>('[data-neighbor]')!), clipped: text.scrollWidth > text.clientWidth }
}, editorModePoint: (name: string) => {
  const label = [...document.querySelectorAll<HTMLElement>('[aria-label="화면 전환"] label')].find((item) => item.textContent === name && item.getClientRects().length > 0)
  if (!label) throw new Error(`화면 전환 버튼이 없습니다: ${name}`)
  return center(label)
}, editorMode: async (practicing: boolean) => {
  await waitFor(() => Boolean(document.querySelector('section[aria-label="연습"]')) === practicing)
  await new Promise((resolve) => setTimeout(resolve, 100))
  return { practicing: Boolean(document.querySelector('section[aria-label="연습"]')), focused: document.activeElement?.getAttribute('aria-label') ?? null }
}, editorMaking: (making: boolean) => {
  song = { ...song, job: making ? { id: 'make', kind: 'make' } : null } as Song
  renderEditor()
}, editorFullscreen: async (expected: boolean) => {
  await waitFor(() => Boolean(document.fullscreenElement) === expected && document.querySelector(`button[aria-label="${expected ? '전체 화면 끝내기' : '전체 화면'}"]`) !== null)
  await new Promise((resolve) => setTimeout(resolve, 100))
  const toggle = document.querySelector<HTMLElement>(`button[aria-label="${expected ? '전체 화면 끝내기' : '전체 화면'}"]`)!
  return { point: center(toggle), stage: bounds(document.querySelector<HTMLElement>('[data-testid="editor-monitor-stage"]')!), viewport: { width: window.innerWidth, height: window.innerHeight } }
}, editorTruncatedDone: () => { truncatedRoot.unmount(); truncatedHost.remove() }, editorTooltipBox: () => {
  const tooltip = document.querySelector<HTMLElement>('[role="tooltip"]')
  return tooltip && { ...bounds(tooltip), text: tooltip.textContent, overflow: tooltip.scrollWidth - tooltip.clientWidth }
}, editorLarge: async () => {
  await waitFor(() => window.innerWidth === 1600 && window.innerHeight === 1100)
  await new Promise((resolve) => setTimeout(resolve, 100))
  return layout()
}, editorCompact: async () => {
  await waitFor(() => window.innerWidth === 720 && window.innerHeight === 520)
  await new Promise((resolve) => setTimeout(resolve, 100))
  return layout()
}, editorMeasure: async (height: number) => {
  await waitFor(() => window.innerWidth === 720 && window.innerHeight === height)
  await new Promise((resolve) => setTimeout(resolve, 100))
  return { height, layout: layout() }
}, editorNarrowStart: async () => {
  await waitFor(() => window.innerWidth < 1100 && [...document.querySelectorAll('button')].some((item) => item.textContent?.trim() === '설정'))
  await waitFor(() => window.innerHeight === 528 && !document.querySelector('[data-testid="editor-monitor-stage"]'))
  await waitFor(() => ![...document.querySelectorAll('[aria-label="믹서"] output')].some((item) => item.textContent?.endsWith(' dB')))
  return { automatic: layout() }
}, editorPointerTarget: (kind: 'body' | 'start' | 'end') => {
  const target = kind === 'body' ? blockButton() : document.querySelector<HTMLButtonElement>(`button[aria-label="1번째 블록 ${kind === 'start' ? '시작' : '끝'} 늘이기"]`)
  if (!target) throw new Error('끌기 대상이 없습니다.')
  const rect = target.getBoundingClientRect()
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
}, editorPointerState: () => {
  const label = blockButton().getAttribute('aria-label') ?? ''
  const match = /(\d+):(\d+\.\d+)부터 (\d+):(\d+\.\d+)까지/.exec(label)
  if (!match) throw new Error('블록 시각을 읽지 못했습니다.')
  return { start: Number(match[1]) * 60 + Number(match[2]), end: Number(match[3]) * 60 + Number(match[4]), captures, pointerTarget, captureActive: captured?.element.hasPointerCapture(captured.pointerId), drawer: Boolean(document.querySelector('[role="dialog"][aria-label="편집기 설정"]')), dirty: canSave() }
}, editorNarrowBusy: async () => {
  const header = document.querySelector('header')!
  const syllables = document.querySelector('[aria-label="선택 블록 글자 경계"]')!
  const twoRows = header.getBoundingClientRect().height
  job = runningExport
  renderEditor()
  await waitFor(() => header.getBoundingClientRect().height > twoRows)
  const before = syllables.getBoundingClientRect().bottom
  const scroller = document.querySelector('[aria-label="타임라인"]')!.parentElement!
  scroller.scrollTop = scroller.scrollHeight
  const after = syllables.getBoundingClientRect().bottom
  job = null
  renderEditor()
  await waitFor(() => header.getBoundingClientRect().height === twoRows)
  return { before, after, monitor: Boolean(document.querySelector('[data-testid="editor-monitor-stage"]')), idleOverflow: scroller.scrollHeight - scroller.clientHeight }
}, editorNarrowFinish: async () => {
  const timeline = section()
  const syllablesBottom = document.querySelector('[aria-label="선택 블록 글자 경계"]')!.getBoundingClientRect().bottom
  button('설정').click()
  await waitFor(() => Boolean(document.querySelector('[role="dialog"][aria-label="편집기 설정"]')))
  const drawer = document.querySelector<HTMLElement>('[role="dialog"][aria-label="편집기 설정"]')
  if (!drawer) throw new Error('서랍이 없습니다.')
  const drawerHeight = drawer.getBoundingClientRect().height
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  await waitFor(() => !document.querySelector('[role="dialog"][aria-label="편집기 설정"]'))
  const returnedFocus = document.activeElement?.textContent?.trim()
  blockButton().click()
  await waitFor(() => Boolean(document.querySelector('[role="dialog"][aria-label="편집기 설정"]')))
  const tab = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((item) => item.textContent?.trim() === '가사')
  if (!tab) throw new Error('가사 탭이 없습니다.')
  tab.click()
  await waitFor(() => [...document.querySelectorAll<HTMLButtonElement>('button')].some((item) => item.textContent?.trim() === '가사 편집' && item.getClientRects().length > 0))
  button('가사 편집').click()
  await waitFor(() => [...document.querySelectorAll<HTMLButtonElement>('button')].some((item) => item.textContent?.trim() === '열기' && item.getClientRects().length > 0))
  button('열기').click()
  await waitFor(() => Boolean(document.querySelector('[role="dialog"] #lyrics-text')))
  const steps = document.querySelector<HTMLElement>('ol[aria-label="가사 편집 단계"]')?.textContent ?? ''
  const inputLabel = document.querySelector<HTMLElement>('[role="dialog"] label[for="lyrics-text"]')?.textContent ?? ''
  return { width: window.innerWidth, height: window.innerHeight, timelineWidth: timeline.width, timelineBottom: timeline.bottom, syllablesBottom, drawerHeight, returnedFocus, steps, inputLabel }
} })
