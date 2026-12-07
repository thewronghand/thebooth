import type { Model } from '@/lib/api'

export function ModelDetailList({ model, className = '' }: { model: Model; className?: string }) {
  if (!model.details) return null
  return <dl className={`space-y-1 ${className}`}>
    <div><dt className="inline font-semibold">하는 일 · </dt><dd className="inline">{model.details.keeps}</dd></div>
    <div><dt className="inline font-semibold">어울리는 곡 · </dt><dd className="inline">{model.details.fits}</dd></div>
  </dl>
}
