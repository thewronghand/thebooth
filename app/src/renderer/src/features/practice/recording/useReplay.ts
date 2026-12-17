import { useRef, useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { errorMessage, type Api, type RecordingAnalysis } from '@/lib/api'
import { frameLoop } from '@/lib/scheduler'
import { ReplayPlayer } from './replayPlayer'

const FAILED = '녹음을 재생하지 못했습니다.'

export function useReplay(api: Api, songId: string, recordingId: string, analysis: RecordingAnalysis) {
  const { duration, start } = analysis
  const [position, setPosition] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [voiceDb, setVoiceDb] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const player = useRef<ReplayPlayer | null>(null)
  const resume = useRef(false)

  useAbortableEffect((signal) => {
    if (!playing) return
    frameLoop(() => setPosition(player.current?.currentTime ?? 0), signal)
  }, [playing])
  useAbortableEffect((signal) => {
    signal.addEventListener('abort', () => { void player.current?.close(); player.current = null })
  }, [])

  function opened(): ReplayPlayer {
    if (player.current) return player.current
    const created = new ReplayPlayer({
      duration, gains: { backing: analysis.backing_gain, voice: analysis.voice_gain },
      read: (track, frame, frames, signal) => api.recordedSound(songId, recordingId, track, { frame, frames }, signal)
    }, voiceDb)
    created.onEnd = () => { setPlaying(false); setPosition(duration) }
    created.onError = (reason) => { setPlaying(false); setError(errorMessage(reason, FAILED)) }
    player.current = created
    return created
  }
  function play(at: number): void {
    setError(null); setPlaying(true); setPosition(at)
    opened().play(at).catch((reason: unknown) => { setPlaying(false); setError(errorMessage(reason, FAILED)) })
  }
  function pause(): void {
    resume.current = false
    setPlaying(false)
    if (player.current) setPosition(player.current.pause())
  }
  function move(at: number): void { opened().seek(at); setPosition(at) }

  return {
    position, duration, start, playing, voiceDb, error, play, pause,
    now: () => player.current?.currentTime ?? position,
    toggle: () => { if (playing) pause(); else play(position >= duration ? 0 : position) },
    beginSeek: () => { const again = playing; pause(); resume.current = again },
    moveSeek: move,
    endSeek: (at: number) => { const again = resume.current; resume.current = false; move(at); if (again) play(at) },
    setVoice: (db: number) => { setVoiceDb(db); player.current?.setVoice(db) }
  }
}
