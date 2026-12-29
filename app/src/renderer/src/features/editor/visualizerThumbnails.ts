import type { SquareView, VisualizerStyle, WideView } from '@/lib/api'

const IMAGES = import.meta.glob<string>('@/assets/visualizer/*.webp', { eager: true, import: 'default' })
const BY_NAME = new Map(Object.entries(IMAGES).map(([file, url]) => [file.slice(file.lastIndexOf('/') + 1, -'.webp'.length), url]))
const SUFFIXES: Record<VisualizerStyle, string> = { smooth: '', dots: '-dots', rpg: '-rpg' }

export const thumbnailOf = (view: Exclude<SquareView | WideView, 'off'>, style: VisualizerStyle): string | undefined => BY_NAME.get(`${view}${SUFFIXES[style]}`)
