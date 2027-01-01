import { UnstyledButton } from '@thewrong/ui'
import { useRef, useState } from 'react'
import { useConfirm } from '@/components/useConfirm'
import { Monitor } from '@/features/editor/Monitor'
import { SubtitleFontCache } from '@/features/editor/subtitleRenderer'
import { createVideoFollower } from '@/features/editor/videoFollower'
import type { PracticeFile } from '@/features/practice/file/practiceFile'
import { MicSettings } from '@/features/practice/MicSettings'
import { useSongRecording } from '@/features/practice/recording/useSongRecording'
import { readPractice } from '@/features/practice/practiceMemory'
import { usePracticePlayer } from '@/features/practice/usePracticePlayer'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { stage } from './native'
import type { PracticeView } from './practiceScreenSource'
import { openPracticeSound } from './practiceSound'
import { PhoneModal } from './PhoneModal'
import { LEAVE_QUESTION } from './recording/dropQuestion'
import { phoneDesk } from './recording/phoneDesk'
import { keyButtons, leaveButton, micSettingsButton, seekRow, soundButtons, syncButton, transportButtons, type SingControls } from './singControls'
import { createSteadyClock } from './steadyClock'
import { SyncPanel } from './SyncPanel'
import { useBackButton } from './useBackButton'
import { useControlBar } from './useControlBar'
import { useSoundOutput } from './useSoundOutput'
import { useStageEvents } from './useStageEvents'
import { uprightBars } from './uprightBars'
import { useUprightScreen } from './useUprightScreen'

const SOUND_BUSY = '다른 앱이 소리를 쓰고 있어 재생할 수 없습니다.'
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
  const { options, position, playing } = practice
  const sound = useSoundOutput()
  const { output, delay } = sound
  const recording = useSongRecording(phoneDesk, file.projectId, practice, { mics: sound.mics })
  const { scoring, recorded, finishing } = recording
  const listening = scoring.state === 'on' || scoring.state === 'opening'
  const [micSettings, setMicSettings] = useState(false)
  const { confirm, cancel, asking, dialog } = useConfirm(PhoneModal)
  const [syncing, setSyncing] = useState(false)
  const bar = useControlBar()
  const upright = useUprightScreen(view)
  const [busy, setBusy] = useState(false)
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

  useStageEvents(latest, sound)
  const standing = upright !== null
  const settleSeek = useLatestRef(() => { if (practice.seeking()) recording.endSeek(position) })
  useApplyEffect(() => { settleSeek.current() }, [standing, settleSeek])

  function ended(): void { if (recorded) void recording.finish() }
  async function leave(): Promise<void> {
    practice.pause()
    if (recorded && !await confirm(LEAVE_QUESTION)) return
    onBack()
  }
  function play(): void { if (!recording.finishAtEnd()) void withSound(practice.play) }
  function restart(): void { recording.startOver(); void withSound(practice.restart) }
  async function withSound(start: () => void): Promise<void> {
    const { granted } = await stage.claimSound()
    setBusy(!granted)
    if (granted && !document.hidden) start()
  }

  const awake = bar.awake || !playing
  const barShown = finishing || (!syncing && (awake || scoring.error !== null || recording.error !== null))
  const scoreBelow = view.settings.layout !== undefined
  const controls: SingControls = {
    practice, recording, singable, listening, syncing,
    error: practice.error ?? recording.error ?? scoring.error ?? (busy ? SOUND_BUSY : null),
    onLeave: () => void leave(),
    onSync: () => setSyncing(!syncing),
    onMicSettings: () => { practice.pause(); setMicSettings(true) },
    onPlay: play,
    onRestart: restart,
    onSeek: (time) => { bar.wake(); recording.endSeek(time) }
  }
  const score = <>지금 점수 <output aria-label="지금 점수" className="font-bold tabular-nums">{scoring.score ?? '–'}</output></>
  return <section aria-label="부르기" className={`grid h-full bg-black ${upright ? 'grid-cols-1' : 'grid-cols-[3.5rem_minmax(0,1fr)_3.5rem] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]'}`} style={upright ? { backgroundColor: upright.canvas } : undefined}>
    {dialog}
    {micSettings && <MicSettings open scoring={scoring} phone output={output} frame={PhoneModal} onClose={() => setMicSettings(false)} />}
    {!upright && <div className="flex flex-col items-center justify-between py-2">
      <div className="flex flex-col gap-1">{leaveButton(controls)}{syncButton(controls)}</div>
      <div className="flex flex-col gap-1">{soundButtons(controls)}{micSettingsButton(controls)}</div>
    </div>}
    <div className="relative flex min-w-0 items-center justify-center [container-type:size]">
      <Monitor api={view.source} song={view.song} settings={upright?.settings ?? view.settings} draft={[]} semitones={options.semitones} audio={seen} playing={playing} position={Math.max(0, position - seconds)} reloadKey={null} proxyFailed={false} fontCache={fontCache} followVideo={followVideo} canvas={upright?.canvas} fill />
      <UnstyledButton aria-label={upright ? '조작 버튼' : '재생 위치'} aria-expanded={!syncing && awake} focusRing="inset" className="absolute inset-0 z-10" onClick={bar.toggle} />
      {listening && !(upright && barShown) && <p className={`absolute right-2 z-20 rounded-full bg-brand-950/90 px-3 py-1 text-sm ${upright || scoreBelow ? 'bottom-2' : 'top-2'}`}>{score}</p>}
      {syncing && !finishing && <SyncPanel output={output} value={delay} onChange={sound.changeDelay} onClose={() => setSyncing(false)} />}
      {barShown && !upright && <div role="group" aria-label="이동" className={`absolute bottom-2 left-2 ${scoreBelow && listening ? 'right-36' : 'right-2'} z-20 flex min-h-12 items-center gap-3 rounded-xl bg-brand-950/90 px-4 text-sm tabular-nums`}>{seekRow(controls)}</div>}
      {barShown && upright && uprightBars(controls, { title: view.song.title, score: listening ? score : null, onTouch: bar.wake })}
    </div>
    {!upright && <div className="flex flex-col items-center justify-between py-2">
      {keyButtons(controls, false)}
      <div className="flex flex-col gap-1">{transportButtons(controls)}</div>
    </div>}
  </section>
}
