import { expect, it } from 'vitest'
import { framePlace, picturePlace } from '@/features/editor/picturePlace'
import { slotPainters } from '@/features/editor/live/live'
import type { LayerBox, SceneLayout } from '@/lib/api'

const canvas = { smooth: '#E9ECF2', dots: '#0C0A07', rpg: '#F3E3BE' }

it('세로 화면의 그림은 세로 크기에 맞춰 놓고, 그림 칸이 없으면 숨긴다', () => {
  const layout: SceneLayout = { name: 'panel', picture: [360, 390, 720, 780], canvas, panels_stay: true }
  expect(picturePlace(layout, false)).toEqual({ left: '50%', top: '25%', width: '50%', height: '25%' })
  expect(picturePlace({ ...layout, name: 'tall', picture: [640, 180, 1280, 720] }, false)).toEqual({ left: '50%', top: '25%', width: '50%', height: '75%' })
  expect(picturePlace({ name: 'panel', canvas, panels_stay: true }, false)).toEqual({ visibility: 'hidden' })
})

it('세로 MP4의 틀 안에서 화면을 비율 그대로 줄이고, 위아래를 틀 밖으로 밀어 가운데에 놓는다', () => {
  const place = framePlace({ size: [720, 1280], kept: [0, 100, 720, 1540], placed: [40, 0, 680, 1280] }, 'panel')
  const share = (name: 'left' | 'top' | 'width' | 'height') => Number.parseFloat(String(place[name]))
  expect(share('left')).toBeCloseTo(40 / 720 * 100)
  expect(share('width')).toBeCloseTo(640 / 720 * 100)
  expect(share('top')).toBeCloseTo(-100 * 8 / 9 / 1280 * 100)
  expect(share('height')).toBeCloseTo(1560 * 8 / 9 / 1280 * 100)
})

it('여섯째 칸까지 그린다', () => {
  const box: LayerBox = [0, 0, 208, 220]
  const scene = { notes: [{ start: 0, end: 1, midi: 60 }], levels: [], levelRate: 20 }
  const boxes = { square: box, wide: box, second: box, third: box, fourth: box, fifth: box, sixth: box }
  const small = { second: 'graph', third: 'ring', fourth: 'wave', fifth: 'vector' } as const
  expect(slotPainters(scene, 'radar', 'bars', boxes, 'smooth', small)).toHaveLength(6)
  expect(slotPainters(scene, 'radar', 'bars', boxes, 'smooth', { ...small, sixth: 'spectrum' })).toHaveLength(7)
})
