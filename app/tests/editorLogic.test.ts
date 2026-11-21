import { describe, expect, it } from 'vitest'
import type { TimingBlock } from '@/lib/api'
import { formatTime, parseTime } from '@/features/editor/timeFormat'
import { characterRange, draftUpdates, moveBlock, resizeBlock, sameSlotIssues, sameSlotProblems, windowAt, type Drafts } from '@/features/editor/timelineLogic'
import sameSlotCases from './fixtures/sameSlotCases.json'
import autoOpenCases from './fixtures/autoOpenCases.json'

const block: TimingBlock = { index: 0, key: 'a', occurrence: 0, text: '가나', show: 1, hide: 3, modified: false, chars: [{ text: '가', start: 1.4, end: 1.8 }, { text: '나', start: 1.8, end: 2.4 }] }

describe('편집기 시각', () => {
  it('센티초로 반올림하고 한 시간이 넘어도 분으로 표시한다', () => {
    expect(formatTime(59.999)).toBe('1:00.00')
    expect(formatTime(1.005)).toBe('0:01.01')
    expect(formatTime(62.345)).toBe('1:02.35')
    expect(formatTime(3602.35)).toBe('60:02.35')
    expect(formatTime(-5)).toBe('0:00.00')
    for (const value of [0, 0.01, 62.35, 3659.99]) expect(parseTime(formatTime(value))).toBeCloseTo(value, 2)
  })
  it('초 또는 분:초를 받아들이고 부적절한 값을 거부한다', () => {
    for (const input of ['1:02.35', '62.35', ' 62.35 ']) expect(parseTime(input)).toBeCloseTo(62.35)
    expect(parseTime('62')).toBe(62)
    expect(parseTime('1:2.3')).toBeCloseTo(62.3)
    for (const input of ['', '-1', '1:60', '1:02:03', '1.', 'NaN', '2e3']) expect(parseTime(input)).toBeNull()
  })
})

describe('블록 편집', () => {
  it('이동은 글자와 표시 시간을 함께 옮기고 곡 범위로 제한한다', () => {
    const moved = moveBlock(block, 2, 10)
    expect(moved.show).toBe(3); expect(moved.chars[0].start).toBeCloseTo(3.4)
    expect(characterRange(moveBlock(block, -10, 10))?.[0]).toBeCloseTo(0)
    expect(characterRange(moveBlock(block, 100, 10))?.[1]).toBeCloseTo(10)
  })
  it('늘이기는 글자 위치를 비율대로 바꾸고 20ms 미만은 거부한다', () => {
    const resized = resizeBlock(block, 0, 4, 10)
    expect(resized.chars[0].start).toBeCloseTo(0)
    expect(resized.chars[1].end).toBeCloseTo(4)
    expect(resizeBlock(block, 1, 1.04, 10)).toBe(block)
    expect(resizeBlock(block, -1, 4, 10)).toBe(block)
  })
  it.each(sameSlotCases)('서버와 같은 글자 구간 판정: $name', (testCase) => {
    const { start, end, levels } = testCase
    const line = (index: number, left: number, right: number): TimingBlock => ({ ...block, index, show: Math.max(0, left - 1), hide: right + 0.6, chars: [{ text: '가', start: left, end: right }] })
    const kind = 'kind' in testCase ? testCase.kind : undefined
    const previous = line(0, ('prevStart' in testCase ? testCase.prevStart : undefined) ?? 10, ('prevEnd' in testCase ? testCase.prevEnd : undefined) ?? 11)
    let current = line(2, start, end)
    let drafts: Drafts = { 0: previous, 2: current }
    if (kind === 'normalized') {
      previous.chars = [{ text: '가', start: 10, end: 10.02 }, { text: '나', start: 10.02, end: 10.04 }, { text: '다', start: 10.04, end: 10.06 }]
      previous.output_start = 10; previous.output_end = 10.03
      drafts = { 2: current }
    } else if (kind === 'reset') {
      current = { ...line(2, 15.5, 16.5), modified: true, auto_start: start, auto_end: end, output_start: 15.5, output_end: 16.5 }
      drafts = { 2: null }
    }
    expect(Object.fromEntries(sameSlotProblems([previous, line(1, 12, 13), current], drafts))).toEqual(levels)
  })
  it('요청과 관계없는 먼 같은 자리 줄은 노랗게 표시하지 않는다', () => {
    const line = (index: number, start: number, end: number): TimingBlock => ({ ...block, index, chars: [{ text: '가', start, end }] })
    const lines = [line(0, 1, 2), line(4, 10, 11), line(6, 11.4, 12)]
    expect(sameSlotProblems(lines, { 0: lines[0] }).size).toBe(0)
    expect(Object.fromEntries(sameSlotProblems(lines, { 4: lines[1] }))).toEqual({ 4: 'warning' })
  })
  it('span 없는 옛 글자 수정본이 있어도 내보내기 첫 계산의 역전을 빨갛게 표시한다', () => {
    const first: TimingBlock = { ...block, index: 0, auto_start: 10, auto_end: 11, output_start: 10, output_end: 11, chars: [{ text: '가', start: 10, end: 11 }] }
    const previous: TimingBlock = { ...block, index: 2, modified: true, span: null, auto_start: 14, auto_end: 15, output_start: 15.8, output_end: 16.6, chars: [{ text: '다', start: 15.8, end: 16.6 }] }
    const draft: TimingBlock = { ...first, chars: [{ text: '가', start: 15.5, end: 16.5 }] }
    expect(Object.fromEntries(sameSlotProblems([first, previous], { 0: draft }))).toEqual({ 0: 'error', 2: 'error' })
  })
  it.each(autoOpenCases)('자동 배치 열기 색 개수: $name', ({ times, yellow }) => {
    const line = (index: number, start: number, end: number): TimingBlock => ({ ...block, index, output_start: start, output_end: end, chars: [{ text: '가', start, end }] })
    const auto = times.map(([start, end], index) => line(index, start, end))
    const issues = sameSlotIssues(auto)
    expect(issues.filter((issue) => issue.level === 'warning')).toHaveLength(yellow)
    if (yellow) expect(issues).toMatchObject([{ index: 2, code: 'late_show', level: 'warning', seconds: 0.13 }])
  })
  it('여러 수정과 자동값 복원을 인덱스 순서의 요청으로 바꾼다', () => {
    const moved = moveBlock(block, 1, 10)
    const request = draftUpdates({ 3: null, 0: moved })
    expect(request[0]).toEqual({ index: 0, span: [2.4, 3.4], chars: [[2.4, 2.8], [2.8, 3.4]] })
    expect(request[1]).toEqual({ index: 3 })
    expect(windowAt(-4, 2, 10)).toEqual([0, 2])
    expect(windowAt(9, 2, 10)).toEqual([8, 10])
  })
})
