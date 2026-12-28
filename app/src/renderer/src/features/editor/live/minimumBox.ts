import type { SquareView, WideView } from '@/lib/api'

export interface BoxSize { readonly width: number; readonly height: number }

export const MINIMUM_BOX: Readonly<Record<Exclude<SquareView | WideView, 'off'>, BoxSize>> = {
  radar: { width: 260, height: 200 },
  graph: { width: 220, height: 180 },
  trail: { width: 260, height: 180 },
  bars: { width: 480, height: 110 },
  heat: { width: 240, height: 110 },
  rhythm: { width: 480, height: 110 }
}
