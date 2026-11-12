import { Button } from '@thewrong/ui'
import type { Dispatch, FormEvent, SetStateAction } from 'react'
import { useModels } from '@/lib/modelsContext'
import { MakeOptions } from './MakeOptions'
import { makeValidation, type MakeFormState } from './makeLogic'
import { SourceAndOutput } from './SourceAndOutput'

interface Props {
  form: MakeFormState
  setForm: Dispatch<SetStateAction<MakeFormState>>
  ready: boolean
  submitting: boolean
  error: string | null
  onSubmit: () => void
}

export function MakeForm({ form, setForm, ready, submitting, error, onSubmit }: Props) {
  const { models, error: modelError, refresh } = useModels()
  const validation = makeValidation(form, models)
  const disabled = !ready || submitting
  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (!disabled && !validation) onSubmit()
  }
  return (
    <section className="mt-8 space-y-5">
      <h2 className="text-2xl font-bold">만들기</h2>
      {!ready && <p className="text-sm text-slate-500">처리 엔진이 준비되면 만들 수 있습니다.</p>}
      {error && <p className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700" role="alert">{error}</p>}
      {ready && modelError && <div className="flex flex-wrap items-center gap-3 text-sm text-rose-700" role="alert"><span>{modelError}</span><Button type="button" size="small" variant="secondary" appearance="outlined" onClick={() => void refresh()}>다시 불러오기</Button></div>}
      {form.inputChangedNotice && <p className="rounded-xl bg-indigo-50 p-4 text-sm text-indigo-800">{form.inputChangedNotice === 'lyrics' ? '새 음원에 맞춰 저장 파일 이름을 바꾸고 가사·보조 파일 선택을 비웠습니다.' : '새 음원에 맞춰 저장 파일 이름을 바꿨습니다.'}</p>}
      <form className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6" onSubmit={submit}>
        <fieldset className="space-y-7 disabled:opacity-60" disabled={disabled}>
          <SourceAndOutput form={form} setForm={setForm} disabled={disabled} />
          <MakeOptions form={form} setForm={setForm} models={models} />
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={disabled || Boolean(validation)}>{submitting ? '요청하는 중…' : '만들기'}</Button>
          {ready && validation && <p className="text-sm text-amber-700">{validation}</p>}
        </div>
      </form>
    </section>
  )
}
