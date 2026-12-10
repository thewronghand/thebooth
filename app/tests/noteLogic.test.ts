import { describe, expect, it } from 'vitest'
import { noteBars, noteRange, sharpRows } from '@/features/editor/noteLogic'
import type { VocalNote } from '@/lib/api'

describe('음정 막대가 보일 범위', () => {
  it('음표가 없으면 범위가 없다', () => {
    expect(noteRange([])).toBeNull()
  })
  it('음역이 좁아도 한 옥타브를 보여 작은 차이를 부풀리지 않는다', () => {
    expect(noteRange([[0, 1, 62], [1, 2, 60]])).toEqual([55, 67])
  })
  it('음역이 넓으면 위아래로 반음씩 여유를 둔다', () => {
    expect(noteRange([[0, 1, 75], [1, 2, 50], [2, 3, 60]])).toEqual([49, 76])
  })
  it('부른 시간의 1%가 안 되는 튀는 음은 범위를 넓히지 않는다', () => {
    expect(noteRange([[0, 0.08, 30], [1, 11, 50], [11, 21, 70], [22, 22.08, 100]])).toEqual([49, 71])
  })
})

it('검은건반 자리만 반음 높이의 줄로 깐다', () => {
  const rows = sharpRows([59.5, 71.5], 300, 120)
  expect(rows).toHaveLength(5)
  expect(rows[0]).toEqual({ left: 0, top: 100, width: 300, height: 10 })
})

describe('음정 막대', () => {
  const range: [number, number] = [54, 66]
  it('보는 구간의 시각과 반음 자리에 맞춰 놓고 구간 밖 음표는 그리지 않는다', () => {
    const notes: VocalNote[] = [[0, 2, 60], [1.5, 2.5, 60], [3, 3.5, 65], [4, 5, 60]]
    expect(noteBars(notes, [2, 4], range, 200, 120)).toEqual([
      { left: -50, top: 55, width: 100, height: 10 },
      { left: 100, top: 5, width: 50, height: 10 }
    ])
  })
  it('범위를 벗어난 음은 사라지지 않고 가장자리에 남는다', () => {
    expect(noteBars([[0, 1, 90], [1, 2, 30]], [0, 2], range, 10, 120).map((bar) => bar.top)).toEqual([0, 110])
  })
  it('줄이 낮아도 막대는 3px보다 얇아지지 않고 제 음 자리 가운데 놓인다', () => {
    expect(noteBars([[0, 1, 60]], [0, 2], range, 10, 24)).toEqual([{ left: 0, top: 10.5, width: 5, height: 3 }])
  })
})
