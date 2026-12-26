import { Button, Modal, SegmentedControl } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import { useState } from 'react'
import type { PhoneAppProblem, PhoneAppState } from '@shared/phoneApp'
import { ProgressBar } from '@/components/ProgressBar'
import { QrCode } from '@/components/QrCode'
import { Spinner } from '@/components/Spinner'
import { usePhoneApp } from './usePhoneApp'

const PROBLEMS: Record<PhoneAppProblem, string> = {
  offline: 'GitHub에서 폰 앱을 받지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.',
  limited: 'GitHub 요청 한도를 넘었습니다. 잠시 후(최대 1시간) 다시 시도해 주세요.',
  unavailable: 'GitHub이 폰 앱 파일을 제대로 내주지 않았습니다. 잠시 후 다시 시도해 주세요.',
  stalled: 'GitHub에서 폰 앱을 받다가 1분 넘게 멈춰 그만두었습니다. 다시 시도해 주세요.',
  missing: '이 PC 앱 버전에 맞는 폰 앱이 GitHub 릴리스에 없습니다.',
  mismatch: '받은 폰 앱이 릴리스 원본과 다릅니다. 다시 시도해 주세요.',
  disk: '디스크 공간이 부족합니다. 공간을 비운 뒤 다시 시도해 주세요.',
  write: '폰 앱을 저장할 캐시 폴더에 쓸 수 없습니다. 폴더 권한을 확인해 주세요.',
  'no-address': '이 컴퓨터가 Wi-Fi나 유선 네트워크에 연결되어 있지 않습니다. 연결한 뒤 다시 시도해 주세요.',
  listen: '이 컴퓨터에서 내주기를 시작하지 못했습니다. 네트워크 연결을 확인하고 다시 시도해 주세요.',
  expired: 'QR을 띄운 지 5분이 지나 닫았습니다.'
}
const megabytes = (bytes: number): string => `${(bytes / 1e6).toFixed(1)}MB`

interface Choice { chosen: number; onChoose: (index: number) => void }

const hostOf = (url: string): string => new URL(url).hostname

function waiting(state: Extract<PhoneAppState, { status: 'waiting' }>, { chosen, onChoose }: Choice) {
  const index = chosen < state.urls.length ? chosen : 0
  return <>
    {state.urls.length > 1 && <SegmentedControl aria-label="QR 주소" className="w-full" value={String(index)} onValueChange={(value) => onChoose(Number(value))} options={state.urls.map((url, position) => ({ value: String(position), label: hostOf(url) }))} />}
    <QrCode text={state.urls[index]} label="폰 카메라로 찍을 QR" className="w-full max-w-[min(18rem,calc(var(--view-height)*0.42))]" />
    {state.last === 'interrupted' && <p role="alert" className="w-full rounded-lg bg-rose-50 px-3 py-2 text-sm break-keep text-rose-700">전송이 끊겼습니다. 다시 찍어 주세요.</p>}
    {state.last === 'sent' && <p role="status" className="w-full text-center text-sm break-keep text-slate-600">폰으로 보냈습니다. 폰의 다운로드 알림에서 파일을 열어 설치해 주세요.</p>}
    {state.last === 'none' && <div className="w-full space-y-1 text-center text-sm break-keep text-slate-600">
      <p>폰 카메라로 찍어 내려받은 뒤 파일을 열어 설치해 주세요.</p>
      <p>폰과 이 컴퓨터가 같은 Wi-Fi에 있어야 합니다.</p>
      <p>처음 설치할 때는 폰에서 &lsquo;출처를 알 수 없는 앱 설치&rsquo;를 허용해야 합니다.</p>
    </div>}
  </>
}

function AppState({ state, ...choice }: { state: PhoneAppState } & Choice) {
  if (state.status === 'fetching' && state.progress === null) return <p role="status" className="flex items-center gap-2 py-10 text-sm text-slate-600"><Spinner />폰 앱을 확인하는 중…</p>
  if (state.status === 'fetching') return <div className="w-full space-y-2 py-10">
    <p role="status" className="text-sm font-semibold">GitHub에서 폰 앱을 받는 중…</p>
    <ProgressBar value={state.progress} label="폰 앱 받기 진행률" />
  </div>
  if (state.status === 'waiting') return waiting(state, choice)
  if (state.status === 'sending') return <div className="w-full space-y-2 py-10">
    <p role="status" className="text-sm font-semibold">폰으로 보내는 중…</p>
    <ProgressBar value={state.sent / state.total} label="보내기 진행률" />
    <p className="text-right text-xs tabular-nums text-slate-500">{megabytes(state.sent)} / {megabytes(state.total)}</p>
  </div>
  if (state.status === 'done') return <p role="status" className="flex flex-col items-center gap-3 py-10 text-center text-sm font-semibold break-keep"><Icon name="circle-check" size={48} aria-hidden="true" className="text-emerald-600" />폰으로 보냈습니다. 폰의 다운로드 알림에서 파일을 열어 설치해 주세요.</p>
  return <p role="alert" className="py-6 text-sm break-keep text-rose-700">{PROBLEMS[state.problem]}</p>
}

export function PhoneAppModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const { state, restart } = usePhoneApp(isOpen)
  const [chosen, setChosen] = useState(0)
  return <Modal open={isOpen} onClose={onClose} title="폰 앱 받기" widthPx={360}
    footer={<div className="flex justify-between gap-2 border-t border-slate-200 px-5 py-4"><Button type="button" variant="secondary" appearance="outlined" onClick={onClose}>닫기</Button>{state.status === 'failed' && <Button type="button" onClick={restart}>다시 시도</Button>}</div>}>
    <div className="flex flex-col items-center gap-3 px-5 pb-5">
      <AppState state={state} chosen={chosen} onChoose={setChosen} />
    </div>
  </Modal>
}
