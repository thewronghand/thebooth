import type { ReactNode, SVGProps } from 'react'
import type { Mode } from '@/features/theme/theme'

export type Part =
  | 'standEdge' | 'stand' | 'micEdge' | 'mic' | 'grille' | 'mesh' | 'micGloss' | 'lamp' | 'lampLive'
  | 'shellEdge' | 'shell' | 'screen' | 'screenGloss' | 'bar' | 'port' | 'hole' | 'target'
  | 'tipEdge' | 'tip' | 'budEdge' | 'bud' | 'slit' | 'budGloss'
  | 'arrow' | 'wave' | 'waveLoud' | 'badgeRim' | 'badge' | 'badgeGloss' | 'check'

type Look = Pick<SVGProps<SVGElement>, 'fill' | 'stroke' | 'strokeWidth' | 'strokeDasharray' | 'strokeLinejoin' | 'opacity'>
type Group = Pick<SVGProps<SVGGElement>, 'opacity' | 'mask' | 'transform' | 'style'>

export type Paint = Partial<Record<Part, Look>>
export interface Backdrop { phone: boolean; done: boolean }
export interface Plate { paint: Paint; ghost?: Paint; group?: Group; backdrop?: (place: Backdrop) => ReactNode }

export interface SmoothStyle {
  paper: string
  plates: readonly Plate[]
  ghost: Group
  faded: Group
  defs?: ReactNode
  backdrop?: (place: Backdrop) => ReactNode
}

export type SmoothArt = (mode: Mode, id: string) => SmoothStyle
