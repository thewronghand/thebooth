/**
 * 맛보기 재생기의 상태 기계. 순수 함수 `reduce(state, event) → { state, effects }`만 있고,
 * 엔진 호출·음원 받기는 호출자가 effects를 그대로 실행해서만 한다.
 *
 * 상태: `idle` | `loading(기다리는 소리, 시작 위치)` | `playing(지금 소리, 받는 중인 다음 소리?)`
 * + 사용자가 고른 선택(`selected`) + 반복(`loop`) + 구간·유효 결과·받은 버퍼 배율·마지막 감쇠.
 */

export type TasteListen = 'mr' | 'vocals' | 'source'
/** 소리 하나. `source`면 tasteId는 MR/보컬 라디오가 가리킬 결과(소리에는 영향 없음). */
export interface Selection { listen: TasteListen; tasteId: string | null }
export interface ValidResult { id: string; model: string; gains: number[] }

export type Phase =
  | { kind: 'idle' }
  | { kind: 'loading'; sel: Selection; startAt: number }
  | { kind: 'playing'; sel: Selection; next: Selection | null }

export interface PlayerState {
  segment: number | null
  valid: ValidResult[]
  preferredModel: string
  selected: Selection
  /** 멈춘 상태에서 고를 새 결과(작업 완료). 재생·받는 중에는 버린다. */
  prefer: string | null
  phase: Phase
  loop: boolean
  /** 멈춘 위치(다음 ▶의 시작 위치). */
  position: number
  /** 받은 버퍼의 배율(key별). 엔진 버퍼와 같은 집합이다. */
  loaded: Record<string, number>
  /** 받는 중인 key(겹친 받기를 센다). */
  loading: string[]
  /** 마지막으로 시작한 key와 그때 쓴 감쇠. 같은 key를 다시 시작하면 그대로 쓴다. */
  last: { key: string; attenuation: number } | null
  error: string | null
}

export type PlayerEvent =
  | { type: 'play' }
  | { type: 'pause'; position: number }
  /** 결과 안의 위치로 옮긴다. 멈춰 있으면 다음 ▶ 위치만, 재생 중이면 지금 소리를 그 위치에서 다시 시작한다. */
  | { type: 'seek'; position: number }
  /** 축별 선택: 듣기만(`listen`) 또는 모델만(`tasteId`). 리듀서가 대기 중인 소리(없으면 지금 소리)에 합친다. */
  | { type: 'choose'; listen?: TasteListen; tasteId?: string | null; position: number }
  | { type: 'loaded'; key: string; gain: number; position: number }
  | { type: 'loadFailed'; key: string; message: string }
  /** 엔진이 시작하지 못함(컨텍스트 resume 실패 등). */
  | { type: 'startFailed'; key: string; message: string; position: number }
  | { type: 'resultsChanged'; valid: ValidResult[]; position: number }
  | { type: 'prefer'; tasteId: string }
  | { type: 'preferredModel'; model: string }
  | { type: 'stop'; position: number }
  | { type: 'ended' }
  | { type: 'toggleLoop' }
  | { type: 'changeStart'; segment: number | null }
  | { type: 'close' }

export type PlayerEffect =
  | { type: 'beforePlay' }
  | { type: 'load'; key: string }
  | { type: 'start'; key: string; position: number; loop: boolean; attenuation: number }
  | { type: 'stop' }
  | { type: 'setLoop'; loop: boolean }
  | { type: 'release'; keep: string[] }
  | { type: 'close' }

const centis = (seconds: number) => Math.round(seconds * 100)

export function keyOf(sel: Selection, segment: number): string {
  return sel.listen === 'source' || !sel.tasteId ? `source:${centis(segment)}` : `taste:${sel.tasteId}:${sel.listen}`
}

export function initialPlayer(segment: number | null, preferredModel: string): PlayerState {
  return { segment, valid: [], preferredModel, selected: { listen: 'mr', tasteId: null }, prefer: null, phase: { kind: 'idle' }, loop: false, position: 0, loaded: {}, loading: [], last: null, error: null }
}

function isValid(state: PlayerState, tasteId: string | null): boolean {
  return tasteId !== null && state.valid.some((item) => item.id === tasteId)
}
function fallback(state: PlayerState): string | null {
  return (state.valid.find((item) => item.model === state.preferredModel) ?? state.valid[0])?.id ?? null
}
/** 선택을 지금 유효 목록 안으로 맞춘다. MR/보컬인데 가리킬 결과가 없으면 원곡. */
function normalize(state: PlayerState, sel: Selection): Selection {
  const tasteId = isValid(state, sel.tasteId) ? sel.tasteId : fallback(state)
  return { listen: tasteId ? sel.listen : 'source', tasteId }
}

/** 화면에 보이는 선택(불변식 1): playing이면 그 소리, loading이면 기다리는 소리, idle이면 고른 선택. */
export function visible(state: PlayerState): Selection {
  if (state.phase.kind === 'idle') return normalize(state, state.selected)
  return state.phase.sel
}
/**
 * 지금 기다리는 소리(받는 중인 ▶ 요청 또는 재생 중 전환 대기). 없으면 null.
 * 아무도 기다리지 않는 받기(⏸·구간 변경 뒤 남은 것)는 여기에 들어가지 않는다 — ▶를 막거나
 * "불러오는 중"을 띄우지 않는다.
 */
export function pending(state: PlayerState): Selection | null {
  if (state.phase.kind === 'loading') return state.phase.sel
  if (state.phase.kind === 'playing') return state.phase.next
  return null
}

/** 이 구간에서 들을 수 있는 소리들의 최대 배율로 정한 공통 감쇠(1 이하). */
function attenuationFor(state: PlayerState, key: string): number {
  if (state.last?.key === key) return state.last.attenuation
  const peak = Math.max(1, ...state.valid.flatMap((item) => item.gains), ...Object.values(state.loaded))
  return 1 / peak
}

function startEffect(state: PlayerState, key: string, position: number): { state: PlayerState; effect: PlayerEffect } {
  const attenuation = attenuationFor(state, key)
  return { state: { ...state, last: { key, attenuation } }, effect: { type: 'start', key, position, loop: state.loop, attenuation } }
}

/**
 * 지금 구간에 필요한 key만 남긴다. 재생 중인 소리는 늘 이 안에 있다(유효 목록에서 빠지면 먼저 멈추므로).
 * 엔진도 재생 중인 버퍼는 놓지 않는다.
 */
function keepKeys(state: PlayerState): string[] {
  if (state.segment === null) return []
  return [`source:${centis(state.segment)}`, ...state.valid.flatMap((item) => [`taste:${item.id}:mr`, `taste:${item.id}:vocals`])]
}
function released(state: PlayerState): { state: PlayerState; effect: PlayerEffect } {
  const keep = keepKeys(state)
  const loaded = Object.fromEntries(Object.entries(state.loaded).filter(([key]) => keep.includes(key)))
  return { state: { ...state, loaded }, effect: { type: 'release', keep } }
}

function requestLoad(state: PlayerState, key: string): { state: PlayerState; effects: PlayerEffect[] } {
  if (key in state.loaded || state.loading.includes(key)) return { state, effects: [] }
  return { state: { ...state, loading: [...state.loading, key] }, effects: [{ type: 'load', key }] }
}

/** 멈추고 지금 소리를 고른 선택으로 남긴다. */
function toIdle(state: PlayerState, position: number): PlayerState {
  const selected = state.phase.kind === 'idle' ? state.selected : state.phase.sel
  return { ...state, phase: { kind: 'idle' }, selected, position }
}

function applyPrefer(state: PlayerState): PlayerState {
  if (state.prefer === null) return state
  if (state.phase.kind !== 'idle') return { ...state, prefer: null }
  if (!isValid(state, state.prefer)) return state
  return { ...state, selected: { listen: state.selected.listen, tasteId: state.prefer }, prefer: null }
}

export function reduce(state: PlayerState, event: PlayerEvent): { state: PlayerState; effects: PlayerEffect[] } {
  const phase = state.phase
  switch (event.type) {
    case 'play': {
      if (phase.kind !== 'idle' || state.segment === null) return { state, effects: [] }
      const sel = visible(state)
      const key = keyOf(sel, state.segment)
      const effects: PlayerEffect[] = [{ type: 'beforePlay' }]
      const base: PlayerState = { ...state, error: null, selected: sel }
      if (key in state.loaded) {
        const started = startEffect({ ...base, phase: { kind: 'playing', sel, next: null } }, key, state.position)
        return { state: started.state, effects: [...effects, started.effect] }
      }
      const load = requestLoad({ ...base, phase: { kind: 'loading', sel, startAt: state.position } }, key)
      return { state: load.state, effects: [...effects, ...load.effects] }
    }
    case 'pause':
    case 'stop': {
      if (phase.kind === 'idle') return { state, effects: [] }
      return { state: toIdle(state, phase.kind === 'loading' ? phase.startAt : event.position), effects: phase.kind === 'playing' ? [{ type: 'stop' }] : [] }
    }
    case 'seek': {
      const position = Math.max(0, event.position)
      if (phase.kind === 'idle') return { state: { ...state, position }, effects: [] }
      if (phase.kind === 'loading') return { state: { ...state, phase: { ...phase, startAt: position } }, effects: [] }
      if (state.segment === null) return { state, effects: [] }
      const started = startEffect(state, keyOf(phase.sel, state.segment), position)
      return { state: started.state, effects: [started.effect] }
    }
    case 'ended':
      return phase.kind === 'playing' ? { state: toIdle(state, 0), effects: [] } : { state, effects: [] }
    case 'choose': {
      // 사용자가 누른 축만 바꾸고 나머지는 대기 중인 소리(없으면 지금 소리·고른 선택)에서 가져온다.
      const base = phase.kind === 'idle' ? visible(state) : phase.kind === 'loading' ? phase.sel : phase.next ?? phase.sel
      const sel = normalize(state, { listen: event.listen ?? base.listen, tasteId: event.tasteId !== undefined ? event.tasteId : base.tasteId })
      // 불변식 2: 멈춘 상태의 선택은 표시만 바꾸고 재생을 시작하지 않는다. 다른 소리를 고르면 이전 오류는 지운다.
      if (phase.kind === 'idle' || state.segment === null) {
        const changed = sel.listen !== base.listen || sel.tasteId !== base.tasteId
        return { state: { ...state, selected: sel, error: changed ? null : state.error }, effects: [] }
      }
      const key = keyOf(sel, state.segment)
      if (phase.kind === 'loading') {
        const next: PlayerState = { ...state, selected: sel, error: null }
        if (key in state.loaded) {
          const started = startEffect({ ...next, phase: { kind: 'playing', sel, next: null } }, key, phase.startAt)
          return { state: started.state, effects: [started.effect] }
        }
        const load = requestLoad({ ...next, phase: { kind: 'loading', sel, startAt: phase.startAt } }, key)
        return { state: load.state, effects: load.effects }
      }
      const currentKey = keyOf(phase.sel, state.segment)
      if (key === currentKey) return { state: { ...state, selected: sel, phase: { kind: 'playing', sel, next: null } }, effects: [] }
      if (key in state.loaded) {
        const started = startEffect({ ...state, selected: sel, phase: { kind: 'playing', sel, next: null } }, key, event.position)
        return { state: started.state, effects: [started.effect] }
      }
      // 받는 동안 지금 소리를 이어 가다가 받으면 같은 위치에서 바꾼다.
      const load = requestLoad({ ...state, selected: sel, error: null, phase: { kind: 'playing', sel: phase.sel, next: sel } }, key)
      return { state: load.state, effects: load.effects }
    }
    case 'loaded': {
      const base: PlayerState = { ...state, loaded: { ...state.loaded, [event.key]: event.gain }, loading: state.loading.filter((key) => key !== event.key) }
      if (state.segment === null || !keepKeys(base).includes(event.key)) {
        // 이미 다른 구간이거나 목록에서 빠진 결과 — 버퍼를 바로 놓는다.
        const drop = released(base)
        return { state: drop.state, effects: [drop.effect] }
      }
      if (phase.kind === 'loading' && keyOf(phase.sel, state.segment) === event.key) {
        const started = startEffect({ ...base, phase: { kind: 'playing', sel: phase.sel, next: null } }, event.key, phase.startAt)
        return { state: started.state, effects: [started.effect] }
      }
      if (phase.kind === 'playing' && phase.next && keyOf(phase.next, state.segment) === event.key) {
        const started = startEffect({ ...base, phase: { kind: 'playing', sel: phase.next, next: null } }, event.key, event.position)
        return { state: started.state, effects: [started.effect] }
      }
      // 불변식 3: 기다리는 소리가 아니면(멈춘 뒤 늦게 온 것 포함) 시작하지 않는다.
      return { state: base, effects: [] }
    }
    case 'loadFailed': {
      const base: PlayerState = { ...state, loading: state.loading.filter((key) => key !== event.key) }
      if (state.segment !== null && phase.kind === 'loading' && keyOf(phase.sel, state.segment) === event.key) return { state: { ...toIdle(base, phase.startAt), error: event.message }, effects: [] }
      if (state.segment !== null && phase.kind === 'playing' && phase.next && keyOf(phase.next, state.segment) === event.key) return { state: { ...base, selected: phase.sel, phase: { ...phase, next: null }, error: event.message }, effects: [] }
      return { state: base, effects: [] }
    }
    case 'startFailed': {
      if (state.segment === null || phase.kind !== 'playing' || keyOf(phase.sel, state.segment) !== event.key) return { state, effects: [] }
      return { state: { ...toIdle(state, event.position), error: event.message }, effects: [] }
    }
    case 'resultsChanged': {
      let next: PlayerState = { ...state, valid: event.valid }
      const effects: PlayerEffect[] = []
      const fit = (sel: Selection): Selection | null => {
        // 이 구간의 유효 결과가 하나도 없으면 원곡 듣기도 멈춘다(결과 플레이어가 꺼지므로 MR·보컬과 같게).
        if (next.valid.length === 0) return null
        if (sel.listen === 'source') return isValid(next, sel.tasteId) ? sel : { listen: 'source', tasteId: fallback(next) }
        return isValid(next, sel.tasteId) ? sel : null
      }
      if (phase.kind === 'loading') {
        const sel = fit(phase.sel)
        next = sel ? { ...next, phase: { ...phase, sel } } : toIdle(next, phase.startAt)
      } else if (phase.kind === 'playing') {
        const sel = fit(phase.sel)
        if (!sel) { next = toIdle(next, event.position); effects.push({ type: 'stop' }) } else {
          const following = phase.next ? fit(phase.next) : null
          next = { ...next, phase: { kind: 'playing', sel, next: following } }
        }
      }
      next = applyPrefer(next)
      const drop = released(next)
      return { state: drop.state, effects: [...effects, drop.effect] }
    }
    case 'prefer':
      return { state: applyPrefer({ ...state, prefer: event.tasteId }), effects: [] }
    case 'preferredModel':
      return { state: { ...state, preferredModel: event.model }, effects: [] }
    case 'toggleLoop':
      return { state: { ...state, loop: !state.loop }, effects: phase.kind === 'playing' ? [{ type: 'setLoop', loop: !state.loop }] : [] }
    case 'changeStart': {
      if ((event.segment === null ? null : centis(event.segment)) === (state.segment === null ? null : centis(state.segment))) return { state, effects: [] }
      // 불변식 6: 다른 구간이면 엔진을 멈추고 처음 위치의 idle로.
      const next: PlayerState = { ...toIdle(state, 0), segment: event.segment, valid: [], last: null, error: null }
      const drop = released(next)
      return { state: drop.state, effects: [...(phase.kind === 'playing' ? [{ type: 'stop' } as const] : []), drop.effect] }
    }
    case 'close':
      return { state: { ...toIdle(state, 0), loaded: {}, loading: [], last: null }, effects: [{ type: 'close' }] }
  }
}
