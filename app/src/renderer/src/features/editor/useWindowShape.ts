import { useSyncExternalStore } from 'react'
import { viewHeight, watchViewHeight } from '@/lib/viewHeight'

const NARROW_QUERY = '(max-width: 1099px)'

const narrowLists = new WeakMap<object, MediaQueryList | null>()
function narrowList(): MediaQueryList | null {
  let list = narrowLists.get(window)
  if (list === undefined) {
    list = typeof window.matchMedia === 'function' ? window.matchMedia(NARROW_QUERY) : null
    narrowLists.set(window, list)
  }
  return list
}
function subscribeNarrow(update: () => void): () => void {
  const list = narrowList()
  if (list) {
    list.addEventListener('change', update)
    return () => list.removeEventListener('change', update)
  }
  window.addEventListener('resize', update)
  return () => window.removeEventListener('resize', update)
}
function narrowNow(): boolean {
  if (typeof window === 'undefined') return false
  const list = narrowList()
  return list ? list.matches : window.innerWidth < 1100
}
const shortHeights = new WeakMap<object, boolean>()
function measureShortHeight(): boolean {
  const value = viewHeight() < 640
  shortHeights.set(window, value)
  return value
}
function subscribeShortHeight(update: () => void): () => void {
  const resize = () => { measureShortHeight(); update() }
  measureShortHeight()
  return watchViewHeight(resize)
}
function shortHeightNow(): boolean {
  if (typeof window === 'undefined') return false
  return shortHeights.get(window) ?? measureShortHeight()
}

export function useWindowShape(): { narrow: boolean; shortHeight: boolean } {
  const narrow = useSyncExternalStore(subscribeNarrow, narrowNow, narrowNow)
  const shortHeight = useSyncExternalStore(subscribeShortHeight, shortHeightNow, shortHeightNow)
  return { narrow, shortHeight }
}
