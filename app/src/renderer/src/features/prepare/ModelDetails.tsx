import type { Model } from '@/lib/api'
import { formatSize } from './modelDisplay'

/** 모델 크기·속도 한 줄. 만들기 설정이 쓴다(환경 설정 모델 목록은 속도를 보이지 않는다). */
export function modelFacts(model: Model): string {
  return [formatSize(model.size), model.details?.speed && `속도 ${model.details.speed}`].filter(Boolean).join(' · ')
}

/** 고를 때 보는 자세한 설명(남기고 빼는 것 / 어울리는 곡). 환경 설정은 펼친 채로 보인다. */
export function ModelDetailList({ model, className = '' }: { model: Model; className?: string }) {
  if (!model.details) return null
  return <dl className={`space-y-1 ${className}`}>
    <div><dt className="inline font-semibold">하는 일 · </dt><dd className="inline">{model.details.keeps}</dd></div>
    <div><dt className="inline font-semibold">어울리는 곡 · </dt><dd className="inline">{model.details.fits}</dd></div>
  </dl>
}

/** 만들기 설정에서 쓰는 접힌 설명. 화면을 어지럽히지 않게 접어 둔다. */
export function ModelDetails({ model }: { model: Model }) {
  if (!model.details) return null
  return <details className="mt-1 text-xs text-slate-600">
    <summary className="cursor-pointer select-none text-slate-500">자세히</summary>
    <ModelDetailList model={model} className="mt-1" />
  </details>
}
