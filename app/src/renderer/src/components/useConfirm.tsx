import { Button, Modal } from '@thewrong/ui'
import { useCallback, useId, useRef, useState, type ComponentProps, type ComponentType } from 'react'
import { useUnmount } from '@/hooks/useUnmount'

interface Confirmation {
  title: string
  message: string
  action: string
}

export function useConfirm(FrameModal: ComponentType<ComponentProps<typeof Modal>> = Modal) {
  const [isOpen, setOpen] = useState(false)
  const [content, setContent] = useState<Confirmation | null>(null)
  const waiting = useRef(false)
  const generation = useRef(0)
  const resolve = useRef<((confirmed: boolean) => void) | null>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const messageId = useId()
  useUnmount(() => { generation.current += 1; resolve.current?.(false); resolve.current = null })
  const settle = useCallback((confirmed: boolean) => {
    if (!resolve.current) return
    const finish = resolve.current
    resolve.current = null
    setOpen(false)
    finish(confirmed)
  }, [])
  const cancel = useCallback(() => { generation.current += 1; settle(false) }, [settle])
  const confirm = useCallback(async (next: Confirmation): Promise<boolean> => {
    if (waiting.current) return false
    waiting.current = true
    const started = generation.current
    setContent(next)
    setOpen(true)
    try { return await new Promise<boolean>((done) => { resolve.current = done }) && generation.current === started }
    finally { waiting.current = false }
  }, [])

  const dialog = <div className="contents" onDragOver={(event) => { event.preventDefault(); event.stopPropagation() }} onDrop={(event) => { event.preventDefault(); event.stopPropagation() }}>
    <FrameModal isOpen={isOpen} onClose={cancel} title={content?.title} widthPx={440} initialFocus={cancelButton} describedBy={messageId}
      footer={<div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4"><Button ref={cancelButton} type="button" variant="secondary" appearance="outlined" onClick={cancel}>취소</Button><Button type="button" variant="danger" onClick={() => settle(true)}>{content?.action}</Button></div>}>
      <p id={messageId} className="px-5 pb-5 text-sm">{content?.message}</p>
    </FrameModal>
  </div>

  return { confirm, cancel, asking: isOpen, dialog }
}
