import { expect, it } from 'vitest'
import { flattenLyrics, flattenRanges, pickedRanges, sameTarget } from '@/features/editor/flattenLogic'
import type { VocalNote } from '@/lib/api'
import { timingBlock } from './fixtures'

const NOTES: VocalNote[] = [[1, 2, 60], [2, 3, 62], [4, 5, 64], [6, 7, 65]]

it('고른 음을 이웃끼리 묶어 첫 음 시작부터 끝 음 끝까지로 만들고, 고른 음이 없으면 곡 전체다', () => {
  expect(pickedRanges({ notes: NOTES, picked: new Set([3, 1, 0]) })).toEqual([[1, 3], [6, 7]])
  expect(pickedRanges({ notes: NOTES, picked: new Set([1, 2]) })).toEqual([[2, 5]])
  expect(pickedRanges({ notes: NOTES, picked: new Set() })).toBeNull()
})

it('적용한 직후 그대로면 처음 범위를 다시 쓰고, 음이나 선택이 달라졌으면 새로 잰다', () => {
  const applied = { notes: [[1.2, 2.8, 61], ...NOTES.slice(2)] as VocalNote[], picked: [0], ranges: [[1, 3]] as [number, number][] }
  const target = { notes: applied.notes.map((note) => [...note] as VocalNote), picked: new Set([0]) }
  expect(flattenRanges(target, applied)).toBe(applied.ranges)
  expect(flattenRanges({ ...target, picked: new Set([1]) }, applied)).toEqual([[4, 5]])
  expect(flattenRanges({ ...target, notes: [[1.2, 2.7, 61], ...NOTES.slice(2)] }, applied)).toEqual([[1.2, 2.7]])
  expect(flattenRanges(target, null)).toEqual([[1.2, 2.8]])
})

it('곡 전체에 적용한 뒤에도 곡 전체로 이어진다', () => {
  expect(flattenRanges({ notes: NOTES, picked: new Set() }, { notes: NOTES, picked: [], ranges: null })).toBeNull()
  expect(flattenRanges({ notes: NOTES, picked: new Set() }, { notes: NOTES, picked: [], ranges: [[6, 7]] })).toBeNull()
})

it('선택의 순서는 달라도 같은 대상이다', () => {
  expect(sameTarget({ notes: NOTES, picked: new Set([0, 1]) }, { notes: NOTES, picked: new Set([1, 0]) })).toBe(true)
  expect(sameTarget({ notes: NOTES, picked: new Set([0, 1]) }, { notes: NOTES, picked: new Set([0, 2]) })).toBe(false)
})

it('가사는 띄어쓰기를 남긴 줄과 글자마다의 시작을 보내고, 글자가 없는 줄은 뺀다', () => {
  const chars = [{ text: 'a', start: 1, end: 2 }, { text: 'b', start: 2, end: 3 }]
  expect(flattenLyrics([timingBlock({ text: 'a b', chars }), timingBlock({ text: '간주' })])).toEqual([['a b', [1, 2]]])
})
