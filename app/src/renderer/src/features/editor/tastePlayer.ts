export type TasteListen = 'mr' | 'vocals' | 'source'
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
  prefer: string | null
  phase: Phase
  loop: boolean
  position: number
  loadedGains: Record<string, number>
  loading: string[]
  lastStart: { key: string; attenuation: number } | null
  error: string | null
}

export type PlayerEvent =
  | { type: 'play' }
  | { type: 'pause'; position: number }
  | { type: 'seek'; position: number }
  | { type: 'choose'; listen?: TasteListen; tasteId?: string | null; position: number }
  | { type: 'loaded'; key: string; gain: number; position: number }
  | { type: 'loadFailed'; key: string; message: string }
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
  return { segment, valid: [], preferredModel, selected: { listen: 'mr', tasteId: null }, prefer: null, phase: { kind: 'idle' }, loop: false, position: 0, loadedGains: {}, loading: [], lastStart: null, error: null }
}

function isValid(state: PlayerState, tasteId: string | null): boolean {
  return tasteId !== null && state.valid.some((item) => item.id === tasteId)
}
function fallback(state: PlayerState): string | null {
  return (state.valid.find((item) => item.model === state.preferredModel) ?? state.valid[0])?.id ?? null
}
function normalize(state: PlayerState, sel: Selection): Selection {
  const tasteId = isValid(state, sel.tasteId) ? sel.tasteId : fallback(state)
  return { listen: tasteId ? sel.listen : 'source', tasteId }
}

export function visible(state: PlayerState): Selection {
  if (state.phase.kind === 'idle') return normalize(state, state.selected)
  return state.phase.sel
}
export function pending(state: PlayerState): Selection | null {
  if (state.phase.kind === 'loading') return state.phase.sel
  if (state.phase.kind === 'playing') return state.phase.next
  return null
}

function attenuationFor(state: PlayerState, key: string): number {
  if (state.lastStart?.key === key) return state.lastStart.attenuation
  const peak = Math.max(1, ...state.valid.flatMap((item) => item.gains), ...Object.values(state.loadedGains))
  return 1 / peak
}

function startEffect(state: PlayerState, key: string, position: number): { state: PlayerState; effect: PlayerEffect } {
  const attenuation = attenuationFor(state, key)
  return { state: { ...state, lastStart: { key, attenuation } }, effect: { type: 'start', key, position, loop: state.loop, attenuation } }
}

function keepKeys(state: PlayerState): string[] {
  if (state.segment === null) return []
  return [`source:${centis(state.segment)}`, ...state.valid.flatMap((item) => [`taste:${item.id}:mr`, `taste:${item.id}:vocals`])]
}
function released(state: PlayerState): { state: PlayerState; effect: PlayerEffect } {
  const keep = keepKeys(state)
  const loadedGains = Object.fromEntries(Object.entries(state.loadedGains).filter(([key]) => keep.includes(key)))
  return { state: { ...state, loadedGains }, effect: { type: 'release', keep } }
}

function requestLoad(state: PlayerState, key: string): { state: PlayerState; effects: PlayerEffect[] } {
  if (key in state.loadedGains || state.loading.includes(key)) return { state, effects: [] }
  return { state: { ...state, loading: [...state.loading, key] }, effects: [{ type: 'load', key }] }
}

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
      if (key in state.loadedGains) {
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
      const base = phase.kind === 'idle' ? visible(state) : phase.kind === 'loading' ? phase.sel : phase.next ?? phase.sel
      const sel = normalize(state, { listen: event.listen ?? base.listen, tasteId: event.tasteId !== undefined ? event.tasteId : base.tasteId })
      if (phase.kind === 'idle' || state.segment === null) {
        const changed = sel.listen !== base.listen || sel.tasteId !== base.tasteId
        return { state: { ...state, selected: sel, error: changed ? null : state.error }, effects: [] }
      }
      const key = keyOf(sel, state.segment)
      if (phase.kind === 'loading') {
        const next: PlayerState = { ...state, selected: sel, error: null }
        if (key in state.loadedGains) {
          const started = startEffect({ ...next, phase: { kind: 'playing', sel, next: null } }, key, phase.startAt)
          return { state: started.state, effects: [started.effect] }
        }
        const load = requestLoad({ ...next, phase: { kind: 'loading', sel, startAt: phase.startAt } }, key)
        return { state: load.state, effects: load.effects }
      }
      const currentKey = keyOf(phase.sel, state.segment)
      if (key === currentKey) return { state: { ...state, selected: sel, phase: { kind: 'playing', sel, next: null } }, effects: [] }
      if (key in state.loadedGains) {
        const started = startEffect({ ...state, selected: sel, phase: { kind: 'playing', sel, next: null } }, key, event.position)
        return { state: started.state, effects: [started.effect] }
      }
      const load = requestLoad({ ...state, selected: sel, error: null, phase: { kind: 'playing', sel: phase.sel, next: sel } }, key)
      return { state: load.state, effects: load.effects }
    }
    case 'loaded': {
      const base: PlayerState = { ...state, loadedGains: { ...state.loadedGains, [event.key]: event.gain }, loading: state.loading.filter((key) => key !== event.key) }
      if (state.segment === null || !keepKeys(base).includes(event.key)) {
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
      const next: PlayerState = { ...toIdle(state, 0), segment: event.segment, valid: [], lastStart: null, error: null }
      const drop = released(next)
      return { state: drop.state, effects: [...(phase.kind === 'playing' ? [{ type: 'stop' } as const] : []), drop.effect] }
    }
    case 'close':
      return { state: { ...toIdle(state, 0), loadedGains: {}, loading: [], lastStart: null }, effects: [{ type: 'close' }] }
  }
}
