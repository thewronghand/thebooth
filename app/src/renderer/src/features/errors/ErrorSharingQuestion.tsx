import { useRef } from 'react'
import { reportFailure } from '@shared/reportFailure'
import { dismissOwnedToast, isToastBusy, showOwnedToast, toastState } from '@/components/ownedToast'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useInterval } from '@/hooks/useInterval'
import { bridge } from '@/lib/bridge'
import { useErrorSharing } from './useErrorSharing'

export const SHARING_QUESTION = '예상하지 못한 오류가 생겼습니다. 개발자에게 오류 정보를 보낼까요? 앱과 OS 버전, CPU 종류, 실행 환경, 오류의 종류·위치·시각과 하던 작업만 Sentry로 보내고, 곡과 파일 이름은 보내지 않습니다. 앞으로 생기는 오류도 자동으로 보내며, 환경 설정에서 끌 수 있습니다.'
const TURN_CHECK_MS = 500

export function ErrorSharingQuestion() {
  const { asking } = useErrorSharing()
  const question = useRef<symbol | 'waiting' | 'closed'>('waiting')
  const answer = (on: boolean) => {
    question.current = 'closed'
    void bridge().setErrorSharing(on).catch((error: unknown) => reportFailure('[errors] 보내기 설정 저장 실패', error))
  }
  useApplyEffect(() => {
    if (asking) return
    if (typeof question.current === 'symbol') dismissOwnedToast(question.current)
    question.current = 'waiting'
  }, [asking])
  useInterval(() => {
    if (typeof question.current === 'symbol') {
      const state = toastState(question.current)
      if (state === 'shown') return
      question.current = state === 'closed' ? 'closed' : 'waiting'
    }
    if (question.current === 'closed' || isToastBusy()) return
    question.current = showOwnedToast({
      tone: 'info', message: SHARING_QUESTION, backdrop: false,
      actions: [
        { label: '보내지 않기', appearance: 'filled', variant: 'secondary', onClick: () => answer(false) },
        { label: '보내기', appearance: 'filled', variant: 'primary', onClick: () => answer(true) }
      ]
    })
  }, asking ? TURN_CHECK_MS : null)
  return null
}
