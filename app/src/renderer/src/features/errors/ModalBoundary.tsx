import { Button, Modal } from '@thewrong/ui'
import { useId, type ReactNode } from 'react'
import { ErrorBoundary } from './ErrorBoundary'
import { useCopyErrorInfo } from './useCopyErrorInfo'

interface FailureProps { open: boolean; onClose: () => void; onRetry: () => void }

export function ModalFailure({ open, onClose, onRetry }: FailureProps) {
  const { label, copy } = useCopyErrorInfo()
  const bodyId = useId()
  const close = () => { onClose(); onRetry() }
  return <Modal isOpen={open} onClose={close} title="창에 문제가 생겼습니다" widthPx={440} describedBy={bodyId}
    footer={<div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 px-5 py-4">
      <Button type="button" variant="secondary" appearance="outlined" onClick={copy}>{label}</Button>
      <Button type="button" variant="secondary" appearance="outlined" onClick={close}>닫기</Button>
      <Button type="button" onClick={onRetry}>다시 시도</Button>
    </div>}>
    <p id={bodyId} role="alert" className="px-5 pb-5 text-sm">이 창을 닫아도 나머지 화면은 그대로 쓸 수 있습니다.</p>
  </Modal>
}

export function ModalBoundary({ children, open, onClose }: Omit<FailureProps, 'onRetry'> & { children: ReactNode }) {
  return <ErrorBoundary fallback={(retry) => <ModalFailure open={open} onClose={onClose} onRetry={retry} />}>{children}</ErrorBoundary>
}
