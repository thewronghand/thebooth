import { describe, expect, it } from 'vitest'
import type { TimingBlock, VocalNote } from '@/lib/api'
import { addNote, dragAxis, mergeNotes, midiAt, moveNotes, nearbyMidi, notesDraft, notesInside, pitchRange, removeNotes, resizeNote, rowBox, semitonesMoved, shownNotes, splitNote, syllableLabels, transposeNotes } from '@/features/editor/pitchLogic'
import { timingBlock } from './fixtures'

const notes: VocalNote[] = [[1, 2, 60], [2, 3, 62], [4, 5, 64]]
const only = (...indices: number[]) => new Set(indices)

describe('초안', () => {
  const saved = { notes, auto: [[0, 1, 50]] as VocalNote[], edited: true }
  it('저장된 값과 같아지면 없어지고, 되돌리기는 고친 곡에서만 남는다', () => {
    expect(notesDraft(notes.map((note): VocalNote => [...note]), saved)).toBeUndefined()
    expect(notesDraft([], saved)).toEqual([])
    expect(notesDraft(null, saved)).toBeNull()
    expect(notesDraft(null, { ...saved, edited: false })).toBeUndefined()
  })
  it('없으면 저장된 음표, 되돌리기 예정이면 자동 음표를 보인다', () => {
    expect(shownNotes(undefined, saved)).toBe(notes)
    expect(shownNotes(null, saved)).toBe(saved.auto)
    expect(shownNotes([], saved)).toEqual([])
  })
})

describe('음역과 줄', () => {
  it('위아래로 3반음을 두고, 좁은 음역은 한 옥타브로 넓히며, 1~127을 넘지 않는다', () => {
    expect(pitchRange([[0, 1, 50], [1, 2, 70]])).toEqual([47, 73])
    expect(pitchRange([[0, 1, 60]])).toEqual([54, 66])
    expect(pitchRange([])).toEqual([54, 66])
    expect(pitchRange([[0, 1, 2], [1, 2, 126]])).toEqual([1, 127])
  })
  it('높이와 자리를 서로 바꾼다', () => {
    const range: [number, number] = [60, 69]
    expect(rowBox(69, range)).toEqual({ top: '0%', height: '10%' })
    expect([midiAt(0, range), midiAt(0.95, range), midiAt(1, range)]).toEqual([69, 60, 60])
    expect([semitonesMoved(-24, 100, range), semitonesMoved(26, 100, range), semitonesMoved(4, 100, range)]).toEqual([2, -3, 0])
  })
  it('3px를 넘으면 더 많이 움직인 방향으로 정한다', () => {
    expect([dragAxis(3, 0), dragAxis(4, 3), dragAxis(-2, -5)]).toEqual([null, 'time', 'pitch'])
  })
})

describe('옮기기와 길이', () => {
  it('고르지 않은 이웃과 곡 양 끝에서 멈추고, 함께 고른 음은 간격을 지킨다', () => {
    expect(moveNotes(notes, only(1), 5, 10)).toEqual([[1, 2, 60], [3, 4, 62], [4, 5, 64]])
    expect(moveNotes(notes, only(1), -1, 10)).toBe(notes)
    expect(moveNotes(notes, only(0, 1), -5, 10)).toEqual([[0, 1, 60], [1, 2, 62], [4, 5, 64]])
    expect(moveNotes(notes, only(0, 1, 2), 9, 10)).toEqual([[6, 7, 60], [7, 8, 62], [9, 10, 64]])
    expect(moveNotes(notes, only(0, 2), 5, 10)).toBe(notes)
  })
  it('소수 오차가 나도 이웃과 겹치지 않는다', () => {
    const close: VocalNote[] = [[0.1, 0.7, 60], [1.1, 1.4, 60]]
    const [left, right] = moveNotes(close, only(1), -9, 10)
    expect(right[0]).toBeGreaterThanOrEqual(left[1])
  })
  it('묶음은 간격을 지킨 채 음역 끝에서 멈춘다', () => {
    expect(transposeNotes(notes, only(0, 2), 5, [57, 67]).map(([, , midi]) => midi)).toEqual([63, 62, 67])
    expect(transposeNotes(notes, only(0), -99).map(([, , midi]) => midi)).toEqual([1, 62, 64])
    expect(transposeNotes(notes, only(), 1)).toBe(notes)
  })
  it('길이는 0.05초 아래로 줄지 않고 이웃과 곡 끝을 넘지 않는다', () => {
    expect(resizeNote(notes, 0, 'start', 5, 10)[0]).toEqual([1.95, 2, 60])
    expect(resizeNote(notes, 1, 'end', 9, 10)[1]).toEqual([2, 4, 62])
    expect(resizeNote(notes, 1, 'start', 0, 10)).toBe(notes)
    expect(resizeNote(notes, 2, 'end', 99, 10)[2]).toEqual([4, 10, 64])
    expect(resizeNote([[1, 1.02, 60], [1.03, 2, 60]], 0, 'end', 1.5, 10)[0]).toEqual([1, 1.02, 60])
  })
})

describe('더하기·나누기·합치기·지우기', () => {
  it('0.3초를 더하고, 좁으면 들어갈 만큼, 0.05초보다 좁거나 음 위면 더하지 않는다', () => {
    expect(addNote(notes, 3.2, 70, 10)).toEqual({ notes: [notes[0], notes[1], [3.2, 3.5, 70], notes[2]], picked: [2] })
    expect(addNote(notes, 3.9, 70, 10)!.notes[2]).toEqual([3.9, 4, 70])
    expect(addNote(notes, 3.96, 70, 10)).toBeNull()
    expect(addNote(notes, 1.5, 70, 10)).toBeNull()
    expect(addNote([], 9.8, 70, 10)).toEqual({ notes: [[9.8, 10, 70]], picked: [0] })
  })
  it('더할 높이는 가장 가까운 음을 따른다', () => {
    expect([nearbyMidi(notes, 3.2), nearbyMidi(notes, 3.8), nearbyMidi([], 1)]).toEqual([62, 64, 60])
  })
  it('재생 위치가 고른 음 안이고 양쪽이 0.05초 이상일 때만 나눈다', () => {
    expect(splitNote(notes, only(0), 1.4)).toEqual({ notes: [[1, 1.4, 60], [1.4, 2, 60], notes[1], notes[2]], picked: [1] })
    expect(splitNote(notes, only(1), 1.4)).toBeNull()
    expect(splitNote(notes, only(0), 1.02)).toBeNull()
    expect(splitNote(notes, only(0), 3.5)).toBeNull()
  })
  it('이웃한 음만 합치고 높이는 가장 긴 음을 따른다', () => {
    const longer: VocalNote[] = [[1, 1.5, 60], [2, 3, 62], [4, 4.2, 64]]
    expect(mergeNotes(longer, only(2, 0, 1))).toEqual({ notes: [[1, 4.2, 62]], picked: [0] })
    expect(mergeNotes(longer, only(0, 2))).toBeNull()
    expect(mergeNotes(longer, only(0))).toBeNull()
  })
  it('고른 음을 지운다', () => {
    expect(removeNotes(notes, only(0, 2)).notes).toEqual([notes[1]])
  })
  it('상자에 닿은 음만 고른다', () => {
    expect(notesInside(notes, { times: [1.5, 4.5], rows: [0, 1] }, [60, 64])).toEqual([0, 1, 2])
    expect(notesInside(notes, { times: [1.5, 4.5], rows: [0, 0.19] }, [60, 64])).toEqual([2])
  })
})

it('가사 줄은 보이는 음절만 시간 순서로 두고, 겹치면 뺀다', () => {
  const block = (index: number, chars: [string, number][]): TimingBlock => (timingBlock({ index, key: `${index}`, occurrence: 0, text: '', show: 0, hide: 9, modified: false, chars: chars.map(([text, start]) => ({ text, start, end: start + 0.1 })) }))
  const blocks = [block(0, [['가', 1], ['나', 1.05], ['다', 3]]), block(1, [['라', 2], ['마', 9]])]
  expect(syllableLabels(blocks, [0, 5], 500, 11).map(({ text }) => text)).toEqual(['가', '라', '다'])
  expect(syllableLabels(blocks, [1, 1.5], 500, 11).map(({ text }) => text)).toEqual(['가', '나'])
  expect(syllableLabels(blocks, [1, 1.5], 150, 11).map(({ text }) => text)).toEqual(['가', '나'])
  expect(syllableLabels(blocks, [1, 1.5], 150, 16).map(({ text }) => text)).toEqual(['가'])
})
