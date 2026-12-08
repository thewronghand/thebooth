import { Button, Modal } from '@thewrong/ui'
import { FileMusic, Upload } from 'lucide-react'
import { useRef, useState, type DragEvent } from 'react'
import { isSourceFile, SOURCE_EXTENSIONS } from '@/features/songs/songSetup'
import { errorMessage, type Api, type Song } from '@/lib/api'
import { bridge } from '@/lib/bridge'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import type { RegisterLeaveGuard } from './leaveGuards'
import { ProjectFileLabel, type ProjectStatus } from './projectSave'

interface Props { api: Api; song: Song; visible: boolean; project: ProjectStatus; onBack: () => void; onSaved: (song: Song) => void; registerLeaveGuard?: RegisterLeaveGuard }

function allowDrop(event: DragEvent<HTMLElement>): void { event.preventDefault(); event.stopPropagation() }

export function SourceEmpty({ api, song, visible, project, onBack, onSaved, registerLeaveGuard }: Props) {
  const [open, setOpen] = useState(true)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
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
  function reopen(): void {
    setError(null)
    setOpen(true)
  }
  function drop(event: DragEvent<HTMLElement>): void {
    allowDrop(event)
    if (busy.current) return
    const file = event.dataTransfer.files[0]
    if (!file || !isSourceFile(file.name)) { setError('지원하는 오디오·영상 파일을 놓아 주세요.'); return }
    try {
      const path = bridge().pathForFile(file)
      if (path) void put(path)
      else setError('파일 경로를 확인할 수 없습니다.')
    } catch { setError('파일 경로를 확인할 수 없습니다.') }
  }
  return <div className="fixed inset-0 z-40 flex min-h-0 flex-col bg-slate-100 text-slate-900" onDragOver={allowDrop} onDrop={drop}>
    <header className="shrink-0 border-b bg-white px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="small" variant="secondary" appearance="outlined" disabled={pending} onClick={onBack}>← 시작 화면</Button>
        <h2 className="max-w-64 truncate font-bold">{song.title}</h2>
        <ProjectFileLabel status={project} />
      </div>
    </header>
    <section aria-label="음원 없음" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <span className="flex size-14 items-center justify-center rounded-2xl bg-brand-50 text-brand-600"><FileMusic size={28} aria-hidden="true" /></span>
      <p className="font-semibold">아직 음원이 없어요</p>
      <p className="text-sm text-slate-600">음원을 넣으면 만들기와 편집을 시작할 수 있어요. 이 화면에 파일을 끌어다 놓아도 돼요.</p>
      <Button disabled={pending} onClick={reopen}><Upload size={16} aria-hidden="true" />{pending ? '음원을 넣는 중…' : '음원 넣기'}</Button>
      {!open && error && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{error}</p>}
    </section>
    <Modal isOpen={visible && open} onClose={() => { if (!busy.current) setOpen(false) }} dismissible={!pending} title="음원 넣기" widthPx={460}>
      <div className="space-y-4 px-5 pb-5">
        <div className="flex flex-col items-center gap-3 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-6 py-10 text-center" onDragOver={allowDrop} onDrop={drop}>
          <FileMusic size={28} aria-hidden="true" className="text-slate-400" />
          <p className="font-semibold">음원 파일을 끌어다 놓거나 선택해 주세요</p>
          <p className="text-xs text-slate-500">{SOURCE_EXTENSIONS.join(' · ')}</p>
          <Button disabled={pending} onClick={() => void choose()}>{pending ? '음원을 넣는 중…' : '파일 선택'}</Button>
        </div>
        {error && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{error}</p>}
      </div>
    </Modal>
  </div>
}
