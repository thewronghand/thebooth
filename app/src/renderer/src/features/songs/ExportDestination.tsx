import { Button, Input } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import { useState } from 'react'
import { WriteHelpView } from '@/components/WriteHelpView'
import type { ExportSettings, Orientation } from '@/lib/api'
import { bridge } from '@/lib/bridge'
import type { WriteHelp } from '@/lib/folderCheck'
import { HEADING, type SetExport } from './exportSection'
import { madePerKey, trackMark, variantLabel } from './songLogic'

interface Props {
  songTitle: string
  form: ExportSettings
  orientation: Orientation
  setForm: SetExport
  onError: (message: string) => void
  checkFolder?: (path: string) => Promise<WriteHelp | null>
}

function keySuffix(form: ExportSettings, orientation: Orientation): string | null {
  const [first, ...others] = form.variants
  if (!first || !madePerKey(form)) return null
  const upright = orientation === 'portrait' && !form.formats.includes('mp3') ? ' - 세로' : ''
  return `- ${variantLabel(first)}${upright}${trackMark(form.tracks)}${others.length ? ` 외 ${others.length}개` : ''}`
}

export function ExportDestination({ songTitle, form, orientation, setForm, onError, checkFolder }: Props) {
  const [writeHelp, setWriteHelp] = useState<WriteHelp | null>(null)
  const suffix = keySuffix(form, orientation)
  async function chooseFolder(): Promise<void> {
    try {
      const folder = await bridge().openFolder()
      if (!folder) return
      const failure = checkFolder ? await checkFolder(folder) : null
      setWriteHelp(failure)
      if (!failure) setForm((previous) => ({ ...previous, output_dir: folder, output_dir_picked: true }))
    } catch { onError('저장 폴더를 선택하지 못했습니다.') }
  }
  function rename(name: string): void {
    setForm((previous) => ({ ...previous, file_name: name }))
  }
  return <div className="grid gap-x-6 gap-y-5 lg:grid-cols-2">
    <div className="min-w-0 space-y-2">
      <div className="flex items-baseline gap-2"><label htmlFor="export-file-name" className={HEADING}>파일 이름</label>{suffix && <span id="export-file-suffix" className="text-xs text-slate-500">{suffix}</span>}</div>
      <label htmlFor="export-file-name" className="relative block">
        <Icon name="pencil" aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
        <Input id="export-file-name" variant="box" size="small" className="pl-9" aria-describedby={suffix ? 'export-file-suffix' : undefined} value={form.file_name ?? ''} placeholder={songTitle} onChange={(event) => rename(event.target.value)} />
      </label>
    </div>
    <div className="min-w-0 space-y-2">
      <span className={`${HEADING} block`}>저장 폴더</span>
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1 break-all text-xs text-slate-500">{form.output_dir || '정하지 않음'}</p>
        <Button type="button" size="small" variant="secondary" appearance="outlined" onClick={() => void chooseFolder()}>폴더 선택</Button>
      </div>
      {writeHelp && <WriteHelpView help={writeHelp} />}
    </div>
  </div>
}
