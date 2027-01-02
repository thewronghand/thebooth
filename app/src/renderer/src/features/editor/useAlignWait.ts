import { useSyncExternalStore } from 'react'
import { alignWaits } from '@/features/onboarding/alignWaits'
import type { PullPhase } from '@/features/onboarding/pullPhase'
import { useAlignerPull } from '@/features/onboarding/useModelPulls'
import type { useSongController } from '@/features/songs/useSongController'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import type { Song } from '@/lib/api'
import { soundFailedSince, soundReady } from './soundState'

export type MakeStarted = boolean | 'held'

export interface AlignWait {
  held: boolean
  waitable: boolean
  phase: PullPhase
  ready: boolean
  resume: () => void
  start: () => void
}

function settledJobId(song: Song): string | undefined {
  return song.job?.kind === 'prepare' ? undefined : song.last_job?.id
}

type Session = Pick<ReturnType<typeof useSongController>, 'start' | 'current'>

export function useAlignWait(song: Song, session: Session): AlignWait & { make: () => Promise<MakeStarted> } {
  const { phase, waitable, resume } = useAlignerPull()
  const wait = useSyncExternalStore(alignWaits.subscribe, alignWaits.get, alignWaits.get).get(song.id)
  const held = wait !== undefined
  const over = held && (!song.has_lyrics || soundFailedSince(song, wait.priorJob))
  useApplyEffect(() => { if (over) alignWaits.take(song.id) }, [over, song.id])

  async function hold(now: Song): Promise<MakeStarted> {
    const processed = soundReady(now) && now.job?.kind !== 'prepare'
    if (!processed && !await session.start('prepare')) return false
    alignWaits.hold(song.id, settledJobId(now))
    return 'held'
  }
  async function make(): Promise<MakeStarted> {
    const now = session.current() ?? song
    const aligns = now.has_lyrics && now.status.alignment !== 'ready'
    if (aligns && phase.kind !== 'done' && (waitable || held)) return hold(now)
    const waited = alignWaits.take(song.id)
    const started = await session.start('make')
    if (!started && waited) alignWaits.hold(song.id, settledJobId(now))
    return started
  }
  function start(): void {
    if (alignWaits.take(song.id)) void session.start('make')
  }
  return { held: held && !over, waitable: waitable || held, phase, ready: held && !over && phase.kind === 'done', resume, start, make }
}
