import { Button } from '@thewrong/ui'
import { useState } from 'react'
import { ProgressBar } from '@/components/ProgressBar'
import { Spinner } from '@/components/Spinner'
import { useConfirm } from '@/components/useConfirm'
import { SeekBar } from '@/features/editor/SeekBar'
import type { PracticeFile } from '@/features/practice/file/practiceFile'
import type { FinalScore } from '@/features/practice/recording/finalScore'
import { isUnsaved, type KeptRecording } from '@/features/practice/recording/recordingStore'
import type { ReplaySource } from '@/features/practice/recording/replayPlayer'
import { NoScore, ScoreFacts, ScoreNotices, ScoreTotal, SectionList } from '@/features/practice/recording/ScoreParts'
import { useReplay } from '@/features/practice/recording/useReplay'
import { VoiceSlider } from '@/features/practice/recording/VoiceSlider'
import { IconAction } from '@/features/songs/IconAction'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { clockTime } from '@/phone/clockTime'
import { stage, stopWith } from '@/phone/native'
import { PhoneModal } from '@/phone/PhoneModal'
import { useBackButton } from '@/phone/useBackButton'
import { dropQuestion, LEAVE_QUESTION } from './dropQuestion'
import type { SongResult, Stage } from './songResult'
import { useSongExport } from './useSongExport'
import { useSongResult } from './useSongResult'

const STAGES: Record<Stage, string> = { clean: '목소리를 골라내는 중', pitch: '음높이를 읽는 중', mix: '반주와 합치는 중' }
const FAILED = '점수를 계산하지 못했습니다.'
const SOUND_BUSY = '다른 앱이 소리를 쓰고 있어 재생할 수 없습니다.'

interface Props { file: PracticeFile; recording: KeptRecording; onBack: () => void; onDiscard: () => void; onAgain: () => void }

export function PhoneResult({ file, recording, onBack, onDiscard, onAgain }: Props) {
  const scoring = useSongResult(file, recording)
  const { confirm, cancel, asking, dialog } = useConfirm(PhoneModal)
  async function leave(next: () => void, question: ReturnType<typeof dropQuestion>): Promise<void> {
    if (!isUnsaved(recording) || await confirm(question)) next()
  }
  const back = () => void leave(onBack, LEAVE_QUESTION)
  useBackButton(true, back)
  useBackButton(asking, cancel)
  const actions = <>
    <IconAction label="다시 부르기" icon="mic" showLabel inverse touch onClick={() => void leave(onAgain, dropQuestion('다시 부를까요?', '버리고 다시 부르기'))} />
    <IconAction label="버리기" icon="trash" inverse touch onClick={() => void leave(onDiscard, dropQuestion('부르기 화면으로 돌아갈까요?', '버리기'))} />
  </>
  return <section aria-label="부른 결과" className="flex h-full flex-col bg-brand-950 pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]">
    {dialog}
    <header className="flex shrink-0 items-center gap-1 px-2">
      <IconAction label="곡 목록" icon="back" inverse touch onClick={back} />
      <h1 className="min-w-0 flex-1 truncate font-bold">{file.title}</h1>
      {actions}
    </header>
    {scoring.state === 'ready'
      ? <Ready file={file} recording={recording} result={scoring.result} />
      : <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        {scoring.state === 'working' ? <>
          <Awake />
          <p role="status" className="flex items-center gap-2"><Spinner className="[--color-primary-fg:white]" />{STAGES[scoring.stage]}</p>
          <div className="w-64"><ProgressBar value={scoring.progress} label="점수 계산 진행률" /></div>
          <Button type="button" variant="secondary" size="large" onClick={scoring.cancel}>취소</Button>
        </> : <>
          {scoring.failed ? <p role="alert" className="text-rose-300">{FAILED}</p> : <p role="status">점수 계산을 취소했습니다.</p>}
          <Button type="button" size="large" onClick={scoring.retry}>다시 계산</Button>
        </>}
      </div>}
  </section>
}

function Awake() {
  useAbortableEffect((signal) => {
    void stage.keepAwake({ on: true })
    signal.addEventListener('abort', () => { void stage.keepAwake({ on: false }) })
  }, [])
  return null
}

function replayOf({ duration, mix: { backing, voice, gains } }: SongResult): ReplaySource {
  return {
    duration, gains,
    read: async (track, frame, frames) => track === 'backing' ? backing.slice(frame * 2, (frame + frames) * 2).buffer : voice.slice(frame, frame + frames).buffer
  }
}

function Ready({ file, recording, result }: { file: PracticeFile; recording: KeptRecording; result: SongResult }) {
  const replay = useReplay(replayOf(result))
  const exporting = useSongExport(file, recording, result)
  const [busy, setBusy] = useState(false)
  const { final, start } = result
  const { position, duration, playing } = replay
  const latest = useLatestRef(replay)
  useAbortableEffect((signal) => {
    const pause = () => { if (!signal.aborted) latest.current.pause() }
    stopWith(signal, stage.addListener('interrupted', pause))
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause() }, { signal })
    signal.addEventListener('abort', () => { void stage.releaseSound() })
  }, [latest])
  async function play(at: number): Promise<void> {
    const { granted } = await stage.claimSound()
    setBusy(!granted)
    if (granted && !document.hidden) replay.play(at)
  }
  const error = replay.error ?? exporting.error ?? (busy ? SOUND_BUSY : null)
  const working = exporting.progress !== null
  return <>
    {(playing || working) && <Awake />}
    <Score final={final} cut={recording.cut} at={position + start} onPlay={(at) => void play(Math.max(0, at - start))} />
    <div role="group" aria-label="녹음 조작" className="flex shrink-0 flex-col gap-1 px-4 pb-2">
      {error && <p role="alert" className="py-1 text-sm text-rose-300">{error}</p>}
      {(working || exporting.saved) && <div className="flex min-h-12 items-center gap-2 text-sm">
        {working ? <><span role="status" className="shrink-0">내보내는 중</span><div className="min-w-0 flex-1"><ProgressBar value={exporting.progress} label="내보내기 진행률" /></div></>
          : exporting.saved && <><p role="status" className="min-w-0 flex-1 truncate">{`음악/thebooth에 저장: ${exporting.saved.name}`}</p><IconAction label="공유" icon="share" inverse touch onClick={exporting.share} /></>}
      </div>}
      <div className="flex flex-col gap-1 landscape:flex-row landscape:flex-wrap landscape:items-center landscape:gap-x-4">
        <div className="flex min-w-0 flex-1 items-center gap-3 text-sm tabular-nums landscape:min-w-min landscape:grow-999">
          <IconAction label={playing ? '일시 정지' : '다시 듣기'} icon={playing ? 'pause' : 'play'} primary inverse touch onClick={() => { if (playing) replay.pause(); else void play(position >= duration ? 0 : position) }} />
          <span>{clockTime(start + position)}</span>
          <SeekBar position={position} duration={duration} origin={start} onBegin={replay.beginSeek} onMove={replay.moveSeek} onEnd={replay.endSeek} />
          <span>{clockTime(start + duration)}</span>
        </div>
        <div className="flex items-center gap-3 text-sm landscape:grow">
          <VoiceSlider className="h-12 min-w-20 flex-1 landscape:w-28" value={replay.voiceDb} onChange={replay.setVoice} />
          <IconAction label="내보내기" icon="export" showLabel inverse touch disabled={working} onClick={() => exporting.start(replay.voiceDb)} />
        </div>
      </div>
    </div>
  </>
}

function Score({ final, cut, at, onPlay }: { final: FinalScore; cut: boolean; at: number; onPlay: (start: number) => void }) {
  if ('refusal' in final) return <NoScore refusal={final.refusal} cut={cut} />
  return <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-2 landscape:flex-row landscape:gap-6">
    <div className="ui-scrollbar flex shrink-0 flex-col items-center justify-center-safe gap-2 landscape:w-44 landscape:overflow-y-auto">
      <div className="flex w-full items-center justify-center gap-8 landscape:flex-col landscape:gap-3">
        <ScoreTotal value={final.score.value} />
        <ScoreFacts scored={final} className="w-36 space-y-2 text-sm landscape:space-y-1" />
      </div>
      <ScoreNotices cut={cut} vocalsSkipped={final.vocalsSkipped} />
    </div>
    <SectionList sections={final.sections} at={at} onPlay={onPlay} className="min-h-12" />
  </div>
}
