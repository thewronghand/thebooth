import { Button, Checkbox, Progress, SegmentedControl, Select, type SelectOption } from '@thewrong/ui'
import { InfoTip } from '@/components/InfoTip'
import { LockTip } from '@/components/LockTip'
import { Spinner } from '@/components/Spinner'
import { BoxOpacityInput } from '@/features/songs/BoxOpacityInput'
import { IconAction } from '@/features/songs/IconAction'
import { hasNotes } from '@/features/songs/songLogic'
import type { Song } from '@/lib/api'
import { SecondsInput } from './DraftInputs'
import { LayoutPicker, UprightLayoutPicker } from './LayoutPicker'
import { LyricScaleInput } from './LyricScaleInput'
import { splitLayout } from './monitorSettings'
import { uprightSettings } from './portraitSettings'
import type { InputDrafts } from './useInputDrafts'
import type { ScreenSettings } from './useScreenSettings'
import { hasFramedCells, LAYOUT_NAMES, splitViews, visualizerOn, type VisualizerSlots } from './visualizer'
import { ScreenThemePicker } from './ScreenThemePicker'
import { VisualizerPicker } from './VisualizerPicker'

const RESOLUTION_OPTIONS: SelectOption[] = [{ value: '1280x720', label: '1280×720' }, { value: '1920x1080', label: '1920×1080' }]
const toneOptions = (split: boolean): SelectOption[] => [{ value: 'light', label: '라이트' }, { value: 'dark', label: '다크' }, { value: 'auto', label: '배경에 맞추기', disabled: split }]
const ORIENTATIONS = [{ value: 'landscape', label: '가로' }, { value: 'portrait', label: '세로' }] as const
const ORIENTATION_HINT = '세로는 폰을 세워서 부를 때의 화면입니다. MP4는 가로 화면으로 만듭니다.'
const NO_VISUALIZER = '비주얼라이저를 켜면 바꿀 수 있습니다.'
const SPLIT_NEEDS_PICTURE = '배경이 단색이면 고를 수 없습니다.'

export function ScreenApplying() {
  return <div className="absolute -inset-y-4 -right-4 left-0 z-30 bg-surface/70 backdrop-blur-sm">
    <div role="status" className="sticky top-24 flex flex-col items-center gap-3 px-6 py-8 text-center text-sm text-slate-700">
      <Spinner />
      <span>화면 설정을 적용하는 중입니다.</span>
      <Progress size="small" className="w-full" aria-label="진행률" />
    </div>
  </div>
}

export function screenPanel(song: Song, screen: ScreenSettings, inputs: InputDrafts, { busy, titlesPending }: { busy: boolean; titlesPending: boolean }) {
  const { edit, upright } = screen
  const draft = upright ? uprightSettings(screen.draft) : screen.draft
  const editPortrait = (patch: Partial<typeof screen.draft.portrait>) => edit({ portrait: { ...screen.draft.portrait, ...patch } })
  const chooseTone = (tone: string) => {
    if (upright) { if (tone === 'dark' || tone === 'light') editPortrait({ boxTone: tone }) }
    else if (tone === 'dark' || tone === 'light' || tone === 'auto') edit({ boxTone: tone })
  }
  const sourceless = !song.source
  const visualizerLock = sourceless || hasNotes(song) ? null : song.status.notes === 'ready' ? '이 곡에 음표가 없습니다.' : '먼저 만들기를 마쳐 주세요.'
  const layout = splitLayout(draft)
  const split = layout !== undefined
  const splitText = split ? 'text-slate-400' : ''
  const splitBoxLock = layout ? `「${LAYOUT_NAMES[layout]}」에서는 자막 박스를 쓰지 않습니다.` : null
  const visualizer: VisualizerSlots = hasNotes(song) ? { square: draft.squareView ?? 'off', wide: draft.wideView ?? 'off', second: draft.secondView, third: draft.thirdView, fourth: draft.fourthView, fifth: draft.fifthView, sixth: draft.sixthView } : { square: 'off', wide: 'off' }
  const drawn = { square: visualizer.square, wide: visualizer.wide, ...splitViews(layout, { second_view: visualizer.second, third_view: visualizer.third, fourth_view: visualizer.fourth, fifth_view: visualizer.fifth, sixth_view: visualizer.sixth }) }
  const boxLock = sourceless || split || draft.box || visualizerOn({ square: visualizer.square, wide: visualizer.wide }) ? null : '자막 박스나 비주얼라이저를 켜면 바꿀 수 있습니다.'
  const locked = sourceless || busy || screen.pending || titlesPending
  const edited = screen.changed || screen.opacity.typing || inputs.screenDrafted
  const editBlocked = screen.pending ? '화면 설정을 저장하는 중입니다' : busy ? '작업이 끝난 뒤 바꿀 수 있습니다' : titlesPending ? '제목을 저장하는 중입니다' : sourceless ? '먼저 음원을 넣어 주세요.' : edited ? null : '바꾼 화면 설정이 없습니다'
  const backgroundOptions: SelectOption[] = [...(song.source?.video ? [{ value: 'source', label: '원본 영상' }] : []), ...(song.background ? [{ value: 'image', label: '배경 이미지' }] : []), { value: 'solid', label: '단색' }]
  return <fieldset disabled={sourceless} className="min-w-0 space-y-3 pt-3 text-sm">
    <div className="flex items-center gap-2"><SegmentedControl aria-label="화면 방향" className="min-w-0 flex-1" value={upright ? 'portrait' : 'landscape'} options={ORIENTATIONS} onValueChange={(value) => screen.setUpright(value === 'portrait')} /><InfoTip label="화면 방향 설명" description={ORIENTATION_HINT} /></div>
    {upright ? <UprightLayoutPicker disabled={locked} /> : <LayoutPicker value={splitLayout(screen.draft)} disabled={locked} splitLock={!sourceless && draft.background === 'solid' ? SPLIT_NEEDS_PICTURE : null} onChange={screen.chooseLayout} />}
    <Select variant="box" size="small" label="해상도" labelOption="sustain" aria-label="미리보기 해상도" disabled={locked} value={draft.resolution} options={RESOLUTION_OPTIONS} onValueChange={(value) => { const resolution = value === '1920x1080' ? '1920x1080' : '1280x720'; edit({ resolution }) }} />
    <Select variant="box" size="small" label="배경" labelOption="sustain" aria-label="미리보기 배경" disabled={locked} value={draft.background} options={backgroundOptions} onValueChange={(value) => { if (value === 'source' || value === 'image' || value === 'solid') edit({ background: value }) }} />
    {song.background && <p className="break-all">{song.background.original_name}</p>}
    <div className="flex gap-2"><Button size="small" variant="secondary" appearance="outlined" disabled={locked} onClick={() => void screen.changeBackground(false)}>{song.background ? '배경 이미지 바꾸기' : '배경 이미지 고르기'}</Button>{song.background && <IconAction label="배경 이미지 지우기" icon="trash" disabled={locked} onClick={() => void screen.changeBackground(true)} />}</div>
    <ScreenThemePicker theme={draft.screenTheme} dots={draft.screenDots} disabled={locked} dotsLock={sourceless || hasFramedCells(layout) || visualizerOn(drawn) ? null : visualizerLock ?? NO_VISUALIZER} onChange={edit}>
      <LockTip fill reason={boxLock}><Select variant="box" size="small" label="밝기" labelOption="sustain" aria-label="화면 밝기" disabled={Boolean(boxLock) || locked} value={split && draft.boxTone === 'auto' ? 'light' : draft.boxTone} options={toneOptions(split)} onValueChange={chooseTone} /></LockTip>
    </ScreenThemePicker>
    <LyricScaleInput value={draft.lyricScale ?? 100} disabled={locked} onChange={(lyricScale) => upright ? editPortrait({ lyricScale }) : edit({ lyricScale })} />
    <LockTip fill reason={splitBoxLock}><label className={`flex items-center gap-2 ${splitText}`}><Checkbox.Line size={20} disabled={split || locked} checked={draft.box && !split} onChange={(event) => edit({ box: event.target.checked })} />자막 박스</label></LockTip>
    <LockTip fill reason={visualizerLock}><VisualizerPicker label="비주얼라이저" slots={visualizer} sources={draft.sources} layout={layout} theme={draft.screenTheme} dots={draft.screenDots} disabled={!hasNotes(song) || locked} onChange={({ square, wide, second, third, fourth, fifth, sixth }) => upright ? editPortrait({ square, wide, second: second ?? 'off', third: third ?? 'off', fourth: fourth ?? 'off', fifth: fifth ?? 'off', sixth: sixth ?? 'off' }) : edit({ squareView: square, wideView: wide, secondView: second, thirdView: third, fourthView: fourth, fifthView: fifth })} onSourcesChange={(sources) => upright ? editPortrait({ sources }) : edit({ sources })} /></LockTip>
    <LockTip fill reason={splitBoxLock ?? boxLock}><label className={`flex items-center gap-2 ${splitText}`}>박스 불투명도<BoxOpacityInput value={screen.opacity.value} disabled={split || Boolean(boxLock) || locked} onDraft={screen.opacity.onDraft} onCommit={screen.opacity.onCommit} /> %</label></LockTip>
    <LockTip fill reason={song.has_ruby ? null : '이 곡 가사에 루비가 없습니다'}><label className="flex items-center gap-2"><Checkbox.Line size={20} aria-label="루비 표시" disabled={!song.has_ruby || locked} checked={Boolean(song.has_ruby && draft.ruby)} onChange={(event) => edit({ ruby: event.target.checked })} />루비 표시</label></LockTip>
    <label className="flex items-center gap-2"><Checkbox.Line size={20} aria-label="곡 정보 카드" disabled={locked} checked={Boolean(draft.titleCard)} onChange={(event) => edit({ titleCard: event.target.checked ? { seconds: 5 } : null })} />곡 정보 카드</label>
    <label className="flex items-center gap-2">카드 길이<SecondsInput label="곡 정보 카드 길이" editKey="title-card-seconds" onInputDraft={inputs.markDraft} onInvalid={inputs.markInvalid} value={draft.titleCard?.seconds ?? 5} min={2} max={15} disabled={!draft.titleCard || locked} onCommit={(seconds) => { edit({ titleCard: { seconds } }); return true }} /> 초</label>
    <label className="flex items-center gap-2"><Checkbox.Line size={20} aria-label="카운트다운" disabled={locked} checked={Boolean(draft.countdown)} onChange={(event) => edit({ countdown: event.target.checked ? { min_gap: 5 } : null })} />카운트다운</label>
    <label className="flex items-center gap-2">앞 공백<SecondsInput label="카운트다운 앞 공백" editKey="countdown-gap" onInputDraft={inputs.markDraft} onInvalid={inputs.markInvalid} value={draft.countdown?.min_gap ?? 5} min={3} max={60} disabled={!draft.countdown || locked} onCommit={(min_gap) => { edit({ countdown: { min_gap } }); return true }} /> 초 이상</label>
    {screen.error && <p role="alert" className="text-rose-700">{screen.error}</p>}
    <div className="sticky -bottom-4 z-20 flex justify-end gap-2 border-t border-slate-200 bg-surface py-3">
      <LockTip reason={editBlocked}><Button size="small" variant="secondary" appearance="outlined" disabled={editBlocked !== null} onClick={screen.revert}>되돌리기</Button></LockTip>
      <LockTip reason={editBlocked}><Button size="small" disabled={editBlocked !== null} onClick={screen.apply}>적용</Button></LockTip>
    </div>
  </fieldset>
}
