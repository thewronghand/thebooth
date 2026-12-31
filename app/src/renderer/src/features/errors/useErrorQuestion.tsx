import type { ErrorSharing } from '@shared/errorReport'
import type { AppQuestion } from '@/features/questions/QuestionWindow'
import { bridge } from '@/lib/bridge'
import { FirstBody, RenewBody } from './ErrorSharingBody'
import { useErrorSharing } from './useErrorSharing'

const QUESTIONS: Record<NonNullable<ErrorSharing['asking']>, AppQuestion> = {
  first: {
    id: 'error-sharing', atLaunch: false,
    title: '오류 정보를 보낼까요?', no: '보내지 않기', yes: '보내기', body: <FirstBody />,
    answer: (on) => bridge().setErrorSharing(on)
  },
  renew: {
    id: 'error-sharing', atLaunch: true,
    title: '오류 정보에 그래픽카드 정보도 보낼까요?', no: '동의하지 않고 끄기', yes: '동의', body: <RenewBody />,
    answer: (on) => bridge().setErrorSharing(on)
  }
}

export function useErrorQuestion(): AppQuestion | null {
  const { asking } = useErrorSharing()
  return asking && QUESTIONS[asking]
}
