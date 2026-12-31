import { Button, Checkbox, Select, type SelectOption } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { LockTip } from '@/components/LockTip'
import { Spinner } from '@/components/Spinner'
import { BoxOpacityInput } from '@/features/songs/BoxOpacityInput'
import { IconAction } from '@/features/songs/IconAction'
import type { Song } from '@/lib/api'
import { SecondsInput } from './DraftInputs'
import { LyricScaleInput } from './LyricScaleInput'
import type { OutlineArea } from './outlines'
import type { SlotFiles } from './slotMedia'
import { AddSlotFile, RemoveSlotFile } from './SlotFileActions'
import { PickSection } from './PickSection'
import { hasSecondPicture } from './uprightLayout'
import type { AreaPick } from './useAreaPick'
import type { InputDrafts } from './useInputDrafts'
import type { ScreenSettings } from './useScreenSettings'

export type Outline = (area: OutlineArea, name: string) => ReactNode

const GROUP_CLASS_NAME = 'min-w-0 space-y-3'
const TITLE_CLASS_NAME = 'mb-2 font-medium'

const SECOND_PICTURE = '둘째 그림'

function secondPicture(screen: ScreenSettings, files: SlotFiles, locked: boolean) {
  const file = files.closeup
  const change = (remove: boolean) => () => void screen.changeSlotFile('closeup', remove)
  return <fieldset className="min-w-0">
    <legend className="mb-1 text-xs text-slate-500">{SECOND_PICTURE}</legend>
    {file && <p className="mb-2 break-all">{file.original_name}</p>}
    <div className="flex items-center gap-2">
      <AddSlotFile place={SECOND_PICTURE} file={file} disabled={locked} onClick={change(false)} />
      <RemoveSlotFile place={SECOND_PICTURE} file={file} disabled={locked} onClick={change(true)} />
      {screen.changingSlot === 'closeup' && <span role="status" className="inline-flex"><Spinner /><span className="sr-only">사진이나 영상을 바꾸는 중</span></span>}
    </div>
  </fieldset>
}

export function backgroundGroup(song: Song, screen: ScreenSettings, { locked, pick, outline, files }: { locked: boolean; pick: AreaPick; outline: Outline; files: SlotFiles }) {
  const { edit, shown: draft } = screen
  const backgroundOptions: SelectOption[] = [...(song.source?.video ? [{ value: 'source', label: '원본 영상' }] : []), ...(song.background ? [{ value: 'image', label: '배경 이미지' }] : []), { value: 'solid', label: '단색' }]
  return <PickSection area="background" pick={pick}><fieldset className={GROUP_CLASS_NAME}>
    <legend className={TITLE_CLASS_NAME}>배경</legend>
    <Select variant="box" size="small" label="종류" labelOption="sustain" aria-label="미리보기 배경" disabled={locked} value={draft.background} options={backgroundOptions} onValueChange={(value) => { if (value === 'source' || value === 'image' || value === 'solid') edit({ background: value }) }} />
    {song.background && <p className="break-all">{song.background.original_name}</p>}
    <div className="flex gap-2"><Button size="small" variant="secondary" appearance="outlined" disabled={locked} onClick={() => void screen.changeBackground(false)}>{song.background ? '배경 이미지 바꾸기' : '배경 이미지 고르기'}</Button>{song.background && <IconAction label="배경 이미지 지우기" icon="trash" disabled={locked} onClick={() => void screen.changeBackground(true)} />}</div>
    {hasSecondPicture(draft.layout) && draft.background !== 'solid' && secondPicture(screen, files, locked)}
    {outline('background', '배경')}
  </fieldset></PickSection>
}

interface LyricsLocks { locked: boolean; pick: AreaPick; outline: Outline; split: boolean; splitBoxLock: string | null; boxLock: string | null }

export function lyricsGroup(song: Song, screen: ScreenSettings, inputs: InputDrafts, { locked, pick, outline, split, splitBoxLock, boxLock }: LyricsLocks) {
  const { edit, upright, shown: draft } = screen
  const splitText = split ? 'text-slate-400' : ''
  return <PickSection area="lyrics" pick={pick}><fieldset className={GROUP_CLASS_NAME}>
    <legend className={TITLE_CLASS_NAME}>가사</legend>
    <LyricScaleInput value={draft.lyricScale ?? 100} disabled={locked} onChange={(lyricScale) => upright ? edit({ portrait: { ...screen.settings.portrait, lyricScale } }) : edit({ lyricScale })} />
    <LockTip fill reason={splitBoxLock}><label className={`flex items-center gap-2 ${splitText}`}><Checkbox.Line size={20} disabled={split || locked} checked={draft.box && !split} onChange={(event) => edit({ box: event.target.checked })} />자막 박스</label></LockTip>
    <LockTip fill reason={splitBoxLock ?? boxLock}><label className={`flex items-center gap-2 ${splitText}`}>박스 불투명도<BoxOpacityInput value={screen.opacity.value} disabled={split || Boolean(boxLock) || locked} onDraft={screen.opacity.onDraft} onCommit={screen.opacity.onCommit} /> %</label></LockTip>
    {outline('lyrics', '가사')}
    <LockTip fill reason={song.has_ruby ? null : '이 곡 가사에 루비가 없습니다'}><label className="flex items-center gap-2"><Checkbox.Line size={20} aria-label="루비 표시" disabled={!song.has_ruby || locked} checked={Boolean(song.has_ruby && draft.ruby)} onChange={(event) => edit({ ruby: event.target.checked })} />루비 표시</label></LockTip>
    <label className="flex items-center gap-2"><Checkbox.Line size={20} aria-label="카운트다운" disabled={locked} checked={Boolean(draft.countdown)} onChange={(event) => edit({ countdown: event.target.checked ? { min_gap: 5 } : null })} />카운트다운</label>
    <label className="flex items-center gap-2">앞 공백<SecondsInput label="카운트다운 앞 공백" editKey="countdown-gap" onInputDraft={inputs.markDraft} onInvalid={inputs.markInvalid} value={draft.countdown?.min_gap ?? 5} min={3} max={60} disabled={!draft.countdown || locked} onCommit={(min_gap) => { edit({ countdown: { min_gap } }); return true }} /> 초 이상</label>
  </fieldset></PickSection>
}
