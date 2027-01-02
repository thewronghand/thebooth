import { Button, Modal } from '@thewrong/ui'
import { useRef, useState, type DragEvent } from 'react'
import { PanelBoundary } from '@/features/errors/PanelBoundary'
import { FileMusic } from '@/components/icons'
import { useVideoWait } from '@/features/onboarding/useVideoWait'
import { isSourceFile, SOURCE_EXTENSIONS } from '@/features/songs/songSetup'
import { errorMessage, type Api, type Song } from '@/lib/api'
import { bridge } from '@/lib/bridge'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { EditorScreen } from './EditorScreen'
import type { RegisterLeaveGuard } from './leaveGuards'
import type { ProjectStatus } from './projectSave'

interface Props { api: Api; song: Song; visible: boolean; project: ProjectStatus; onBack: () => void; onSaveProject?: () => void; onSaved: (song: Song) => void; registerLeaveGuard?: RegisterLeaveGuard }

function allowDrop(event: DragEvent<HTMLElement>): void { event.preventDefault(); event.stopPropagation() }

export function SourceEmpty({ api, song, visible, project, onBack, onSaveProject, onSaved, registerLeaveGuard }: Props) {
  const [open, setOpen] = useState(true)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  const video = useVideoWait()
  const insertNow = useLatestRef(insert)
  useAbortableEffect((signal) => {
    const unregister = registerLeaveGuard?.({ ask: async () => busy.current ? { blocked: '음원을 넣는 중이라 지금은 이동할 수 없어요. 끝난 뒤 다시 시도해 주세요.' } : true, busy: () => busy.current })
    if (unregister) signal.addEventListener('abort', () => unregister())
  }, [registerLeaveGuard])
  function fail(message: string): void {
    setError(message)
    setOpen(true)
  }
  async function put(path: string): Promise<void> {
    if (busy.current) return
    setError(null)
    if (video.holdSource(path, () => void insertNow.current(path))) setOpen(true)
    else await insert(path)
  }
  function close(): void {
    if (busy.current) return
    video.cancel(); setOpen(false)
  }
  async function insert(path: string): Promise<void> {
    if (busy.current) return
    busy.current = true; setPending(true); setError(null)
    try { onSaved(await api.setSource(song.id, path)) }
    catch (reason) { fail(errorMessage(reason, '음원을 넣지 못했습니다.')) }
    finally { busy.current = false; setPending(false) }
  }
  async function choose(): Promise<void> {
    if (busy.current) return
    try {
      const path = await bridge().openFile({ title: '음원 파일 선택', filters: [{ name: '오디오·영상 파일', extensions: SOURCE_EXTENSIONS }] })
      if (path) await put(path)
    } catch { fail('파일을 선택하지 못했습니다.') }
  }
  function reopen(): void {
    setError(null)
    setOpen(true)
  }
  function drop(event: DragEvent<HTMLElement>): void {
    allowDrop(event)
    if (busy.current) return
    const file = event.dataTransfer.files[0]
    if (!file || !isSourceFile(file.name)) { fail('지원하는 오디오·영상 파일을 놓아 주세요.'); return }
    try {
      const path = bridge().pathForFile(file)
      if (path) void put(path)
      else fail('파일 경로를 확인할 수 없습니다.')
    } catch { fail('파일 경로를 확인할 수 없습니다.') }
  }
  return <div className="contents" onDragOver={allowDrop} onDrop={drop}>
    <EditorScreen api={api} song={song} visible={visible} busy={pending} initialIndex={null} reloadKey={null} jobProgress={null} onBack={onBack} onSaved={onSaved} onChanged={() => {}} onMake={async () => false} registerLeaveGuard={registerLeaveGuard} project={project} onSaveProject={onSaveProject} sourceEntry={{ pending, onOpen: reopen }} />
    <Modal open={visible && open} onClose={close} dismissible={!pending} title="음원 넣기" widthPx={460}>
      <PanelBoundary message="이 창의 내용을 표시하지 못했습니다.">{() => <div className="space-y-4 px-5 pb-5">
        <div className="flex flex-col items-center gap-3 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-6 py-10 text-center" onDragOver={allowDrop} onDrop={drop}>
          <FileMusic size={28} aria-hidden="true" className="text-slate-400" />
          <p className="font-semibold">음원 파일을 끌어다 놓거나 선택해 주세요</p>
          <p className="text-xs text-slate-500">{SOURCE_EXTENSIONS.join(' · ')}</p>
          <Button disabled={pending} onClick={() => void choose()}>{pending ? '음원을 넣는 중…' : '파일 선택'}</Button>
        </div>
        {video.panel}
        {error && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{error}</p>}
      </div>}</PanelBoundary>
    </Modal>
  </div>
}
