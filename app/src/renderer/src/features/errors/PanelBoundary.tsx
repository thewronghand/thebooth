import { Button } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { ErrorBoundary } from './ErrorBoundary'
import { useCopyErrorInfo } from './useCopyErrorInfo'

interface FailureProps { message: string; onRetry: () => void; action?: ReactNode; className?: string }

export function PanelFailure({ message, onRetry, action, className = '' }: FailureProps) {
  const { label, copy } = useCopyErrorInfo()
  return <div role="alert" className={`flex flex-wrap items-center justify-center gap-3 p-4 text-sm ${className}`}>
    <p>{message}</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="small" variant="secondary" appearance="outlined" onClick={copy}>{label}</Button>
      {action}
      <Button type="button" size="small" onClick={onRetry}>다시 시도</Button>
    </div>
  </div>
}

export function PanelBoundary({ children, ...failure }: Omit<FailureProps, 'onRetry'> & { children: ReactNode }) {
  return <ErrorBoundary fallback={(retry) => <PanelFailure {...failure} onRetry={retry} />}>{children}</ErrorBoundary>
}
