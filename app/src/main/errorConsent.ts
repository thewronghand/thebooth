import type { ErrorSharing } from '@shared/errorReport'
import { readJsonObject, writeJson } from './jsonFile'

export interface ErrorConsent { consent: ErrorSharing['consent']; renewing: boolean }

export async function readErrorConsent(path: string): Promise<ErrorConsent> {
  const saved = await readJsonObject(path)
  if (saved?.consent === 'on') return saved.gpu_info === true ? { consent: 'on', renewing: false } : { consent: null, renewing: true }
  return { consent: saved?.consent === 'off' ? 'off' : null, renewing: false }
}

export function writeErrorConsent(path: string, consent: 'on' | 'off'): Promise<void> {
  return writeJson(path, consent === 'on' ? { consent, gpu_info: true } : { consent })
}
