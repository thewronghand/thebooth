import { describe, expect, it } from 'vitest'
import { createSteadyClock } from '@/phone/steadyClock'
import { readSync, SYNC_LIMIT, writeSync } from '@/phone/syncMemory'

const FRAME = 1 / 60

describe('폰 화면 시계', () => {
  const jitter = (index: number) => [0.05, -0.1, 0.03, 0.08, -0.06][index % 5]

  it('큰 버퍼 때문에 흔들리는 재생 위치를 고르게 편다', () => {
    const clock = createSteadyClock()
    const steps: number[] = []
    const errors: number[] = []
    let before = clock(10, 0, true)
    for (let index = 1; index < 600; index += 1) {
      const now = index * FRAME
      const shown = clock(10 + now + jitter(index), now, true)
      if (index > 120) { steps.push(Math.abs(shown - before - FRAME)); errors.push(Math.abs(shown - 10 - now)) }
      before = shown
    }
    expect(Math.max(...steps)).toBeLessThan(0.003)
    expect(Math.max(...errors)).toBeLessThan(0.01)
  })

  it('소리가 나오기 전에는 시작 위치에 머문다', () => {
    const clock = createSteadyClock()
    for (let index = 0; index < 20; index += 1) expect(clock(5, index * FRAME, true)).toBe(5)
    expect(clock(5.01, 20 * FRAME, true)).toBeCloseTo(5.01)
  })

  it('이동하면 바로 새 위치로 가고, 멈추면 엔진 위치를 그대로 쓴다', () => {
    const clock = createSteadyClock()
    for (let index = 0; index < 60; index += 1) clock(1 + index * FRAME, index * FRAME, true)
    expect(clock(80, 1, true)).toBe(80)
    expect(clock(79.9, 1.01, false)).toBe(79.9)
  })
})

describe('싱크 기억', () => {
  function storage(saved: string | null = null) {
    let value = saved
    return { getItem: () => value, setItem: (_key: string, next: string) => { value = next } } as unknown as Storage
  }

  it('소리 나는 기기마다 따로 기억한다', () => {
    const memory = storage()
    writeSync('', 30, memory); writeSync('블루투스 스피커', -240, memory)
    expect(readSync('', memory)).toBe(30); expect(readSync('블루투스 스피커', memory)).toBe(-240); expect(readSync('유선 이어폰', memory)).toBe(0)
  })

  it('범위를 벗어나거나 깨진 값은 쓰지 않는다', () => {
    const memory = storage()
    writeSync('', 99999, memory); expect(readSync('', memory)).toBe(SYNC_LIMIT)
    for (const broken of ['{', '[]', 'null', '{"":"30"}']) expect(readSync('', storage(broken))).toBe(0)
    expect(readSync('constructor', storage('{}'))).toBe(0)
  })
})
