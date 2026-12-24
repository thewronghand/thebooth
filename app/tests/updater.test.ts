import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { execFile, spawn, spawnSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAC_SWAP_SCRIPT, MacInstaller, MOVE_APP_FIRST, type UpdateInstaller } from '@main/updateInstaller'
import { CHECK_FAILED, FILE_MISMATCH, JOBS_RUNNING, JOBS_UNKNOWN, LAST_INSTALL_FAILED, PREPARE_FAILED, DISK_FULL, Updater } from '@main/updater'
import { isNewerVersion, parseRelease, parseReleaseNotes, RELEASE_API, RELEASES_API } from '@main/updateRelease'
import type { RuntimeReconfigureRefusal, UpdateState } from '@shared/ipc'

const CONTENT = Buffer.from('새 설치 파일')
const NAME = 'thebooth-0.4.0-mac-arm64.dmg'
const URL_OF_FILE = `https://github.com/thewronghand/thebooth/releases/download/v0.4.0/${NAME}`

function release(changes: { tag?: string; body?: string; asset?: Record<string, unknown> } = {}) {
  return {
    tag_name: changes.tag ?? 'v0.4.0',
    body: changes.body ?? '',
    assets: [
      { name: 'other.txt' },
      { name: NAME, browser_download_url: URL_OF_FILE, size: CONTENT.length, digest: `sha256:${createHash('sha256').update(CONTENT).digest('hex')}`, ...changes.asset }
    ]
  }
}

describe('릴리스 읽기', () => {
  it.each([
    ['0.4.0', '0.3.0', true], ['0.10.0', '0.9.9', true], ['1.0.0', '0.99.99', true],
    ['0.3.0', '0.3.0', false], ['0.2.9', '0.3.0', false], ['0.3.9', '0.4.0', false], ['0.4.0-beta.1', '0.3.0', false]
  ])('%s은 %s보다 새 버전인가: %s', (next, current, expected) => {
    expect(isNewerVersion(next, current)).toBe(expected)
  })
  it('이 컴퓨터용 설치 파일의 주소·크기·sha256을 고른다', () => {
    expect(parseRelease(release(), 'darwin', 'arm64')).toMatchObject({ version: '0.4.0', name: NAME, url: URL_OF_FILE, size: CONTENT.length })
  })
  it.each([
    ['다른 저장소 주소', { asset: { browser_download_url: `https://example.com/${NAME}` } }],
    ['sha256 없음', { asset: { digest: null } }],
    ['크기 없음', { asset: { size: 0 } }],
    ['설치 파일 없음', { asset: { name: 'thebooth.zip' } }],
    ['버전이 아닌 태그', { tag: 'nightly' }]
  ])('%s이면 거부한다', (_label, changes) => {
    expect(() => parseRelease(release(changes), 'darwin', 'arm64')).toThrow()
  })
  it('지원하지 않는 컴퓨터면 거부한다', () => {
    expect(() => parseRelease(release(), 'darwin', 'x64')).toThrow()
  })
})

describe('바뀐 점 읽기', () => {
  it.each([
    ['## 바뀐 점\r\n\r\n- 하나\r\n\r\n### 둘\r\n- 셋\r\n\r\n## 설치\r\n파일', '- 하나\n\n### 둘\n- 셋'],
    ['## 0.4.0에서 바뀐 점\n- 하나', '- 하나']
  ])('바뀐 점 부분만 고른다', (body, changes) => {
    expect(parseReleaseNotes(release({ body }))).toEqual([{ version: '0.4.0', changes }])
  })
  it.each([
    ['바뀐 점이 없으면', release({ body: "## 설치\n파일\n## What's Changed\n* 버전 0.4.0" })],
    ['바뀐 점이 비었으면', release({ body: '## 바뀐 점\n\n## 설치' })],
    ['본문이 없으면', { ...release(), body: null }],
    ['초안이면', { ...release({ body: '## 바뀐 점\n- 하나' }), draft: true }],
    ['시험판이면', { ...release({ body: '## 바뀐 점\n- 하나' }), prerelease: true }]
  ])('%s 비워 둔다', (_label, value) => {
    expect(parseReleaseNotes(value)).toEqual([])
  })
})

describe('업데이트 진행', () => {
  let root: string
  let states: UpdateState[]
  let refusal: RuntimeReconfigureRefusal | null
  const installer = { blocked: vi.fn(), prepare: vi.fn(), launch: vi.fn(), discard: vi.fn() } satisfies UpdateInstaller
  const quit = vi.fn()
  const request = vi.fn<(url: string, init: { signal: AbortSignal }) => Promise<Response>>()

  function create(version = '0.3.0'): Updater {
    return new Updater({
      platform: 'darwin', arch: 'arm64', version, folder: join(root, 'updates'), installer, fetch: request,
      refusal: async () => refusal, quit, onState: (state) => states.push(state)
    })
  }
  const serve = (file: () => Response = () => new Response(CONTENT), body: unknown = release()) => {
    request.mockImplementation(async (url) => url === RELEASE_API ? Response.json(body) : file())
  }
  const notes = (version: string) => ({ tag_name: `v${version}`, body: `## 바뀐 점\n- ${version} 내용\n## 설치` })
  const downloads = () => request.mock.calls.filter(([url]) => url === URL_OF_FILE).length

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'thebooth-update-'))
    states = []
    refusal = null
    vi.resetAllMocks()
    installer.blocked.mockResolvedValue(null)
    installer.prepare.mockResolvedValue(undefined)
    installer.discard.mockResolvedValue(undefined)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    serve()
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(root, { recursive: true, force: true })
  })

  it('켤 때 확인은 새 버전이 있을 때만 알린다', async () => {
    await create().check(false)
    expect(states).toEqual([{ status: 'available', version: '0.4.0', current: '0.3.0', notes: [] }])
    states = []
    await create('0.4.0').check(false)
    request.mockRejectedValue(new Error('오프라인'))
    await create().check(false)
    expect(states).toEqual([])
  })
  it('직접 확인하면 최신 버전과 실패도 알린다', async () => {
    await create('0.4.0').check(true)
    expect(states).toEqual([{ status: 'checking' }, { status: 'latest', version: '0.4.0', notes: [] }])
    states = []
    request.mockResolvedValue(new Response('', { status: 403 }))
    await create().check(true)
    expect(states.at(-1)).toEqual({ status: 'failed', message: CHECK_FAILED, retry: 'check' })
  })
  it('지금 버전 뒤에 나온 릴리스의 바뀐 점을 새 버전부터 모은다', async () => {
    const latest = release({ body: notes('0.4.0').body })
    const list = [notes('0.5.0'), latest, notes('0.3.2'), notes('0.3.10'), { ...notes('0.3.5'), draft: true }, notes('0.3.0'), notes('0.2.0')]
    request.mockImplementation(async (url) => Response.json(url === RELEASES_API ? list : latest))
    await create().check(false)
    expect(states).toEqual([{
      status: 'available', version: '0.4.0', current: '0.3.0',
      notes: ['0.4.0', '0.3.10', '0.3.2'].map((version) => ({ version, changes: `- ${version} 내용` }))
    }])
  })
  it.each([
    ['응답이 거부되면', async () => new Response('', { status: 403 })],
    ['연결이 끊기면', async () => { throw new Error('오프라인') }],
    ['목록이 아니면', async () => Response.json({})]
  ])('릴리스 목록 %s 최신 버전의 바뀐 점만 알린다', async (_label, answer) => {
    request.mockImplementation(async (url) => url === RELEASES_API ? answer() : Response.json(release({ body: notes('0.4.0').body })))
    await create().check(false)
    expect(states).toEqual([{ status: 'available', version: '0.4.0', current: '0.3.0', notes: [{ version: '0.4.0', changes: '- 0.4.0 내용' }] }])
  })
  it('최신 버전이면 지금 버전의 바뀐 점만 알린다', async () => {
    serve(undefined, release({ body: notes('0.4.0').body }))
    await create('0.4.0').check(true)
    expect(states.at(-1)).toEqual({ status: 'latest', version: '0.4.0', notes: [{ version: '0.4.0', changes: '- 0.4.0 내용' }] })
    await create('0.4.1').check(true)
    expect(states.at(-1)).toEqual({ status: 'latest', version: '0.4.1', notes: [] })
  })
  it('취소한 확인의 늦은 응답은 버리고, 바로 다시 확인할 수 있다', async () => {
    const answers: ((response: Response) => void)[] = []
    request.mockImplementation(() => new Promise((resolve) => { answers.push(resolve) }))
    const updater = create()
    const first = updater.check(true)
    updater.dismiss()
    const second = updater.check(true)
    expect(answers).toHaveLength(2)
    answers[0](Response.json(release()))
    await first
    expect(updater.getState()).toEqual({ status: 'checking' })
    answers[1](Response.json(release()))
    await vi.waitFor(() => expect(answers).toHaveLength(3))
    answers[2](Response.json([]))
    await second
    expect(updater.getState().status).toBe('available')
  })
  it('받아서 검사하고 준비한 뒤 앱을 끝내며, 끝난 뒤에만 설치를 시작한다', async () => {
    const updater = create()
    await updater.check(false)
    updater.launchPending()
    expect(installer.launch).not.toHaveBeenCalled()
    await updater.download()
    const file = join(root, 'updates', NAME)
    expect(await readFile(file)).toEqual(CONTENT)
    expect(installer.prepare).toHaveBeenCalledWith(file)
    expect(states.map((state) => state.status)).toEqual(['available', 'checking', 'downloading', 'downloading', 'preparing', 'ready', 'installing'])
    expect(quit).toHaveBeenCalledOnce()
    expect(installer.launch).not.toHaveBeenCalled()
    updater.launchPending()
    expect(installer.launch).toHaveBeenCalledWith(file, expect.any(Function))
  })
  const newer = () => {
    const name = 'thebooth-0.5.0-mac-arm64.dmg'
    return release({
      tag: 'v0.5.0', body: notes('0.5.0').body,
      asset: { name, browser_download_url: `https://github.com/thewronghand/thebooth/releases/download/v0.5.0/${name}` }
    })
  }
  const offerOfNewer = { status: 'available', version: '0.5.0', current: '0.3.0', notes: ['0.5.0', '0.4.0'].map((version) => ({ version, changes: `- ${version} 내용` })) }
  const publishNewer = () => request.mockImplementation(async (url) =>
    url === RELEASE_API ? Response.json(newer()) : url === RELEASES_API ? Response.json([newer(), notes('0.4.0')]) : new Response(CONTENT))
  it('안내한 뒤 더 새 버전이 나왔으면 받지 않고 새 버전을 안내하며, 다시 누르면 그 버전을 받는다', async () => {
    const updater = create()
    await updater.check(false)
    publishNewer()
    await updater.download()
    expect(updater.getState()).toEqual(offerOfNewer)
    expect(downloads()).toBe(0)
    expect(quit).not.toHaveBeenCalled()
    await updater.download()
    expect(installer.prepare).toHaveBeenCalledExactlyOnceWith(join(root, 'updates', 'thebooth-0.5.0-mac-arm64.dmg'))
    expect(quit).toHaveBeenCalledOnce()
  })
  it('새 버전을 안내하는 중에도 직접 확인하면 다시 확인한다', async () => {
    const updater = create()
    await updater.check(false)
    publishNewer()
    await updater.check(true)
    expect(updater.getState()).toEqual(offerOfNewer)
  })
  it('받기 전 확인에 실패하면 안내한 버전을 받는다', async () => {
    const updater = create()
    await updater.check(false)
    request.mockImplementation(async (url) => url === RELEASE_API ? new Response('', { status: 403 }) : new Response(CONTENT))
    await updater.download()
    expect(downloads()).toBe(1)
    expect(quit).toHaveBeenCalledOnce()
  })
  it('받기 전 확인을 취소하면 받지 않는다', async () => {
    const updater = create()
    await updater.check(false)
    let answer: (response: Response) => void = () => {}
    request.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    const running = updater.download()
    expect(updater.getState()).toEqual({ status: 'checking' })
    updater.dismiss()
    answer(Response.json(newer()))
    await running
    expect(updater.getState()).toEqual({ status: 'idle' })
    expect(downloads()).toBe(0)
  })
  it('릴리스를 물을 때는 저장해 둔 응답을 그대로 쓰지 않는다', async () => {
    await create().check(false)
    for (const url of [RELEASE_API, RELEASES_API]) expect(request).toHaveBeenCalledWith(url, expect.objectContaining({ cache: 'no-cache' }))
  })
  it.each([
    ['내용이 다른', Buffer.alloc(CONTENT.length, 'x')], ['더 큰', Buffer.concat([CONTENT, CONTENT])], ['잘린', CONTENT.subarray(0, 3)]
  ])('%s 파일은 설치하지 않고 남기지 않는다', async (_label, content) => {
    serve(() => new Response(content))
    const updater = create()
    await updater.check(false)
    await updater.download()
    expect(updater.getState()).toEqual({ status: 'failed', message: FILE_MISMATCH, retry: 'download' })
    expect(installer.prepare).not.toHaveBeenCalled()
    expect(await readdir(join(root, 'updates'))).toEqual([])
    serve()
    await updater.download()
    expect(quit).toHaveBeenCalledOnce()
  })
  it.each([['busy', JOBS_RUNNING], ['jobs-unknown', JOBS_UNKNOWN]] as const)('작업 확인이 %s이면 끝내지 않고 다시 시작을 기다린다', async (reason, message) => {
    refusal = reason
    const updater = create()
    await updater.check(false)
    await updater.download()
    expect(updater.getState()).toEqual({ status: 'ready', version: '0.4.0', message })
    expect(quit).not.toHaveBeenCalled()
    refusal = null
    await updater.install()
    expect(quit).toHaveBeenCalledOnce()
  })
  it('저장 확인에서 취소하면 다음 종료 때 설치하지 않는다', async () => {
    const updater = create()
    await updater.check(false)
    await updater.download()
    updater.cancelInstall()
    expect(updater.getState()).toEqual({ status: 'ready', version: '0.4.0' })
    updater.launchPending()
    expect(installer.launch).not.toHaveBeenCalled()
  })
  it('나중에를 고르면 준비한 앱을 치우고, 다시 받을 때는 받아 둔 파일을 쓴다', async () => {
    refusal = 'busy'
    const updater = create()
    await updater.check(false)
    await updater.download()
    installer.discard.mockClear()
    updater.dismiss()
    await vi.waitFor(() => expect(installer.discard).toHaveBeenCalledOnce())
    await updater.check(true)
    await updater.download()
    expect(downloads()).toBe(1)
  })
  it('받는 중에 취소하면 멈추고 받던 파일을 지운다', async () => {
    request.mockImplementation(async (url, { signal }) => url === RELEASE_API ? Response.json(release()) : new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(CONTENT.subarray(0, 3))
        signal.addEventListener('abort', () => controller.error(signal.reason))
      }
    })))
    const updater = create()
    await updater.check(false)
    const running = updater.download()
    await vi.waitFor(() => expect(updater.getState()).toMatchObject({ status: 'downloading', progress: 3 / CONTENT.length }))
    updater.dismiss()
    await running
    expect(updater.getState()).toEqual({ status: 'idle' })
    expect(await readdir(join(root, 'updates'))).toEqual([])
    expect(installer.prepare).not.toHaveBeenCalled()
  })
  it('설치할 수 없는 위치면 받기 전에 알리고, 준비에 실패하면 치운다', async () => {
    installer.blocked.mockResolvedValueOnce(MOVE_APP_FIRST)
    const updater = create()
    await updater.check(false)
    await updater.download()
    expect(updater.getState()).toEqual({ status: 'failed', message: MOVE_APP_FIRST, retry: 'download' })
    expect(downloads()).toBe(0)
    installer.prepare.mockRejectedValueOnce(new Error('마운트 실패'))
    await updater.download()
    expect(updater.getState()).toEqual({ status: 'failed', message: PREPARE_FAILED, retry: 'download' })
    expect(installer.discard).toHaveBeenCalled()
  })
  it('이전 파일을 지우는 동안 다시 확인해도 결과를 알린다', async () => {
    let finishDiscard: () => void = () => {}
    installer.discard.mockImplementationOnce(() => new Promise<void>((resolve) => { finishDiscard = resolve }))
    const updater = create('0.4.0')
    await updater.check(false)
    await updater.check(true)
    expect(updater.getState()).toEqual({ status: 'latest', version: '0.4.0', notes: [] })
    finishDiscard()
  })
  it('작업을 확인하는 동안 설치가 취소되면 앱을 끝내지 않는다', async () => {
    refusal = 'busy'
    const updater = create()
    await updater.check(false)
    await updater.download()
    refusal = null
    const installing = updater.install()
    updater.cancelInstall()
    await installing
    expect(updater.getState()).toEqual({ status: 'ready', version: '0.4.0' })
    expect(quit).not.toHaveBeenCalled()
  })
  it('준비하는 중에 사용자가 앱을 끝내면 설치로 이어지지 않는다', async () => {
    const updater = create()
    installer.prepare.mockImplementationOnce(async () => { updater.stop() })
    await updater.check(false)
    await updater.download()
    updater.launchPending()
    expect(quit).not.toHaveBeenCalled()
    expect(installer.launch).not.toHaveBeenCalled()
    expect(installer.discard).toHaveBeenCalledTimes(3)
  })
  it('설치를 시작했는데 버전이 그대로면 다음에 켤 때 한 번 알린다', async () => {
    const updater = create()
    await updater.check(false)
    await updater.download()
    updater.launchPending()
    const next = create()
    await next.check(false)
    expect(next.getState()).toEqual({ status: 'failed', message: LAST_INSTALL_FAILED, retry: 'download' })
    const later = create()
    await later.check(false)
    expect(later.getState().status).toBe('available')
  })
  it('준비 명령이 공간 부족으로 실패하고 정리도 실패하면 공간 부족을 알린다', async () => {
    installer.prepare.mockImplementationOnce(async () => {
      installer.discard.mockRejectedValueOnce(new Error('정리 실패'))
      throw Object.assign(new Error('ditto'), { code: 1, stderr: 'ditto: No space left on device' })
    })
    const updater = create()
    await updater.check(false)
    await updater.download()
    expect(updater.getState()).toEqual({ status: 'failed', message: DISK_FULL, retry: 'download' })
  })
  it('켤 때 확인에 실패해도 준비하다 남은 앱을 치운다', async () => {
    request.mockRejectedValue(new Error('오프라인'))
    await create().check(false)
    await vi.waitFor(() => expect(installer.discard).toHaveBeenCalledOnce())
  })
  it('설치 프로그램을 실행하지 못해도 종료를 막지 않는다', async () => {
    installer.launch.mockImplementationOnce(() => { throw new Error('spawn UNKNOWN') })
    const updater = create()
    await updater.check(false)
    await updater.download()
    expect(() => updater.launchPending()).not.toThrow()
  })
  it('최신 버전이면 남은 설치 파일을 지운다', async () => {
    await mkdir(join(root, 'updates'))
    await writeFile(join(root, 'updates', NAME), CONTENT)
    await create('0.4.0').check(false)
    await vi.waitFor(async () => expect(await readdir(root)).toEqual([]))
  })
})

describe.skipIf(process.platform === 'win32')('맥 앱 교체', () => {
  let root: string
  const paths = () => [join(root, 'thebooth.app'), join(root, 'staged.app'), join(root, 'previous.app')]
  async function bundle(path: string, version: string): Promise<void> {
    await mkdir(path)
    await writeFile(join(path, 'version'), version)
  }
  async function swap(pid: number): Promise<string> {
    await writeFile(join(root, 'open'), `#!/bin/sh\necho "$1" > "${root}/opened"\n`)
    await chmod(join(root, 'open'), 0o755)
    await promisify(execFile)('/bin/sh', ['-c', MAC_SWAP_SCRIPT, 'test', String(pid), ...paths(), join(root, 'install.log')], { env: { PATH: `${root}:/bin:/usr/bin` } })
    return (await readFile(join(root, 'opened'), 'utf8')).trim()
  }
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'thebooth-swap-')) })
  afterEach(async () => { await rm(root, { recursive: true, force: true }) })

  it('앱이 끝난 뒤 새 앱으로 바꾸고 다시 연다', async () => {
    const [app, staged] = paths()
    await bundle(app, 'old'); await bundle(staged, 'new')
    const running = spawn('/bin/sleep', ['0.5'])
    expect(await swap(running.pid!)).toBe(app)
    expect(await readFile(join(app, 'version'), 'utf8')).toBe('new')
    expect((await readdir(root)).sort()).toEqual(['install.log', 'open', 'opened', 'thebooth.app'])
  })
  it('새 앱을 옮기지 못하면 원래 앱을 되돌려 연다', async () => {
    const [app] = paths()
    await bundle(app, 'old')
    expect(await swap(spawnSync('/usr/bin/true').pid)).toBe(app)
    expect(await readFile(join(app, 'version'), 'utf8')).toBe('old')
    expect(await readFile(join(root, 'install.log'), 'utf8')).toContain('staged.app')
  })
  it('임시 경로에서 실행 중이거나 앱 폴더에 쓸 수 없으면 옮기라고 한다', async () => {
    const at = (bundlePath: string) => new MacInstaller(join(bundlePath, 'Contents/MacOS/thebooth'), join(root, 'updates')).blocked()
    await expect(at(join(root, 'thebooth.app'))).resolves.toBeNull()
    await expect(at(join(root, 'AppTranslocation/thebooth.app'))).resolves.toBe(MOVE_APP_FIRST)
    await expect(at(join(root, '없는 폴더/thebooth.app'))).resolves.toBe(MOVE_APP_FIRST)
  })
})

function emptyAsar(): Buffer {
  const json = Buffer.from(JSON.stringify({ files: { out: { files: {} } } }))
  const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4)
  json.copy(padded)
  const sizes = Buffer.alloc(16)
  ;[4, padded.length + 8, padded.length + 4, json.length].forEach((value, index) => sizes.writeUInt32LE(value, index * 4))
  return Buffer.concat([sizes, padded])
}

describe.skipIf(process.platform !== 'darwin')('Electron에서 준비한 앱 치우기', () => {
  it('app.asar가 든 앱 번들도 남기지 않고 지운다', async () => {
    const root = await mkdtemp(join(tmpdir(), 'thebooth-asar-'))
    try {
      const resources = join(root, '.thebooth-update.app/Contents/Resources')
      await mkdir(resources, { recursive: true })
      await writeFile(join(resources, 'app.asar'), emptyAsar())
      const script = `import(${JSON.stringify(new URL('../src/main/updateInstaller.ts', import.meta.url).href)}).then(({ MacInstaller }) => new MacInstaller(${JSON.stringify(join(root, 'thebooth.app/Contents/MacOS/thebooth'))}, ${JSON.stringify(join(root, 'updates'))}).discard())`
      await promisify(execFile)(createRequire(import.meta.url)('electron') as string, ['-e', script], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
      expect(await readdir(root)).toEqual([])
    } finally {
      await promisify(execFile)('/bin/rm', ['-rf', root])
    }
  })
})
