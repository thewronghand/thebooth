export type LeaveDecision = boolean | { blocked: string }
export type LeaveReason = 'navigate' | 'close'
export interface LeaveGuard {
  blocked?: () => string | null
  ask: (reason: LeaveReason) => Promise<LeaveDecision>
  onLeave?: () => void
  settle?: () => Promise<string | null>
  beforeSave?: () => Promise<string | null>
  unsaved?: () => boolean
  busy?: () => boolean
}
export interface LeaveGuardRegistration { (): void; changed: () => void }
export type RegisterLeaveGuard = (guard: LeaveGuard) => LeaveGuardRegistration

function blurActiveElement(): void {
  if (typeof document === 'undefined' || typeof HTMLElement === 'undefined') return
  const active = document.activeElement
  if (active instanceof HTMLElement) active.blur()
}

export function createLeaveGuards() {
  const guards = new Set<LeaveGuard>()
  const listeners = new Set<() => void>()
  const emit = () => { for (const listener of [...listeners]) listener() }
  async function settle(): Promise<string[]> {
    blurActiveElement()
    const notes: string[] = []
    for (const guard of [...guards]) {
      const note = await guard.settle?.()
      if (note) notes.push(note)
    }
    return notes
  }
  return {
    register: ((guard) => {
      guards.add(guard)
      emit()
      const unregister = () => { if (guards.delete(guard)) emit() }
      return Object.assign(unregister, { changed: emit })
    }) as RegisterLeaveGuard,
    async confirm(last?: (reason: LeaveReason) => Promise<LeaveDecision>, reason: LeaveReason = 'navigate', lastBlocked?: () => string | null): Promise<LeaveDecision> {
      const unsettled = await settle()
      if (unsettled.length > 0) return { blocked: `${unsettled.join(' ')} 입력란을 확인한 뒤 다시 시도해 주세요.` }
      const current = [...guards]
      for (const check of [...current.map((guard) => guard.blocked), lastBlocked]) {
        const blocked = check?.() ?? null
        if (blocked !== null) return { blocked }
      }
      for (const guard of current) {
        const decision = await guard.ask(reason)
        if (decision !== true) return decision
      }
      if (last) {
        const decision = await last(reason)
        if (decision !== true) return decision
      }
      for (const guard of current) guard.onLeave?.()
      return true
    },
    settle,
    async flush(): Promise<string[]> {
      blurActiveElement()
      const notes: string[] = []
      for (const guard of [...guards]) {
        const note = await guard.beforeSave?.()
        if (note) notes.push(note)
      }
      return notes
    },
    unsaved(): boolean {
      return [...guards].some((guard) => guard.unsaved?.() ?? false)
    },
    busy(): boolean {
      return [...guards].some((guard) => guard.busy?.() ?? false)
    },
    registered(): LeaveGuard[] {
      return [...guards]
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
