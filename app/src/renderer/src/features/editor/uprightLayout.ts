import type { AnyLayout, LayoutChoice } from '@/lib/api'

export type UprightLayout = Exclude<AnyLayout, LayoutChoice>

export const UPRIGHT_LAYOUTS = ['panel', 'cinema', 'poster', 'duo'] as const satisfies readonly UprightLayout[]

const NAMES: ReadonlySet<AnyLayout> = new Set(UPRIGHT_LAYOUTS)

export const isUpright = (layout: AnyLayout | null | undefined): layout is UprightLayout => layout != null && NAMES.has(layout)
