import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { basename, join } from 'node:path'
import { PHONE_APP_MIME, phoneAppAssetName, type PhoneAppProblem, type PhoneAppState } from '@shared/phoneApp'
import { listen } from './phoneSender'
import { fileSha256 } from './updater'
import { MissingAsset, parseReleaseAsset, releaseTagApi, type UpdateRelease } from './updateRelease'
import { reportFailure } from '@shared/reportFailure'

const TOKEN_BYTES = 24
const LIFETIME_MS = 5 * 60_000
const HEADERS_TIMEOUT_MS = 5_000
const CHECK_TIMEOUT_MS = 15_000
const DOWNLOAD_STALL_MS = 60_000
const REPORT_INTERVAL_MS = 100
const DIGEST_SUFFIX = '.sha256'

export interface PhoneAppShareOptions {
  version: string
  folder: string
  fetch: (url: string, init: { signal: AbortSignal; headers?: Record<string, string> }) => Promise<Response>
  addresses: () => string[]
  onState: (state: PhoneAppState) => void
  lifetimeMs?: number
  idleMs?: number
}

const WRITE_DENIED = ['EACCES', 'EPERM', 'EROFS']

class ShareFailure extends Error {
  constructor(readonly problem: PhoneAppProblem) { super(problem) }
}

class ReleaseTrouble extends Error {
  constructor(readonly problem: PhoneAppProblem) { super(problem) }
}

function problemOf(error: unknown): PhoneAppProblem {
  if (error instanceof ShareFailure) return error.problem
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  if (code === 'ENOSPC') return 'disk'
  return typeof code === 'string' && WRITE_DENIED.includes(code) ? 'write' : 'offline'
}

class PhoneAppSession {
  private readonly abort = new AbortController()
  private readonly token = randomBytes(TOKEN_BYTES).toString('base64url')
  private readonly servers: Server[] = []
  private target = Buffer.alloc(0)
  private links: string[] = []
  private transfer: ServerResponse | undefined
  private sent = false
  private expired = false
  private timer: NodeJS.Timeout | undefined
  private closed = false

  constructor(private readonly options: PhoneAppShareOptions) {}

  async start(): Promise<void> {
    this.report({ status: 'fetching', progress: null })
    try {
      const path = await this.obtain()
      if (!this.closed) await this.serve(path)
    } catch (error) {
      if (this.closed) return
      reportFailure('[phone-app] 폰 앱을 준비하지 못했습니다.', error)
      this.finish({ status: 'failed', problem: problemOf(error) })
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.abort.abort()
    clearTimeout(this.timer)
    this.transfer?.destroy()
    for (const server of this.servers) { server.close(); server.closeAllConnections() }
  }

  private async obtain(): Promise<string> {
    const file = join(this.options.folder, phoneAppAssetName(this.options.version))
    let release: UpdateRelease
    try {
      release = await this.release()
    } catch (error) {
      if (error instanceof ShareFailure || this.closed) throw error
      reportFailure('[phone-app] 릴리스를 확인하지 못해 받아 둔 파일을 찾습니다.', error)
      if (await this.isCached(file)) return file
      throw new ShareFailure(error instanceof ReleaseTrouble ? error.problem : 'offline')
    }
    if (await fileSha256(file) !== release.sha256) await this.download(release, file)
    else await writeFile(`${file}${DIGEST_SUFFIX}`, release.sha256)
    return file
  }

  private async release(): Promise<UpdateRelease> {
    const { fetch, version } = this.options
    const response = await fetch(releaseTagApi(version), {
      signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)]),
      headers: { Accept: 'application/vnd.github+json' }
    })
    if (response.status === 404) throw new ShareFailure('missing')
    if (response.status === 403 || response.status === 429) throw new ReleaseTrouble('limited')
    if (!response.ok) throw new ReleaseTrouble('unavailable')
    const value: unknown = await response.json()
    try {
      return parseReleaseAsset(value, (tagged) => tagged === version ? phoneAppAssetName(version) : null)
    } catch (error) {
      if (!(error instanceof MissingAsset)) reportFailure('[phone-app] 릴리스의 폰 앱 정보가 올바르지 않습니다.', error)
      throw new ShareFailure('missing')
    }
  }

  private async isCached(file: string): Promise<boolean> {
    const recorded = await readFile(`${file}${DIGEST_SUFFIX}`, 'utf8').catch(() => null)
    return recorded !== null && await fileSha256(file) === recorded
  }

  private async download(release: UpdateRelease, file: string): Promise<void> {
    await mkdir(this.options.folder, { recursive: true })
    const stalled = new AbortController()
    const timer = setTimeout(() => stalled.abort(new Error('내려받기가 멈췄습니다.')), DOWNLOAD_STALL_MS)
    const partial = `${file}.part`
    try {
      this.report({ status: 'fetching', progress: 0 })
      const response = await this.options.fetch(release.url, { signal: AbortSignal.any([this.abort.signal, stalled.signal]) })
      if (!response.ok || !response.body) throw new ShareFailure('unavailable')
      const hash = createHash('sha256')
      const output = await open(partial, 'w')
      let received = 0
      let percent = 0
      try {
        const reader = response.body.getReader()
        for (let part = await reader.read(); !part.done; part = await reader.read()) {
          timer.refresh()
          received += part.value.byteLength
          if (received > release.size) throw new ShareFailure('mismatch')
          hash.update(part.value)
          await output.writeFile(part.value)
          const next = Math.floor(received / release.size * 100)
          if (next !== percent) {
            percent = next
            this.report({ status: 'fetching', progress: received / release.size })
          }
        }
      } finally {
        await output.close()
      }
      if (received !== release.size || hash.digest('hex') !== release.sha256) throw new ShareFailure('mismatch')
      await rename(partial, file)
      await writeFile(`${file}${DIGEST_SUFFIX}`, release.sha256)
    } catch (error) {
      if (stalled.signal.aborted && !this.abort.signal.aborted) throw new ShareFailure('stalled')
      throw error
    } finally {
      clearTimeout(timer)
      stalled.abort()
      await rm(partial, { force: true })
    }
    await this.removeOthers(file)
  }

  private async removeOthers(file: string): Promise<void> {
    const keep = [basename(file), `${basename(file)}${DIGEST_SUFFIX}`]
    const names = await readdir(this.options.folder)
    await Promise.all(names.filter((name) => !keep.includes(name)).map((name) => rm(join(this.options.folder, name), { recursive: true, force: true })))
  }

  private async serve(path: string): Promise<void> {
    const addresses = this.options.addresses()
    if (!addresses.length) throw new ShareFailure('no-address')
    const { size } = await stat(path)
    const name = basename(path)
    this.target = Buffer.from(`/${this.token}/${name}`)
    const hosts: string[] = []
    for (const address of addresses) {
      if (this.closed) return
      const server = createServer({ headersTimeout: HEADERS_TIMEOUT_MS, requestTimeout: HEADERS_TIMEOUT_MS }, (request, response) => this.answer(request, response, path, name, size))
      this.servers.push(server)
      try {
        await listen(server, address)
        hosts.push(`${address}:${(server.address() as AddressInfo).port}`)
      } catch { server.close() }
    }
    if (this.closed) { for (const server of this.servers) server.close(); return }
    if (!hosts.length) throw new ShareFailure('listen')
    this.links = hosts.map((host) => `http://${host}${this.target.toString()}`)
    this.timer = setTimeout(() => this.expire(), this.options.lifetimeMs ?? LIFETIME_MS)
    this.report({ status: 'waiting', urls: this.links, last: 'none' })
  }

  private answer(request: IncomingMessage, response: ServerResponse, path: string, name: string, size: number): void {
    const asked = Buffer.from(request.url ?? '')
    const known = asked.length === this.target.length && timingSafeEqual(asked, this.target) && !this.closed && !this.expired
    if (!known || (request.method !== 'GET' && request.method !== 'HEAD')) {
      response.writeHead(404, { Connection: 'close' }).end()
      return
    }
    const headers = {
      'Content-Type': PHONE_APP_MIME,
      'Content-Length': size,
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      Connection: 'close'
    }
    if (request.method === 'HEAD') response.writeHead(200, headers).end()
    else this.send(response, path, size, headers)
  }

  private send(response: ServerResponse, path: string, size: number, headers: Record<string, string | number>): void {
    const previous = this.transfer
    this.transfer = response
    previous?.destroy()
    let sent = 0
    let reported = 0
    const source = createReadStream(path, { end: size - 1 })
    source.on('data', (chunk) => {
      sent += chunk.length
      const now = Date.now()
      if (this.transfer !== response || now - reported < REPORT_INTERVAL_MS) return
      reported = now
      this.report({ status: 'sending', sent, total: size })
    })
    source.on('error', () => response.destroy())
    response.setTimeout(this.options.idleMs ?? this.options.lifetimeMs ?? LIFETIME_MS, () => response.destroy())
    response.on('close', () => {
      source.destroy()
      if (this.transfer !== response) return
      this.transfer = undefined
      if (response.writableFinished) this.sent = true
      if (this.expired) this.finishExpired()
      else this.report({ status: 'waiting', urls: this.links, last: response.writableFinished ? 'sent' : 'interrupted' })
    })
    response.writeHead(200, headers)
    source.pipe(response)
  }

  private expire(): void {
    this.expired = true
    if (!this.transfer) this.finishExpired()
  }

  private finishExpired(): void {
    this.finish(this.sent ? { status: 'done' } : { status: 'failed', problem: 'expired' })
  }

  private finish(state: PhoneAppState): void {
    this.report(state)
    this.close()
  }

  private report(state: PhoneAppState): void {
    if (!this.closed) this.options.onState(state)
  }
}

export class PhoneAppShare {
  private session: PhoneAppSession | undefined
  private running: Promise<void> = Promise.resolve()

  constructor(private readonly options: PhoneAppShareOptions) {}

  async start(): Promise<void> {
    this.stop()
    const session = new PhoneAppSession(this.options)
    this.session = session
    const previous = this.running
    const running = previous.then(() => this.session === session ? session.start() : undefined)
    this.running = running
    await running
  }

  stop(): void {
    this.session?.close()
    this.session = undefined
  }
}
