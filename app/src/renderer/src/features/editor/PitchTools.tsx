import type { FlattenStrength } from '@/lib/api'
import { IconAction } from '@/features/songs/IconAction'
import { addNote, mergeNotes, nearbyMidi, noteIndexAt, removeNotes, splitNote } from './pitchLogic'
import type { PitchEditor } from './usePitchEditor'
import type { PitchFlatten } from './usePitchFlatten'

const TOOLS = {
  add: { label: '음표 추가', icon: 'plus', description: '재생 위치에 0.3초 길이의 음을 더합니다.' },
  split: { label: '나누기', icon: 'split', description: '고른 음을 재생 위치에서 둘로 나눕니다.' },
  merge: { label: '합치기', icon: 'merge', description: '이웃한 음들을 하나로 합칩니다. 높이는 가장 긴 음을 따릅니다.' },
  remove: { label: '지우기', icon: 'trash', description: '고른 음을 지웁니다.', keyshortcuts: 'Delete Backspace' },
  flatten: { label: '평탄화', icon: 'flatten', description: '떨림과 미끄러짐을 고르게 폅니다. 고른 음에만, 고른 음이 없으면 곡 전체에 적용합니다.' },
  restore: { label: '자동 음정으로 되돌리기', icon: 'automatic', description: '고친 음정 대신 자동으로 뽑은 음정을 씁니다.' }
} as const

const STRENGTHS: readonly { strength: FlattenStrength; label: string; description: string }[] = [
  { strength: 'none', label: '없음', description: '부른 그대로 음절로만 나눕니다.' },
  { strength: 'light', label: '약하게', description: '짧은 꾸밈음을 남깁니다.' },
  { strength: 'normal', label: '보통', description: '만들 때 쓰는 세기입니다.' },
  { strength: 'strong', label: '강하게', description: '음절마다 음 하나로 폅니다.' }
]

interface Props { editor: PitchEditor; flatten: PitchFlatten; position: number; duration: number }

export function PitchTools({ editor, flatten, position, duration }: Props) {
  const { source: { notes, editable, edited }, picked } = editor
  const added = addNote(notes, position, nearbyMidi(notes, position), duration)
  const split = splitNote(notes, picked, position)
  const merged = mergeNotes(notes, picked)
  const locked = (kind: keyof typeof TOOLS, lock: string | null) => {
    const reason = editable ? lock : '저장하거나 작업하는 중에는 바꿀 수 없습니다.'
    return { disabled: reason !== null, reason: reason && `${TOOLS[kind].description} ${reason}` }
  }
  const tool = (kind: keyof typeof TOOLS, lock: string | null, onClick: () => void) => <IconAction {...TOOLS[kind]} {...locked(kind, lock)} onClick={onClick} />
  const strengths = STRENGTHS.map(({ strength, ...item }) => ({ ...item, onSelect: () => void flatten.run(strength) }))
  return <>
    {tool('add', added ? null : noteIndexAt(notes, position) >= 0 ? '재생 위치에 이미 음이 있습니다.' : '재생 위치에 음이 들어갈 자리가 없습니다.', () => editor.apply(added))}
    {tool('split', split ? null : '재생 위치를 고른 음 안에 두어 주세요.', () => editor.apply(split))}
    {tool('merge', merged ? null : '이웃한 음을 둘 이상 골라 주세요.', () => editor.apply(merged))}
    {tool('remove', picked.size ? null : '먼저 음을 골라 주세요.', () => editor.apply(removeNotes(notes, picked)))}
    <IconAction {...TOOLS.flatten} {...locked('flatten', flatten.lock)} menu={strengths} />
    {tool('restore', edited ? null : '고친 음정이 없습니다.', editor.restore)}
  </>
}
