import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@thewrong/ui/styles.css'
import '@/styles.css'
import '@/themes.css'
import { ko, LocaleProvider, ToastProvider } from '@thewrong/ui'
import type { ProjectCommand, RuntimeState, SidecarState } from '@shared/ipc'
import App from '@/App'
import { GpuFailureNotice } from '@/features/gpu/GpuFailureNotice'
import { createApi, type JobSnapshot, type Song } from '@/lib/api'
import { ModelsProvider } from '@/lib/modelsContext'
import { RuntimeProvider } from '@/lib/runtimeContext'
import { SidecarProvider } from '@/lib/sidecarContext'
import { modelOf, snapshot, songOf, timingBlock } from '../fixtures'

const OLD = 'http://127.0.0.1:41001'
const NEW = 'http://127.0.0.1:41002'
const failure = { kind: 'gpu' as const, cause: 'memory' as const, code: 2, name: 'NVIDIA GeForce RTX 3060', memory_bytes: 12 * 2 ** 30, driver: null, restart: true }
const failed: JobSnapshot = snapshot({ id: 'broken', status: 'failed', error: '실패: 그래픽카드 오류로 처리하지 못했어요.', detail: failure })
const base: Song = songOf({ id: 'test', title: '시험곡', status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, lyrics_block_count: 1 })
const block = timingBlock({ index: 0, key: 'a', text: '가나', show: 1, hide: 3, chars: [{ text: '가', start: 1.5, end: 2 }, { text: '나', start: 2, end: 2.5 }], auto_start: 1.5, auto_end: 2.5, output_start: 1.5, output_end: 2.5, allowed_end: 10 })
const requests: string[] = []
const events = new Map<string, Set<FakeEvents>>()

class FakeEvents extends EventTarget {
  static readonly CLOSED = 2
  readyState = 1
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(readonly url: string) {
    super()
    const id = /\/jobs\/([^/]+)\/events/.exec(url)?.[1] ?? ''
    events.set(id, new Set([...events.get(id) ?? [], this]))
    requests.push(`${new URL(url).origin} EVENTS ${id}`)
    queueMicrotask(() => {
      this.onopen?.()
      this.dispatchEvent(new MessageEvent('status', { data: JSON.stringify(snapshot({ id, status: 'running', stage: 'separate' })), lastEventId: '1' }))
    })
  }
  close() { this.readyState = 2 }
}
Object.assign(window, { EventSource: FakeEvents })

let songOnOld: Song = base
function answer(origin: string, method: string, address: URL): unknown {
  const route = `${method} ${address.pathname}`
  if (route === 'GET /songs/test') return origin === OLD ? songOnOld : base
  if (route === 'POST /projects/open') return { song: base, recovered: false, restored: false }
  if (route === 'GET /projects/recent' || route === 'GET /projects/legacy' || route === 'GET /jobs') return []
  if (route === 'GET /models') return [modelOf()]
  if (route === 'GET /songs/test/timing') return { blocks: [block] }
  if (route === 'GET /songs/test/waveform') {
    const points = Number(address.searchParams.get('points') ?? 2)
    return { duration: 10, start: Number(address.searchParams.get('start') ?? 0), end: Number(address.searchParams.get('end') ?? 10), points, values: Array.from({ length: points }, () => [-0.2, 0.2]) }
  }
  if (route === 'GET /songs/test/notes') return { notes: [], edited: false }
  if (route === 'GET /songs/test/lyrics/editor') return { text: '가나', language: 'ko', ruby: false, format: 'lines', blocks: [{ ruby: [] }] }
  if (route === 'PUT /songs/test/lyrics/editor') return base
  if (route === 'POST /lyrics/parse') return { blocks: [{ number: 1, original: '가나', pronunciation: '', translation: null, ruby: [], syllables: 2, pronunciation_syllables: 0, error: null }], format: 'lines', ruby: false, removed_sections: 0, removed_notes: 0 }
  if (route === 'POST /songs/test/make') return { job_id: origin === OLD ? 'broken' : 'again' }
  return undefined
}
let engine: string | null = OLD
window.fetch = async (input, init) => {
  const address = new URL(input instanceof Request ? input.url : String(input))
  const method = init?.method ?? 'GET'
  requests.push(`${address.origin} ${method} ${address.pathname}`)
  if (address.origin !== engine) throw new TypeError('Failed to fetch')
  if (address.pathname === '/visualizer/requests') return new Promise(() => {})
  const body = answer(address.origin, method, address)
  return body === undefined ? new Response('{"error":"없음"}', { status: 404 }) : new Response(JSON.stringify(body))
}

let command: ((value: ProjectCommand) => void) | undefined
let changeSidecar: ((state: SidecarState) => void) | undefined
const recoveries: string[] = []
const devices: string[] = []
const known: Record<string, unknown> = {
  platform: 'win32',
  getRuntime: async (): Promise<RuntimeState> => ({ status: 'ready', variant: 'cu132' }),
  getSidecar: async (): Promise<SidecarState> => ({ status: 'ready', baseUrl: OLD, token: 'old' }),
  onSidecar: (listener: typeof changeSidecar) => { changeSidecar = listener; return () => {} },
  onProjectCommand: (listener: typeof command) => { command = listener; return () => {} },
  getFolderSettings: async () => ({ projectFolder: '/tmp', exportFolder: '/tmp', suggested: { projectFolder: '/tmp', exportFolder: '/tmp' }, appExecutable: '', logPath: '' }),
  recoverSidecar: async (baseUrl: string) => {
    recoveries.push(baseUrl)
    return recoveries.length === 1 ? { ok: false, reason: 'busy' } : { ok: true }
  },
  changeRuntimeDevice: async (device: string) => { devices.push(device); return { ok: true } }
}
Object.defineProperty(window, 'thebooth', { value: new Proxy(known, { get: (target, name) => typeof name === 'string' && name in target ? target[name] : String(name).startsWith('on') ? () => () => {} : async () => null }) })

const waitFor = async (what: string, test: () => boolean) => {
  for (let attempt = 0; attempt < 400; attempt += 1) { if (test()) return; await new Promise((resolve) => setTimeout(resolve, 20)) }
  throw new Error(`기다리다 멈춤: ${what}\n${document.body.innerText.slice(0, 1500)}\n${requests.slice(-15).join('\n')}`)
}
const visible = (element: Element) => element.getClientRects().length > 0
const buttons = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].filter((item) => visible(item) && item.tabIndex >= 0 && (item.textContent?.trim() === name || item.getAttribute('aria-label') === name))
function press(name: string): { reachable: boolean } {
  const found = buttons(name).at(-1)
  if (!found) throw new Error(`버튼 없음: ${name}\n${document.body.innerText.slice(0, 1500)}`)
  const box = found.getBoundingClientRect()
  const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
  found.click()
  return { reachable: found.contains(top) }
}
const blockLabel = () => document.querySelector('button[aria-label^="1번째 블록 가나"]')?.getAttribute('aria-label') ?? null
const lyrics = () => document.querySelector<HTMLTextAreaElement>('#lyrics-text')
const shows = (text: string) => document.body.innerText.includes(text)

const root = document.getElementById('root')
if (!root) throw new Error('테스트 루트가 없습니다.')
createRoot(root).render(<StrictMode><LocaleProvider messages={ko}><ToastProvider><RuntimeProvider><SidecarProvider><ModelsProvider><App /><GpuFailureNotice /></ModelsProvider></SidecarProvider></RuntimeProvider></ToastProvider></LocaleProvider></StrictMode>)

const early = new URLSearchParams(window.location.search).has('early')
async function run() {
  await waitFor('시작 화면', () => Boolean(command) && requests.some((item) => item.endsWith('/projects/recent')))
  await new Promise((resolve) => setTimeout(resolve, 200))
  command!({ type: 'open-path', path: '/tmp/a.booth' })
  await waitFor('편집기', () => blockLabel() !== null)
  const original = blockLabel()
  const target = document.querySelector<HTMLButtonElement>('button[aria-label^="1번째 블록 가나"]')!
  target.focus()
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  await waitFor('타이밍 편집', () => blockLabel() !== original)
  const moved = blockLabel()
  const tab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((item) => item.textContent?.trim() === '가사')
  tab!.click()
  await waitFor('가사 편집 버튼', () => buttons('가사 편집').length > 0)
  press('가사 편집')
  await waitFor('가사 창', () => buttons('열기').length > 0 || lyrics() !== null)
  if (!lyrics()) press('열기')
  await waitFor('가사 입력칸', () => lyrics() !== null)
  const input = lyrics()!
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, '고치던 가사')
  input.dispatchEvent(new Event('input', { bubbles: true }))

  await createApi({ baseUrl: OLD, token: 'old' }).makeSong('test')
  await waitFor('작업 구독', () => events.has('broken'))
  await new Promise((resolve) => setTimeout(resolve, 50))
  songOnOld = { ...base, last_job: failed }
  for (const source of events.get('broken')!) source.dispatchEvent(new MessageEvent('failed', { data: JSON.stringify(failed), lastEventId: '2' }))
  await waitFor('토스트', () => buttons('자세히 보기').length > 0)
  await waitFor('자동 재시작', () => recoveries.length >= 2)
  await new Promise((resolve) => setTimeout(resolve, 1200))
  engine = null
  changeSidecar!({ status: 'starting' })
  await waitFor('엔진 준비 화면', () => !lyrics() || !visible(lyrics()!))
  const during = { block: blockLabel() !== null, toast: buttons('자세히 보기').length }
  if (early) press('자세히 보기')
  await new Promise((resolve) => setTimeout(resolve, 400))
  const before = requests.length
  engine = NEW
  changeSidecar!({ status: 'ready', baseUrl: NEW, token: 'new' })
  await waitFor('가사 창이 다시 보임', () => Boolean(lyrics() && visible(lyrics()!)))
  await new Promise((resolve) => setTimeout(resolve, 600))
  const reloaded = [...new Set(requests.slice(before).filter((item) => item.startsWith(NEW)))]
  const kept = { sameInput: lyrics() === input, text: lyrics()!.value, block: blockLabel() === moved, missing: shows('작업 기록을 찾을 수 없습니다') }
  const more = early ? null : press('자세히 보기')
  await waitFor('오류 창', () => buttons('CPU로 전환').length > 0)
  await new Promise((resolve) => setTimeout(resolve, 400))
  const dialog = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((item) => item.innerText.includes('CPU로 전환'))!
  const modal = dialog.innerText
  const switched = press('CPU로 전환')
  await waitFor('오류 창 닫힘', () => buttons('CPU로 전환').length === 0)
  const afterSwitch = { devices, lyrics: lyrics()?.value ?? null }
  const undo = [...document.querySelectorAll<HTMLButtonElement>('button[aria-label="실행 취소"]')][0]
  undo.click()
  await waitFor('실행 취소', () => blockLabel() === original)
  await waitFor('다시 정렬 버튼', () => buttons('저장하고 정렬').some((item) => !item.disabled))
  press('저장하고 정렬')
  await waitFor('새 엔진에서 다시 시도', () => requests.includes(`${NEW} EVENTS again`))
  return { during, kept, reloaded, more, modal, switched, afterSwitch, recoveries, oldAfterRestart: requests.slice(before).filter((item) => item.startsWith(OLD)) }
}
Object.assign(window, { runEngineRestart: run })
