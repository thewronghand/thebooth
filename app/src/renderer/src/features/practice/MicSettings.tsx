import { Button, Modal, Select } from '@thewrong/ui'
import { useRef, useState, type ComponentProps, type ComponentType } from 'react'
import { Spinner } from '@/components/Spinner'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { useUnmount } from '@/hooks/useUnmount'
import { DEFAULT_MIC, type MicDevice } from './mic/micInput'
import type { useScoring } from './useScoring'

type Step = { name: 'choose'; message?: string; failure?: string } | { name: 'guide' } | { name: 'measuring' }

const GUIDE = '이어폰을 귀에서 빼 마이크에 바짝 대고 시작을 눌러 주세요. 4초 동안 짧은 시험음이 다섯 번 납니다. 소리가 커질 수 있으니 끝날 때까지 귀에 꽂지 마세요. 잰 시간차는 이 마이크에 기억합니다.'

interface Props { open: boolean; scoring: Pick<ReturnType<typeof useScoring>, 'device' | 'choose' | 'calibrate' | 'listMics'>; guide?: string; frame?: ComponentType<ComponentProps<typeof Modal>>; onClose: () => void }

export function MicSettings({ open, scoring, guide = GUIDE, frame: FrameModal = Modal, onClose }: Props) {
  const [devices, setDevices] = useState<MicDevice[]>([])
  const [step, setStep] = useState<Step>({ name: 'choose' })
  const measuring = useRef<AbortController | null>(null)
  const latestList = useLatestRef(scoring.listMics)
  useAbortableEffect((signal) => {
    if (!open) return
    const refresh = () => { void latestList.current().then((found) => { if (!signal.aborted) setDevices(found) }, () => {}) }
    refresh()
    navigator.mediaDevices.addEventListener('devicechange', refresh, { signal })
  }, [open, latestList])
  const moving = useRef(false)
  const calibrateButton = useRef<HTMLButtonElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const startButton = useRef<HTMLButtonElement>(null)
  useApplyEffect(() => {
    if (!moving.current) return
    moving.current = false
    const next = { choose: calibrateButton, guide: startButton, measuring: cancelButton }[step.name]
    next.current?.focus()
  }, [step])
  useUnmount(() => measuring.current?.abort())

  function go(next: Step): void { moving.current = true; setStep(next) }
  function cancel(): void { measuring.current?.abort(); measuring.current = null }
  function close(): void { cancel(); setStep({ name: 'choose' }); onClose() }
  async function measure(): Promise<void> {
    const controller = new AbortController()
    measuring.current = controller
    go({ name: 'measuring' })
    const result = await scoring.calibrate(controller.signal)
    if (controller.signal.aborted) return
    measuring.current = null
    go(result === null ? { name: 'choose' } : 'failure' in result ? { name: 'choose', failure: result.failure } : { name: 'choose', message: `시간차를 ${Math.round(result.seconds * 1000)}ms로 맞췄습니다.` })
  }

  const missing = scoring.device !== DEFAULT_MIC && !devices.some((device) => device.id === scoring.device)
  const options = [...devices.map(({ id, label, description }) => ({ value: id, label, description })), ...(missing ? [{ value: scoring.device, label: '연결되지 않은 마이크' }] : [])]
  const choosing = step.name === 'choose'
  return <FrameModal isOpen={open} onClose={close} title={choosing ? '마이크 설정' : '시간차 맞추기'} widthPx={440}
    footer={<div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4">
      {choosing ? <Button type="button" variant="secondary" appearance="outlined" onClick={close}>닫기</Button> : <Button type="button" variant="secondary" appearance="outlined" ref={cancelButton} onClick={() => { cancel(); go({ name: 'choose' }) }}>취소</Button>}
      {step.name === 'guide' && <Button type="button" ref={startButton} onClick={() => void measure()}>시작</Button>}
    </div>}>
    <div className="flex flex-col gap-4 px-5 py-5 text-sm">
      {choosing && <>
        <Select id="practice-mic" variant="box" label="마이크" labelMode="floating" value={scoring.device} options={options} onChange={scoring.choose} />
        <Button type="button" variant="secondary" appearance="outlined" className="self-start" ref={calibrateButton} onClick={() => go({ name: 'guide' })}>시간차 맞추기</Button>
        {step.message && <p role="status">{step.message}</p>}
        {step.failure && <p role="alert" className="text-rose-700">{step.failure}</p>}
      </>}
      {step.name === 'guide' && <p>{guide}</p>}
      {step.name === 'measuring' && <p role="status" className="flex items-center gap-2"><Spinner />시험음으로 시간차를 재는 중</p>}
    </div>
  </FrameModal>
}
