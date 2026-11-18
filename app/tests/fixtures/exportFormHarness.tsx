import { useState } from 'react'
import { ExportForm } from '@/features/songs/ExportForm'
import { initialExport } from '@/features/songs/songLogic'

type Props = Omit<Parameters<typeof ExportForm>[0], 'value' | 'onChange'>

export function useExportFormHarness(props: Props) {
  const [value, onChange] = useState(() => initialExport(props.song.export_defaults))
  return ExportForm({ ...props, value, onChange })
}
