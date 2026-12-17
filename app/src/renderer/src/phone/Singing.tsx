import { Button, UnstyledButton } from '@thewrong/ui'
import { useRef, useState } from 'react'
import { Spinner } from '@/components/Spinner'
import { keyName } from '@/features/editor/keyLogic'
import { Monitor } from '@/features/editor/Monitor'
import { SeekBar } from '@/features/editor/SeekBar'
import { SubtitleFontCache } from '@/features/editor/subtitleRenderer'
import { MAX_SEMITONES } from '@/features/practice/engine/practiceEngine'
import type { PracticeFile } from '@/features/practice/file/practiceFile'
import { readPractice } from '@/features/practice/practiceMemory'
import { usePracticePlayer } from '@/features/practice/usePracticePlayer'
import { IconAction } from '@/features/songs/IconAction'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { useUnmount } from '@/hooks/useUnmount'
import { timeout } from '@/lib/scheduler'
import { clockTime } from './clockTime'
import { stage, stopWith } from './native'
import type { PracticeView } from './practiceScreenSource'
import { openPracticeSound } from './practiceSound'
import { readSync, writeSync } from './syncMemory'
import { createSteadyClock } from './steadyClock'
import { SyncPanel } from './SyncPanel'
import { useBackButton } from './useBackButton'
import { createVideoFollower } from './videoFollower'

const BAR_MS = 3000
const FADE_OUT_MS = 200
const SOUND_BUSY = '다른 앱이 소리를 쓰고 있어 재생할 수 없습니다.'
const NO_GUIDE = '가이드에 사용할 음표가 없습니다.'
const fontCache = new SubtitleFontCache()

interface Props { file: PracticeFile; view: PracticeView; onBack: () => void }

export function Singing({ file, view, onBack }: Props) {
  const singable = file.notes.length > 0
  const practice = usePracticePlayer({
    id: file.projectId,
    source: file,
    initial: () => {
      const options = readPractice(file.projectId) ?? file.options
      return { ...options, guide: options.guide && singable }
    },
    open: (options, signal) => openPracticeSound(file, options, signal)
  })
  const { options, position, duration, playing } = practice
  const ready = practice.load === 'ready'
  const [output, setOutput] = useState('')
  const [delay, setDelay] = useState(() => readSync(''))
  const [syncing, setSyncing] = useState(false)
  const [barAwake, setBarAwake] = useState(false)
  const [busy, setBusy] = useState(false)
  const sleep = useRef<(() => void) | null>(null)
  const seconds = delay / 1000
  const latestDelay = useLatestRef(seconds)
  const latest = useLatestRef(practice)
  const [steady] = useState(createSteadyClock)
  const [followVideo] = useState(createVideoFollower)
  const seen = useRef({
    get currentTime() {
      const { clock, playing: running } = latest.current
      return Math.max(0, steady(clock.current.currentTime, performance.now() / 1000, running) - latestDelay.current)
    }
  })
  useBackButton(syncing, () => setSyncing(false))
  useUnmount(() => sleep.current?.())

  useAbortableEffect((signal) => {
    const follow = ({ name }: { name: string }) => { if (!signal.aborted) { setOutput(name); setDelay(readSync(name)) } }
    void stage.getOutput().then(follow)
    stopWith(signal, stage.addListener('output', follow))
    stopWith(signal, stage.addListener('interrupted', () => latest.current.pause()))
    const visibility = () => {
      if (!document.hidden) return
      latest.current.pause()
      const context = latest.current.engine.current?.context
      timeout(() => { if (document.hidden && context?.state === 'running') void context.suspend() }, FADE_OUT_MS, signal)
    }
    document.addEventListener('visibilitychange', visibility)
    signal.addEventListener('abort', () => document.removeEventListener('visibilitychange', visibility))
  }, [latest])

  function wakeBar(): void {
    sleep.current?.()
    setBarAwake(true)
    sleep.current = timeout(() => setBarAwake(false), BAR_MS)
  }
  function tapStage(): void {
    if (!barAwake) { wakeBar(); return }
    sleep.current?.()
    setBarAwake(false)
  }
  async function withSound(start: () => void): Promise<void> {
    const { granted } = await stage.claimSound()
    setBusy(!granted)
    if (granted && !document.hidden) start()
  }
  function changeDelay(value: number): void {
    setDelay(value)
    writeSync(output, value)
  }

  const error = practice.error ?? (busy ? SOUND_BUSY : null)
  return <section aria-label="부르기" className="grid h-full grid-cols-[3.5rem_minmax(0,1fr)_3.5rem] bg-black pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
    <div className="flex flex-col items-center justify-between py-2">
      <div className="flex flex-col gap-1">
        <IconAction label="곡 목록" icon="back" inverse touch onClick={onBack} />
        <IconAction label="싱크" icon="sync" inverse touch pressed={syncing} onClick={() => setSyncing(!syncing)} />
      </div>
      <div className="flex flex-col gap-1">
        <IconAction label="원곡 목소리" icon="vocals" inverse touch pressed={options.vocals} disabled={!ready} onClick={practice.toggleVocals} />
        <IconAction label="가이드" icon="guide" inverse touch pressed={options.guide} disabled={!ready || !singable} reason={singable ? null : NO_GUIDE} onClick={practice.toggleGuide} />
      </div>
    </div>
    <div className="relative flex min-w-0 items-center justify-center [container-type:size]">
      <Monitor api={view.source} song={view.song} settings={view.settings} draft={[]} semitones={options.semitones} audio={seen} playing={playing} position={Math.max(0, position - seconds)} reloadKey={null} proxyFailed={false} fontCache={fontCache} followVideo={followVideo} fill />
      <UnstyledButton aria-label="재생 위치" aria-expanded={!syncing && (barAwake || !playing)} focusRing="inset" className="absolute inset-0 z-10" onClick={tapStage} />
      {syncing && <SyncPanel output={output} value={delay} onChange={changeDelay} onClose={() => setSyncing(false)} />}
      {!syncing && (barAwake || !playing) && <div role="group" aria-label="이동" className="absolute inset-x-2 bottom-2 z-20 flex min-h-12 items-center gap-3 rounded-xl bg-brand-950/90 px-4 text-sm tabular-nums">
        {practice.load === 'loading' && <span role="status" className="flex items-center gap-2"><Spinner className="[--color-primary-fg:white]" />소리를 준비하는 중</span>}
        {error && <span role="alert" className="text-rose-300">{error}{practice.load === 'error' && <Button type="button" appearance="link" color="inherit" className="ml-2" onClick={practice.retry}>다시 시도</Button>}</span>}
        {ready && <>
          <span>{clockTime(position)}</span>
          <SeekBar position={position} duration={duration} onBegin={practice.beginSeek} onMove={practice.moveSeek} onEnd={(time) => { wakeBar(); practice.endSeek(time) }} />
          <span>{clockTime(duration)}</span>
        </>}
      </div>}
    </div>
    <div className="flex flex-col items-center justify-between py-2">
      <div role="group" aria-label="키" className="flex flex-col items-center rounded-full bg-white/10">
        <IconAction label="키 높이기" icon="plus" inverse touch disabled={!ready || options.semitones >= MAX_SEMITONES} onClick={() => practice.shiftKey(1)} />
        <output aria-label="키" className="text-center text-sm font-bold tabular-nums">{keyName(options.semitones)}</output>
        <IconAction label="키 낮추기" icon="minus" inverse touch disabled={!ready || options.semitones <= -MAX_SEMITONES} onClick={() => practice.shiftKey(-1)} />
      </div>
      <div className="flex flex-col gap-1">
        <IconAction label="처음부터" icon="restart" inverse touch disabled={!ready} onClick={() => { void withSound(practice.restart) }} />
        <IconAction label={playing ? '일시 정지' : '재생'} icon={playing ? 'pause' : 'play'} primary inverse touch disabled={!ready} onClick={() => { if (playing) practice.pause(); else void withSound(practice.play) }} />
      </div>
    </div>
  </section>
}
