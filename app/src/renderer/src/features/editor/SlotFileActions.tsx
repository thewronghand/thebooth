import { IconAction } from '@/features/songs/IconAction'
import type { SlotMedia } from '@/lib/api'

const VIDEO_LIMIT = '영상은 앞에서부터 60초까지, 소리 없이 넣습니다.'

interface Props { place: string; file: SlotMedia | undefined; disabled: boolean }

export function AddSlotFile({ place, file, disabled, onClick }: Props & { onClick: () => void }) {
  const label = `사진·영상 ${file ? '바꾸기' : '넣기'}`
  return <IconAction label={label} ariaLabel={`${place} ${label}`} icon="plus" showLabel description={VIDEO_LIMIT} disabled={disabled} onClick={onClick} />
}

export function RemoveSlotFile({ place, file, disabled, onClick }: Props & { onClick: () => void }) {
  return file ? <IconAction label="사진·영상 빼기" ariaLabel={`${place} 사진·영상 빼기`} icon="trash" disabled={disabled} onClick={onClick} /> : null
}
