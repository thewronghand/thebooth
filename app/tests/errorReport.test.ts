import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { engineErrorLine, engineStateReport } from '@main/engineErrors'
import { ErrorReporter } from '@main/errorReporter'
import { createSentrySender } from '@main/sentry'
import { cleanReport, errorReport, reportText, type ErrorReport, type ErrorSharing } from '@shared/errorReport'

const SECRETS = ['/Users/hong', '비밀 노래', '홍길동']

function failure(): Error {
  const error = Object.assign(new TypeError('비밀 노래.mp3를 /Users/hong/음악에서 읽지 못했습니다\n    at 홍길동 (/Users/hong/비밀 노래.mp3:1:2)'), { code: 'ENOENT' })
  error.stack = `TypeError: ${error.message}\n    at openSong (file:///Users/hong/Applications/thebooth.app/Contents/Resources/app.asar/out/main/index.js:120:7)\n    at async Object.run (app://thebooth/assets/index-AbC1.js:9:1)\n    at 홍길동 (/Users/hong/비밀 노래.mp3:1:2)\n    at node:internal/process/task_queues:95:5`
  return error
}

function report(patch: Partial<ErrorReport> = {}): ErrorReport {
  return { source: 'main', level: 'error', kind: 'TypeError', code: null, note: null, frames: [{ file: 'index.js', line: 1, call: 'run' }], ...patch }
}

describe('오류 보고에서 개인 내용 빼기', () => {
  it('메시지와 경로는 버리고 오류 종류, 코드, 코드 위치만 남긴다', () => {
    const made = errorReport('main', 'error', failure(), '[app] 창을 열지 못했습니다.')
    expect(made).toEqual({
      source: 'main', level: 'error', kind: 'TypeError', code: 'ENOENT', note: '[app] 창을 열지 못했습니다.',
      frames: [
        { file: 'index.js', line: 120, call: 'openSong' },
        { file: 'index-AbC1.js', line: 9, call: 'async Object.run' },
        { file: '(외부)', line: 1, call: null },
        { file: 'node:internal/process/task_queues', line: 95, call: null }
      ]
    })
    for (const secret of SECRETS) expect(JSON.stringify(made) + reportText(made)).not.toContain(secret)
  })

  it('Error가 아닌 값의 내용은 남기지 않는다', () => {
    expect(errorReport('renderer', 'error', '비밀 노래')).toEqual({ source: 'renderer', level: 'error', kind: 'Error', code: null, note: null, frames: [] })
  })

  it('다른 프로세스가 보낸 보고도 다시 거른다', () => {
    const made = cleanReport({ source: 'renderer', level: 'error', kind: '비밀 노래', code: '/Users/hong', note: '/Users/hong/비밀 노래', frames: [{ file: '/Users/hong/비밀 노래.mp3', line: '3', call: '홍길동' }, null], message: '비밀 노래' })
    expect(made).toEqual({ source: 'renderer', level: 'error', kind: 'Error', code: null, note: null, frames: [{ file: '(외부)', line: null, call: null }] })
    expect(cleanReport({ source: 'other', level: 'error' })).toBeNull()
    expect(cleanReport(null)).toBeNull()
  })
})

const CARD = { name: 'NVIDIA GeForce RTX 3060 Laptop GPU', memory_bytes: 6 * 2 ** 30, driver: '560.94', code: 719 }

describe('처리 엔진 오류 읽기', () => {
  it('그래픽카드 정보는 정한 항목만, 엔진이 알린 오류에서만 받는다', () => {
    const line = (gpu: unknown) => engineErrorLine(`THEBOOTH_ERROR ${JSON.stringify({ level: 'error', kind: 'AcceleratorError', code: null, frames: [], gpu })}`)
    expect(line({ ...CARD, serial: '비밀 노래' })?.gpu).toEqual(CARD)
    expect(line({ name: '/Users/hong/비밀 노래', memory_bytes: -1, driver: '비밀 노래', code: '719' })?.gpu).toEqual({ name: null, memory_bytes: null, driver: null, code: null })
    for (const none of [undefined, null, '비밀 노래']) expect(line(none)).not.toHaveProperty('gpu')
    expect(cleanReport({ ...report({ source: 'renderer' }), gpu: CARD })).not.toHaveProperty('gpu')
  })

  it('그래픽카드 정보는 로컬 기록·복사·의견 보내기에 쓰는 글에 넣지 않는다', () => {
    expect(reportText(report({ source: 'engine', gpu: CARD }))).toBe(reportText(report({ source: 'engine' })))
  })

  it('엔진이 알린 오류 줄을 읽고, 형식이 깨진 줄은 버린다', () => {
    expect(engineErrorLine('THEBOOTH_ERROR {"level":"error","kind":"RenderError","code":1,"frames":[{"file":"video.py","line":142,"call":"run"}]}'))
      .toEqual({ source: 'engine', level: 'error', kind: 'RenderError', code: '1', note: null, frames: [{ file: 'video.py', line: 142, call: 'run' }] })
    expect(engineErrorLine('THEBOOTH_ERROR {깨짐')).toBeNull()
    expect(engineErrorLine('INFO: 시작')).toBeNull()
  })

  it('강제 종료나 네이티브 충돌에는 이전 작업의 트레이스백을 붙이지 않는다', () => {
    const stderrTail = ['Traceback (most recent call last):', '  File "/a/jobs.py", line 3, in run', 'KeyError: 1']
    for (const end of [{ code: null, signal: 'SIGKILL' as const }, { code: 3221225477, signal: null }]) {
      expect(engineStateReport({ status: 'exited', ...end, stderrTail })).toMatchObject({ kind: 'EngineExited', frames: [] })
    }
    expect(engineStateReport({ status: 'exited', code: 1, signal: null, stderrTail })).toMatchObject({ kind: 'KeyError' })
  })

  it('시작하다 죽으면 stderr의 트레이스백에서 종류와 위치만 뽑는다', () => {
    const made = engineStateReport({ status: 'failed', message: '처리 엔진 실행 실패: spawn /Users/hong/python ENOENT', stderrTail: ['Traceback (most recent call last):', '  File "/Users/hong/a/cli.py", line 3, in <module>', '    import torch', '  File "/Users/hong/b/torch/__init__.py", line 9, in load', '    비밀 노래', 'ModuleNotFoundError: 비밀 노래'] })
    expect(made).toEqual({ source: 'engine', level: 'error', kind: 'ModuleNotFoundError', code: null, note: '처리 엔진 실행 실패', frames: [{ file: '__init__.py', line: 9, call: 'load' }, { file: 'cli.py', line: 3, call: '<module>' }] })
    expect(engineStateReport({ status: 'exited', code: null, signal: 'SIGKILL', stderrTail: [] })).toMatchObject({ kind: 'EngineExited', code: 'SIGKILL' })
    expect(engineStateReport({ status: 'starting' })).toBeNull()
  })
})

describe('오류 기록과 동의', () => {
  let folder = ''
  beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), 'thebooth-errors-')) })
  afterEach(async () => { await rm(folder, { recursive: true, force: true }) })

  function reporter(send: ((report: ErrorReport) => void) | null = vi.fn()) {
    const states: ErrorSharing[] = []
    const made = new ErrorReporter({ logPath: join(folder, 'Logs', 'errors.log'), settingsPath: join(folder, 'error-sharing.json'), system: () => 'thebooth 1.2.3 · macOS 26.5', send, onSharing: (state) => states.push(state) })
    return { made, states, send: send as ReturnType<typeof vi.fn> }
  }

  it('동의 전에는 보내지 않고 묻기만 하다가, 동의하면 기다리던 것까지 보낸다', async () => {
    const { made, states, send } = reporter()
    expect(await made.sharing()).toEqual({ available: true, consent: null, asking: null })
    made.record(report())
    expect(await made.sharing()).toEqual({ available: true, consent: null, asking: 'first' })
    expect(send).not.toHaveBeenCalled()
    expect(await made.setConsent(true)).toEqual({ available: true, consent: 'on', asking: null })
    made.record(report({ kind: 'RangeError' }))
    await made.sharing()
    expect(send.mock.calls.map(([item]) => item.kind)).toEqual(['TypeError', 'RangeError'])
    expect(states.at(-1)).toEqual({ available: true, consent: 'on', asking: null })
  })

  it('거절하면 기다리던 것을 버리고, 다시 켜도 거절 중에 난 오류는 보내지 않는다', async () => {
    const { made, send } = reporter()
    made.record(report())
    await made.setConsent(false)
    made.record(report({ kind: 'RangeError' }))
    expect(await made.sharing()).toEqual({ available: true, consent: 'off', asking: null })
    await made.setConsent(true)
    expect(send).not.toHaveBeenCalled()
    for (let count = 0; count < 9; count += 1) made.record(report({ kind: 'RangeError' }))
    await made.sharing()
    expect(send).toHaveBeenCalledOnce()
  })

  it('답을 다음 실행에도 쓴다', async () => {
    const first = reporter()
    first.made.record(report()); await first.made.setConsent(true)
    const second = reporter()
    second.made.record(report()); await second.made.sharing()
    expect(second.send).toHaveBeenCalledOnce()
  })

  describe('그래픽카드 정보가 늘어난 뒤의 재동의', () => {
    const settings = () => join(folder, 'error-sharing.json')
    const saved = async (): Promise<unknown> => JSON.parse(await readFile(settings(), 'utf8')) as unknown
    const old = (consent: 'on' | 'off') => writeFile(settings(), JSON.stringify({ consent }))

    it('전부터 켜 둔 사람에게는 오류가 없어도 묻고, 동의하면 그동안 난 오류부터 보낸다', async () => {
      await old('on')
      const { made, send } = reporter()
      expect(await made.sharing()).toEqual({ available: true, consent: null, asking: 'renew' })
      made.record(report({ source: 'engine', gpu: CARD }))
      expect((await made.sharing()).asking).toBe('renew')
      expect(send).not.toHaveBeenCalled()
      expect(await made.setConsent(true)).toEqual({ available: true, consent: 'on', asking: null })
      expect(send.mock.calls.map(([item]) => item.gpu)).toEqual([CARD])
      expect(await reporter().made.sharing()).toEqual({ available: true, consent: 'on', asking: null })
    })

    it('거부하면 꺼지고 그동안 난 오류를 버리며, 다시 켜면 묻지 않고 보낸다', async () => {
      await old('on')
      const { made, send } = reporter()
      made.record(report())
      expect(await made.setConsent(false)).toEqual({ available: true, consent: 'off', asking: null })
      const next = reporter()
      expect(await next.made.sharing()).toEqual({ available: true, consent: 'off', asking: null })
      expect(await next.made.setConsent(true)).toEqual({ available: true, consent: 'on', asking: null })
      next.made.record(report({ source: 'engine', gpu: CARD })); await next.made.sharing()
      expect(send).not.toHaveBeenCalled(); expect(next.send).toHaveBeenCalledOnce()
      expect((await reporter().made.sharing()).asking).toBeNull()
    })

    it('답하지 않으면 보내지 않고, 다음 실행 때 다시 묻는다', async () => {
      await old('on')
      const { made, send } = reporter()
      made.record(report()); await made.sharing()
      expect(send).not.toHaveBeenCalled()
      expect(await saved()).toEqual({ consent: 'on' })
      expect((await reporter().made.sharing()).asking).toBe('renew')
    })

    it('꺼 둔 사람과 처음 쓰는 사람, 보낼 곳이 없는 빌드에서는 묻지 않는다', async () => {
      expect((await reporter().made.sharing()).asking).toBeNull()
      await old('on')
      expect((await reporter(null).made.sharing()).asking).toBeNull()
      await old('off')
      expect(await reporter().made.sharing()).toEqual({ available: true, consent: 'off', asking: null })
    })
  })

  it('경고는 기록만 하고, 같은 오류는 한 번만 보내며 기록도 다섯 번까지만 남긴다', async () => {
    const { made, send } = reporter()
    await made.setConsent(true)
    made.record(report({ level: 'warning', kind: 'OSError' }))
    for (let count = 0; count < 9; count += 1) made.record(report())
    await made.sharing()
    expect(send).toHaveBeenCalledOnce()
    const log = await readFile(join(folder, 'Logs', 'errors.log'), 'utf8')
    expect(log.match(/오류 TypeError/g)).toHaveLength(5)
    expect(log).toContain('경고 OSError')
  })

  it('같은 자리의 그래픽카드 오류라도 번호가 다르면 따로 보낸다', async () => {
    const { made, send } = reporter()
    await made.setConsent(true)
    for (const code of [719, 700, 719]) made.record(report({ source: 'engine', gpu: { ...CARD, code } }))
    await made.sharing()
    expect(send.mock.calls.map(([item]) => item.gpu.code)).toEqual([719, 700])
  })

  it('한 번 켤 때 보내는 수를 제한한다', async () => {
    const { made, send } = reporter()
    await made.setConsent(true)
    for (let count = 0; count < 30; count += 1) made.record(report({ kind: `E${count}` }))
    await made.sharing()
    expect(send).toHaveBeenCalledTimes(20)
  })

  it('보낼 곳이 없으면 묻지 않지만 기록과 복사는 된다', async () => {
    const { made, states } = reporter(null)
    made.record(report())
    expect(await made.sharing()).toEqual({ available: false, consent: null, asking: null })
    expect(states.every((state) => !state.asking)).toBe(true)
    const text = await made.copyText()
    expect(text).toContain('thebooth 1.2.3 · macOS 26.5')
    expect(text).toContain('오류 TypeError\n  index.js:1 run')
  })

  it('기록 파일이 1MB를 넘으면 옛 파일로 돌린다', async () => {
    const { made } = reporter()
    made.record(report()); await made.sharing()
    const path = join(folder, 'Logs', 'errors.log')
    await writeFile(path, 'x'.repeat(1024 * 1024 + 1))
    made.record(report({ kind: 'RangeError' })); await made.sharing()
    expect((await stat(`${path}.1`)).size).toBe(1024 * 1024 + 1)
    expect((await stat(path)).size).toBeLessThan(500)
  })

  it('설정을 저장하지 못하면 알리고 보내지 않는다', async () => {
    const send = vi.fn()
    await writeFile(join(folder, '막힘'), '')
    const made = new ErrorReporter({ logPath: join(folder, 'errors.log'), settingsPath: join(folder, '막힘', 'error-sharing.json'), system: () => '', send, onSharing: vi.fn() })
    made.record(report())
    await expect(made.setConsent(true)).rejects.toThrow()
    expect(send).not.toHaveBeenCalled()
    expect((await made.sharing()).consent).toBeNull()
  })
})

const USER_ID = '7d444840-9dc0-41d1-b245-5ffdce74fad2'
function sentry() {
  const bodies: string[] = []
  const fetch = vi.fn(async (_url: string, init: RequestInit) => { bodies.push(typeof init.body === 'string' ? init.body : new TextDecoder().decode(init.body as Uint8Array)); return new Response('{}') })
  const { sendReport, sendLaunch } = createSentrySender({ dsn: 'https://key@o1.ingest.de.sentry.io/2', version: '1.2.3', platform: 'win32', osVersion: '10.0.26100', arch: 'x64', variant: () => 'cu132', fetch })
  const send = (item: ErrorReport, userId: string | null = null) => sendReport(item, userId)
  return { bodies, fetch, send, sendLaunch }
}

it('Sentry로 나가는 내용 전체에 정한 항목만 있다', async () => {
  const { bodies, fetch, send } = sentry()
  send(errorReport('main', 'error', failure(), '[app] 창을 열지 못했습니다.'))
  await vi.waitFor(() => { expect(bodies).toHaveLength(1) })
  expect(fetch.mock.calls[0][0]).toMatch(/^https:\/\/o1\.ingest\.de\.sentry\.io\/api\/2\/envelope\//)
  const [, , line] = bodies[0].split('\n')
  const event = JSON.parse(line) as Record<string, unknown>
  expect(Object.keys(event).sort()).toEqual(['contexts', 'environment', 'event_id', 'exception', 'level', 'platform', 'release', 'sdk', 'tags', 'timestamp', 'user'])
  expect(event).toMatchObject({
    release: 'thebooth@1.2.3', user: { geo: {} }, tags: { source: 'main', arch: 'x64', code: 'ENOENT', variant: 'cu132' },
    contexts: { os: { name: 'Windows', version: '10.0.26100' } }, sdk: { settings: { infer_ip: 'never' } }
  })
  expect(event.user).toEqual({ geo: {} })
  expect((event.exception as { values: { type: string; stacktrace: { frames: { function: string }[] } }[] }).values[0]).toMatchObject({ type: 'TypeError', value: 'ENOENT · [app] 창을 열지 못했습니다.' })
  expect((event.exception as { values: { stacktrace: { frames: { function: string }[] } }[] }).values[0].stacktrace.frames.at(-1)).toMatchObject({ function: 'openSong' })
  expect(event.contexts).not.toHaveProperty('gpu')
  for (const secret of SECRETS) expect(bodies[0]).not.toContain(secret)
})

it('그래픽카드 오류를 Sentry로 보낼 때는 모델명·메모리·드라이버·오류 번호를 더한다', async () => {
  const { bodies, send } = sentry()
  send(report({ source: 'engine', kind: 'AcceleratorError', gpu: CARD }))
  send(report({ source: 'engine', kind: 'AcceleratorError', gpu: { name: null, memory_bytes: null, driver: null, code: null } }))
  await vi.waitFor(() => { expect(bodies).toHaveLength(2) })
  const [full, empty] = bodies.map((body) => JSON.parse(body.split('\n')[2]) as { contexts: Record<string, unknown>; tags: Record<string, unknown> })
  expect(full.contexts.gpu).toEqual({ name: CARD.name, memory_size: 6144, driver_version: '560.94' })
  expect(full.tags.code).toBe('719')
  expect(empty.contexts.gpu ?? {}).toEqual({}); expect(empty.tags).not.toHaveProperty('code')
})

it('통계에 동의한 사람의 오류에만 익명 번호를 붙인다', async () => {
  const { bodies, send } = sentry()
  send(report()); send(report(), USER_ID)
  await vi.waitFor(() => { expect(bodies).toHaveLength(2) })
  expect(bodies.map((body) => (JSON.parse(body.split('\n')[2]) as { user: unknown }).user)).toEqual([{ geo: {} }, { geo: {}, id: USER_ID }])
})

it('앱을 켠 기록에는 번호·버전·시각만 담는다', async () => {
  const { bodies, sendLaunch } = sentry()
  sendLaunch(USER_ID)
  await vi.waitFor(() => { expect(bodies).toHaveLength(1) })
  const [envelope, item, line] = bodies[0].split('\n').map((row) => JSON.parse(row) as Record<string, unknown>)
  expect(Object.keys(envelope).sort()).toEqual(['sdk', 'sent_at'])
  expect(item).toEqual({ type: 'session' })
  expect(line).toEqual({ sid: expect.any(String) as string, init: true, started: expect.any(String) as string, timestamp: expect.any(String) as string, status: 'ok', errors: 0, did: USER_ID, duration: expect.any(Number) as number, attrs: { release: 'thebooth@1.2.3', environment: 'production' } })
})
