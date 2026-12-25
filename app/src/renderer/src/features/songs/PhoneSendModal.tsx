import { Button, Modal } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import type { PhoneSendProblem, PhoneSendState } from '@shared/phoneSend'
import { ProgressBar } from '@/components/ProgressBar'
import { QrCode } from '@/components/QrCode'
import { Spinner } from '@/components/Spinner'
import { outputPathParts } from './songOutput'
import { usePhoneSend } from './usePhoneSend'

const PROBLEMS: Record<PhoneSendProblem, string> = {
  expired: 'QR을 띄운 지 5분이 지나 닫았습니다.',
  'no-address': '이 컴퓨터가 Wi-Fi나 유선 네트워크에 연결되어 있지 않습니다. 연결한 뒤 다시 시도해 주세요.',
  listen: '이 컴퓨터에서 보내기를 시작하지 못했습니다. 네트워크 연결을 확인하고 다시 시도해 주세요.',
  file: '연습 파일을 읽지 못했습니다. 파일을 옮기거나 지우지 않았는지 확인해 주세요.',
  large: '파일이 1GB를 넘어 폰에서 받을 수 없습니다.'
}
const megabytes = (bytes: number): string => `${(bytes / 1e6).toFixed(1)}MB`

function SendState({ state }: { state: PhoneSendState }) {
  if (state.status === 'preparing') return <p role="status" className="flex items-center gap-2 py-10 text-sm text-slate-600"><Spinner />QR을 만드는 중…</p>
  if (state.status === 'waiting') return <>
    <QrCode text={state.ticket} label="폰 앱으로 찍을 QR" className="w-full max-w-[min(18rem,calc(var(--view-height)*0.42))]" />
    {state.interrupted ? <p role="alert" className="w-full rounded-lg bg-rose-50 px-3 py-2 text-sm break-keep text-rose-700">전송이 끊겼습니다. 폰에 곡이 없으면 다시 찍어 주세요.</p> : <div className="w-full text-center text-sm break-keep text-slate-600">
      <p>폰 카메라나 thebooth 앱의 QR 버튼으로 찍어 주세요.</p>
      <p>폰과 이 컴퓨터가 같은 Wi-Fi에 있어야 합니다.</p>
    </div>}
  </>
  if (state.status === 'sending') return <div className="w-full space-y-2 py-10">
    <p role="status" className="text-sm font-semibold">폰으로 보내는 중…</p>
    <ProgressBar value={state.sent / state.total} label="보내기 진행률" />
    <p className="text-right text-xs tabular-nums text-slate-500">{megabytes(state.sent)} / {megabytes(state.total)}</p>
  </div>
  if (state.status === 'done') return <p role="status" className="flex flex-col items-center gap-3 py-10 text-sm font-semibold"><Icon name="circle-check" size={48} aria-hidden="true" className="text-emerald-600" />폰으로 보냈습니다.</p>
  return <p role="alert" className="py-6 text-sm break-keep text-rose-700">{PROBLEMS[state.problem]}</p>
}

export function PhoneSendModal({ path, onClose }: { path: string | null; onClose: () => void }) {
  const { state, restart } = usePhoneSend(path)
  const retryable = state.status === 'failed' && state.problem !== 'large'
  return <Modal isOpen={path !== null} onClose={onClose} title="폰으로 보내기" widthPx={360}
    footer={<div className="flex justify-between gap-2 border-t border-slate-200 px-5 py-4"><Button type="button" variant="secondary" appearance="outlined" onClick={onClose}>닫기</Button>{retryable && <Button type="button" onClick={restart}>다시 시도</Button>}</div>}>
    <div className="flex flex-col items-center gap-3 px-5 pb-5">
      {path !== null && <p className="w-full truncate text-xs text-slate-500">{outputPathParts(path).name}</p>}
      <SendState state={state} />
    </div>
  </Modal>
}
