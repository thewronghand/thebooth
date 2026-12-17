import { expect, it } from 'vitest'
import { MIC_KEY, readMic, writeMic } from '@/features/practice/mic/micMemory'
import { computerMics, micFailure } from '@/features/practice/mic/micInput'

function storage(initial?: string) {
  const values = new Map(initial === undefined ? [] : [[MIC_KEY, initial]])
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) }, removeItem: (key: string) => { values.delete(key) } }
}

it('고른 장치와 장치별 시간차를 기억한다', () => {
  const store = storage()
  writeMic({ device: 'usb', latency: { usb: 0.04, inner: -0.01 } }, store)
  expect(readMic(store)).toEqual({ device: 'usb', latency: { usb: 0.04, inner: -0.01 } })
})
it.each([undefined, '{', 'null', '[]', '{"device":3,"latency":{"a":"x","b":9}}'])('저장값이 없거나 망가지면 기본값으로 시작한다: %s', (value) => {
  expect(readMic(storage(value))).toEqual({ device: 'default', latency: {} })
})
it('마이크를 못 켠 이유를 한국어로 알린다', () => {
  const texts = ['NotAllowedError', 'NotFoundError', 'OverconstrainedError', 'NotReadableError', 'AbortError'].map((name) => micFailure(new DOMException('raw', name), computerMics))
  expect(new Set(texts).size).toBe(5)
  for (const text of texts) expect(text).not.toContain('raw')
})
