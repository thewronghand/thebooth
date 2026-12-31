import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { RuntimeDevice } from '@shared/ipc'
import { writeRecord } from './runtimeRecords'

function devicePath(runtimeRoot: string): string {
  return join(runtimeRoot, 'device.json')
}

export function readDevice(runtimeRoot: string): RuntimeDevice {
  try {
    const value = JSON.parse(readFileSync(devicePath(runtimeRoot), 'utf8')) as unknown
    return typeof value === 'object' && value !== null && 'device' in value && value.device === 'cpu' ? 'cpu' : 'auto'
  } catch {
    return 'auto'
  }
}

export async function saveDevice(runtimeRoot: string, device: RuntimeDevice): Promise<void> {
  await mkdir(runtimeRoot, { recursive: true })
  await writeRecord(devicePath(runtimeRoot), { format: 1, device })
}
