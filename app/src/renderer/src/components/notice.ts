import { showActionToast } from '@thewrong/ui'

export function showNotice(message: string, tone: 'info' | 'danger' = 'info'): void {
  showActionToast({ tone, message, actions: [{ label: '확인', appearance: 'filled', variant: 'secondary', onClick: () => {} }], duration: 5000, backdrop: false })
}
