import { Button, Slider, UnstyledButton } from '@thewrong/ui'
import { useState } from 'react'
import { ProgressBar } from '@/components/ProgressBar'
import { Spinner } from '@/components/Spinner'
import { TruncatedText } from '@/components/TruncatedText'
import { useConfirm } from '@/components/useConfirm'
import { PLAYBACK_KEYS_HINT, usePlaybackKeys } from '@/features/editor/playbackKeys'
import { SeekBar } from '@/features/editor/SeekBar'
import { formatTime } from '@/features/editor/timeFormat'
import { IconAction } from '@/features/songs/IconAction'
import { outputPathParts, revealLabel } from '@/features/songs/songOutput'
import { useLatestRef } from '@/hooks/useLatestRef'
import type { Api, JobSnapshot, Song } from '@/lib/api'
import { bridge } from '@/lib/bridge'
import { VOCALS_SKIPPED, type FinalScore, Leaning, Line } from './finalScore'
import { isUnsaved, type KeptRecording } from './recordingStore'
import { useRecordingExport } from './useRecordingExport'
import { useReplay } from './useReplay'
import { useResult, type Result } from './useResult'

const VOICE_RANGE_DB = 12
const STAGES: Partial<Record<string, string>> = { clean: '목소리를 골라내는 중', pitch: '음높이를 읽는 중', mix: '반주와 합치는 중' }
const LEANINGS: Record<Exclude<Leaning, null>, string> = { high: '음이 높음', low: '음이 낮음' }
const percent = (value: number) => `${Math.round(value * 100)}%`
const voiceLabel = (db: number) => `${db > 0 ? '+' : ''}${db} dB`

interface Props {
  api: Api
  song: Song
  recording: KeptRecording
  lines: readonly Line[]
  keysEnabled: boolean
  onDiscard: () => void
  onAgain: () => void
}

export function ResultScreen({ api, song, recording, lines, keysEnabled, onDiscard, onAgain }: Props) {
  const scoring = useResult(api, song, recording, lines)
  const { confirm, dialog } = useConfirm()
  async function leave(next: () => void, question: string, action: string): Promise<void> {
    if (!isUnsaved(recording) || await confirm({ title: '녹음 버리기', message: `내보내지 않은 녹음을 버리고 ${question}`, action })) next()
  }
  const actions = <>
    <IconAction label="다시 부르기" icon="mic" showLabel inverse onClick={() => void leave(onAgain, '다시 부를까요?', '버리고 다시 부르기')} />
    <IconAction label="버리기" icon="trash" showLabel inverse onClick={() => void leave(onDiscard, '연습 화면으로 돌아갈까요?', '버리기')} />
  </>
  return <>
    {dialog}
    {scoring.state === 'ready'
      ? <ReadyResult api={api} song={song} recording={recording} result={scoring.result} keysEnabled={keysEnabled} actions={actions} />
      : <>
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
          {scoring.state === 'working'
            ? <Working snapshot={scoring.snapshot} onCancel={scoring.cancel} />
            : <>
              {scoring.message === null ? <p role="status">점수 계산을 취소했습니다.</p> : <p role="alert" className="text-rose-300">{scoring.message}</p>}
              <Button type="button" onClick={scoring.retry}>다시 계산</Button>
            </>}
        </div>
        <div className="flex shrink-0 justify-end gap-2 px-4 pb-4">{actions}</div>
      </>}
  </>
}

function Working({ snapshot, onCancel }: { snapshot: JobSnapshot | null; onCancel: () => void }) {
  const queued = snapshot?.status === 'queued'
  const stopping = snapshot?.cancel_requested ?? false
  const doing = stopping ? '취소하는 중' : queued ? '앞선 작업이 끝나기를 기다리는 중' : STAGES[snapshot?.stage ?? ''] ?? '점수를 계산하는 중'
  return <>
    <p role="status" className="flex items-center gap-2"><Spinner className="[--color-primary-fg:white]" />{doing}</p>
    <div className="w-72"><ProgressBar value={snapshot?.progress ?? null} label="점수 계산 진행률" /></div>
    <Button type="button" variant="secondary" disabled={!snapshot || stopping} onClick={onCancel}>취소</Button>
  </>
}

function ReadyResult({ api, song, recording, result: { analysis, final }, keysEnabled, actions }: { api: Api; song: Song; recording: KeptRecording; result: Result; keysEnabled: boolean; actions: React.ReactNode }) {
  const replay = useReplay(api, song.id, recording.id, analysis)
  const exporting = useRecordingExport(api, song, recording)
  const [showError, setShowError] = useState<string | null>(null)
  const { position, duration, playing } = replay
  const latest = useLatestRef({ playback: { playable: true, duration, now: replay.now, toggle: replay.toggle, beginSeek: replay.beginSeek, moveSeek: replay.moveSeek, endSeek: replay.endSeek } })
  usePlaybackKeys(keysEnabled, latest)
  const error = replay.error ?? exporting.error ?? showError
  async function show(path: string): Promise<void> {
    try { await bridge().showInFolder(path); setShowError(null) } catch { setShowError('파일 위치를 열 수 없습니다.') }
  }
  return <>
    <Score final={final} cut={recording.cut} at={position + analysis.start} onPlay={(start) => replay.play(Math.max(0, start - analysis.start))} />
    <div role="group" aria-label="녹음 조작" className="flex shrink-0 flex-col gap-2 px-4 pb-4">
      <div className="flex items-center gap-3 text-sm tabular-nums">
        <span>{formatTime(analysis.start + position)}</span>
        <SeekBar position={position} duration={duration} origin={analysis.start} onBegin={replay.beginSeek} onMove={replay.moveSeek} onEnd={replay.endSeek} />
        <span>{formatTime(analysis.start + duration)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <IconAction label={playing ? '일시 정지' : '다시 듣기'} icon={playing ? 'pause' : 'play'} primary inverse large keyshortcuts="Space" description={PLAYBACK_KEYS_HINT} onClick={replay.toggle} />
        <div className="flex items-center gap-2 px-2 text-sm">
          <span id="recorded-voice">목소리 크기</span>
          <Slider aria-labelledby="recorded-voice" className="w-32" min={-VOICE_RANGE_DB} max={VOICE_RANGE_DB} step={1} snapPoints={[0]} value={replay.voiceDb} valueTooltip formatValue={voiceLabel} onValueChange={replay.setVoice} />
        </div>
        <div className="min-w-0 flex-1 text-sm not-empty:min-w-56">
          {error ? <p role="alert" className="text-rose-300">{error}</p>
            : exporting.busy ? <p role="status" className="flex items-center gap-2"><Spinner className="[--color-primary-fg:white]" />내보내는 중</p>
              : recording.exported !== null && <div role="status" className="flex items-center gap-2"><TruncatedText text={outputPathParts(recording.exported).name} className="min-w-0" /><Button type="button" appearance="link" color="inherit" className="shrink-0" onClick={() => void show(recording.exported!)}>{revealLabel(bridge().platform)}</Button></div>}
        </div>
        {actions}
        <IconAction label="내보내기" icon="export" showLabel primary inverse disabled={exporting.busy} description="반주와 목소리를 합쳐 MP3로 내보냅니다." onClick={() => void exporting.start(replay.voiceDb)} />
      </div>
    </div>
  </>
}

function CutNotice() {
  return <p role="status" className="break-keep text-center text-xs text-amber-200">녹음을 저장하지 못한 뒷부분은 빠졌습니다.</p>
}

function Score({ final, cut, at, onPlay }: { final: FinalScore; cut: boolean; at: number; onPlay: (start: number) => void }) {
  if ('refusal' in final) return <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
    <p className="text-sm text-brand-200">최종 점수</p>
    <p className="text-6xl font-bold">–</p>
    <p role="status" className="max-w-md break-keep">{final.refusal}</p>
    {cut && <CutNotice />}
  </div>
  const { score, share, sections, vocalsSkipped } = final
  const facts = [['음정', percent(score.pitch)], ['박자', percent(score.rhythm)], ['부른 만큼', percent(share)]]
  return <div className="flex min-h-0 flex-1 gap-6 p-4">
    <div className="flex w-48 shrink-0 flex-col items-center justify-center gap-5">
      <div className="text-center"><p className="text-sm text-brand-200">최종 점수</p><output aria-label="최종 점수" className="text-7xl font-bold tabular-nums">{score.value}</output></div>
      <dl className="w-36 space-y-2 text-sm">{facts.map(([name, value]) => <div key={name} className="flex justify-between"><dt className="text-brand-200">{name}</dt><dd className="font-bold tabular-nums">{value}</dd></div>)}</dl>
      {cut && <CutNotice />}
      {vocalsSkipped && <p role="status" className="break-keep text-center text-xs text-amber-200">{VOCALS_SKIPPED}</p>}
    </div>
    <ol aria-label="구간별 결과" className="min-h-0 min-w-0 flex-1 space-y-1 overflow-y-auto rounded-xl border border-brand-700 bg-black/20 p-2">
      {sections.map((section) => {
        const current = at >= section.start && at < section.end
        const name = section.text ?? `${formatTime(section.start)} – ${formatTime(section.end)}`
        return <li key={section.start}><UnstyledButton type="button" aria-label={`${name}부터 듣기`} aria-current={current || undefined} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white ${current ? 'bg-white/15' : ''}`} onClick={() => onPlay(section.start)}>
          <span className="w-14 shrink-0 tabular-nums text-brand-200">{formatTime(section.start)}</span>
          <span className="min-w-0 flex-1 truncate">{section.text ?? ''}</span>
          {section.leaning && <span className="shrink-0 rounded-full bg-amber-300 px-2 py-0.5 text-xs font-semibold text-slate-900">{LEANINGS[section.leaning]}</span>}
          {section.score ? <span className="w-8 shrink-0 text-right font-bold tabular-nums">{section.score.value}</span> : <span className="shrink-0 text-brand-300">안 부름</span>}
        </UnstyledButton></li>
      })}
    </ol>
  </div>
}
