import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Modal } from '@thewrong/ui'
import '@thewrong/ui/styles.css'
import '@/styles.css'
import { ProgressBar } from '@/components/ProgressBar'
import { StartScreen } from '@/features/start/StartScreen'
import { IconAction } from '@/features/songs/IconAction'
import { MakeModal } from '@/features/editor/MakeModal'
import { TastePanel } from '@/features/editor/TastePanel'
import { useJobs } from '@/hooks/useJobs'
import type { Api, RecentProject, Song, SongSummary } from '@/lib/api'
import { ModelsProvider } from '@/lib/modelsContext'
import { SidecarProvider, useSidecar } from '@/lib/sidecarContext'

const base: SongSummary = { id: 'early', title: '다', added_at: '2026-11-13T09:00:00+09:00', unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null }
const songs: SongSummary[] = [base, { ...base, id: 'old', title: '나', added_at: '2026-11-12T00:00:00Z' }, { ...base, id: 'late', title: '가 10', added_at: '2026-11-13T12:00:00.10Z' }, { ...base, id: 'later', title: '가 2', added_at: '2026-11-13T12:00:00.9Z' }, { ...base, id: 'bad', title: '라', added_at: null, unreadable: true }]
const song: Song = { ...base, id: 'later', title: '가 2', background: null, source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }, make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null }
const recent: RecentProject[] = [
  { path: '/Users/me/노래/아주 긴 이름의 프로젝트 폴더/그 아래 폴더/가 2.booth', title: '가 2', artist: '가수', opened_at: '2026-12-01T09:00:00Z', exists: true },
  { path: '/Users/me/옛 폴더/없는 곡.booth', title: '없는 곡', artist: null, opened_at: '2026-11-20T09:00:00Z', exists: false }
]
const opened: string[] = []
const removed: string[] = []
const api = { recentProjects: async () => recent, legacySongs: async () => songs, removeRecentProject: async (path: string) => { removed.push(path); return recent.filter((item) => item.path !== path) } } as unknown as Api
Object.defineProperty(window, 'thebooth', { value: { onSidecar: () => () => {}, getSidecar: async () => ({ status: 'ready', baseUrl: window.location.origin, token: 'test' }) } })
const root = document.getElementById('root')
if (!root) throw new Error('테스트 루트가 없습니다.')
createRoot(root).render(<><SidecarProvider><ModelsProvider><main id="list" style={{ width: 'min(calc(100vw - 64px), 960px)' }}><StartScreen api={api} busy={false} onNew={() => {}} onOpenDialog={() => {}} onOpenPath={(path) => opened.push(path)} onPrepare={() => {}} /></main></ModelsProvider></SidecarProvider><div id="progress"><ProgressBar value={null} label="처리 진행률" /></div></>)
const waitFor = async (test: () => boolean) => { for (let i = 0; i < 500; i += 1) { if (test()) return; await new Promise((resolve) => setTimeout(resolve, 20)) }; throw new Error(`화면을 기다리는 중: ${test.toString()}`) }
const button = (name: string) => { const found = [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === name); if (!found) throw new Error(`버튼 없음: ${name}`); return found }
const rows = () => [...document.querySelectorAll<HTMLElement>('#list li')]
async function run() {
  await waitFor(() => rows().length === 2)
  const list = document.querySelector<HTMLElement>('#list')!
  const opacity = rows().map((row) => getComputedStyle(row.querySelector('button')!).opacity)
  // "목록에서 빼기"와 그 행은 흐려지지 않는다
  const removeOpacity = [getComputedStyle(rows()[1]).opacity, getComputedStyle(button('목록에서 빼기')).opacity]
  const overflow = Math.max(0, ...rows().map((row) => row.getBoundingClientRect().right - list.getBoundingClientRect().right))
  await waitFor(() => Boolean(list.textContent?.includes('이전 버전의 곡 5개')))
  rows()[1].querySelector<HTMLButtonElement>('button')!.click()
  await new Promise((resolve) => setTimeout(resolve, 50))
  const openedMissing = [...opened]
  rows()[0].querySelector<HTMLButtonElement>('button')!.click(); await waitFor(() => opened.length === 1)
  button('목록에서 빼기').click(); await waitFor(() => rows().length === 1)
  const host = document.createElement('div'); document.body.appendChild(host)
  const makeRoot = createRoot(host)
  let back = false; let closed = false
  const unmade: Song = { ...song, has_lyrics: false, status: { separation: 'none', notes: 'none', alignment: 'none' } }
  let pulled: string[] = []
  const tasteApi = { listTastes: async () => ({ items: [], mr_method: 'stems' }), audioUrl: () => '', pullModel: async (id: string) => { pulled = [...pulled, id]; return { job_id: 'pull-ui' } } } as unknown as Api
  let pullJobs: Record<string, string> = {}
  makeRoot.render(<MakeModal api={tasteApi} playhead={{ position: 30, duration: 300 }} song={unmade} models={[{ id: 'htdemucs', arch: 'htdemucs', purpose: 'vocal-separation', description: '', license: '', size: 1, installed: true, supported: true }, { id: 'melband-roformer', arch: 'roformer', purpose: 'vocal-separation', description: '', license: '', size: 1, installed: false, supported: true }]} modelPull={{ jobs: pullJobs, onJob: (modelId, jobId) => { pullJobs = { ...pullJobs, [modelId]: jobId } }, onForget: () => {}, refresh: async () => 'ok' as const }} visible mandatory pending={false} error={null} snapshot={null} job={{ snapshot: null, error: null, lastSequence: 0 }} onSaved={() => {}} onUpdate={async () => unmade} onMake={async () => true} onCancel={() => {}} onClose={() => { closed = true }} onBack={() => { back = true }} onPrepare={() => {}} onFinished={() => {}} />)
  await waitFor(() => [...document.querySelectorAll('[role="dialog"]')].some((dialog) => dialog.textContent?.includes('보컬 분리')))
  await new Promise((resolve) => setTimeout(resolve, 350))
  // 푸터 구분선은 다른 모달과 같은 slate-200(글자색 currentColor가 아님)
  const dialogElement = document.querySelector<HTMLElement>('[role="dialog"]')!
  const footerElement = [...dialogElement.querySelectorAll<HTMLElement>('div')].find((item) => item.className.includes('border-t') && item.textContent?.includes('시작 화면으로'))!
  const probe = document.createElement('div'); probe.className = 'border-t border-slate-200'; document.body.appendChild(probe)
  const footerBorder = { color: getComputedStyle(footerElement).borderTopColor, expected: getComputedStyle(probe).borderTopColor }
  probe.remove()
  // 스테퍼가 없다
  const stepper = Boolean(dialogElement.querySelector('[aria-label="만들기 단계"]'))
  // "여기서부터 20초" 바는 원곡 진행 바의 재생 위치 점(30/300초) 위에서 시작한다
  const slider = dialogElement.querySelector<HTMLInputElement>('input[aria-label="원곡 재생 위치"]')!.getBoundingClientRect()
  const tasteBar = dialogElement.querySelector<HTMLElement>('[data-taste-window]')!.getBoundingClientRect()
  const thumbCenter = slider.left + 8 + (slider.width - 16) * 0.1
  const tasteBarError = { left: Math.abs(tasteBar.left - thumbCenter), width: Math.abs(tasteBar.width - (slider.width - 16) * (20 / 300)), above: tasteBar.bottom <= slider.top + 1 }
  // 빈 상태 줄은 live region을 두되 높이·여백이 없다(space-y-2 여백을 m-0이 이긴다)
  const statusRow = dialogElement.querySelector<HTMLElement>('[data-taste-status-row]')!
  const emptyStatus = { height: statusRow.getBoundingClientRect().height, margin: getComputedStyle(statusRow).marginBottom, live: Boolean(statusRow.querySelector('[role="status"]')) }
  // 가라오케 설명 아이콘은 탭으로 닿고(키보드 포커스로 여는 건 floating-ui useFocus), 올리면 툴팁이 뜬다
  const karaokeIcon = dialogElement.querySelector<HTMLElement>('[aria-label="가라오케 모드 설명"]')!
  const karaokeFocusable = karaokeIcon.tabIndex === 0
  karaokeIcon.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))
  karaokeIcon.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
  await waitFor(() => Boolean(document.querySelector('[role="tooltip"]')))
  const karaokeTooltip = { focusable: karaokeFocusable, text: document.querySelector('[role="tooltip"]')!.textContent, described: document.getElementById(karaokeIcon.getAttribute('aria-describedby') ?? '')?.textContent ?? null, describedHidden: document.getElementById(karaokeIcon.getAttribute('aria-describedby') ?? '')?.hidden ?? null }
  karaokeIcon.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse' }))
  // 드롭다운 안 + 설치: 미설치 항목 끝의 아이콘을 누르면 받기만 요청하고 목록은 열린 채, 선택은 그대로다
  document.querySelector<HTMLButtonElement>('#make-model')!.click()
  await waitFor(() => Boolean(document.querySelector('[role="option"][aria-disabled="true"]')))
  const missingOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) => item.textContent?.includes('melband-roformer'))!
  const installIcon = missingOption.querySelector<HTMLElement>('[data-select-option-action]')
  const installBefore = { title: installIcon?.getAttribute('title') ?? null, shortcut: missingOption.getAttribute('aria-keyshortcuts'), width: installIcon?.getBoundingClientRect().width ?? 0 }
  installIcon?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); installIcon?.click()
  await waitFor(() => pulled.length === 1)
  const installAfter = { pulled, listOpen: Boolean(document.querySelector('[role="listbox"]')), selected: document.querySelector<HTMLElement>('#make-model')!.textContent }
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  document.querySelector<HTMLElement>('#make-model')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await waitFor(() => !document.querySelector('[role="listbox"]'))
  const install = { ...installBefore, ...installAfter }
  const dialogRect = document.querySelector<HTMLElement>('[role="dialog"]')!.getBoundingClientRect()
  const modalCenterError = Math.abs(dialogRect.left + dialogRect.width / 2 - window.innerWidth / 2)
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await new Promise((resolve) => setTimeout(resolve, 50))
  const afterEscape = Boolean(document.querySelector('[role="dialog"]')) && !closed
  document.querySelector<HTMLElement>('.fixed.inset-0.z-overlay')?.click()
  await new Promise((resolve) => setTimeout(resolve, 50))
  const afterBackdrop = Boolean(document.querySelector('[role="dialog"]')) && !closed
  button('시작 화면으로').click(); await waitFor(() => back)
  makeRoot.unmount(); host.remove()
  const preparationHost = document.createElement('div'); document.body.appendChild(preparationHost)
  const preparationRoot = createRoot(preparationHost)
  let reads = 0
  const lyricsApi = { listTastes: async () => ({ items: [], mr_method: 'stems' }), audioUrl: () => '', getLyricsEditor: async () => { reads += 1; return { text: '', language: 'ko', ruby: false, format: 'lines', blocks: [] } }, parseLyrics: async (text: string) => ({ blocks: text ? [{ number: 1, original: text, pronunciation: '', translation: null, ruby: [], syllables: 1, pronunciation_syllables: 0, error: null }] : [], format: 'lines', ruby: false, removed_sections: 0, removed_notes: 0 }) } as unknown as Api
  function PreparationFixture() {
    const [visible, setVisible] = useState(true)
    return <><button type="button" onClick={() => setVisible(true)}>준비에서 돌아가기</button><MakeModal api={lyricsApi} song={unmade} models={[{ id: 'htdemucs', arch: 'htdemucs', purpose: 'vocal-separation', description: '', license: '', size: 1, installed: true, supported: true }]} modelPull={{ jobs: {}, onJob: () => {}, onForget: () => {}, refresh: async () => 'ok' as const }} visible={visible} mandatory pending={false} error={null} snapshot={null} job={{ snapshot: null, error: null, lastSequence: 0 }} onSaved={() => {}} onUpdate={async () => unmade} onMake={async () => true} onCancel={() => {}} onClose={() => {}} onBack={() => {}} onPrepare={() => setVisible(false)} onFinished={() => {}} /></>
  }
  preparationRoot.render(<PreparationFixture />)
  await waitFor(() => Boolean([...document.querySelectorAll('button')].find((item) => item.textContent?.trim() === '다음')))
  button('다음').click(); await waitFor(() => Boolean(document.querySelector('#lyrics-text')))
  // 언어 셀렉트의 떠오른 라벨이 스크롤·잘림 영역(조상 중 overflow가 visible이 아닌 것) 위로 넘치지 않는다
  const languageLabel = document.querySelector<HTMLElement>('label[for="lyrics-language"]')!
  const labelRect = languageLabel.getBoundingClientRect()
  let clip = 0
  for (let node = languageLabel.parentElement; node; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (style.overflowY !== 'visible' || style.overflowX !== 'visible') clip = Math.max(clip, node.getBoundingClientRect().top - labelRect.top)
  }
  const trigger = document.querySelector<HTMLElement>('#lyrics-language')!.getBoundingClientRect()
  const floatingLabel = { text: languageLabel.textContent, clip, above: trigger.top - labelRect.top, height: labelRect.height }
  const lyricInput = document.querySelector<HTMLTextAreaElement>('#lyrics-text')!
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(lyricInput, '저장 전 가사')
  lyricInput.dispatchEvent(new Event('input', { bubbles: true }))
  await waitFor(() => !button('만들기').disabled)
  button('만들기').click(); await waitFor(() => Boolean([...document.querySelectorAll('button')].find((item) => item.textContent?.trim() === '환경 설정')))
  button('환경 설정').click(); await waitFor(() => !document.querySelector('[role="dialog"]'))
  button('준비에서 돌아가기').click(); await waitFor(() => Boolean(document.querySelector('[role="dialog"] #lyrics-text')))
  const restoredLyrics = document.querySelector<HTMLTextAreaElement>('[role="dialog"] #lyrics-text')
  const keptLyrics = restoredLyrics === lyricInput && restoredLyrics.value === '저장 전 가사' && reads === 1
  preparationRoot.unmount(); preparationHost.remove()
  const keyHost = document.createElement('div'); document.body.appendChild(keyHost)
  const keyRoot = createRoot(keyHost)
  let escaped = false; const seenKeys: string[] = []
  const observeKey = (event: KeyboardEvent) => seenKeys.push(event.key)
  window.addEventListener('keydown', observeKey)
  keyRoot.render(<Modal isOpen onClose={() => { escaped = true }} title="키 전파"><IconAction label="아이콘" icon="close" onClick={() => {}} /></Modal>)
  await waitFor(() => Boolean(document.querySelector('button[aria-label="아이콘"]')))
  const icon = document.querySelector<HTMLButtonElement>('button[aria-label="아이콘"]')!
  icon.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
  icon.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await waitFor(() => escaped)
  window.removeEventListener('keydown', observeKey); keyRoot.unmount(); keyHost.remove()
  const tasteBreak = await breakTasteSource()
  const strictJobs = await strictModeJobs()
  return { opacity, removeOpacity, overflow, openedMissing, opened, removed, modalCenterError, afterEscape, afterBackdrop, back, keptLyrics, seenKeys, escaped, footerBorder, stepper, tasteBarError, karaokeTooltip, emptyStatus, install, floatingLabel, tasteBreak, strictJobs }
}

/** 맛보기 원곡을 실제로 재생하다가 연결을 깨뜨려, 미디어 이벤트 순서(pause·error)와 경고를 잰다. */
async function breakTasteSource() {
  const events: Array<{ name: string; paused: boolean; error: number | null }> = []
  const NativeAudio = window.Audio
  // TastePanel이 만드는 원곡 요소에 기록용 리스너를 붙인다(동작은 그대로)
  window.Audio = class extends NativeAudio {
    constructor(src?: string) {
      super(src)
      for (const name of ['loadedmetadata', 'play', 'playing', 'pause', 'waiting', 'stalled', 'ended', 'error']) this.addEventListener(name, () => events.push({ name, paused: this.paused, error: this.error?.code ?? null }))
    }
  }
  const run = `${Date.now()}-${Math.random()}`
  const host = document.createElement('div'); document.body.appendChild(host)
  const root = createRoot(host)
  const api = { listTastes: async () => ({ items: [], mr_method: 'stems' }), audioUrl: () => `/taste-audio.wav?run=${encodeURIComponent(run)}` } as unknown as Api
  root.render(<TastePanel api={api} song={song} models={[]} selectedModel="htdemucs" position={0} duration={60} active stopToken={0} onBeforePlay={() => {}} />)
  try {
    await waitFor(() => events.some((event) => event.name === 'loadedmetadata'))
    host.querySelector<HTMLButtonElement>('button[aria-label="원곡 재생"]')!.click()
    await waitFor(() => events.some((event) => event.name === 'playing'))
    await fetch(`/taste-break?run=${encodeURIComponent(run)}`)
    await waitFor(() => events.some((event) => event.name === 'error'))
    await new Promise((resolve) => setTimeout(resolve, 300))
    const warned = [...host.querySelectorAll('[role="alert"]')].some((item) => item.textContent === '원곡을 재생하지 못했습니다.')
    return { events, warned }
  } finally {
    root.unmount(); host.remove(); window.Audio = NativeAudio
  }
}

/** 실제 React StrictMode로 useJobs를 그려 작업별 진행 연결(EventSource)이 몇 개 열리고 닫히는지 센다. */
async function strictModeJobs() {
  const NativeEventSource = window.EventSource
  const opened: Record<string, number> = {}
  const closed: Record<string, number> = {}
  const jobOf = (url: string | URL) => decodeURIComponent(new URL(String(url), window.location.href).pathname.split('/')[2] ?? '')
  window.EventSource = class extends NativeEventSource {
    private readonly job: string
    constructor(url: string | URL, init?: EventSourceInit) {
      super(url, init)
      this.job = jobOf(url)
      opened[this.job] = (opened[this.job] ?? 0) + 1
    }
    close() {
      if (this.readyState !== NativeEventSource.CLOSED) closed[this.job] = (closed[this.job] ?? 0) + 1
      super.close()
    }
  }
  const live = () => Object.fromEntries(['probe-a', 'probe-b'].filter((id) => id in opened).map((id) => [id, opened[id] - (closed[id] ?? 0)]))
  function Probe({ ids }: { ids: string[] }) {
    const states = useJobs(ids)
    return <pre id="jobs-probe">{JSON.stringify(Object.fromEntries(Object.entries(states).map(([id, state]) => [id, state.snapshot?.status ?? null])))}</pre>
  }
  // 처리 엔진 연결이 준비된 뒤 처음 마운트해야 StrictMode의 이중 효과(마운트→정리→마운트)가 실제 구독에 걸린다
  function Ready({ ids }: { ids: string[] }) { return useSidecar().status === 'ready' ? <Probe ids={ids} /> : null }
  const host = document.createElement('div'); document.body.appendChild(host)
  const root = createRoot(host)
  const draw = (ids: string[]) => root.render(<StrictMode><SidecarProvider><Ready ids={ids} /></SidecarProvider></StrictMode>)
  const probe = () => host.querySelector('#jobs-probe')?.textContent ?? ''
  const statuses: string[] = []
  const lives: Array<Record<string, number>> = []
  try {
    draw(['probe-a']); await waitFor(() => probe() === '{"probe-a":"running"}')
    statuses.push(probe()); lives.push(live())
    draw(['probe-a', 'probe-b']); await waitFor(() => probe() === '{"probe-a":"running","probe-b":"running"}')
    statuses.push(probe()); lives.push(live())
    draw(['probe-b']); await waitFor(() => probe() === '{"probe-b":"running"}')
    statuses.push(probe()); lives.push(live())
    root.unmount()
    lives.push(live())
    return { opened: { ...opened }, live: lives, statuses }
  } finally {
    host.remove(); window.EventSource = NativeEventSource
  }
}
void run().then((result) => Object.assign(window, { uiTestResult: { result } })).catch((error: unknown) => Object.assign(window, { uiTestResult: { error: String(error) } }))
