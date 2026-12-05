import { Button } from '@thewrong/ui'
import { useMemo } from 'react'
import { createApi } from '@/lib/api'
import { FolderPreferences } from '@/features/start/FolderSettings'
import { useModels } from '@/lib/modelsContext'
import { ModelRow } from './ModelRow'
import { supportedModels } from './modelDisplay'

interface Props {
  baseUrl: string
  token: string
  jobs: Record<string, string>
  onJob: (modelId: string, jobId: string) => void
}

export function PrepareScreen({ baseUrl, token, jobs, onJob }: Props) {
  const api = useMemo(() => createApi({ baseUrl, token }), [baseUrl, token])
  const { models, error, revision, refresh } = useModels()
  const visibleModels = models ? supportedModels(models) : null

  return (
    <section className="mt-8 space-y-6">
      <FolderPreferences api={api} />
      <div>
        <h2 className="text-xl font-bold">모델</h2>
        <p className="mt-3 text-sm text-slate-600">모델은 한 번만 받으면 됩니다. 받은 모델은 CLI와 함께 씁니다.</p>
        <p className="mt-1 text-sm text-slate-500">기본 음높이 추출기 FCPE는 별도로 받을 필요가 없습니다.</p>
      </div>
      {error && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-rose-50 p-4 text-sm text-rose-700" role="alert">
          <span>{error}</span><Button size="small" variant="secondary" appearance="outlined" onClick={() => void refresh()}>다시 불러오기</Button>
        </div>
      )}
      {!models && !error && <p className="text-sm text-slate-500" role="status">모델 목록을 불러오는 중…</p>}
      {visibleModels && visibleModels.length === 0 && <p className="text-sm text-slate-500">받을 수 있는 모델이 없습니다.</p>}
      {visibleModels && <div className="space-y-3">{visibleModels.map((model) => (
        <ModelRow key={model.id} model={model} api={api} jobId={jobs[model.id]} onJob={onJob} onCompleted={refresh} revision={revision} />
      ))}</div>}
    </section>
  )
}
