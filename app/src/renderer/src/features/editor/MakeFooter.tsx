import { Button } from '@thewrong/ui'
import { ReasonButton } from '@/components/ReasonButton'

export type MakeStep = 'settings' | 'lyrics' | 'progress'

interface Props {
  step: MakeStep
  first: boolean
  failed: { lyricsToFix: boolean } | null
  rubyStep: boolean
  busy: boolean
  modelsLoading: boolean
  modelsMissing: boolean
  madeReason: string | null
  setLyricsActions: (element: HTMLDivElement | null) => void
  onClose: () => void
  onEditLyrics: () => void
  onRetry: () => void
  onLeaveFailed: () => void
  onNext: () => void
  onBack: () => void
  onSkip: () => void
  onRemake: () => void
}

export function MakeFooter({ step, first, failed, rubyStep, busy, modelsLoading, modelsMissing, madeReason, setLyricsActions, onClose, onEditLyrics, onRetry, onLeaveFailed, onNext, onBack, onSkip, onRemake }: Props) {
  const settingsBlocked = modelsLoading || modelsMissing || busy
  return <div className="flex justify-between gap-2 border-t border-slate-200 px-5 py-4">
    {step === 'progress' ? <span /> : <Button variant="secondary" appearance="outlined" disabled={busy} onClick={onClose}>닫기</Button>}
    <div className="flex gap-2">
      {failed && <>
        {failed.lyricsToFix && <Button variant="secondary" appearance="outlined" disabled={busy} onClick={onEditLyrics}>가사 고치기</Button>}
        <Button variant="secondary" appearance="outlined" disabled={modelsLoading || busy} onClick={onRetry}>다시 시도</Button>
        <Button disabled={busy} onClick={onLeaveFailed}>편집기로</Button>
      </>}
      {step === 'settings' && (first
        ? <Button disabled={settingsBlocked} onClick={onNext}>다음</Button>
        : <ReasonButton disabled={settingsBlocked || madeReason !== null} reason={madeReason} onClick={onRemake}>만들기</ReasonButton>)}
      {step === 'lyrics' && <>
        {first && !rubyStep && <Button variant="secondary" appearance="outlined" disabled={busy} onClick={onBack}>이전</Button>}
        {first && !rubyStep && <Button variant="secondary" appearance="outlined" disabled={busy} onClick={onSkip}>건너뛰기</Button>}
        <div ref={setLyricsActions} className="flex gap-2" />
      </>}
    </div>
  </div>
}
