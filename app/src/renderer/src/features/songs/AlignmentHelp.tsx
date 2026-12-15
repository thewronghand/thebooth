import { Button, Modal } from '@thewrong/ui'
import { useState } from 'react'
import type { AlignmentIssues } from '@/lib/api'
import { IconAction } from './IconAction'
import { misalignedLines } from './songLogic'

export function AlignmentHelp({ failure }: { failure: AlignmentIssues }) {
  const [open, setOpen] = useState(false)
  const lines = misalignedLines(failure)
  return <>
    <IconAction label="정렬 실패 자세히 보기" icon="help" dense onClick={() => setOpen(true)} />
    <Modal isOpen={open} onClose={() => setOpen(false)} title="가사 정렬 실패" widthPx={440} footer={<div className="flex justify-end border-t border-slate-200 px-5 py-4"><Button onClick={() => setOpen(false)}>확인</Button></div>}>
      <div className="space-y-3 whitespace-normal px-5 pb-5 text-sm text-slate-700">
        {lines && <p>어긋난 줄: {lines}</p>}
        <ul className="list-disc space-y-1 pl-5">
          <li>부르지 않는 줄이나 빠진 줄이 없는지 확인해 보세요.</li>
          <li>보컬이 묻힌 곡이면 분리 모델을 바꿔 다시 만들어 보세요.</li>
        </ul>
      </div>
    </Modal>
  </>
}
