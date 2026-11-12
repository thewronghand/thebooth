import { Button } from '@thewrong/ui'
import { useState } from 'react'
import type { JobSnapshot, MakeResult, PartialOutputs } from '@/lib/api'
import { cacheLabels } from './makeLogic'

interface OutputFile { label: string; path: string }

function outputFiles(result: MakeResult | PartialOutputs): OutputFile[] {
  const names: [keyof PartialOutputs, string][] = [
    ['output', 'MR'], ['vocals_output', '보컬'], ['video_output', '영상'],
    ['ass_output', 'ASS'], ['ass_backup', 'ASS 백업']
  ]
  return names.flatMap(([key, label]) => {
    const path = result[key]
    return typeof path === 'string' && path ? [{ label, path }] : []
  })
}

function OutputList({ files }: { files: OutputFile[] }) {
  const [error, setError] = useState<string | null>(null)
  async function show(path: string): Promise<void> {
    setError(null)
    try { await window.thebooth.showInFolder(path) }
    catch { setError('파일 위치를 열 수 없습니다. 파일이 있는지 확인해 주세요.') }
  }
  return <>
    <ul className="space-y-3">{files.map((file) => <li key={`${file.label}:${file.path}`} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-3">
      <div className="min-w-0"><p className="text-sm font-medium">{file.label}</p><p className="mt-1 break-all text-xs text-slate-500" title={file.path}>{file.path}</p></div>
      <Button type="button" size="small" variant="secondary" appearance="outlined" aria-label={`${file.label} 폴더에서 보기`} onClick={() => void show(file.path)}>폴더에서 보기</Button>
    </li>)}</ul>
    {error && <p className="text-sm text-rose-700" role="alert">{error}</p>}
  </>
}

interface Props { snapshot: JobSnapshot; onSame: () => void; onNew: () => void }

export function JobResult({ snapshot, onSame, onNew }: Props) {
  const result = snapshot.result && typeof snapshot.result === 'object' ? snapshot.result : null
  const outputs = snapshot.status === 'done' && result ? outputFiles(result) : outputFiles(snapshot.partial ?? {})
  const caches = result ? cacheLabels(result) : null
  return (
    <section className="mt-8 space-y-5 rounded-2xl border border-slate-200 bg-white p-6">
      <h2 className="text-xl font-bold">{snapshot.status === 'done' ? '만들기 완료' : snapshot.status === 'failed' ? '만들기 실패' : '취소했습니다'}</h2>
      {snapshot.status === 'failed' && <p className="text-sm text-rose-700" role="alert">{snapshot.error ?? '작업에 실패했습니다.'}</p>}
      {snapshot.status === 'done' && !result && <p className="text-sm text-rose-700">결과 파일 정보를 확인할 수 없습니다.</p>}
      {outputs.length > 0 && <><p className="text-sm font-medium">만들어진 파일</p><OutputList files={outputs} /></>}
      {outputs.some((file) => file.label === 'ASS') && <p className="text-xs text-slate-500">ASS 파일은 Aegisub에서 고칠 수 있습니다.</p>}
      {result && result.subtitle_overflow_count > 0 && <p className="text-sm text-amber-700">화면에 다 들어가지 않는 가사 줄이 {result.subtitle_overflow_count}개 있습니다.</p>}
      {caches && <p className="text-xs text-slate-500">분리 캐시: {caches.separation} · 음표 캐시: {caches.notes} · 정렬 캐시: {caches.alignment}</p>}
      <div className="flex flex-wrap gap-2"><Button type="button" variant="secondary" appearance="outlined" onClick={onSame}>같은 설정으로 다시</Button><Button type="button" onClick={onNew}>새로 만들기</Button></div>
    </section>
  )
}
