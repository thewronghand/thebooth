import { useRef } from 'react'

export function useSettingWrites() {
  const last = useRef<Promise<boolean> | null>(null)
  const pendingWrites = useRef(new Set<Promise<boolean>>())
  function track(write: Promise<boolean>): Promise<boolean> {
    pendingWrites.current.add(write)
    void write.finally(() => { pendingWrites.current.delete(write) })
    return write
  }
  function run(write: () => Promise<boolean>): Promise<boolean> {
    const turn = last.current ? last.current.then(write) : write()
    last.current = turn
    void turn.finally(() => { if (last.current === turn) last.current = null })
    return track(turn)
  }
  async function settle(): Promise<boolean> {
    let saved = true
    while (pendingWrites.current.size > 0) {
      const results = await Promise.all(pendingWrites.current)
      if (results.includes(false)) saved = false
    }
    return saved
  }
  return { run, track, settle, pending: () => pendingWrites.current.size > 0 }
}

export type SettingWrites = ReturnType<typeof useSettingWrites>
