const held = new Set<symbol>()
const waiting = new Set<() => void>()

export function holdEngine(): () => void {
  const hold = Symbol('engine-write')
  held.add(hold)
  return () => {
    held.delete(hold)
    if (held.size > 0) return
    for (const resume of waiting) resume()
    waiting.clear()
  }
}

export function engineWriting(): boolean {
  return held.size > 0
}

export async function engineWritesSettled(): Promise<void> {
  while (engineWriting()) await new Promise<void>((resolve) => { waiting.add(resolve) })
}
