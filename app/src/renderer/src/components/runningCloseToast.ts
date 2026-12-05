import { dismissActionToast, isActionToastActive, showActionToast } from '@thewrong/ui'
import { useCallback, useEffect, useRef } from 'react'

interface Options {
  /** 진행 중인 작업 이름(예: '만들기', '내보내기'). */
  label: string
  /** 창만 닫는다. 작업은 계속된다. */
  onClose: () => void
  /** 작업을 취소하고 닫는다. 없으면 취소 버튼을 보이지 않는다. */
  onCancelJob?: () => void
}

// 지금 떠 있는 경고 토스트의 주인. 다른 호출부의 토스트를 닫지 않게 구분한다.
let current: symbol | null = null

/**
 * 진행 중인 작업 창을 닫으려 할 때 한 번 경고한다. 닫아도 작업은 계속되며 편집기 머리글에서 진행 상황을 볼 수 있다.
 * '계속 보기'를 고르거나 바깥을 누르면 창을 그대로 둔다. 돌려준 값으로 이 토스트만 닫을 수 있다.
 */
export function warnCloseWhileRunning({ label, onClose, onCancelJob }: Options): symbol {
  const owner = Symbol(label)
  const done = (action: () => void) => () => { if (current === owner) current = null; action() }
  current = owner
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

/** owner가 띄운 경고 토스트가 아직 떠 있으면 닫는다. */
export function dismissRunningCloseToast(owner: symbol | null): void {
  if (owner === null || current !== owner) return
  current = null
  if (isActionToastActive()) dismissActionToast()
}

/**
 * 작업이 끝나거나(active가 false가 되거나) 화면이 사라지면 그 화면이 띄운 경고 토스트를 닫는다.
 * 끝난 작업의 취소·닫기 콜백이 나중에 불리지 않게 한다.
 */
export function useRunningCloseToast(active: boolean): (options: Options) => void {
  const owner = useRef<symbol | null>(null)
  useEffect(() => { if (!active) dismissRunningCloseToast(owner.current) }, [active])
  useEffect(() => {
    const ref = owner
    return () => dismissRunningCloseToast(ref.current)
  }, [])
  return useCallback((options: Options) => { owner.current = warnCloseWhileRunning(options) }, [])
}
