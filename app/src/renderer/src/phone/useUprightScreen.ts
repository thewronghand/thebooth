import { useSyncExternalStore } from 'react'
import type { MonitorSettings } from '@/features/editor/monitorSettings'
import { useVisualizerStyle } from '@/features/theme/visualizerStyle'
import type { PracticeView } from './practiceScreenSource'

const PORTRAIT = '(orientation: portrait)'

function subscribe(update: () => void): () => void {
  const list = window.matchMedia(PORTRAIT)
  list.addEventListener('change', update)
  return () => list.removeEventListener('change', update)
}
const standing = (): boolean => window.matchMedia(PORTRAIT).matches

export function useUprightScreen({ upright }: PracticeView): { settings: MonitorSettings; canvas: string } | null {
  const portrait = useSyncExternalStore(subscribe, standing, standing)
  const style = useVisualizerStyle(upright?.settings.screenTheme)
  return portrait && upright ? { settings: upright.settings, canvas: upright.canvas[style] } : null
}
