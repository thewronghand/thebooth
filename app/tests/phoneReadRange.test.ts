import { afterEach, expect, it, vi } from 'vitest'
import { readRange } from '@/phone/recording/readRange'

const file = Uint8Array.from({ length: 100 }, (_, index) => index)
const answer = (from: number, status = 206) => {
  const cancel = vi.fn()
  const body = new ReadableStream({ start: (stream) => { for (let at = from; at < 100; at += 7) stream.enqueue(file.slice(at, at + 7)) }, pull: (stream) => stream.close(), cancel })
  vi.stubGlobal('fetch', vi.fn(async () => ({ status, body })))
  return cancel
}
afterEach(() => { vi.unstubAllGlobals() })

it('서버가 파일 끝까지 보내도 달라고 한 만큼만 읽고 끊는다', async () => {
  const cancel = answer(10)
  expect([...await readRange('/file', 10, 20)]).toEqual([...file.slice(10, 30)])
  expect(fetch).toHaveBeenCalledWith('/file', { headers: { Range: 'bytes=10-29' } }); expect(cancel).toHaveBeenCalledOnce()
})
it('범위를 무시한 응답이나 모자란 파일은 실패로 본다', async () => {
  answer(0, 200); await expect(readRange('/file', 10, 20)).rejects.toThrow()
  answer(90); await expect(readRange('/file', 90, 20)).rejects.toThrow()
})
