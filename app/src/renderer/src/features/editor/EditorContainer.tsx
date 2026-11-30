import { Button } from '@thewrong/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ExportModal } from '@/features/songs/ExportModal'
import { SongJobProgress } from '@/features/songs/SongJobProgress'
import { useSongController } from '@/features/songs/useSongController'
import type { Api, Song } from '@/lib/api'
import { isTerminal } from '@/lib/jobEvents'
import { useModels } from '@/lib/modelsContext'
import { EditorScreen, type TasteBridge } from './EditorScreen'
import { MakeModal } from './MakeModal'

interface Props { api: Api; id: string; visible: boolean; onBack: () => void; onPrepare: () => void; firstMakePending?: boolean; onFirstMake?: () => void; onFirstMakeDone?: () => void }

export function EditorContainer(props: Props) {
  const session = useSongController(props.api, props.id)
  if (!session.song) return <section className="mt-8 space-y-4"><Button variant="secondary" appearance="outlined" onClick={props.onBack}>목록으로</Button><p className="text-sm text-slate-600">{session.error ?? '곡을 불러오는 중…'}</p></section>
  return <EditorContent {...props} key={session.song.id} song={session.song} session={session} />
}

function EditorContent({ api, visible, onBack, onPrepare, firstMakePending, onFirstMake, onFirstMakeDone, song, session }: Props & { song: Song; session: ReturnType<typeof useSongController> }) {
  const initial = song.status.separation === 'none' && song.status.notes === 'none'
  const activeMake = song.job?.kind === 'make'
  const [firstMakeMandatory, setMandatory] = useState(() => initial || Boolean(firstMakePending && activeMake))
  const [makeOpen, setMakeOpen] = useState(() => initial || activeMake)
  const mandatory = initial || firstMakeMandatory
  const showMake = initial || makeOpen
  const [exportOpen, setExportOpen] = useState(false)
  const alignmentFailure = song.last_job?.kind === 'make' && song.last_job.status === 'failed' && song.last_job.detail?.kind === 'alignment' ? song.last_job.detail : null
  const needsLyricsAttention = Boolean(song.alignment_issues?.failed_blocks?.some((number) => !song.alignment_issues?.resolved_blocks?.includes(number)) || alignmentFailure)
  const [focusLyrics, setFocusLyrics] = useState(() => firstMakePending && !activeMake && !initial && needsLyricsAttention ? 1 : 0)
  const { models, error: modelsError, refresh: refreshModels } = useModels()
  // 맛보기 기본 구간은 Modal을 여는 순간의 편집기 재생 위치·곡 길이로 정한다.
  const tasteBridge = useRef<TasteBridge | null>(null)
  const [makePlayhead, setMakePlayhead] = useState<{ position: number; duration: number } | undefined>(undefined)
  const busy = session.pending || Boolean(song.job && song.job.kind !== 'proxy')
  const timingSnapshot = session.snapshot && session.snapshot.kind !== 'proxy' && isTerminal(session.snapshot.status) ? session.snapshot : song.last_job && isTerminal(song.last_job.status) ? song.last_job : null
  useEffect(() => { if (initial) onFirstMake?.() }, [initial, onFirstMake])
  useEffect(() => { if (firstMakePending && !activeMake && !initial) onFirstMakeDone?.() }, [firstMakePending, activeMake, initial, onFirstMakeDone])
  const finished = useCallback((attention: boolean) => { setMakeOpen(false); setMandatory(false); onFirstMakeDone?.(); if (attention) setFocusLyrics((value) => value + 1) }, [onFirstMakeDone])
  return <>
    <EditorScreen api={api} song={song} visible={visible} busy={busy} makeOpen={showMake} exportOpen={exportOpen} initialIndex={null} reloadKey={timingSnapshot ? `${timingSnapshot.id}:${timingSnapshot.status}` : null} jobProgress={session.jobId && session.jobKind ? <SongJobProgress state={session.job} fallback={session.snapshot} compact onCancel={() => void session.cancel()} /> : null} jobError={session.error} alignmentFailure={alignmentFailure} onBack={onBack} onSaved={session.setSong} onChanged={() => void session.refresh()} onMake={() => session.start('make')} onStartProxy={session.startProxy} onOpenMake={() => { const bridge = tasteBridge.current; setMakePlayhead(bridge ? { position: bridge.position, duration: bridge.duration } : undefined); setMandatory(false); setMakeOpen(true) }} onTasteBridge={(bridge) => { tasteBridge.current = bridge }} onOpenExport={() => setExportOpen(true)} focusLyricsToken={focusLyrics} />
    {showMake && <MakeModal api={api} song={song} models={models} modelsError={modelsError} visible={visible} mandatory={mandatory} pending={session.pending} error={session.error} snapshot={session.snapshot} job={session.job} onSaved={session.setSong} onUpdate={(settings) => session.update({ make_settings: settings })} onMake={() => session.start('make')} onCancel={() => void session.cancel()} onClose={() => setMakeOpen(false)} onBack={onBack} onPrepare={onPrepare} onFinished={finished} playhead={makePlayhead} onBeforeTaste={() => tasteBridge.current?.pause()} onModelsChanged={refreshModels} />}
    {exportOpen && <ExportModal song={song} models={models} busy={session.pending || Boolean(song.job && song.job.kind !== 'proxy' && song.job.kind !== 'export')} visible={visible} error={session.error} job={session.job} snapshot={session.snapshot} variants={session.variants} onClose={() => setExportOpen(false)} onPrepare={onPrepare} onCancel={() => void session.cancel()} onExport={(form) => session.start('export', form)} />}
  </>
}
