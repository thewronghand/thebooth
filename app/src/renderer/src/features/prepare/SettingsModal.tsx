import { Modal } from '@thewrong/ui'
import { useMemo } from 'react'
import type { RuntimeState, SidecarState } from '@shared/ipc'
import { FolderPreferences } from '@/features/start/FolderSettings'
import { ErrorSharingSetting } from '@/features/errors/ErrorSharingSetting'
import { FeedbackSetting } from '@/features/feedback/FeedbackSetting'
import { ThemeSetting } from '@/features/theme/ThemeSetting'
import { createApi } from '@/lib/api'
import { useModels } from '@/lib/modelsContext'
import { ModelSettings } from './ModelSettings'
import { RuntimeSetting } from './RuntimeSetting'

interface Props {
  open: boolean
  onClose: () => void
  runtime: RuntimeState
  sidecar: SidecarState
  projectOpen: boolean
}

export const RUNTIME_PROJECT_OPEN = '열린 프로젝트를 닫은 뒤 적용할 수 있어요.'

export function SettingsModal({ open, onClose, runtime, sidecar, projectOpen }: Props) {
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  const api = useMemo(() => baseUrl && token ? createApi({ baseUrl, token }) : null, [baseUrl, token])
  const { pullJobs, setPullJob, forgetPullJob } = useModels()
  return <Modal isOpen={open} onClose={onClose} title="환경 설정" widthPx={720}>
    <div className="space-y-8 px-5 pb-6">
      <ThemeSetting />
      <RuntimeSetting state={runtime} api={api} blockedReason={projectOpen ? RUNTIME_PROJECT_OPEN : null} />
      {api ? <FolderPreferences api={api} /> : <p className="text-sm text-slate-500" role="status">처리 엔진이 준비되면 폴더와 모델을 확인할 수 있습니다.</p>}
      <div className="grid grid-cols-2 gap-4"><ErrorSharingSetting /><FeedbackSetting /></div>
      {api && <ModelSettings api={api} jobs={pullJobs} onJob={setPullJob} onForget={forgetPullJob} />}
    </div>
  </Modal>
}
