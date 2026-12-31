import { Button, Checkbox, SegmentedControl, Select, type SelectOption } from '@thewrong/ui'
import { InfoTip } from '@/components/InfoTip'
import { LockTip } from '@/components/LockTip'
import { hasAlignedLyrics, hasNotes } from '@/features/songs/songLogic'
import type { Song } from '@/lib/api'
import { SecondsInput } from './DraftInputs'
import { LayoutPicker, UprightLayoutPicker } from './LayoutPicker'
import { splitLayout } from './monitorSettings'
import { OutlineCheck } from './OutlineCheck'
import { outlineLock, subtitlesDrawOutlines, withOutline, type OutlineArea } from './outlines'
import { pickedViews } from './portraitSettings'
import type { InputDrafts } from './useInputDrafts'
import type { ScreenSettings } from './useScreenSettings'
import type { AreaPick } from './useAreaPick'
import type { PickedSlot } from './slotNames'
import { LAYOUT_NAMES, splitViews, visualizerOn, type VisualizerSlots } from './visualizer'
import { backgroundGroup, lyricsGroup } from './screenGroups'
import { ScreenThemePicker } from './ScreenThemePicker'
import { slotFiles, slotLayers, takesBackdrop } from './slotMedia'
import { VisualizerPicker } from './VisualizerPicker'

const RESOLUTION_OPTIONS: SelectOption[] = [{ value: '1280x720', label: '1280×720' }, { value: '1920x1080', label: '1920×1080' }]
const toneOptions = (split: boolean): SelectOption[] => [{ value: 'light', label: '라이트' }, { value: 'dark', label: '다크' }, { value: 'auto', label: '배경에 맞추기', disabled: split }]
const ORIENTATIONS = [{ value: 'landscape', label: '가로' }, { value: 'portrait', label: '세로' }] as const
const ORIENTATION_HINT = '세로는 폰을 세워서 부를 때의 화면입니다. MP4는 가로 화면으로 만듭니다.'
const NO_VISUALIZER = '비주얼라이저를 켜면 바꿀 수 있습니다.'
const SPLIT_NEEDS_PICTURE = '배경이 단색이면 고를 수 없습니다.'

export function screenPanel(song: Song, screen: ScreenSettings, inputs: InputDrafts, { busy, titlesPending, pick }: { busy: boolean; titlesPending: boolean; pick: AreaPick }) {
  const { edit, upright } = screen
  const draft = screen.shown
  const editPortrait = (patch: Partial<typeof screen.settings.portrait>) => edit({ portrait: { ...screen.settings.portrait, ...patch } })
  const pickUpright = (views: VisualizerSlots, slot: PickedSlot) => {
    const portrait = { ...screen.settings.portrait, ...pickedViews(screen.settings.portrait, views) }
    if (files[slot] && !takesBackdrop(views[slot])) void screen.changeSlotFile(slot, true, portrait)
    else edit({ portrait })
  }
  const chooseTone = (tone: string) => {
    if (upright) { if (tone === 'dark' || tone === 'light') editPortrait({ boxTone: tone }) }
    else if (tone === 'dark' || tone === 'light' || tone === 'auto') edit({ boxTone: tone })
  }
  const sourceless = !song.source
  const visualizerLock = sourceless || hasNotes(song) ? null : song.status.notes === 'ready' ? '이 곡에 음표가 없습니다.' : '먼저 만들기를 마쳐 주세요.'
  const layout = splitLayout(draft)
  const split = layout !== undefined
  const splitBoxLock = layout ? `「${LAYOUT_NAMES[layout]}」에서는 자막 박스를 쓰지 않습니다.` : null
  const files = slotFiles(layout, song.slot_media)
  const visualizer: VisualizerSlots = hasNotes(song) ? { square: draft.squareView ?? 'off', wide: draft.wideView ?? 'off', second: draft.secondView, third: draft.thirdView, fourth: draft.fourthView, fifth: draft.fifthView, sixth: draft.sixthView } : { square: 'off', wide: 'off' }
  const { covers } = slotLayers(files, visualizer)
  const drawn = { square: visualizer.square, wide: visualizer.wide, ...splitViews(layout, { second_view: visualizer.second, third_view: visualizer.third, fourth_view: visualizer.fourth, fifth_view: visualizer.fifth, sixth_view: visualizer.sixth }) }
  const boxLock = sourceless || split || draft.box || visualizerOn({ square: visualizer.square, wide: visualizer.wide }) ? null : '자막 박스나 비주얼라이저를 켜면 바꿀 수 있습니다.'
  const locked = sourceless || busy || screen.pending || titlesPending
  const { background, box, outlinesOff = [] } = draft
  const outlineReason = (area: OutlineArea) => {
    const lock = outlineLock(area, { layout, background, lyrics: hasAlignedLyrics(song), box, views: visualizer, files: covers })
    return lock && area !== 'background' && area !== 'lyrics' ? visualizerLock ?? lock : lock
  }
  const outline = (disabled: boolean) => (area: OutlineArea, name: string) => <OutlineCheck name={name} shown={!outlinesOff.includes(area)} lock={outlineReason(area)} disabled={disabled} onChange={(shown) => {
    const next = withOutline(outlinesOff, area, shown)
    if (upright) editPortrait({ outlinesOff: next })
    else edit({ outlinesOff: next })
  }} />
  const undoable = screen.undoable || screen.opacity.typing || inputs.screenDrafted
  const undoBlocked = screen.changingSlot ? '사진이나 영상을 바꾸는 중입니다' : screen.pending ? '배경 이미지를 바꾸는 중입니다' : busy ? '작업이 끝난 뒤 바꿀 수 있습니다' : titlesPending ? '제목을 저장하는 중입니다' : sourceless ? '먼저 음원을 넣어 주세요.' : undoable ? null : '되돌릴 화면 설정이 없습니다'
  return <fieldset disabled={sourceless} className="min-w-0 space-y-3 pt-3 text-sm">
    <div className="flex items-center gap-2"><SegmentedControl aria-label="화면 방향" className="min-w-0 flex-1" value={upright ? 'portrait' : 'landscape'} options={ORIENTATIONS} onValueChange={(value) => screen.setUpright(value === 'portrait')} /><InfoTip label="화면 방향 설명" description={ORIENTATION_HINT} /></div>
    {upright ? <UprightLayoutPicker value={screen.settings.portrait.layout} disabled={locked} onChange={(layout) => editPortrait({ layout })} /> : <LayoutPicker value={splitLayout(screen.settings)} disabled={locked} splitLock={!sourceless && draft.background === 'solid' ? SPLIT_NEEDS_PICTURE : null} onChange={screen.chooseLayout} />}
    <Select variant="box" size="small" label="해상도" labelOption="sustain" aria-label="미리보기 해상도" disabled={locked} value={draft.resolution} options={RESOLUTION_OPTIONS} onValueChange={(value) => { const resolution = value === '1920x1080' ? '1920x1080' : '1280x720'; edit({ resolution }) }} />
    <ScreenThemePicker theme={draft.screenTheme} dots={draft.screenDots} disabled={locked} dotsLock={sourceless || subtitlesDrawOutlines({ layout, background, lyrics: hasAlignedLyrics(song), box, views: visualizer, files: covers, off: outlinesOff }) || visualizerOn(drawn) ? null : visualizerLock ?? NO_VISUALIZER} onChange={edit}>
      <LockTip fill reason={boxLock}><Select variant="box" size="small" label="밝기" labelOption="sustain" aria-label="화면 밝기" disabled={Boolean(boxLock) || locked} value={split && draft.boxTone === 'auto' ? 'light' : draft.boxTone} options={toneOptions(split)} onValueChange={chooseTone} /></LockTip>
    </ScreenThemePicker>
    {backgroundGroup(song, screen, { locked, pick, outline: outline(locked), files })}
    {lyricsGroup(song, screen, inputs, { locked, pick, outline: outline(locked), split, splitBoxLock, boxLock })}
    <LockTip fill reason={visualizerLock}><VisualizerPicker label="비주얼라이저" slots={visualizer} sources={draft.sources} layout={layout} theme={draft.screenTheme} dots={draft.screenDots} disabled={locked || (!hasNotes(song) && layout !== 'strip' && !upright)} viewsLocked={!hasNotes(song)} pick={pick} media={upright ? { files, changing: screen.changingSlot, onAdd: (slot) => void screen.changeSlotFile(slot, false), onRemove: (slot) => void screen.changeSlotFile(slot, true) } : undefined} outline={outline(locked)} onChange={(views, slot) => upright ? pickUpright(views, slot) : edit({ squareView: views.square, wideView: views.wide, secondView: views.second, thirdView: views.third, fourthView: views.fourth, fifthView: views.fifth })} trackerColor={upright ? { colors: screen.settings.portrait.trackerColors, tone: screen.settings.portrait.boxTone, onChange: (trackerColors) => editPortrait({ trackerColors }) } : undefined} onSourcesChange={(sources) => upright ? editPortrait({ sources }) : edit({ sources })} /></LockTip>
    <label className="flex items-center gap-2"><Checkbox.Line size={20} aria-label="곡 정보 카드" disabled={locked} checked={Boolean(draft.titleCard)} onChange={(event) => edit({ titleCard: event.target.checked ? { seconds: 5 } : null })} />곡 정보 카드</label>
    <label className="flex items-center gap-2">카드 길이<SecondsInput label="곡 정보 카드 길이" editKey="title-card-seconds" onInputDraft={inputs.markDraft} onInvalid={inputs.markInvalid} value={draft.titleCard?.seconds ?? 5} min={2} max={15} disabled={!draft.titleCard || locked} onCommit={(seconds) => { edit({ titleCard: { seconds } }); return true }} /> 초</label>
    {screen.error && <p role="alert" className="text-rose-700">{screen.error}</p>}
    <div className="sticky -bottom-4 z-20 flex justify-end gap-2 border-t border-slate-200 bg-surface py-3">
      <LockTip reason={undoBlocked}><Button size="small" variant="secondary" appearance="outlined" disabled={undoBlocked !== null} onClick={screen.undo}>되돌리기</Button></LockTip>
    </div>
  </fieldset>
}
