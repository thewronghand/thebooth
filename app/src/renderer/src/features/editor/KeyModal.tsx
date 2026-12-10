import { Button, Modal, Select, type SelectOption } from '@thewrong/ui'
import { useRef, useState } from 'react'
import { Spinner } from '@/components/Spinner'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { IconAction } from '@/features/songs/IconAction'
import { genderFromValue, signedSemitones, totalSemitones } from '@/features/songs/songLogic'
import type { Variant } from '@/lib/api'
import { nextFrame } from '@/lib/scheduler'
import { keyName, keyProgress, playableKeys } from './keyLogic'
import type { useMixer } from './useMixer'

interface Props { mixer: ReturnType<typeof useMixer>['mixer']; isOpen: boolean; atEnd: boolean; onClose: () => void }

// 외부 제약: @thewrong/ui Select는 빈 값을 '선택 안 함'으로 다룬다.
const GENDER_OPTIONS: SelectOption[] = [
  { value: 'none', label: '전환 없음' }, { value: 'm2f', label: '남→여 (+5)' }, { value: 'f2m', label: '여→남 (-5)' }
]
const heading = 'text-sm font-semibold'

export function KeyModal({ mixer, isOpen, atEnd, onClose }: Props) {
  const [variant, setVariant] = useState<Variant>({ key: mixer.key, gender: mixer.gender })
  const keys = playableKeys(mixer)
  const total = totalSemitones(variant)
  const making = mixer.keyLoading !== null
  const previewing = mixer.preview !== 'idle'
  const locked = making || previewing
  const blocked = mixer.load !== 'ready' ? '믹서를 준비하는 중입니다.' : mixer.guideLoading ? '가이드를 불러오는 중입니다.' : null
  const outOfRange = Math.abs(total) > 12 ? '최종 키는 −12~+12반음이어야 합니다.' : null
  const made = keys.includes(total)
  const current = total === mixer.playKey && variant.key === mixer.key && variant.gender === mixer.gender
  const makeReason = blocked ?? outOfRange ?? (making ? '다른 키를 만드는 중입니다.' : previewing ? '미리듣기를 멈춘 뒤 쓸 수 있습니다.' : current ? '지금 재생하는 키입니다.' : null)
  const hearReason = blocked ?? outOfRange ?? (making ? '키를 만드는 중입니다.' : total === mixer.playKey ? '지금 재생하는 키입니다.' : mixer.reduction === null ? mixer.errors.peak ?? '내보내기 음량을 계산하는 중입니다.' : atEnd ? '곡 끝에서는 재생 위치를 옮긴 뒤 들을 수 있습니다.' : null)
  const playingKey = useRef<HTMLButtonElement>(null)
  // 외부 제약: 브라우저는 포커스를 가진 버튼이 disabled가 되면 다음 화면 갱신 때 포커스를 body로 옮긴다.
  useAbortableEffect((signal) => {
    if (isOpen && !locked) nextFrame(() => { if (document.activeElement?.matches('body, :disabled')) playingKey.current?.focus() }, signal)
  }, [isOpen, locked])
  return <Modal isOpen={isOpen} onClose={onClose} title="키 전환" widthPx={420}
    footer={<div className="flex justify-between gap-2 border-t border-slate-200 px-5 py-4">
      <Button type="button" size="small" variant="secondary" appearance="outlined" onClick={onClose}>닫기</Button>
      <div className="flex gap-2">
        {previewing ? <IconAction label="멈춤" icon="stop" pressed showLabel onClick={mixer.stopPreview} />
          : <IconAction label="미리듣기" icon="play" showLabel description="재생 위치부터 20초를 이 키로 들려줍니다." disabled={hearReason !== null} reason={hearReason} onClick={() => void mixer.hearKey(variant)} />}
        {making ? <IconAction label="취소" icon="close" filled showLabel onClick={mixer.cancelKey} />
          : <IconAction label={made ? '이 키로 전환' : '키 생성하기'} icon={made ? 'transpose' : 'plus'} primary showLabel disabled={makeReason !== null} reason={makeReason} onClick={() => mixer.makeKey(variant)} />}
      </div>
    </div>}>
    <div className="space-y-5 px-5 pb-5">
      <div className="space-y-2"><h3 className={heading}>만든 키</h3>
        <ul className="flex flex-wrap gap-2">{keys.map((value) => { const playing = value === mixer.playKey; return <li key={value}>
          <Button ref={playing ? playingKey : undefined} type="button" size="small" variant={playing ? 'primary' : 'secondary'} appearance={playing ? 'filled' : 'outlined'} aria-pressed={playing} aria-label={playing ? `${keyName(value)} 재생 중` : `${keyName(value)}로 전환`} disabled={locked || blocked !== null} onClick={() => { if (!playing) mixer.chooseReadyKey(value) }}>{keyName(value)}</Button>
        </li> })}</ul>
      </div>
      <div className="space-y-2"><h3 className={heading}>새 키</h3>
        <div className="flex items-center gap-2">
          <Button type="button" size="small" variant="secondary" appearance="outlined" aria-label="키 한 반음 낮추기" disabled={locked || variant.key <= -12} onClick={() => setVariant((value) => ({ ...value, key: value.key - 1 }))}>−</Button>
          <output aria-label="키 단계" className="w-8 text-center text-sm">{signedSemitones(variant.key)}</output>
          <Button type="button" size="small" variant="secondary" appearance="outlined" aria-label="키 한 반음 높이기" disabled={locked || variant.key >= 12} onClick={() => setVariant((value) => ({ ...value, key: value.key + 1 }))}>+</Button>
          <Select id="key-gender" aria-label="남녀 전환" variant="box" selectSize="small" containerProps={{ className: 'w-36' }} value={variant.gender ?? 'none'} disabled={locked} options={GENDER_OPTIONS} onChange={(value) => setVariant((old) => ({ ...old, gender: genderFromValue(value === 'none' ? '' : value) }))} />
          <span className="whitespace-nowrap text-sm text-slate-600">최종 {signedSemitones(total)}반음</span>
        </div>
        <div role="status" className="min-h-5 text-sm text-slate-600">
          {making && <span className="inline-flex items-center gap-2"><Spinner />{keyProgress(mixer.keyLoading ?? 0, keys)}</span>}
          {mixer.preview === 'loading' && <span className="inline-flex items-center gap-2"><Spinner />미리듣기를 만드는 중</span>}
          {!making && !previewing && outOfRange && <span>{outOfRange}</span>}
        </div>
        {(['key', 'preview'] as const).map((kind) => mixer.errors[kind] && <p key={kind} role="alert" className="text-sm text-rose-700">{mixer.errors[kind]}</p>)}
      </div>
    </div>
  </Modal>
}
