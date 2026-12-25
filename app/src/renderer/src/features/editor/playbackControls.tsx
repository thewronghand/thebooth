import type { RefObject } from 'react'
import { IconAction } from '@/features/songs/IconAction'
import { PLAYBACK_KEYS_HINT, type PlaybackHandlers } from './playbackKeys'
import { SeekBar } from './SeekBar'
import { formatTime } from './timeFormat'

interface Controls {
  controlsRef: RefObject<HTMLDivElement | null>
  playback: Omit<PlaybackHandlers, 'now' | 'toggle'>
  position: number
  playing: boolean
  repeating: boolean
  hasBlock: boolean
  playLock: string | null
  onPlay: () => void
  onRepeat: () => void
}

export function playbackControls({ controlsRef, playback, position, playing, repeating, hasBlock, playLock, onPlay, onRepeat }: Controls) {
  return <div ref={controlsRef} aria-label="재생 컨트롤" className="flex shrink-0 flex-wrap items-center gap-2 px-3 pb-1 text-sm"><IconAction label={playing && !repeating ? '일시 정지' : '곡 전체 재생'} icon={playing && !repeating ? 'pause' : 'play'} primary keyshortcuts={playing && repeating ? undefined : 'Space'} description={PLAYBACK_KEYS_HINT} disabled={!playback.playable} reason={playLock} onClick={() => onPlay()} /><IconAction label="블록 반복" icon="repeat" pressed={repeating} description={repeating ? '선택한 블록을 반복하는 중입니다. 누르면 멈춥니다.' : '선택한 블록만 계속 반복해서 재생합니다.'} disabled={!hasBlock || !playback.playable} reason={playLock ?? (hasBlock ? null : '먼저 블록을 선택해 주세요.')} onClick={() => onRepeat()} /><span className="shrink-0 tabular-nums">{formatTime(position)} / {formatTime(playback.duration)}</span><SeekBar position={position} duration={playback.duration} onBegin={playback.beginSeek} onMove={playback.moveSeek} onEnd={playback.endSeek} /></div>
}
