import { Button, Modal } from '@thewrong/ui'
import { useCallback, useEffect, useRef, useState } from 'react'

interface Confirmation {
  title: string
  message: string
  action: string
}

export function useConfirm() {
  const [isOpen, setOpen] = useState(false)
  const [content, setContent] = useState<Confirmation | null>(null)
  const waiting = useRef(false)
  const mounted = useRef(true)
  const generation = useRef(0)
  const resolve = useRef<((confirmed: boolean) => void) | null>(null)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; resolve.current?.(false); resolve.current = null }
  }, [])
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
    try { return await new Promise<boolean>((done) => { resolve.current = done }) && mounted.current && generation.current === started }
    finally { waiting.current = false }
  }, [])

  const dialog = <div className="contents" onDragOver={(event) => { event.preventDefault(); event.stopPropagation() }} onDrop={(event) => { event.preventDefault(); event.stopPropagation() }}>
    <Modal isOpen={isOpen} onClose={cancel} title={content?.title} widthPx={440}
      footer={<div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4"><Button type="button" variant="secondary" appearance="outlined" onClick={cancel}>취소</Button><Button type="button" variant="danger" onClick={() => settle(true)}>{content?.action}</Button></div>}>
      <p className="px-5 pb-5 text-sm">{content?.message}</p>
    </Modal>
  </div>

  return { confirm, cancel, dialog }
}
