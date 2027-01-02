export interface VideoWaitEntry { owner: symbol; name: string; proceed: () => void }

class VideoWaits {
  private current: VideoWaitEntry | null = null
  private readonly listeners = new Set<() => void>()

  readonly get = (): VideoWaitEntry | null => this.current
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  hold(entry: VideoWaitEntry): void { this.change(entry) }
  clear(owner?: symbol): void {
    if (this.current && (owner === undefined || this.current.owner === owner)) this.change(null)
  }
  finish(entry: VideoWaitEntry): void {
    if (this.current !== entry) return
    this.change(null)
    entry.proceed()
  }

  private change(next: VideoWaitEntry | null): void {
    this.current = next
    for (const listener of [...this.listeners]) listener()
  }
}

export const videoWaits = new VideoWaits()
