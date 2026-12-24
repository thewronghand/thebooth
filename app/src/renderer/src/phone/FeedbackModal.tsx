import { Button } from '@thewrong/ui'
import { useState } from 'react'
import { reportFailure } from '@shared/reportFailure'
import { PhoneModal } from './PhoneModal'
import { openFeedback } from './phoneErrors'
import { useBackButton } from './useBackButton'

interface Props { open: boolean; withErrors: boolean; onClose: () => void }

export function FeedbackModal({ open, withErrors, onClose }: Props) {
  const [failed, setFailed] = useState(false)
  function close(): void { setFailed(false); onClose() }
  function send(): void {
    openFeedback(withErrors).then(close, (reason: unknown) => {
      reportFailure('[feedback] 의견 보내기 폼을 열지 못했습니다.', reason)
      setFailed(true)
    })
  }
  useBackButton(open, close)

  return <PhoneModal isOpen={open} onClose={close} title="의견 보내기" describedBy="feedback-notice"
    footer={<div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4"><Button type="button" variant="secondary" appearance="outlined" onClick={close}>취소</Button><Button type="button" onClick={send}>폼 열기</Button></div>}>
    <div className="flex flex-col gap-3 px-5 pb-5 text-sm">
      <p id="feedback-notice" className="break-keep">브라우저에서 구글 폼을 엽니다. 폼을 열 때 앱·안드로이드·웹뷰 버전과 {withErrors ? '폰 기종, 오류 정보가' : '폰 기종이'} 구글로 전달되어 미리 채워집니다.</p>
      {failed && <p role="alert" className="text-rose-700">브라우저를 열지 못했습니다. 기본 브라우저를 확인한 뒤 다시 시도해 주세요.</p>}
    </div>
  </PhoneModal>
}
