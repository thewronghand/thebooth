import type { Dispatch, SetStateAction } from 'react'
import type { ExportSettings } from '@/lib/api'

export const HEADING = 'text-sm font-semibold'
export const PANEL = 'min-w-0 rounded-xl bg-slate-50 p-4 text-sm'
export const PANEL_HEADER = 'flex h-10 items-center justify-between gap-2'
export type SetExport = Dispatch<SetStateAction<ExportSettings>>
