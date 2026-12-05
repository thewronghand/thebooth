import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deletedSongPath } from '@main/dataPaths'
import type { RuntimeState, SidecarState } from '@shared/ipc'

type QuitEvent = { preventDefault: () => void }
type IpcHandler = (event: unknown, ...args: unknown[]) => Promise<unknown>

async function createHarness(options: { quitBeforeReady?: boolean } = {}) {
  vi.resetModules()
  const handlers = new Map<string, IpcHandler>()
  const listeners = new Map<string, (event: QuitEvent) => void>()
  const messages: { channel: string; state: unknown }[] = []
  const engines: FakeSidecar[] = []
  const runtimeStart = vi.fn(async () => {})
  const runtimeCancel = vi.fn(async () => {})
  const quit = vi.fn()
  const trashItem = vi.fn(async () => {})
  const showOpenDialog = vi.fn(async () => ({ canceled: false, filePaths: ['/tmp/output'] }))
  const showMessageBox = vi.fn(async () => ({ response: 1, checkboxChecked: false }))
  let runtimeState: RuntimeState = { status: 'ready', variant: 'default' }
  let finishReady: () => void = () => {}
  const ready = options.quitBeforeReady ? new Promise<void>((resolve) => { finishReady = resolve }) : Promise.resolve()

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
    getState() { return runtimeState }
  }

  class FakeWindow {
    windowListeners = new Map<string, (event: QuitEvent) => void>()
    contentsListeners = new Map<string, () => void>()
    webContents = {
      mainFrame: { url: 'app://thebooth/index.html' },
      on: (event: string, listener: () => void) => { this.contentsListeners.set(event, listener) }, setWindowOpenHandler: vi.fn(),
      send: (channel: string, state: unknown) => { messages.push({ channel, state }) }
    }
    on(event: string, listener: (event: QuitEvent) => void) { this.windowListeners.set(event, listener) }
    close = vi.fn()
    setTitle = vi.fn()
    setDocumentEdited = vi.fn()
    setRepresentedFilename = vi.fn()
    isMinimized() { return false }
    restore = vi.fn()
    focus = vi.fn()
    isDestroyed() { return false }
    async loadURL() {}
  }
  const windows: FakeWindow[] = []
  vi.doMock('electron', () => ({
    app: {
      setName: vi.fn(), setPath: vi.fn(), getPath: () => '/tmp', getAppPath: () => '/tmp/app',
      requestSingleInstanceLock: () => true, whenReady: () => ready, isPackaged: true,
      on: (event: string, listener: (event: QuitEvent) => void) => { listeners.set(event, listener) }, quit
    },
    BrowserWindow: class extends FakeWindow { constructor() { super(); windows.push(this) } },
    Menu: { setApplicationMenu: vi.fn(), buildFromTemplate: vi.fn() },
    ipcMain: { handle: (channel: string, handler: IpcHandler) => { handlers.set(channel, handler) } },
    protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
    session: { defaultSession: { setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() } },
    dialog: { showOpenDialog, showMessageBox }, net: {}, shell: { trashItem }
  }))
  vi.doMock('@main/runtime', () => ({ RuntimeManager: FakeRuntime }))
  vi.doMock('@main/sidecar', () => ({ SidecarManager: FakeSidecar }))
  await import('@main/index')
  if (options.quitBeforeReady) {
    const beforeQuit = listeners.get('before-quit')
    if (!beforeQuit) throw new Error('종료 핸들러가 없습니다.')
    beforeQuit({ preventDefault: vi.fn() })
    finishReady()
    await vi.waitFor(() => { expect(windows).toHaveLength(1) })
  } else await vi.waitFor(() => { expect(engines).toHaveLength(1) })
  const window = windows[0]
  if (!window) throw new Error('테스트 창을 만들지 못했습니다.')
  const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame }
  const rebuild = handlers.get('runtime:rebuild')
  const beforeQuit = listeners.get('before-quit')
  if (!rebuild || !beforeQuit) throw new Error('종료 또는 재구성 핸들러가 없습니다.')
  const setRuntimeState = (value: RuntimeState) => { runtimeState = value }
  return { beforeQuit, engines, event, handlers, messages, quit, rebuild, runtimeCancel, runtimeStart, setRuntimeState, showMessageBox, showOpenDialog, trashItem, window, listeners }
}

afterEach(() => {
  vi.doUnmock('electron')
  vi.doUnmock('@main/runtime')
  vi.doUnmock('@main/sidecar')
  vi.resetModules()
  vi.unstubAllEnvs()
})

describe('곡 휴지통 IPC', () => {
  it('저장 폴더 선택은 렌더러 검증과 폴더 생성 옵션을 사용한다', async () => {
    const { handlers, event, showOpenDialog } = await createHarness()
    const open = handlers.get('folder:open')
    if (!open) throw new Error('폴더 선택 핸들러가 없습니다.')
    await expect(open(event)).resolves.toBe('/tmp/output')
    expect(showOpenDialog).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ properties: ['openDirectory', 'createDirectory'] }))
    await expect(open({ sender: {}, senderFrame: {} })).rejects.toThrow('허용되지 않은')
  })
  it('렌더러와 곡 id를 검사하고 지정된 삭제 폴더만 보낸다', async () => {
    const root = await mkdtemp(join(tmpdir(), 'thebooth-trash-test-'))
    vi.stubEnv('XDG_DATA_HOME', root)
    vi.stubEnv('WIN_PD_OVERRIDE_LOCAL_APPDATA', root)
    try {
      const { handlers, event, trashItem } = await createHarness()
      const trash = handlers.get('song:trash')
      if (!trash) throw new Error('곡 삭제 핸들러가 없습니다.')
      await expect(trash(event, '../outside')).rejects.toThrow('곡 id')
      await expect(trash({ sender: {}, senderFrame: {} }, '20261113-abcdef')).rejects.toThrow('허용되지 않은')
      await expect(trash(event, '20261113-abcdef')).rejects.toThrow()
      const path = deletedSongPath(process.platform, process.env, '/tmp', '20261113-abcdef')
      await mkdir(path, { recursive: true })
      await trash(event, '20261113-abcdef')
      expect(trashItem).toHaveBeenCalledOnce()
      expect(trashItem).toHaveBeenCalledWith(path)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('재구성 중 사이드카 수명주기', () => {
  it('준비 전에 종료가 시작되면 실행 환경을 시작하지 않는다', async () => {
    const { runtimeStart } = await createHarness({ quitBeforeReady: true })
    expect(runtimeStart).not.toHaveBeenCalled()
  })

  it('진행 중인 재시도를 기다리는 동안 종료하면 새 실행 환경을 시작하지 않는다', async () => {
    const { beforeQuit, engines, event, handlers, rebuild, runtimeStart, setRuntimeState } = await createHarness()
    let finishStart: () => void = () => {}
    runtimeStart.mockImplementationOnce(() => new Promise<void>((resolve) => { finishStart = resolve }))
    const rebuilding = rebuild(event)
    await vi.waitFor(() => { expect(engines[0].stop).toHaveBeenCalledOnce() })
    engines[0].finishStop()
    await vi.waitFor(() => { expect(runtimeStart).toHaveBeenCalledTimes(2) })
    const retry = handlers.get('runtime:retry')
    if (!retry) throw new Error('재시도 핸들러가 없습니다.')
    const pendingRetry = retry(event)
    setRuntimeState({ status: 'cancelled' })
    beforeQuit({ preventDefault: vi.fn() })
    const immediateRetry = retry(event)
    let returned = false
    void immediateRetry.then(() => { returned = true })
    await Promise.resolve()
    try { expect(returned).toBe(true) }
    finally { finishStart() }
    await rebuilding
    await pendingRetry
    await immediateRetry
    expect(runtimeStart).toHaveBeenCalledTimes(2)
  })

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

describe('저장 안 된 변경이 있을 때 창 닫기·종료 가로채기', () => {
  async function setup() {
    const harness = await createHarness()
    const call = async (channel: string, ...args: unknown[]) => {
      const handler = harness.handlers.get(channel)
      if (!handler) throw new Error(`${channel} 핸들러가 없습니다.`)
      return handler(harness.event, ...args)
    }
    const close = harness.window.windowListeners.get('close')
    if (!close) throw new Error('창 닫기 핸들러가 없습니다.')
    const commands = () => harness.messages.filter((message) => message.channel === 'project:command').map((message) => message.state)
    return { ...harness, call, close, commands }
  }

  it('dirty가 아니면 창 닫기·종료를 막지 않는다', async () => {
    const { beforeQuit, call, close, commands, runtimeCancel } = await setup()
    await call('project:window', { path: null, title: '노래', dirty: false })
    const closeEvent = { preventDefault: vi.fn() }
    close(closeEvent)
    expect(closeEvent.preventDefault).not.toHaveBeenCalled()
    beforeQuit({ preventDefault: vi.fn() })
    expect(runtimeCancel).toHaveBeenCalledOnce()
    expect(commands()).toEqual([])
  })

  it('dirty면 창 닫기를 막고 close-request를 보낸 뒤, 진행 IPC에서 창을 닫는다', async () => {
    const { call, close, commands, window, quit } = await setup()
    await call('project:window', { path: '/tmp/a.booth', title: null, dirty: true })
    const closeEvent = { preventDefault: vi.fn() }
    close(closeEvent)
    expect(closeEvent.preventDefault).toHaveBeenCalledOnce()
    expect(commands()).toEqual([{ type: 'close-request', reason: 'close' }])
    expect(window.close).not.toHaveBeenCalled()
    await call('project:close-proceed')
    expect(window.close).toHaveBeenCalledOnce()
    expect(quit).not.toHaveBeenCalled()
    const again = { preventDefault: vi.fn() }
    close(again)
    expect(again.preventDefault).not.toHaveBeenCalled()
  })

  it('dirty면 종료 요청을 막고 종료 정리를 시작하지 않으며, 진행 IPC에서 종료한다', async () => {
    const { beforeQuit, call, commands, quit, runtimeCancel, window } = await setup()
    await call('project:window', { path: null, title: null, dirty: true })
    beforeQuit({ preventDefault: vi.fn() })
    expect(runtimeCancel).not.toHaveBeenCalled()
    expect(commands()).toEqual([{ type: 'close-request', reason: 'quit' }])
    await call('project:close-proceed')
    expect(quit).toHaveBeenCalledOnce()
    expect(window.close).not.toHaveBeenCalled()
    beforeQuit({ preventDefault: vi.fn() })
    expect(runtimeCancel).toHaveBeenCalledOnce()
  })

  it('저장 완료로 dirty:false가 진행 IPC보다 먼저 와도 창을 닫는다', async () => {
    const { call, close, window } = await setup()
    await call('project:window', { path: null, title: null, dirty: true })
    close({ preventDefault: vi.fn() })
    await call('project:window', { path: '/tmp/a.booth', title: null, dirty: false })
    await call('project:close-proceed')
    expect(window.close).toHaveBeenCalledOnce()
  })

  it('취소 IPC 뒤 다시 닫으면 네이티브 창이 아니라 렌더러에 다시 묻는다', async () => {
    const { call, close, commands, showMessageBox, window } = await setup()
    await call('project:window', { path: null, title: null, dirty: true })
    close({ preventDefault: vi.fn() })
    await call('project:close-cancel')
    await call('project:close-proceed')
    expect(window.close).not.toHaveBeenCalled()
    const again = { preventDefault: vi.fn() }
    close(again)
    expect(again.preventDefault).toHaveBeenCalledOnce()
    expect(commands()).toEqual([{ type: 'close-request', reason: 'close' }, { type: 'close-request', reason: 'close' }])
    expect(showMessageBox).not.toHaveBeenCalled()
  })

  it('답을 기다리는 중 다시 닫으면 네이티브 확인 창을 띄우고, 취소면 그대로, 닫기면 닫는다', async () => {
    const { call, close, commands, showMessageBox, window } = await setup()
    await call('project:window', { path: null, title: null, dirty: true })
    close({ preventDefault: vi.fn() })
    const second = { preventDefault: vi.fn() }
    close(second)
    expect(second.preventDefault).toHaveBeenCalledOnce()
    await vi.waitFor(() => { expect(showMessageBox).toHaveBeenCalledOnce() })
    expect(showMessageBox).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ buttons: ['닫기', '취소'], defaultId: 1, cancelId: 1 }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(window.close).not.toHaveBeenCalled()
    showMessageBox.mockResolvedValueOnce({ response: 0, checkboxChecked: false })
    close({ preventDefault: vi.fn() })
    await vi.waitFor(() => { expect(window.close).toHaveBeenCalledOnce() })
    expect(commands()).toEqual([{ type: 'close-request', reason: 'close' }])
  })

  it('닫기 확인을 기다리는 중 종료가 오면 네이티브 확인 후 종료한다', async () => {
    const { beforeQuit, call, close, quit, runtimeCancel, showMessageBox, window } = await setup()
    await call('project:window', { path: null, title: null, dirty: true })
    close({ preventDefault: vi.fn() })
    showMessageBox.mockResolvedValueOnce({ response: 0, checkboxChecked: false })
    beforeQuit({ preventDefault: vi.fn() })
    expect(runtimeCancel).not.toHaveBeenCalled()
    await vi.waitFor(() => { expect(quit).toHaveBeenCalledOnce() })
    expect(window.close).not.toHaveBeenCalled()
  })

  it('렌더러가 다시 읽히면 dirty와 기다리던 요청을 비워 닫기를 막지 않는다', async () => {
    const { call, close, window } = await setup()
    await call('project:window', { path: null, title: null, dirty: true })
    close({ preventDefault: vi.fn() })
    window.contentsListeners.get('did-start-loading')?.()
    await call('project:close-proceed')
    expect(window.close).not.toHaveBeenCalled()
    const after = { preventDefault: vi.fn() }
    close(after)
    expect(after.preventDefault).not.toHaveBeenCalled()
  })

  it('요청 없이 온 진행 IPC는 아무것도 하지 않고, 창 상태 값을 검사한다', async () => {
    const { call, quit, window } = await setup()
    await call('project:close-proceed')
    expect(quit).not.toHaveBeenCalled()
    expect(window.close).not.toHaveBeenCalled()
    await expect(call('project:window', { path: 'relative.booth', title: null, dirty: true })).rejects.toThrow('창 상태')
    await call('project:window', { path: '/tmp/곡.booth', title: null, dirty: true })
    expect(window.setTitle).toHaveBeenLastCalledWith('곡.booth • - thebooth')
  })
})

describe('외부 .booth 열기 요청', () => {
  it('준비 전 요청은 보관했다가 준비 신호 때 보내고, 이후 요청은 바로 보낸다', async () => {
    const { event, handlers, listeners, messages } = await createHarness()
    const openFile = listeners.get('open-file') as unknown as ((event: QuitEvent, path: string) => void) | undefined
    const ready = handlers.get('project:ready')
    if (!openFile || !ready) throw new Error('열기 요청 핸들러가 없습니다.')
    const opened = () => messages.filter((message) => message.channel === 'project:command')
    openFile({ preventDefault: vi.fn() }, '/tmp/a.booth')
    openFile({ preventDefault: vi.fn() }, '/tmp/song.mp3')
    expect(opened()).toEqual([])
    await ready(event)
    expect(opened().map((message) => message.state)).toEqual([{ type: 'open-path', path: '/tmp/a.booth' }])
    openFile({ preventDefault: vi.fn() }, '/tmp/b.booth')
    expect(opened().at(-1)?.state).toEqual({ type: 'open-path', path: '/tmp/b.booth' })
  })
})

describe('외부 .booth 열기 요청 — 두 번째 인스턴스·다시 읽기', () => {
  it('second-instance는 첫 인자를 빼고 workingDirectory 기준으로 절대 경로를 만든다', async () => {
    const { event, handlers, listeners, messages } = await createHarness()
    const secondInstance = listeners.get('second-instance') as unknown as ((event: QuitEvent, argv: string[], cwd: string) => void) | undefined
    const ready = handlers.get('project:ready')
    if (!secondInstance || !ready) throw new Error('두 번째 인스턴스 핸들러가 없습니다.')
    await ready(event)
    secondInstance({ preventDefault: vi.fn() }, ['/work/first.booth', 'rel.booth', '--flag', '/abs/b.booth'], '/work')
    const opened = messages.filter((message) => message.channel === 'project:command').map((message) => message.state)
    expect(opened).toEqual([{ type: 'open-path', path: '/work/rel.booth' }, { type: 'open-path', path: '/abs/b.booth' }])
  })

  it('렌더러가 다시 읽히면(did-start-loading) 열기 요청을 다시 보관한다', async () => {
    const { event, handlers, listeners, messages, window } = await createHarness()
    const openFile = listeners.get('open-file') as unknown as ((event: QuitEvent, path: string) => void) | undefined
    const ready = handlers.get('project:ready')
    if (!openFile || !ready) throw new Error('열기 요청 핸들러가 없습니다.')
    const opened = () => messages.filter((message) => message.channel === 'project:command')
    await ready(event)
    window.contentsListeners.get('did-start-loading')?.()
    openFile({ preventDefault: vi.fn() }, '/tmp/c.booth')
    expect(opened()).toEqual([])
    await ready(event)
    expect(opened().map((message) => message.state)).toEqual([{ type: 'open-path', path: '/tmp/c.booth' }])
  })
})
