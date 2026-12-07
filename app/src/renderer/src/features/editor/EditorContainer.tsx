import { Button } from '@thewrong/ui'
import { useCallback, useRef, useState, type DragEvent } from 'react'
import { ExportModal } from '@/features/songs/ExportModal'
import { SongJobProgress } from '@/features/songs/SongJobProgress'
import { useSongController } from '@/features/songs/useSongController'
import { isSourceFile, SOURCE_EXTENSIONS } from '@/features/songs/songSetup'
import { errorMessage, type Api, type Song } from '@/lib/api'
import { isTerminal } from '@/lib/jobEvents'
import { useModels } from '@/lib/modelsContext'
import { EditorScreen, type TasteBridge } from './EditorScreen'
import type { RegisterLeaveGuard } from './leaveGuards'
import { MakeModal } from './MakeModal'
import { ProjectFileLabel, projectStatus, useProjectSave, type ProjectStatus, type RegisterProject } from './projectSave'
import { bridge } from '@/lib/bridge'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useUnmount } from '@/hooks/useUnmount'

function makePriorOf(song: Song): string | null {
  return song.job?.kind === 'make' ? null : song.last_job?.id ?? null
}

interface Props {
  api: Api; id: string; visible: boolean; onBack: () => void; onPrepare: () => void; registerLeaveGuard?: RegisterLeaveGuard
  firstMakes?: Set<string>
  /** 곡을 불러오면 .booth 저장 손잡이를 App에 등록한다(메뉴 저장·떠나기 확인·창 닫기용). */
  registerProject?: RegisterProject
  /**
   * 저장 상태(경로·제목·dirty)가 바뀌면 알린다. App이 창 제목·문서 편집 표시·닫기 가로채기를 맞춘다.
   * 곡을 불러오기 전·불러오지 못했을 때와 언마운트 때는 null(이전 프로젝트 상태가 창에 남지 않게).
   */
  onProjectStatus?: (status: ProjectStatus | null) => void
}

export function EditorContainer(props: Props) {
  const { registerProject, onProjectStatus } = props
  // 저장 상태는 곡 상세(편집 응답·재조회·저장 응답)의 project_state를 따른다. 따로 묻지 않는다.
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
  // 새로 만들기로 연 음원 없는 프로젝트: 음원을 넣기 전에는 만들기 창·편집기를 띄우지 않는다.
  if (!session.song.source) return <SourceEmpty api={props.api} song={session.song} project={status} onBack={props.onBack} onSaved={session.setSong} registerLeaveGuard={props.registerLeaveGuard} />
  return <EditorContent {...props} key={session.song.id} song={session.song} session={session} project={status} />
}

function EditorContent({ api, visible, onBack, onPrepare, firstMakes, registerLeaveGuard, song, session, project }: Props & { song: Song; session: ReturnType<typeof useSongController>; project: ProjectStatus }) {
  const initial = song.status.separation === 'none' && song.status.notes === 'none'
  const activeMake = song.job?.kind === 'make'
  const [firstMakePending] = useState(() => firstMakes?.has(song.id) ?? false)
  const [firstMake, setFirstMake] = useState(() => initial || firstMakePending)
  if (initial && !firstMake) setFirstMake(true)
  else if (firstMake && !activeMake && !initial) setFirstMake(false)
  useUnmount(() => { if (firstMake) firstMakes?.add(song.id); else firstMakes?.delete(song.id) })
  const [firstMakeMandatory, setMandatory] = useState(() => initial || (firstMakePending && activeMake))
  const [makeOpen, setMakeOpen] = useState(() => initial || activeMake)
  const mandatory = initial || firstMakeMandatory
  const showMake = initial || makeOpen
  const [exportOpen, setExportOpen] = useState(false)
  const alignmentFailure = song.last_job?.kind === 'make' && song.last_job.status === 'failed' && song.last_job.detail?.kind === 'alignment' ? song.last_job.detail : null
  const needsLyricsAttention = Boolean(song.alignment_issues?.failed_blocks?.some((number) => !song.alignment_issues?.resolved_blocks?.includes(number)) || alignmentFailure)
  const [focusLyrics, setFocusLyrics] = useState(() => firstMakePending && !activeMake && !initial && needsLyricsAttention ? 1 : 0)
  const { models, error: modelsError, pullJobs, setPullJob, forgetPullJob, refresh: refreshModels } = useModels()
  // 맛보기 기본 구간은 Modal을 여는 순간의 편집기 재생 위치·곡 길이로 정한다.
  const tasteBridge = useRef<TasteBridge | null>(null)
  const registerTasteBridge = useCallback((bridge: TasteBridge) => {
    tasteBridge.current = bridge
    return () => { if (tasteBridge.current === bridge) tasteBridge.current = null }
  }, [])
  const [makePlayhead, setMakePlayhead] = useState<{ position: number; duration: number } | undefined>(undefined)
  const busy = session.pending || Boolean(song.job && song.job.kind !== 'proxy')
  const timingSnapshot = session.snapshot && session.snapshot.kind !== 'proxy' && isTerminal(session.snapshot.status) ? session.snapshot : song.last_job && isTerminal(song.last_job.status) ? song.last_job : null
  const finished = useCallback((attention: boolean) => { setMakeOpen(false); setMandatory(false); setFirstMake(false); if (attention) setFocusLyrics((value) => value + 1) }, [])
  const [makePrior, setMakePrior] = useState(() => makePriorOf(song))
  const [makeShown, setMakeShown] = useState(showMake)
  let prior = makePrior
  if (makeShown !== showMake) { setMakeShown(showMake); if (showMake) { prior = makePriorOf(song); setMakePrior(prior) } }
  const snapshot = session.snapshot
  const doneJob = showMake && snapshot?.kind === 'make' && snapshot.status === 'done' && snapshot.id !== prior && song.last_job?.id === snapshot.id ? snapshot.id : null
  const [handledDone, setHandledDone] = useState<string | null>(null)
  if (doneJob && doneJob !== handledDone) {
    setHandledDone(doneJob)
    finished(Boolean(song.alignment_issues?.failed_blocks?.some((number) => !song.alignment_issues?.resolved_blocks?.includes(number))))
  }
  return <>
    <EditorScreen api={api} song={song} visible={visible} busy={busy} makeOpen={showMake} exportOpen={exportOpen} initialIndex={null} reloadKey={timingSnapshot ? `${timingSnapshot.id}:${timingSnapshot.status}` : null} jobProgress={session.jobId && session.jobKind ? <SongJobProgress state={session.job} fallback={session.snapshot} compact onCancel={() => void session.cancel()} /> : null} jobError={session.error} alignmentFailure={alignmentFailure} onBack={onBack} onSaved={session.setSong} onChanged={() => void session.refresh()} onMake={() => session.start('make')} onStartProxy={session.startProxy} onOpenMake={() => { const bridge = tasteBridge.current; setMakePlayhead(bridge ? { position: bridge.position, duration: bridge.duration } : undefined); setMandatory(false); setMakeOpen(true) }} registerTasteBridge={registerTasteBridge} onOpenExport={() => setExportOpen(true)} focusLyricsToken={focusLyrics} registerLeaveGuard={registerLeaveGuard} project={project} />
    {showMake && <MakeModal api={api} song={song} models={models} modelsError={modelsError} modelPull={{ jobs: pullJobs, onJob: setPullJob, onForget: forgetPullJob, refresh: refreshModels }} visible={visible} mandatory={mandatory} pending={session.pending} error={session.error} snapshot={session.snapshot} job={session.job} onSaved={session.setSong} onUpdate={(settings) => session.update({ make_settings: settings })} onMake={() => session.start('make')} onCancel={() => void session.cancel()} onClose={() => setMakeOpen(false)} onBack={onBack} onPrepare={onPrepare} onFinished={finished} playhead={makePlayhead} onBeforeTaste={() => tasteBridge.current?.pause()} registerLeaveGuard={registerLeaveGuard} />}
    {exportOpen && <ExportModal song={song} models={models} busy={session.pending || Boolean(song.job && song.job.kind !== 'proxy' && song.job.kind !== 'export')} visible={visible} error={session.error} job={session.job} snapshot={session.snapshot} variants={session.variants} onClose={() => setExportOpen(false)} onPrepare={onPrepare} onCancel={() => void session.cancel()} onExport={(form) => session.start('export', form)} api={api} />}
  </>
}

/** 음원 없는 프로젝트의 빈 편집기. 음원을 고르거나 끌어다 놓으면 PUT /songs/{id}/source 후 편집기로 바뀐다. */
function SourceEmpty({ api, song, project, onBack, onSaved, registerLeaveGuard }: { api: Api; song: Song; project: ProjectStatus; onBack: () => void; onSaved: (song: Song) => void; registerLeaveGuard?: RegisterLeaveGuard }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  // 음원을 넣는 중에는 "← 시작 화면" 버튼이 꺼져 있다. 메뉴(새로 만들기·열기·닫기)로 떠날 때도 같은 이유로 막는다.
  useAbortableEffect((signal) => {
    const unregister = registerLeaveGuard?.({ ask: async () => busy.current ? { blocked: '음원을 넣는 중이라 지금은 이동할 수 없어요. 끝난 뒤 다시 시도해 주세요.' } : true, busy: () => busy.current })
    if (unregister) signal.addEventListener('abort', () => unregister())
  }, [registerLeaveGuard])
  async function put(path: string): Promise<void> {
    if (busy.current) return
    busy.current = true; setPending(true); setError(null)
    try { onSaved(await api.setSource(song.id, path)) }
    catch (reason) { setError(errorMessage(reason, '음원을 넣지 못했습니다.')) }
    finally { busy.current = false; setPending(false) }
  }
  async function choose(): Promise<void> {
    if (busy.current) return
    try {
      const path = await bridge().openFile({ title: '음원 파일 선택', filters: [{ name: '오디오·영상 파일', extensions: SOURCE_EXTENSIONS }] })
      if (path) await put(path)
    } catch { setError('파일을 선택하지 못했습니다.') }
  }
  function drop(event: DragEvent<HTMLElement>): void {
    event.preventDefault(); event.stopPropagation()
    if (busy.current) return
    const file = event.dataTransfer.files[0]
    if (!file || !isSourceFile(file.name)) { setError('지원하는 오디오·영상 파일을 놓아 주세요.'); return }
    try {
      const path = bridge().pathForFile(file)
      if (path) void put(path)
      else setError('파일 경로를 확인할 수 없습니다.')
    } catch { setError('파일 경로를 확인할 수 없습니다.') }
  }
  return <section className="mt-2 space-y-6">
    <div className="flex items-center gap-3"><Button size="small" variant="secondary" appearance="outlined" disabled={pending} onClick={onBack}>← 시작 화면</Button><h2 className="truncate text-xl font-bold">{song.title}</h2><ProjectFileLabel status={project} /></div>
    <div className="flex flex-col items-center gap-4 rounded-2xl border-2 border-dashed border-slate-300 bg-white px-8 py-16 text-center" onDragOver={(event) => { event.preventDefault(); event.stopPropagation() }} onDrop={drop}>
      <p className="font-semibold">음원 파일을 끌어다 놓거나 선택해 주세요</p>
      <p className="text-sm text-slate-500">{SOURCE_EXTENSIONS.join(' · ')}</p>
      <Button disabled={pending} onClick={() => void choose()}>{pending ? '음원을 넣는 중…' : '음원 선택'}</Button>
    </div>
    {error && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{error}</p>}
  </section>
}
