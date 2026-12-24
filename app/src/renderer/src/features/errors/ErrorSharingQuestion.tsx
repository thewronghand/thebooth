import { reportFailure } from '@shared/reportFailure'
import { showOwnedToast } from '@/components/ownedToast'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { bridge } from '@/lib/bridge'
import { useErrorSharing } from './useErrorSharing'

export const SHARING_QUESTION = '예상하지 못한 오류가 생겼습니다. 개발자에게 오류 정보를 보낼까요? 앱과 OS 버전, 실행 환경, 오류 종류와 코드 위치만 Sentry로 보내고, 곡과 파일 이름은 보내지 않습니다. 앞으로 생기는 오류도 자동으로 보내며, 환경 설정에서 끌 수 있습니다.'

function answer(on: boolean): void {
  void bridge().setErrorSharing(on).catch((error: unknown) => reportFailure('[errors] 보내기 설정 저장 실패', error))
}

export function ErrorSharingQuestion() {
  const { asking } = useErrorSharing()
  useApplyEffect(() => {
    if (!asking) return
    showOwnedToast({
      tone: 'info', message: SHARING_QUESTION, backdrop: false,
      actions: [
        { label: '보내지 않기', appearance: 'filled', variant: 'secondary', onClick: () => answer(false) },
        { label: '보내기', appearance: 'filled', variant: 'primary', onClick: () => answer(true) }
      ]
    })
  }, [asking])
  return null
}
