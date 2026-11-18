import { Button } from '@thewrong/ui'
import { useState } from 'react'
import type { AlignmentIssues } from '@/lib/api'

export function AlignmentNotice({ issue }: { issue: AlignmentIssues | null | undefined }) {
  const [error, setError] = useState<string | null>(null)
  if (!issue) return null
  async function show(): Promise<void> {
    if (!issue?.log_path) return
    try { await window.thebooth.showAlignmentLog(issue.log_path); setError(null) }
    catch { setError('정렬 기록을 열 수 없습니다.') }
  }
  return <div className="space-y-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
    <p>{issue.message}</p>
    {issue.suggestions?.length > 0 && <ul className="list-disc space-y-1 pl-5">{issue.suggestions.map((item) => <li key={item}>{item}</li>)}</ul>}
    {issue.log_path && <Button type="button" size="small" variant="secondary" appearance="outlined" onClick={() => void show()}>정렬 기록 열기</Button>}
    {error && <p role="alert">{error}</p>}
  </div>
}
