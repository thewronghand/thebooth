import { Button } from '@thewrong/ui'
import { Spinner } from '@/components/Spinner'
import { keyName } from '@/features/editor/keyLogic'
import { SeekBar } from '@/features/editor/SeekBar'
import { MAX_SEMITONES } from '@/features/practice/engine/practiceEngine'
import type { usePracticePlayer } from '@/features/practice/usePracticePlayer'
import type { useSongRecording } from '@/features/practice/recording/useSongRecording'
import { NO_NOTES } from '@/features/practice/useScoring'
import { IconAction } from '@/features/songs/IconAction'
import { clockTime } from './clockTime'

const NO_GUIDE = '가이드에 사용할 음표가 없습니다.'

export interface SingControls {
  practice: ReturnType<typeof usePracticePlayer>
  recording: ReturnType<typeof useSongRecording>
  singable: boolean
  listening: boolean
  syncing: boolean
  error: string | null
  onLeave: () => void
  onSync: () => void
  onMicSettings: () => void
  onPlay: () => void
  onRestart: () => void
  onSeek: (time: number) => void
}

export function leaveButton({ onLeave }: SingControls) {
  return <IconAction label="곡 목록" icon="back" inverse touch onClick={onLeave} />
}

export function syncButton({ syncing, onSync }: SingControls) {
  return <IconAction label="싱크" icon="sync" inverse touch pressed={syncing} onClick={onSync} />
}

export function micSettingsButton({ practice, recording, onMicSettings }: SingControls) {
  return <IconAction label="마이크 설정" icon="settings" inverse touch disabled={practice.load !== 'ready' || recording.finishing} onClick={onMicSettings} />
}

export function soundButtons({ practice, recording, singable, listening }: SingControls) {
  const { options } = practice
  const ready = practice.load === 'ready'
  return <>
    <IconAction label="원곡 목소리" icon="vocals" inverse touch pressed={options.vocals} disabled={!ready} onClick={practice.toggleVocals} />
    <IconAction label="가이드" icon="guide" inverse touch pressed={options.guide} disabled={!ready || !singable} reason={singable ? null : NO_GUIDE} onClick={practice.toggleGuide} />
    <IconAction label="마이크" icon="mic" inverse touch pressed={listening} disabled={!ready || !singable || recording.finishing} reason={singable ? null : NO_NOTES} onClick={recording.scoring.toggle} />
  </>
}

export function keyButtons({ practice }: SingControls, upright: boolean) {
  const { semitones } = practice.options
  const ready = practice.load === 'ready'
  return <div role="group" aria-label="키" className={`flex items-center rounded-full bg-white/10 ${upright ? 'flex-row-reverse' : 'flex-col'}`}>
    <IconAction label="키 높이기" icon="plus" inverse touch disabled={!ready || semitones >= MAX_SEMITONES} onClick={() => practice.shiftKey(1)} />
    <output aria-label="키" className="min-w-8 text-center text-sm font-bold tabular-nums">{keyName(semitones)}</output>
    <IconAction label="키 낮추기" icon="minus" inverse touch disabled={!ready || semitones <= -MAX_SEMITONES} onClick={() => practice.shiftKey(-1)} />
  </div>
}

export function transportButtons({ practice, recording, onPlay, onRestart }: SingControls) {
  const { playing } = practice
  const locked = practice.load !== 'ready' || recording.finishing
  return <>
    <IconAction label="처음부터" icon="restart" inverse touch disabled={locked} onClick={onRestart} />
    <IconAction label="끝내기" icon="stop" inverse touch disabled={!recording.recorded || recording.finishing} onClick={() => void recording.finish()} />
    <IconAction label={playing ? '일시 정지' : '재생'} icon={playing ? 'pause' : 'play'} primary inverse touch disabled={locked} onClick={() => { if (playing) practice.pause(); else onPlay() }} />
  </>
}

export function seekRow({ practice, recording, error, onSeek }: SingControls) {
  const { position, duration, load } = practice
  const { finishing } = recording
  return <>
    {load === 'loading' && <span role="status" className="flex items-center gap-2"><Spinner className="[--color-primary-fg:white]" />소리를 준비하는 중</span>}
    {finishing && <span role="status" className="flex items-center gap-2"><Spinner className="[--color-primary-fg:white]" />녹음을 마무리하는 중</span>}
    {error && <span role="alert" className="text-rose-300">{error}{load === 'error' && <Button type="button" appearance="link" color="inherit" className="ml-2" onClick={practice.retry}>다시 시도</Button>}</span>}
    {load === 'ready' && !finishing && <>
      <span>{clockTime(position)}</span>
      <SeekBar position={position} duration={duration} onBegin={practice.beginSeek} onMove={practice.moveSeek} onEnd={onSeek} />
      <span>{clockTime(duration)}</span>
    </>}
  </>
}
