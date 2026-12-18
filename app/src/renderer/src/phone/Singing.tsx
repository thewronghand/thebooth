import { Button, UnstyledButton } from '@thewrong/ui'
import { useRef, useState } from 'react'
import { Spinner } from '@/components/Spinner'
import { useConfirm } from '@/components/useConfirm'
import { keyName } from '@/features/editor/keyLogic'
import { Monitor } from '@/features/editor/Monitor'
import { SeekBar } from '@/features/editor/SeekBar'
import { SubtitleFontCache } from '@/features/editor/subtitleRenderer'
import { MAX_SEMITONES } from '@/features/practice/engine/practiceEngine'
import type { PracticeFile } from '@/features/practice/file/practiceFile'
import { MicSettings } from '@/features/practice/MicSettings'
import { useSongRecording } from '@/features/practice/recording/useSongRecording'
import { readPractice } from '@/features/practice/practiceMemory'
import { usePracticePlayer } from '@/features/practice/usePracticePlayer'
import { NO_NOTES } from '@/features/practice/useScoring'
import { IconAction } from '@/features/songs/IconAction'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { useUnmount } from '@/hooks/useUnmount'
import { timeout } from '@/lib/scheduler'
import { clockTime } from './clockTime'
import { stage, stopWith } from './native'
import type { PracticeView } from './practiceScreenSource'
import { openPracticeSound } from './practiceSound'
import { PhoneModal } from './PhoneModal'
import { LEAVE_QUESTION } from './recording/dropQuestion'
import { phoneDesk } from './recording/phoneDesk'
import { MissedOutput } from './recording/missedOutput'
import { phoneMics } from './recording/phoneMics'
import { readSync, writeSync } from './syncMemory'
import { createSteadyClock } from './steadyClock'
import { SyncPanel } from './SyncPanel'
import { useBackButton } from './useBackButton'
import { createVideoFollower } from './videoFollower'

const BAR_MS = 3000
const FADE_OUT_MS = 200
const SOUND_BUSY = '다른 앱이 소리를 쓰고 있어 재생할 수 없습니다.'
const NO_GUIDE = '가이드에 사용할 음표가 없습니다.'
const MIC_GUIDE = '이어폰으로 들을 때는 귀에서 빼 폰 아래쪽 마이크에 바짝 대고, 폰 스피커로 들을 때는 그대로 시작을 눌러 주세요. 몇 초 동안 짧은 시험음이 다섯 번 납니다. 소리가 커질 수 있으니 끝날 때까지 귀에 꽂지 마세요. 잰 시간차는 이 마이크와 소리 나는 기기에 기억합니다.'
const fontCache = new SubtitleFontCache()

interface Props { file: PracticeFile; view: PracticeView; micOn: boolean; onBack: () => void }

export function Singing({ file, view, micOn, onBack }: Props) {
  const singable = file.notes.length > 0
  const practice = usePracticePlayer({
    id: file.projectId,
    source: file,
    initial: () => {
      const options = readPractice(file.projectId) ?? file.options
      return { ...options, guide: options.guide && singable }
    },
    open: (options, signal) => openPracticeSound(file, options, signal),
    onReady: () => { if (micOn) void latest.current.scoring.turnOn() },
    onEnd: ended
  })
  const { options, position, duration, playing } = practice
  const ready = practice.load === 'ready'
  const [output, setOutput] = useState('')
  const latestOutput = useRef('')
  const [missed] = useState(() => new MissedOutput())
  const [mics] = useState(() => phoneMics(() => latestOutput.current, (outputLatency) => missed.extra(outputLatency)))
  const recording = useSongRecording(phoneDesk, file.projectId, practice, { mics })
  const { scoring, recorded, finishing } = recording
  const listening = scoring.state === 'on' || scoring.state === 'opening'
  const [micSettings, setMicSettings] = useState(false)
  const { confirm, cancel, asking, dialog } = useConfirm(PhoneModal)
  const [delay, setDelay] = useState(() => readSync(''))
  const [syncing, setSyncing] = useState(false)
  const [barAwake, setBarAwake] = useState(false)
  const [busy, setBusy] = useState(false)
  const sleep = useRef<(() => void) | null>(null)
  const seconds = delay / 1000
  const latestDelay = useLatestRef(seconds)
  const latest = useLatestRef({ ...practice, listening, scoring })
  const [steady] = useState(createSteadyClock)
  const [followVideo] = useState(createVideoFollower)
  const seen = useRef({
    get currentTime() {
      const { clock, playing: running } = latest.current
      return Math.max(0, steady(clock.current.currentTime, performance.now() / 1000, running) - latestDelay.current)
    }
  })
  useBackButton(true, () => void leave())
  useBackButton(syncing, () => setSyncing(false))
  useBackButton(micSettings, () => setMicSettings(false))
  useBackButton(asking, cancel)
  useUnmount(() => sleep.current?.())

  useAbortableEffect((signal) => {
    const follow = ({ name }: { name: string }) => {
      if (signal.aborted) return
      if (name !== latestOutput.current && latest.current.listening) latest.current.pause()
      latestOutput.current = name
      missed.follow(name)
      setOutput(name); setDelay(readSync(name))
    }
    signal.addEventListener('abort', () => { missed.stop() })
    stopWith(signal, stage.addListener('outputDelay', (delay) => { missed.heard(delay) }))
    stopWith(signal, stage.addListener('outputDelayFailed', () => { missed.failed() }))
    void stage.getOutput().then(follow)
    stopWith(signal, stage.addListener('output', follow))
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
  }, [latest, missed])

  function ended(): void { if (recorded) void recording.finish() }
  async function leave(): Promise<void> {
    practice.pause()
    if (recorded && !await confirm(LEAVE_QUESTION)) return
    onBack()
  }
  function play(): void { if (!recording.finishAtEnd()) void withSound(practice.play) }
  function restart(): void { recording.startOver(); void withSound(practice.restart) }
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

  const error = practice.error ?? recording.error ?? scoring.error ?? (busy ? SOUND_BUSY : null)
  return <section aria-label="부르기" className="grid h-full grid-cols-[3.5rem_minmax(0,1fr)_3.5rem] bg-black pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
    {dialog}
    {micSettings && <MicSettings open scoring={scoring} guide={MIC_GUIDE} frame={PhoneModal} onClose={() => setMicSettings(false)} />}
    <div className="flex flex-col items-center justify-between py-2">
      <div className="flex flex-col gap-1">
        <IconAction label="곡 목록" icon="back" inverse touch onClick={() => void leave()} />
        <IconAction label="싱크" icon="sync" inverse touch pressed={syncing} onClick={() => setSyncing(!syncing)} />
      </div>
      <div className="flex flex-col gap-1">
        <IconAction label="원곡 목소리" icon="vocals" inverse touch pressed={options.vocals} disabled={!ready} onClick={practice.toggleVocals} />
        <IconAction label="가이드" icon="guide" inverse touch pressed={options.guide} disabled={!ready || !singable} reason={singable ? null : NO_GUIDE} onClick={practice.toggleGuide} />
        <IconAction label="마이크" icon="mic" inverse touch pressed={listening} disabled={!ready || !singable || finishing} reason={singable ? null : NO_NOTES} onClick={scoring.toggle} />
        <IconAction label="마이크 설정" icon="settings" inverse touch disabled={!ready || !singable || finishing} reason={singable ? null : NO_NOTES} onClick={() => { practice.pause(); setMicSettings(true) }} />
      </div>
    </div>
    <div className="relative flex min-w-0 items-center justify-center [container-type:size]">
      <Monitor api={view.source} song={view.song} settings={view.settings} draft={[]} semitones={options.semitones} audio={seen} playing={playing} position={Math.max(0, position - seconds)} reloadKey={null} proxyFailed={false} fontCache={fontCache} followVideo={followVideo} fill />
      <UnstyledButton aria-label="재생 위치" aria-expanded={!syncing && (barAwake || !playing)} focusRing="inset" className="absolute inset-0 z-10" onClick={tapStage} />
      {listening && <p className="absolute top-2 right-2 z-20 rounded-full bg-brand-950/90 px-3 py-1 text-sm">지금 점수 <output aria-label="지금 점수" className="font-bold tabular-nums">{scoring.score ?? '–'}</output></p>}
      {syncing && !finishing && <SyncPanel output={output} value={delay} onChange={changeDelay} onClose={() => setSyncing(false)} />}
      {(finishing || (!syncing && (barAwake || !playing || scoring.error !== null || recording.error !== null))) && <div role="group" aria-label="이동" className="absolute inset-x-2 bottom-2 z-20 flex min-h-12 items-center gap-3 rounded-xl bg-brand-950/90 px-4 text-sm tabular-nums">
        {practice.load === 'loading' && <span role="status" className="flex items-center gap-2"><Spinner className="[--color-primary-fg:white]" />소리를 준비하는 중</span>}
        {finishing && <span role="status" className="flex items-center gap-2"><Spinner className="[--color-primary-fg:white]" />녹음을 마무리하는 중</span>}
        {error && <span role="alert" className="text-rose-300">{error}{practice.load === 'error' && <Button type="button" appearance="link" color="inherit" className="ml-2" onClick={practice.retry}>다시 시도</Button>}</span>}
        {ready && !finishing && <>
          <span>{clockTime(position)}</span>
          <SeekBar position={position} duration={duration} onBegin={practice.beginSeek} onMove={practice.moveSeek} onEnd={(time) => { wakeBar(); recording.endSeek(time) }} />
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
        <IconAction label="처음부터" icon="restart" inverse touch disabled={!ready || finishing} onClick={restart} />
        <IconAction label="끝내기" icon="stop" inverse touch disabled={!recorded || finishing} onClick={() => void recording.finish()} />
        <IconAction label={playing ? '일시 정지' : '재생'} icon={playing ? 'pause' : 'play'} primary inverse touch disabled={!ready || finishing} onClick={() => { if (playing) practice.pause(); else play() }} />
      </div>
    </div>
  </section>
}
