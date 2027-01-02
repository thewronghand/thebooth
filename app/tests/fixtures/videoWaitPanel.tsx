import { createRoot } from 'react-dom/client'
import '@thewrong/ui/styles.css'
import '@/styles.css'
import '@/themes.css'
import { ko, LocaleProvider, ToastProvider } from '@thewrong/ui'
import type { ProjectCommand } from '@shared/ipc'
import App from '@/App'
import { ModelPullRunner } from '@/features/onboarding/ModelPullRunner'
import { onboardingQueue } from '@/features/onboarding/onboardingQueue'
import type { JobSnapshot, Song } from '@/lib/api'
import { ModelsProvider } from '@/lib/modelsContext'
import { RuntimeProvider } from '@/lib/runtimeContext'
import { SidecarProvider } from '@/lib/sidecarContext'
import { modelOf, snapshot, songOf, timingBlock } from '../fixtures'

const ENGINE = 'http://127.0.0.1:41001'
const song: Song = songOf({ id: 'test', title: '시험곡', status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, lyrics_block_count: 1 })
const block = timingBlock({ index: 0, key: 'a', text: '가나', show: 1, hide: 3, chars: [{ text: '가', start: 1.5, end: 2 }, { text: '나', start: 2, end: 2.5 }] })
const opens: unknown[] = []
const sources: FakeEvents[] = []
const pull = () => sources.find((item) => item.url.includes('/jobs/pull/') && item.readyState !== FakeEvents.CLOSED)

class FakeEvents extends EventTarget {
  static readonly CLOSED = 2
  readyState = 1
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(readonly url: string) {
    super()
    sources.push(this)
    queueMicrotask(() => { this.onopen?.(); this.send({ status: 'running', stage: 'download', progress: 0.4 }, 1) })
  }
  send(job: Partial<JobSnapshot>, sequence: number) { this.dispatchEvent(new MessageEvent(job.status === 'failed' ? 'failed' : 'status', { data: JSON.stringify(snapshot({ id: 'pull', kind: 'pull', ...job })), lastEventId: String(sequence) })) }
  close() { this.readyState = 2 }
}
Object.assign(window, { EventSource: FakeEvents })
onboardingQueue.request('ffmpeg')

function answer(route: string, address: URL, body: unknown): Response {
  const found: Record<string, unknown> = {
    'GET /songs/test': song, 'GET /projects/recent': [], 'GET /projects/legacy': [], 'GET /jobs': [],
    'GET /models': [modelOf(), modelOf({ id: 'ffmpeg-macos-arm64', arch: 'ffmpeg', purpose: 'tool', installed: false })],
    'POST /models/ffmpeg-macos-arm64/pull': { job_id: 'pull' },
    'GET /songs/test/timing': { blocks: [block] }, 'GET /songs/test/notes': { notes: [], edited: false },
    'GET /songs/test/lyrics/editor': { text: '가나', language: 'ko', ruby: false, format: 'lines', blocks: [{ ruby: [] }] },
    'POST /lyrics/parse': { blocks: [{ number: 1, original: '가나', pronunciation: '', translation: null, ruby: [], syllables: 2, pronunciation_syllables: 0, error: null }], format: 'lines', ruby: false, removed_sections: 0, removed_notes: 0 }
  }
  if (route === 'POST /projects/open') {
    opens.push(body)
    const deferred = typeof body === 'object' && body !== null && 'defer_video' in body
    return deferred && opens.length > 1
      ? new Response(JSON.stringify({ error: 'ffmpeg 없음', code: 'video_deferred', name: '아주 긴 이름의 영상 파일.mp4' }), { status: 409 })
      : new Response(JSON.stringify({ song, recovered: false, restored: false }))
  }
  if (route === 'GET /songs/test/waveform') {
    const points = Number(address.searchParams.get('points') ?? 2)
    return new Response(JSON.stringify({ duration: 10, start: Number(address.searchParams.get('start') ?? 0), end: Number(address.searchParams.get('end') ?? 10), points, values: Array.from({ length: points }, () => [-0.2, 0.2]) }))
  }
  return route in found ? new Response(JSON.stringify(found[route])) : new Response('{"error":"없음"}', { status: 404 })
}
window.fetch = async (input, init) => {
  const address = new URL(input instanceof Request ? input.url : String(input))
  if (address.pathname === '/visualizer/requests') return new Promise(() => {})
  return answer(`${init?.method ?? 'GET'} ${address.pathname}`, address, typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : null)
}

let command: ((value: ProjectCommand) => void) | undefined
const known: Record<string, unknown> = {
  platform: 'darwin',
  getRuntime: async () => ({ status: 'ready', variant: 'mps' }),
  getSidecar: async () => ({ status: 'ready', baseUrl: ENGINE, token: 't' }),
  onProjectCommand: (listener: typeof command) => { command = listener; return () => {} },
  getFolderSettings: async () => ({ projectFolder: '/tmp', exportFolder: '/tmp', suggested: { projectFolder: '/tmp', exportFolder: '/tmp' }, appExecutable: '', logPath: '' })
}
Object.defineProperty(window, 'thebooth', { value: new Proxy(known, { get: (target, name) => typeof name === 'string' && name in target ? target[name] : String(name).startsWith('on') ? () => () => {} : async () => null }) })

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const waitFor = async (what: string, test: () => boolean) => {
  for (let attempt = 0; attempt < 400; attempt += 1) { if (test()) return; await pause(20) }
  throw new Error(`기다리다 멈춤: ${what}\n${document.body.innerText.slice(0, 1500)}`)
}
const shown = (element: Element) => element.getClientRects().length > 0
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].filter((item) => shown(item) && (item.getAttribute('aria-label') === name || item.textContent?.trim() === name)).at(-1)
const panel = () => document.querySelector<HTMLElement>('section[aria-label="넣기를 기다리는 영상"]')
function onTop(element: Element | null | undefined): boolean {
  if (!element) return false
  const box = element.getBoundingClientRect()
  return element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
}
const screenBottom = (name: string) => document.querySelector(`[aria-label="${name}"]:is(section, [role="region"])`)!.getBoundingClientRect().bottom
function look(screen: string) {
  const box = panel()!.getBoundingClientRect()
  return { panel: onTop(panel()), cancel: onTop(panel()!.querySelector('button')), width: box.width, offCenter: Math.abs(box.left + box.width / 2 - window.innerWidth / 2), gap: box.top - screenBottom(screen), below: window.innerHeight - box.bottom, text: panel()!.innerText }
}

createRoot(document.getElementById('root')!).render(<LocaleProvider messages={ko}><ToastProvider><RuntimeProvider><SidecarProvider><ModelsProvider><ModelPullRunner /><App /></ModelsProvider></SidecarProvider></RuntimeProvider></ToastProvider></LocaleProvider>)

async function run() {
  await waitFor('받기 시작', () => Boolean(command && pull()))
  await pause(300)
  command!({ type: 'open-path', path: '/tmp/a.booth' })
  await waitFor('편집기', () => document.querySelector('button[aria-label^="1번째 블록 가나"]') !== null)
  command!({ type: 'open-path', path: '/tmp/b.booth' })
  await waitFor('기다림 패널', () => panel() !== null)
  await pause(300)
  const editor = look('편집')
  const stage = document.createElement('div')
  stage.dataset.stageFull = ''
  document.body.append(stage)
  await pause(300)
  const fullScreen = { shown: shown(panel()!), taken: window.innerHeight - screenBottom('편집') }
  stage.remove()
  await pause(300)
  const choice = (name: string) => [...document.querySelectorAll<HTMLElement>('[aria-label="화면 전환"] label')].find((item) => shown(item) && item.textContent?.trim() === name)
  choice('연습')!.click()
  await waitFor('연습 화면', () => document.querySelector('section[aria-label="연습"]') !== null)
  await pause(300)
  const practice = look('연습')
  choice('편집')!.click()
  await waitFor('편집 화면', () => document.querySelector('section[aria-label="연습"]') === null)
  ;[...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((item) => item.textContent?.trim() === '가사')!.click()
  await waitFor('가사 편집 버튼', () => button('가사 편집') !== undefined)
  button('가사 편집')!.click()
  await waitFor('창', () => document.querySelector('[role="dialog"]') !== null)
  await pause(500)
  const modal = { dialog: onTop(document.querySelector('[role="dialog"]')), panel: onTop(panel()) }
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await pause(300)
  if (document.body.innerText.includes('닫을까요?')) button('닫기')!.click()
  await waitFor('창 닫힘', () => document.querySelector('[role="dialog"]') === null)
  pull()!.send({ status: 'failed', error: '연결 끊김' }, 2)
  await waitFor('영상 없이 넣기', () => button('영상 없이 넣기') !== undefined)
  await pause(300)
  const failed = { withoutVideo: onTop(button('영상 없이 넣기')), resume: onTop(button('이어 받기')), text: panel()!.innerText }
  button('영상 없이 넣기')!.click()
  await waitFor('다시 열기', () => opens.length === 3 && panel() === null)
  await pause(300)
  return { editor, fullScreen, practice, modal, failed, opens, freed: window.innerHeight - screenBottom('편집') }
}
Object.assign(window, { runVideoWait: run })
