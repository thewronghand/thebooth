import { showActionToast } from '@thewrong/ui'

interface Options {
  /** 진행 중인 작업 이름(예: '만들기', '내보내기'). */
  label: string
  /** 창만 닫는다. 작업은 계속된다. */
  onClose: () => void
  /** 작업을 취소하고 닫는다. 없으면 취소 버튼을 보이지 않는다. */
  onCancelJob?: () => void
}

/**
 * 진행 중인 작업 창을 닫으려 할 때 한 번 경고한다. 닫아도 작업은 계속되며 편집기 머리글에서 진행 상황을 볼 수 있다.
 * '계속 보기'를 고르거나 바깥을 누르면 창을 그대로 둔다.
 */
export function warnCloseWhileRunning({ label, onClose, onCancelJob }: Options): void {
  showActionToast({
    tone: 'warning',
    message: `${label}가 진행 중이에요. 창을 닫아도 작업은 계속되고, 편집기 위쪽에서 진행 상황을 볼 수 있어요.`,
    actions: [
      { label: '계속 보기', appearance: 'filled', variant: 'secondary', onClick: () => {} },
      ...(onCancelJob ? [{ label: `${label} 취소하고 닫기`, appearance: 'filled' as const, variant: 'danger' as const, onClick: () => { onCancelJob(); onClose() } }] : []),
      { label: '닫기', appearance: 'filled', onClick: onClose }
    ]
  })
}
