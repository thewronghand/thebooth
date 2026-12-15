import { Button } from '@thewrong/ui'
import { useState } from 'react'
import type { AlignmentIssues } from '@/lib/api'
import { bridge } from '@/lib/bridge'
import { AlignmentHelpButton, type OpenAlignmentHelp } from './AlignmentHelp'

interface Props {
  label: string
  failure: AlignmentIssues | null
  logPath?: string | null
  onHelp?: OpenAlignmentHelp
}

export function AlignmentNotice({ label, failure, logPath = null, onHelp }: Props) {
  const [error, setError] = useState<string | null>(null)
  async function show(path: string): Promise<void> {
    try { await bridge().showAlignmentLog(path); setError(null) }
    catch { setError('정렬 기록을 열 수 없습니다.') }
  }
  return <div className="space-y-2 text-sm">
    <div className="flex items-center gap-1"><p>{label}</p>{failure && onHelp && <AlignmentHelpButton failure={failure} onOpen={onHelp} />}</div>
    {logPath && <Button type="button" size="small" variant="secondary" appearance="outlined" onClick={() => void show(logPath)}>정렬 기록 열기</Button>}
    {error && <p role="alert" className="text-rose-700">{error}</p>}
  </div>
}
