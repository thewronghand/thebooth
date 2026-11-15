import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@thewrong/ui/styles.css'
import '@/styles.css'
import { ProgressBar } from '@/components/ProgressBar'
import { ExportForm } from '@/features/songs/ExportForm'
import { RubyPreview } from '@/features/songs/RubyPreview'
import { SongDetail } from '@/features/songs/SongDetail'
import { SongList } from '@/features/songs/SongList'
import type { Api, ExportSettings, LyricsBlock, Model, Song, SongSummary } from '@/lib/api'
import { ModelsProvider } from '@/lib/modelsContext'
import { SidecarProvider } from '@/lib/sidecarContext'

const base: SongSummary = {
  id: 'base', title: '곡', added_at: '2026-11-13T00:00:00Z', unreadable: false,
  status: { separation: 'none', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null
}
const songs: SongSummary[] = [
  { ...base, id: 'early', title: '다', added_at: '2026-11-13T09:00:00+09:00' },
  { ...base, id: 'old', title: '나', added_at: '2026-11-12T00:00:00Z' },
  { ...base, id: 'late', title: '가 10', added_at: '2026-11-13T12:00:00.10Z' },
  { ...base, id: 'later', title: '가 2', added_at: '2026-11-13T12:00:00.9Z' },
  { ...base, id: 'unreadable', title: '라', added_at: null, unreadable: true }
]
const song: Song = {
  ...base, background: null,
  source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 },
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ja' },
  has_lyrics_extra: false, export_defaults: null,
  last_job: { id: 'done', kind: 'make', created_at: '2026-11-13T00:00:00Z', status: 'done', stage: null, progress: null, message: null, result: null, error: null, cancel_requested: false, partial: null }
}
const block: LyricsBlock = {
  number: 1, original: '星ほしが', pronunciation: '호시가', translation: null, error: null,
  ruby: [{ kanji_start: 0, kanji_end: 1, start: 1, end: 4, candidates: [0, 1, 2, 3], selected: 2, uncertain: true, reading: 2 }],
  syllables: 3, pronunciation_syllables: 3
}
let listAttempts = 0
let detailAttempts = 0
let lyricsReads = 0
const actions = { listPrepare: 0, detailPrepare: 0, exportPrepare: 0, rubyConfirmed: false }
const listApi = { listSongs: async () => songs } as Api
const errorApi = { listSongs: async () => { if (listAttempts++ === 0) throw new Error('목록 오류'); return songs } } as Api
const detailApi = {
  getSong: async () => { if (detailAttempts++ === 1) throw new Error('상세 오류'); return song },
  getLyricsEditor: async () => { lyricsReads += 1; return { text: '가사', language: 'ko', ruby: false, format: 'auto', blocks: [{ ruby: [] }] } },
  parseLyrics: async () => ({ blocks: [{ number: 1, original: '가사', pronunciation: '', translation: null, ruby: [], syllables: 0, pronunciation_syllables: 0, error: null }], format: 'lines', ruby: false, removed_sections: 0, removed_notes: 0 }),
  getTiming: async () => ({ blocks: [] }),
  getWaveform: async () => ({ duration: 1, points: 1, values: [] })
} as unknown as Api
const ffmpeg: Model = { id: 'ffmpeg', arch: 'ffmpeg', purpose: 'tool', description: '', license: '', size: 1, installed: true, supported: true }
let exported: ExportSettings | null = null

Object.defineProperty(window, 'thebooth', { value: {
  onSidecar: () => () => {},
  getSidecar: async () => ({ status: 'ready', baseUrl: window.location.origin, token: 'test' })
} })

function Fixture() {
  const [choice, setChoice] = useState({ selected: [2], confirmed: [false] })
  return <>
    <SidecarProvider><ModelsProvider>
      <div id="list"><SongList api={listApi} onOpen={() => {}} onPrepare={() => { actions.listPrepare += 1 }} /></div>
      <div id="list-error"><SongList api={errorApi} onOpen={() => {}} onPrepare={() => {}} /></div>
    </ModelsProvider></SidecarProvider>
    <div id="detail"><SongDetail api={detailApi} id={song.id} visible onBack={() => {}} onPrepare={() => { actions.detailPrepare += 1 }} onDeleted={() => {}} /></div>
    <div id="export"><ExportForm api={{} as Api} song={{ ...song, status: { ...song.status, separation: 'ready' } }} setSong={() => {}} models={[]} busy={false} onPrepare={() => { actions.exportPrepare += 1 }} onExport={() => {}} /></div>
    <div id="sliders"><ExportForm api={{} as Api} song={{ ...song, status: { ...song.status, separation: 'ready' }, export_defaults: { formats: ['mp4'], variants: [{ key: 0, gender: null }], guide: true, guide_level_db: -6, mr_method: 'stems', save_vocals: false, output_dir: '/tmp', resolution: '1280x720', box: true, box_opacity: 60 } }} setSong={() => {}} models={[ffmpeg]} busy={false} onPrepare={() => {}} onExport={(form) => { exported = form }} /></div>
    <div id="ruby"><RubyPreview block={block} choice={choice} onChange={(next) => { actions.rubyConfirmed = next.confirmed.every(Boolean); setChoice(next) }} /></div>
    <div id="progress"><ProgressBar value={null} label="처리 진행률" /></div>
  </>
}

const root = document.getElementById('root')
if (!root) throw new Error('테스트 루트가 없습니다.')
createRoot(root).render(<Fixture />)

const waitFor = async (predicate: () => boolean): Promise<void> => {
  for (let count = 0; count < 500; count += 1) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`화면이 준비되지 않았습니다: ${document.body.innerText}`)
}
const area = (selector: string): HTMLElement => {
  const element = document.querySelector<HTMLElement>(selector)
  if (!element) throw new Error(`영역이 없습니다: ${selector}`)
  return element
}
const button = (selector: string, label: string): HTMLButtonElement => {
  const result = [...area(selector).querySelectorAll('button')].find((item) => item.textContent?.trim() === label)
  if (!result) throw new Error(`버튼이 없습니다: ${selector} ${label}`)
  return result
}
const sortSnapshot = () => {
  const list = area('#list')
  const rows = [...list.querySelectorAll('tbody tr')].map((row) => row.querySelector('td span[title]')?.getAttribute('title'))
  const headers = [...list.querySelectorAll('th')].map((header) => ({ label: header.querySelector('button')?.textContent?.trim() ?? header.textContent?.trim(), sort: header.getAttribute('aria-sort') }))
  return { rows, headers }
}
const sort = async (label: string, direction: string) => {
  button('#list thead', label).click()
  await waitFor(() => [...area('#list').querySelectorAll('th')].some((header) => header.querySelector('button')?.textContent?.trim() === label && header.getAttribute('aria-sort') === direction))
  return sortSnapshot()
}
const linkSnapshot = (element: HTMLButtonElement) => ({
  classes: [...element.classList],
  color: getComputedStyle(element).color,
  parentColor: element.parentElement ? getComputedStyle(element.parentElement).color : '',
  fontWeight: getComputedStyle(element).fontWeight,
  fontSize: getComputedStyle(element).fontSize
})
const stepSnapshot = () => {
  const step = area('#detail').querySelectorAll<HTMLElement>('ol[aria-label="가사 편집 단계"] li')[1]
  if (!step) throw new Error('루비 단계가 없습니다.')
  return { status: step.dataset.status, text: step.textContent, ariaLabel: step.querySelector('[aria-label]')?.getAttribute('aria-label') ?? null }
}
const titleLayout = (width: number) => {
  const detail = area('#detail')
  detail.style.width = `${width}px`
  const input = detail.querySelector<HTMLInputElement>('#song-title')
  const container = input?.parentElement?.parentElement
  const row = container?.parentElement
  const save = button('#detail', '제목 저장')
  if (!container || !row) throw new Error('제목 입력줄이 없습니다.')
  const containerRect = container.getBoundingClientRect()
  const rowRect = row.getBoundingClientRect()
  const buttonRect = save.getBoundingClientRect()
  const result = {
    classes: [...container.classList], flex: getComputedStyle(container).flex,
    sameLine: Math.abs(containerRect.top + containerRect.height / 2 - buttonRect.top - buttonRect.height / 2) < 1,
    fillDifference: Math.abs(containerRect.width + buttonRect.width + parseFloat(getComputedStyle(row).columnGap) - rowRect.width),
    inputWidth: containerRect.width
  }
  detail.style.width = ''
  return result
}
const moveSlider = async (id: string, value: string, text: string) => {
  const slider = area('#sliders').querySelector<HTMLInputElement>(`#${id}`)
  if (!slider) throw new Error(`슬라이더가 없습니다: ${id}`)
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  if (!setter) throw new Error('슬라이더 값을 바꿀 수 없습니다.')
  setter.call(slider, value)
  slider.dispatchEvent(new Event('input', { bubbles: true }))
  slider.dispatchEvent(new Event('change', { bubbles: true }))
  await waitFor(() => slider.getAttribute('aria-valuetext') === text)
}

async function run() {
  await waitFor(() => document.querySelectorAll('#list tbody tr').length === 5 && document.querySelector('#list-error')?.textContent?.includes('곡 목록을 불러오지 못했습니다.') === true && document.querySelector('#detail')?.textContent?.includes('곡을 불러오지 못했습니다.') === true && document.querySelector('#list')?.textContent?.includes('준비 화면에서 받기') === true)
  const initial = sortSnapshot()
  const dateAsc = await sort('추가한 날짜', 'ascending')
  const dateDesc = await sort('추가한 날짜', 'descending')
  const titleAsc = await sort('제목', 'ascending')
  const titleDesc = await sort('제목', 'descending')
  const titleAscAgain = await sort('제목', 'ascending')
  const dateAscAgain = await sort('추가한 날짜', 'ascending')

  const makeTab = button('#detail [role="tablist"]', '만들기·내보내기')
  const lyricsTab = button('#detail [role="tablist"]', '가사')
  const panelId = lyricsTab.getAttribute('aria-controls')
  const lyricsPanel = panelId ? document.getElementById(panelId) : null
  if (!lyricsPanel) throw new Error('가사 패널이 없습니다.')
  const beforeTab = { hidden: lyricsPanel.hidden, editorExists: Boolean(lyricsPanel.querySelector('#lyrics-text')), lyricsReads }
  makeTab.focus()
  makeTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  await waitFor(() => lyricsTab.getAttribute('aria-selected') === 'true' && Boolean(lyricsPanel.querySelector('#lyrics-text')) && Boolean([...lyricsPanel.querySelectorAll('button')].find((item) => item.textContent?.trim() === '타이밍으로')))
  const keyboardSelected = document.activeElement === lyricsTab && !lyricsPanel.hidden
  const pendingStep = stepSnapshot()
  button('#detail', '타이밍으로').click()
  await waitFor(() => area('#detail').querySelectorAll('ol[aria-label="가사 편집 단계"] li')[2]?.getAttribute('aria-current') === 'step')
  const skippedStep = stepSnapshot()
  button('#detail', '이전').click()
  await waitFor(() => Boolean(lyricsPanel.querySelector('#lyrics-text')))
  const textArea = lyricsPanel.querySelector<HTMLTextAreaElement>('#lyrics-text')
  if (!textArea) throw new Error('가사 입력칸이 없습니다.')
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  if (!setter) throw new Error('가사 입력값을 바꿀 수 없습니다.')
  setter.call(textArea, '수정 중인 가사')
  textArea.dispatchEvent(new Event('input', { bubbles: true }))
  await waitFor(() => textArea.value === '수정 중인 가사')
  makeTab.click()
  await waitFor(() => lyricsPanel.hidden)
  const hiddenTab = { hidden: lyricsPanel.hidden, sameEditor: lyricsPanel.querySelector('#lyrics-text') === textArea, value: textArea.value }
  lyricsTab.click()
  await waitFor(() => !lyricsPanel.hidden)
  const reopenedTab = { sameEditor: lyricsPanel.querySelector('#lyrics-text') === textArea, value: textArea.value, lyricsReads }
  makeTab.click()
  await waitFor(() => lyricsPanel.hidden)
  const titles = [titleLayout(700), titleLayout(360)]

  const listPrepare = button('#list', '준비 화면에서 받기')
  const listRetry = button('#list-error', '다시 불러오기')
  const detailRetry = button('#detail', '다시 불러오기')
  const detailPrepare = button('#detail', '준비 화면')
  const exportPrepare = button('#export', '준비 화면')
  const rubyConfirm = button('#ruby', '이 블록의 추정 확인 (1곳)')
  const links = [listPrepare, listRetry, detailRetry, detailPrepare, exportPrepare, rubyConfirm].map(linkSnapshot)
  const amberText = area('#ruby').querySelector<HTMLElement>('button[aria-pressed]')
  if (!amberText) throw new Error('루비 색상 비교 대상이 없습니다.')
  const amberColor = getComputedStyle(amberText).color
  const progress = area('#progress').querySelector<HTMLElement>('.progress-indeterminate')
  if (!progress) throw new Error('불확정 진행 막대가 없습니다.')
  const animationDuration = getComputedStyle(progress).animationDuration

  const sliders = ['box-opacity', 'guide-level'].map((id) => {
    const input = area('#sliders').querySelector<HTMLInputElement>(`#${id}`)
    if (!input) throw new Error(`슬라이더가 없습니다: ${id}`)
    return { classes: [...input.classList], width: getComputedStyle(input).width, inlineWidth: input.style.width }
  })
  const genderContainer = area('#sliders').querySelector('#export-gender')?.parentElement
  if (!genderContainer) throw new Error('남녀 전환 컨테이너가 없습니다.')
  const gender = { classes: [...genderContainer.classList], width: getComputedStyle(genderContainer).width }

  await moveSlider('box-opacity', '75', '75%')
  await moveSlider('guide-level', '-12.5', '-12.5 dB')
  const numericValues = [...area('#sliders').querySelectorAll<HTMLInputElement>('input[type="number"]')].map((input) => input.value)
  button('#sliders', '내보내기').click()
  if (!exported) throw new Error('내보내기 값이 전달되지 않았습니다.')

  listPrepare.click(); detailPrepare.click(); exportPrepare.click(); rubyConfirm.click(); listRetry.click(); detailRetry.click()
  await waitFor(() => !area('#list-error').textContent?.includes('곡 목록을 불러오지 못했습니다.') && !area('#detail').textContent?.includes('곡을 불러오지 못했습니다.') && !area('#ruby').textContent?.includes('이 블록의 추정 확인'))
  return { initial, dateAsc, dateDesc, titleAsc, titleDesc, titleAscAgain, dateAscAgain, beforeTab, keyboardSelected, hiddenTab, reopenedTab, pendingStep, skippedStep, titles, sliders, gender, links, actions, listAttempts, detailAttempts, animationDuration, amberColor, numericValues, exported }
}

void run().then((result) => Object.assign(window, { uiTestResult: { result } })).catch((error: unknown) => Object.assign(window, { uiTestResult: { error: String(error) } }))
