import { useCallback, useRef, useState } from 'react'

export type DraftReporter = (key: string, draft: string | null) => void
export type InvalidReporter = (key: string, invalid: boolean) => void
const SCREEN_INPUT_KEYS = ['title-card-seconds', 'countdown-gap']

export function useInputDrafts(notifyUnsaved: () => void) {
  const inputDrafts = useRef<Readonly<Record<string, string>>>({})
  const [inputDrafted, setInputDrafted] = useState(false)
  const [screenInputDrafted, setScreenInputDrafted] = useState(false)
  const markDraft = useCallback<DraftReporter>((key, draft) => {
    const current = inputDrafts.current
    if ((current[key] ?? null) === draft) return
    const next = { ...current }
    if (draft === null) delete next[key]; else next[key] = draft
    inputDrafts.current = next; setInputDrafted(Object.keys(next).length > 0); setScreenInputDrafted(SCREEN_INPUT_KEYS.some((screenKey) => screenKey in next)); notifyUnsaved()
  }, [notifyUnsaved])
  const invalidInputs = useRef(new Set<string>())
  const markInvalid = useCallback<InvalidReporter>((key, invalid) => { if (invalid) invalidInputs.current.add(key); else invalidInputs.current.delete(key) }, [])
  return {
    drafted: inputDrafted, screenDrafted: screenInputDrafted, markDraft, markInvalid,
    invalid: () => invalidInputs.current.size > 0,
    differs: (values: Readonly<Record<string, string | undefined>>) => Object.entries(inputDrafts.current).some(([key, draft]) => draft !== values[key])
  }
}

export type InputDrafts = ReturnType<typeof useInputDrafts>
