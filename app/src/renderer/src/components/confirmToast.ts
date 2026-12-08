import { useCallback, useRef } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { dismissOwnedToast, showOwnedToast } from './ownedToast'

interface Options {
  message: string
  action: string
  onConfirm: () => void
}

export function useConfirmToast(releaseKey: unknown): (options: Options) => void {
  const owner = useRef<symbol | null>(null)
  useAbortableEffect((signal) => {
    signal.addEventListener('abort', () => dismissOwnedToast(owner.current))
  }, [releaseKey])
  return useCallback(({ message, action, onConfirm }: Options) => {
    owner.current = showOwnedToast({
      tone: 'warning',
      message,
      actions: [
        { label: '취소', appearance: 'filled', variant: 'secondary', onClick: () => {} },
        { label: action, appearance: 'filled', variant: 'danger', onClick: onConfirm }
      ]
    })
  }, [])
}
