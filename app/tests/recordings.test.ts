import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isRecordingPart, RecordingStore } from '@main/recordings'
import { isRecordingId, RECORDING_FILE, RECORDING_FOLDER } from '@shared/recording'

let cache: string
let store: RecordingStore
beforeEach(async () => { cache = await mkdtemp(join(tmpdir(), 'thebooth-recordings-')); store = new RecordingStore(cache) })
afterEach(async () => { await store.clear(); await rm(cache, { recursive: true, force: true }) })
const kept = () => readdir(join(cache, RECORDING_FOLDER)).catch(() => [])

describe('임시 녹음', () => {
  it('조각을 보낸 순서대로 앱 캐시에 쓴다', async () => {
    const id = await store.create()
    await Promise.all([1, 2, 3, 4].map((value) => store.append(id, new Uint8Array(1000).fill(value))))
    const bytes = await readFile(join(cache, RECORDING_FOLDER, id, RECORDING_FILE))
    expect(bytes.length).toBe(4000); expect([0, 1000, 2000, 3000].map((at) => bytes[at])).toEqual([1, 2, 3, 4])
  })
  it('버리면 처리 엔진이 만든 파일까지 지우고, 그 뒤의 조각은 거절한다', async () => {
    const id = await store.create()
    await store.append(id, new Uint8Array(10))
    await writeFile(join(cache, RECORDING_FOLDER, id, 'replay.wav'), 'x')
    await store.discard(id)
    expect(await kept()).toEqual([])
    await expect(store.append(id, new Uint8Array(10))).rejects.toThrow('찾을 수 없습니다')
  })
  it('지난 실행에 남은 녹음도 지우고, 지우는 중에 시작한 새 녹음은 남긴다', async () => {
    await mkdir(join(cache, RECORDING_FOLDER, 'left'), { recursive: true })
    const clearing = store.clear()
    const id = await store.create()
    await clearing
    expect(await kept()).toEqual([id])
  })
  it('녹음 이름과 조각 크기를 확인한다', () => {
    expect(isRecordingId('../songs')).toBe(false); expect(isRecordingId(undefined)).toBe(false)
    expect(isRecordingPart(new Uint8Array())).toBe(false); expect(isRecordingPart('소리')).toBe(false); expect(isRecordingPart(new Uint8Array(4 * 1024 * 1024 + 1))).toBe(false)
    expect(isRecordingPart(new Uint8Array(1))).toBe(true)
  })
})
