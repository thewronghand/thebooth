import { randomUUID } from 'node:crypto'
import { open, mkdir, rm, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { isRecordingId, RECORDING_FILE, RECORDING_FOLDER } from '@shared/recording'

const MAX_PART_BYTES = 4 * 1024 * 1024
const REMOVE = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 } as const

interface Entry { file: FileHandle; writing: Promise<void> }

export function isRecordingPart(value: unknown): value is Uint8Array {
  return value instanceof Uint8Array && value.byteLength > 0 && value.byteLength <= MAX_PART_BYTES
}

export class RecordingStore {
  private readonly root: string
  private readonly entries = new Map<string, Entry>()
  private tail: Promise<unknown> = Promise.resolve()

  constructor(cache: string) { this.root = join(cache, RECORDING_FOLDER) }

  create(): Promise<string> {
    return this.inOrder(async () => {
      const id = randomUUID()
      const folder = join(this.root, id)
      await mkdir(folder, { recursive: true })
      this.entries.set(id, { file: await open(join(folder, RECORDING_FILE), 'ax'), writing: Promise.resolve() })
      return id
    })
  }

  append(id: string, part: Uint8Array): Promise<void> {
    const entry = this.entries.get(id)
    if (!entry) return Promise.reject(new Error('녹음을 찾을 수 없습니다.'))
    entry.writing = entry.writing.then(() => entry.file.appendFile(part))
    return entry.writing
  }

  async discard(id: string): Promise<void> {
    if (!isRecordingId(id)) throw new Error('녹음 이름이 올바르지 않습니다.')
    await this.release(id)
    await rm(join(this.root, id), REMOVE)
  }

  clear(): Promise<void> {
    return this.inOrder(async () => {
      await Promise.all([...this.entries.keys()].map((id) => this.release(id)))
      await rm(this.root, REMOVE)
    })
  }

  private async release(id: string): Promise<void> {
    const entry = this.entries.get(id)
    this.entries.delete(id)
    await entry?.writing.catch(() => {})
    await entry?.file.close()
  }
  private inOrder<T>(work: () => Promise<T>): Promise<T> {
    const result = this.tail.then(work)
    this.tail = result.catch(() => {})
    return result
  }
}
