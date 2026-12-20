import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { open, type FileHandle } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, isAbsolute } from 'node:path'
import { Readable } from 'node:stream'
import { PHONE_FILE_MAX_BYTES, PRACTICE_FILE_EXTENSION, writePhoneTicket, type PhoneSendProblem, type PhoneSendState } from '@shared/phoneSend'

const TOKEN_BYTES = 24
const LIFETIME_MS = 5 * 60_000
const IDLE_MS = 20_000
const HEADERS_TIMEOUT_MS = 5_000
const REPORT_INTERVAL_MS = 100
const CHUNK_BYTES = 256 * 1024
const ZIP_HEAD = Buffer.from([0x50, 0x4b, 3, 4])

export interface PhoneSenderOptions {
  addresses: () => string[]
  onState: (state: PhoneSendState) => void
  lifetimeMs?: number
  idleMs?: number
}

class SendFailure extends Error {
  constructor(readonly problem: PhoneSendProblem) { super(problem) }
}

export function isPracticeFilePath(path: unknown): path is string {
  return typeof path === 'string' && isAbsolute(path) && extname(path).toLowerCase() === PRACTICE_FILE_EXTENSION
}

async function checkedSize(file: FileHandle): Promise<number> {
  const info = await file.stat()
  const { buffer } = info.isFile() ? await file.read(Buffer.alloc(ZIP_HEAD.length), 0, ZIP_HEAD.length, 0) : { buffer: Buffer.alloc(0) }
  if (!buffer.equals(ZIP_HEAD)) throw new SendFailure('file')
  if (info.size > PHONE_FILE_MAX_BYTES) throw new SendFailure('large')
  return info.size
}

export async function listen(server: Server, host: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen({ host, port: 0, exclusive: true }, () => { server.off('error', reject); resolve() })
  })
}

class PhoneSendSession {
  private readonly path = Buffer.from(`/${randomBytes(TOKEN_BYTES).toString('base64url')}`)
  private readonly servers: Server[] = []
  private file: FileHandle | undefined
  private size = 0
  private ticket = ''
  private transfer: ServerResponse | undefined
  private delivered = false
  private timer: NodeJS.Timeout | undefined
  private confirmation: NodeJS.Timeout | undefined
  private expired = false
  private closed = false

  constructor(private readonly options: PhoneSenderOptions) {}

  async start(path: string): Promise<void> {
    this.report({ status: 'preparing' })
    try {
      await this.prepare(path)
    } catch (error) {
      this.finish({ status: 'failed', problem: error instanceof SendFailure ? error.problem : 'file' })
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.timer)
    clearTimeout(this.confirmation)
    this.transfer?.destroy()
    for (const server of this.servers) { server.close(); server.closeAllConnections() }
    void this.file?.close().catch(() => {})
  }

  private async prepare(path: string): Promise<void> {
    const addresses = this.options.addresses()
    if (!addresses.length) throw new SendFailure('no-address')
    const file = await open(path, 'r')
    if (this.closed) { await file.close(); return }
    this.file = file
    this.size = await checkedSize(file)
    const digest = createHash('sha256')
    for await (const chunk of this.read(file)) {
      if (this.closed) return
      digest.update(chunk)
    }
    const hosts = await this.open(addresses)
    if (this.closed) return
    this.ticket = writePhoneTicket({ size: this.size, sha256: digest.digest('base64url'), token: this.path.toString().slice(1), hosts })
    this.timer = setTimeout(() => this.expire(), this.options.lifetimeMs ?? LIFETIME_MS)
    this.report({ status: 'waiting', ticket: this.ticket, interrupted: false })
  }

  private async open(addresses: readonly string[]): Promise<string[]> {
    const hosts: string[] = []
    for (const address of addresses) {
      if (this.closed) break
      const server = createServer({ headersTimeout: HEADERS_TIMEOUT_MS, requestTimeout: HEADERS_TIMEOUT_MS }, (request, response) => this.answer(request, response))
      this.servers.push(server)
      try {
        await listen(server, address)
        hosts.push(`${address}:${(server.address() as AddressInfo).port}`)
      } catch { server.close() }
    }
    if (this.closed) { for (const server of this.servers) server.close() }
    else if (!hosts.length) throw new SendFailure('listen')
    return hosts
  }

  private async *read(file: FileHandle): AsyncGenerator<Buffer> {
    for (let position = 0; position < this.size;) {
      const chunk = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, this.size - position))
      const { bytesRead } = await file.read(chunk, 0, chunk.length, position)
      if (!bytesRead) throw new SendFailure('file')
      position += bytesRead
      yield chunk.subarray(0, bytesRead)
    }
  }

  private answer(request: IncomingMessage, response: ServerResponse): void {
    const asked = Buffer.from(request.url ?? '')
    const known = asked.length === this.path.length && timingSafeEqual(asked, this.path) && !this.closed
    if (known && request.method === 'GET' && this.file && !this.expired) this.send(this.file, response)
    else if (known && request.method === 'POST' && this.delivered) response.writeHead(204, { Connection: 'close' }).end(() => this.finish({ status: 'done' }))
    else response.writeHead(404, { Connection: 'close' }).end()
  }

  private send(file: FileHandle, response: ServerResponse): void {
    const previous = this.transfer
    this.transfer = response
    previous?.destroy()
    this.delivered = false
    clearTimeout(this.confirmation)
    this.confirmation = undefined
    let sent = 0
    let reported = 0
    const source = Readable.from(this.read(file), { objectMode: false, highWaterMark: CHUNK_BYTES })
    source.on('data', (chunk: Buffer) => {
      sent += chunk.length
      const now = Date.now()
      if (this.transfer !== response || now - reported < REPORT_INTERVAL_MS) return
      reported = now
      this.report({ status: 'sending', sent, total: this.size })
    })
    source.on('error', () => { if (this.transfer === response) this.finish({ status: 'failed', problem: 'file' }) })
    response.setTimeout(this.options.idleMs ?? IDLE_MS, () => response.destroy())
    response.on('close', () => {
      source.destroy()
      if (this.transfer !== response) return
      this.transfer = undefined
      if (response.writableFinished) this.awaitConfirmation()
      else this.interrupt()
    })
    response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': this.size, 'Cache-Control': 'no-store', Connection: 'close' })
    source.pipe(response)
  }

  private expire(): void {
    this.expired = true
    if (!this.transfer && !this.confirmation) this.finish({ status: 'failed', problem: 'expired' })
  }

  private awaitConfirmation(): void {
    this.delivered = true
    this.report({ status: 'sending', sent: this.size, total: this.size })
    this.confirmation = setTimeout(() => { this.confirmation = undefined; this.interrupt() }, this.options.idleMs ?? IDLE_MS)
  }

  private interrupt(): void {
    if (this.expired) this.finish({ status: 'failed', problem: 'expired' })
    else this.report({ status: 'waiting', ticket: this.ticket, interrupted: true })
  }

  private finish(state: PhoneSendState): void {
    this.report(state)
    this.close()
  }

  private report(state: PhoneSendState): void {
    if (!this.closed) this.options.onState(state)
  }
}

export class PhoneSender {
  private session: PhoneSendSession | undefined

  constructor(private readonly options: PhoneSenderOptions) {}

  async start(path: string): Promise<void> {
    this.stop()
    const session = new PhoneSendSession(this.options)
    this.session = session
    await session.start(path)
  }

  stop(): void {
    this.session?.close()
    this.session = undefined
  }
}
