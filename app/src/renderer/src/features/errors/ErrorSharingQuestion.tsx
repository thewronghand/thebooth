import { Button, Modal } from '@thewrong/ui'
import { useId, useState } from 'react'
import type { ErrorSharing } from '@shared/errorReport'
import { useInterval } from '@/hooks/useInterval'
import { bridge } from '@/lib/bridge'
import { useErrorSharing } from './useErrorSharing'

const TURN_CHECK_MS = 500
const BUSY = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-no-interrupt]'

type Question = NonNullable<ErrorSharing['asking']>

const TEXTS: Record<Question, { title: string; no: string; yes: string }> = {
  first: { title: '오류 정보를 보낼까요?', no: '보내지 않기', yes: '보내기' },
  renew: { title: '오류 정보에 그래픽카드 정보도 보낼까요?', no: '동의하지 않고 끄기', yes: '동의' }
}

function FirstBody() {
  return <>
    <p>예상하지 못한 오류가 생겼습니다. 개발자에게 보내면 고치는 데 도움이 됩니다.</p>
    <dl className="space-y-3 rounded-xl bg-slate-50 p-4">
      <div className="space-y-1"><dt className="font-semibold">보내는 것</dt><dd className="text-slate-600">앱과 OS 버전, CPU 종류, 실행 환경, 오류의 종류·위치·시각과 하던 작업</dd><dd className="text-slate-600">그래픽카드 오류가 나면 그래픽카드 모델명, 메모리 크기, 드라이버 버전, 오류 번호</dd></div>
      <div className="space-y-1"><dt className="font-semibold">보내지 않는 것</dt><dd className="text-slate-600">곡, 가사, 파일 이름과 경로</dd></div>
    </dl>
    <p className="text-slate-600">앞으로 생기는 오류도 Sentry로 보내며, 환경 설정에서 끌 수 있습니다.</p>
  </>
}

function RenewBody() {
  return <ul className="list-disc space-y-2 break-keep pl-5">
    <li>그래픽카드에서 어떤 오류가 발생했는지 모르면 고치기 어려워요</li>
    <li>앞으로 그래픽카드 오류가 나면 다음의 정보를 함께 보내요
      <ul className="mt-1 list-[circle] space-y-1 pl-5">
        <li>그래픽카드 모델명</li>
        <li>메모리 크기</li>
        <li>드라이버 버전</li>
        <li>오류 번호</li>
      </ul>
    </li>
    <li>동의하지 않으면 오류 정보 보내기가 꺼져요</li>
    <li>환경설정에서 다시 켤 수 있어요. 이 경우에는 추가 동의를 받지 않아요</li>
  </ul>
}

export function ErrorSharingQuestion() {
  const { asking } = useErrorSharing()
  const [phase, setPhase] = useState<'waiting' | 'open' | 'later'>('waiting')
  const [question, setQuestion] = useState<Question>('first')
  const [failed, setFailed] = useState(false)
  const bodyId = useId()
  useInterval(() => {
    if (!asking || document.querySelector(BUSY)) return
    setQuestion(asking)
    setPhase('open')
  }, asking && phase === 'waiting' ? TURN_CHECK_MS : null)
  const answer = (on: boolean) => {
    setFailed(false)
    void bridge().setErrorSharing(on).catch(() => setFailed(true))
  }
  const { title, no, yes } = TEXTS[question]
  return <Modal open={asking !== null && phase === 'open'} onClose={() => setPhase('later')} title={title} widthPx={480} describedBy={bodyId}
    footer={<div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4">
      <Button type="button" variant="secondary" appearance="outlined" onClick={() => answer(false)}>{no}</Button>
      <Button type="button" onClick={() => answer(true)}>{yes}</Button>
    </div>}>
    <div id={bodyId} className="space-y-4 px-5 pb-5 text-sm">
      {question === 'first' ? <FirstBody /> : <RenewBody />}
      {failed && <p role="alert" className="text-rose-700">설정을 저장하지 못했습니다. 다시 시도해 주세요.</p>}
    </div>
  </Modal>
}
