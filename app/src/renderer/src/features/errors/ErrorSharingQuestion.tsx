import { Button, Modal } from '@thewrong/ui'
import { useId, useState } from 'react'
import { useInterval } from '@/hooks/useInterval'
import { bridge } from '@/lib/bridge'
import { useErrorSharing } from './useErrorSharing'

const TURN_CHECK_MS = 500
const BUSY = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-no-interrupt]'

export function ErrorSharingQuestion() {
  const { asking } = useErrorSharing()
  const [phase, setPhase] = useState<'waiting' | 'open' | 'later'>('waiting')
  const [failed, setFailed] = useState(false)
  const bodyId = useId()
  useInterval(() => { if (!document.querySelector(BUSY)) setPhase('open') }, asking && phase === 'waiting' ? TURN_CHECK_MS : null)
  const answer = (on: boolean) => {
    setFailed(false)
    void bridge().setErrorSharing(on).catch(() => setFailed(true))
  }
  return <Modal isOpen={asking && phase === 'open'} onClose={() => setPhase('later')} title="오류 정보를 보낼까요?" widthPx={480} describedBy={bodyId}
    footer={<div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4">
      <Button type="button" variant="secondary" appearance="outlined" onClick={() => answer(false)}>보내지 않기</Button>
      <Button type="button" onClick={() => answer(true)}>보내기</Button>
    </div>}>
    <div id={bodyId} className="space-y-4 px-5 pb-5 text-sm">
      <p>예상하지 못한 오류가 생겼습니다. 개발자에게 보내면 고치는 데 도움이 됩니다.</p>
      <dl className="space-y-3 rounded-xl bg-slate-50 p-4">
        <div className="space-y-1"><dt className="font-semibold">보내는 것</dt><dd className="text-slate-600">앱과 OS 버전, CPU 종류, 실행 환경, 오류의 종류·위치·시각과 하던 작업</dd></div>
        <div className="space-y-1"><dt className="font-semibold">보내지 않는 것</dt><dd className="text-slate-600">곡, 가사, 파일 이름과 경로</dd></div>
      </dl>
      <p className="text-slate-600">앞으로 생기는 오류도 Sentry로 자동으로 보냅니다. 환경 설정에서 끌 수 있습니다.</p>
      {failed && <p role="alert" className="text-rose-700">설정을 저장하지 못했습니다. 다시 시도해 주세요.</p>}
    </div>
  </Modal>
}
