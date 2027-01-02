import { useState, type ReactElement, type ReactNode } from 'react'
import { ExportDestination } from '@/features/songs/ExportDestination'
import { ExportForm } from '@/features/songs/ExportForm'
import { ExportFormats } from '@/features/songs/ExportFormats'
import { ExportGuide } from '@/features/songs/ExportGuide'
import { ExportKeys } from '@/features/songs/ExportKeys'
import { ExportScreenPanel } from '@/features/songs/ExportScreenPanel'
import { ExportSoundPanel } from '@/features/songs/ExportSoundPanel'
import { initialExport } from '@/features/songs/songLogic'

type FormProps = Parameters<typeof ExportForm>[0]
type Props = Omit<FormProps, 'value' | 'onChange'>
type Item = ReactElement<{ children?: ReactNode }>
const PANELS: readonly unknown[] = [ExportDestination, ExportFormats, ExportGuide, ExportKeys, ExportScreenPanel, ExportSoundPanel]

function inlinePanels(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map(inlinePanels)
  if (typeof node !== 'object' || node === null || !('type' in node) || !('props' in node)) return node
  const item = node as Item
  if (PANELS.includes(item.type)) return inlinePanels((item.type as (props: object) => ReactNode)(item.props))
  return typeof item.props.children === 'function' ? item : { ...item, props: { ...item.props, children: inlinePanels(item.props.children) } }
}

export function useExportFormHarness(props: Props) {
  const [value, onChange] = useState(() => initialExport(props.song.export_defaults))
  return ExportForm({ ...props, value, onChange })
}

export function useInlineExportForm(props: FormProps): ReactNode {
  return inlinePanels(ExportForm(props))
}

export function useInlineExportHarness(props: Props): ReactNode {
  return inlinePanels(useExportFormHarness(props))
}
