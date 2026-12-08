import { Button, Modal } from '@thewrong/ui'
import { useCallback, useId, useRef, useState } from 'react'
import { useUnmount } from '@/hooks/useUnmount'

export interface ChoiceOption<T extends string> {
  value: T
  label: string
  primary?: boolean
}

interface ChoiceContent<T extends string> {
  title: string
  message: string
  note?: string
  options: ChoiceOption<T>[]
  cancelLabel?: string
}

export function useChoice<T extends string>() {
  const [content, setContent] = useState<ChoiceContent<T> | null>(null)
  const resolve = useRef<((value: T | null) => void) | null>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const messageId = useId()
  useUnmount(() => { resolve.current?.(null); resolve.current = null })
  const settle = useCallback((value: T | null) => {
    const finish = resolve.current
    if (!finish) return
    resolve.current = null
    setContent(null)
    finish(value)
  }, [])
  const cancel = useCallback(() => settle(null), [settle])
  const choose = useCallback((next: ChoiceContent<T>): Promise<T | null> => {
    if (resolve.current) return Promise.resolve(null)
    setContent(next)
    return new Promise<T | null>((done) => { resolve.current = done })
  }, [])

  const dialog = <div className="contents" onDragOver={(event) => { event.preventDefault(); event.stopPropagation() }} onDrop={(event) => { event.preventDefault(); event.stopPropagation() }}>
    <Modal isOpen={content !== null} onClose={() => settle(null)} title={content?.title} widthPx={480} initialFocus={cancelButton} describedBy={messageId}
      footer={<div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 px-5 py-4">
        <Button ref={cancelButton} type="button" variant="secondary" appearance="outlined" onClick={() => settle(null)}>{content?.cancelLabel ?? '취소'}</Button>
        {content?.options.map((option) => option.primary
          ? <Button key={option.value} type="button" onClick={() => settle(option.value)}>{option.label}</Button>
          : <Button key={option.value} type="button" variant="secondary" appearance="outlined" onClick={() => settle(option.value)}>{option.label}</Button>)}
      </div>}>
      <div id={messageId} className="space-y-2 px-5 pb-5 text-sm">
        <p>{content?.message}</p>
        {content?.note && <p className="text-slate-600">{content.note}</p>}
      </div>
    </Modal>
  </div>

  return { choose, cancel, dialog }
}
