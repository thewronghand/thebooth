import { recordingDesk } from '@/features/practice/recording/recordingDesk'
import type { Song } from '@/lib/api'
import { formatTime } from './timeFormat'
import type { InputDrafts } from './useInputDrafts'
import type { LyricsDraft } from './useLyricsDraft'
import type { ScreenSettings } from './useScreenSettings'
import type { SettingWrites } from './useSettingWrites'
import type { SongEdits } from './useSongEdits'
import type { SongTitle } from './useSongTitle'

export interface EditorWork {
  song: Song
  edits: SongEdits
  screen: ScreenSettings
  titles: SongTitle
  lyrics: LyricsDraft
  inputs: InputDrafts
  writes: SettingWrites
}

export async function settleForChain({ inputs, writes }: EditorWork): Promise<string | null> {
  const notes: string[] = []
  if (!await writes.settle()) notes.push('제목·가수·화면 설정 수정을 저장하지 못했어요.')
  if (inputs.invalid()) notes.push('잘못 입력했거나 반영하지 못한 시각·초 값이 있어요.')
  return notes.length > 0 ? notes.join(' ') : null
}

export async function flushForProjectSave({ edits, screen, lyrics, writes }: EditorWork): Promise<string | null> {
  const notes: string[] = []
  if (!await writes.settle()) notes.push('저장하지 못한 제목·가수·화면 설정 수정은 프로젝트 파일에 들어가지 않았어요.')
  if (edits.unsaved() && !await edits.save()) {
    const { timing, notes: pitch } = edits.history.now.current
    const what = [Object.keys(timing).length > 0 && '타이밍', pitch !== undefined && '음정'].filter(Boolean).join('·')
    notes.push(`반영하지 못한 ${what} 수정은 프로젝트 파일에 들어가지 않았어요.`)
  }
  if (lyrics.isOpen && lyrics.dirty) notes.push('저장하지 않은 가사 편집은 프로젝트 파일에 들어가지 않았어요.')
  if (screen.unapplied()) notes.push('적용하지 않은 화면 설정은 프로젝트 파일에 들어가지 않았어요.')
  return notes.length > 0 ? notes.join(' ') : null
}

export function unsavedNow({ song, edits, screen, titles, lyrics, inputs }: EditorWork): boolean {
  const { range } = edits
  const typing = inputs.differs({
    'block-start': range ? formatTime(range[0]) : undefined,
    'block-end': range ? formatTime(range[1]) : undefined,
    ...screen.inputValues()
  }) || titles.typingNow() || screen.opacityTypingNow()
  return edits.unsaved() || lyrics.unsavedNow() || typing || screen.unapplied() || recordingDesk.unsaved(song.id)
}
