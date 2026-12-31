import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { ErrorSharing } from '@shared/errorReport'

export interface ErrorConsent { consent: ErrorSharing['consent']; renewing: boolean }

export async function readErrorConsent(path: string): Promise<ErrorConsent> {
  const value: unknown = await readFile(path, 'utf8').then((text) => JSON.parse(text) as unknown).catch(() => null)
  if (typeof value !== 'object' || value === null || !('consent' in value)) return { consent: null, renewing: false }
  if (value.consent === 'on' && !('gpu_info' in value && value.gpu_info === true)) return { consent: null, renewing: true }
  return { consent: value.consent === 'on' || value.consent === 'off' ? value.consent : null, renewing: false }
}

export async function writeErrorConsent(path: string, consent: 'on' | 'off'): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}-${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify(consent === 'on' ? { consent, gpu_info: true } : { consent }, null, 2) + '\n')
  await rename(temporary, path)
}
