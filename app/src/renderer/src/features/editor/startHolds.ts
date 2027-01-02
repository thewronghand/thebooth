const held = new Set<symbol>()
const listeners = new Set<() => void>()
let turn = 0
const emit = () => { for (const listener of [...listeners]) listener() }

export const startHolds = {
  freeTurn: (): number | null => held.size > 0 ? null : turn,
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  hold(): () => void {
    const hold = Symbol('auto-start')
    held.add(hold); turn += 1; emit()
    return () => { if (held.delete(hold)) emit() }
  }
}
