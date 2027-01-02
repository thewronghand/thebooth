import { Button } from '@thewrong/ui'
import { useCallback, useRef, useState } from 'react'
import { useConfirmToast } from '@/components/confirmToast'
import { useConfirm } from '@/components/useConfirm'
import { PanelBoundary } from '@/features/errors/PanelBoundary'
import { AlignWaitLine } from '@/features/onboarding/AlignWaitLine'
import { ModeSwitch } from '@/features/practice/ModeSwitch'
import { PracticeScreen, type PracticePlayback } from '@/features/practice/PracticeScreen'
import { recordingDesk } from '@/features/practice/recording/recordingDesk'
import { isFirstMake, isMaking } from '@/features/songs/songLogic'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { blockPanel } from './blockPanel'
import { editorHeader } from './editorHeader'
import { editorInspector, lyricsPanel } from './editorInspector'
import { useHistoryKeys } from './editorKeys'
import type { EditorProps } from './editorProps'
import type { LeaveGuardRegistration } from './leaveGuards'
import { lyricsModal } from './lyricsModal'
import { Mixer } from './Mixer'
import { Monitor, MonitorPlaceholder } from './Monitor'
import { INSPECTOR_MIN } from './panelLayout'
import { PanelSeparator } from './PanelSeparator'
import { playbackControls } from './playbackControls'
import { usePlaybackKeys, type PlaybackHandlers } from './playbackKeys'
import { playbackLock } from './playbackLock'
import { screenPanel } from './screenPanel'
import { splitLayout } from './monitorSettings'
import { SubtitleFontCache } from './subtitleRenderer'
import { draftUpdates } from './timelineLogic'
import { timelinePanel } from './timelinePanel'
import { flushForProjectSave, settleForChain, unsavedNow, type EditorWork } from './unsavedWork'
import { useAlignStart } from './useAlignStart'
import { useAreaPick, type PickedArea } from './useAreaPick'
import { useAutoProxy } from './useAutoProxy'
import { useEditorDialogs } from './useEditorDialogs'
import { useEditorLayout, useMonitorFit } from './useEditorLayout'
import { useEditorLinks } from './useEditorLinks'
import { useEditorMode } from './useEditorMode'
import { useInputDrafts } from './useInputDrafts'
import { useDrawerKeys, useInspector } from './useInspector'
import { useLyricsDraft } from './useLyricsDraft'
import { useMixer } from './useMixer'
import { useScreenSettings } from './useScreenSettings'
import { useSettingWrites } from './useSettingWrites'
import { useSongEdits, useTimingLoad } from './useSongEdits'
import { useSongTitle } from './useSongTitle'
import { useSongWaveform, useWaveformLoad } from './useSongWaveform'

export function EditorScreen(props: EditorProps) {
  const { api, song, visible, busy, makeOpen = false, exportOpen = false, initialIndex, reloadKey, helpOpen = false, onBack, onSaved, onChanged, onStartProxy, onOpenMake, onOpenExport, focusLyricsToken, registerTasteBridge, registerLeaveGuard, alignWait } = props
  const registrationRef = useRef<LeaveGuardRegistration | null>(null)
  const notifyUnsaved = useCallback(() => registrationRef.current?.changed(), [])
  const edits = useSongEdits(api, song, { busy, visible, reloadKey, initialIndex, notifyUnsaved, onChanged })
  const wave = useSongWaveform(api, song)
  const writes = useSettingWrites()
  const inputs = useInputDrafts(notifyUnsaved)
  const titles = useSongTitle(api, song, { writes, notifyUnsaved, onSaved })
  const screen = useScreenSettings(api, song, { busy, writes, notifyUnsaved, onSaved })
  const lyrics = useLyricsDraft(song, notifyUnsaved)
  const work: EditorWork = { song, edits, screen, titles, lyrics, inputs, writes }
  const [fontCache] = useState(() => new SubtitleFontCache())
  const [keyOpen, setKeyOpen] = useState(false)
  const [position, setPosition] = useState(0)
  const [sourceDuration, setSourceDuration] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [repeating, setRepeating] = useState(false)
  const [reveal, setReveal] = useState(0)
  const { confirm, cancel: cancelConfirmation, dialog } = useConfirm()
  const confirmReset = useConfirmToast(visible ? edits.edits : null)
  const layout = useEditorLayout()
  const { drawerMode, monitorFits, shortHeight, inspector: inspectorSize, headerRef, controlsRef, mixerRef } = layout
  const inspector = useInspector(drawerMode, focusLyricsToken)
  const sourceless = !song.source
  const makeLabel = isFirstMake(song) ? '만들기' : '다시 만들기'
  const duration = wave.active?.duration ?? sourceDuration
  const { clock: mixerClock, mixer } = useMixer({ api, song, visible, position, duration, setPosition, playing, setPlaying, repeating, setRepeating, block: edits.block, onSaved })
  const mode = useEditorMode(song, { confirm, pause: () => mixer.pause(), setRepeating })
  const { practicing, editorRootRef, practiceRootRef, practicePauseRef } = mode
  const mixerLock = playbackLock(mixer)
  const playLock = mixerLock && sourceless ? '먼저 음원을 넣어 주세요.' : mixerLock

  useAbortableEffect((signal) => {
    signal.addEventListener('abort', () => cancelConfirmation())
  }, [api, song.id, song.has_lyrics, song.lyrics_revision, song.status.alignment, busy, visible, edits.edits, edits.rows, edits.selected, lyrics.isOpen, lyrics.dirty, cancelConfirmation])
  const proxy = useAutoProxy(song, { visible, busy, makeOpen, ffmpeg: props.ffmpeg, onStartProxy })
  useWaveformLoad(api, song, wave, edits.report)
  useTimingLoad(api, song, busy, edits)
  useMonitorFit(layout, wave.waveform)

  const dialogs = useEditorDialogs(work, { visible, busy, onBack, onOpenMake, onOpenExport, confirm, confirmReset, makeLabel, guideSaving: mixer.guideSaving, leavesElsewhere: registerLeaveGuard !== undefined, pause: () => mixer.pause() })
  function choose(index: number, openInspector = true): void { edits.select(index, openInspector); inspector.show('block', openInspector) }
  const seeking = {
    playable: mixerLock === null,
    duration,
    beginSeek: () => mixer.beginScrub(),
    moveSeek: (time: number) => { mixer.scrubTo(time); setReveal((value) => value + 1) },
    endSeek: (time: number) => { void mixer.endScrub(time); if (practicing) mixer.pause(); setReveal((value) => value + 1) }
  }
  const playback: PlaybackHandlers = {
    ...seeking,
    now: () => mixerClock.current.currentTime,
    toggle: () => { if (playing) { setRepeating(false); mixer.pause() } else void mixer.playAll() }
  }
  const modalOpen = lyrics.isOpen || keyOpen || makeOpen || exportOpen || helpOpen
  useAlignStart(work, { alignWait, visible, busy, occupied: modalOpen || practicing || mixer.guideSaving })
  const panelShown = visible && !practicing && !modalOpen && inspector.tab === 'screen' && (!drawerMode || inspector.drawer)
  const areaPick = useAreaPick(splitLayout(screen.shown), panelShown)
  const latest = useLatestRef({
    modalOpen, playback, position, duration, playing,
    asking: dialogs.asking,
    step: edits.step,
    pauseMixer: () => mixer.pause(),
    pausePractice: mode.pausePractice,
    blocked: dialogs.leaveBlocked,
    ask: dialogs.confirmLeave,
    discardRecording: () => recordingDesk.discard(song.id),
    flush: () => flushForProjectSave(work),
    settle: () => settleForChain(work),
    unsaved: () => unsavedNow(work),
    busy: () => edits.saving() || dialogs.asking() || writes.pending() || inputs.invalid() || titles.stuck
  })
  useEditorLinks(latest, { registerLeaveGuard, registerTasteBridge, registrationRef, notifyUnsaved, hasLyrics: song.has_lyrics })
  useDrawerKeys(inspector, practicing, latest)
  const keysEnabled = visible && !practicing && !modalOpen
  useHistoryKeys(keysEnabled, latest, inspector.drawerRef)
  usePlaybackKeys(keysEnabled, latest)

  const openLyrics = () => void dialogs.openLyrics()
  const inspectorPanel = editorInspector(inspector, {
    block: () => blockPanel(edits, inputs, wave, { duration, onChoose: choose }),
    lyrics: () => lyricsPanel(props, { needsAttention: edits.needsAttention, onChoose: choose, onOpenLyrics: openLyrics }),
    screen: () => screenPanel(song, screen, inputs, { busy, titlesPending: titles.pending, pick: areaPick })
  }, { width: inspectorSize.width })
  const pickArea = (area: PickedArea) => { inspector.show('screen'); areaPick.choose(area) }
  const monitor = (shown: PracticePlayback, fill = false) => <PanelBoundary message="미리보기를 표시하지 못했습니다."><Monitor api={api} song={song} settings={fill ? screen.settings : screen.shown} draft={draftUpdates(edits.drafts)} {...shown} reloadKey={JSON.stringify([reloadKey, song.guide_playback_revision ?? null])} backgroundRevision={screen.backgroundRevision} fontCache={fontCache} fill={fill} onPick={fill ? undefined : pickArea} proxyFailed={proxy.failed} proxyWaiting={props.ffmpeg?.waiting} onRetryProxy={proxy.retry} /></PanelBoundary>
  const jobProgress = alignWait?.held ? <>{props.jobProgress}<AlignWaitLine phase={alignWait.phase} unsaved={edits.dirty} onResume={alignWait.resume} /></> : props.jobProgress
  const modeSwitch = <ModeSwitch mode={practicing ? 'practice' : 'edit'} lock={mode.lock} onChange={(next) => void mode.change(next)} />
  return <>{dialog}{visible && practicing && <PanelBoundary message="연습 화면을 표시하지 못했습니다." className="stage fixed inset-0 top-(--titlebar-height) bottom-(--dock-height) z-40 bg-brand-950 text-white" action={<Button type="button" size="small" variant="secondary" appearance="outlined" onClick={() => void mode.change('edit')}>편집으로 돌아가기</Button>}><PracticeScreen api={api} song={song} lines={edits.lines} keysEnabled={!modalOpen} modeSwitch={modeSwitch} rootRef={practiceRootRef} pauseRef={practicePauseRef} onBack={() => void dialogs.back()} renderMonitor={(shown) => monitor(shown, true)} /></PanelBoundary>}<div ref={editorRootRef} tabIndex={-1} role="region" aria-label="편집" hidden={!visible || practicing} className="fixed inset-0 top-(--titlebar-height) bottom-(--dock-height) z-40 flex min-h-0 flex-col bg-slate-100 text-slate-900 outline-none">
    {editorHeader({ ...props, jobProgress }, work, dialogs, inspector, { headerRef, modeSwitch: !practicing && modeSwitch, makeLabel, guideSaving: mixer.guideSaving, onChoose: choose })}
    <div className={`relative flex min-h-0 ${monitorFits ? 'flex-1' : 'shrink-0'}`}>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {monitorFits && <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-2">
          {song.status.separation !== 'ready' ? <MonitorPlaceholder busy={isMaking(song)} /> : visible && !practicing && monitor({ semitones: mixer.playKey, audio: mixerClock, playing, position })}
        </div>}
        {playbackControls({ controlsRef, playback: seeking, position, playing, repeating, hasBlock: edits.block !== undefined, playLock, onPlay: () => void mixer.playAll(), onRepeat: () => void mixer.repeat() })}
        <div ref={mixerRef}><PanelBoundary message="믹서를 표시하지 못했습니다." onCrash={() => setKeyOpen(false)}><Mixer mixer={mixer} song={song} compact={shortHeight} position={position} duration={duration} keyOpen={keyOpen && visible} onKeyOpenChange={setKeyOpen} /></PanelBoundary></div>
        <audio src={sourceless ? undefined : api.audioUrl(song.id, 'mix')} preload="metadata" onLoadedMetadata={(event) => setSourceDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)} />
      </div>
      {!drawerMode && <PanelSeparator orientation="vertical" label="인스펙터 폭 조절" value={inspectorSize.width} min={INSPECTOR_MIN} max={inspectorSize.max} className="inset-y-0" style={{ right: inspectorSize.width - 4 }} onPreview={inspectorSize.preview} onCommit={inspectorSize.commit} onReset={inspectorSize.reset} />}
      {!drawerMode && inspectorPanel}{drawerMode && inspector.drawer && inspectorPanel}
    </div>
    {timelinePanel(props, layout, wave, edits, { mixer, position, playing, repeating, reveal, shown: visible && !practicing, onChoose: choose, onAddLyrics: openLyrics, onShowLyrics: () => inspector.show('lyrics') })}
    {lyricsModal(props, lyrics, edits, () => void dialogs.closeLyrics())}
  </div></>
}
