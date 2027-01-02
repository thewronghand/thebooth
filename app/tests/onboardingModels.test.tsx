import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Model, JobSnapshot } from '@/lib/api'
import type { SidecarState } from '@shared/ipc'
import type { useAlignerPull, useFfmpegProgress } from '@/features/onboarding/useModelPulls'
import type { Element, HookHarness } from './hookHarness'
import '@thewrong/ui'
import { modelOf, snapshot } from './fixtures'

const contexts = vi.hoisted(() => new Map<unknown, unknown>())
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness'), useContext: (context: unknown) => contexts.get(context) }))

const KEY = 'thebooth.onboarding.models.v1'
const FFMPEG = 'ffmpeg-macos-arm64'
const WHISPER = 'whisper-large-v3'

class FakeEvents {
  static CLOSED = 2
  static open = new Set<FakeEvents>()
  readyState = 1
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  private readonly handlers = new Map<string, (event: { data: string; lastEventId: string }) => void>()
  constructor(readonly url: string) { FakeEvents.open.add(this) }
  addEventListener(name: string, handler: (event: { data: string; lastEventId: string }) => void) { this.handlers.set(name, handler) }
  emit(name: string, job: JobSnapshot, sequence: number) { this.handlers.get(name)?.({ data: JSON.stringify(job), lastEventId: String(sequence) }) }
  close() { this.readyState = 2; FakeEvents.open.delete(this) }
}

class Engine {
  static count = 0
  readonly pulls: string[] = []
  readonly connection: Extract<SidecarState, { status: 'ready' }>
  private readonly jobs = new Map<string, { model: string; job: JobSnapshot }>()
  private sequence = 0
  modelReads = 0
  refuse: string | null = null
  brokenList = false
  holdList: Promise<void> | null = null
  hold: Promise<void> | null = null
  constructor(private readonly disk: Model[]) { Engine.count += 1; this.connection = { status: 'ready', baseUrl: `http://127.0.0.1:${41000 + Engine.count}`, token: 't' } }

  async answer(method: string, path: string): Promise<Response> {
    if (path === '/models') { this.modelReads += 1; await this.holdList; if (this.brokenList) return Response.json({ error: '목록을 읽을 수 없어요.' }, { status: 500 }); return Response.json(this.disk) }
    const pulled = /^\/models\/([^/]+)\/pull$/.exec(path)?.[1]
    if (method === 'POST' && pulled) {
      this.pulls.push(pulled)
      if (this.hold) await this.hold
      if (this.refuse === pulled) return Response.json({ error: '받을 수 없어요.' }, { status: 400 })
      const running = [...this.jobs.values()].find(({ model, job }) => model === pulled && (job.status === 'queued' || job.status === 'running'))
      if (running) return Response.json({ job_id: running.job.id })
      const id = `${pulled}-${Engine.count}-${this.pulls.length}`
      this.jobs.set(id, { model: pulled, job: snapshot({ id, kind: 'pull', created_at: '2027-01-02T10:00:00Z' }) })
      return Response.json({ job_id: id })
    }
    if (method === 'POST' && path.endsWith('/cancel')) return Response.json({ ok: true })
    return Response.json({ error: '없음' }, { status: 404 })
  }
  jobOf(model: string): JobSnapshot { return [...this.jobs.values()].filter((item) => item.model === model).at(-1)!.job }
  change(model: string, event: string, next: Partial<JobSnapshot>): void {
    const job = Object.assign(this.jobOf(model), next)
    if (job.status === 'done') this.disk.find((item) => item.id === model)!.installed = true
    this.sequence += 1
    for (const source of [...FakeEvents.open]) if (source.url.includes(job.id)) source.emit(event, job, this.sequence)
  }
}

let disk: Model[]
let engine: Engine | null
let stored: Map<string, string>
const mounted: HookHarness[] = []
beforeEach(() => {
  disk = [modelOf({ installed: false, size: 84025461 }), modelOf({ id: WHISPER, arch: 'whisper', installed: false }), modelOf({ id: 'ffmpeg-windows-x64', arch: 'ffmpeg', installed: false, supported: false }), modelOf({ id: FFMPEG, arch: 'ffmpeg', installed: false })]
  stored = new Map()
  FakeEvents.open.clear()
  vi.stubGlobal('EventSource', FakeEvents)
  vi.stubGlobal('window', { localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value) }, removeItem: (key: string) => { stored.delete(key) } } })
  vi.stubGlobal('fetch', async (input: URL, init?: RequestInit) => {
    if (!engine || input.origin !== engine.connection.baseUrl) throw new TypeError('Failed to fetch')
    return engine.answer(init?.method ?? 'GET', input.pathname)
  })
})
afterEach(() => { quit(); vi.unstubAllGlobals() })
function quit(): void { for (const harness of mounted.splice(0).reverse()) harness.unmount(); contexts.clear() }

async function launch() {
  quit()
  vi.resetModules()
  const { HookHarness: Harness } = await import('react') as unknown as typeof import('./hookHarness')
  const { ModelsProvider, useModels } = await import('@/lib/modelsContext')
  const sidecarContext = await import('@/lib/sidecarContext')
  const { ModelPullRunner } = await import('@/features/onboarding/ModelPullRunner')
  const { onboardingQueue } = await import('@/features/onboarding/onboardingQueue')
  const { useAlignerPull: readAligner, useFfmpegProgress: readProgress, useFfmpegPull, useModelPulls } = await import('@/features/onboarding/useModelPulls')
  const { alignWaits } = await import('@/features/onboarding/alignWaits')
  const { ModelSetup } = await import('@/features/onboarding/ModelSetup')
  const { StartModelStatus } = await import('@/features/onboarding/StartModelStatus')
  const { createApi } = await import('@/lib/api')
  engine = new Engine(disk)
  let connected: SidecarState = engine.connection
  let bridgeState: ((state: SidecarState) => void) | undefined
  Object.assign(window, { thebooth: { getSidecar: async () => connected, onSidecar: (listener: typeof bridgeState) => { bridgeState = listener; return () => {} } } })
  const seen = { pulls: {} as Record<string, string>, ffmpeg: { waiting: false, installed: null as unknown } }
  let refresh = async (): Promise<unknown> => undefined
  let setPullJob: (model: string, jobId: string) => void = () => undefined
  const provide = (node: ReactNode): void => {
    const element = node as Element
    if (!element?.props || !('value' in element.props)) return
    contexts.set(element.type, element.props.value)
    provide(element.props.children as ReactNode)
  }
  const views = [
    new Harness(() => sidecarContext.SidecarProvider({ children: null })),
    new Harness(() => ModelsProvider({ children: null })),
    new Harness(() => ModelPullRunner()),
    new Harness(() => { seen.pulls = Object.fromEntries(useModelPulls().pulls.map(({ name, phase }) => [name, phase.kind])); return null }),
    new Harness(() => { seen.ffmpeg = useFfmpegPull(); return null }),
    new Harness(() => { ({ refresh, setPullJob } = useModels()); return null })
  ]
  mounted.push(...views)
  async function settle(): Promise<void> {
    for (let turn = 0; turn < 12; turn += 1) {
      for (const view of mounted) { view.rerender(); await view.flush(); provide(view.tree) }
      await new Promise((resolve) => setImmediate(resolve))
    }
  }
  async function show(render: () => ReactNode): Promise<HookHarness> { const view = new Harness(render); mounted.push(view); await settle(); return view }
  await settle()
  return {
    queue: onboardingQueue, waits: alignWaits, seen, settle,
    reread: async () => { void refresh(); await settle() },
    begin: async () => { onboardingQueue.begin(['ffmpeg', 'htdemucs', WHISPER]); await settle() },
    cancel: async (model: string) => { await createApi(engine!.connection).cancelJob(engine!.jobOf(model).id); await settle() },
    change: async (model: string, event: string, next: Partial<JobSnapshot>) => { engine!.change(model, event, next); await settle() },
    restartEngine: async () => {
      connected = { status: 'starting' }; bridgeState!(connected); await settle()
      engine = new Engine(disk)
      connected = engine.connection; bridgeState!(connected); await settle()
    },
    status: (videoWait?: ReactNode) => show(() => StartModelStatus({ onPrepare: () => {}, videoWait })),
    progress: async () => { let seen = {} as ReturnType<typeof useFfmpegProgress>; await show(() => { seen = readProgress(); return null }); return () => seen },
    aligner: async () => { let seen = {} as ReturnType<typeof useAlignerPull>; await show(() => { seen = readAligner(); return null }); return () => seen },
    install: async (model: string) => { const { job_id: jobId } = await createApi(engine!.connection).pullModel(model); setPullJob(model, jobId); await settle() },
    setup: () => show(() => ModelSetup({ onStart: () => {} }))
  }
}

function texts(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(texts).join(' ')
  if (typeof node !== 'object' || node === null || !('props' in node)) return ''
  const element = node as Element
  if (typeof element.type === 'function' && ['ModelCard', 'PullProgress', 'FailedPull'].includes(element.type.name)) return texts((element.type as (props: unknown) => ReactNode)(element.props))
  return texts(element.props.children as ReactNode)
}
const pending = () => JSON.parse(stored.get(KEY) ?? '[]') as string[]

it('이미 쓰던 사용자는 모델이 없어도 아무것도 저절로 받지 않는다', async () => {
  const app = await launch()
  expect(engine!.modelReads).toBeGreaterThan(0)
  expect(engine!.pulls).toEqual([])
  await app.restartEngine()
  expect(engine!.pulls).toEqual([])
  expect(stored.has(KEY)).toBe(false)
  expect(texts((await app.status()).tree)).toContain('기본 분리 모델이 없습니다.')
})

it('ffmpeg, htdemucs, whisper 순서로 앞 요청의 답을 받은 뒤 다음을 요청한다', async () => {
  const app = await launch()
  let release = () => {}
  engine!.hold = new Promise((resolve) => { release = resolve })
  await app.begin()
  expect(engine!.pulls).toEqual([FFMPEG])
  release(); await app.settle()
  expect(engine!.pulls).toEqual([FFMPEG, 'htdemucs', WHISPER])
})

it('이미 있는 모델은 요청하지 않는다', async () => {
  disk.find((model) => model.id === FFMPEG)!.installed = true
  const app = await launch(); await app.begin()
  expect(engine!.pulls).toEqual(['htdemucs', WHISPER])
  expect(pending()).toEqual(['htdemucs', WHISPER])
})

it('화면 없이도 완료를 지켜봐 목록에서 빼고 모델 목록을 다시 읽으며, 앱을 다시 켜면 남은 것만 같은 순서로 이어 받는다', async () => {
  const app = await launch(); await app.begin()
  const reads = engine!.modelReads
  await app.change(FFMPEG, 'done', { status: 'done' })
  expect(engine!.modelReads).toBe(reads + 1)
  expect(pending()).toEqual(['htdemucs', WHISPER])
  await launch()
  expect(engine!.pulls).toEqual(['htdemucs', WHISPER])
})

it('엔진이 꺼지며 작업을 취소해도 사용자의 취소로 보지 않고 새 엔진에서 이어 받는다', async () => {
  const app = await launch(); await app.begin()
  await app.change(FFMPEG, 'message', { status: 'running', cancel_requested: true })
  await app.change('htdemucs', 'cancelled', { status: 'cancelled', cancel_requested: true })
  expect(pending()).toEqual(['ffmpeg', 'htdemucs', WHISPER])
  await app.restartEngine()
  expect(engine!.pulls).toEqual([FFMPEG, 'htdemucs', WHISPER])
})

it('사용자가 취소한 모델은 목록에서 빠져 다음에 저절로 받지 않는다', async () => {
  const app = await launch(); await app.begin()
  await app.cancel('htdemucs')
  await app.change('htdemucs', 'cancelled', { status: 'cancelled', cancel_requested: true })
  expect(pending()).toEqual(['ffmpeg', WHISPER])
  expect(texts((await app.status()).tree)).toContain('기본 분리 모델이 없습니다.')
  await launch()
  expect(engine!.pulls).toEqual([FFMPEG, WHISPER])
})

it('실패한 모델은 목록에 남아 시작 화면에 오류와 이어 받기가 보이고, 누르면 다시 요청한다', async () => {
  const app = await launch(); await app.begin()
  await app.change(FFMPEG, 'failed', { status: 'failed', error: '실패: 연결 끊김' })
  await app.change('htdemucs', 'progress', { status: 'running', stage: 'download', progress: 0.38 })
  expect(pending()).toContain('ffmpeg')
  const status = await app.status()
  const shown = texts(status.tree)
  for (const text of ['영상 처리 도구: 실패: 연결 끊김', '이어 받기', '보컬 분리 모델  받는 중', '38%']) expect(shown).toContain(text)
  expect(shown).not.toContain('기본 분리 모델이 없습니다.')
  const before = engine!.pulls.length
  app.queue.resume(); await app.settle()
  expect(engine!.pulls.slice(before)).toEqual([FFMPEG, 'htdemucs', WHISPER])
  expect(app.seen.pulls).toEqual({ ffmpeg: 'waiting', htdemucs: 'running', [WHISPER]: 'waiting' })
})

it('요청이 거절된 모델만 실패로 보이고 나머지는 계속 받으며, 이어 받으면 오류가 사라진다', async () => {
  const app = await launch()
  engine!.refuse = FFMPEG
  await app.begin()
  expect(engine!.pulls).toEqual([FFMPEG, 'htdemucs', WHISPER])
  expect(app.seen.pulls.ffmpeg).toBe('failed')
  engine!.refuse = null
  app.queue.resume(); await app.settle()
  expect(app.seen.pulls.ffmpeg).toBe('waiting')
})

it('모두 끝나면 시작 화면의 진행 표시가 사라진다', async () => {
  const app = await launch(); await app.begin()
  const status = await app.status()
  expect(texts(status.tree)).toContain('대기 중')
  for (const model of [FFMPEG, 'htdemucs', WHISPER]) await app.change(model, 'done', { status: 'done' })
  expect(stored.has(KEY)).toBe(false)
  expect(texts(status.tree).trim()).toBe('')
})

it('모델 받기 화면은 모델마다 이름·설명·크기와 상태를 보인다', async () => {
  const app = await launch(); await app.begin()
  await app.change(FFMPEG, 'done', { status: 'done' })
  await app.change('htdemucs', 'progress', { status: 'running', stage: 'download', progress: 0.38 })
  const shown = texts((await app.setup()).tree).replace(/\s+/g, ' ')
  expect(shown).toMatch(/영상 처리 ffmpeg .*영상을 읽고 만들어요 완료 보컬 분리 htdemucs · 84MB 노래에서 목소리를 빼요 38% 가사 맞추기 whisper-large-v3 .*가사를 노래에 맞춰요 대기 중 시작하기/)
})

it('편집기에 알리는 ffmpeg 상태는 받는 동안 기다림이고, 끝나면 그 받기 작업을 알린다', async () => {
  const app = await launch()
  expect(app.seen.ffmpeg).toEqual({ waiting: false, installed: null })
  await app.begin()
  expect(app.seen.ffmpeg).toEqual({ waiting: true, installed: null })
  await app.change(FFMPEG, 'failed', { status: 'failed', error: '실패' })
  expect(app.seen.ffmpeg).toEqual({ waiting: false, installed: null })
  app.queue.resume(); await app.settle()
  await app.change(FFMPEG, 'done', { status: 'done' })
  expect(app.seen.ffmpeg).toEqual({ waiting: false, installed: { id: engine!.jobOf(FFMPEG).id, at: '2027-01-02T10:00:00Z' } })
})

it('영상을 기다리다 이어 받으면, 목록에 없던 ffmpeg도 다시 요청하고 끝나면 완료로 알린다', async () => {
  const app = await launch()
  const progress = await app.progress()
  expect(progress()).toMatchObject({ waiting: false, phase: { kind: 'idle' } })
  progress().resume(); await app.settle()
  expect(engine!.pulls).toEqual([FFMPEG])
  expect(progress()).toMatchObject({ waiting: true, phase: { kind: 'waiting' } })
  await app.change(FFMPEG, 'failed', { status: 'failed', error: '끊김' })
  expect(progress()).toMatchObject({ waiting: true, phase: { kind: 'failed', message: '끊김' } })
  progress().resume(); await app.settle()
  expect(engine!.pulls).toEqual([FFMPEG, FFMPEG])
  await app.change(FFMPEG, 'done', { status: 'done' })
  expect(progress()).toMatchObject({ waiting: false, phase: { kind: 'done' } })
})

it('받지 못하고 남은 ffmpeg는 새로 넣는 영상도 기다리게 하고, 사용자가 취소한 ffmpeg는 기다리게 하지 않는다', async () => {
  const app = await launch(); await app.begin()
  const progress = await app.progress()
  await app.change(FFMPEG, 'failed', { status: 'failed', error: '끊김' })
  expect(progress()).toMatchObject({ waiting: true, phase: { kind: 'failed', message: '끊김' } })
  app.queue.drop('ffmpeg'); await app.settle()
  expect(progress().waiting).toBe(false)
})

it('시작 화면에서 영상이 기다리는 동안에는 ffmpeg 진행을 두 번 보이지 않는다', async () => {
  const app = await launch(); await app.begin()
  await app.change(FFMPEG, 'progress', { status: 'running', stage: 'download', progress: 0.2 })
  expect(texts((await app.status()).tree)).toContain('영상 처리 도구  받는 중')
  const shown = texts((await app.status('노래.mp4 기다림')).tree)
  expect(shown).toContain('노래.mp4 기다림')
  expect(shown).not.toContain('영상 처리 도구')
  expect(shown).toContain('보컬 분리 모델')
})

it('받은 직후 목록을 다시 읽는 동안에는 미설치로 깜빡이지 않고, 읽은 뒤 지우면 기본 모델 안내가 나오며 ffmpeg는 설치된 것으로 알리지 않는다', async () => {
  const app = await launch(); await app.begin()
  const progress = await app.progress()
  const status = await app.status()
  let release = () => {}
  engine!.holdList = new Promise((resolve) => { release = resolve })
  await app.change('htdemucs', 'done', { status: 'done' })
  await app.change(FFMPEG, 'done', { status: 'done' })
  expect(app.seen.pulls).toMatchObject({ ffmpeg: 'done', htdemucs: 'done' })
  expect(app.seen.ffmpeg.installed).not.toBeNull()
  release(); await app.settle()
  expect(app.seen.pulls).toMatchObject({ ffmpeg: 'done', htdemucs: 'done' })
  expect(app.seen.ffmpeg.installed).not.toBeNull()
  for (const model of disk) model.installed = false
  await app.reread()
  expect(app.seen.pulls).toMatchObject({ ffmpeg: 'idle', htdemucs: 'idle' })
  expect(texts(status.tree)).toContain('기본 분리 모델이 없습니다.')
  expect(app.seen.ffmpeg).toEqual({ waiting: false, installed: null })
  expect(progress()).toMatchObject({ waiting: false, phase: { kind: 'idle' } })
})

it('받은 직후 목록 읽기가 실패하면 받은 것으로 두고, 나중에 읽히면 그 목록을 따른다', async () => {
  const app = await launch(); await app.begin()
  engine!.brokenList = true
  await app.change('htdemucs', 'done', { status: 'done' })
  expect(app.seen.pulls.htdemucs).toBe('done')
  engine!.brokenList = false
  for (const model of disk) model.installed = false
  await app.reread()
  expect(app.seen.pulls.htdemucs).toBe('idle')
})

it('폴더를 저장하며 남긴 목록은 확인이 끝나기 전에는 받지 않고, 그 사이 앱을 다시 켜면 없는 것만 이어 받는다', async () => {
  disk.find((model) => model.id === FFMPEG)!.installed = true
  const app = await launch()
  app.queue.reserve(); await app.settle()
  expect(pending()).toEqual(['ffmpeg', 'htdemucs', WHISPER])
  expect(engine!.pulls).toEqual([])
  await launch()
  expect(engine!.pulls).toEqual(['htdemucs', WHISPER])
  for (const model of disk) model.installed = true
  stored.set(KEY, JSON.stringify(['ffmpeg', 'htdemucs', WHISPER]))
  await launch()
  expect(engine!.pulls).toEqual([])
  expect(stored.has(KEY)).toBe(false)
})

it('폴더 저장에 실패해 되돌리면 남긴 목록이 사라지고 아무것도 받지 않는다', async () => {
  const app = await launch()
  const undo = app.queue.reserve(); await app.settle()
  undo(); await app.settle()
  expect(stored.has(KEY)).toBe(false)
  expect(app.queue.getState()).toMatchObject({ pending: [], reserved: false })
  expect(engine!.pulls).toEqual([])
})

it.each(['온보딩', '환경 설정'])('%s에서 시작한 가사 모델 받기는 대기·진행·완료 동안 기다릴 수 있고, 실패하면 이어 받을 수 있다', async (from) => {
  const app = await launch()
  const aligner = await app.aligner()
  expect(aligner()).toMatchObject({ waitable: false, phase: { kind: 'idle' } })
  await (from === '온보딩' ? app.begin() : app.install(WHISPER))
  expect(aligner()).toMatchObject({ waitable: true, phase: { kind: 'waiting' } })
  await app.change(WHISPER, 'progress', { status: 'running', stage: 'download', progress: 0.62 })
  expect(aligner()).toMatchObject({ waitable: true, phase: { kind: 'running', progress: 0.62 } })
  app.waits.hold('song')
  await app.change(WHISPER, 'failed', { status: 'failed', error: '끊김' })
  expect(aligner()).toMatchObject({ waitable: false, phase: { kind: 'failed', message: '끊김' } })
  expect(app.waits.get().has('song')).toBe(true)
  aligner().resume(); await app.settle()
  expect(aligner()).toMatchObject({ waitable: true, phase: { kind: 'waiting' } })
  await app.change(WHISPER, 'done', { status: 'done' })
  expect(aligner()).toMatchObject({ waitable: true, phase: { kind: 'done' } })
  expect(app.waits.get().has('song')).toBe(true)
})

it('사용자가 가사 모델 받기를 취소하면 모든 곡의 기다림이 끝나고, 다른 모델을 취소하거나 엔진이 꺼지면 남는다', async () => {
  const app = await launch(); await app.begin()
  const aligner = await app.aligner()
  app.waits.hold('a'); app.waits.hold('b')
  await app.cancel('htdemucs')
  await app.change(WHISPER, 'cancelled', { status: 'cancelled', cancel_requested: true })
  await app.restartEngine()
  expect([...app.waits.get().keys()]).toEqual(['a', 'b'])
  await app.cancel(WHISPER)
  expect([...app.waits.get().keys()]).toEqual([])
  await app.change(WHISPER, 'message', { status: 'running', cancel_requested: true })
  expect(aligner().waitable).toBe(false)
})
