import type { AnyLayout, LayoutChoice } from '@/lib/api'

export type UprightLayout = Exclude<AnyLayout, LayoutChoice>

export const UPRIGHT_LAYOUTS = ['panel', 'cinema', 'poster', 'duo', 'twin', 'pillar'] as const satisfies readonly UprightLayout[]

const NAMES: ReadonlySet<AnyLayout> = new Set(UPRIGHT_LAYOUTS)

const WITH_SECOND_PICTURE: ReadonlySet<AnyLayout> = new Set<UprightLayout>(['duo', 'twin'])

export const hasSecondPicture = (layout: AnyLayout | undefined): boolean => layout !== undefined && WITH_SECOND_PICTURE.has(layout)

export const isUpright = (layout: AnyLayout | null | undefined): layout is UprightLayout => layout != null && NAMES.has(layout)
