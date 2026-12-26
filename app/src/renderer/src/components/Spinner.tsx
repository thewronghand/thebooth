import { Spinner as LibrarySpinner } from '@thewrong/ui'

export function Spinner({ className = '' }: { className?: string }) {
  return <span aria-hidden="true" data-spinner className={`inline-flex shrink-0 ${className}`}><LibrarySpinner size="small" /></span>
}
