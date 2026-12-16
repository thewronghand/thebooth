import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createServer } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { matches, type SungFrame } from '@/features/practice/scoring/score'

interface Performance { score: string; frames: SungFrame[] }
interface Measured {
  constraints: MediaStreamConstraints
  untuned: Performance; calibrated: { result: string; focus: string[]; playing: boolean }; right: Performance; restarted: string; octave: Performance; wrong: Performance; silent: Performance
  melody: [number, number, number][]
  leaving: { on: string[]; off: string[]; left: string[] }
  losing: { lost: object; denied: object }
}
const LOOP_DELAY = 120
const electronPath: unknown = createRequire(import.meta.url)('electron')
const supported = ['darwin', 'win32'].includes(process.platform) && typeof electronPath === 'string' && existsSync(electronPath)

function onsetErrors({ frames }: Performance, melody: Measured['melody']): number[] {
  return melody.map(([start, , midi]) => (frames.find((frame) => frame.position > start - 0.2 && frame.midi !== null && matches(frame.midi, midi))!.position - start) * 1000)
}

describe.skipIf(!supported)('실제 Electron에서 되돌린 소리로 잰 채점', () => {
  let temporary: string
  let measured: Measured
  beforeAll(async () => {
    temporary = await mkdtemp(join(tmpdir(), 'thebooth-practice-mic-'))
    const server = await createServer({ configFile: false, root: process.cwd(), cacheDir: join(temporary, 'vite'), logLevel: 'silent', plugins: [react(), tailwindcss()], resolve: { alias: { '@': resolve('src/renderer/src'), '@shared': resolve('src/shared') } }, optimizeDeps: { exclude: ['signalsmith-stretch'] }, server: { host: '127.0.0.1', port: 0 } })
    try {
      await server.listen()
      const address = server.httpServer?.address()
      if (!address || typeof address === 'string' || typeof electronPath !== 'string') throw new Error('시험 환경을 열 수 없습니다.')
      const { stdout } = await promisify(execFile)(electronPath, [resolve('tests/fixtures/practiceMic.mjs'), `http://127.0.0.1:${address.port}/tests/fixtures/practiceMic.html`], { timeout: 85000, maxBuffer: 16e6, env: { ...process.env, HOME: temporary, UI_TEST_TMP: temporary } })
      measured = JSON.parse(stdout.trim().split('\n').at(-1) ?? '') as Measured
    } finally { await server.close() }
  }, 100000)
  afterAll(async () => { if (temporary) await rm(temporary, { recursive: true, force: true }) })

  it('마이크 소리를 가공하지 말라고 요청하고 화면은 요청하지 않는다', () => {
    expect(measured.constraints).toEqual({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
  })
  it('연결이 끊기거나 거부돼도 이유를 보이고 재생은 이어진다', () => {
    expect(measured.losing.lost).toEqual({ track: 'ended', alert: expect.stringContaining('연결이 끊겼습니다'), playing: true, score: true })
    expect(measured.losing.denied).toEqual({ alert: expect.stringContaining('허용되지 않았습니다'), playing: true, pressed: 'false' })
  })
  it('처음부터를 누르면 점수를 새로 시작한다', () => { expect(measured.restarted).toBe('–') })
  it('마이크 버튼을 끄거나 연습 화면을 떠나면 트랙이 멈춘다', () => {
    expect(measured.leaving).toEqual({ on: ['live'], off: ['ended'], left: ['ended', 'ended'] })
  })
  it('시험음으로 왕복 지연을 재면 부른 시각이 분석 창 절반(20ms)과 프레임 간격(10ms) 안으로 맞는다', () => {
    const delay = Number(/(\d+)ms/.exec(measured.calibrated.result)?.[1])
    expect(delay).toBeGreaterThanOrEqual(LOOP_DELAY); expect(delay).toBeLessThan(LOOP_DELAY + 60)
    for (const error of onsetErrors(measured.right, measured.melody)) expect(Math.abs(error)).toBeLessThan(30)
    for (const error of onsetErrors(measured.untuned, measured.melody)) expect(error).toBeGreaterThan(50)
  })
  it('마이크 설정이 열린 동안 재생 단축키를 막고, 단계마다 남은 버튼에 포커스를 둔다', () => {
    expect(measured.calibrated.playing).toBe(false)
    expect(measured.calibrated.focus).toEqual(['시작', '취소', '시간차 맞추기'])
  })
  it('정답과 옥타브 아래는 높은 점수, 3반음 틀림과 무음은 0점이다', () => {
    expect(Number(measured.right.score)).toBeGreaterThanOrEqual(95); expect(Number(measured.octave.score)).toBeGreaterThanOrEqual(95)
    expect(measured.wrong.score).toBe('0'); expect(measured.silent.score).toBe('0')
  })
})
