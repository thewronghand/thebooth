import { useSyncExternalStore } from 'react'
import type { VisualizerStyle } from '@/lib/api'
import { currentLook, subscribeLook, type Theme } from './theme'

const STYLES: Readonly<Record<Theme, VisualizerStyle>> = { default: 'smooth', terminal: 'dots', rpg: 'rpg', synth: 'smooth', dither: 'smooth', akira: 'smooth', jelly: 'smooth', riso: 'smooth' }

export const visualizerStyle = (theme: Theme = currentLook().theme): VisualizerStyle => STYLES[theme]

export function useVisualizerStyle(theme?: Theme): VisualizerStyle {
  const current = () => visualizerStyle(theme)
  return useSyncExternalStore(subscribeLook, current, current)
}
