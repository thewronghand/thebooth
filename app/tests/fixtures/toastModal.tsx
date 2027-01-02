import { Button, ko, LocaleProvider, Modal, ToastProvider } from '@thewrong/ui'
import { createRoot } from 'react-dom/client'
import '@thewrong/ui/styles.css'
import '@/styles.css'
import '@/themes.css'
import { showNotice } from '@/components/notice'
import { showOwnedToast } from '@/components/ownedToast'
import { warnCloseWhileRunning } from '@/components/runningCloseToast'
import { EditorScreen } from '@/features/editor/EditorScreen'
import { MakeModal } from '@/features/editor/MakeModal'
import { GPU_FAILED } from '@/features/gpu/gpuFailureText'
import type { Api } from '@/lib/api'
import { modelOf, songOf, songSource, timingBlock } from '../fixtures'

const block = timingBlock({ index: 0, key: 'a', text: '가나', show: 1, hide: 3, chars: [{ text: '가', start: 1.5, end: 2 }, { text: '나', start: 2, end: 2.5 }] })
const song = songOf({ title: '시험곡', has_lyrics: true, source: songSource({ video: false }), status: { separation: 'ready', notes: 'ready', alignment: 'ready' } })
const text = Array.from({ length: 40 }, (_, index) => `시험 가사 ${index + 1}번째 줄`).join('\n')
const wave = (start: number, end: number, points: number) => ({ duration: 10, start, end, points, values: Array.from({ length: points }, () => [-0.2, 0.2]) })
const api = {
  listTastes: async () => ({ items: [], mr_method: 'stems' }),
  getEditorTiming: async () => ({ blocks: [block] }), getNotes: async () => ({ notes: [] }), getWaveform: async () => wave(0, 10, 2),
  getWaveformRange: async (_id: string, start: number, end: number, points: number) => wave(start, end, points),
  getLyricsEditor: async () => ({ text, language: 'ko', ruby: false, format: 'lines', blocks: [] }),
  parseLyrics: async () => ({ blocks: [], format: 'lines', ruby: false, removed_sections: 0, removed_notes: 0 }),
  previewSubtitles: async () => ({ ass: '', overflow: 0, areas: { lyrics: [0, 0, 0, 0], pictures: [] } }),
  getVisualizerScene: async () => ({ notes: [], levels: [], level_rate: 10, shade: [], boxes: {} }),
  getFonts: async () => ({ default_font: 'test', fonts: [] }), getFont: async () => { throw new Error('글꼴 없음') },
  previewBackgroundUrl: () => '', previewVideoUrl: () => '', audioUrl: () => '', mixerTrack: async () => { throw new Error('소리 없음') }, previewPeak: async () => ({ reduction_db: 0 })
} as unknown as Api
Object.defineProperty(window, 'thebooth', { value: {} })
Object.assign(window, { jassubMock: { fail: false, canvases: [], destroyed: 0 } })

const models = [modelOf({ id: 'htdemucs', arch: 'htdemucs', purpose: 'vocal-separation', installed: true, supported: true }), modelOf({ id: 'whisper-large-v3', arch: 'whisper', purpose: 'alignment', installed: true, supported: true })]
type Shown = 'none' | 'make' | 'short'
const root = createRoot(document.getElementById('root')!)
const render = (shown: Shown): void => root.render(<LocaleProvider messages={ko}><ToastProvider>
  <EditorScreen api={api} song={song} visible busy={false} initialIndex={0} reloadKey={null} jobProgress={null} onBack={() => {}} onSaved={() => {}} onChanged={() => {}} onMake={async () => true} onOpenMake={() => {}} onOpenExport={() => {}} />
  {shown === 'make' && <MakeModal api={api} song={song} models={models} modelPull={{ jobs: {}, onJob: () => {}, onForget: () => {}, refresh: async () => 'ok' as const }} visible first remake="sound" onProcess={async () => true} pending={false} error={null} snapshot={null} job={{ snapshot: null, error: null, lastSequence: 0 }} onSaved={() => {}} onUpdate={async () => song} onMake={async () => true} onCancel={() => {}} onClose={() => {}} onPrepare={() => {}} onFinished={() => {}} />}
  <Modal open={shown === 'short'} onClose={() => {}} title="짧은 창" widthPx={420} footer={<div className="flex justify-end px-5 py-4"><Button onClick={() => {}}>완료</Button></div>}><p className="px-5 pb-5">내용</p></Modal>
</ToastProvider></LocaleProvider>)
render('none')

const toasts = {
  gpu: () => { showOwnedToast({ tone: 'danger', message: GPU_FAILED, backdrop: false, actions: [{ label: '자세히 보기', appearance: 'filled', variant: 'secondary', onClick: () => {} }] }) },
  long: () => showNotice('프로젝트를 저장하지 못했습니다. 폴더가 있는 디스크가 연결되어 있는지 확인한 뒤 다시 시도해 주세요. '.repeat(3).trim(), 'danger'),
  asking: () => { warnCloseWhileRunning({ label: '만들기', onClose: () => {}, onCancelJob: () => {} }) }
}
const rectOf = (element: Element | null) => {
  if (!element) return null
  const { left, top, right, bottom, height } = element.getBoundingClientRect()
  return { left, top, right, bottom, height }
}
const nameOf = (button: Element) => button.getAttribute('aria-label') ?? button.textContent?.trim() ?? ''
function buttonsIn(selector: string) {
  const shown = [...document.querySelectorAll<HTMLElement>(`${selector} button`)].filter((item) => !(item as HTMLButtonElement).disabled && item.checkVisibility({ visibilityProperty: true }))
  return shown.map((button) => {
    const { left, top, width, height } = button.getBoundingClientRect()
    return { name: nameOf(button), reachable: button.contains(document.elementFromPoint(left + width / 2, top + height / 2)) }
  })
}
Object.assign(window, {
  toastRender: render,
  toastShow: (name: keyof typeof toasts) => toasts[name](),
  toastPress: (name: string) => { const found = [...document.querySelectorAll<HTMLElement>('button')].filter((item) => nameOf(item) === name && item.checkVisibility({ visibilityProperty: true })).at(-1); if (!found) throw new Error(`버튼이 없습니다: ${name}`); found.click() },
  toastState: () => ({
    toast: rectOf(document.querySelector('[data-ui="action-toast"]')), modal: rectOf(document.querySelector('[data-ui="modal"]')),
    frame: [...buttonsIn('[data-ui="modal"] > [data-ui="modal-footer"]'), ...buttonsIn('[data-ui="modal"] > :first-child')], actions: buttonsIn('[data-ui="action-toast"]')
  })
})
