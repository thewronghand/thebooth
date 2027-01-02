import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Modal } from '@thewrong/ui'
import '@thewrong/ui/styles.css'
import '@/styles.css'
import { ProgressBar } from '@/components/ProgressBar'
import { StartScreen } from '@/features/start/StartScreen'
import { IconAction } from '@/features/songs/IconAction'
import { BoxOpacityInput } from '@/features/songs/BoxOpacityInput'
import { RubyHowTo } from '@/features/songs/RubyHowTo'
import { SecondsInput } from '@/features/editor/DraftInputs'
import { MakeModal } from '@/features/editor/MakeModal'
import { TastePanel } from '@/features/editor/TastePanel'
import { useJobs } from '@/hooks/useJobs'
import type { Api, JobSnapshot, RecentProject, Song, SongSummary } from '@/lib/api'
import { ModelsProvider } from '@/lib/modelsContext'
import { SidecarProvider, useSidecar } from '@/lib/sidecarContext'
import { useExportFormHarness } from './exportFormHarness'
import { exportDefaults, modelOf, snapshot, songOf, songSource } from '../fixtures'

const base: SongSummary = songOf({ id: 'early', title: '다', added_at: '2026-11-13T09:00:00+09:00', unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null })
const songs: SongSummary[] = [base, { ...base, id: 'old', title: '나', added_at: '2026-11-12T00:00:00Z' }, { ...base, id: 'late', title: '가 10', added_at: '2026-11-13T12:00:00.10Z' }, { ...base, id: 'later', title: '가 2', added_at: '2026-11-13T12:00:00.9Z' }, songOf({ ...base, id: 'bad', title: '라' })]
const song: Song = songOf({ ...base, id: 'later', title: '가 2', background: null, source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }), make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null })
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
createRoot(root).render(<><SidecarProvider><ModelsProvider><main id="list" style={{ width: 'min(calc(100vw - 64px), 960px)' }}><StartScreen api={api} busy={false} onNew={() => {}} onOpenDialog={() => {}} onOpenPath={(path) => opened.push(path)} onSettings={() => {}} onPrepare={() => {}} legacyDeferred={false} onDeferLegacy={() => {}} onOpenSong={() => {}} onMigratingChange={() => {}} /></main></ModelsProvider></SidecarProvider><div id="progress"><ProgressBar value={null} label="처리 진행률" /></div></>)
const waitFor = async (test: () => boolean) => { for (let i = 0; i < 500; i += 1) { if (test()) return; await new Promise((resolve) => setTimeout(resolve, 20)) }; throw new Error(`화면을 기다리는 중: ${test.toString()}`) }
const button = (name: string) => { const found = [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === name || item.getAttribute('aria-label') === name); if (!found) throw new Error(`버튼 없음: ${name}`); return found }
const rows = () => [...document.querySelectorAll<HTMLElement>('#list li')]
async function run() {
  await waitFor(() => rows().length === 2)
  const list = document.querySelector<HTMLElement>('#list')!
  const recentList = rows()[0].parentElement!.getBoundingClientRect()
  const rowFill = rows().map((row) => {
    const item = row.getBoundingClientRect(), open = row.querySelector('button')!
    const box = open.getBoundingClientRect(), [title, folder, date] = [...open.querySelectorAll<HTMLElement>(':scope > span')]
    return { row: [item.left - recentList.left, recentList.right - item.right], button: [box.left - item.left, item.right - box.right], titleWidth: title.getBoundingClientRect().width, folderClipped: folder.scrollWidth > folder.clientWidth, dateRight: box.right - date.getBoundingClientRect().right }
  })
  const opacity = rows().map((row) => getComputedStyle(row.querySelector('button')!).opacity)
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
  let closes = 0
  const unmade: Song = { ...song, has_lyrics: false, status: { separation: 'none', notes: 'none', alignment: 'none' } }
  let pulled: string[] = []
  const tasteApi = { listTastes: async () => ({ items: [], mr_method: 'stems' }), audioUrl: () => '', pullModel: async (id: string) => { pulled = [...pulled, id]; return { job_id: 'pull-ui' } } } as unknown as Api
  let pullJobs: Record<string, string> = {}
  makeRoot.render(<MakeModal api={tasteApi} playhead={{ position: 30, duration: 300 }} song={unmade} models={[modelOf({ id: 'htdemucs', arch: 'htdemucs', purpose: 'vocal-separation', description: '', details: null, license: '', size: 1, installed: true, supported: true }), modelOf({ id: 'melband-roformer', arch: 'roformer', purpose: 'vocal-separation', description: '', details: null, license: '', size: 1, installed: false, supported: true })]} modelPull={{ jobs: pullJobs, onJob: (modelId, jobId) => { pullJobs = { ...pullJobs, [modelId]: jobId } }, onForget: () => {}, refresh: async () => 'ok' as const }} visible first remake="sound" onProcess={async () => true} pending={false} error={null} snapshot={null} job={{ snapshot: null, error: null, lastSequence: 0 }} onSaved={() => {}} onUpdate={async () => unmade} onMake={async () => true} onCancel={() => {}} onClose={() => { closes += 1 }} onPrepare={() => {}} onFinished={() => {}} />)
  await waitFor(() => [...document.querySelectorAll('[role="dialog"]')].some((dialog) => dialog.textContent?.includes('보컬 분리')))
  await new Promise((resolve) => setTimeout(resolve, 350))
  const dialogElement = document.querySelector<HTMLElement>('[role="dialog"]')!
  const footerElement = [...dialogElement.querySelectorAll<HTMLElement>('div')].find((item) => item.className.includes('border-t') && item.textContent?.includes('닫기') && item.textContent.includes('다음'))!
  const probe = document.createElement('div'); probe.className = 'border-t border-slate-200'; document.body.appendChild(probe)
  const footerBorder = { color: getComputedStyle(footerElement).borderTopColor, expected: getComputedStyle(probe).borderTopColor }
  probe.remove()
  const stepper = Boolean(dialogElement.querySelector('[aria-label="만들기 단계"]'))
  const slider = dialogElement.querySelector<HTMLInputElement>('input[aria-label="원곡 재생 위치"]')!.getBoundingClientRect()
  const tasteBar = dialogElement.querySelector<HTMLElement>('[data-taste-window]')!.getBoundingClientRect()
  const thumbCenter = slider.left + 8 + (slider.width - 16) * 0.1
  const tasteBarError = { left: Math.abs(tasteBar.left - thumbCenter), width: Math.abs(tasteBar.width - (slider.width - 16) * (20 / 300)), above: tasteBar.bottom <= slider.top + 1 }
  const statusRow = dialogElement.querySelector<HTMLElement>('[data-taste-status-row]')!
  const emptyStatus = { height: statusRow.getBoundingClientRect().height, margin: getComputedStyle(statusRow).marginBottom, live: Boolean(statusRow.querySelector('[role="status"]')) }
  document.querySelector<HTMLButtonElement>('#make-model')!.click()
  await waitFor(() => Boolean(document.querySelector('[role="option"][aria-disabled="true"]')))
  const missingOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) => item.textContent?.includes('melband-roformer'))!
  const installIcon = missingOption.querySelector<HTMLElement>('[data-select-option-action]')
  const installBefore = { title: installIcon?.getAttribute('title') ?? null, shortcut: missingOption.getAttribute('aria-keyshortcuts'), width: installIcon?.getBoundingClientRect().width ?? 0 }
  installIcon?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); installIcon?.click()
  await waitFor(() => pulled.length === 1)
  const installAfter = { pulled, listOpen: Boolean(document.querySelector('[role="listbox"]')), selected: document.querySelector<HTMLElement>('#make-model')!.textContent }
  ;(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await waitFor(() => !document.querySelector('[role="listbox"]'))
  const dropdownEscape = closes === 0
  const install = { ...installBefore, ...installAfter }
  const dialogRect = document.querySelector<HTMLElement>('[role="dialog"]')!.getBoundingClientRect()
  const modalCenterError = Math.abs(dialogRect.left + dialogRect.width / 2 - window.innerWidth / 2)
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await new Promise((resolve) => setTimeout(resolve, 50))
  const afterEscape = closes === 1
  document.querySelector<HTMLElement>('.fixed.inset-0.z-overlay')?.click()
  await new Promise((resolve) => setTimeout(resolve, 50))
  const afterBackdrop = closes === 2
  ;[...footerElement.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === '닫기')?.click(); await waitFor(() => closes === 3)
  const footerClose = !footerElement.textContent?.includes('시작 화면으로')
  makeRoot.unmount(); host.remove()
  const preparationHost = document.createElement('div'); document.body.appendChild(preparationHost)
  const preparationRoot = createRoot(preparationHost)
  let reads = 0
  const lyricsApi = { listTastes: async () => ({ items: [], mr_method: 'stems' }), audioUrl: () => '', getLyricsEditor: async () => { reads += 1; return { text: '', language: 'ko', ruby: false, format: 'lines', blocks: [] } }, parseLyrics: async (text: string) => ({ blocks: text.split('\n').filter(Boolean).map((line, index) => ({ number: index + 1, original: line, pronunciation: '', translation: null, ruby: [], syllables: 1, pronunciation_syllables: 0, error: null })), format: 'lines', ruby: false, removed_sections: 0, removed_notes: 0 }) } as unknown as Api
  function PreparationFixture() {
    const [visible, setVisible] = useState(true)
    return <><button type="button" onClick={() => setVisible(true)}>준비에서 돌아가기</button><MakeModal api={lyricsApi} song={unmade} models={[modelOf({ id: 'htdemucs', arch: 'htdemucs', purpose: 'vocal-separation', description: '', details: null, license: '', size: 1, installed: true, supported: true })]} modelPull={{ jobs: {}, onJob: () => {}, onForget: () => {}, refresh: async () => 'ok' as const }} visible={visible} first remake="sound" onProcess={async () => true} pending={false} error={null} snapshot={null} job={{ snapshot: null, error: null, lastSequence: 0 }} onSaved={() => {}} onUpdate={async () => unmade} onMake={async () => true} onCancel={() => {}} onClose={() => {}} onPrepare={() => setVisible(false)} onFinished={() => {}} /></>
  }
  preparationRoot.render(<PreparationFixture />)
  await waitFor(() => Boolean([...document.querySelectorAll('button')].find((item) => item.textContent?.trim() === '다음')))
  button('다음').click(); await waitFor(() => Boolean(document.querySelector('#lyrics-text')))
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
  const typeLyrics = (value: string) => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(lyricInput, value); lyricInput.dispatchEvent(new Event('input', { bubbles: true })) }
  const previewBox = () => document.querySelector<HTMLElement>('[data-lyrics-preview]')
  const lyricsLayout = () => ({ section: Math.round(lyricInput.closest('section')!.getBoundingClientRect().height), preview: Math.round(previewBox()?.getBoundingClientRect().height ?? 0), blocks: previewBox()?.querySelectorAll('article').length ?? 0, empty: previewBox()?.textContent === '' })
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))
  const manyLines = Array.from({ length: 40 }, (_, index) => `가사 ${index + 1}`).join('\n')
  const typingLayout: Array<ReturnType<typeof lyricsLayout>> = []
  typeLyrics(manyLines); await waitFor(() => lyricsLayout().blocks === 40); typingLayout.push(lyricsLayout())
  typeLyrics(`${manyLines}\n가사 41`); await nextFrame(); typingLayout.push(lyricsLayout())
  await waitFor(() => lyricsLayout().blocks === 41); typingLayout.push(lyricsLayout())
  typeLyrics(''); await nextFrame(); typingLayout.push(lyricsLayout())
  await waitFor(() => lyricsLayout().empty); typingLayout.push(lyricsLayout())
  typeLyrics('저장 전 가사')
  await waitFor(() => !button('만들기').disabled)
  const dialogSettings = () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((item) => item.textContent?.trim() === '환경 설정')
  button('만들기').click(); await waitFor(() => Boolean(dialogSettings()))
  dialogSettings()!.click(); await waitFor(() => !document.querySelector('[role="dialog"]'))
  button('준비에서 돌아가기').click(); await waitFor(() => Boolean(document.querySelector('[role="dialog"] #lyrics-text')))
  const restoredLyrics = document.querySelector<HTMLTextAreaElement>('[role="dialog"] #lyrics-text')
  const keptLyrics = restoredLyrics === lyricInput && restoredLyrics.value === '저장 전 가사' && reads === 1
  preparationRoot.unmount(); preparationHost.remove()
  const typedDuringSound = await typeWhileProcessing(lyricsApi, unmade)
  const keyHost = document.createElement('div'); document.body.appendChild(keyHost)
  const keyRoot = createRoot(keyHost)
  let escaped = false; const seenKeys: string[] = []
  const observeKey = (event: KeyboardEvent) => seenKeys.push(event.key)
  window.addEventListener('keydown', observeKey)
  keyRoot.render(<Modal open onClose={() => { escaped = true }} title="키 전파"><IconAction label="아이콘" icon="close" onClick={() => {}} /></Modal>)
  await waitFor(() => Boolean(document.querySelector('button[aria-label="아이콘"]')))
  const icon = document.querySelector<HTMLButtonElement>('button[aria-label="아이콘"]')!
  icon.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
  icon.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await waitFor(() => escaped)
  window.removeEventListener('keydown', observeKey); keyRoot.unmount(); keyHost.remove()
  const tasteBreak = await breakTasteSource()
  const strictJobs = await strictModeJobs()
  const guideLevels = await typeGuideLevel()
  const committedNumbers = await commitNumbers()
  const howToControl = await measureHowToControl()
  return { typedDuringSound, rowFill, guideLevels, committedNumbers, howToControl, opacity, removeOpacity, overflow, openedMissing, opened, removed, modalCenterError, dropdownEscape, afterEscape, afterBackdrop, footerClose, keptLyrics, typingLayout, seenKeys, escaped, footerBorder, stepper, tasteBarError, emptyStatus, install, floatingLabel, tasteBreak, strictJobs }
}

async function typeWhileProcessing(api: Api, unmade: Song) {
  const host = document.createElement('div'); document.body.appendChild(host)
  const root = createRoot(host)
  const models = [modelOf({ id: 'htdemucs', arch: 'htdemucs', purpose: 'vocal-separation', description: '', details: null, license: '', size: 1, installed: true, supported: true })]
  const draw = (song: Song, job: JobSnapshot) => root.render(<MakeModal api={api} song={song} models={models} modelPull={{ jobs: {}, onJob: () => {}, onForget: () => {}, refresh: async () => 'ok' as const }} visible first remake="sound" pending={false} error={null} snapshot={job} job={{ snapshot: job, error: null, lastSequence: 0 }} onSaved={() => {}} onUpdate={async () => song} onMake={async () => true} onProcess={async () => true} onCancel={() => {}} onClose={() => {}} onPrepare={() => {}} onFinished={() => {}} />)
  const running = snapshot({ id: 'sound', kind: 'prepare', status: 'running', stage: 'separate', progress: 0.25 })
  const working: Song = { ...unmade, job: { job_id: 'sound', kind: 'prepare', status: 'running' } }
  const line = () => document.querySelector<HTMLElement>('[data-sound-status]')
  const states: object[] = []
  const field = () => document.querySelector<HTMLTextAreaElement>('#lyrics-text')!
  const record = (first: HTMLTextAreaElement) => states.push({ same: field() === first, value: field().value, caret: [field().selectionStart, field().selectionEnd], focused: document.activeElement === field(), line: line()?.querySelector('[role="status"]')?.textContent, percent: line()?.querySelector('[data-sound-progress]')?.textContent ?? null })
  try {
    draw(working, running)
    await waitFor(() => field() !== null && !field().disabled)
    const first = field(); first.focus()
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(first, '치는 중인 가사'); first.dispatchEvent(new Event('input', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 300))
    first.setSelectionRange(2, 4); record(first)
    draw({ ...working }, { ...running, stage: 'pitch', progress: null }); await new Promise((resolve) => setTimeout(resolve, 300)); record(first)
    const done = { ...running, status: 'done' as const }
    draw({ ...unmade, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, last_job: done }, done); await new Promise((resolve) => setTimeout(resolve, 300)); record(first)
    return states
  } finally { root.unmount(); host.remove() }
}

async function measureHowToControl() {
  const host = document.createElement('div'); document.body.appendChild(host)
  const root = createRoot(host)
  root.render(<RubyHowTo />)
  try {
    await waitFor(() => host.querySelector('button') !== null)
    const { width, height } = host.querySelector('button')!.getBoundingClientRect()
    return { width, height }
  } finally { root.unmount(); host.remove() }
}

async function typeGuideLevel() {
  const host = document.createElement('div'); document.body.appendChild(host)
  const root = createRoot(host)
  const guided: Song = { ...song, export_defaults: exportDefaults({ formats: ['mp3'], variants: [{ key: 0, gender: null }], guide: true, guide_level_db: -6, mr_method: 'stems', save_vocals: false, output_dir: '/tmp', resolution: '1280x720', box: null, box_opacity: 60 }) }
  function Form() { return useExportFormHarness({ song: guided, models: [], busy: false, onPrepare: () => {}, onExport: () => {} }) }
  root.render(<Form />)
  try {
    await waitFor(() => host.querySelector('[aria-label="가이드 음량 숫자"]') !== null)
    const field = host.querySelector<HTMLInputElement>('[aria-label="가이드 음량 숫자"]')!
    const level = host.querySelector<HTMLInputElement>('#guide-level')!
    const type = async (value: string) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 30)); return [field.value, level.value] }
    const negative: string[][] = []
    for (const value of ['-', '-0', '-0.', '-0.5', '-12.5']) negative.push(await type(value))
    const outside: string[][] = []
    for (const value of ['-30.5', '-31', '6.5', '7', '1.25', 'a']) outside.push(await type(value))
    const cleared = await type(''); field.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 30))
    const restored = [field.value, level.value]
    const stepped: string[][] = []
    for (const [key, shiftKey] of [['ArrowUp', false], ['ArrowDown', false], ['ArrowUp', true], ['ArrowUp', true], ['ArrowUp', true], ['ArrowUp', true]] as const) {
      field.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true })); await new Promise((resolve) => setTimeout(resolve, 30))
      stepped.push([field.value, level.value])
    }
    return { negative, outside, cleared, restored, stepped }
  } finally { root.unmount(); host.remove() }
}

async function commitNumbers() {
  const host = document.createElement('div'); document.body.appendChild(host)
  const root = createRoot(host)
  const saved: string[] = []
  function Fields() {
    const [seconds, setSeconds] = useState(5)
    const [opacity, setOpacity] = useState('60')
    return <>
      <SecondsInput label="초" min={3} max={60} disabled={false} value={seconds} onCommit={(next) => { saved.push(`초 ${next}`); setSeconds(next); return true }} />
      <BoxOpacityInput disabled={false} value={opacity} onDraft={setOpacity} onCommit={(next) => { saved.push(`불투명도 ${next}`) }} />
    </>
  }
  root.render(<Fields />)
  try {
    await waitFor(() => host.querySelector('[aria-label="초"]') !== null)
    const settle = () => new Promise((resolve) => setTimeout(resolve, 30))
    const steps: Array<[string, number]> = []
    const record = (field: HTMLInputElement) => steps.push([field.value, saved.length])
    for (const label of ['초', '박스 불투명도 숫자']) {
      const field = host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!
      const press = async (key: string) => { field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); await settle() }
      const type = async (value: string) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })); await settle() }
      const leave = async () => { field.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); await settle() }
      await press('ArrowUp'); record(field)
      await leave(); record(field)
      if (label !== '초') continue
      await type('12'); await type('1'); record(field)
      await leave(); record(field)
    }
    return { steps, saved }
  } finally { root.unmount(); host.remove() }
}

async function breakTasteSource() {
  const events: Array<{ name: string; paused: boolean; error: number | null }> = []
  const NativeAudio = window.Audio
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
  root.render(<TastePanel api={api} song={song} models={[]} selectedModel="htdemucs" position={0} duration={60} onBeforePlay={() => {}} />)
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
