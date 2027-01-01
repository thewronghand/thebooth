import type { SquareView, VisualizerStyle, WideView } from '@/lib/api'

const IMAGES = import.meta.glob<string>('@/assets/visualizer/*.webp', { eager: true, import: 'default' })
const BY_NAME = new Map(Object.entries(IMAGES).map(([file, url]) => [file.slice(file.lastIndexOf('/') + 1, -'.webp'.length), url]))
const SUFFIXES: Record<VisualizerStyle, { smooth: string; dots: string }> = {
  smooth: { smooth: '', dots: '-default-dots' },
  dots: { smooth: '-terminal-smooth', dots: '-dots' },
  rpg: { smooth: '-rpg-smooth', dots: '-rpg' },
  synth: { smooth: '-synth-smooth', dots: '-synth-dots' },
  dither: { smooth: '-dither-smooth', dots: '-dither-dots' },
  akira: { smooth: '-akira-smooth', dots: '-akira-dots' },
  jelly: { smooth: '-jelly-smooth', dots: '-jelly-dots' },
  riso: { smooth: '-riso-smooth', dots: '-riso-dots' }
}
export interface ThumbnailLook { style: VisualizerStyle; dots: boolean }

export const thumbnailOf = (view: Exclude<SquareView | WideView, 'off'>, { style, dots }: ThumbnailLook): string | undefined => BY_NAME.get(`${view}${SUFFIXES[style][dots ? 'dots' : 'smooth']}`)
