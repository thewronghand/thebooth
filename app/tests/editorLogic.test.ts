import { describe, expect, it } from 'vitest'
import type { TimingBlock } from '@/lib/api'
import { formatTime, parseTime } from '@/features/editor/timeFormat'
import { besideRange, characterRange, distributeCharacters, draftUpdates, keepSyllableZoom, moveBlock, panKeeping, moveBlocks, moveCharacters, resizeBlock, resizeBlockExactly, sameSlotIssues, revealRange, sameSlotProblems, syllableCenter, syllableZoomAt, windowAt, zoomAround, type Drafts } from '@/features/editor/timelineLogic'
import sameSlotCases from './fixtures/sameSlotCases.json'
import autoOpenCases from './fixtures/autoOpenCases.json'
import { timingBlock } from './fixtures'

const block: TimingBlock = timingBlock({ index: 0, key: 'a', occurrence: 0, text: '가나', show: 1, hide: 3, modified: false, chars: [{ text: '가', start: 1.4, end: 1.8 }, { text: '나', start: 1.8, end: 2.4 }] })

describe('음절 줄 확대', () => {
  const zoom = { base: 20, block: 0, view: [4, 6] as [number, number] }
  it('타임라인 확대율이 같으면 유지하고, 구간만 옮긴 것은 확대율 변경으로 보지 않는다', () => {
    expect(keepSyllableZoom(zoom, [0, 20], 0, [4, 6], 100)).toBe(zoom)
    expect(keepSyllableZoom(zoom, [30.1, 50.1], 0, [4, 6], 100)).toBe(zoom)
    expect(keepSyllableZoom(zoom, [0, 10], 0, [4, 6], 100)).toBeNull()
  })
  it('다른 블록을 고르면 배율은 두고 그 블록을 보이며, 이미 다 보이면 움직이지 않는다', () => {
    expect(keepSyllableZoom(zoom, [0, 20], 1, [10, 11], 100)).toEqual({ base: 20, block: 1, view: [9.5, 11.5] })
    expect(keepSyllableZoom(zoom, [0, 20], 1, [10, 15], 100)).toEqual({ base: 20, block: 1, view: [10, 12] })
    expect(keepSyllableZoom(zoom, [0, 20], 1, [4.5, 5], 100)).toEqual({ base: 20, block: 1, view: [4, 6] })
  })
  it('같은 블록이 일부라도 보이면 두고, 완전히 벗어나면 다시 보인다', () => {
    expect(keepSyllableZoom(zoom, [0, 20], 0, [5.5, 8], 100)).toBe(zoom)
    expect(keepSyllableZoom(zoom, [0, 20], 0, [7, 8], 100)?.view).toEqual([6.5, 8.5])
  })
  it('타임라인과 배율이 같아지면 따로 보는 상태를 끝낸다', () => {
    expect(syllableZoomAt([3, 23], [3, 13], [0, 20], 0)).toBeNull()
    expect(syllableZoomAt([3, 13], [0, 20], [0, 20], 2)).toEqual({ base: 20, block: 2, view: [3, 13] })
  })
  it('배율이 타임라인 배율을 지나치면 그 자리에서 타임라인을 다시 따른다', () => {
    expect(syllableZoomAt([0, 32], [0, 16], [0, 20], 0)).toBeNull()
    expect(syllableZoomAt([0, 16], [0, 32], [0, 20], 0)).toBeNull()
    expect(syllableZoomAt([0, 16], [0, 8], [0, 20], 0)).toEqual({ base: 20, block: 0, view: [0, 16] })
  })
  it('곡 끝을 넘어선 블록도 한 번 맞춘 뒤에는 같은 값을 돌려준다', () => {
    for (const range of [[100, 100.04], [100.1, 100.2], [99, 99]] as [number, number][]) {
      const first = keepSyllableZoom(zoom, [0, 20], 3, range, 100)!
      expect(first.view).toEqual([98, 100])
      expect(keepSyllableZoom(first, [0, 20], 3, range, 100)).toBe(first)
    }
  })
  it('끄는 동안에는 블록이 벗어나도 다시 맞추지 않지만, 타임라인 배율 변경은 따른다', () => {
    expect(keepSyllableZoom(zoom, [0, 20], 0, [7, 8], 100, true)).toBe(zoom)
    expect(keepSyllableZoom(zoom, [0, 10], 0, [7, 8], 100, true)).toBeNull()
  })
  it('옆으로 옮겨도 블록이 조금은 남고, 남은 상태는 다시 맞추지 않는다', () => {
    const right = panKeeping([4, 6], 50, [4, 8], 100)
    const left = panKeeping([4, 6], -50, [4, 8], 100)
    expect(right).toEqual([7.8, 9.8])
    expect(left[0]).toBeCloseTo(2.2)
    for (const view of [right, left]) { const at = { ...zoom, view }; expect(keepSyllableZoom(at, [0, 20], 0, [4, 8], 100)).toBe(at) }
    expect(panKeeping([4, 6], 0.5, [4, 8], 100)).toEqual([4.5, 6.5])
  })
  it('초점이 간 글자가 안 보이면 보이는 만큼만 옮긴다', () => {
    const view: [number, number] = [4, 6]
    expect(revealRange(view, [5, 5.5], 100)).toBe(view)
    expect(revealRange(view, [7, 7.4], 100)).toEqual([5.5, 7.5])
    expect(revealRange(view, [2, 2.5], 100)[0]).toBeCloseTo(1.9)
    expect(revealRange(view, [5, 9], 100)[0]).toBeCloseTo(4.9)
  })
  it('0.5초까지 확대하고 곡 길이까지 축소한다', () => {
    expect(zoomAround([4, 5], 0.1, 4.5, 100, 0.5)).toEqual([4.25, 4.75])
    expect(zoomAround([4, 5], 1000, 4.5, 100, 0.5)).toEqual([0, 100])
    expect(zoomAround([4, 7], 0.1, 5.5, 100)).toEqual([4.5, 6.5])
  })
  it('확대 중심은 보이는 블록 부분의 가운데이고, 안 보이면 블록 가운데다', () => {
    expect(syllableCenter([0, 10], [8, 14])).toBe(9)
    expect(syllableCenter([0, 10], [20, 22])).toBe(21)
  })
})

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
  it('늘이기는 글자 위치를 비율대로 바꾸고 곡 범위 밖은 거부한다', () => {
    const resized = resizeBlock(block, 0, 4, 10)
    expect(resized.chars[0].start).toBeCloseTo(0)
    expect(resized.chars[0].end).toBeCloseTo(4 * 0.4 / 1.0)
    expect(resized.chars[1].end).toBeCloseTo(4)
    expect(resizeBlock(block, -1, 4, 10)).toBe(block)
    expect(resizeBlock(block, 1, 11, 10)).toBe(block)
  })
  it('마지막 글자만 긴 블록의 끝을 줄이면 마지막 글자부터 줄이고 거부하지 않는다', () => {
    const long: TimingBlock = { ...block, chars: [{ text: '가', start: 1, end: 1.1 }, { text: '나', start: 1.1, end: 1.2 }, { text: '다', start: 1.2, end: 6 }] }
    const shorter = resizeBlock(long, 1, 1.5, 10)
    expect(shorter).not.toBe(long)
    expect(shorter.chars.slice(0, 2)).toEqual(long.chars.slice(0, 2))
    expect(shorter.chars[2].start).toBeCloseTo(1.2); expect(shorter.chars[2].end).toBeCloseTo(1.5)
  })
  it('가장자리 글자가 20ms에 닿으면 나머지를 줄이고, 20ms에 닿은 글자는 멈추며 끝까지 가면 고정한다', () => {
    const chars = [{ text: '가', start: 1, end: 1.02 }, { text: '나', start: 1.02, end: 1.42 }, { text: '다', start: 1.52, end: 2 }]
    const line: TimingBlock = { ...block, chars }
    const half = resizeBlock(line, 1, 1.27, 10).chars
    expect(half[2].end - half[2].start).toBeCloseTo(0.02)
    expect(half[0].end - half[0].start).toBeCloseTo(0.02)
    expect(half[1].start).toBeGreaterThanOrEqual(half[0].end - 1e-9)
    expect(half[2].start).toBeGreaterThanOrEqual(half[1].end - 1e-9)
    expect(half[1].end - half[1].start).toBeCloseTo((0.25 - 0.02) * 0.4 / 0.5)
    for (const target of [1.03, 0.5]) {
      const clamped = resizeBlock(line, 1, target, 10).chars
      expect(clamped[0].start).toBeCloseTo(1)
      expect(clamped.at(-1)?.end).toBeCloseTo(1.06)
      for (const char of clamped) expect(char.end - char.start).toBeGreaterThanOrEqual(0.02 - 1e-9)
    }
  })
  it('시작 핸들은 첫 글자부터 줄인다', () => {
    const long: TimingBlock = { ...block, chars: [{ text: '가', start: 1, end: 5 }, { text: '나', start: 5, end: 5.1 }] }
    const shorter = resizeBlock(long, 4.5, 5.1, 10)
    expect(shorter.chars[0]).toMatchObject({ start: 4.5, end: 5 })
    expect(shorter.chars[1]).toEqual(long.chars[1])
    expect(characterRange(resizeBlock(long, 9, 5.1, 10))?.[0]).toBeCloseTo(5.06)
  })
  it('곡 처음에 붙은 블록을 끝까지 줄여도 첫 글자 시작이 0보다 앞이 되지 않는다', () => {
    let at = 0
    const chars = ['가', '나', '다', '라'].map((text) => { const start = at; at += 0.019999999999999574; return { text, start, end: at } })
    chars[3].end = 0.0799999999999983
    const line: TimingBlock = { ...block, show: 0, hide: 1, chars }
    const resized = resizeBlock(line, 0.05, chars[3].end, 10)
    expect(resized.chars[0].start).toBeGreaterThanOrEqual(0)
    expect(draftUpdates({ 0: resized })[0].span![0]).toBeGreaterThanOrEqual(0)
  })
  it('입력 칸용 크기 조절은 요청한 시각을 그대로 맞출 수 없으면 null', () => {
    expect(resizeBlockExactly(block, 1, 1.03, 10)).toBeNull()
    expect(characterRange(resizeBlockExactly(block, 1.4, 2, 10)!)?.[1]).toBeCloseTo(2)
  })
  it('글자 이동은 길이를 유지하고 앞뒤 글자와 곡 범위에서 멈춘다', () => {
    const line: TimingBlock = { ...block, show: 0.9, hide: 3, chars: [{ text: '가', start: 1, end: 1.2 }, { text: '나', start: 1.5, end: 1.7 }, { text: '다', start: 2, end: 2.5 }] }
    const moved = moveCharacters(line, 1, 1, 0.1, 10)
    expect(moved.chars[1].start).toBeCloseTo(1.6); expect(moved.chars[1].end).toBeCloseTo(1.8)
    expect(moveCharacters(line, 1, 1, 5, 10).chars[1].end).toBeCloseTo(2)
    expect(moveCharacters(line, 1, 1, -5, 10).chars[1].start).toBeCloseTo(1.2)
    const group = moveCharacters(line, 1, 2, 9, 10)
    expect(group.chars[2].end).toBeCloseTo(10); expect(group.chars[1].start).toBeCloseTo(9)
    expect(group.hide).toBeCloseTo(10)
    const early = moveCharacters(line, 0, 0, -3, 10)
    expect(early.chars[0].start).toBeCloseTo(0); expect(early.show).toBeCloseTo(0)
  })
  it('여러 블록은 같은 거리로 함께 옮기고 곡 범위에서 함께 멈춘다', () => {
    const second: TimingBlock = { ...block, index: 1, show: 7, hide: 9.5, chars: [{ text: '다', start: 8, end: 9 }] }
    const [a, b] = moveBlocks([block, second], 3, 10)
    expect(a.chars[0].start).toBeCloseTo(2.4); expect(b.chars[0].end).toBeCloseTo(10)
  })
  it('균등 분배는 고른 글자만 같은 길이로 나누고 20ms 미만이면 실행하지 않는다', () => {
    const line: TimingBlock = { ...block, chars: [{ text: '가', start: 1, end: 1.1 }, { text: '나', start: 1.2, end: 1.3 }, { text: '다', start: 1.3, end: 2.5 }, { text: '라', start: 3, end: 3.2 }] }
    const all = distributeCharacters(line, 0, 3)!
    all.chars.forEach((char, index) => { expect(char.start).toBeCloseTo(1 + index * 0.55); expect(char.end).toBeCloseTo(1 + (index + 1) * 0.55) })
    const some = distributeCharacters(line, 1, 2)!
    expect(some.chars[0]).toEqual(line.chars[0]); expect(some.chars[3]).toEqual(line.chars[3])
    expect(some.chars[1]).toMatchObject({ start: 1.2 }); expect(some.chars[1].end).toBeCloseTo(1.85); expect(some.chars[2].end).toBe(2.5)
    const tight: TimingBlock = { ...block, chars: [{ text: '가', start: 1, end: 1.01 }, { text: '나', start: 1.01, end: 1.03 }] }
    expect(distributeCharacters(tight, 0, 1)).toBeNull()
    expect(distributeCharacters(line, 2, 2)).toBeNull()
  })
  it('떠 있는 도구는 음절 범위 오른쪽에 두고, 자리가 없으면 왼쪽, 양쪽 다 없으면 null', () => {
    expect(besideRange([2, 4], [0, 10], 100, 30, 6)).toBe(46)
    expect(besideRange([7, 9], [0, 10], 100, 30, 6)).toBe(34)
    expect(besideRange([1, 9.5], [0, 10], 100, 30, 6)).toBeNull()
    expect(besideRange([-5, -1], [0, 10], 100, 30, 6)).toBe(6)
    expect(besideRange([12, 14], [0, 10], 100, 30, 6)).toBe(64)
  })
  it('떠 있는 도구는 비워 둔 오른쪽 자리에 들어가지 않고 왼쪽으로 간다', () => {
    expect(besideRange([4, 6], [0, 10], 100, 30, 4)).toBe(64)
    expect(besideRange([4, 6], [0, 10], 100, 30, 4, 10)).toBe(6)
    expect(besideRange([1, 5], [0, 10], 100, 30, 4, 10)).toBe(54)
    expect(besideRange([12, 14], [0, 10], 100, 30, 4, 10)).toBe(56)
  })
  it.each(sameSlotCases)('서버와 같은 글자 구간 판정: $name', (testCase) => {
    const { start, end, levels } = testCase
    const line = (index: number, left: number, right: number): TimingBlock => timingBlock({ index, key: 'a', text: '가', show: Math.max(0, left - 1), hide: right + 0.6, chars: [{ text: '가', start: left, end: right }] })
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
    const line = (index: number, start: number, end: number): TimingBlock => timingBlock({ index, key: 'a', text: '가', chars: [{ text: '가', start, end }] })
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
