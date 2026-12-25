import { useRef } from 'react'

export function useSettingWrites() {
  const request = useRef(false)
  const pendingWrites = useRef(new Set<Promise<boolean>>())
  function begin(): boolean {
    if (request.current) return false
    request.current = true
    return true
  }
  function end(): void { request.current = false }
  function track(write: Promise<boolean>): Promise<boolean> {
    pendingWrites.current.add(write)
    void write.finally(() => { pendingWrites.current.delete(write) })
    return write
  }
  async function settle(): Promise<boolean> {
    const writes = [...pendingWrites.current]
    if (writes.length === 0) return true
    const results = await Promise.all(writes)
    return !results.includes(false)
  }
  return { begin, end, track, settle, busy: () => request.current, pending: () => pendingWrites.current.size > 0 }
}

export type SettingWrites = ReturnType<typeof useSettingWrites>
