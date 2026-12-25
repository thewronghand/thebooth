export const TASTE_SECONDS = 20

export function initialTasteStart(position: number, duration: number): number {
  const value = position > 0 ? position : duration > 0 ? duration / 3 : 0
  const floored = Math.floor(value)
  return duration > 0 ? Math.max(0, Math.min(floored, Math.floor(duration - TASTE_SECONDS))) : floored
}

export function tasteWindow(start: number, duration: number): { left: number; width: number } | null {
  if (!(duration > 0)) return null
  const at = Math.max(0, Math.min(start, duration))
  return { left: (at / duration) * 100, width: (Math.min(TASTE_SECONDS, duration - at) / duration) * 100 }
}

export const centis = (seconds: number) => Math.round(seconds * 100)

export function segmentOf(start: number, songDuration: number): number | null {
  return songDuration > 0 && start > songDuration - 5 ? null : start
}
