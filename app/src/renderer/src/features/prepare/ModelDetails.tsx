import type { Model } from '@/lib/api'

/** 고를 때 보는 자세한 설명(남기고 빼는 것 / 어울리는 곡). 환경 설정은 펼친 채로 보인다. */
export function ModelDetailList({ model, className = '' }: { model: Model; className?: string }) {
  if (!model.details) return null
  return <dl className={`space-y-1 ${className}`}>
    <div><dt className="inline font-semibold">하는 일 · </dt><dd className="inline">{model.details.keeps}</dd></div>
    <div><dt className="inline font-semibold">어울리는 곡 · </dt><dd className="inline">{model.details.fits}</dd></div>
  </dl>
}
