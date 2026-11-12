import { Button } from '@thewrong/ui'
import { useState } from 'react'
import type { FileFilter } from '@shared/ipc'

interface Props {
  label: string
  title: string
  path: string
  filters: FileFilter[]
  mode: 'open' | 'save'
  defaultPath?: string
  onChange: (path: string) => void
  optional?: boolean
}

export function PathField({ label, title, path, filters, mode, defaultPath, onChange, optional }: Props) {
  const [error, setError] = useState<string | null>(null)
  async function choose(): Promise<void> {
    setError(null)
    try {
      const selected = mode === 'open'
        ? await window.thebooth.openFile({ title, filters })
        : await window.thebooth.saveFile({ title, filters, defaultPath })
      if (selected) onChange(selected)
    } catch {
      setError('파일을 선택하지 못했습니다. 다시 시도해 주세요.')
    }
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-medium">{label}{optional ? ' (선택)' : ''}</span>
        <Button type="button" size="small" variant="secondary" appearance="outlined" aria-label={`${label} 선택`} onClick={() => void choose()}>{mode === 'open' ? '파일 선택' : '저장 위치 선택'}</Button>
        {optional && path && <Button type="button" size="small" variant="secondary" appearance="outlined" onClick={() => onChange('')}>지우기</Button>}
      </div>
      <p className="break-all text-xs text-slate-500" title={path}>{path || '선택한 파일이 없습니다.'}</p>
      {error && <p className="text-sm text-rose-700" role="alert">{error}</p>}
    </div>
  )
}
