import { Button, Modal } from '@thewrong/ui'
import type { Api } from '@/lib/api'
import { useModels } from '@/lib/modelsContext'
import { ExportModal } from './ExportModal'
import { useSongController } from './useSongController'

export function ExportSession({ api, id, onClose, onPrepare, onChanged }: { api: Api; id: string; onClose: () => void; onPrepare: () => void; onChanged: () => void }) {
  const session = useSongController(api, id)
  const { models } = useModels()
  if (!session.song) return <Modal isOpen onClose={onClose} title="내보내기" widthPx={680} footer={<div className="border-t p-4"><Button variant="secondary" appearance="outlined" onClick={onClose}>닫기</Button></div>}><p role={session.error ? 'alert' : 'status'} className="p-5 text-sm">{session.error ?? '곡을 불러오는 중…'}</p></Modal>
  return <ExportModal song={session.song} models={models} busy={session.pending} visible error={session.error} job={session.job} snapshot={session.snapshot} variants={session.variants} onClose={() => { onClose(); onChanged() }} onPrepare={onPrepare} onCancel={() => void session.cancel()} onExport={async (form) => { const started = await session.start('export', form); onChanged(); return started }} />
}
