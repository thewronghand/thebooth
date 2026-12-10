import { describe, expect, it, vi } from 'vitest'
import { clamp, inspectorMax, LAYOUT_KEY, parseLayout, readLayout, timelineDefault, timelineMax, timelineMin, writeLayout } from '@/features/editor/panelLayout'

function memory(initial?: string) {
  const data = new Map<string, string>(initial === undefined ? [] : [[LAYOUT_KEY, initial]])
  return { data, getItem: vi.fn((key: string) => data.get(key) ?? null), setItem: vi.fn((key: string, value: string) => { data.set(key, value) }), removeItem: vi.fn((key: string) => { data.delete(key) }) }
}

describe('패널 크기 설정', () => {
  it('clamp는 최대가 최소보다 작으면 최소를 지킨다', () => {
    expect(clamp(5, 10, 20)).toBe(10); expect(clamp(25, 10, 20)).toBe(20); expect(clamp(15, 10, 5)).toBe(10)
  })
  it('인스펙터 최대는 왼쪽 열 480px을 남기고 560px을 넘지 않는다', () => {
    expect(inspectorMax(1440)).toBe(560); expect(inspectorMax(1000)).toBe(520); expect(inspectorMax(600)).toBe(260)
  })
  it('타임라인 최소·기본은 지금 CSS와 같고 최대는 모니터 176px을 남긴다', () => {
    expect(timelineMin(false)).toBe(112); expect(timelineMin(true)).toBe(80)
    expect(timelineDefault(900, false)).toBe(180); expect(timelineDefault(1400, false)).toBe(220); expect(timelineDefault(520, false)).toBe(112); expect(timelineDefault(520, true)).toBe(80)
    expect(timelineMax(900, 400, false)).toBe(324)
    expect(timelineMax(520, 400, true)).toBe(80)
  })
  it('깨진 값·범위 밖 값·다른 형태는 무시한다', () => {
    expect(parseLayout(null)).toEqual({})
    expect(parseLayout('{')).toEqual({})
    expect(parseLayout('[1]')).toEqual({})
    expect(parseLayout('null')).toEqual({})
    expect(parseLayout(JSON.stringify({ inspectorWidth: 100, timelineHeight: 'x' }))).toEqual({})
    expect(parseLayout(JSON.stringify({ inspectorWidth: 900, timelineHeight: 50 }))).toEqual({})
    expect(parseLayout(JSON.stringify({ inspectorWidth: 400.4, timelineHeight: 300, extra: 1 }))).toEqual({ inspectorWidth: 400, timelineHeight: 300 })
    expect(parseLayout(JSON.stringify({ snap: false }))).toEqual({ snap: false })
    expect(parseLayout(JSON.stringify({ snap: 'false' }))).toEqual({})
  })
  it('읽기·쓰기는 키 하나를 쓰고 비면 지우며 저장소 예외는 무시한다', () => {
    const storage = memory(JSON.stringify({ inspectorWidth: 300 }))
    expect(readLayout(storage)).toEqual({ inspectorWidth: 300 })
    writeLayout(storage, { inspectorWidth: 400, timelineHeight: 200 })
    expect(JSON.parse(storage.data.get(LAYOUT_KEY)!)).toEqual({ inspectorWidth: 400, timelineHeight: 200 })
    writeLayout(storage, { snap: false })
    expect(readLayout(storage)).toEqual({ snap: false })
    writeLayout(storage, {})
    expect(storage.data.has(LAYOUT_KEY)).toBe(false)
    expect(readLayout(null)).toEqual({})
    const broken = { getItem: () => { throw new Error('막힘') }, setItem: () => { throw new Error('막힘') }, removeItem: () => { throw new Error('막힘') } }
    expect(readLayout(broken)).toEqual({})
    expect(() => writeLayout(broken, { inspectorWidth: 300 })).not.toThrow()
  })
})
