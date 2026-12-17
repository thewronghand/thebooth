import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { createServer } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

interface Rested { values: number[]; beat: boolean[] }
interface Measured { resting: { on: Rested; off: Rested }; pausing: number[]; closing: number[]; leaving: number[]; seeking: number[]; key: Record<'mr' | 'guide' | 'rapid', number[]>; guide: { off: number[] }; vocals: number[][] }

const electronPath: unknown = createRequire(import.meta.url)('electron')
const supported = ['darwin', 'win32'].includes(process.platform) && typeof electronPath === 'string' && existsSync(electronPath)

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
function fadeOut(levels: number[]): number {
  const full = average(levels.slice(0, 80))
  return levels.findIndex((level) => level < full * 0.1) - levels.findIndex((level) => level < full * 0.8)
}
const fadeIn = (levels: number[]) => fadeOut([...levels].reverse())
function longestGap(levels: number[]): number {
  const floor = average(levels.slice(0, 80)) * 0.25
  let run = 0
  return Math.max(...levels.map((level) => { run = level < floor ? run + 1 : 0; return run }))
}

describe.skipIf(!supported)('실제 Electron에서 잰 연습 엔진의 출력(1ms 단위)', () => {
  let temporary: string
  let measured: Measured
  beforeAll(async () => {
    temporary = await mkdtemp(join(tmpdir(), 'thebooth-practice-audio-'))
    const server = await createServer({ configFile: false, root: process.cwd(), cacheDir: join(temporary, 'vite'), logLevel: 'silent', resolve: { alias: { '@': resolve('src/renderer/src') } }, optimizeDeps: { exclude: ['signalsmith-stretch'] }, server: { host: '127.0.0.1', port: 0 } })
    try {
      await server.listen()
      const address = server.httpServer?.address()
      if (!address || typeof address === 'string' || typeof electronPath !== 'string') throw new Error('시험 환경을 열 수 없습니다.')
      const { stdout } = await promisify(execFile)(electronPath, [resolve('tests/fixtures/practiceAudio.mjs'), `http://127.0.0.1:${address.port}/tests/fixtures/practiceAudio.html`], { timeout: 60000, maxBuffer: 8e6, env: { ...process.env, HOME: temporary, UI_TEST_TMP: temporary } })
      measured = JSON.parse(stdout.trim().split('\n').at(-1) ?? '') as Measured
    } finally { await server.close() }
  }, 90000)
  afterAll(async () => { if (temporary) await rm(temporary, { recursive: true, force: true }) })

  it('재생하다 멈추면 뚝 끊지 않고 줄인다', () => {
    expect(fadeOut(measured.pausing)).toBeGreaterThanOrEqual(5)
    expect(Math.max(...measured.pausing.slice(-300))).toBeLessThan(1e-4)
  })
  it('재생 중에 닫거나 멈추자마자 닫아도 다 줄인 뒤에 끊는다', () => {
    expect(fadeOut(measured.closing)).toBeGreaterThanOrEqual(5)
    expect(fadeOut(measured.leaving)).toBeGreaterThanOrEqual(5)
  })
  it('재생 중 탐색하면 줄였다가 다시 키운다', () => {
    expect(fadeOut(measured.seeking)).toBeGreaterThanOrEqual(5)
    expect(fadeIn(measured.seeking)).toBeGreaterThanOrEqual(5)
    expect(longestGap(measured.seeking)).toBeLessThan(250)
  })
  it.each([{ order: 1, name: '켜기' }, { order: 2, name: '끄기' }, { order: 3, name: '다시 켜기' }, { order: 4, name: '다시 끄기' }])('보컬 토글 $order 번째($name)도 서서히 바뀐다', ({ order }) => {
    const levels = measured.vocals[order - 1]
    expect(order % 2 ? fadeIn(levels) : fadeOut(levels)).toBeGreaterThanOrEqual(15)
  })
  it('쉬던 보컬을 켜면 0.3초 안에 곡 위치에 맞춰 들리고, 끄면 바로 사라진다', () => {
    const matched = ({ values, beat }: Rested, from: number, to: number) => average(values.slice(from, to).map((level, index) => Number(level > 0.1 === beat[from + index])))
    expect(Math.max(...measured.resting.on.values.slice(0, 100))).toBeLessThan(1e-4)
    expect(matched(measured.resting.on, 400, 700)).toBeGreaterThan(0.95)
    expect(matched(measured.resting.off, 0, 100)).toBeGreaterThan(0.9)
    expect(Math.max(...measured.resting.off.values.slice(200))).toBeLessThan(1e-4)
  })
  it('오래 켜 둔 가이드를 꺼도 서서히 줄인다', () => {
    expect(fadeOut(measured.guide.off)).toBeGreaterThanOrEqual(15)
  })
  it('키를 바꾸거나 빠르게 연달아 바꿔도 MR과 가이드가 비지 않는다', () => {
    expect(longestGap(measured.key.mr)).toBeLessThan(5)
    expect(longestGap(measured.key.guide)).toBeLessThan(5)
    expect(longestGap(measured.key.rapid)).toBeLessThan(5)
  })
})
