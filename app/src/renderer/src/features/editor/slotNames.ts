import type { AnyLayout, SlotName } from '@/lib/api'

export type PickedSlot = SlotName | 'wide'
export type NamedSlot = readonly [slot: SlotName, name: string]

export const SLOT_NAMES: Record<AnyLayout | 'full', { squares: readonly NamedSlot[]; wide: string }> = {
  full: { squares: [['square', '왼쪽']], wide: '아래' },
  tall: { squares: [['square', '오른쪽 위'], ['second', '오른쪽 아래']], wide: '가사 아래' },
  sheet: { squares: [['square', '오른쪽'], ['second', '왼쪽 아래']], wide: '가운데 아래' },
  collage: { squares: [['square', '오른쪽 위'], ['second', '오른쪽 아래'], ['third', '왼쪽 가운데'], ['fourth', '왼쪽 아래']], wide: '가사 아래' },
  strip: { squares: [['third', '맨 아래 첫째'], ['fourth', '맨 아래 둘째'], ['second', '맨 아래 셋째'], ['square', '맨 아래 넷째']], wide: '맨 위' },
  gauge: { squares: [['third', '위 가운데'], ['fourth', '위 오른쪽'], ['second', '아래 왼쪽'], ['fifth', '아래 가운데'], ['square', '아래 오른쪽']], wide: '위 왼쪽' },
  scene: { squares: [['square', '오른쪽 위'], ['third', '오른쪽 아래 첫째'], ['fourth', '오른쪽 아래 둘째']], wide: '오른쪽 가운데' },
  panel: { squares: [['square', '맨 위 왼쪽'], ['third', '가운데 왼쪽'], ['second', '가운데 오른쪽'], ['fourth', '맨 아래 왼쪽'], ['fifth', '맨 아래 가운데'], ['sixth', '맨 아래 오른쪽']], wide: '가사 아래' },
  cinema: { squares: [['square', '가운데 왼쪽'], ['third', '가운데 오른쪽'], ['second', '맨 아래 왼쪽'], ['fourth', '맨 아래 오른쪽']], wide: '가로로 긴 칸' },
  poster: { squares: [['square', '위 첫째'], ['second', '위 둘째'], ['third', '위 셋째'], ['fourth', '맨 아래 왼쪽'], ['fifth', '맨 아래 가운데'], ['sixth', '맨 아래 오른쪽']], wide: '가사 아래' },
  duo: { squares: [['third', '위 첫째'], ['fourth', '위 둘째'], ['square', '가운데'], ['fifth', '맨 아래 왼쪽'], ['second', '맨 아래 오른쪽']], wide: '가사 아래' },
  twin: { squares: [['square', '가사 위'], ['second', '가사 아래'], ['third', '맨 아래 왼쪽'], ['fourth', '맨 아래 오른쪽']], wide: '맨 위' },
  pillar: { squares: [['square', '위 둘째'], ['third', '가운데 왼쪽'], ['fourth', '가운데 오른쪽'], ['second', '가사 위']], wide: '맨 위' }
}

export function hasSlot(layout: AnyLayout | undefined, slot: PickedSlot): boolean {
  return slot === 'wide' || SLOT_NAMES[layout ?? 'full'].squares.some(([name]) => name === slot)
}
