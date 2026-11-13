import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SidecarState } from '@shared/ipc'

type QuitEvent = { preventDefault: () => void }
type IpcHandler = (event: unknown) => Promise<void>

async function createHarness() {
  vi.resetModules()
  const handlers = new Map<string, IpcHandler>()
  const listeners = new Map<string, (event: QuitEvent) => void>()
  const messages: { channel: string; state: SidecarState }[] = []
  const engines: FakeSidecar[] = []
  const runtimeStart = vi.fn(async () => {})
  const runtimeCancel = vi.fn(async () => {})
  const quit = vi.fn()

  class FakeSidecar {
    state: SidecarState = { status: 'failed', message: '오류', stderrTail: [] }
    finishStop: () => void = () => {}
    stop = vi.fn(() => new Promise<void>((resolve) => { this.finishStop = resolve }))
    restart = vi.fn(async () => {})
    constructor(private readonly options: { onState: (state: SidecarState) => void }) { engines.push(this) }
    getState(): SidecarState { return this.state }
    emit(state: SidecarState): void { this.state = state; this.options.onState(state) }
  }

  class FakeRuntime {
    paths = { executable: '/fake/thebooth', root: '/fake/runtime' }
    env = {}
    start = runtimeStart
    cancel = runtimeCancel
    getState() { return { status: 'ready' as const, variant: 'default' as const } }
  }

  class FakeWindow {
    webContents = {
      mainFrame: { url: 'app://thebooth/index.html' },
      on: vi.fn(), setWindowOpenHandler: vi.fn(),
      send: (channel: string, state: SidecarState) => { messages.push({ channel, state }) }
    }
    isDestroyed() { return false }
    async loadURL() {}
  }
  const windows: FakeWindow[] = []
  vi.doMock('electron', () => ({
    app: {
      setName: vi.fn(), setPath: vi.fn(), getPath: () => '/tmp', getAppPath: () => '/tmp/app',
      requestSingleInstanceLock: () => true, whenReady: async () => {}, isPackaged: true,
      on: (event: string, listener: (event: QuitEvent) => void) => { listeners.set(event, listener) }, quit
    },
    BrowserWindow: class extends FakeWindow { constructor() { super(); windows.push(this) } },
    ipcMain: { handle: (channel: string, handler: IpcHandler) => { handlers.set(channel, handler) } },
    protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
    session: { defaultSession: { setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() } },
    dialog: {}, net: {}, shell: {}
  }))
  vi.doMock('@main/runtime', () => ({ RuntimeManager: FakeRuntime }))
  vi.doMock('@main/sidecar', () => ({ SidecarManager: FakeSidecar }))
  await import('@main/index')
  await vi.waitFor(() => { expect(engines).toHaveLength(1) })
  const window = windows[0]
  if (!window) throw new Error('테스트 창을 만들지 못했습니다.')
  const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame }
  const rebuild = handlers.get('runtime:rebuild')
  const beforeQuit = listeners.get('before-quit')
  if (!rebuild || !beforeQuit) throw new Error('종료 또는 재구성 핸들러가 없습니다.')
  return { beforeQuit, engines, event, messages, quit, rebuild, runtimeCancel, runtimeStart }
}

afterEach(() => {
  vi.doUnmock('electron')
  vi.doUnmock('@main/runtime')
  vi.doUnmock('@main/sidecar')
  vi.resetModules()
})

describe('재구성 중 사이드카 수명주기', () => {
  it('이전 매니저가 보낸 묵은 상태는 교체 전후 모두 무시한다', async () => {
    const { engines, event, messages, rebuild, runtimeStart } = await createHarness()
    const old = engines[0]
    const rebuilding = rebuild(event)
    await vi.waitFor(() => { expect(old.stop).toHaveBeenCalledOnce() })
    await expect(rebuild(event)).rejects.toThrow('실행 환경을 다시 구성할 수 없습니다.')
    expect(old.stop).toHaveBeenCalledOnce()
    const count = messages.length
    old.emit({ status: 'exited', code: 1, signal: null, stderrTail: [] })
    expect(messages).toHaveLength(count)
    old.finishStop()
    await rebuilding
    expect(runtimeStart).toHaveBeenLastCalledWith(true)
    expect(engines).toHaveLength(2)
    old.emit({ status: 'failed', message: '묵은 상태', stderrTail: [] })
    expect(messages).toHaveLength(count)
    engines[1].emit({ status: 'ready', baseUrl: 'http://127.0.0.1:1', token: 'new' })
    expect(messages.at(-1)?.state).toMatchObject({ status: 'ready', token: 'new' })
  })

  it('재구성 중 종료하면 이전 사이드카의 stop이 끝날 때까지 기다린다', async () => {
    const { beforeQuit, engines, event, quit, rebuild, runtimeCancel } = await createHarness()
    const old = engines[0]
    const rebuilding = rebuild(event)
    await vi.waitFor(() => { expect(old.stop).toHaveBeenCalledOnce() })
    const preventDefault = vi.fn()
    beforeQuit({ preventDefault })
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(runtimeCancel).toHaveBeenCalledOnce()
    // 마이크로태스크 몇 틱으로는 대기 누락 회귀를 잡지 못한다(변이로 확인) — 실제 시간을 흘려보낸다.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(quit).not.toHaveBeenCalled()
    old.finishStop()
    await rebuilding
    await vi.waitFor(() => { expect(quit).toHaveBeenCalledOnce() })
    expect(engines).toHaveLength(1)
  })
})
