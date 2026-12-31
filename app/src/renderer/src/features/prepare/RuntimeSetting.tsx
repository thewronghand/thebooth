import { Button, Select, type SelectOption } from '@thewrong/ui'
import { useState } from 'react'
import { runtimeChoices, type RuntimeChoice, type RuntimeReconfigureRefusal, type RuntimeReconfigureResult, type RuntimeState } from '@shared/ipc'
import { Spinner } from '@/components/Spinner'
import { useConfirm } from '@/components/useConfirm'
import type { Api } from '@/lib/api'
import { bridge } from '@/lib/bridge'
import { engineWritesSettled } from '@/lib/engineWrites'
import { choiceName, choiceOf, type ShownChoice } from './runtimeDisplay'

interface Props {
  state: RuntimeState
  api: Api | null
  blockedReason: string | null
}
interface Change { title: string; message: string; progress: string; failed: string; run: () => Promise<RuntimeReconfigureResult> }

export const RUNTIME_BUSY = '진행 중인 작업(만들기·내보내기·모델 받기 등)이 끝난 뒤 적용할 수 있어요.'
export const RUNTIME_APPLY_FAILED = '실행 환경을 다시 구성하지 못했습니다. 잠시 후 다시 시도해 주세요.'
export const DEVICE_APPLY_FAILED = '계산 장치를 바꾸지 못했습니다. 잠시 후 다시 시도해 주세요.'
export const RUNTIME_JOBS_UNKNOWN = '진행 중인 작업을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.'
export const RUNTIME_REFUSALS: Record<RuntimeReconfigureRefusal, string> = {
  busy: RUNTIME_BUSY,
  'jobs-unknown': RUNTIME_JOBS_UNKNOWN,
  'in-progress': '처리 엔진을 이미 다시 준비하고 있어요. 잠시 후 다시 시도해 주세요.',
  'unsupported-gpu': '이 PC의 그래픽카드는 GPU 처리를 지원하지 않아 CPU로만 쓸 수 있어요.',
  'old-driver': '그래픽카드 드라이버가 오래돼 GPU로 계산할 수 없어요. 드라이버를 업데이트한 뒤 다시 골라 주세요.'
}

function currentChoice(state: RuntimeState): ShownChoice | null {
  if (state.status !== 'ready') return null
  return state.device === 'cpu' ? 'cpu' : choiceOf(state.variant)
}

function choicesFor(state: RuntimeState): ShownChoice[] {
  if (state.status === 'ready' && state.variant === 'development') return ['development', 'cpu']
  const choices = runtimeChoices(bridge().platform)
  return currentChoice(state) === 'cpu' && !choices.includes('cpu') ? [...choices, 'cpu'] : choices
}

function deviceChange(selected: ShownChoice): Change {
  const cpu = selected === 'cpu'
  return {
    title: '계산 장치 바꾸기',
    message: cpu ? '처리 엔진을 다시 시작해 CPU로 계산할까요? 처리 시간은 더 길어져요.' : '처리 엔진을 다시 시작해 GPU로 계산할까요?',
    progress: '처리 엔진을 다시 시작하는 중…',
    failed: DEVICE_APPLY_FAILED,
    run: async () => {
      await engineWritesSettled()
      return bridge().changeRuntimeDevice(cpu ? 'cpu' : 'auto')
    }
  }
}

function reinstall(choice: RuntimeChoice): Change {
  return {
    title: '실행 환경 다시 구성',
    message: `${choiceName(choice)}(으)로 다시 구성할까요? 처리 엔진을 멈추고 Python과 패키지를 다시 받습니다. 수 GB를 받고 몇 분 걸릴 수 있어요.`,
    progress: '다시 구성하는 중…',
    failed: RUNTIME_APPLY_FAILED,
    run: () => bridge().reconfigureRuntime(choice)
  }
}

export function RuntimeSetting({ state, api, blockedReason }: Props) {
  const choices = choicesFor(state)
  const installed = state.status === 'ready' && !state.reinstallForGpu ? choiceOf(state.variant) : null
  const current = currentChoice(state)
  const [selected, setSelected] = useState<ShownChoice>(() => current ?? choices[0])
  const [seen, setSeen] = useState(current)
  if (current !== seen) { setSeen(current); if (current) setSelected(current) }
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { confirm, dialog } = useConfirm()
  const unchanged = selected === current
  const options: SelectOption[] = choices.map((value) => ({ value, label: choiceName(value) }))

  async function apply(): Promise<void> {
    if (progress || unchanged) return
    setError(null)
    const sameInstall = selected === 'development' || selected === installed || (selected === 'cpu' && state.status === 'ready')
    if (!sameInstall && blockedReason) { setError(blockedReason); return }
    if (api) {
      try {
        const jobs = await api.listJobs()
        if (jobs.some((job) => job.status === 'queued' || job.status === 'running')) { setError(RUNTIME_BUSY); return }
      } catch { setError(RUNTIME_JOBS_UNKNOWN); return }
    }
    const change = sameInstall ? deviceChange(selected) : reinstall(selected)
    if (!await confirm({ title: change.title, message: change.message, action: '적용' })) return
    setProgress(change.progress)
    try {
      const result = await change.run()
      if (!result.ok) setError(RUNTIME_REFUSALS[result.reason])
    }
    catch { setError(change.failed) }
    finally { setProgress(null) }
  }

  return <section aria-label="실행 환경" className="space-y-2">
    {dialog}
    <div className="flex flex-wrap items-center gap-3">
      <h3 className="mr-auto text-base font-semibold">실행 환경</h3>
      <Select aria-label="실행 환경 선택" variant="box" size="small" containerProps={{ className: 'w-60' }} value={selected} disabled={choices.length < 2 || progress !== null} options={options} onValueChange={(value) => { const choice = choices.find((item) => item === value); if (choice) setSelected(choice) }} />
      <Button size="small" disabled={unchanged || progress !== null} onClick={() => void apply()}>적용</Button>
      {progress && <span role="status" className="flex items-center gap-2 text-sm text-slate-500"><Spinner />{progress}</span>}
    </div>
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
  </section>
}
