import { showActionToast } from '@thewrong/ui'

/** 동작을 막지 않는 짧은 안내 토스트(백드롭 없음, 잠시 뒤 닫힘). 경고 토스트와 같은 액션 토스트를 쓴다. */
export function showNotice(message: string, tone: 'info' | 'danger' = 'info'): void {
  showActionToast({ tone, message, actions: [{ label: '확인', appearance: 'filled', variant: 'secondary', onClick: () => {} }], duration: 5000, backdrop: false })
}
