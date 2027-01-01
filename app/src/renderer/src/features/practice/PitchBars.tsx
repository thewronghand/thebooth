import { useRef, type RefObject } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import type { PlaybackClock } from '@/features/editor/mixerEngine'
import { currentLook, isSquare } from '@/features/theme/theme'
import { frameLoop } from '@/lib/scheduler'
import { paintPitchBars } from './paintPitchBars'
import type { ScoreSession } from './scoring/scoreSession'

interface Props { session: RefObject<ScoreSession | null>; clock: RefObject<PlaybackClock>; score: number | null }

export function PitchBars({ session, clock, score }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useAbortableEffect((signal) => {
    frameLoop(() => {
      const element = canvas.current
      const context = element?.getContext('2d')
      if (!element || !context || !session.current) return
      const ratio = window.devicePixelRatio || 1
      const width = Math.round(element.clientWidth * ratio)
      const height = Math.round(element.clientHeight * ratio)
      if (element.width !== width || element.height !== height) { element.width = width; element.height = height }
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      const styles = getComputedStyle(element)
      const color = (name: string) => styles.getPropertyValue(name)
      paintPitchBars(context, element.clientWidth, element.clientHeight, session.current, clock.current.currentTime, { coming: color('--color-brand-500'), now: color('--color-brand-200'), sung: color('--color-white'), hit: color('--color-pitch-hit'), miss: color('--color-pitch-miss'), square: isSquare(currentLook().theme) })
    }, signal)
  }, [session, clock])
  return <div role="group" aria-label="채점" className="mx-4 mb-3 flex h-[clamp(88px,calc(var(--view-height)*0.22),220px)] shrink-0 items-stretch gap-4">
    <div className="min-w-0 flex-1 overflow-hidden rounded-xl border border-brand-700 bg-black/20"><canvas ref={canvas} role="img" aria-label="음정 막대" className="block h-full w-full" /></div>
    <p className="flex w-20 rpg:w-24 shrink-0 flex-col items-center justify-center text-4xl font-bold tabular-nums"><span className="text-xs font-normal text-brand-200">실시간 점수</span><output aria-label="실시간 점수" aria-live="off">{score ?? '–'}</output></p>
  </div>
}
