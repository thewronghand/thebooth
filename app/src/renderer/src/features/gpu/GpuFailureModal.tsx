import { Button, Modal } from '@thewrong/ui'
import { useId, useRef, useState } from 'react'
import { ReasonButton } from '@/components/ReasonButton'
import { RUNTIME_REFUSALS } from '@/features/prepare/RuntimeSetting'
import type { GpuFailure } from '@/lib/api'
import { bridge } from '@/lib/bridge'
import { engineWritesSettled } from '@/lib/engineWrites'
import { useRuntime } from '@/lib/runtimeContext'
import { GPU_CAUSES, gpuDetails } from './gpuFailureText'
import { practicing } from './turn'

export const SWITCH_FAILED = 'CPU로 전환하지 못했습니다. 잠시 후 다시 시도해 주세요.'
export const SWITCH_AFTER_PRACTICE = '연습을 끝낸 뒤 전환할 수 있어요.'

export function GpuFailureModal({ failure, onClose }: { failure: GpuFailure | null; onClose: () => void }) {
  const runtime = useRuntime()
  const [shown, setShown] = useState(failure)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const request = useRef(false)
  const bodyId = useId()
  if (failure && failure !== shown) { setShown(failure); setError(null) }
  const onCpu = runtime.status === 'ready' && (runtime.device === 'cpu' || runtime.variant === 'cpu')

  async function switchToCpu(): Promise<void> {
    if (request.current) return
    if (practicing()) { setError(SWITCH_AFTER_PRACTICE); return }
    request.current = true; setPending(true); setError(null)
    try {
      await engineWritesSettled()
      const result = await bridge().changeRuntimeDevice('cpu')
      if (result.ok) onClose()
      else setError(RUNTIME_REFUSALS[result.reason])
    } catch { setError(SWITCH_FAILED) }
    finally { request.current = false; setPending(false) }
  }

  return <Modal open={failure !== null} onClose={onClose} title="그래픽카드 오류" widthPx={480} describedBy={bodyId}
    footer={<div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4">
      <Button type="button" variant="secondary" appearance="outlined" onClick={onClose}>닫기</Button>
      {!onCpu && <ReasonButton type="button" disabled={pending} reason={pending ? '전환하는 중…' : null} onClick={() => void switchToCpu()}>CPU로 전환</ReasonButton>}
    </div>}>
    {shown && <div id={bodyId} className="space-y-4 px-5 pb-5 text-sm">
      <div className="space-y-1">
        <p className="font-semibold">{GPU_CAUSES[shown.cause].cause}</p>
        <p className="text-slate-600">{GPU_CAUSES[shown.cause].fix}</p>
      </div>
      <dl className="space-y-2 rounded-xl bg-slate-50 p-4">
        {gpuDetails(shown).map(({ label, value }) => <div key={label} className="flex justify-between gap-4"><dt className="shrink-0 text-slate-600">{label}</dt><dd className="text-right font-medium break-words">{value}</dd></div>)}
      </dl>
      {error && <p role="alert" className="text-rose-700">{error}</p>}
    </div>}
  </Modal>
}
