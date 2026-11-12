import { Button } from '@thewrong/ui'
import { useState, type Dispatch, type DragEvent, type SetStateAction } from 'react'
import type { FileFilter } from '@shared/ipc'
import { changeInput, makeOutputPaths, pathParts, type MakeFormState } from './makeLogic'
import { PathField } from './PathField'

const audioFilters: FileFilter[] = [{ name: '음원 파일', extensions: ['mp3', 'wav', 'flac', 'ogg', 'm4a'] }]
const mp3Filters: FileFilter[] = [{ name: 'MP3 파일', extensions: ['mp3'] }]

interface Props {
  form: MakeFormState
  setForm: Dispatch<SetStateAction<MakeFormState>>
  disabled: boolean
}

export function SourceAndOutput({ form, setForm, disabled }: Props) {
  const [notice, setNotice] = useState<string | null>(null)
  const paths = makeOutputPaths(form)
  const parts = pathParts(form.inputPath)

  async function chooseAudio(): Promise<void> {
    setNotice(null)
    try {
      const path = await window.thebooth.openFile({ title: '음원 파일 선택', filters: audioFilters })
      if (path) setForm((previous) => changeInput(previous, path))
    } catch {
      setNotice('음원 파일을 선택하지 못했습니다. 다시 시도해 주세요.')
    }
  }

  function drop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault()
    event.stopPropagation()
    if (disabled) return
    const files = event.dataTransfer.files
    const file = files.item(0)
    if (!file) return
    try {
      const path = window.thebooth.pathForFile(file)
      if (!path) { setNotice('놓은 파일의 경로를 확인할 수 없습니다.'); return }
      setForm((previous) => changeInput(previous, path))
      setNotice(files.length > 1 ? '여러 파일 중 첫 번째 파일만 선택했습니다.' : null)
    } catch {
      setNotice('놓은 파일의 경로를 확인할 수 없습니다.')
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border-2 border-dashed border-indigo-200 bg-indigo-50/40 p-6 text-center" onDragOver={(event) => event.preventDefault()} onDrop={drop}>
        <p className="text-sm font-medium">음원 파일을 이곳에 놓아 주세요.</p>
        <p className="mt-1 text-xs text-slate-500">MP3 · WAV · FLAC · OGG · M4A</p>
        <div className="mt-3"><Button type="button" size="small" variant="secondary" appearance="outlined" aria-label="음원 파일 선택" onClick={() => void chooseAudio()}>파일 선택</Button></div>
        {form.inputPath && <div className="mt-4 text-left"><p className="break-all text-sm font-medium">{parts.name}</p><p className="mt-1 break-all text-xs text-slate-500" title={form.inputPath}>{parts.folder}</p></div>}
        {notice && <p className="mt-3 text-sm text-slate-600">{notice}</p>}
      </div>
      <PathField label="MR 저장 위치" title="MR 저장 위치" mode="save" path={paths.mr} defaultPath={paths.mr} filters={mp3Filters} onChange={(path) => setForm((previous) => ({ ...previous, outputOverride: { mode: 'fixed', path } }))} />
    </div>
  )
}
