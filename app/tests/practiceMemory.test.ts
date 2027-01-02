import { expect, it } from 'vitest'
import type { Song } from '@/lib/api'
import { initialPractice, practiceLock } from '@/features/practice/practiceLogic'
import { PRACTICE_KEY, readPractice, writePractice } from '@/features/practice/practiceMemory'

function storage(initial?: string) {
  const values = new Map(initial === undefined ? [] : [[PRACTICE_KEY, initial]])
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) }, removeItem: (key: string) => { values.delete(key) } }
}
const song = (patch: object = {}) => ({ id: 'a', status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, job: null, note_count: 3, export_defaults: { guide: true, variants: [{ key: 2, gender: null }] }, ...patch }) as unknown as Song

it('곡마다 따로 기억한다', () => {
  const store = storage()
  writePractice('a', { semitones: 3, vocals: true, guide: false }, store)
  writePractice('b', { semitones: -5, vocals: false, guide: true }, store)
  expect(readPractice('a', store)).toEqual({ semitones: 3, vocals: true, guide: false })
  expect(readPractice('b', store)).toEqual({ semitones: -5, vocals: false, guide: true })
  expect(readPractice('c', store)).toBeNull()
})

it.each(['{', '[]', 'null', '{"a":{"semitones":13,"vocals":true,"guide":true}}', '{"a":{"semitones":1.5,"vocals":true,"guide":true}}', '{"a":{"semitones":1}}'])('망가진 저장값은 쓰지 않고 다음 저장은 된다: %s', (value) => {
  const store = storage(value)
  expect(readPractice('a', store)).toBeNull()
  writePractice('a', { semitones: 1, vocals: false, guide: false }, store)
  expect(readPractice('a', store)?.semitones).toBe(1)
})

it('저장소를 못 써도 던지지 않는다', () => {
  const broken = { getItem: () => { throw new Error('막힘') }, setItem: () => { throw new Error('막힘') }, removeItem: () => {} }
  expect(readPractice('a', broken)).toBeNull(); expect(readPractice('a', null)).toBeNull()
  expect(() => writePractice('a', { semitones: 1, vocals: false, guide: false }, broken)).not.toThrow()
})

it('기억한 값이 없으면 곡에 저장된 키·가이드로 시작하고 보컬은 끈다', () => {
  expect(initialPractice(song(), null)).toEqual({ semitones: 2, vocals: false, guide: true })
  expect(initialPractice(song({ export_defaults: null }), null)).toEqual({ semitones: 0, vocals: false, guide: false })
  expect(initialPractice(song(), { semitones: -4, vocals: true, guide: false })).toEqual({ semitones: -4, vocals: true, guide: false })
})

it('음표가 없으면 가이드를 켠 채로 시작하지 않는다', () => {
  expect(initialPractice(song({ note_count: 0 }), { semitones: 0, vocals: false, guide: true }).guide).toBe(false)
})

it('만들기 전과 만드는 중에는 이유와 함께 잠근다', () => {
  expect(practiceLock(song())).toBeNull()
  expect(practiceLock(song({ status: { separation: 'none' } }))).toContain('먼저 만들기')
  expect(practiceLock(song({ status: { separation: 'stale' } }))).toContain('먼저 만들기')
  for (const kind of ['make', 'prepare']) expect(practiceLock(song({ job: { kind } })), kind).toContain('만드는 중')
  expect(practiceLock(song({ job: { kind: 'export' } }))).toBeNull()
})
