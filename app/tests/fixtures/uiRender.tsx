import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Modal } from '@thewrong/ui'
import '@thewrong/ui/styles.css'
import '@/styles.css'
import { ProgressBar } from '@/components/ProgressBar'
import { SongList } from '@/features/songs/SongList'
import { IconAction } from '@/features/songs/IconAction'
import { MakeModal } from '@/features/editor/MakeModal'
import type { Api, Song, SongSummary } from '@/lib/api'
import { ModelsProvider } from '@/lib/modelsContext'
import { SidecarProvider } from '@/lib/sidecarContext'

const base: SongSummary = { id: 'early', title: '다', added_at: '2026-11-13T09:00:00+09:00', unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null }
const songs: SongSummary[] = [base, { ...base, id: 'old', title: '나', added_at: '2026-11-12T00:00:00Z' }, { ...base, id: 'late', title: '가 10', added_at: '2026-11-13T12:00:00.10Z' }, { ...base, id: 'later', title: '가 2', added_at: '2026-11-13T12:00:00.9Z' }, { ...base, id: 'bad', title: '라', added_at: null, unreadable: true }]
const song: Song = { ...base, id: 'later', title: '가 2', background: null, source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }, make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null }
const opened: string[] = []
const deleted: string[] = []
const api = { listSongs: async () => songs, getSong: async () => song, deleteSong: async (id: string) => { deleted.push(id); return { deleted_path: '/tmp/song' } } } as unknown as Api
Object.defineProperty(window, 'thebooth', { value: { onSidecar: () => () => {}, getSidecar: async () => ({ status: 'ready', baseUrl: window.location.origin, token: 'test' }), trashSong: async () => {} } })
const root = document.getElementById('root')
if (!root) throw new Error('테스트 루트가 없습니다.')
createRoot(root).render(<><SidecarProvider><ModelsProvider><main id="list" style={{ width: 'min(calc(100vw - 64px), 960px)' }}><SongList api={api} onOpen={(id) => opened.push(id)} onPrepare={() => {}} /></main></ModelsProvider></SidecarProvider><div id="progress"><ProgressBar value={null} label="처리 진행률" /></div></>)
const waitFor = async (test: () => boolean) => { for (let i = 0; i < 500; i += 1) { if (test()) return; await new Promise((resolve) => setTimeout(resolve, 20)) }; throw new Error(`화면을 기다리는 중: ${test.toString()}`) }
const button = (name: string) => { const found = [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === name); if (!found) throw new Error(`버튼 없음: ${name}`); return found }
const rows = () => [...document.querySelectorAll('#list tbody tr')].map((row) => row.querySelector('td span[title]')?.getAttribute('title'))
async function run() {
  await waitFor(() => document.querySelectorAll('#list tbody tr').length === 5)
  const initial = rows()
  button('제목').click(); await waitFor(() => rows()[0] === '가 2'); const titleAsc = rows()
  button('제목').click(); await waitFor(() => rows()[0] === '라'); const titleDesc = rows()
  const list = document.querySelector<HTMLElement>('#list')!
  const table = list.querySelector<HTMLElement>('table')!
  const overflow = Math.max(0, table.getBoundingClientRect().right - list.getBoundingClientRect().right)
  const exportButton = list.querySelector<HTMLButtonElement>('button[aria-label="‘가 2’ 내보내기"]')!
  const deleteButton = list.querySelector<HTMLButtonElement>('button[aria-label="‘가 2’ 삭제"]')!
  const labels = [exportButton.getAttribute('aria-label'), deleteButton.getAttribute('aria-label')]
  const titles = [exportButton.getAttribute('title'), deleteButton.getAttribute('title')]
  const cell = deleteButton.closest('td')!.getBoundingClientRect()
  const iconOverflow = Math.max(0, deleteButton.getBoundingClientRect().right - cell.right, deleteButton.getBoundingClientRect().right - list.getBoundingClientRect().right)
  exportButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  const openedAfterEnter = [...opened]
  exportButton.click(); await waitFor(() => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].some((item) => item.textContent?.includes('출력 형식')))
  const openedAfterExport = [...opened]
  const exportDialog = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((item) => item.textContent?.includes('출력 형식'))
  const modalTitle = Boolean(exportDialog)
  await new Promise((resolve) => setTimeout(resolve, 350))
  const dialogRect = exportDialog!.getBoundingClientRect()
  const modalCenterError = Math.abs(dialogRect.left + dialogRect.width / 2 - window.innerWidth / 2)
  button('닫기').click(); await waitFor(() => !document.querySelector('[role="dialog"]'))
  deleteButton.click(); await waitFor(() => [...document.querySelectorAll('[role="dialog"]')].some((dialog) => dialog.textContent?.includes('이 곡을 삭제할까요?')))
  button('취소').click(); await waitFor(() => !document.querySelector('[role="dialog"]'))
  const openedAfterDelete = [...opened]
  exportButton.closest('tr')?.click(); await waitFor(() => opened.length === 1)
  const host = document.createElement('div'); document.body.appendChild(host)
  const makeRoot = createRoot(host)
  let back = false; let closed = false
  const unmade: Song = { ...song, has_lyrics: false, status: { separation: 'none', notes: 'none', alignment: 'none' } }
  makeRoot.render(<MakeModal api={{} as Api} song={unmade} models={[{ id: 'htdemucs', arch: 'htdemucs', purpose: 'vocal-separation', description: '', license: '', size: 1, installed: true, supported: true }]} visible mandatory pending={false} error={null} snapshot={null} job={{ snapshot: null, error: null, lastSequence: 0 }} onSaved={() => {}} onUpdate={async () => unmade} onMake={async () => true} onCancel={() => {}} onClose={() => { closed = true }} onBack={() => { back = true }} onPrepare={() => {}} onFinished={() => {}} />)
  await waitFor(() => [...document.querySelectorAll('[role="dialog"]')].some((dialog) => dialog.textContent?.includes('분리 모델')))
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await new Promise((resolve) => setTimeout(resolve, 50))
  const afterEscape = Boolean(document.querySelector('[role="dialog"]')) && !closed
  document.querySelector<HTMLElement>('.fixed.inset-0.z-overlay')?.click()
  await new Promise((resolve) => setTimeout(resolve, 50))
  const afterBackdrop = Boolean(document.querySelector('[role="dialog"]')) && !closed
  button('목록으로').click(); await waitFor(() => back)
  makeRoot.unmount(); host.remove()
  const preparationHost = document.createElement('div'); document.body.appendChild(preparationHost)
  const preparationRoot = createRoot(preparationHost)
  let reads = 0
  const lyricsApi = { getLyricsEditor: async () => { reads += 1; return { text: '', language: 'ko', ruby: false, format: 'lines', blocks: [] } }, parseLyrics: async (text: string) => ({ blocks: text ? [{ number: 1, original: text, pronunciation: '', translation: null, ruby: [], syllables: 1, pronunciation_syllables: 0, error: null }] : [], format: 'lines', ruby: false, removed_sections: 0, removed_notes: 0 }) } as unknown as Api
  function PreparationFixture() {
    const [visible, setVisible] = useState(true)
    return <><button type="button" onClick={() => setVisible(true)}>준비에서 돌아가기</button><MakeModal api={lyricsApi} song={unmade} models={[{ id: 'htdemucs', arch: 'htdemucs', purpose: 'vocal-separation', description: '', license: '', size: 1, installed: true, supported: true }]} visible={visible} mandatory pending={false} error={null} snapshot={null} job={{ snapshot: null, error: null, lastSequence: 0 }} onSaved={() => {}} onUpdate={async () => unmade} onMake={async () => true} onCancel={() => {}} onClose={() => {}} onBack={() => {}} onPrepare={() => setVisible(false)} onFinished={() => {}} /></>
  }
  preparationRoot.render(<PreparationFixture />)
  await waitFor(() => Boolean([...document.querySelectorAll('button')].find((item) => item.textContent?.trim() === '다음')))
  button('다음').click(); await waitFor(() => Boolean(document.querySelector('#lyrics-text')))
  const lyricInput = document.querySelector<HTMLTextAreaElement>('#lyrics-text')!
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(lyricInput, '저장 전 가사')
  lyricInput.dispatchEvent(new Event('input', { bubbles: true }))
  await waitFor(() => !button('만들기').disabled)
  button('만들기').click(); await waitFor(() => Boolean([...document.querySelectorAll('button')].find((item) => item.textContent?.trim() === '준비 화면')))
  button('준비 화면').click(); await waitFor(() => !document.querySelector('[role="dialog"]'))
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
  return { initial, titleAsc, titleDesc, overflow, iconOverflow, modalCenterError, labels, titles, openedAfterEnter, openedAfterExport, openedAfterDelete, opened, deleted, modalTitle, afterEscape, afterBackdrop, back, keptLyrics, seenKeys, escaped }
}
void run().then((result) => Object.assign(window, { uiTestResult: { result } })).catch((error: unknown) => Object.assign(window, { uiTestResult: { error: String(error) } }))
