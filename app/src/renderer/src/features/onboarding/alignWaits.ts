const NONE: ReadonlySet<string> = new Set()

class AlignWaits {
  private songs = NONE
  private readonly listeners = new Set<() => void>()

  readonly get = (): ReadonlySet<string> => this.songs
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  hold(songId: string): void {
    if (!this.songs.has(songId)) this.change(new Set(this.songs).add(songId))
  }
  take(songId: string): boolean {
    if (!this.songs.has(songId)) return false
    this.change(new Set([...this.songs].filter((id) => id !== songId)))
    return true
  }
  clear(): void { if (this.songs.size > 0) this.change(NONE) }

  private change(next: ReadonlySet<string>): void {
    this.songs = next
    for (const listener of [...this.listeners]) listener()
  }
}

export const alignWaits = new AlignWaits()
