import { Button } from '@thewrong/ui'
import { useCallback, useRef, useState } from 'react'
import { ModalBoundary } from '@/features/errors/ModalBoundary'
import { useFfmpegPull } from '@/features/onboarding/useModelPulls'
import { ExportModal } from '@/features/songs/ExportModal'
import { AlignmentHelpModal } from '@/features/songs/AlignmentHelp'
import { SongJobProgress } from '@/features/songs/SongJobProgress'
import { finishedMakeId, isFirstMake, isMaking } from '@/features/songs/songLogic'
import { useSongController } from '@/features/songs/useSongController'
import type { AlignmentIssues, Api, Song } from '@/lib/api'
import { isTerminal } from '@/lib/jobEvents'
import { useModels } from '@/lib/modelsContext'
import type { RemakeTarget, TasteBridge } from './editorProps'
import { EditorScreen } from './EditorScreen'
import type { RegisterLeaveGuard } from './leaveGuards'
import { MakeModal } from './MakeModal'
import { projectStatus, useProjectSave, type ProjectStatus, type RegisterProject } from './projectSave'
import { RunningMakeGuard } from './RunningMakeGuard'
import { soundReady, soundStopped } from './soundState'
import { SourceEmpty } from './SourceEmpty'
import { useAlignWait, type MakeStarted } from './useAlignWait'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useUnmount } from '@/hooks/useUnmount'

interface Props {
  api: Api; id: string; visible: boolean; onBack: () => void; onPrepare: () => void; registerLeaveGuard?: RegisterLeaveGuard
  firstMakes?: Set<string>
  registerProject?: RegisterProject
  onSaveProject?: () => void
  onProjectStatus?: (status: ProjectStatus | null) => void
}

export function EditorContainer(props: Props) {
  const { registerProject, onProjectStatus } = props
  const session = useSongController(props.api, props.id, (song) => onProjectStatus?.(song ? projectStatus(song) : null))
  const project = useProjectSave(props.api, session.song, session.setSong, session.current)
  const status = session.song ? projectStatus(session.song) : null
  const loaded = status !== null
  useAbortableEffect((signal) => {
    if (!loaded || !registerProject) return
    const unregister = registerProject(project)
    signal.addEventListener('abort', unregister)
  }, [loaded, registerProject, project])
  useUnmount(() => onProjectStatus?.(null))
  if (!session.song || !status) return <section className="mt-8 space-y-4"><Button variant="secondary" appearance="outlined" onClick={props.onBack}>시작 화면으로</Button><p className="text-sm text-slate-600">{session.error ?? '곡을 불러오는 중…'}</p></section>
  if (!session.song.source) return <SourceEmpty api={props.api} song={session.song} visible={props.visible} project={status} onSaveProject={props.onSaveProject} onBack={props.onBack} onSaved={session.setSong} registerLeaveGuard={props.registerLeaveGuard} />
  return <EditorContent {...props} key={session.song.id} song={session.song} session={session} project={status} />
}

function EditorContent({ api, visible, onBack, onPrepare, onSaveProject, firstMakes, registerLeaveGuard, song, session, project }: Props & { song: Song; session: ReturnType<typeof useSongController>; project: ProjectStatus }) {
  const initial = isFirstMake(song)
  const activeMake = song.job?.kind === 'make'
  const [firstMakePending] = useState(() => firstMakes?.has(song.id) ?? false)
  const [firstMake, setFirstMake] = useState(() => initial || firstMakePending)
  if (initial && !firstMake) setFirstMake(true)
  else if (firstMake && !activeMake && !initial) setFirstMake(false)
  useUnmount(() => { if (firstMake) firstMakes?.add(song.id); else firstMakes?.delete(song.id) })
  const { make, ...alignWait } = useAlignWait(song, session)
  const [firstMakeModal, setFirstMakeModal] = useState(() => initial || (firstMakePending && activeMake))
  const [makeOpen, setMakeOpen] = useState(() => activeMake || (initial && !(alignWait.held && soundReady(song))))
  const [waitingSound, setWaitingSound] = useState(() => alignWait.held && initial && !soundReady(song))
  if (waitingSound && soundStopped(song)) setWaitingSound(false)
  else if (waitingSound && soundReady(song) && song.job?.kind !== 'prepare') { setWaitingSound(false); setMakeOpen(false) }
  const closeMake = () => { setMakeOpen(false); setWaitingSound(false) }
  async function makeInModal(): Promise<MakeStarted> {
    const started = await make()
    if (started === 'held') setWaitingSound(true)
    return started
  }
  const [remake, setRemake] = useState<RemakeTarget>('sound')
  const [exportOpen, setExportOpen] = useState(false)
  const [alignmentHelp, setAlignmentHelp] = useState<AlignmentIssues | null>(null)
  const alignmentFailure = song.last_job?.kind === 'make' && song.last_job.status === 'failed' && song.last_job.detail?.kind === 'alignment' ? song.last_job.detail : null
  const needsLyricsAttention = Boolean(song.alignment_issues?.failed_blocks?.some((number) => !song.alignment_issues?.resolved_blocks?.includes(number)) || alignmentFailure)
  const [focusLyrics, setFocusLyrics] = useState(() => firstMakePending && !activeMake && !initial && needsLyricsAttention ? 1 : 0)
  const { models, error: modelsError, pullJobs, setPullJob, forgetPullJob, refresh: refreshModels } = useModels()
  const ffmpeg = useFfmpegPull()
  const tasteBridge = useRef<TasteBridge | null>(null)
  const registerTasteBridge = useCallback((bridge: TasteBridge) => {
    tasteBridge.current = bridge
    return () => { if (tasteBridge.current === bridge) tasteBridge.current = null }
  }, [])
  const [makePlayhead, setMakePlayhead] = useState<{ position: number; duration: number } | undefined>(undefined)
  const [exportPlayhead, setExportPlayhead] = useState<{ position: number; duration: number } | undefined>(undefined)
  const busy = session.pending || Boolean(song.job && song.job.kind !== 'proxy')
  const timingSnapshot = session.snapshot && session.snapshot.kind !== 'proxy' && isTerminal(session.snapshot.status) ? session.snapshot : song.last_job && isTerminal(song.last_job.status) ? song.last_job : null
  const finished = useCallback((attention: boolean) => { setMakeOpen(false); setFirstMakeModal(false); setFirstMake(false); if (attention) setFocusLyrics((value) => value + 1) }, [])
  const [makePrior, setMakePrior] = useState(() => finishedMakeId(song))
  const [makeShown, setMakeShown] = useState(makeOpen)
  let prior = makePrior
  if (makeShown !== makeOpen) { setMakeShown(makeOpen); if (makeOpen) { prior = finishedMakeId(song); setMakePrior(prior) } }
  const snapshot = session.snapshot
  const runningMake = song.job && isMaking(song) && !(snapshot?.id === song.job.job_id && isTerminal(snapshot.status)) ? song.job.job_id : null
  const doneJob = (makeOpen || firstMake) && snapshot?.kind === 'make' && snapshot.status === 'done' && snapshot.id !== prior && song.last_job?.id === snapshot.id ? snapshot.id : null
  const [handledDone, setHandledDone] = useState<string | null>(null)
  if (doneJob && doneJob !== handledDone) {
    setHandledDone(doneJob)
    finished(Boolean(song.alignment_issues?.failed_blocks?.some((number) => !song.alignment_issues?.resolved_blocks?.includes(number))))
  }
  return <>
    <RunningMakeGuard job={runningMake} label={song.job?.kind === 'prepare' ? '곡 처리' : '만들기'} registerLeaveGuard={registerLeaveGuard} onCancel={(id) => void session.cancel(id)} />
    <EditorScreen api={api} song={song} visible={visible} busy={busy} makeOpen={makeOpen} exportOpen={exportOpen} initialIndex={null} reloadKey={timingSnapshot ? `${timingSnapshot.id}:${timingSnapshot.status}` : null} jobProgress={session.jobId && session.jobKind ? <SongJobProgress state={session.job} fallback={session.snapshot} compact onCancel={() => void session.cancel()} onAlignmentHelp={setAlignmentHelp} /> : null} jobError={session.error} alignmentFailure={alignmentFailure} helpOpen={alignmentHelp !== null} onAlignmentHelp={setAlignmentHelp} onBack={onBack} onSaved={session.setSong} onChanged={() => void session.refresh()} onMake={make} alignWait={alignWait} onStartProxy={session.startProxy} ffmpeg={ffmpeg} onOpenMake={(target = 'sound') => { const bridge = tasteBridge.current; setMakePlayhead(bridge ? { position: bridge.position, duration: bridge.duration } : undefined); setRemake(target); setFirstMakeModal(initial); setMakeOpen(true) }} registerTasteBridge={registerTasteBridge} onOpenExport={() => { const bridge = tasteBridge.current; setExportPlayhead(bridge ? { position: bridge.position, duration: bridge.duration } : undefined); setExportOpen(true) }} focusLyricsToken={focusLyrics} registerLeaveGuard={registerLeaveGuard} project={project} onSaveProject={onSaveProject} />
    {makeOpen && <ModalBoundary open={visible} onClose={closeMake}><MakeModal api={api} song={song} models={models} modelsError={modelsError} modelPull={{ jobs: pullJobs, onJob: setPullJob, onForget: forgetPullJob, refresh: refreshModels }} visible={visible} first={initial || firstMakeModal} remake={remake} pending={session.pending} error={session.error} snapshot={session.snapshot} job={session.job} onSaved={session.setSong} onUpdate={(settings) => session.update({ make_settings: settings })} alignWait={alignWait} waitingSound={waitingSound} onMake={makeInModal} onProcess={() => session.start('prepare')} onCancel={() => void session.cancel()} onClose={closeMake} onPrepare={onPrepare} onFinished={finished} onAlignmentHelp={setAlignmentHelp} playhead={makePlayhead} onBeforeTaste={() => tasteBridge.current?.pause()} registerLeaveGuard={registerLeaveGuard} /></ModalBoundary>}
    {exportOpen && <ModalBoundary open={visible} onClose={() => setExportOpen(false)}><ExportModal song={song} models={models} busy={session.pending || Boolean(song.job && song.job.kind !== 'proxy' && song.job.kind !== 'export')} visible={visible} error={session.error} job={session.job} snapshot={session.snapshot} variants={session.variants} onClose={() => setExportOpen(false)} onPrepare={onPrepare} onCancel={() => void session.cancel()} onExport={(form) => session.start('export', form)} api={api} playhead={exportPlayhead} onBeforePreview={() => tasteBridge.current?.pause()} onRetryProxy={() => void session.startProxy()} /></ModalBoundary>}
    <ModalBoundary open={visible && alignmentHelp !== null} onClose={() => setAlignmentHelp(null)}><AlignmentHelpModal failure={alignmentHelp} visible={visible} onClose={() => setAlignmentHelp(null)} /></ModalBoundary>
  </>
}
