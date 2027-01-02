import { Badge, Button, Select, type SelectOption } from '@thewrong/ui'
import { useState } from 'react'
import type { Gender, Variant } from '@/lib/api'
import { HEADING, type SetExport } from './exportSection'
import { IconAction } from './IconAction'
import { addVariant, genderFromValue, genderName, removeVariant, signedSemitones, totalSemitones, variantLabel } from './songLogic'

// 외부 제약: @thewrong/ui Select는 빈 값을 '선택 안 함'으로 다룬다.
const GENDER_OPTIONS: SelectOption[] = [
  { value: 'none', label: '전환 없음' }, { value: 'm2f', label: '남→여 (+5)' }, { value: 'f2m', label: '여→남 (-5)' }
]

function VariantTag({ variant, onRemove }: { variant: Variant; onRemove: () => void }) {
  const gender = genderName(variant.gender)
  return <Badge variant="weak" color="primary" className="gap-1">
    {gender && <Badge size="xsmall" variant="weak" color="neutral">{gender}</Badge>}
    {variant.key !== 0 && <Badge size="xsmall" variant="weak" color="neutral">{signedSemitones(variant.key)}</Badge>}
    {!gender && variant.key === 0 && '원키'}
    {gender && <Badge size="xsmall" variant="weak" color="primary" className="border-primary bg-transparent text-primary">총 {signedSemitones(totalSemitones(variant))}</Badge>}
    <IconAction label={`${variantLabel(variant)} 삭제`} icon="close" compact onClick={onRemove} />
  </Badge>
}

interface Props {
  variants: Variant[]
  setForm: SetExport
  onError: (message: string | null) => void
}

export function ExportKeys({ variants, setForm, onError }: Props) {
  const [key, setKey] = useState(0)
  const [gender, setGender] = useState<Gender>(null)
  function add(): void {
    const next = addVariant(variants, { key, gender })
    setForm((previous) => ({ ...previous, variants: next.variants }))
    onError(next.error)
  }
  function remove(variant: Variant): void {
    setForm((previous) => ({ ...previous, variants: removeVariant(previous.variants, variant) }))
  }
  return <div className="space-y-3">
    <h3 className={HEADING}>키 목록</h3>
    <div className="flex flex-wrap items-center gap-1.5">
      <Button type="button" size="small" variant="secondary" appearance="outlined" aria-label="키 한 반음 낮추기" disabled={key <= -12} onClick={() => setKey((value) => value - 1)}>-</Button>
      <output aria-label="키 단계" className="w-7 text-center">{signedSemitones(key)}</output>
      <Button type="button" size="small" variant="secondary" appearance="outlined" aria-label="키 한 반음 높이기" disabled={key >= 12} onClick={() => setKey((value) => value + 1)}>+</Button>
      <Select id="export-gender" aria-label="남녀 전환" variant="box" size="small" containerProps={{ className: 'w-32' }} value={gender ?? 'none'} options={GENDER_OPTIONS} onValueChange={(value) => setGender(genderFromValue(value === 'none' ? '' : value))} />
      <span className="whitespace-nowrap text-slate-600">최종 {signedSemitones(totalSemitones({ key, gender }))}반음</span>
      <span className="ml-auto"><IconAction label="키 추가" icon="plus" onClick={add} /></span>
    </div>
    <ul className="flex flex-wrap gap-2">{variants.map((variant) => <li key={`${variant.gender}:${variant.key}`}><VariantTag variant={variant} onRemove={() => remove(variant)} /></li>)}</ul>
  </div>
}
