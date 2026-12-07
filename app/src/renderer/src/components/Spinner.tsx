export function Spinner({ className = '' }: { className?: string }) {
  return <span aria-hidden="true" data-spinner className={`inline-block size-3 shrink-0 animate-spin rounded-full border-2 border-slate-300 border-t-[var(--color-primary)] ${className}`} />
}
