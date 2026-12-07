import { dismissActionToast, isActionToastActive, showActionToast } from '@thewrong/ui'
import { useCallback, useRef } from 'react'
import { useReleaseEffect } from '@/hooks/useReleaseEffect'

interface Options {
  label: string
  onClose: () => void
  onCancelJob?: () => void
}

let activeToastOwner: symbol | null = null

export function warnCloseWhileRunning({ label, onClose, onCancelJob }: Options): symbol {
  const owner = Symbol(label)
  const done = (action: () => void) => () => { if (activeToastOwner === owner) activeToastOwner = null; action() }
  activeToastOwner = owner
  showActionToast({
    tone: 'warning',
    message: `${label}가 진행 중이에요. 창을 닫아도 작업은 계속되고, 편집기 위쪽에서 진행 상황을 볼 수 있어요.`,
    actions: [
      { label: '계속 보기', appearance: 'filled', variant: 'secondary', onClick: done(() => {}) },
      ...(onCancelJob ? [{ label: `${label} 취소하고 닫기`, appearance: 'filled' as const, variant: 'danger' as const, onClick: done(() => { onCancelJob(); onClose() }) }] : []),
      { label: '닫기', appearance: 'filled', onClick: done(onClose) }
    ]
  })
  return owner
}

export function dismissRunningCloseToast(owner: symbol | null): void {
  if (owner === null || activeToastOwner !== owner) return
  activeToastOwner = null
  if (isActionToastActive()) dismissActionToast()
}

export function useRunningCloseToast(active: boolean): (options: Options) => void {
  const owner = useRef<symbol | null>(null)
  useReleaseEffect(() => dismissRunningCloseToast(owner.current), [active])
  return useCallback((options: Options) => { owner.current = warnCloseWhileRunning(options) }, [])
}
