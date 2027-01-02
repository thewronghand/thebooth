interface AlignWait { priorJob: string | null }
const NONE: ReadonlyMap<string, AlignWait> = new Map()

class AlignWaits {
  private songs = NONE
  private readonly listeners = new Set<() => void>()

  readonly get = (): ReadonlyMap<string, AlignWait> => this.songs
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  hold(songId: string, priorJob: string | null = null): void {
    this.change(new Map(this.songs).set(songId, { priorJob }))
  }
  take(songId: string): boolean {
    if (!this.songs.has(songId)) return false
    this.change(new Map([...this.songs].filter(([id]) => id !== songId)))
    return true
  }
  clear(): void { if (this.songs.size > 0) this.change(NONE) }

  private change(next: ReadonlyMap<string, AlignWait>): void {
    this.songs = next
    for (const listener of [...this.listeners]) listener()
  }
}

export const alignWaits = new AlignWaits()
