import { DecimalInput, Input } from '@thewrong/ui'
import { useId, useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { formatTime, parseTime } from './timeFormat'
import type { DraftReporter, InvalidReporter } from './useInputDrafts'

function useEditingReport(editKey: string | undefined, onDraft: DraftReporter | undefined, onInvalid: InvalidReporter | undefined): { draft: (draft: string | null) => void; invalid: (invalid: boolean) => void } {
  useAbortableEffect((signal) => {
    signal.addEventListener('abort', () => { if (editKey) { onDraft?.(editKey, null); onInvalid?.(editKey, false) } })
  }, [editKey, onDraft, onInvalid])
  return {
    draft: (draft) => { if (editKey) onDraft?.(editKey, draft) },
    invalid: (invalid) => { if (editKey) onInvalid?.(editKey, invalid) }
  }
}

export function TimeInput({ label, value, disabled, onCommit, editKey, onInputDraft, onInvalid }: { label: string; value: number; disabled: boolean; onCommit: (value: number) => boolean; editKey?: string; onInputDraft?: DraftReporter; onInvalid?: InvalidReporter }) {
  const id = useId()
  const [text, setTextState] = useState<string | null>(null)
  const [error, setError] = useState<'format' | 'range' | null>(null)
  const report = useEditingReport(editKey, onInputDraft, onInvalid)
  const reportInvalid = report.invalid
  const setText = (next: string | null) => { setTextState(next); report.draft(next) }
  function commit(): void {
    if (text === null) return
    const parsed = parseTime(text)
    if (parsed === null) { setError('format'); reportInvalid(true); return }
    if (!onCommit(parsed)) { setError('range'); reportInvalid(true); return }
    setText(null); setError(null); reportInvalid(false)
  }
  return <Input id={id} variant="box" inputSize="small" label={label} labelOption="sustain" hasError={Boolean(error)} aria-invalid={Boolean(error)} help={error && (error === 'format' ? '시각을 분:초 또는 초 형식으로 입력해 주세요.' : '곡 범위 안에서 글자마다 20ms 이상이어야 합니다.')} disabled={disabled} value={text ?? formatTime(value)} onChange={(event) => { setText(event.target.value); reportInvalid(false) }} onBlur={commit} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }} />
}

export function SecondsInput({ label, value, min, max, disabled, onCommit, editKey, onInputDraft, onInvalid }: { label: string; value: number; min: number; max: number; disabled: boolean; onCommit: (value: number) => boolean; editKey?: string; onInputDraft?: DraftReporter; onInvalid?: InvalidReporter }) {
  const [draft, setDraftState] = useState<string | null>(null)
  const report = useEditingReport(editKey, onInputDraft, onInvalid)
  const reportInvalid = report.invalid
  const setDraft = (next: string | null) => { setDraftState(next); report.draft(next) }
  function commit(typed: string): void {
    if (draft === null || disabled) return
    const number = Number(typed)
    if (typed.trim() && Number.isFinite(number) && number >= min && number <= max && !onCommit(number)) { reportInvalid(true); return }
    setDraft(null); reportInvalid(false)
  }
  return <DecimalInput variant="box" inputSize="small" containerProps={{ className: 'w-20' }} aria-label={label} min={min} max={max} step={0.5} disabled={disabled} value={draft ?? String(value)} onChange={(next) => { setDraft(next); reportInvalid(false) }} onBlur={(event) => commit(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }} />
}
