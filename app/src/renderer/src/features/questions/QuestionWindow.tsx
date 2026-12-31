import { Button, Modal } from '@thewrong/ui'
import { useId, useState, type ReactNode } from 'react'
import { useInterval } from '@/hooks/useInterval'

const TURN_CHECK_MS = 500
const BUSY = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-no-interrupt]'
const MAIN_SCREEN = '[data-main-screen]'

export interface AppQuestion {
  id: string
  atLaunch: boolean
  onMainScreen?: boolean
  title: string
  no: string
  yes: string
  body: ReactNode
  answer: (on: boolean) => Promise<unknown>
}

export function QuestionWindow({ questions }: { questions: AppQuestion[] }) {
  const [shown, setShown] = useState<AppQuestion | null>(null)
  const [closedIds, setClosedIds] = useState<string[]>([])
  const [launchAsked, setLaunchAsked] = useState(false)
  const [failedId, setFailedId] = useState<string | null>(null)
  const bodyId = useId()
  const waiting = questions.filter(({ id }) => !closedIds.includes(id))
  const open = shown !== null && waiting.some(({ id }) => id === shown.id)
  const askable = open ? [] : waiting.filter(({ atLaunch }) => !atLaunch || !launchAsked)
  useInterval(() => {
    if (document.querySelector(BUSY)) return
    const next = askable.find(({ onMainScreen }) => !onMainScreen || document.querySelector(MAIN_SCREEN))
    if (!next) return
    setShown(next)
    setFailedId(null)
    if (next.atLaunch) setLaunchAsked(true)
  }, askable.length > 0 ? TURN_CHECK_MS : null)
  if (!shown) return null
  const answer = (on: boolean) => {
    setFailedId(null)
    void shown.answer(on).catch(() => setFailedId(shown.id))
  }
  return <Modal open={open} onClose={() => setClosedIds((ids) => [...ids, shown.id])} title={shown.title} widthPx={480} describedBy={bodyId}
    footer={<div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4">
      <Button type="button" variant="secondary" appearance="outlined" onClick={() => answer(false)}>{shown.no}</Button>
      <Button type="button" onClick={() => answer(true)}>{shown.yes}</Button>
    </div>}>
    <div id={bodyId} className="space-y-4 px-5 pb-5 text-sm">
      {shown.body}
      {failedId === shown.id && <p role="alert" className="text-rose-700">설정을 저장하지 못했습니다. 다시 시도해 주세요.</p>}
    </div>
  </Modal>
}
