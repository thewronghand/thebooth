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
  untuned: Performance; calibrated: { result: string; focus: string[]; playing: boolean; beeps: number[]; badge: string; reopened: string }; right: Performance; restarted: string; octave: Performance; wrong: Performance; silent: Performance
  melody: [number, number, number][]
  recording: { locked: boolean; failed: { alert: string; kept: boolean }; asked: string; retried: boolean; dropped: boolean; keys: number[]; takes: number; track: string; onsets: number[]; heard: number }
  atEnd: { position: string; result: number; lost: number; stopped: boolean }
  leaving: { on: string[]; off: string[]; left: string[] }
  losing: { lost: object; denied: object }
}
interface Tried { quiet: number; speaking: number; replay: { label: string; focus: string; peak: number; bar: number }; ended: object; closed: string; hidden: object; denied: string }
const LOOP_DELAY = 120
const electronPath: unknown = createRequire(import.meta.url)('electron')
const supported = ['darwin', 'win32'].includes(process.platform) && typeof electronPath === 'string' && existsSync(electronPath)

function onsetErrors({ frames }: Performance, melody: Measured['melody']): number[] {
  return melody.map(([start, , midi]) => (frames.find((frame) => frame.position > start - 0.2 && frame.midi !== null && matches(frame.midi, midi))!.position - start) * 1000)
}

describe.skipIf(!supported)('실제 Electron에서 되돌린 소리로 잰 채점', () => {
  let temporary: string
  let measured: Measured
  let tried: Tried
  beforeAll(async () => {
    temporary = await mkdtemp(join(tmpdir(), 'thebooth-practice-mic-'))
    const server = await createServer({ configFile: false, root: process.cwd(), cacheDir: join(temporary, 'vite'), logLevel: 'silent', plugins: [react(), tailwindcss()], resolve: { alias: { '@': resolve('src/renderer/src'), '@shared': resolve('src/shared') } }, optimizeDeps: { exclude: ['signalsmith-stretch'] }, server: { host: '127.0.0.1', port: 0 } })
    try {
      await server.listen()
      const address = server.httpServer?.address()
      if (!address || typeof address === 'string' || typeof electronPath !== 'string') throw new Error('시험 환경을 열 수 없습니다.')
      const run = async (name: string): Promise<unknown> => {
        const { stdout } = await promisify(execFile)(electronPath, [resolve('tests/fixtures/practiceMic.mjs'), `http://127.0.0.1:${address.port}/tests/fixtures/practiceMic.html`, name], { timeout: 85000, maxBuffer: 16e6, env: { ...process.env, HOME: temporary, UI_TEST_TMP: temporary } })
        return JSON.parse(stdout.trim().split('\n').at(-1) ?? '')
      }
      const [first, second] = await Promise.all([run('measureMic'), run('tryMic')])
      measured = first as Measured
      tried = second as Tried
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
    expect(measured.calibrated.focus).toEqual(['시작', '취소', '확인', '시간차 맞추기'])
  })
  it('시험음이 날 때마다 점이 하나씩 켜지고, 맞춘 값을 설정 창에 남긴다', () => {
    const { result, beeps, badge, reopened } = measured.calibrated
    expect(beeps.filter((count) => count > 0)).toEqual([1, 2, 3, 4, 5])
    expect(result).toBe(`${badge}로 맞췄어요 이 마이크에 기억해 둡니다.`); expect(reopened).toBe(badge)
  })
  it('음표가 없는 곡에서도 마이크를 시험해, 말하는 동안만 막대가 차고 멈추면 녹음한 소리를 들려준 뒤 마이크를 닫는다', () => {
    expect(tried.quiet).toBe(0); expect(tried.speaking).toBeGreaterThan(16); expect(tried.speaking).toBeLessThan(29)
    expect(tried.replay).toMatchObject({ label: '그만 듣기', focus: '그만 듣기', bar: 0 }); expect(tried.replay.peak).toBeGreaterThan(0.4)
    expect(tried.ended).toEqual({ track: 'ended', alert: null })
  })
  it('시험 중에 창을 닫거나 앱이 가려지면 마이크를 닫고, 마이크를 켜지 못하면 이유를 보인다', () => {
    expect(tried.closed).toBe('ended'); expect(tried.hidden).toEqual({ track: 'ended', label: '마이크 테스트' }); expect(tried.denied).toContain('허용되지 않았습니다')
  })
  it('멈추고 키를 바꿔도 녹음이 곡 시간과 맞고, 앱이 튼 소리를 함께 남긴다', () => {
    const { onsets, keys, takes, heard, locked, track } = measured.recording
    expect(locked).toBe(true); expect(track).toBe('ended')
    expect(keys).toEqual([0, 1]); expect(takes).toBe(3); expect(heard).toBeGreaterThan(1000)
    expect(onsets.length).toBeGreaterThanOrEqual(3)
    for (const onset of onsets) expect(Math.abs(onset)).toBeLessThan(30)
  })
  it('멈춘 채 곡 끝으로 옮겨 재생을 누르면 녹음을 버리지 않고 결과를 열고, 부르다 끝으로 옮기면 처음으로 돌아가지 않고 멈춘다', () => {
    expect(measured.atEnd).toEqual({ position: '0:06.00', result: 1, lost: 0, stopped: true })
  })
  it('계산에 실패해도 녹음을 두고 다시 계산하며, 버릴 때는 한 번 묻고 지운다', () => {
    const { failed, retried, asked, dropped } = measured.recording
    expect(failed).toEqual({ alert: '점수를 계산하지 못했습니다.', kept: true }); expect(retried).toBe(true)
    expect(asked).toContain('내보내지 않은 녹음을 버리고'); expect(dropped).toBe(true)
  })
  it('정답과 옥타브 아래는 높은 점수, 3반음 틀림과 무음은 0점이다', () => {
    expect(Number(measured.right.score)).toBeGreaterThanOrEqual(95); expect(Number(measured.octave.score)).toBeGreaterThanOrEqual(95)
    expect(measured.wrong.score).toBe('0'); expect(measured.silent.score).toBe('0')
  })
})
