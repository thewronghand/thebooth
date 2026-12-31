import { Button, Modal } from '@thewrong/ui'
import { PanelBoundary } from '@/features/errors/PanelBoundary'
import { LyricsEditor } from '@/features/songs/LyricsEditor'
import type { EditorProps } from './editorProps'
import type { LyricsDraft } from './useLyricsDraft'
import type { SongEdits } from './useSongEdits'

export function lyricsModal({ api, song, busy, visible, jobError, onSaved, onMake }: EditorProps, lyrics: LyricsDraft, edits: SongEdits, onClose: () => void) {
  const editor = lyrics.isOpen && <PanelBoundary message="가사 편집기를 표시하지 못했습니다." onCrash={lyrics.clean}><LyricsEditor api={api} song={song} busy={busy} visible={lyrics.isOpen && visible} onSaved={(value) => { edits.dropTiming(); onSaved(value) }} onMake={async () => { if (await onMake()) lyrics.close() }} onDraftChange={lyrics.change} onSubmittingChange={lyrics.setSubmitting} actionsTarget={lyrics.actionsTarget} /></PanelBoundary>
  return <>
    {lyrics.place.keep(editor)}
    <Modal open={lyrics.isOpen && visible} onClose={() => onClose()} title="가사 편집" widthPx={960} footer={<div className="flex justify-between gap-2 border-t border-slate-200 px-5 py-4"><Button variant="secondary" appearance="outlined" onClick={() => onClose()}>닫기</Button><div ref={lyrics.setActionsTarget} className="flex gap-2" /></div>}>
      <div className="space-y-5 px-5 pb-5">
        {jobError && <p role="alert" className="rounded bg-rose-50 p-3 text-sm text-rose-700">{jobError}</p>}
        {lyrics.place.show(editor)}
      </div>
    </Modal>
  </>
}
