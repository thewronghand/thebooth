import { createHash, pbkdf2, randomBytes } from 'node:crypto'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { request, type IncomingMessage } from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PhoneAppShare, type PhoneAppShareOptions } from '@main/phoneAppShare'
import { MissingAsset, parseReleaseAsset } from '@main/updateRelease'
import { PHONE_APP_MIME, type PhoneAppState } from '@shared/phoneApp'

const LOCAL = '127.0.0.1'
const VERSION = '0.9.0'
const NAME = `thebooth-${VERSION}-android.apk`
const API = `https://api.github.com/repos/thewronghand/thebooth/releases/tags/v${VERSION}`
const FILE_URL = `https://github.com/thewronghand/thebooth/releases/download/v${VERSION}/${NAME}`
const apk = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), randomBytes(2 * 1024 * 1024)])
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex')

function release(changes: { tag?: string; asset?: Record<string, unknown> | null } = {}) {
  const asset = changes.asset === null ? [] : [{ name: NAME, browser_download_url: FILE_URL, size: apk.length, digest: `sha256:${digest(apk)}`, ...changes.asset }]
  return { tag_name: changes.tag ?? `v${VERSION}`, assets: [{ name: `thebooth-${VERSION}-win-x64.exe` }, ...asset] }
}

type Route = Response | Error | ((signal: AbortSignal) => Response)
let folder = ''
let routes = new Map<string, Route>()
const shares: PhoneAppShare[] = []
const fetched: string[] = []

beforeEach(async () => {
  folder = join(await mkdtemp(join(tmpdir(), 'thebooth-app-')), 'phone-app')
  routes = new Map<string, Route>([[API, () => Response.json(release())], [FILE_URL, () => new Response(apk)]])
  fetched.length = 0
})
afterEach(async () => {
  for (const share of shares.splice(0)) share.stop()
  await rm(join(folder, '..'), { recursive: true, force: true })
})

const fakeFetch: PhoneAppShareOptions['fetch'] = async (url, { signal }) => {
  fetched.push(url)
  const route = routes.get(url)
  if (!route) return new Response(null, { status: 404 })
  if (route instanceof Error) throw route
  return route instanceof Response ? route : route(signal)
}

function create(options: Partial<PhoneAppShareOptions> = {}) {
  const states: PhoneAppState[] = []
  const share = new PhoneAppShare({ version: VERSION, folder, fetch: fakeFetch, addresses: () => [LOCAL], onState: (state) => states.push(state), ...options })
  shares.push(share)
  return { share, states, last: () => states.at(-1) }
}
async function ready(options: Partial<PhoneAppShareOptions> = {}) {
  const created = create(options)
  await created.share.start()
  const state = created.last()
  if (state?.status !== 'waiting') throw new Error(`기다리는 상태가 아님: ${JSON.stringify(state)}`)
  const url = new URL(state.urls[0])
  return { ...created, url: state.urls[0], urls: state.urls, port: Number(url.port), target: url.pathname }
}
function ask(port: number, target: string, method = 'GET'): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => { request({ host: LOCAL, port, path: target, method, agent: false }, resolve).on('error', reject).end() })
}
async function body(response: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of response) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}
const listening = (port: number) => new Promise<boolean>((resolve) => {
  const socket = connect(port, LOCAL, () => { socket.destroy(); resolve(true) })
  socket.on('error', () => resolve(false))
})

describe('릴리스에서 폰 앱 찾기', () => {
  it('요청한 버전의 릴리스에서만 APK를 고른다', () => {
    const named = (tagged: string) => tagged === VERSION ? NAME : null
    expect(parseReleaseAsset(release(), named)).toMatchObject({ version: VERSION, name: NAME, url: FILE_URL, size: apk.length, sha256: digest(apk) })
    expect(() => parseReleaseAsset(release({ tag: 'v0.9.1' }), named)).toThrow(MissingAsset)
    expect(() => parseReleaseAsset(release({ asset: null }), named)).toThrow(MissingAsset)
  })
})

describe('폰 앱 내주기', () => {
  it('자기 버전의 APK를 받아 확인하고, QR 주소로 APK 내려받기 헤더와 함께 내준다', async () => {
    const { port, target, url, states, last } = await ready()
    expect(fetched).toEqual([API, FILE_URL])
    expect(states[0]).toEqual({ status: 'fetching', progress: null })
    expect(states).toContainEqual({ status: 'fetching', progress: 1 })
    expect(url).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${port}/[A-Za-z0-9_-]{32}/${NAME}$`))
    const head = await ask(port, target, 'HEAD')
    expect([head.statusCode, (await body(head)).length]).toEqual([200, 0])
    const response = await ask(port, target)
    expect(response.statusCode).toBe(200)
    expect(response.headers).toMatchObject({ 'content-type': PHONE_APP_MIME, 'content-length': String(apk.length), 'content-disposition': `attachment; filename="${NAME}"` })
    expect((await body(response)).equals(apk)).toBe(true)
    await vi.waitFor(() => expect(last()).toEqual({ status: 'waiting', urls: [url], last: 'sent' }))
    expect((await body(await ask(port, target))).equals(apk)).toBe(true)
  })

  it('다른 경로·메서드·토큰은 404다', async () => {
    const { port, target, states } = await ready()
    const before = states.length
    const token = target.split('/')[1]
    const wrong = `${token.startsWith('A') ? 'B' : 'A'}${token.slice(1)}`
    for (const path of ['/', `/${token}`, `/${token}/`, `/${wrong}/${NAME}`, `${target}?a=1`, `/${token}/thebooth-0.8.0-android.apk`, `/${NAME}`]) {
      const response = await ask(port, path)
      expect([path, response.statusCode]).toEqual([path, 404])
      response.resume()
    }
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
      const response = await ask(port, target, method)
      expect([method, response.statusCode]).toEqual([method, 404])
      response.resume()
    }
    expect(states).toHaveLength(before)
  })

  it('받아 둔 APK가 릴리스와 같으면 다시 받지 않고, 다르면 지우고 다시 받는다', async () => {
    await (await ready()).share.stop()
    fetched.length = 0
    await ready()
    expect(fetched).toEqual([API])
    await writeFile(join(folder, NAME), 'bad')
    await writeFile(join(folder, 'thebooth-0.8.0-android.apk'), 'old')
    fetched.length = 0
    await ready()
    expect(fetched).toEqual([API, FILE_URL])
    expect((await readdir(folder)).sort()).toEqual([NAME, `${NAME}.sha256`])
  })

  it('릴리스를 확인하지 못하면 확인해 둔 APK로 내주고, 없으면 인터넷 문제로 끝낸다', async () => {
    routes.set(API, new TypeError('fetch failed'))
    const { last, share } = create()
    await share.start()
    expect(last()).toEqual({ status: 'failed', problem: 'offline' })
    routes.set(API, () => Response.json(release()))
    await ready()
    routes.set(API, new TypeError('fetch failed'))
    fetched.length = 0
    const { port, target } = await ready()
    expect(fetched).toEqual([API])
    expect((await body(await ask(port, target))).equals(apk)).toBe(true)
    routes.set(API, new Response(null, { status: 503 }))
    await ready()
    await rm(join(folder, `${NAME}.sha256`))
    routes.set(API, () => Response.json(release()))
    await ready()
    expect((await readdir(folder)).sort()).toEqual([NAME, `${NAME}.sha256`])
    routes.set(API, new TypeError('fetch failed'))
    await writeFile(join(folder, NAME), 'changed')
    const changed = create()
    await changed.share.start()
    expect(changed.last()).toEqual({ status: 'failed', problem: 'offline' })
  })

  it.each([
    ['릴리스가 없음', () => routes.set(API, new Response(null, { status: 404 }))],
    ['APK가 없음', () => routes.set(API, () => Response.json(release({ asset: null })))],
    ['다른 버전 릴리스', () => routes.set(API, () => Response.json(release({ tag: 'v0.9.1' })))],
    ['sha256이 없음', () => routes.set(API, () => Response.json(release({ asset: { digest: null } })))]
  ])('%s이면 이 버전의 폰 앱이 없다고 알린다', async (_name, arrange) => {
    arrange()
    const { share, last } = create()
    await share.start()
    expect(last()).toEqual({ status: 'failed', problem: 'missing' })
  })

  it('받은 파일이 릴리스와 다르면 남기지 않고 알린다', async () => {
    for (const wrong of [Buffer.concat([apk.subarray(1), Buffer.from([0])]), apk.subarray(0, 1000), Buffer.concat([apk, Buffer.from([1])])]) {
      routes.set(FILE_URL, () => new Response(wrong))
      const { share, last } = create()
      await share.start()
      expect(last()).toEqual({ status: 'failed', problem: 'mismatch' })
      expect(await readdir(folder)).toEqual([])
    }
  })

  it('주소가 없거나 열지 못하면 이유를 알린다', async () => {
    for (const [addresses, problem] of [[[], 'no-address'], [['192.0.2.1'], 'listen']] as const) {
      const { share, last } = create({ addresses: () => [...addresses] })
      await share.start()
      expect(last()).toEqual({ status: 'failed', problem })
    }
  })

  it('디스크가 바빠도 끝까지 보낸 것을 중간에 끊긴 것으로 알리지 않는다', async () => {
    const { port, target, url, last } = await ready()
    let busy = true
    const occupy = (): void => { if (busy) pbkdf2('a', 'b', 40_000, 32, 'sha256', occupy) }
    for (let worker = 0; worker < 8; worker += 1) occupy()
    try {
      expect((await body(await ask(port, target))).equals(apk)).toBe(true)
      await vi.waitFor(() => expect(last()?.status).toBe('waiting'))
      expect(last()).toEqual({ status: 'waiting', urls: [url], last: 'sent' })
    } finally { busy = false }
  })

  it('중간에 끊기면 같은 QR로 다시 기다린다', async () => {
    const { port, target, url, last } = await ready()
    const first = await ask(port, target)
    first.once('data', () => first.destroy())
    await vi.waitFor(() => expect(last()).toEqual({ status: 'waiting', urls: [url], last: 'interrupted' }))
  })

  it('시간이 지나면 닫되, 보낸 적이 있으면 완료로 끝낸다', async () => {
    const idle = await ready({ lifetimeMs: 50 })
    await vi.waitFor(() => expect(idle.last()).toEqual({ status: 'failed', problem: 'expired' }))
    expect(await listening(idle.port)).toBe(false)

    const sent = await ready({ lifetimeMs: 1_000 })
    expect((await body(await ask(sent.port, sent.target))).equals(apk)).toBe(true)
    await vi.waitFor(() => expect(sent.last()).toEqual({ status: 'done' }), 5_000)
    expect(await listening(sent.port)).toBe(false)
  })

  it('다시 시작하면 앞 세션이 끝난 뒤에 새로 받는다', async () => {
    let open: () => void = () => {}
    const gate = new Promise<void>((resolve) => { open = resolve })
    routes.set(FILE_URL, () => new Response(new ReadableStream({ async pull(controller) { await gate; controller.enqueue(apk); controller.close() } })))
    const { share, last } = create()
    const first = share.start()
    await vi.waitFor(() => expect(last()).toEqual({ status: 'fetching', progress: 0 }))
    const second = share.start()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(fetched).toEqual([API, FILE_URL])
    open()
    await Promise.all([first, second])
    expect(fetched).toEqual([API, FILE_URL, API])
    expect(last()?.status).toBe('waiting')
  })

  it('주소마다 QR 주소를 만들고, 열지 못한 주소는 뺀다', async () => {
    const { urls } = await ready({ addresses: () => [LOCAL, '192.0.2.1', LOCAL] })
    expect(urls).toHaveLength(2)
    expect(new Set(urls.map((item) => new URL(item).port)).size).toBe(2)
    expect(new Set(urls.map((item) => new URL(item).pathname)).size).toBe(1)
    for (const item of urls) expect((await body(await ask(Number(new URL(item).port), new URL(item).pathname))).equals(apk)).toBe(true)
  })

  it.each([
    ['API 요청 한도(403)', () => routes.set(API, new Response(null, { status: 403 })), 'limited'],
    ['API 요청 한도(429)', () => routes.set(API, new Response(null, { status: 429 })), 'limited'],
    ['API 서버 오류', () => routes.set(API, new Response(null, { status: 502 })), 'unavailable'],
    ['APK 파일 404', () => routes.set(FILE_URL, new Response(null, { status: 404 })), 'unavailable'],
    ['APK 파일 서버 오류', () => routes.set(FILE_URL, new Response(null, { status: 500 })), 'unavailable']
  ] as const)('%s이면 인터넷 연결과 구별해 알린다', async (_name, arrange, problem) => {
    arrange()
    const { share, last } = create()
    await share.start()
    expect(last()).toEqual({ status: 'failed', problem })
  })

  it('받다가 멈추면 멈춤으로 알린다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      routes.set(FILE_URL, (signal) => new Response(new ReadableStream({ start: (controller) => { signal.addEventListener('abort', () => controller.error(signal.reason)) } })))
      const { share, last } = create()
      const started = share.start()
      await vi.waitFor(() => expect(last()).toEqual({ status: 'fetching', progress: 0 }))
      await vi.advanceTimersByTimeAsync(60_000)
      await started
      expect(last()).toEqual({ status: 'failed', problem: 'stalled' })
    } finally { vi.useRealTimers() }
  })

  it('캐시 폴더에 쓸 수 없으면 권한 문제로 알린다', async () => {
    await writeFile(join(folder, '..', 'blocked'), 'file')
    const { share, last } = create({ folder: join(folder, '..', 'blocked', 'phone-app') })
    await share.start()
    expect(last()?.status).toBe('failed')
    const { chmod, mkdir } = await import('node:fs/promises')
    const locked = join(folder, '..', 'locked')
    await mkdir(locked)
    await chmod(locked, 0o500)
    try {
      const denied = create({ folder: join(locked, 'phone-app') })
      await denied.share.start()
      expect(denied.last()).toEqual({ status: 'failed', problem: 'write' })
    } finally { await chmod(locked, 0o700) }
  })

  it('새 APK를 받다 실패하면 예전 파일을 남기고, 받고 확인한 뒤에야 예전 파일을 지운다', async () => {
    const old = join(folder, 'thebooth-0.8.0-android.apk')
    const { mkdir } = await import('node:fs/promises')
    await mkdir(folder, { recursive: true })
    await writeFile(old, 'old')
    routes.set(FILE_URL, () => new Response(apk.subarray(0, 10)))
    await create().share.start()
    expect(await readdir(folder)).toEqual(['thebooth-0.8.0-android.apk'])
    routes.set(FILE_URL, () => new Response(apk))
    await ready()
    expect((await readdir(folder)).sort()).toEqual([NAME, `${NAME}.sha256`])
  })

  it('받는 쪽이 멈춰도 20초에 끊지 않고 QR 수명만큼 기다린다', async () => {
    const { port, target, last } = await ready({ lifetimeMs: 3_000 })
    const paused = await ask(port, target)
    paused.on('error', () => {})
    paused.pause()
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    expect(last()?.status).toBe('sending')
    await vi.waitFor(() => expect(last()).toEqual({ status: 'failed', problem: 'expired' }), 8_000)
  }, 15_000)

  it('닫으면 받던 것과 보내던 것을 모두 멈춘다', async () => {
    routes.set(FILE_URL, (signal) => new Response(new ReadableStream({ start: (controller) => {
      controller.enqueue(apk.subarray(0, 1024))
      signal.addEventListener('abort', () => controller.error(signal.reason))
    } })))
    const { share, states } = create()
    const started = share.start()
    await vi.waitFor(() => expect(states.at(-1)).toEqual({ status: 'fetching', progress: 0 }))
    share.stop()
    await started
    expect(states.at(-1)).toEqual({ status: 'fetching', progress: 0 })
    expect(await readdir(folder)).toEqual([])

    routes.set(FILE_URL, () => new Response(apk))
    const served = await ready()
    const response = await ask(served.port, served.target)
    served.share.stop()
    await expect(body(response)).rejects.toThrow()
    expect(await listening(served.port)).toBe(false)
  })
})
