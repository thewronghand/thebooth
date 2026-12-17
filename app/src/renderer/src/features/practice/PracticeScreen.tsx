import { Button } from '@thewrong/ui'
import { useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import { Spinner } from '@/components/Spinner'
import { TruncatedText } from '@/components/TruncatedText'
import { keyName } from '@/features/editor/keyLogic'
import type { PlaybackClock } from '@/features/editor/mixerEngine'
import { PLAYBACK_KEYS_HINT, usePlaybackKeys } from '@/features/editor/playbackKeys'
import { SeekBar } from '@/features/editor/SeekBar'
import { formatTime } from '@/features/editor/timeFormat'
import { useMonitorFullscreen } from '@/features/editor/useMonitorFullscreen'
import { IconAction } from '@/features/songs/IconAction'
import { hasNotes } from '@/features/songs/songLogic'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { useReleaseEffect } from '@/hooks/useReleaseEffect'
import type { Api, Song } from '@/lib/api'
import { MAX_SEMITONES } from './engine/practiceEngine'
import { MicSettings } from './MicSettings'
import type { RecordedSound } from './mic/messages'
import { PitchBars } from './PitchBars'
import type { Line } from './recording/finalScore'
import { RECORDING_CUT, RECORDING_FAILED } from './recording/recordingStore'
import { recordingDesk } from './recording/recordingDesk'
import { ResultScreen } from './recording/ResultScreen'
import { usePractice } from './usePractice'
import { NO_NOTES, useScoring } from './useScoring'

export interface PracticePlayback { semitones: number; audio: RefObject<PlaybackClock | null>; playing: boolean; position: number }

interface Props {
  api: Api
  song: Song
  lines?: readonly Line[]
  keysEnabled: boolean
  modeSwitch: ReactNode
  rootRef: RefObject<HTMLElement | null>
  pauseRef: RefObject<(() => void) | null>
  onBack: () => void
  renderMonitor: (playback: PracticePlayback) => ReactNode
}

const NO_LINES: readonly Line[] = []
const logFailure = (reason: unknown) => console.error('[recording] 녹음을 남기지 못했습니다.', reason)

export function PracticeScreen({ api, song, lines = NO_LINES, keysEnabled, modeSwitch, rootRef, pauseRef, onBack, renderMonitor }: Props) {
  const practice = usePractice(api, song, () => { if (recordingDesk.recorded(song.id)) void finish() })
  const { options, position, duration, playing } = practice
  const scoring = useScoring(practice.engine, practice.pause, record)
  const kept = useSyncExternalStore(recordingDesk.subscribe, () => recordingDesk.keptFor(song.id))
  const recorded = useSyncExternalStore(recordingDesk.subscribe, () => recordingDesk.recorded(song.id))
  const [finishing, setFinishing] = useState(false)
  const [recordingError, setRecordingError] = useState<string | null>(null)
  const since = useRef(0)
  const [micSettings, setMicSettings] = useState(false)
  const { fullscreen, error: fullscreenError, toggle: toggleFullscreen } = useMonitorFullscreen(null)
  const ready = practice.load === 'ready'
  const singable = hasNotes(song)
  function failed(reason?: unknown): void {
    if (reason) logFailure(reason)
    setRecordingError(recordingDesk.recorded(song.id) ? RECORDING_CUT : RECORDING_FAILED)
    recordingDesk.changed()
  }
  function record(sound: RecordedSound, delay: number): void {
    const engine = practice.engine.current
    if (!engine) return
    const before = recordingDesk.recorded(song.id)
    if (!before && !engine.playing) return
    recordingDesk.recorderFor(song.id, failed).add(sound, delay, (start, end) => engine.heardBetween(Math.max(start, since.current), end))
    if (!before && recordingDesk.recorded(song.id)) recordingDesk.changed()
  }
  function startOver(): void {
    scoring.reset()
    since.current = practice.engine.current?.context.currentTime ?? 0
    recordingDesk.discard(song.id)
    setRecordingError(null)
  }
  async function finish(): Promise<void> {
    practice.pause()
    setFinishing(true)
    await scoring.lastSound()
    scoring.turnOff()
    if (fullscreen) toggleFullscreen()
    try { await recordingDesk.keep(song.id) } catch (reason) { failed(reason) } finally { setFinishing(false) }
  }
  async function singAgain(): Promise<void> {
    startOver()
    await scoring.turnOn()
    practice.restart()
  }
  useReleaseEffect(() => { void recordingDesk.keep(song.id).catch(logFailure) }, [song.id])
  const toggle = () => {
    if (!playing && position >= duration) {
      if (recorded) { void finish(); return }
      startOver()
    }
    practice.toggle()
  }
  const endSeek = (at: number) => {
    if (recorded && at >= duration) practice.pause()
    practice.endSeek(at)
  }
  const restart = () => { startOver(); practice.restart() }
  const latest = useLatestRef({
    pause: practice.pause,
    playback: { playable: ready, duration, now: () => practice.clock.current.currentTime, toggle, beginSeek: practice.beginSeek, moveSeek: practice.moveSeek, endSeek }
  })
  usePlaybackKeys(keysEnabled && !micSettings && !finishing && !kept, latest)
  useAbortableEffect((signal) => {
    pauseRef.current = () => latest.current.pause()
    signal.addEventListener('abort', () => { pauseRef.current = null })
  }, [pauseRef, latest])
  const error = practice.error ?? recordingError ?? scoring.error ?? fullscreenError

  return <section ref={rootRef} tabIndex={-1} aria-label="연습" className="fixed inset-0 z-40 flex min-h-0 flex-col bg-brand-950 text-white outline-none">
    {(!fullscreen || kept) && <header className="flex shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-3 py-2 text-slate-900">
      <IconAction label="시작 화면" icon="back" onClick={onBack} />
      <TruncatedText text={song.artist ? `${song.title} · ${song.artist}` : song.title} className="flex-1 font-bold" />
      {modeSwitch}
    </header>}
    {kept ? <ResultScreen key={kept.id} api={api} song={song} recording={kept} lines={lines} keysEnabled={keysEnabled} onDiscard={startOver} onAgain={() => void singAgain()} /> : <>
    <div className="min-h-0 flex-1 p-3">
      <div className="flex h-full items-center justify-center [container-type:size]">{renderMonitor({ semitones: options.semitones, audio: practice.clock, playing, position })}</div>
    </div>
    {(scoring.state === 'on' || scoring.state === 'lost') && <PitchBars session={scoring.session} clock={practice.clock} score={scoring.score} />}
    <div role="group" aria-label="연습 조작" className="flex shrink-0 flex-col gap-2 px-4 pb-4">
      <div className="flex items-center gap-3 text-sm tabular-nums">
        <span>{formatTime(position)}</span>
        <SeekBar position={position} duration={duration} disabled={!ready} onBegin={practice.beginSeek} onMove={practice.moveSeek} onEnd={endSeek} />
        <span>{formatTime(duration)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <IconAction label={playing ? '일시 정지' : '재생'} icon={playing ? 'pause' : 'play'} primary inverse large keyshortcuts="Space" description={PLAYBACK_KEYS_HINT} disabled={!ready || finishing} onClick={toggle} />
        <IconAction label="처음부터" icon="restart" inverse large disabled={!ready || finishing} onClick={restart} />
        <IconAction label="끝내기" icon="stop" inverse large disabled={!recorded || finishing} reason={recorded ? null : '마이크를 켜고 부르면 끝낼 수 있습니다.'} description="부른 데까지 최종 점수를 내고 녹음을 다시 듣습니다." onClick={() => void finish()} />
        <div className="min-w-0 flex-1 px-2 text-sm">
          {practice.load === 'loading' && <span role="status" className="flex items-center gap-2"><Spinner className="[--color-primary-fg:white]" />소리를 준비하는 중</span>}
          {finishing && <span role="status" className="flex items-center gap-2"><Spinner className="[--color-primary-fg:white]" />녹음을 마무리하는 중</span>}
          {error && <span role="alert" className="flex items-center gap-2 text-rose-300">{error}{practice.load === 'error' && <Button type="button" appearance="link" color="inherit" onClick={practice.retry}>다시 시도</Button>}</span>}
        </div>
        <div role="group" aria-label="키" className="flex items-center rounded-full bg-white/10">
          <IconAction label="키 낮추기" icon="minus" inverse large disabled={!ready || options.semitones <= -MAX_SEMITONES} onClick={() => practice.shiftKey(-1)} />
          <output className="w-10 text-center font-bold tabular-nums">{keyName(options.semitones)}</output>
          <IconAction label="키 높이기" icon="plus" inverse large disabled={!ready || options.semitones >= MAX_SEMITONES} onClick={() => practice.shiftKey(1)} />
        </div>
        <IconAction label="가이드" icon="guide" inverse large pressed={options.guide} disabled={!ready || !singable} reason={singable ? null : '가이드에 사용할 음표가 없습니다.'} onClick={practice.toggleGuide} />
        <IconAction label="원곡 보컬" icon="vocals" inverse large pressed={options.vocals} disabled={!ready} onClick={practice.toggleVocals} />
        <IconAction label="마이크" icon="mic" inverse large pressed={scoring.state === 'on' || scoring.state === 'opening'} disabled={!ready || !singable} reason={singable ? null : NO_NOTES} description="부르는 소리를 녹음하고 음정과 점수를 보여 줍니다. 이어폰을 끼고 부르면 더 정확합니다." onClick={scoring.toggle} />
        <IconAction label="마이크 설정" icon="settings" inverse large disabled={!ready || !singable} reason={singable ? null : NO_NOTES} onClick={() => setMicSettings(true)} />
        <IconAction label={fullscreen ? '전체 화면 끝내기' : '전체 화면'} icon={fullscreen ? 'exitFullscreen' : 'fullscreen'} inverse large onClick={toggleFullscreen} />
      </div>
    </div>
    </>}
    <MicSettings open={micSettings} scoring={scoring} onClose={() => setMicSettings(false)} />
  </section>
}
