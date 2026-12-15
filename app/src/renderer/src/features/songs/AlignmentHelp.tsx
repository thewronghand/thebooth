import { Button, Modal } from '@thewrong/ui'
import type { AlignmentIssues } from '@/lib/api'
import { IconAction } from './IconAction'
import { misalignedLines } from './songLogic'

export type OpenAlignmentHelp = (failure: AlignmentIssues) => void

export function AlignmentHelpButton({ failure, onOpen }: { failure: AlignmentIssues; onOpen: OpenAlignmentHelp }) {
  return <IconAction label="정렬 실패 자세히 보기" icon="help" dense onClick={() => onOpen(failure)} />
}

export function AlignmentHelpModal({ failure, visible, onClose }: { failure: AlignmentIssues | null; visible: boolean; onClose: () => void }) {
  const lines = failure && misalignedLines(failure)
  return <Modal isOpen={visible && failure !== null} onClose={onClose} title="가사 정렬 실패" widthPx={440} footer={<div className="flex justify-end border-t border-slate-200 px-5 py-4"><Button onClick={onClose}>확인</Button></div>}>
    <div className="space-y-3 px-5 pb-5 text-sm text-slate-700">
      {lines && <p>어긋난 줄: {lines}</p>}
      <ul className="list-disc space-y-1 pl-5">
        <li>부르지 않는 줄이나 빠진 줄이 없는지 확인해 보세요.</li>
        <li>보컬이 묻힌 곡이면 분리 모델을 바꿔 다시 만들어 보세요.</li>
      </ul>
    </div>
  </Modal>
}
