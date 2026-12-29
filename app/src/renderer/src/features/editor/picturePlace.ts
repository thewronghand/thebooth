import type { CSSProperties } from 'react'
import type { LayerBox, SceneLayout } from '@/lib/api'
import { STAGE_HEIGHT, STAGE_WIDTH } from './live/scene'

const share = (length: number, whole: number): string => `${length / whole * 100}%`

export function boxPlace([left, top, right, bottom]: LayerBox): CSSProperties {
  return { left: share(left, STAGE_WIDTH), top: share(top, STAGE_HEIGHT), width: share(right - left, STAGE_WIDTH), height: share(bottom - top, STAGE_HEIGHT) }
}

export function picturePlace(layout: SceneLayout | undefined, waiting: boolean): CSSProperties | undefined {
  if (waiting) return { visibility: 'hidden' }
  return layout && boxPlace(layout.picture)
}
