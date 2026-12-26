import { Button, LevelMeter, Modal, Select } from '@thewrong/ui'
import { useRef, useState, type ComponentProps, type ComponentType } from 'react'
import { IconAction } from '@/features/songs/IconAction'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useEventListener } from '@/hooks/useEventListener'
import { useLatestRef } from '@/hooks/useLatestRef'
import { useUnmount } from '@/hooks/useUnmount'
import { CalibrationArt } from './CalibrationArt'
import { DEFAULT_MIC, TONE_COUNT, type MicDevice } from './mic/micInput'
import type { useScoring } from './useScoring'

type Step = { name: 'choose'; failure?: string } | { name: 'opening' } | { name: 'recording' } | { name: 'replaying' } | { name: 'guide' } | { name: 'measuring'; beep: number } | { name: 'done'; seconds: number }

const TRY_LABELS = { choose: '마이크 테스트', opening: '취소', recording: '멈추고 듣기', replaying: '그만 듣기' }
const TRY_ICONS = { choose: 'mic', opening: 'close', recording: 'stop', replaying: 'muted' } as const
const TRY_STATUS = { choose: '', opening: '마이크를 여는 중', recording: '녹음하는 중', replaying: '녹음한 소리를 들려주는 중' }

const BEEPS = Array.from({ length: TONE_COUNT }, (_, index) => index + 1)
const inMs = (seconds: number) => `${Math.round(seconds * 1000)}ms`

function Beeps({ beep }: { beep: number }) {
  return <span aria-hidden="true" className="flex justify-center gap-2 pt-1.5">{BEEPS.map((count) => <span key={count} className={`h-2 rounded-full transition-all motion-reduce:transition-none ${count === beep ? 'w-6' : 'w-2'} ${count <= beep ? 'bg-brand-600' : 'bg-brand-200'}`} />)}</span>
}
const GUIDE = '짧은 시험음이 다섯 번 납니다.\n소리가 클 수 있으니 귀에 꽂지 마세요.'
const PHONE_GUIDE = `폰 스피커로 들을 때는 그대로 시작하세요.\n${GUIDE}`

function calibrationWords(step: Step, phone: boolean): { heading: string; detail: string } {
  if (step.name === 'guide') return phone ? { heading: '이어폰을 폰 아래쪽에 대 주세요', detail: PHONE_GUIDE } : { heading: '이어폰을 마이크에 대 주세요', detail: GUIDE }
  if (step.name === 'done') return { heading: `${inMs(step.seconds)}로 맞췄어요`, detail: phone ? '이 마이크와 소리 나는 기기에\n기억해 둡니다.' : '이 마이크에 기억해 둡니다.' }
  return { heading: '시간차를 재고 있어요', detail: '' }
}

interface Props { open: boolean; scoring: Pick<ReturnType<typeof useScoring>, 'device' | 'choose' | 'calibrate' | 'calibratedSeconds' | 'tryMic' | 'listMics'>; phone?: boolean; output?: string; frame?: ComponentType<ComponentProps<typeof Modal>>; onClose: () => void }

export function MicSettings({ open, scoring, phone = false, output, frame: FrameModal = Modal, onClose }: Props) {
  const [devices, setDevices] = useState<MicDevice[]>([])
  const [step, setStep] = useState<Step>({ name: 'choose' })
  const trying = step.name === 'opening' || step.name === 'recording' || step.name === 'replaying'
  const choosing = trying || step.name === 'choose'
  const [calibrated, setCalibrated] = useState<number | null>(null)
  const [level, setLevel] = useState(0)
  const working = useRef<AbortController | null>(null)
  const finishing = useRef<AbortController | null>(null)
  const latest = useLatestRef(scoring)
  const { device } = scoring
  useAbortableEffect((signal) => {
    if (!open || !choosing) return
    const refresh = () => {
      void latest.current.listMics().then((found) => { if (!signal.aborted) setDevices(found) }, () => {})
      void latest.current.calibratedSeconds(device).then((seconds) => { if (!signal.aborted) setCalibrated(seconds) }, () => {})
    }
    refresh()
    navigator.mediaDevices.addEventListener('devicechange', refresh, { signal })
  }, [open, choosing, device, output, latest])
  const moving = useRef(false)
  const calibrateButton = useRef<HTMLButtonElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const startButton = useRef<HTMLButtonElement>(null)
  const doneButton = useRef<HTMLButtonElement>(null)
  useApplyEffect(() => {
    if (!moving.current) return
    moving.current = false
    const next = { choose: calibrateButton, opening: null, recording: null, replaying: null, guide: startButton, measuring: cancelButton, done: doneButton }[step.name]
    next?.current?.focus()
  }, [step.name])
  useUnmount(() => working.current?.abort())
  useEventListener(document, 'visibilitychange', () => { if (document.hidden && trying) stopTrying() })

  function go(next: Step): void { moving.current = true; setStep(next) }
  function cancel(): void { working.current?.abort(); working.current = null; setLevel(0) }
  function stopTrying(): void { cancel(); setStep({ name: 'choose' }) }
  function close(): void { cancel(); setStep({ name: 'choose' }); onClose() }
  async function measure(): Promise<void> {
    const controller = new AbortController()
    working.current = controller
    go({ name: 'measuring', beep: 0 })
    const result = await scoring.calibrate(controller.signal, (beep) => setStep({ name: 'measuring', beep }))
    if (controller.signal.aborted) return
    working.current = null
    go(result === null ? { name: 'choose' } : 'failure' in result ? { name: 'choose', failure: result.failure } : { name: 'done', seconds: result.seconds })
  }

  async function tryMic(): Promise<void> {
    cancel()
    const controller = new AbortController()
    const finish = new AbortController()
    working.current = controller
    finishing.current = finish
    setStep({ name: 'opening' })
    const failure = await scoring.tryMic({ finish: finish.signal, cancel: controller.signal, onRecord: () => setStep({ name: 'recording' }), onLevel: setLevel, onReplay: () => { setLevel(0); setStep({ name: 'replaying' }) } })
    if (controller.signal.aborted) return
    cancel()
    setStep({ name: 'choose', failure: failure ?? undefined })
  }
  function pressTry(): void {
    if (step.name === 'recording') finishing.current?.abort()
    else if (trying) stopTrying()
    else void tryMic()
  }
  function choose(device: string): void { if (trying) stopTrying(); scoring.choose(device) }

  const missing = scoring.device !== DEFAULT_MIC && !devices.some((device) => device.id === scoring.device)
  const options = [...devices.map(({ id, label, description }) => ({ value: id, label, description })), ...(missing ? [{ value: scoring.device, label: '연결되지 않은 마이크' }] : [])]
  const words = calibrationWords(step, phone)
  const cancelAction = <Button type="button" variant="secondary" appearance="outlined" ref={cancelButton} onClick={() => { cancel(); go({ name: 'choose' }) }}>취소</Button>
  return <FrameModal open={open} onClose={close} title={choosing ? '마이크 설정' : '시간차 맞추기'} widthPx={phone ? 560 : 400}
    footer={choosing ? undefined : <div className="flex gap-2 px-5 pt-3 pb-5 *:flex-1">
      {step.name === 'done' ? <Button type="button" ref={doneButton} onClick={() => go({ name: 'choose' })}>확인</Button> : cancelAction}
      {step.name === 'guide' && <Button type="button" ref={startButton} onClick={() => void measure()}>시작</Button>}
    </div>}>
    <div className={`flex flex-col gap-5 px-5 pt-3 text-sm ${choosing ? 'pb-5' : 'pb-2'}`}>
      {choosing && <>
        <Select id="practice-mic" variant="box" label="마이크" labelMode="floating" value={scoring.device} options={options} onValueChange={choose} />
        <div className="flex items-center gap-3">
          <IconAction label={TRY_LABELS[step.name]} icon={TRY_ICONS[step.name]} large primary={trying} onClick={pressTry} />
          <LevelMeter aria-hidden value={level * 100} segments={32} className="h-6" />
        </div>
        {step.name === 'choose' && step.failure && <p role="alert" className="text-rose-700">{step.failure}</p>}
        <div className="flex items-center justify-between border-t border-slate-200 pt-4">
          <span className="flex items-center gap-2 font-semibold">시간차{calibrated !== null && <span className="rounded border border-brand-300 px-1.5 py-0.5 text-xs font-medium text-brand-700 tabular-nums">{inMs(calibrated)}</span>}</span>
          <Button type="button" size="small" variant="secondary" appearance="outlined" aria-label="시간차 맞추기" ref={calibrateButton} onClick={() => { cancel(); go({ name: 'guide' }) }}>맞추기</Button>
        </div>
      </>}
      {!choosing && <div className="[@media(max-height:560px)]:flex [@media(max-height:560px)]:items-center [@media(max-height:560px)]:gap-4">
        <CalibrationArt scene={step.name === 'guide' ? 'ready' : step.name === 'measuring' ? 'playing' : 'done'} beep={step.name === 'measuring' ? step.beep : 0} phone={phone} />
        <div aria-hidden="true" className={`flex flex-1 flex-col items-center gap-2 pt-5 text-center [@media(max-height:560px)]:min-h-0 [@media(max-height:560px)]:pt-0 ${phone ? 'min-h-29' : 'min-h-24'}`}>
          <p className="text-lg font-bold break-keep">{words.heading}</p>
          {step.name === 'measuring' ? <Beeps beep={step.beep} /> : <p className="leading-5 break-keep whitespace-pre-line text-slate-600">{words.detail}</p>}
        </div>
      </div>}
      <p role="status" className="sr-only">{choosing ? TRY_STATUS[step.name] : `${words.heading} ${words.detail}`.trim()}</p>
    </div>
  </FrameModal>
}
