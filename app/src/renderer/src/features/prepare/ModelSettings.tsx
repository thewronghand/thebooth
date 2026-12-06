import { Button } from '@thewrong/ui'
import type { Api } from '@/lib/api'
import { useModels } from '@/lib/modelsContext'
import { ModelRow } from './ModelRow'
import { modelSections, supportedModels } from './modelDisplay'

interface Props {
  api: Api
  /** 모델 id → 받기 작업 id. 모달을 닫았다 열어도·만들기 창에서 시작해도 진행 상태를 이어 보이도록 모델 목록 컨텍스트가 가진다. */
  jobs: Record<string, string>
  onJob: (modelId: string, jobId: string) => void
  onForget: (modelId: string, jobId: string) => void
}

/** 환경 설정의 모델 목록. 유형별 섹션(보컬 분리 / 음높이 추출 / 가사 정렬 / 도구)으로 나눈다. */
export function ModelSettings({ api, jobs, onJob, onForget }: Props) {
  const { models, error, revision, refresh } = useModels()
  const sections = models ? modelSections(supportedModels(models)) : null
  return <section aria-label="모델" className="space-y-4">
    <h3 className="text-base font-semibold">모델</h3>
    {error && <div className="flex flex-wrap items-center gap-3 text-sm text-rose-700" role="alert">
      <span>{error}</span><Button size="small" variant="secondary" appearance="outlined" onClick={() => void refresh()}>다시 불러오기</Button>
    </div>}
    {!models && !error && <p className="text-sm text-slate-500" role="status">모델 목록을 불러오는 중…</p>}
    {sections && sections.length === 0 && <p className="text-sm text-slate-500">받을 수 있는 모델이 없습니다.</p>}
    {sections?.map((section) => <section key={section.purpose} aria-label={section.label}>
      <h4 className="text-sm font-semibold text-slate-500">{section.label}</h4>
      <ul className="divide-y divide-slate-100">{section.models.map((model) => (
        <ModelRow key={model.id} model={model} api={api} jobId={jobs[model.id]} onJob={onJob} onForget={onForget} onCompleted={refresh} revision={revision} />
      ))}</ul>
    </section>)}
  </section>
}
