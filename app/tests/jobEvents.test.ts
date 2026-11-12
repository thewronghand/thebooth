import { describe, expect, it } from 'vitest'
import { initialJobEventsState, jobEventsReducer } from '@/lib/jobEvents'
import { snapshot } from './fixtures'

describe('작업 이벤트 리듀서', () => {
  it('스냅샷과 순번으로 초기화하고 지난 이벤트를 무시한다', () => {
    const initial = snapshot({ status: 'running', stage: 'separate', progress: 0.5 })
    const state = jobEventsReducer(initialJobEventsState, { type: 'snapshot', sequence: 8, snapshot: initial })
    expect(state).toEqual({ snapshot: initial, lastSequence: 8, error: null })
    expect(jobEventsReducer(state, { type: 'event', sequence: 7, snapshot: snapshot() })).toBe(state)
    expect(jobEventsReducer(state, { type: 'snapshot', sequence: 7, snapshot: snapshot() })).toBe(state)
  })
  it('마지막으로 적용한 순번보다 오래된 이벤트를 무시한다', () => {
    const state = jobEventsReducer(initialJobEventsState, { type: 'event', sequence: 5, snapshot: snapshot({ status: 'running' }) })
    expect(jobEventsReducer(state, { type: 'event', sequence: 4, snapshot: snapshot() })).toBe(state)
  })
  it('같은 순번의 종료 이벤트를 다시 적용하지 않는다', () => {
    const state = jobEventsReducer(initialJobEventsState, { type: 'event', sequence: 9, snapshot: snapshot({ status: 'done' }) })
    expect(jobEventsReducer(state, { type: 'event', sequence: 9, snapshot: snapshot({ status: 'done' }) })).toBe(state)
  })
  it('종료 뒤에는 더 큰 순번이나 재연결 스냅샷으로도 비종료 상태로 돌아가지 않는다', () => {
    const state = jobEventsReducer(initialJobEventsState, { type: 'event', sequence: 9, snapshot: snapshot({ status: 'cancelled' }) })
    expect(jobEventsReducer(state, { type: 'event', sequence: 10, snapshot: snapshot({ status: 'running' }) })).toBe(state)
    expect(jobEventsReducer(state, { type: 'snapshot', snapshot: snapshot() })).toBe(state)
  })
  it('취소 요청을 반영한다', () => {
    const next = jobEventsReducer(initialJobEventsState, { type: 'event', sequence: 3, snapshot: snapshot({ status: 'running', cancel_requested: true }) })
    expect(next.snapshot?.cancel_requested).toBe(true)
  })
})
