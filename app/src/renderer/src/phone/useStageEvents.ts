import type { RefObject } from 'react'
import type { PracticeEngine } from '@/features/practice/engine/practiceEngine'
import type { useScoring } from '@/features/practice/useScoring'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { timeout } from '@/lib/scheduler'
import { stage, stopWith } from './native'
import { phoneDesk } from './recording/phoneDesk'
import type { useSoundOutput } from './useSoundOutput'

const FADE_OUT_MS = 200

interface Stage {
  engine: RefObject<PracticeEngine | null>
  scoring: Pick<ReturnType<typeof useScoring>, 'turnOn' | 'turnOff' | 'lastSound'>
  listening: boolean
  pause: () => void
}

export function useStageEvents(latest: { readonly current: Stage }, { missed, follow }: Pick<ReturnType<typeof useSoundOutput>, 'missed' | 'follow'>): void {
  useAbortableEffect((signal) => {
    const followOutput = ({ name }: { name: string }) => {
      if (signal.aborted) return
      follow(name, () => { if (latest.current.listening) latest.current.pause() })
    }
    signal.addEventListener('abort', () => { missed.stop() })
    stopWith(signal, stage.addListener('outputDelay', (delay) => { missed.heard(delay) }))
    stopWith(signal, stage.addListener('outputDelayFailed', () => { missed.failed() }))
    void stage.getOutput().then(followOutput)
    stopWith(signal, stage.addListener('output', followOutput))
    stopWith(signal, stage.addListener('interrupted', () => latest.current.pause()))
    let reopen = false
    const rest = async () => {
      const { scoring: mic } = latest.current
      reopen ||= latest.current.listening
      latest.current.pause()
      await Promise.all([mic.lastSound(phoneDesk.tailSeconds), new Promise<void>((resolve) => { timeout(resolve, FADE_OUT_MS, signal) })])
      if (signal.aborted || !document.hidden) return
      if (reopen) latest.current.scoring.turnOff()
      const context = latest.current.engine.current?.context
      if (context?.state === 'running') void context.suspend()
    }
    const visibility = () => {
      if (document.hidden) { missed.pause(); void rest(); return }
      missed.resume()
      if (reopen && !latest.current.listening) void latest.current.scoring.turnOn()
      reopen = false
    }
    document.addEventListener('visibilitychange', visibility)
    signal.addEventListener('abort', () => document.removeEventListener('visibilitychange', visibility))
  }, [latest, missed, follow])
}
