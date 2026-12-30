import { useState } from 'react'
import type { AnyLayout, SceneLayout } from '@/lib/api'

export type SceneArrival = { layout?: AnyLayout } | 'failed' | null

const isUpright = (preview: { layout?: SceneLayout }): boolean => preview.layout?.name === 'panel'

export function useSteadyPreview<Preview extends { layout?: SceneLayout }>(latest: Preview | null, { waiting, arrival }: { waiting: boolean; arrival: SceneArrival }): Preview | null {
  const [shown, setShown] = useState(latest)
  const arrived = arrival === 'failed' || (arrival !== null && arrival.layout === latest?.layout?.name)
  const held = waiting && !arrived && latest !== null && shown !== null && latest.layout?.name !== shown.layout?.name && isUpright(latest) === isUpright(shown)
  const next = held ? shown : latest
  if (next !== shown) setShown(next)
  return next
}
