import { IconAction } from '@/features/songs/IconAction'
import type { SlotMedia } from '@/lib/api'

const VIDEO_LIMIT = '영상과 GIF는 앞에서부터 60초까지, 소리 없이 넣습니다.'

interface Props { place: string; file: SlotMedia | undefined; behind?: boolean; disabled: boolean }

const fileName = (behind: boolean): string => behind ? '배경 사진·영상' : '사진·영상'

export function AddSlotFile({ place, file, behind = false, disabled, onClick }: Props & { onClick: () => void }) {
  const label = `${fileName(behind)} ${file ? '바꾸기' : '넣기'}`
  return <IconAction label={label} ariaLabel={`${place} ${label}`} icon="plus" showLabel description={VIDEO_LIMIT} disabled={disabled} onClick={onClick} />
}

export function RemoveSlotFile({ place, file, behind = false, disabled, onClick }: Props & { onClick: () => void }) {
  const label = `${fileName(behind)} 빼기`
  return file ? <IconAction label={label} ariaLabel={`${place} ${label}`} icon="trash" disabled={disabled} onClick={onClick} /> : null
}
