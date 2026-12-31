import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AppWindow } from '@main/appWindow'
import { dataRoot } from '@main/dataPaths'
import { readDevice, saveDevice } from '@main/deviceChoice'
import type { RuntimeState } from '@shared/ipc'

const mocks = vi.hoisted(() => ({
  state: {} as unknown, refusal: vi.fn<() => Promise<'unsupported-gpu' | 'old-driver' | null>>(), choose: vi.fn(), start: vi.fn(async () => {}), stop: vi.fn(async () => {}), restart: vi.fn(async () => {})
}))
vi.mock('electron', () => ({ app: { getPath: () => '/tmp', getAppPath: () => '/tmp/app' } }))
vi.mock('@main/runtime', () => ({ RuntimeManager: class {
  paths = { executable: '/fake/thebooth', root: '/fake' }; env = {}
  start = mocks.start; chooseVariant = mocks.choose; gpuRefusal = mocks.refusal
  getState() { return mocks.state }
} }))
vi.mock('@main/sidecar', () => ({ SidecarManager: class {
  stop = mocks.stop; restart = mocks.restart
  getState() { return { status: 'starting' } }
} }))
import { Engine } from '@main/engine'

const REFUSED = { ok: false, reason: 'unsupported-gpu' }
let root: string
const runtimeRoot = () => join(dataRoot(process.platform, process.env, '/tmp'), 'runtime')
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'thebooth-engine-gpu-'))
  for (const key of ['XDG_DATA_HOME', 'WIN_PD_OVERRIDE_LOCAL_APPDATA']) vi.stubEnv(key, root)
  vi.clearAllMocks()
  mocks.refusal.mockResolvedValue('unsupported-gpu')
})
afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }) })

async function engineWith(state: RuntimeState): Promise<Engine> {
  mocks.state = state
  const window = { rendererUrl: 'app://thebooth/', send: vi.fn() } as unknown as AppWindow
  const engine = new Engine({ window, quitting: () => false, record: vi.fn() })
  await engine.startPackaged()
  mocks.restart.mockClear(); mocks.start.mockClear()
  return engine
}

it('지원하지 않는 카드면 GPU용으로 다시 구성하기 전에 거부하고 처리 엔진을 멈추지 않는다', async () => {
  const engine = await engineWith({ status: 'ready', variant: 'cpu' })
  expect(await engine.reconfigure('gpu')).toEqual(REFUSED)
  expect(mocks.stop).not.toHaveBeenCalled(); expect(mocks.choose).not.toHaveBeenCalled(); expect(mocks.start).not.toHaveBeenCalled()
  expect(await engine.reconfigure('cpu')).toEqual({ ok: true })
  expect(mocks.refusal).toHaveBeenCalledOnce()
})

it('GPU용이 깔려 있어도 지원하지 않는 카드면 GPU로 되돌리지 않고 저장도 재시작도 하지 않는다', async () => {
  const engine = await engineWith({ status: 'ready', variant: 'cu132' })
  await saveDevice(runtimeRoot(), 'cpu')
  expect(await engine.changeDevice('auto')).toEqual(REFUSED)
  expect(readDevice(runtimeRoot())).toBe('cpu'); expect(mocks.restart).not.toHaveBeenCalled()
  expect(await engine.changeDevice('cpu')).toEqual({ ok: true })
  expect(mocks.refusal).toHaveBeenCalledOnce()
})

it('지원하거나 읽지 못한 카드면 막지 않고, GPU용 설치가 아니면 조회하지 않는다', async () => {
  mocks.refusal.mockResolvedValue(null)
  const engine = await engineWith({ status: 'ready', variant: 'cu132' })
  expect(await engine.changeDevice('auto')).toEqual({ ok: true })
  expect(await engine.reconfigure('gpu')).toEqual({ ok: true })
  expect(mocks.choose).toHaveBeenCalledWith('gpu')
  mocks.refusal.mockClear()
  mocks.state = { status: 'ready', variant: 'default' }
  expect(await engine.changeDevice('auto')).toEqual({ ok: true })
  expect(mocks.refusal).not.toHaveBeenCalled()
})

it.each(['cu126', 'cu132'] as const)('드라이버가 오래됐으면 이유를 구분해 거부한다(깔린 것: %s)', async (variant) => {
  mocks.refusal.mockResolvedValue('old-driver')
  const engine = await engineWith({ status: 'ready', variant })
  await saveDevice(runtimeRoot(), 'cpu')
  expect(await engine.reconfigure('gpu')).toEqual({ ok: false, reason: 'old-driver' })
  expect(await engine.changeDevice('auto')).toEqual({ ok: false, reason: 'old-driver' })
  expect(readDevice(runtimeRoot())).toBe('cpu')
  expect(mocks.stop).not.toHaveBeenCalled(); expect(mocks.choose).not.toHaveBeenCalled(); expect(mocks.restart).not.toHaveBeenCalled()
})
