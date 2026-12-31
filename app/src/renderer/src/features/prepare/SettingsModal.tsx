import { Modal, Tabs } from '@thewrong/ui'
import { useMemo } from 'react'
import type { RuntimeState, SidecarState } from '@shared/ipc'
import { FolderPreferences } from '@/features/start/FolderSettings'
import { ErrorSharingSetting } from '@/features/errors/ErrorSharingSetting'
import { UsageSharingSetting } from '@/features/usage/UsageSharingSetting'
import { ThemeSetting } from '@/features/theme/ThemeSetting'
import { createApi } from '@/lib/api'
import { useModels } from '@/lib/modelsContext'
import { ModelSettings } from './ModelSettings'
import { RuntimeSetting } from './RuntimeSetting'

export type SettingsTab = 'general' | 'environment'

interface Props {
  open: boolean
  onClose: () => void
  tab: SettingsTab
  onTabChange: (tab: SettingsTab) => void
  runtime: RuntimeState
  sidecar: SidecarState
  projectOpen: boolean
}

const TABS_CLASS_NAME = 'flex h-[min(calc(var(--view-height)*0.75),36rem)] flex-col [&>[role=tablist]]:mx-5 [&>[role=tablist]]:shrink-0 [&>[role=tabpanel]]:min-h-0 [&>[role=tabpanel]]:flex-1'
const PANEL_CLASS_NAME = 'ui-scrollbar relative h-full space-y-8 overflow-y-auto px-5 pt-1 pb-6'

export const RUNTIME_PROJECT_OPEN = '열린 프로젝트를 닫은 뒤 적용할 수 있어요.'

export function SettingsModal({ open, onClose, tab, onTabChange, runtime, sidecar, projectOpen }: Props) {
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  const api = useMemo(() => baseUrl && token ? createApi({ baseUrl, token }) : null, [baseUrl, token])
  const { pullJobs, setPullJob, forgetPullJob } = useModels()
  const waiting = (subject: string) => <p className="text-sm text-slate-500" role="status">처리 엔진이 준비되면 {subject} 확인할 수 있습니다.</p>
  const general = <div className={PANEL_CLASS_NAME}>
    <ThemeSetting />
    {api ? <FolderPreferences api={api} /> : waiting('폴더를')}
    <ErrorSharingSetting />
    <UsageSharingSetting />
  </div>
  const environment = <div className={PANEL_CLASS_NAME}>
    <RuntimeSetting state={runtime} api={api} blockedReason={projectOpen ? RUNTIME_PROJECT_OPEN : null} />
    {api ? <ModelSettings api={api} jobs={pullJobs} onJob={setPullJob} onForget={forgetPullJob} /> : waiting('모델을')}
  </div>
  return <Modal open={open} onClose={onClose} title="환경 설정" widthPx={720}>
    <Tabs aria-label="환경 설정" className={TABS_CLASS_NAME} value={tab} onValueChange={onTabChange} keepMounted items={[{ value: 'general', label: '일반', content: general }, { value: 'environment', label: '환경', content: environment }]} />
  </Modal>
}
