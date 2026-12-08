import { useCallback, useRef } from 'react'
import { useReleaseEffect } from '@/hooks/useReleaseEffect'
import { dismissOwnedToast, showOwnedToast } from './ownedToast'

interface Options {
  label: string
  onClose: () => void
  onCancelJob?: () => void
}

export function warnCloseWhileRunning({ label, onClose, onCancelJob }: Options): symbol {
  return showOwnedToast({
    tone: 'warning',
    message: `${label}가 진행 중이에요. 창을 닫아도 작업은 계속되고, 편집기 위쪽에서 진행 상황을 볼 수 있어요.`,
    actions: [
      { label: '닫기', appearance: 'filled', onClick: onClose },
      ...(onCancelJob ? [{ label: '버리기', ariaLabel: `버리기(${label} 취소하고 닫기)`, appearance: 'filled' as const, variant: 'danger' as const, onClick: () => { onCancelJob(); onClose() } }] : []),
      { label: '계속 보기', appearance: 'filled', variant: 'secondary', onClick: () => {} }
    ]
  })
}

export function useRunningCloseToast(active: boolean): (options: Options) => void {
  const owner = useRef<symbol | null>(null)
  useReleaseEffect(() => dismissOwnedToast(owner.current), [active])
  return useCallback((options: Options) => { owner.current = warnCloseWhileRunning(options) }, [])
}
