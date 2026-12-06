import { Button, Select, type SelectOption } from '@thewrong/ui'
import { useState } from 'react'
import { runtimeVariantChoices, type RuntimeReconfigureRefusal, type RuntimeState, type RuntimeVariant } from '@shared/ipc'
import { Spinner } from '@/components/Spinner'
import { useConfirm } from '@/components/useConfirm'
import type { Api } from '@/lib/api'
import { variantName } from './runtimeDisplay'
import { bridge } from '@/lib/bridge'

interface Props {
  state: RuntimeState
  /** 진행 중인 작업을 확인할 처리 엔진 API. 처리 엔진이 없으면(멈춤·오류) null — 확인할 작업도 없다. */
  api: Api | null
  /** 적용을 막는 이유(열린 프로젝트 등). 있으면 [적용]을 눌렀을 때 이 안내만 보인다. */
  blockedReason: string | null
}

export const RUNTIME_BUSY = '진행 중인 작업(만들기·내보내기·모델 받기 등)이 끝난 뒤 적용할 수 있어요.'
export const RUNTIME_APPLY_FAILED = '실행 환경을 다시 구성하지 못했습니다. 잠시 후 다시 시도해 주세요.'
export const RUNTIME_JOBS_UNKNOWN = '진행 중인 작업을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.'
/** 메인이 거부한 이유별 안내. */
export const RUNTIME_REFUSALS: Record<RuntimeReconfigureRefusal, string> = {
  busy: RUNTIME_BUSY,
  'jobs-unknown': RUNTIME_JOBS_UNKNOWN,
  'in-progress': '이미 실행 환경을 다시 구성하고 있어요.'
}

/**
 * 환경 설정의 실행 환경 한 줄: "실행 환경" [셀렉트] [적용].
 * 선택지는 지금 구성 로직이 지원하는 것만(runtimeVariantChoices — Windows: NVIDIA GPU·CPU, macOS: 하나).
 * [적용]은 진행 중인 작업이 없을 때만 확인을 받아 메인에 재구성을 요청한다(처리 엔진을 멈추고 첫 실행 구성과 같은 과정).
 * 실행 환경이 준비 상태를 벗어나면 App이 모달을 닫고 실행 환경 준비 화면(진행·취소·기록)을 보인다.
 * 개발 실행(electron-vite dev)은 실행 환경을 구성하지 않으므로 고를 수 없다.
 * 지금과 같은 실행 환경을 고르면 [적용]은 꺼져 있다. 선택지가 하나뿐이면(macOS) 셀렉트도 꺼 둔다 — 지금 값만 보여 준다.
 */
export function RuntimeSetting({ state, api, blockedReason }: Props) {
  const choices = runtimeVariantChoices(bridge().platform)
  const current = state.status === 'ready' ? state.variant : undefined
  const development = current === 'development'
  const [selected, setSelected] = useState<RuntimeVariant>(() => choices.find((choice) => choice === current) ?? choices[0])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { confirm, dialog } = useConfirm()
  const unchanged = selected === current
  const single = choices.length < 2
  const options: SelectOption[] = development
    ? [{ value: 'development', label: variantName('development') }]
    : choices.map((value) => ({ value, label: variantName(value) }))

  async function apply(): Promise<void> {
    if (pending || development || unchanged) return
    setError(null)
    if (blockedReason) { setError(blockedReason); return }
    if (api) {
      try {
        const jobs = await api.listJobs()
        if (jobs.some((job) => job.status === 'queued' || job.status === 'running')) { setError(RUNTIME_BUSY); return }
      } catch { setError(RUNTIME_JOBS_UNKNOWN); return }
    }
    const ok = await confirm({
      title: '실행 환경 다시 구성',
      message: `${variantName(selected)}(으)로 다시 구성할까요? 처리 엔진을 멈추고 Python과 패키지를 다시 받습니다. 수 GB를 받고 몇 분 걸릴 수 있어요.`,
      action: '적용'
    })
    if (!ok) return
    setPending(true)
    try {
      const result = await bridge().reconfigureRuntime(selected)
      if (!result.ok) setError(RUNTIME_REFUSALS[result.reason])
    }
    catch { setError(RUNTIME_APPLY_FAILED) }
    finally { setPending(false) }
  }

  return <section aria-label="실행 환경" className="space-y-2">
    {dialog}
    <div className="flex flex-wrap items-center gap-3">
      <h3 className="text-base font-semibold">실행 환경</h3>
      <Select aria-label="실행 환경 선택" variant="box" selectSize="small" containerProps={{ className: 'w-60' }} value={development ? 'development' : selected} disabled={development || single || pending} options={options} onChange={(value) => { const choice = choices.find((item) => item === value); if (choice) setSelected(choice) }} />
      <Button size="small" disabled={development || unchanged || pending} onClick={() => void apply()}>적용</Button>
      {pending && <span role="status" className="flex items-center gap-2 text-sm text-slate-500"><Spinner />다시 구성하는 중…</span>}
    </div>
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
  </section>
}
