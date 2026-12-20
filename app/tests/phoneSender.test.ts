import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises'
import { request, type IncomingMessage } from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { isPracticeFilePath, PhoneSender, type PhoneSenderOptions } from '@main/phoneSender'
import { isPrivateIPv4, physicalPrivateAddresses, privateAddresses } from '@main/privateAddresses'
import { PHONE_FILE_MAX_BYTES, type PhoneSendState } from '@shared/phoneSend'

const LOCAL = '127.0.0.1'
const song = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), randomBytes(3 * 1024 * 1024)])
let folder = ''
let path = ''
const senders: PhoneSender[] = []

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'thebooth-send-'))
  path = join(folder, '종이배.boothplay')
  await writeFile(path, song)
})
afterAll(() => rm(folder, { recursive: true, force: true }))
afterEach(() => { for (const sender of senders.splice(0)) sender.stop() })

function create(options: Partial<PhoneSenderOptions> = {}) {
  const states: PhoneSendState[] = []
  const sender = new PhoneSender({ addresses: () => [LOCAL], onState: (state) => states.push(state), ...options })
  senders.push(sender)
  return { sender, states, last: () => states.at(-1) }
}
async function ready(options: Partial<PhoneSenderOptions> = {}) {
  const created = create(options)
  await created.sender.start(path)
  const state = created.last()
  if (state?.status !== 'waiting') throw new Error(`기다리는 상태가 아님: ${JSON.stringify(state)}`)
  const [, size, sha256, token, host] = state.ticket.split('/').slice(3)
  return { ...created, size: Number(size), sha256, token, port: Number(host.split(':')[1]) }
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

describe('폰으로 보내는 서버', () => {
  it('QR에 적은 주소로 그 파일 하나를 보내고, 폰이 다 받았다고 알리면 닫는다', async () => {
    const { port, token, size, sha256, states, last } = await ready()
    expect(Buffer.from(token, 'base64url').length * 8).toBeGreaterThanOrEqual(128)
    const response = await ask(port, `/${token}`)
    expect(response.statusCode).toBe(200)
    const received = await body(response)
    expect(received.equals(song)).toBe(true)
    expect(size).toBe(song.length)
    expect(createHash('sha256').update(received).digest('base64url')).toBe(sha256)
    await vi.waitFor(() => expect(last()).toEqual({ status: 'sending', sent: size, total: size }))
    expect((await ask(port, `/${token}`, 'POST')).statusCode).toBe(204)
    await vi.waitFor(() => expect(last()).toEqual({ status: 'done' }))
    expect(states.some((state) => state.status === 'sending' && state.total === song.length)).toBe(true)
    await vi.waitFor(async () => expect(await listening(port)).toBe(false))
  })

  it('다른 경로·메서드·토큰은 모두 404이고 기다리는 상태는 그대로다', async () => {
    const { port, token, states } = await ready()
    const before = states.length
    const wrong = `${token.startsWith('A') ? 'B' : 'A'}${token.slice(1)}`
    for (const target of ['/', '/index.html', `/${wrong}`, `/${token}/`, `/${token}?a=1`, `/${token}/../${token}`, `//${token}`, '/..%2f..%2fetc%2fpasswd', encodeURI(path)]) {
      const response = await ask(port, target)
      expect([target, response.statusCode, (await body(response)).length]).toEqual([target, 404, 0])
    }
    for (const method of ['HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS']) {
      const response = await ask(port, `/${token}`, method)
      expect([method, response.statusCode]).toEqual([method, 404])
      response.resume()
    }
    expect(states).toHaveLength(before)
  })

  it('중간에 끊기면 같은 QR로 다시 기다린다', async () => {
    const { port, token, last } = await ready()
    const first = await ask(port, `/${token}`)
    first.once('data', () => first.destroy())
    await vi.waitFor(() => expect(last()).toMatchObject({ status: 'waiting', interrupted: true }))
    expect((await ask(port, `/${token}`, 'POST')).statusCode).toBe(404)
    expect((await body(await ask(port, `/${token}`))).equals(song)).toBe(true)
    await ask(port, `/${token}`, 'POST')
    await vi.waitFor(() => expect(last()).toEqual({ status: 'done' }))
  })

  it('작은 파일을 다 넘겼어도 폰이 알리지 않으면 완료로 보지 않고 QR을 남긴다', async () => {
    const small = join(folder, '작은 곡.boothplay'); await writeFile(small, song.subarray(0, 64 * 1024))
    const { sender, states, last } = create({ idleMs: 200 })
    await sender.start(small)
    const first = last()
    if (first?.status !== 'waiting') throw new Error('기다리는 상태가 아님')
    const [, , , token, host] = first.ticket.split('/').slice(3)
    const port = Number(host.split(':')[1])
    const unread = await ask(port, `/${token}`)
    unread.on('error', () => {})
    await vi.waitFor(() => expect(last()).toEqual({ ...first, interrupted: true }), 5000)
    unread.destroy()
    expect(states).not.toContainEqual({ status: 'done' })
    expect((await body(await ask(port, `/${token}`))).length).toBe(64 * 1024)
    await ask(port, `/${token}`, 'POST')
    await vi.waitFor(() => expect(last()).toEqual({ status: 'done' }))
  })

  it('QR을 띄운 뒤 파일이 줄면 되풀이하지 않고 파일 문제로 끝낸다', async () => {
    const shrinking = join(folder, '줄어든 곡.boothplay'); await writeFile(shrinking, song)
    const { sender, states, last } = create()
    await sender.start(shrinking)
    const state = last()
    if (state?.status !== 'waiting') throw new Error('기다리는 상태가 아님')
    const [, , , token, host] = state.ticket.split('/').slice(3)
    const port = Number(host.split(':')[1])
    await truncate(shrinking, 1024 * 1024)
    await ask(port, `/${token}`).then(body).catch(() => {})
    await vi.waitFor(() => expect(last()).toEqual({ status: 'failed', problem: 'file' }))
    expect(states.filter((item) => item.status === 'waiting')).toHaveLength(1)
    await vi.waitFor(async () => expect(await listening(port)).toBe(false))
  })

  it('받는 쪽이 멈춰 있으면 끊고 다시 기다린다', async () => {
    const { port, token, last } = await ready({ idleMs: 100 })
    const stuck = await ask(port, `/${token}`)
    stuck.on('error', () => {})
    stuck.pause()
    await vi.waitFor(() => expect(last()).toMatchObject({ status: 'waiting', interrupted: true }), 5000)
  })

  it('닫으면 보내던 것도 끊고 문을 닫는다', async () => {
    const { sender, port, token } = await ready()
    const response = await ask(port, `/${token}`)
    sender.stop()
    await expect(body(response)).rejects.toThrow()
    expect(await listening(port)).toBe(false)
  })

  it('시간이 지나면 닫되, 보내던 것은 끝까지 보낸다', async () => {
    const idle = await ready({ lifetimeMs: 50 })
    await vi.waitFor(() => expect(idle.last()).toEqual({ status: 'failed', problem: 'expired' }))
    expect(await listening(idle.port)).toBe(false)

    const sending = await ready({ lifetimeMs: 150 })
    const response = await ask(sending.port, `/${sending.token}`)
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect((await ask(sending.port, `/${sending.token}`)).statusCode).toBe(404)
    expect(sending.last()?.status).toBe('sending')
    expect((await body(response)).equals(song)).toBe(true)
    await ask(sending.port, `/${sending.token}`, 'POST')
    await vi.waitFor(() => expect(sending.last()).toEqual({ status: 'done' }))
  })

  it('새로 시작하면 앞의 주소는 닫고 토큰도 바꾼다', async () => {
    const { sender, port, token, last } = await ready()
    await sender.start(path)
    expect(await listening(port)).toBe(false)
    const state = last()
    expect(state?.status === 'waiting' && !state.ticket.includes(token)).toBe(true)
  })

  it('보낼 수 없으면 이유를 알리고 열지 않는다', async () => {
    const text = join(folder, '메모.boothplay'); await writeFile(text, '메모')
    const large = join(folder, '큰 파일.boothplay'); await writeFile(large, song); await truncate(large, PHONE_FILE_MAX_BYTES + 1)
    const problem = async (file: string, options: Partial<PhoneSenderOptions> = {}) => {
      const { sender, last } = create(options)
      await sender.start(file)
      return last()
    }
    expect(await problem(path, { addresses: () => [] })).toEqual({ status: 'failed', problem: 'no-address' })
    expect(await problem(path, { addresses: () => ['192.0.2.1'] })).toEqual({ status: 'failed', problem: 'listen' })
    expect(await problem(join(folder, '없음.boothplay'))).toEqual({ status: 'failed', problem: 'file' })
    expect(await problem(folder)).toEqual({ status: 'failed', problem: 'file' })
    expect(await problem(text)).toEqual({ status: 'failed', problem: 'file' })
    expect(await problem(large)).toEqual({ status: 'failed', problem: 'large' })
  })

  it('연습 파일의 절대 경로만 받는다', () => {
    expect(isPracticeFilePath('/Users/a/곡.boothplay')).toBe(true)
    for (const value of ['곡.boothplay', '/Users/a/곡.booth', '/etc/passwd', null, 3]) expect(isPracticeFilePath(value)).toBe(false)
  })
})

describe('이 컴퓨터의 주소 고르기', () => {
  const info = (address: string, patch: object = {}) => ({ address, family: 'IPv4' as const, internal: false, netmask: '255.255.255.0', mac: '', cidr: null, ...patch })

  it('사설 IPv4만 고르고 가상 어댑터는 뒤로 보낸다', () => {
    expect(privateAddresses({
      lo0: [info('127.0.0.1', { internal: true })],
      utun4: [info('10.8.0.2')],
      'vEthernet (WSL)': [info('172.20.0.1')],
      en0: [{ ...info('fe80::1'), family: 'IPv6', scopeid: 1 }, info('192.168.0.12')],
      en7: [info('10.0.0.5'), info('169.254.3.4')],
      공인: [info('203.0.113.9')],
      tailscale0: [info('100.100.1.2')]
    })).toEqual(['192.168.0.12', '10.0.0.5', '10.8.0.2', '172.20.0.1'])
    expect(privateAddresses({ en0: undefined })).toEqual([])
  })

  it('폰 앱 QR용으로는 가상이 아닌 주소만 고르고, 가상뿐이면 첫 주소 하나만 쓴다', () => {
    expect(physicalPrivateAddresses({ utun4: [info('10.8.0.2')], en0: [info('192.168.0.12')], en7: [info('10.0.0.5'), info('192.168.0.12')] })).toEqual(['192.168.0.12', '10.0.0.5'])
    expect(physicalPrivateAddresses({ utun4: [info('10.8.0.2')], 'vEthernet (WSL)': [info('172.20.0.1')] })).toEqual(['10.8.0.2'])
    expect(physicalPrivateAddresses({})).toEqual([])
  })

  it('사설 대역의 경계를 지킨다', () => {
    for (const address of ['10.0.0.1', '10.255.255.254', '172.16.0.1', '172.31.255.254', '192.168.0.1']) expect([address, isPrivateIPv4(address)]).toEqual([address, true])
    for (const address of ['9.255.255.255', '11.0.0.1', '172.15.0.1', '172.32.0.1', '192.167.0.1', '192.169.0.1', '127.0.0.1', '169.254.0.1']) expect([address, isPrivateIPv4(address)]).toEqual([address, false])
  })
})
