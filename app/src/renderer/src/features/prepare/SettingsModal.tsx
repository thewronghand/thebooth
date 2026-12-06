import { Modal } from '@thewrong/ui'
import { useCallback, useMemo, useState } from 'react'
import type { RuntimeState, SidecarState } from '@shared/ipc'
import { FolderPreferences } from '@/features/start/FolderSettings'
import { createApi } from '@/lib/api'
import { ModelSettings } from './ModelSettings'
import { RuntimeSetting } from './RuntimeSetting'

interface Props {
  open: boolean
  onClose: () => void
  runtime: RuntimeState
  sidecar: SidecarState
  /** 편집기에 프로젝트가 열려 있으면 실행 환경 [적용]을 막는다(처리 엔진이 다시 시작되면 편집 중인 상태가 끊긴다). */
  projectOpen: boolean
}

export const RUNTIME_PROJECT_OPEN = '열린 프로젝트를 닫은 뒤 적용할 수 있어요.'

/**
 * 환경 설정 모달: 실행 환경 · 폴더 · 모델. 시작 화면 톱니바퀴와 다른 화면의 "환경 설정" 링크가 연다.
 * 모델 받기 작업 id는 모달을 닫았다 열어도 이어 보이게 여기(항상 마운트)서 가진다. App이 처리 엔진 연결마다 key로 새로 만든다.
 */
export function SettingsModal({ open, onClose, runtime, sidecar, projectOpen }: Props) {
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  const api = useMemo(() => baseUrl && token ? createApi({ baseUrl, token }) : null, [baseUrl, token])
  const [jobs, setJobs] = useState<Record<string, string>>({})
  const onJob = useCallback((modelId: string, jobId: string) => {
    setJobs((previous) => ({ ...previous, [modelId]: jobId }))
  }, [])
  return <Modal isOpen={open} onClose={onClose} title="환경 설정" widthPx={720}>
    <div className="space-y-8 px-5 pb-6">
      <RuntimeSetting state={runtime} api={api} blockedReason={projectOpen ? RUNTIME_PROJECT_OPEN : null} />
      {api ? <>
        <FolderPreferences api={api} />
        <ModelSettings api={api} jobs={jobs} onJob={onJob} />
      </> : <p className="text-sm text-slate-500" role="status">처리 엔진이 준비되면 폴더와 모델을 확인할 수 있습니다.</p>}
    </div>
  </Modal>
}
