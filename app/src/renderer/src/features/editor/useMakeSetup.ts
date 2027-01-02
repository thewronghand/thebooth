import type { SelectOption } from '@thewrong/ui'
import { useState, type RefObject } from 'react'
import { FCPE_SIZE, MODEL_SUMMARIES, formatSize, modelOption } from '@/features/prepare/modelDisplay'
import { useModelInstalls, type ModelPullBinding } from '@/features/prepare/useModelInstalls'
import { initialSetup, type SetupForm } from '@/features/songs/songSetup'
import type { Api, Model, Song } from '@/lib/api'
import type { TasteCommands } from './TastePanel'

export function useMakeForm(song: Song, taste: RefObject<TasteCommands | null>) {
  const [form, setForm] = useState(() => initialSetup(song))
  function chooseModel(modelId: string): void { setForm((current) => ({ ...current, modelId })); taste.current?.selectModel(modelId) }
  function choosePitch(pitchExtractor: SetupForm['pitchExtractor']): void { setForm((current) => ({ ...current, pitchExtractor })) }
  return { form, chooseModel, choosePitch }
}

export type MakeForm = ReturnType<typeof useMakeForm>

export function useMakeModels(api: Api, modelPull: ModelPullBinding, models: Model[] | null, { modelId, pitchExtractor }: SetupForm, aligns: boolean) {
  const available = (id: string) => models?.some((model) => model.id === id && model.installed && model.supported) ?? false
  const separators = models?.filter((model) => model.purpose === 'vocal-separation') ?? []
  const installs = useModelInstalls(api, modelPull, models)
  const options: SelectOption[] = separators.map((model) => installs.decorate(modelOption(model), model))
  if (!separators.some((model) => model.id === modelId)) options.unshift({ value: modelId, label: `${modelId} (목록 확인 중)`, disabled: true })
  const rmvpe = models?.find((model) => model.id === 'rmvpe')
  const pitchOptions: SelectOption[] = [
    { value: 'fcpe', label: 'FCPE', trailing: formatSize(FCPE_SIZE), description: MODEL_SUMMARIES.fcpe },
    rmvpe ? installs.decorate(modelOption(rmvpe, 'RMVPE'), rmvpe) : { value: 'rmvpe', label: models ? 'RMVPE (목록에 없음)' : 'RMVPE (목록 확인 중)', description: MODEL_SUMMARIES.rmvpe, disabled: true }
  ]
  const missing = [!available(modelId) && modelId, pitchExtractor === 'rmvpe' && !available('rmvpe') && 'rmvpe', aligns && !available('whisper-large-v3') && 'whisper-large-v3'].filter((value): value is string => Boolean(value))
  return { installs, options, pitchOptions, available, missing }
}

export type MakeModels = ReturnType<typeof useMakeModels>
