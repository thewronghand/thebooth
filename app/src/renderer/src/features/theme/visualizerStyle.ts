import { useSyncExternalStore } from 'react'
import type { VisualizerStyle } from '@/lib/api'
import { currentLook, subscribeLook, type Theme } from './theme'

const STYLES: Readonly<Record<Theme, VisualizerStyle>> = { default: 'smooth', terminal: 'dots', rpg: 'rpg' }

export const currentVisualizerStyle = (): VisualizerStyle => STYLES[currentLook().theme]

export function useVisualizerStyle(): VisualizerStyle {
  return useSyncExternalStore(subscribeLook, currentVisualizerStyle, currentVisualizerStyle)
}
