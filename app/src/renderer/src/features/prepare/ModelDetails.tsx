import type { Model } from '@/lib/api'
import { formatSize } from './modelDisplay'

/** 모델 크기·속도 한 줄. 모델 받기 목록과 만들기 설정이 같이 쓴다. */
export function modelFacts(model: Model): string {
  return [formatSize(model.size), model.details?.speed && `속도 ${model.details.speed}`].filter(Boolean).join(' · ')
}

/** 고를 때 보는 자세한 설명(남기고 빼는 것 / 어울리는 곡). 화면을 어지럽히지 않게 접어 둔다. */
export function ModelDetails({ model }: { model: Model }) {
  if (!model.details) return null
  return <details className="mt-1 text-xs text-slate-600">
    <summary className="cursor-pointer select-none text-slate-500">자세히</summary>
    <dl className="mt-1 space-y-1">
      <div><dt className="inline font-semibold">하는 일 · </dt><dd className="inline">{model.details.keeps}</dd></div>
      <div><dt className="inline font-semibold">어울리는 곡 · </dt><dd className="inline">{model.details.fits}</dd></div>
    </dl>
  </details>
}
