import { IconAction } from '@/features/songs/IconAction'
import { addNote, mergeNotes, nearbyMidi, noteIndexAt, removeNotes, splitNote } from './pitchLogic'
import type { PitchEditor } from './usePitchEditor'

const TOOLS = {
  add: { label: '음표 추가', icon: 'plus', description: '재생 위치에 0.3초 길이의 음을 더합니다.' },
  split: { label: '나누기', icon: 'split', description: '고른 음을 재생 위치에서 둘로 나눕니다.' },
  merge: { label: '합치기', icon: 'merge', description: '이웃한 음들을 하나로 합칩니다. 높이는 가장 긴 음을 따릅니다.' },
  remove: { label: '지우기', icon: 'trash', description: '고른 음을 지웁니다.', keyshortcuts: 'Delete Backspace' },
  restore: { label: '자동 음정으로 되돌리기', icon: 'automatic', description: '고친 음정 대신 자동으로 뽑은 음정을 씁니다.' }
} as const

interface Props { editor: PitchEditor; position: number; duration: number }

export function PitchTools({ editor, position, duration }: Props) {
  const { source: { notes, editable, edited }, picked } = editor
  const added = addNote(notes, position, nearbyMidi(notes, position), duration)
  const split = splitNote(notes, picked, position)
  const merged = mergeNotes(notes, picked)
  const tool = (kind: keyof typeof TOOLS, lock: string | null, onClick: () => void) => {
    const reason = editable ? lock : '저장하거나 작업하는 중에는 바꿀 수 없습니다.'
    return <IconAction {...TOOLS[kind]} disabled={reason !== null} reason={reason && `${TOOLS[kind].description} ${reason}`} onClick={onClick} />
  }
  return <>
    {tool('add', added ? null : noteIndexAt(notes, position) >= 0 ? '재생 위치에 이미 음이 있습니다.' : '재생 위치에 음이 들어갈 자리가 없습니다.', () => editor.apply(added))}
    {tool('split', split ? null : '재생 위치를 고른 음 안에 두어 주세요.', () => editor.apply(split))}
    {tool('merge', merged ? null : '이웃한 음을 둘 이상 골라 주세요.', () => editor.apply(merged))}
    {tool('remove', picked.size ? null : '먼저 음을 골라 주세요.', () => editor.apply(removeNotes(notes, picked)))}
    {tool('restore', edited ? null : '고친 음정이 없습니다.', editor.restore)}
  </>
}
