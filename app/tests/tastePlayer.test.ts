import { describe, expect, it } from 'vitest'
import { initialPlayer, keyOf, pending, reduce, visible, type PlayerEffect, type PlayerEvent, type PlayerState, type Selection, type ValidResult } from '@/features/editor/tastePlayer'

const A: ValidResult = { id: 'a1', model: 'htdemucs', gains: [1, 3, 1.5] }
const B: ValidResult = { id: 'b2', model: 'melband-roformer', gains: [1.2, 2, 1.5] }
const SRC = 'source:3000'
const mr = (id: string): Selection => ({ listen: 'mr', tasteId: id })
const source = (id: string | null = null): Selection => ({ listen: 'source', tasteId: id })

function run(state: PlayerState, ...events: PlayerEvent[]): { state: PlayerState; effects: PlayerEffect[] } {
  let current = state
  const effects: PlayerEffect[] = []
  for (const event of events) { const next = reduce(current, event); current = next.state; effects.push(...next.effects) }
  return { state: current, effects }
}
const base = (valid: ValidResult[] = [A, B]) => run(initialPlayer(30, 'htdemucs'), { type: 'resultsChanged', valid, position: 0 }).state
const starts = (effects: PlayerEffect[]) => effects.filter((effect): effect is Extract<PlayerEffect, { type: 'start' }> => effect.type === 'start')

describe('불변식 1: 보이는 선택', () => {
  it('idle은 고른 선택, loading은 기다리는 소리, playing은 지금 소리', () => {
    let state = base()
    expect(visible(state)).toEqual(mr('a1'))
    state = run(state, { type: 'choose', ...(mr('b2')), position: 0 }).state
    expect(visible(state)).toEqual(mr('b2'))
    state = run(state, { type: 'play' }).state
    expect(state.phase.kind).toBe('loading')
    // 받는 중 Modal 선택 모델의 결과가 바뀌어도 기다리는 소리 그대로
    state = run(state, { type: 'preferredModel', model: 'htdemucs' }, { type: 'prefer', tasteId: 'a1' }).state
    expect(visible(state)).toEqual(mr('b2'))
    state = run(state, { type: 'loaded', key: 'taste:b2:mr', gain: 1.2, position: 0 }).state
    expect(state.phase.kind).toBe('playing'); expect(visible(state)).toEqual(mr('b2'))
  })
  it('목록에서 빠지면: idle은 다른 유효 선택, loading은 버리고 idle, playing은 멈춤, 원곡은 유지하고 가리키는 결과만 바꿈', () => {
    let state = run(base(), { type: 'choose', ...(mr('b2')), position: 0 }).state
    state = run(state, { type: 'resultsChanged', valid: [A], position: 0 }).state
    expect(visible(state)).toEqual(mr('a1'))
    const loading = run(base(), { type: 'play' }, { type: 'resultsChanged', valid: [B], position: 0 })
    expect(loading.state.phase.kind).toBe('idle'); expect(starts(loading.effects)).toHaveLength(0)
    const late = run(loading.state, { type: 'loaded', key: 'taste:a1:mr', gain: 1, position: 0 })
    expect(starts(late.effects)).toHaveLength(0)
    const playing = run(base(), { type: 'play' }, { type: 'loaded', key: 'taste:a1:mr', gain: 1, position: 0 }, { type: 'resultsChanged', valid: [B], position: 4 })
    expect(playing.state.phase.kind).toBe('idle'); expect(playing.effects.at(-2)).toEqual({ type: 'stop' }); expect(playing.state.position).toBe(4)
    const src = run(base(), { type: 'choose', ...(source('a1')), position: 0 }, { type: 'play' }, { type: 'loaded', key: SRC, gain: 1.5, position: 0 }, { type: 'resultsChanged', valid: [B], position: 3 })
    expect(src.state.phase.kind).toBe('playing'); expect(visible(src.state)).toEqual(source('b2'))
    expect(src.effects.some((effect) => effect.type === 'stop')).toBe(false)
  })
})

describe('불변식 2: choose', () => {
  it('idle에서는 재생을 시작하지 않는다', () => {
    const { state, effects } = run(base(), { type: 'choose', ...(mr('b2')), position: 0 }, { type: 'choose', ...(source('b2')), position: 0 })
    expect(state.phase.kind).toBe('idle'); expect(effects).toEqual([])
  })
  it('loading 중에는 마지막 선택으로 받기를 이어받는다', () => {
    const { state, effects } = run(base(), { type: 'play' }, { type: 'choose', ...({ listen: 'vocals', tasteId: 'a1' }), position: 0 }, { type: 'loaded', key: 'taste:a1:mr', gain: 1, position: 0 })
    expect(state.phase.kind).toBe('loading'); expect(starts(effects)).toHaveLength(0)
    const done = run(state, { type: 'loaded', key: 'taste:a1:vocals', gain: 3, position: 0 })
    expect(starts(done.effects)).toEqual([expect.objectContaining({ key: 'taste:a1:vocals', position: 0 })])
  })
  it('playing 중에는 같은 위치에서 전환하고, 받는 동안 지금 소리를 유지한다', () => {
    let state = run(base(), { type: 'play' }, { type: 'loaded', key: 'taste:a1:mr', gain: 1, position: 0 }).state
    const switching = run(state, { type: 'choose', ...(mr('b2')), position: 5 })
    expect(visible(switching.state)).toEqual(mr('a1')); expect(switching.effects).toEqual([{ type: 'load', key: 'taste:b2:mr' }])
    state = run(switching.state, { type: 'loaded', key: 'taste:b2:mr', gain: 1.2, position: 6 }).state
    expect(visible(state)).toEqual(mr('b2'))
  })
})

describe('불변식 3: 멈춘 뒤 늦게 온 받기', () => {
  it('stop 뒤 loaded는 시작하지 않고, loadFailed는 기다리는 key일 때만 오류', () => {
    let state = run(base(), { type: 'play' }, { type: 'stop', position: 0 }).state
    const late = run(state, { type: 'loaded', key: 'taste:a1:mr', gain: 1, position: 0 })
    expect(starts(late.effects)).toHaveLength(0)
    state = run(base(), { type: 'play' }, { type: 'pause', position: 0 }, { type: 'loadFailed', key: 'taste:a1:mr', message: '실패' }).state
    expect(state.error).toBeNull()
    state = run(base(), { type: 'play' }, { type: 'loadFailed', key: 'taste:a1:mr', message: '실패' }).state
    expect(state.error).toBe('실패'); expect(state.phase.kind).toBe('idle')
    state = run(base(), { type: 'play' }, { type: 'choose', ...(mr('b2')), position: 0 }, { type: 'loadFailed', key: 'taste:a1:mr', message: '옛 실패' }).state
    expect(state.error).toBeNull(); expect(state.phase.kind).toBe('loading')
  })
})

describe('불변식 4: 반복', () => {
  it('받는 중 켠 반복이 시작 때 적용되고, 재생 중 토글은 loop만 바꾼다', () => {
    const { effects, state } = run(base(), { type: 'play' }, { type: 'toggleLoop' }, { type: 'loaded', key: 'taste:a1:mr', gain: 1, position: 0 })
    expect(starts(effects)[0].loop).toBe(true)
    const toggled = run(state, { type: 'toggleLoop' })
    expect(toggled.effects).toEqual([{ type: 'setLoop', loop: false }])
    const switched = run(toggled.state, { type: 'loaded', key: 'taste:b2:mr', gain: 1.2, position: 0 }, { type: 'choose', ...(mr('b2')), position: 1 })
    expect(starts(switched.effects)[0].loop).toBe(false)
  })
})

describe('불변식 5: 감쇠', () => {
  it('같은 key 재시작은 마지막 감쇠, 다른 key는 최대 배율로', () => {
    let state = base([])
    let out = run(state, { type: 'choose', ...(source()), position: 0 }, { type: 'play' }, { type: 'loaded', key: SRC, gain: 1.5, position: 0 })
    expect(starts(out.effects)[0].attenuation).toBeCloseTo(1 / 1.5)
    state = run(out.state, { type: 'pause', position: 3 }, { type: 'resultsChanged', valid: [A], position: 3 }).state
    // 멈춘 사이 배율 3인 결과가 와도 같은 원곡을 다시 틀면 감쇠 그대로(−9.5dB로 떨어지지 않음)
    out = run(state, { type: 'play' })
    expect(starts(out.effects)[0]).toEqual(expect.objectContaining({ key: SRC, position: 3, attenuation: 1 / 1.5 }))
    out = run(out.state, { type: 'loaded', key: 'taste:a1:vocals', gain: 3, position: 4 }, { type: 'choose', ...({ listen: 'vocals', tasteId: 'a1' }), position: 4 })
    expect(starts(out.effects)[0].attenuation).toBeCloseTo(1 / 3)
  })
})

describe('불변식 6·7: 구간 변경과 닫기', () => {
  it('다른 구간은 멈추고 idle, 닫기는 버퍼 기록을 비우고 close', () => {
    const playing = run(base(), { type: 'play' }, { type: 'loaded', key: 'taste:a1:mr', gain: 1, position: 0 }).state
    const moved = run(playing, { type: 'changeStart', segment: 40 })
    expect(moved.state.phase.kind).toBe('idle'); expect(moved.state.position).toBe(0)
    expect(moved.effects[0]).toEqual({ type: 'stop' })
    expect(moved.effects[1]).toEqual({ type: 'release', keep: ['source:4000'] })
    expect(run(playing, { type: 'changeStart', segment: 30.001 }).effects).toEqual([])
    const closed = run(playing, { type: 'close' })
    expect(closed.effects).toEqual([{ type: 'close' }]); expect(closed.state.loaded).toEqual({}); expect(closed.state.phase.kind).toBe('idle')
  })
})

// 시드 고정 의사 난수(mulberry32)
function random(seed: number): () => number {
  let value = seed
  return () => {
    value |= 0; value = (value + 0x6d2b79f5) | 0
    let t = Math.imul(value ^ (value >>> 15), 1 | value)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('무작위 이벤트 순서', () => {
  it.each([1, 2, 3, 4, 5])('시드 %i: 매 단계 불변식 1·2·3·5를 지킨다', (seed) => {
    const next = random(seed)
    const pick = <T,>(items: readonly T[]): T => items[Math.floor(next() * items.length)]
    const pool: ValidResult[] = [A, B, { id: 'c3', model: 'melband-roformer-karaoke', gains: [1, 4, 1.5] }]
    const gainOf = (key: string) => key.startsWith('source') ? 1.5 : Number(pool.find((item) => key.includes(item.id))?.gains[key.endsWith('vocals') ? 1 : 0] ?? 1)
    let state = run(initialPlayer(30, 'htdemucs'), { type: 'resultsChanged', valid: [A, B], position: 0 }).state
    let outstanding: string[] = []
    let stoppedSinceStart = false
    let last: { key: string; attenuation: number } | null = null
    const seen = { starts: 0, reused: 0, switches: 0, lateLoaded: 0 }
    for (let step = 0; step < 400; step += 1) {
      const segment = state.segment ?? 30
      const selections: Selection[] = [...pool.flatMap((item) => [mr(item.id), { listen: 'vocals' as const, tasteId: item.id }, source(item.id)]), source()]
      const roll = next()
      let event: PlayerEvent
      if (roll < 0.15) event = { type: 'play' }
      else if (roll < 0.3) {
        // 화면처럼 한 축씩(듣기만 또는 모델만) 보낸다
        const chosen = pick(selections)
        event = next() < 0.5 ? { type: 'choose', listen: chosen.listen, position: next() * 20 } : { type: 'choose', tasteId: chosen.tasteId, position: next() * 20 }
      }
      else if (roll < 0.5 && outstanding.length) {
        const key = pick(outstanding); outstanding = outstanding.filter((item) => item !== key)
        event = next() < 0.8 ? { type: 'loaded', key, gain: gainOf(key), position: next() * 20 } : { type: 'loadFailed', key, message: '실패' }
      } else if (roll < 0.6) event = { type: 'resultsChanged', valid: pool.filter(() => next() < 0.6), position: next() * 20 }
      else if (roll < 0.68) event = { type: 'pause', position: next() * 20 }
      else if (roll < 0.74) event = { type: 'stop', position: next() * 20 }
      else if (roll < 0.8) event = { type: 'ended' }
      else if (roll < 0.86) event = { type: 'toggleLoop' }
      else if (roll < 0.9) event = { type: 'prefer', tasteId: pick(pool).id }
      else if (roll < 0.93) event = { type: 'changeStart', segment: pick([30, 40]) }
      else event = { type: 'play' }
      const before = state
      const waitingKey = before.phase.kind === 'loading' ? keyOf(before.phase.sel, segment) : before.phase.kind === 'playing' && before.phase.next ? keyOf(before.phase.next, segment) : null
      const { state: after, effects } = reduce(before, event)
      state = after
      for (const effect of effects) if (effect.type === 'load') outstanding.push(effect.key)
      if (event.type === 'stop' || event.type === 'pause') stoppedSinceStart = true
      if (event.type === 'play') stoppedSinceStart = false
      if (event.type === 'changeStart' && effects.length) last = null
      // 1: 보이는 선택은 유효 목록 안(원곡의 가리키는 결과도 있으면 유효)
      const shown = visible(state)
      if (shown.listen !== 'source') expect(state.valid.some((item) => item.id === shown.tasteId)).toBe(true)
      else if (shown.tasteId !== null) expect(state.valid.some((item) => item.id === shown.tasteId)).toBe(true)
      // 2: idle에서 choose는 아무 effect도 없다
      if (event.type === 'choose' && before.phase.kind === 'idle') expect(effects).toEqual([])
      // 3: 멈춘 뒤(다시 play 전) loaded는 시작하지 않고, loadFailed 오류는 기다리던 key일 때만
      if (event.type === 'loaded' && stoppedSinceStart) { seen.lateLoaded += 1; expect(starts(effects)).toHaveLength(0) }
      if (event.type === 'loadFailed' && event.key !== waitingKey) expect(state.error).toBe(before.error)
      // 5: 같은 key 재시작은 같은 감쇠, 시작하는 소리는 클리핑 없음
      for (const effect of starts(effects)) {
        seen.starts += 1
        if (last && last.key === effect.key) { seen.reused += 1; expect(effect.attenuation).toBe(last.attenuation) } else if (last) seen.switches += 1
        expect(effect.attenuation * gainOf(effect.key)).toBeLessThanOrEqual(1 + 1e-9)
        last = { key: effect.key, attenuation: effect.attenuation }
      }
      if (state.phase.kind === 'playing') expect(state.loaded).toHaveProperty(keyOf(state.phase.sel, state.segment ?? 30))
    }
    // 무작위 순서가 실제로 각 경우를 지나갔는지(시드가 바뀌어도 의미 있는 검사가 되게)
    expect(seen.starts).toBeGreaterThan(10); expect(seen.reused).toBeGreaterThan(0); expect(seen.switches).toBeGreaterThan(0); expect(seen.lateLoaded).toBeGreaterThan(0)
  })
})

describe('r7: 기다리는 소리·축별 선택·시작 실패·오류 지우기', () => {
  it('기다리는 소리는 loading·전환 대기만이고, ⏸ 뒤 남은 받기는 세지 않으며 다시 ▶하면 그 받기를 이어 쓴다', () => {
    let state = run(base(), { type: 'play' }).state
    expect(pending(state)).toEqual(mr('a1'))
    state = run(state, { type: 'pause', position: 0 }).state
    expect(pending(state)).toBeNull(); expect(state.loading).toEqual(['taste:a1:mr'])
    const again = run(state, { type: 'play' })
    expect(again.effects.filter((effect) => effect.type === 'load')).toHaveLength(0)
    const done = run(again.state, { type: 'loaded', key: 'taste:a1:mr', gain: 1, position: 0 })
    expect(starts(done.effects)).toHaveLength(1)
    const late = run(state, { type: 'loaded', key: 'taste:a1:mr', gain: 1, position: 0 })
    expect(starts(late.effects)).toHaveLength(0)
  })
  it('전환 대기 중 다른 축을 누르면 앞서 고른 축과 합친다', () => {
    let state = run(base(), { type: 'play' }, { type: 'loaded', key: 'taste:a1:mr', gain: 1, position: 0 }).state
    state = run(state, { type: 'choose', tasteId: 'b2', position: 2 }).state
    expect(pending(state)).toEqual(mr('b2')); expect(visible(state)).toEqual(mr('a1'))
    const out = run(state, { type: 'choose', listen: 'vocals', position: 3 })
    expect(pending(out.state)).toEqual({ listen: 'vocals', tasteId: 'b2' })
    expect(out.effects).toEqual([{ type: 'load', key: 'taste:b2:vocals' }])
    const loading = run(base(), { type: 'play' }, { type: 'choose', tasteId: 'b2', position: 0 }, { type: 'choose', listen: 'vocals', position: 0 })
    expect(pending(loading.state)).toEqual({ listen: 'vocals', tasteId: 'b2' })
  })
  it('시작 실패는 그 소리일 때만 idle + 오류', () => {
    const playing = run(base(), { type: 'play' }, { type: 'loaded', key: 'taste:a1:mr', gain: 1, position: 0 }).state
    const failed = run(playing, { type: 'startFailed', key: 'taste:a1:mr', message: '오디오 장치 오류', position: 2 })
    expect(failed.state.phase.kind).toBe('idle'); expect(failed.state.error).toBe('오디오 장치 오류'); expect(failed.state.position).toBe(2)
    expect(run(playing, { type: 'startFailed', key: 'taste:b2:mr', message: 'x', position: 0 }).state).toBe(playing)
  })
  it('멈춘 상태에서 다른 소리를 고르면 오류를 지우고, 같은 선택이면 남긴다', () => {
    const errored = run(base(), { type: 'play' }, { type: 'loadFailed', key: 'taste:a1:mr', message: '실패' }).state
    expect(run(errored, { type: 'choose', listen: 'mr', position: 0 }).state.error).toBe('실패')
    expect(run(errored, { type: 'choose', tasteId: 'b2', position: 0 }).state.error).toBeNull()
  })
})

describe('탐색(seek)', () => {
  it('멈춘 상태면 다음 ▶ 위치만 바꾸고, 받는 중이면 시작 위치를 바꾼다', () => {
    const idle = run(base(), { type: 'seek', position: 7 })
    expect(idle.effects).toEqual([]); expect(idle.state.position).toBe(7)
    expect(starts(run(idle.state, { type: 'play' }, { type: 'loaded', key: 'taste:a1:mr', gain: 1, position: 0 }).effects)[0].position).toBe(7)
    const loading = run(run(base(), { type: 'play' }).state, { type: 'seek', position: 4 })
    expect(loading.effects).toEqual([])
    expect(starts(run(loading.state, { type: 'loaded', key: 'taste:a1:mr', gain: 1, position: 0 }).effects)[0].position).toBe(4)
    expect(run(base(), { type: 'seek', position: -3 }).state.position).toBe(0)
  })
  it('재생 중이면 지금 소리를 그 위치에서 같은 감쇠로 다시 시작한다', () => {
    const playing = run(base(), { type: 'play' }, { type: 'loaded', key: 'taste:a1:mr', gain: 1, position: 0 }).state
    const out = run(playing, { type: 'seek', position: 9 })
    expect(starts(out.effects)).toEqual([{ type: 'start', key: 'taste:a1:mr', position: 9, loop: false, attenuation: playing.last!.attenuation }])
    expect(out.state.phase).toEqual(playing.phase)
  })
})

describe('유효 결과가 모두 빠질 때', () => {
  it('원곡을 듣는 중이거나 받는 중이어도 멈춘다(MR·보컬과 같게)', () => {
    const playing = run(base(), { type: 'choose', listen: 'source', position: 0 }, { type: 'play' }, { type: 'loaded', key: SRC, gain: 1, position: 0 }).state
    expect(playing.phase.kind).toBe('playing')
    const out = run(playing, { type: 'resultsChanged', valid: [], position: 3 })
    expect(out.state.phase.kind).toBe('idle'); expect(out.state.position).toBe(3)
    expect(out.effects).toContainEqual({ type: 'stop' })
    const loading = run(base(), { type: 'choose', listen: 'source', position: 0 }, { type: 'play' }).state
    const emptied = run(loading, { type: 'resultsChanged', valid: [], position: 0 })
    expect(emptied.state.phase.kind).toBe('idle')
    // 멈춘 뒤 늦게 온 원곡 받기는 재생하지 않는다
    const late = run(emptied.state, { type: 'loaded', key: SRC, gain: 1, position: 0 })
    expect(late.state.phase.kind).toBe('idle'); expect(starts(late.effects)).toHaveLength(0)
    // 하나라도 남으면 원곡은 그대로
    expect(run(playing, { type: 'resultsChanged', valid: [B], position: 3 }).state.phase).toMatchObject({ kind: 'playing', sel: { listen: 'source', tasteId: 'b2' } })
  })
})
