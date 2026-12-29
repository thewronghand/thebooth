import { expect, it } from 'vitest'
import { picturePlace } from '@/features/editor/picturePlace'
import { slotPainters } from '@/features/editor/live/live'
import type { LayerBox, SceneLayout } from '@/lib/api'

const canvas = { smooth: '#E9ECF2', dots: '#0C0A07', rpg: '#F3E3BE' }

it('세로 화면의 그림은 세로 크기에 맞춰 놓고, 그림 칸이 없으면 숨긴다', () => {
  const layout: SceneLayout = { name: 'panel', picture: [360, 390, 720, 780], canvas, panels_stay: true }
  expect(picturePlace(layout, false)).toEqual({ left: '50%', top: '25%', width: '50%', height: '25%' })
  expect(picturePlace({ ...layout, name: 'tall', picture: [640, 180, 1280, 720] }, false)).toEqual({ left: '50%', top: '25%', width: '50%', height: '75%' })
  expect(picturePlace({ name: 'panel', canvas, panels_stay: true }, false)).toEqual({ visibility: 'hidden' })
})

it('여섯째 칸까지 그린다', () => {
  const box: LayerBox = [0, 0, 208, 220]
  const scene = { notes: [{ start: 0, end: 1, midi: 60 }], levels: [], levelRate: 20 }
  const boxes = { square: box, wide: box, second: box, third: box, fourth: box, fifth: box, sixth: box }
  const small = { second: 'graph', third: 'ring', fourth: 'wave', fifth: 'vector' } as const
  expect(slotPainters(scene, 'radar', 'bars', boxes, 'smooth', small)).toHaveLength(6)
  expect(slotPainters(scene, 'radar', 'bars', boxes, 'smooth', { ...small, sixth: 'spectrum' })).toHaveLength(7)
})
