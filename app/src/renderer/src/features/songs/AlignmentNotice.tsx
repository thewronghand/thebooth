import { Button } from '@thewrong/ui'
import { useState } from 'react'
import type { AlignmentIssues } from '@/lib/api'
import { bridge } from '@/lib/bridge'

function editorWording(text: string): string {
  return text.replace('타이밍 단계에서 해당 줄의 위치를 직접 정하세요.', '편집기 타임라인에서 해당 줄을 끌어 위치를 정하세요.').replace('만들기 설정에서 분리 모델을 바꿔 다시 만들어 보세요.', '[다시 만들기]에서 분리 모델을 바꿔 다시 만들어 보세요.')
}

export function AlignmentNotice({ issue }: { issue: AlignmentIssues | null | undefined }) {
  const [error, setError] = useState<string | null>(null)
  if (!issue) return null
  async function show(): Promise<void> {
    if (!issue?.log_path) return
    try { await bridge().showAlignmentLog(issue.log_path); setError(null) }
    catch { setError('정렬 기록을 열 수 없습니다.') }
  }
  return <div className="space-y-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
    <p>{editorWording(issue.message)}</p>
    {issue.suggestions?.length > 0 && <ul className="list-disc space-y-1 pl-5">{issue.suggestions.map((item) => <li key={item}>{editorWording(item)}</li>)}</ul>}
    {issue.log_path && <Button type="button" size="small" variant="secondary" appearance="outlined" onClick={() => void show()}>정렬 기록 열기</Button>}
    {error && <p role="alert">{error}</p>}
  </div>
}
