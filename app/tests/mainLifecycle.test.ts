import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { dataRoot, deletedSongPath } from '@main/dataPaths'
import { ROUNDING_SLACK } from '@main/windowLayout'
import type { ErrorReport } from '@shared/errorReport'
import type { RuntimeState, SidecarState } from '@shared/ipc'
import { FOLDER_MISSING, writeBlockedMessage } from '@shared/writeAccess'

type QuitEvent = { preventDefault: () => void }
type IpcHandler = (event: unknown, ...args: unknown[]) => Promise<unknown>

const userDataFolders: string[] = []

async function createHarness(options: { quitBeforeReady?: boolean; crashBeforeReady?: boolean; documents?: string; userData?: string } = {}) {
  vi.resetModules()
  const userData = options.userData ?? await mkdtemp(join(tmpdir(), 'thebooth-userdata-'))
  if (!options.userData) userDataFolders.push(userData)
  for (const key of ['XDG_DATA_HOME', 'WIN_PD_OVERRIDE_LOCAL_APPDATA']) {
    if (!process.env[key]?.startsWith(tmpdir())) vi.stubEnv(key, userData)
  }
  const handlers = new Map<string, IpcHandler>()
  const listeners = new Map<string, (event: QuitEvent) => void>()
  const messages: { channel: string; state: unknown }[] = []
  const engines: FakeSidecar[] = []
  const runtimeStart = vi.fn(async () => {})
  const runtimeCancel = vi.fn(async () => {})
  const chooseVariant = vi.fn()
  const openExternal = vi.fn(async () => {})
  const quit = vi.fn()
  const writeText = vi.fn()
  const sendReport = vi.fn()
  const sendLaunch = vi.fn()
  const trashItem = vi.fn(async () => {})
  const showOpenDialog = vi.fn(async () => ({ canceled: false, filePaths: ['/tmp/output'] }))
  const showMessageBox = vi.fn(async () => ({ response: 1, checkboxChecked: false }))
  const showSaveDialog = vi.fn(async (): Promise<{ canceled: boolean; filePath?: string }> => ({ canceled: true }))
  const addRecentDocument = vi.fn()
  const setAppIcon = vi.fn()
  const permissionRequest = vi.fn()
  const permissionCheck = vi.fn()
  const askForMediaAccess = vi.fn(async () => true)
  let runtimeState: RuntimeState = { status: 'ready', variant: 'default' }
  let finishReady: () => void = () => {}
  const ready = options.quitBeforeReady ? new Promise<void>((resolve) => { finishReady = resolve }) : Promise.resolve()

  class FakeSidecar {
    state: SidecarState = { status: 'failed', message: '오류', stderrTail: [] }
    finishStop: () => void = () => {}
    stop = vi.fn(() => new Promise<void>((resolve) => { this.finishStop = resolve }))
    restart = vi.fn(async () => {})
    constructor(readonly options: { onState: (state: SidecarState) => void; device?: () => string }) { engines.push(this) }
    getState(): SidecarState { return this.state }
    emit(state: SidecarState): void { this.state = state; this.options.onState(state) }
  }

  class FakeRuntime {
    paths = { executable: '/fake/thebooth', root: '/fake/runtime' }
    env = {}
    start = runtimeStart
    cancel = runtimeCancel
    chooseVariant = chooseVariant
    getState() { return runtimeState }
  }

  class FakeWindow {
    windowListeners = new Map<string, (event: QuitEvent) => void>()
    contentsListeners = new Map<string, (event?: unknown, details?: { reason: string }) => void>()
    webContents = {
      mainFrame: { url: 'app://thebooth/index.html' },
      on: (event: string, listener: (event?: unknown, details?: { reason: string }) => void) => {
        const earlier = this.contentsListeners.get(event)
        this.contentsListeners.set(event, (...args) => { earlier?.(...args); listener(...args) })
      }, reload: vi.fn(), setWindowOpenHandler: vi.fn(),
      send: (channel: string, state: unknown) => { messages.push({ channel, state }) },
      getZoomFactor: vi.fn(() => 1)
    }
    on(event: string, listener: (event: QuitEvent) => void) { this.windowListeners.set(event, listener) }
    close = vi.fn()
    setTitle = vi.fn()
    setIcon = setAppIcon
    setDocumentEdited = vi.fn()
    setRepresentedFilename = vi.fn()
    isMinimized() { return false }
    restore = vi.fn()
    focus = vi.fn()
    isDestroyed() { return false }
    async loadURL() {}
    visible = false
    bounds = { x: 0, y: 0, width: 460, height: 560 }
    isVisible() { return this.visible }
    show = vi.fn(() => { this.visible = true })
    getBounds() { return this.bounds }
    getContentBounds() { return this.bounds }
    getNormalBounds() { return this.bounds }
    isMaximized() { return false }
    isFullScreen() { return false }
    maximize = vi.fn()
    unmaximize = vi.fn()
    setFullScreen = vi.fn()
    once = vi.fn()
    setMinimumSize = vi.fn()
    setResizable = vi.fn()
    setMaximizable = vi.fn()
    setFullScreenable = vi.fn()
    setBounds = vi.fn((bounds: { x: number; y: number; width: number; height: number }) => { this.bounds = bounds })
  }
  const windows: FakeWindow[] = []
  const exit = vi.fn()
  const showErrorBox = vi.fn()
  const watchProcess = vi.fn<(record: (report: ErrorReport) => void, onBroken: () => void) => void>()
  const updaters: FakeUpdater[] = []
  const splashListeners = new Map<string, () => void>()
  const splash = { close: vi.fn(), focus: vi.fn(), isDestroyed: vi.fn(() => false), on: (event: string, listener: () => void) => { splashListeners.set(event, listener) } }
  vi.doMock('electron', () => ({
    app: {
      setName: vi.fn(), setPath: vi.fn(), getPath: (name: string) => name === 'documents' && options.documents ? options.documents : name === 'userData' ? userData : '/tmp', getAppPath: () => '/tmp/app', getVersion: () => '0.1.0', addRecentDocument,
      requestSingleInstanceLock: () => true, isReady: () => options.crashBeforeReady !== true, exit, whenReady: () => ready, isPackaged: true, dock: { setIcon: setAppIcon },
      on: (event: string, listener: (event: QuitEvent) => void) => { listeners.set(event, listener) }, quit
    },
    nativeImage: { createFromBitmap: () => 'dots', createFromDataURL: () => 'default', createEmpty: () => 'default' },
    BrowserWindow: class extends FakeWindow { constructor() { super(); windows.push(this) } },
    Menu: { setApplicationMenu: vi.fn(), buildFromTemplate: vi.fn() },
    clipboard: { writeText },
    ipcMain: { handle: (channel: string, handler: IpcHandler) => { handlers.set(channel, handler) } },
    protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
    session: { defaultSession: { setPermissionRequestHandler: permissionRequest, setPermissionCheckHandler: permissionCheck } },
    dialog: { showErrorBox, showOpenDialog, showMessageBox, showSaveDialog }, net: {}, systemPreferences: { askForMediaAccess }, shell: { trashItem, openExternal },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }), getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) }
  }))
  class FakeUpdater {
    check = vi.fn(async () => {})
    download = vi.fn(async () => {})
    install = vi.fn(async () => {})
    dismiss = vi.fn()
    cancelInstall = vi.fn()
    launchPending = vi.fn()
    stop = vi.fn()
    getState() { return { status: 'idle' } }
    constructor() { updaters.push(this) }
  }
  vi.doMock('@main/updater', () => ({ Updater: FakeUpdater }))
  const phone = { start: vi.fn(async () => {}), stop: vi.fn() }
  vi.doMock('@main/phoneSender', async (original) => ({ ...await original<typeof import('@main/phoneSender')>(), PhoneSender: class { start = phone.start; stop = phone.stop } }))
  vi.doMock('@main/updateRelease', () => ({ updateAssetName: () => 'thebooth-update' }))
  vi.doMock('@main/splash', () => ({ createSplash: vi.fn(() => splash) }))
  vi.doMock('@main/processErrors', async (original) => ({ ...await original<typeof import('@main/processErrors')>(), watchProcess }))
  vi.doMock('@main/systemInfo', () => ({ systemName: () => 'macOS', systemVersion: () => '26.5' }))
  vi.doMock('@main/sentry', () => ({ SENTRY_DSN: 'https://key@example.com/1', createSentrySender: () => ({ sendReport, sendLaunch }) }))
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
  return { exit, showErrorBox, watchProcess, writeText, sendReport, sendLaunch, setAppIcon, askForMediaAccess, permissionRequest, permissionCheck, splash, splashListeners, addRecentDocument, beforeQuit, chooseVariant, openExternal, engines, event, handlers, messages, phone, quit, rebuild, runtimeCancel, runtimeStart, setRuntimeState, showMessageBox, showOpenDialog, showSaveDialog, trashItem, updaters, window, listeners }
}

afterEach(async () => {
  for (const path of userDataFolders.splice(0)) await rm(path, { recursive: true, force: true })
  vi.doUnmock('electron')
  vi.doUnmock('@main/processErrors')
  vi.doUnmock('@main/systemInfo')
  vi.doUnmock('@main/sentry')
  vi.doUnmock('@main/runtime')
  vi.doUnmock('@main/sidecar')
  vi.doUnmock('@main/splash')
  vi.doUnmock('@main/updater')
  vi.doUnmock('@main/updateRelease')
  vi.doUnmock('@main/phoneSender')
  vi.resetModules()
  vi.unstubAllEnvs()
})

describe('권한 요청', () => {
  it('앱 화면의 전체 화면만 허용하고 나머지 권한과 다른 출처는 거부한다', async () => {
    const { permissionRequest, permissionCheck } = await createHarness()
    const request = permissionRequest.mock.calls[0]?.[0] as (contents: unknown, permission: string, callback: (allowed: boolean) => void, details: { requestingUrl: string }) => void
    const check = permissionCheck.mock.calls[0]?.[0] as (contents: unknown, permission: string, origin: string, details: { mediaType?: string }) => boolean
    const answer = (permission: string, requestingUrl: string) => { let allowed: boolean | undefined; request({}, permission, (value) => { allowed = value }, { requestingUrl }); return allowed }
    expect(answer('fullscreen', 'app://thebooth/index.html')).toBe(true)
    expect(answer('fullscreen', 'https://example.com/')).toBe(false)
    expect(answer('media', 'app://thebooth/index.html')).toBe(false)
    expect(check({}, 'fullscreen', 'app://thebooth', {})).toBe(true)
    expect(check({}, 'automatic-fullscreen', 'app://thebooth', {})).toBe(false)
    expect(check({}, 'fullscreen', 'https://example.com', {})).toBe(false)
  })

  it('마이크만 허용하고, macOS에서는 시스템 허용 결과를 따른다', async () => {
    const { askForMediaAccess, permissionRequest, permissionCheck } = await createHarness()
    const request = permissionRequest.mock.calls[0]?.[0] as (contents: unknown, permission: string, callback: (allowed: boolean) => void, details: object) => void
    const check = permissionCheck.mock.calls[0]?.[0] as (contents: unknown, permission: string, origin: string, details: { mediaType?: string }) => boolean
    const answer = (mediaTypes: string[]) => new Promise<boolean>((resolve) => request({}, 'media', resolve, { requestingUrl: 'app://thebooth/index.html', mediaTypes }))
    expect(await answer(['video'])).toBe(false); expect(await answer(['audio', 'video'])).toBe(false)
    expect(askForMediaAccess).not.toHaveBeenCalled()
    expect(await answer(['audio'])).toBe(true)
    askForMediaAccess.mockResolvedValue(false)
    expect(await answer(['audio'])).toBe(process.platform !== 'darwin')
    expect(check({}, 'media', 'app://thebooth', { mediaType: 'audio' })).toBe(true); expect(check({}, 'media', 'app://thebooth', { mediaType: 'video' })).toBe(false)
  })
})

describe('폰으로 보내기 IPC', () => {
  it('앱 화면이 고른 연습 파일만 보낸다', async () => {
    const { handlers, event, phone } = await createHarness()
    const start = handlers.get('phone-send:start')!
    await expect(start({ sender: {}, senderFrame: {} }, '/tmp/곡.boothplay')).rejects.toThrow('허용되지 않은')
    await expect(start(event, '/tmp/곡.booth')).rejects.toThrow('절대 경로')
    expect(phone.start).not.toHaveBeenCalled()
    await start(event, '/tmp/곡.boothplay')
    expect(phone.start).toHaveBeenCalledWith('/tmp/곡.boothplay')
  })

  it('창을 닫거나 화면을 다시 읽거나 앱을 끝내면 닫고, 끝낸 뒤에는 열지 않는다', async () => {
    const { handlers, event, phone, window, beforeQuit, listeners } = await createHarness()
    phone.stop.mockClear()
    await handlers.get('phone-send:stop')!(event); expect(phone.stop).toHaveBeenCalledTimes(1)
    window.contentsListeners.get('did-start-loading')!(); expect(phone.stop).toHaveBeenCalledTimes(2)
    window.contentsListeners.get('render-process-gone')!({}, { reason: 'clean-exit' }); expect(phone.stop).toHaveBeenCalledTimes(3)
    listeners.get('window-all-closed')!({ preventDefault: () => {} }); expect(phone.stop).toHaveBeenCalledTimes(4)
    beforeQuit({ preventDefault: () => {} }); expect(phone.stop).toHaveBeenCalledTimes(5)
    await handlers.get('phone-send:start')!(event, '/tmp/곡.boothplay')
    expect(phone.start).not.toHaveBeenCalled()
  })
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

describe('환경 설정의 실행 환경 재구성·외부 링크 IPC', () => {
  it('고른 실행 환경을 기록하게 한 뒤 살아 있는 처리 엔진도 멈추고 강제로 다시 구성한다', async () => {
    const { chooseVariant, engines, event, handlers, runtimeStart } = await createHarness()
    const reconfigure = handlers.get('runtime:reconfigure')
    if (!reconfigure) throw new Error('재구성 핸들러가 없습니다.')
    const choice = process.platform === 'win32' ? 'cpu' : 'default'
    engines[0].state = { status: 'ready', baseUrl: 'http://127.0.0.1:1', token: 'old' }
    const fetchJobs = vi.fn(async () => new Response(JSON.stringify([{ id: 'a', status: 'done' }, { id: 'b', status: 'failed' }])))
    vi.stubGlobal('fetch', fetchJobs)
    try {
      const running = reconfigure(event, choice)
      await vi.waitFor(() => { expect(engines[0].stop).toHaveBeenCalledOnce() })
      expect(fetchJobs).toHaveBeenCalledWith('http://127.0.0.1:1/jobs', expect.objectContaining({ headers: { Authorization: 'Bearer old' } }))
      expect(chooseVariant).not.toHaveBeenCalled()
      engines[0].finishStop()
      await expect(running).resolves.toEqual({ ok: true })
      expect(chooseVariant).toHaveBeenCalledWith(choice)
      expect(runtimeStart).toHaveBeenLastCalledWith(true)
      expect(engines).toHaveLength(2)
    } finally { vi.unstubAllGlobals() }
  })

  it('처리 엔진에 대기·진행 중인 작업이 있거나 확인하지 못하면 재구성을 거부한다', async () => {
    const { chooseVariant, engines, event, handlers, runtimeStart } = await createHarness()
    const reconfigure = handlers.get('runtime:reconfigure')!
    const choice = process.platform === 'win32' ? 'cpu' : 'default'
    engines[0].state = { status: 'ready', baseUrl: 'http://127.0.0.1:1', token: 'old' }
    try {
      for (const status of ['queued', 'running']) {
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([{ id: 'a', status: 'done' }, { id: 'b', status }]))))
        await expect(reconfigure(event, choice)).resolves.toEqual({ ok: false, reason: 'busy' })
      }
      vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('연결 거부') }))
      await expect(reconfigure(event, choice)).resolves.toEqual({ ok: false, reason: 'jobs-unknown' })
      vi.stubGlobal('fetch', vi.fn(async () => new Response('[]', { status: 401 })))
      await expect(reconfigure(event, choice)).resolves.toEqual({ ok: false, reason: 'jobs-unknown' })
    } finally { vi.unstubAllGlobals() }
    expect(engines[0].stop).not.toHaveBeenCalled()
    expect(chooseVariant).not.toHaveBeenCalled()
    expect(runtimeStart).toHaveBeenCalledOnce()
  })

  it('작업 확인을 기다리는 동안 들어온 두 번째 재구성 요청은 거부하고, 끝나면 다시 받는다', async () => {
    const { chooseVariant, engines, event, handlers } = await createHarness()
    const reconfigure = handlers.get('runtime:reconfigure')!
    const choice = process.platform === 'win32' ? 'cpu' : 'default'
    engines[0].state = { status: 'ready', baseUrl: 'http://127.0.0.1:1', token: 'old' }
    let answer: (response: Response) => void = () => {}
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { answer = resolve })))
    try {
      const first = reconfigure(event, choice)
      await expect(reconfigure(event, choice)).resolves.toEqual({ ok: false, reason: 'in-progress' })
      answer(new Response(JSON.stringify([{ id: 'a', status: 'running' }])))
      await expect(first).resolves.toEqual({ ok: false, reason: 'busy' })
      vi.stubGlobal('fetch', vi.fn(async () => new Response('[]')))
      const second = reconfigure(event, choice)
      await vi.waitFor(() => { expect(engines[0].stop).toHaveBeenCalledOnce() })
      engines[0].finishStop()
      await expect(second).resolves.toEqual({ ok: true })
      expect(chooseVariant).toHaveBeenCalledOnce()
    } finally { vi.unstubAllGlobals() }
  })

  it('처리 엔진을 멈추지 못하면 고른 실행 환경을 넘기지 않는다(다음 구성에 남지 않음)', async () => {
    const { chooseVariant, engines, event, handlers, runtimeStart } = await createHarness()
    const reconfigure = handlers.get('runtime:reconfigure')!
    const choice = process.platform === 'win32' ? 'cpu' : 'default'
    engines[0].stop.mockRejectedValueOnce(new Error('멈춤 실패'))
    await expect(reconfigure(event, choice)).rejects.toThrow('멈춤 실패')
    expect(chooseVariant).not.toHaveBeenCalled()
    expect(runtimeStart).toHaveBeenCalledOnce()
  })

  it('실패·취소 뒤 다시 시도는 고른 실행 환경을 넘겨 구성하고, 지원하지 않는 값은 거부한다', async () => {
    const { chooseVariant, event, handlers, messages, runtimeStart, setRuntimeState } = await createHarness()
    const retry = handlers.get('runtime:retry')!
    const choice = process.platform === 'win32' ? 'cpu' : 'default'
    messages.splice(0)
    await retry(event, choice)
    expect(chooseVariant).not.toHaveBeenCalled()
    expect(messages).toEqual([{ channel: 'runtime:state', state: { status: 'ready', variant: 'default' } }])
    setRuntimeState({ status: 'failed', message: '실패', logs: [], variant: process.platform === 'win32' ? 'cu132' : 'default' })
    await expect(retry(event, 'gpu; rm -rf')).rejects.toThrow('지원하지 않는 실행 환경')
    expect(runtimeStart).toHaveBeenCalledOnce()
    await retry(event, choice)
    expect(chooseVariant).toHaveBeenCalledWith(choice)
    expect(runtimeStart).toHaveBeenCalledTimes(2)
    setRuntimeState({ status: 'cancelled' })
    await retry(event)
    expect(chooseVariant).toHaveBeenCalledOnce()
    expect(runtimeStart).toHaveBeenCalledTimes(3)
  })

  it('이 플랫폼이 지원하지 않는 실행 환경·준비되지 않은 실행 환경·다른 화면의 요청은 거부한다', async () => {
    const { chooseVariant, engines, event, handlers, runtimeStart, setRuntimeState } = await createHarness()
    const reconfigure = handlers.get('runtime:reconfigure')!
    const unsupported = process.platform === 'win32' ? 'default' : 'cu132'
    await expect(reconfigure(event, unsupported)).rejects.toThrow('지원하지 않는 실행 환경')
    await expect(reconfigure(event, 'gpu; rm -rf')).rejects.toThrow('지원하지 않는 실행 환경')
    const choice = process.platform === 'win32' ? 'cpu' : 'default'
    await expect(reconfigure({ sender: {}, senderFrame: {} }, choice)).rejects.toThrow('허용되지 않은')
    setRuntimeState({ status: 'checking', startedAt: 1 })
    await expect(reconfigure(event, choice)).rejects.toThrow('다시 구성할 수 없습니다')
    expect(chooseVariant).not.toHaveBeenCalled()
    expect(engines[0].stop).not.toHaveBeenCalled()
    expect(runtimeStart).toHaveBeenCalledOnce()
  })

  it('외부 열기는 https 주소만 기본 브라우저로 연다', async () => {
    const { event, handlers, openExternal } = await createHarness()
    const open = handlers.get('shell:open-external')
    if (!open) throw new Error('외부 열기 핸들러가 없습니다.')
    await open(event, 'https://github.com/openai/whisper/blob/main/LICENSE')
    expect(openExternal).toHaveBeenCalledWith('https://github.com/openai/whisper/blob/main/LICENSE')
    for (const value of ['http://example.com/LICENSE', 'file:///etc/passwd', 'javascript:alert(1)', 'smb://host/share', 'https://user:pw@example.com/', 42, null]) {
      await expect(open(event, value)).rejects.toThrow('https 주소만')
    }
    await expect(open({ sender: {}, senderFrame: {} }, 'https://example.com')).rejects.toThrow('허용되지 않은')
    expect(openExternal).toHaveBeenCalledOnce()
  })
})

describe('처리 장치 바꾸기와 엔진 자동 재시작 IPC', () => {
  const jobs = (...statuses: string[]) => vi.fn(async () => new Response(JSON.stringify(statuses.map((status, index) => ({ id: String(index), status })))))
  afterEach(() => { vi.unstubAllGlobals() })

  it('CPU를 고르면 저장하고 엔진만 다시 시작하며, 앱을 다시 켜도 유지하고, 되돌리면 자동으로 돌아간다', async () => {
    const first = await createHarness()
    expect(first.engines[0].options.device?.()).toBe('auto')
    first.engines[0].state = { status: 'ready', baseUrl: 'http://127.0.0.1:1', token: 'old' }
    vi.stubGlobal('fetch', jobs('done'))
    first.messages.splice(0)
    await expect(first.handlers.get('runtime:device')!(first.event, 'cpu')).resolves.toEqual({ ok: true })
    expect(first.engines[0].restart).toHaveBeenCalledTimes(2)
    expect(first.engines[0].options.device?.()).toBe('cpu')
    expect(first.messages).toEqual([{ channel: 'runtime:state', state: { status: 'ready', variant: 'default', device: 'cpu' } }])
    expect(first.runtimeStart).toHaveBeenCalledOnce()
    expect(first.chooseVariant).not.toHaveBeenCalled()

    const second = await createHarness({ userData: userDataFolders[0] })
    expect(second.engines[0].options.device?.()).toBe('cpu')
    expect(await second.handlers.get('runtime:get')!(second.event)).toMatchObject({ status: 'ready', device: 'cpu' })
    await second.handlers.get('runtime:device')!(second.event, 'auto')
    expect(second.engines[0].options.device?.()).toBe('auto')
    expect(await second.handlers.get('runtime:get')!(second.event)).toEqual({ status: 'ready', variant: 'default' })
  })

  it('진행 중인 작업이 있으면 저장도 재시작도 하지 않는다', async () => {
    const { engines, event, handlers } = await createHarness()
    engines[0].state = { status: 'ready', baseUrl: 'http://127.0.0.1:1', token: 'old' }
    vi.stubGlobal('fetch', jobs('running'))
    await expect(handlers.get('runtime:device')!(event, 'cpu')).resolves.toEqual({ ok: false, reason: 'busy' })
    await expect(handlers.get('runtime:device')!(event, 'npu')).rejects.toThrow('지원하지 않는 처리 장치')
    await expect(handlers.get('runtime:device')!({ sender: {}, senderFrame: {} }, 'cpu')).rejects.toThrow('허용되지 않은')
    expect(engines[0].restart).toHaveBeenCalledOnce()
    expect(engines[0].options.device?.()).toBe('auto')
  })

  it('저장하지 못하면 엔진을 건드리지 않고 오류를 낸다', async () => {
    const { engines, event, handlers, messages } = await createHarness()
    const data = dataRoot(process.platform, process.env, '/tmp')
    await mkdir(data, { recursive: true })
    await rm(join(data, 'runtime'), { recursive: true, force: true })
    await writeFile(join(data, 'runtime'), '')
    messages.splice(0)
    await expect(handlers.get('runtime:device')!(event, 'cpu')).rejects.toThrow()
    expect(engines[0].restart).toHaveBeenCalledOnce()
    expect(messages).toEqual([])
  })

  it('자동 재시작은 그 엔진이 아직 떠 있고 남은 작업이 없을 때 한 번만 한다', async () => {
    const { engines, event, handlers } = await createHarness()
    const recover = handlers.get('sidecar:recover')!
    engines[0].state = { status: 'ready', baseUrl: 'http://127.0.0.1:1', token: 'old' }
    vi.stubGlobal('fetch', jobs('failed', 'queued'))
    await expect(recover(event, 'http://127.0.0.1:1')).resolves.toEqual({ ok: false, reason: 'busy' })
    expect(engines[0].restart).toHaveBeenCalledOnce()
    vi.stubGlobal('fetch', jobs('failed'))
    const running = recover(event, 'http://127.0.0.1:1')
    await expect(handlers.get('runtime:device')!(event, 'cpu')).resolves.toEqual({ ok: false, reason: 'in-progress' })
    await expect(running).resolves.toEqual({ ok: true })
    expect(engines[0].restart).toHaveBeenCalledTimes(2)
    engines[0].state = { status: 'ready', baseUrl: 'http://127.0.0.1:2', token: 'new' }
    await expect(recover(event, 'http://127.0.0.1:1')).resolves.toEqual({ ok: true })
    engines[0].state = { status: 'starting' }
    await expect(recover(event, 'http://127.0.0.1:1')).resolves.toEqual({ ok: true })
    expect(engines[0].restart).toHaveBeenCalledTimes(2)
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

  it('프로젝트는 깨끗해도 편집기에 반영 안 된 편집(unsaved)이 있으면 창 닫기를 막되, 창 표시는 프로젝트 dirty만 따른다', async () => {
    const { call, close, commands, window } = await setup()
    await call('project:window', { path: '/tmp/a.booth', title: null, dirty: false, unsaved: true })
    expect(window.setTitle).toHaveBeenLastCalledWith('a.booth - thebooth')
    const closeEvent = { preventDefault: vi.fn() }
    close(closeEvent)
    expect(closeEvent.preventDefault).toHaveBeenCalledOnce()
    expect(commands()).toEqual([{ type: 'close-request', reason: 'close' }])
    await call('project:close-cancel')
    await call('project:window', { path: '/tmp/a.booth', title: null, dirty: false, unsaved: false })
    const again = { preventDefault: vi.fn() }
    close(again)
    expect(again.preventDefault).not.toHaveBeenCalled()
    await expect(call('project:window', { path: null, title: null, dirty: false, unsaved: 'yes' })).rejects.toThrow('창 상태')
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

  it('이전 곡을 옮기는 중이면 창 닫기를 네이티브 확인으로 가로채고(기본 취소), 닫기를 고르면 닫는다. 창 제목은 바꾸지 않는다', async () => {
    const { call, close, commands, showMessageBox, window } = await setup()
    await call('app:migrating', true)
    expect(window.setTitle).not.toHaveBeenCalled()
    const first = { preventDefault: vi.fn() }
    close(first)
    expect(first.preventDefault).toHaveBeenCalledOnce()
    await vi.waitFor(() => { expect(showMessageBox).toHaveBeenCalledOnce() })
    expect(showMessageBox).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ message: '이전 곡을 옮기는 중이에요. 지금 닫으면 남은 곡은 옮겨지지 않아요.', buttons: ['닫기', '취소'], defaultId: 1, cancelId: 1 }))
    await vi.waitFor(() => { expect(showMessageBox.mock.results[0]?.type).toBe('return') })
    await Promise.resolve()
    expect(window.close).not.toHaveBeenCalled()
    expect(commands()).toEqual([])
    showMessageBox.mockResolvedValueOnce({ response: 0, checkboxChecked: false })
    const second = { preventDefault: vi.fn() }
    close(second)
    expect(second.preventDefault).toHaveBeenCalledOnce()
    await vi.waitFor(() => { expect(window.close).toHaveBeenCalledOnce() })
    expect(commands()).toEqual([])
  })

  it('옮기는 중 앱 종료(Cmd+Q)도 확인하고 닫기면 종료하며, 끝나면 막지 않는다. 잘못된 값은 거부한다', async () => {
    const { call, beforeQuit, showMessageBox, quit, runtimeCancel } = await setup()
    await expect(call('app:migrating', 'yes')).rejects.toThrow('옮기기 상태')
    await call('app:migrating', true)
    showMessageBox.mockResolvedValueOnce({ response: 0, checkboxChecked: false })
    const quitEvent = { preventDefault: vi.fn() }
    beforeQuit(quitEvent)
    expect(quitEvent.preventDefault).toHaveBeenCalledOnce()
    expect(runtimeCancel).not.toHaveBeenCalled()
    await vi.waitFor(() => { expect(quit).toHaveBeenCalledOnce() })
    expect(showMessageBox).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ message: expect.stringContaining('이전 곡을 옮기는 중') }))
  })

  it('옮기기가 끝나면(false) 창 닫기를 가로채지 않는다', async () => {
    const { call, close, showMessageBox } = await setup()
    await call('app:migrating', true)
    await call('app:migrating', false)
    const event = { preventDefault: vi.fn() }
    close(event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(showMessageBox).not.toHaveBeenCalled()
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

  it('네이티브 확인 창이 떠 있는 동안 렌더러가 대기를 비워도(막힘 해소) 닫기를 고르면 창을 띄운 이유로 닫는다', async () => {
    const { call, close, showMessageBox, window } = await setup()
    await call('project:window', { path: null, title: null, dirty: true })
    close({ preventDefault: vi.fn() })
    let answer!: (value: { response: number; checkboxChecked: boolean }) => void
    showMessageBox.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
    close({ preventDefault: vi.fn() })
    await vi.waitFor(() => { expect(showMessageBox).toHaveBeenCalledOnce() })
    await call('project:close-cancel')
    answer({ response: 0, checkboxChecked: false })
    await vi.waitFor(() => { expect(window.close).toHaveBeenCalledOnce() })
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
    const { call, messages, quit, window } = await setup()
    await call('project:close-proceed')
    expect(quit).not.toHaveBeenCalled()
    expect(window.close).not.toHaveBeenCalled()
    await expect(call('project:window', { path: 'relative.booth', title: null, dirty: true })).rejects.toThrow('창 상태')
    await call('project:window', { path: '/tmp/곡.booth', title: null, dirty: true })
    expect(window.setTitle).toHaveBeenLastCalledWith('곡.booth • - thebooth')
    expect(messages.at(-1)).toEqual({ channel: 'window:title', state: '곡.booth • - thebooth' })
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
    expect(opened).toEqual([{ type: 'open-path', path: resolve('/work', 'rel.booth') }, { type: 'open-path', path: '/abs/b.booth' }])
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

describe('프로젝트 파일 대화상자·최근 항목·창 닫기 IPC', () => {
  async function setup(documents?: string, userData?: string) {
    const harness = await createHarness({ documents, userData })
    const call = async (channel: string, ...args: unknown[]) => {
      const handler = harness.handlers.get(channel)
      if (!handler) throw new Error(`${channel} 핸들러가 없습니다.`)
      return handler(harness.event, ...args)
    }
    return { ...harness, call }
  }
  const temporary: string[] = []
  afterEach(async () => { for (const path of temporary.splice(0)) await rm(path, { recursive: true, force: true }) })
  async function documentsFolder(withThebooth: boolean): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), 'thebooth-docs-'))
    temporary.push(root)
    if (withThebooth) await mkdir(join(root, 'thebooth'))
    return root
  }

  it.each([[true, 'thebooth'], [false, '']] as const)('저장 대화상자 기본 경로는 문서/thebooth(있으면 %s)와 정리한 이름.booth다', async (withThebooth, sub) => {
    const documents = await documentsFolder(withThebooth)
    const { call, showSaveDialog } = await setup(documents)
    await expect(call('project:save-dialog', { defaultName: '노래: 1 - 가수' })).resolves.toBeNull()
    const folder = sub ? join(documents, sub) : documents
    expect(showSaveDialog).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ defaultPath: join(folder, '노래_ 1 - 가수.booth') }))
    await expect(call('project:save-dialog', { name: 'x' })).rejects.toThrow('저장 옵션')
  })

  it('확장자를 덧붙인 파일이 이미 있으면 덮어쓰기를 확인하고, 취소면 null·바꾸기면 경로를 돌려준다', async () => {
    const documents = await documentsFolder(false)
    await writeFile(join(documents, '곡.booth'), '{}')
    const { call, showSaveDialog, showMessageBox } = await setup(documents)
    showSaveDialog.mockResolvedValue({ canceled: false, filePath: join(documents, '곡') })
    await expect(call('project:save-dialog', { defaultName: '곡' })).resolves.toBeNull()
    expect(showMessageBox).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ message: '곡.booth이(가) 이미 있습니다. 바꿀까요?', buttons: ['바꾸기', '취소'], defaultId: 1, cancelId: 1 }))
    showMessageBox.mockResolvedValueOnce({ response: 0, checkboxChecked: false })
    await expect(call('project:save-dialog', { defaultName: '곡' })).resolves.toBe(join(documents, '곡.booth'))
    showMessageBox.mockClear()
    showSaveDialog.mockResolvedValue({ canceled: false, filePath: join(documents, '곡.booth') })
    await expect(call('project:save-dialog', { defaultName: '곡' })).resolves.toBe(join(documents, '곡.booth'))
    showSaveDialog.mockResolvedValue({ canceled: false, filePath: join(documents, '새 곡') })
    await expect(call('project:save-dialog', { defaultName: '곡' })).resolves.toBe(join(documents, '새 곡.booth'))
    expect(showMessageBox).not.toHaveBeenCalled()
  })

  it('이전 곡 옮기기 기본 폴더는 문서/thebooth이고, 준비하면 그 폴더만 없을 때 만든다', async () => {
    const documents = await documentsFolder(false)
    const { call } = await setup(documents)
    const home = join(documents, 'thebooth')
    await expect(call('project:default-folder')).resolves.toBe(home)
    await expect(stat(home)).rejects.toThrow()
    await expect(call('project:prepare-folder', home)).resolves.toEqual({ ok: true, path: home })
    expect((await stat(home)).isDirectory()).toBe(true)
    await expect(call('project:prepare-folder', home)).resolves.toEqual({ ok: true, path: home })
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('기본 폴더를 만들다 권한으로 막히면 예외 대신 write_blocked 결과를 준다', async () => {
    const documents = await documentsFolder(false)
    const { chmod } = await import('node:fs/promises')
    await chmod(documents, 0o555)
    try {
      const { call } = await setup(documents)
      await expect(call('project:prepare-folder', join(documents, 'thebooth'))).resolves.toEqual({ ok: false, kind: 'write_blocked', message: writeBlockedMessage(process.platform) })
    } finally { await chmod(documents, 0o755) }
  })

  it('사용자가 고른 폴더는 만들지 않고 폴더인지 확인만 하며, 잘못된 값은 거부한다', async () => {
    const documents = await documentsFolder(false)
    const { call, handlers } = await setup(documents)
    await expect(call('project:prepare-folder', documents)).resolves.toEqual({ ok: true, path: documents })
    const missing = join(documents, '없는 폴더')
    await expect(call('project:prepare-folder', missing)).resolves.toEqual({ ok: false, kind: 'missing', message: FOLDER_MISSING })
    await expect(stat(missing)).rejects.toThrow()
    await writeFile(join(documents, '파일'), 'x')
    await expect(call('project:prepare-folder', join(documents, '파일'))).resolves.toMatchObject({ ok: false, kind: 'missing' })
    for (const value of ['relative', 42, null, undefined]) await expect(call('project:prepare-folder', value)).rejects.toThrow('폴더 절대 경로')
    await expect(handlers.get('project:prepare-folder')!({ sender: {}, senderFrame: {} }, documents)).rejects.toThrow('허용되지 않은')
    await expect(handlers.get('project:default-folder')!({ sender: {}, senderFrame: {} })).rejects.toThrow('허용되지 않은')
  })

  it('폴더 설정: 처음엔 비어 있고 제안값(문서/thebooth, 그 아래 내보내기)과 앱 실행 파일을 준다', async () => {
    const documents = await documentsFolder(false)
    const { call } = await setup(documents)
    await expect(call('folders:get')).resolves.toMatchObject({
      projectFolder: null, exportFolder: null,
      suggested: { projectFolder: join(documents, 'thebooth'), exportFolder: join(documents, 'thebooth', '내보내기') },
      appExecutable: process.execPath
    })
  })

  it('폴더 설정을 저장하면 다시 읽고, 옮기기 기본 위치·저장 대화상자 기본 폴더가 그 폴더를 쓴다', async () => {
    const documents = await documentsFolder(true)
    const userData = await documentsFolder(false)
    const chosen = join(documents, '고른 폴더')
    await mkdir(chosen)
    const { call, showSaveDialog } = await setup(documents, userData)
    await expect(call('folders:set', { projectFolder: chosen })).resolves.toMatchObject({ projectFolder: chosen, exportFolder: null })
    await expect(call('folders:set', { exportFolder: documents })).resolves.toMatchObject({ projectFolder: chosen, exportFolder: documents })
    await expect(call('project:default-folder')).resolves.toBe(chosen)
    await call('project:save-dialog', { defaultName: '곡' })
    expect(showSaveDialog).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ defaultPath: join(chosen, '곡.booth') }))
    const again = await setup(documents, userData)
    await expect(again.call('folders:get')).resolves.toMatchObject({ projectFolder: chosen, exportFolder: documents })
    await rm(chosen, { recursive: true })
    await again.call('project:save-dialog', { defaultName: '곡' })
    expect(again.showSaveDialog).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ defaultPath: join(documents, 'thebooth', '곡.booth') }))
  })

  it('폴더 설정은 있는 폴더의 절대 경로만 받는다', async () => {
    const documents = await documentsFolder(false)
    const { call } = await setup(documents)
    for (const value of [{}, { projectFolder: 'relative' }, { other: documents }, { projectFolder: 42 }, null]) await expect(call('folders:set', value)).rejects.toThrow('폴더 설정이 올바르지')
    await expect(call('folders:set', { projectFolder: join(documents, '없음') })).rejects.toThrow('폴더가 없습니다')
  })

  it('쓰기 확인: 제안한 기본 폴더만 만들고, 다른 없는 폴더는 만들지 않고 missing으로 답한다', async () => {
    const documents = await documentsFolder(false)
    vi.stubEnv('XDG_DATA_HOME', await documentsFolder(false))
    const { call } = await setup(documents)
    const suggested = join(documents, 'thebooth', '내보내기')
    await expect(call('folder:probe', suggested, { create: true })).resolves.toEqual({ ok: true })
    expect((await stat(suggested)).isDirectory()).toBe(true)
    const other = join(documents, '다른 폴더')
    await expect(call('folder:probe', other, { create: true })).resolves.toMatchObject({ ok: false, kind: 'missing' })
    await expect(stat(other)).rejects.toThrow()
    await expect(call('folder:probe', 'relative')).rejects.toThrow('폴더 절대 경로')
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('쓰기 확인이 권한으로 막히면 write_blocked 문구를 주고 기록 파일에 원문을 남긴다', async () => {
    const documents = await documentsFolder(false)
    const logs = await documentsFolder(false)
    vi.stubEnv('XDG_DATA_HOME', logs)
    const locked = join(documents, '잠긴 폴더')
    await mkdir(locked)
    const { chmod, readFile } = await import('node:fs/promises')
    await chmod(locked, 0o555)
    try {
      const { call } = await setup(documents)
      await expect(call('folder:probe', locked)).resolves.toEqual({ ok: false, kind: 'write_blocked', message: writeBlockedMessage(process.platform) })
      const log = join(logs, 'thebooth', 'Logs', 'write-failures.log')
      await vi.waitFor(async () => { expect(await readFile(log, 'utf8')).toContain(`[main] probe ${locked} :: EACCES`) })
    } finally { await chmod(locked, 0o755) }
  })

  it('저장 대화상자를 취소하면 null이다', async () => {
    const { call, showSaveDialog } = await setup(await documentsFolder(false))
    showSaveDialog.mockResolvedValue({ canceled: true, filePath: '' })
    await expect(call('project:save-dialog', { defaultName: '곡' })).resolves.toBeNull()
  })

  it('최근 항목 등록은 .booth 절대 경로만 받는다', async () => {
    const { call, addRecentDocument } = await setup()
    for (const value of ['relative.booth', '/tmp/a.wav', 42, null]) await expect(call('project:add-recent', value)).rejects.toThrow('.booth 절대 경로')
    expect(addRecentDocument).not.toHaveBeenCalled()
    await call('project:add-recent', '/tmp/a.booth')
    expect(addRecentDocument).toHaveBeenCalledWith('/tmp/a.booth')
  })

  it('열기 대화상자 결과가 .booth가 아니면 거부하고, 취소면 null이다', async () => {
    const { call, showOpenDialog } = await setup()
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/tmp/a.BOOTH'] })
    await expect(call('project:open-dialog')).resolves.toBe('/tmp/a.BOOTH')
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/tmp/a.wav'] })
    await expect(call('project:open-dialog')).rejects.toThrow('.booth 파일만')
    showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
    await expect(call('project:open-dialog')).resolves.toBeNull()
  })

  it('창 닫기 IPC는 창의 close를 불러 닫기 가드를 거치게 한다', async () => {
    const { call, handlers, window } = await setup()
    expect(() => handlers.get('window:close')!({ sender: {}, senderFrame: {} })).toThrow('허용되지 않은')
    expect(window.close).not.toHaveBeenCalled()
    await call('window:close')
    expect(window.close).toHaveBeenCalledOnce()
  })
})

describe('앱 아이콘 IPC', () => {
  it('앱 화면이 아는 테마로 요청할 때만 실행 중인 아이콘을 바꾼다', async () => {
    const { event, handlers, setAppIcon } = await createHarness()
    const choose = handlers.get('app:icon')
    if (!choose) throw new Error('앱 아이콘 핸들러가 없습니다.')
    await choose(event, 'terminal-dark')
    expect(setAppIcon).toHaveBeenCalledExactlyOnceWith('dots')
    await choose(event, 'default')
    expect(setAppIcon).toHaveBeenLastCalledWith('default')
    expect(() => choose(event, 'carrot')).toThrow('앱 아이콘 테마가 올바르지 않습니다.')
    expect(() => choose({ sender: {}, senderFrame: {} }, 'terminal-dark')).toThrow('허용되지 않은 화면의 요청입니다.')
  })
})

describe('창 배치 IPC', () => {
  it('준비 화면(splash)에서는 창을 숨겨 두고, 보일 화면이 오면 그 크기로 띄운 뒤 스플래시를 닫는다', async () => {
    const { event, handlers, splash, window } = await createHarness()
    const layout = handlers.get('window:layout')
    if (!layout) throw new Error('창 배치 핸들러가 없습니다.')
    await layout(event, 'splash')
    expect(window.show).not.toHaveBeenCalled()
    expect(splash.close).not.toHaveBeenCalled()
    await layout(event, 'start')
    expect(window.setBounds).toHaveBeenLastCalledWith({ x: 280, y: 160, width: 880, height: 580 }, false)
    expect(window.show).toHaveBeenCalledOnce()
    expect(splash.close).toHaveBeenCalledOnce()
    expect(() => layout(event, 'huge')).toThrow('창 배치가 올바르지 않습니다.')
    expect(() => layout({ sender: {}, senderFrame: window.webContents.mainFrame }, 'editor')).toThrow('허용되지 않은 화면의 요청입니다.')
  })

  it('작은 창 높이 요청은 내용 높이를 맞추는 배치와 양수 높이만 받고, 페이지 배율을 곱해 그 배치를 띄울 때 높이로 쓴다', async () => {
    const { event, handlers, window } = await createHarness()
    const layout = handlers.get('window:layout')
    const fit = handlers.get('window:fit')
    if (!layout || !fit) throw new Error('창 배치·높이 핸들러가 없습니다.')
    window.webContents.getZoomFactor.mockReturnValue(1.25)
    await fit(event, 'folders', 240)
    await layout(event, 'folders')
    expect(window.setBounds).toHaveBeenLastCalledWith({ x: 490, y: 300, width: 460, height: 300 + ROUNDING_SLACK }, false)
    for (const [name, height] of [['start', 300], ['folders', 0], ['folders', Number.NaN], ['folders', '300']] as const) {
      expect(() => fit(event, name, height)).toThrow('창 높이 요청이 올바르지 않습니다.')
    }
    expect(() => fit({ sender: {}, senderFrame: window.webContents.mainFrame }, 'folders', 300)).toThrow('허용되지 않은 화면의 요청입니다.')
  })

  it('스플래시가 (Alt+F4 등으로) 먼저 닫히면 숨은 창을 띄운다. 종료 중에는 띄우지 않는다', async () => {
    const { splashListeners, window } = await createHarness()
    splashListeners.get('closed')?.()
    expect(window.show).toHaveBeenCalledOnce()
    const quitting = await createHarness()
    quitting.beforeQuit({ preventDefault: vi.fn() })
    quitting.splashListeners.get('closed')?.()
    expect(quitting.window.show).not.toHaveBeenCalled()
  })

  it('창이 숨어 있고 스플래시도 없을 때 다시 실행하면 숨은 창을 띄운다', async () => {
    const { listeners, splash, window } = await createHarness()
    const secondInstance = listeners.get('second-instance') as unknown as ((event: unknown, argv: string[], cwd: string) => void) | undefined
    if (!secondInstance) throw new Error('두 번째 인스턴스 핸들러가 없습니다.')
    secondInstance({}, ['thebooth'], '/tmp')
    expect(splash.focus).toHaveBeenCalledOnce()
    expect(window.show).not.toHaveBeenCalled()
    splash.isDestroyed.mockReturnValue(true)
    secondInstance({}, ['thebooth'], '/tmp')
    expect(window.show).toHaveBeenCalledOnce()
  })

  it('렌더러가 화면을 알리기 전에 읽기에 실패하면 창을 그대로 띄우고 스플래시를 닫는다', async () => {
    const { splash, window } = await createHarness()
    window.contentsListeners.get('did-fail-load')?.()
    expect(window.show).toHaveBeenCalledOnce()
    expect(splash.close).toHaveBeenCalledOnce()
  })
})

describe('앱 업데이트', () => {
  it('창을 연 뒤 새 버전을 조용히 확인하고, 다른 화면의 요청은 거부한다', async () => {
    const { event, handlers, updaters } = await createHarness()
    await vi.waitFor(() => { expect(updaters[0].check).toHaveBeenCalledWith(false) })
    await handlers.get('update:check')!(event)
    expect(updaters[0].check).toHaveBeenLastCalledWith(true)
    for (const channel of ['update:check', 'update:download', 'update:install']) {
      await expect(handlers.get(channel)!({ sender: {}, senderFrame: {} })).rejects.toThrow('허용되지 않은')
    }
    expect(updaters[0].install).not.toHaveBeenCalled()
  })
  it('처리 엔진 정리가 끝난 뒤에만 설치를 시작하고 앱을 끝낸다', async () => {
    const { beforeQuit, engines, quit, updaters } = await createHarness()
    beforeQuit({ preventDefault: vi.fn() })
    expect(updaters[0].stop).toHaveBeenCalledOnce()
    await vi.waitFor(() => { expect(engines[0].stop).toHaveBeenCalledOnce() })
    expect(updaters[0].launchPending).not.toHaveBeenCalled()
    engines[0].finishStop()
    await vi.waitFor(() => { expect(quit).toHaveBeenCalledOnce() })
    expect(updaters[0].launchPending).toHaveBeenCalledOnce()
    expect(updaters[0].launchPending.mock.invocationCallOrder[0]).toBeLessThan(quit.mock.invocationCallOrder[0])
  })
  it('닫기를 취소하면 예약한 설치도 취소한다', async () => {
    const { event, handlers, updaters } = await createHarness()
    updaters[0].cancelInstall.mockClear()
    await handlers.get('project:close-cancel')!(event)
    expect(updaters[0].cancelInstall).toHaveBeenCalledOnce()
  })
})

describe('오류 기록 IPC', () => {
  const report = { source: 'renderer', level: 'error', kind: 'TypeError', code: null, note: null, frames: [] }

  it('화면이 알린 오류만 받아 동의한 뒤에 보내고, 오류 정보를 복사한다', async () => {
    const { event, handlers, messages, sendReport, writeText } = await createHarness()
    const send = handlers.get('errors:report')!
    expect(() => send({ sender: {}, senderFrame: {} }, report)).toThrow('허용되지 않은')
    expect(() => send(event, { ...report, source: 'main' })).toThrow('오류 보고 형식')
    send(event, report)
    await vi.waitFor(() => { expect(messages).toContainEqual({ channel: 'errors:sharing', state: { available: true, consent: null, asking: 'first' } }) })
    expect(sendReport).not.toHaveBeenCalled()
    await expect(handlers.get('errors:set-sharing')!(event, 'yes')).rejects.toThrow('설정')
    await handlers.get('errors:set-sharing')!(event, true)
    expect(sendReport).toHaveBeenCalledWith(report, null)
    await handlers.get('errors:copy')!(event)
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('thebooth 0.1.0 · macOS 26.5'))
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('[renderer] 오류 TypeError'))
  })

  it('사용 통계에 동의하면 켠 기록을 보내고, 그 뒤의 오류에 같은 번호를 붙인다', async () => {
    const { event, handlers, messages, sendLaunch, sendReport } = await createHarness()
    const set = handlers.get('usage:set-sharing')!
    await expect(set({ sender: {}, senderFrame: {} }, true)).rejects.toThrow('허용되지 않은')
    await expect(set(event, 'yes')).rejects.toThrow('설정')
    expect(await handlers.get('usage:get-sharing')!(event)).toEqual({ available: true, consent: null })
    expect(sendLaunch).not.toHaveBeenCalled()
    await set(event, true)
    expect(messages).toContainEqual({ channel: 'usage:sharing', state: { available: true, consent: 'on' } })
    expect(sendLaunch).toHaveBeenCalledOnce()
    await handlers.get('errors:set-sharing')!(event, true)
    handlers.get('errors:report')!(event, report)
    const userId: unknown = sendLaunch.mock.calls[0][0]
    await vi.waitFor(() => { expect(sendReport).toHaveBeenCalledWith(report, userId) })

    const second = await createHarness({ userData: userDataFolders[0] })
    await vi.waitFor(() => { expect(second.sendLaunch).toHaveBeenCalledExactlyOnceWith(userId) })
    await second.handlers.get('usage:set-sharing')!(second.event, false)
    second.handlers.get('errors:report')!(second.event, report)
    await vi.waitFor(() => { expect(second.sendReport).toHaveBeenCalledExactlyOnceWith(report, null) })

    const third = await createHarness({ userData: userDataFolders[0] })
    expect(await third.handlers.get('usage:get-sharing')!(third.event)).toEqual({ available: true, consent: 'off' })
    expect(third.sendLaunch).not.toHaveBeenCalled()
  })

  it('의견 보내기는 버전과 OS만 채우고, 오류 화면에서 열 때만 오류 정보를 넣는다', async () => {
    const { event, handlers, openExternal, showMessageBox } = await createHarness()
    const open = handlers.get('feedback:open')!
    await expect(open({ sender: {}, senderFrame: {} }, true)).rejects.toThrow('허용되지 않은')
    handlers.get('errors:report')!(event, report)
    const opened = () => new URL(String((openExternal.mock.calls.at(-1) as unknown[])[0])).searchParams
    await open(event, false)
    expect(opened().get('entry.60616868')).toBe('0.1.0')
    expect(opened().get('entry.1834811129')).toContain('macOS 26.5')
    expect(opened().has('entry.153848487')).toBe(false)
    await open(event, true)
    expect(opened().get('entry.153848487')).toContain('[renderer] 오류 TypeError')
    openExternal.mockRejectedValueOnce(new Error('브라우저 없음'))
    showMessageBox.mockResolvedValue({ response: 0, checkboxChecked: false })
    await open(event, false)
    expect(showMessageBox).toHaveBeenCalledWith(expect.objectContaining({ message: '브라우저를 열지 못했습니다.' }))
  })

  it.each(['killed', 'crashed', 'oom'])('렌더러가 %s로 끝나면 기록하고 다시 열기를 묻는다', async (reason) => {
    const { showMessageBox, window, writeText, handlers, event } = await createHarness()
    showMessageBox.mockResolvedValue({ response: 0, checkboxChecked: false })
    window.contentsListeners.get('render-process-gone')?.({}, { reason })
    await vi.waitFor(() => { expect(window.webContents.reload).toHaveBeenCalledOnce() })
    await handlers.get('errors:copy')!(event)
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('RendererGone'))
  })

  it('앱이 준비되기 전에 죽으면 알리고 끝낸다', async () => {
    const { exit, showErrorBox, watchProcess } = await createHarness({ crashBeforeReady: true })
    watchProcess.mock.calls[0][1]()
    expect(showErrorBox).toHaveBeenCalledOnce()
    await vi.waitFor(() => { expect(exit).toHaveBeenCalledWith(1) })
  })

  it('처리 엔진 실패는 다시 시작할 때까지 한 번만 기록한다', async () => {
    const { engines, event, handlers, sendReport } = await createHarness()
    await handlers.get('errors:set-sharing')!(event, true)
    const failed: SidecarState = { status: 'failed', message: '처리 엔진 시작 시간이 초과되었습니다.', stderrTail: [] }
    engines[0].emit(failed); engines[0].emit(failed)
    await handlers.get('errors:get-sharing')!(event)
    expect(sendReport).toHaveBeenCalledOnce()
    expect(sendReport).toHaveBeenCalledWith(expect.objectContaining({ source: 'engine', kind: 'EngineFailed' }), null)
  })
})
