import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { findElement, HookHarness, type Element } from './hookHarness'

const library = vi.hoisted(() => ({ list: [{ id: 'a', title: '종이배', artist: null, duration: 1, path: '/a' }], progress: null, failures: [] as object[], error: null, pick: vi.fn(), receive: vi.fn(), remove: vi.fn(), clearFailures: vi.fn() }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/phone/useBackButton', () => ({ useBackButton: () => {} }))
vi.mock('@/phone/bundled', () => ({}))
import { Button, ResponsiveOverlay } from '@thewrong/ui'
import { PhoneModal } from '@/phone/PhoneModal'
import { SongList } from '@/phone/SongList'

const PHONE = 'src/renderer/src/phone/'
let list: HookHarness
const modal = () => findElement(list.tree, (item: Element) => item.type === PhoneModal && item.props.title === '곡 삭제')!
const press = async (label: string): Promise<void> => {
  ;(findElement(modal().props.footer as never, (item: Element) => item.type === Button && item.props.children === label)!.props.onClick as () => void)(); await list.flush()
}
const askRemove = async (): Promise<void> => { (findElement(list.tree, (item: Element) => item.props.ariaLabel === '종이배 삭제')!.props.onClick as () => void)(); await list.flush() }

beforeEach(async () => { vi.clearAllMocks(); list = new HookHarness(() => SongList({ library, onOpen: () => {}, onScan: () => {} })); await list.flush() })
afterEach(() => list.unmount())

it('아래에 붙는 시트는 시스템 내비게이션 높이만큼 어두운 띠를 두고, 가운데 창에는 두지 않는다', () => {
  const sheet = PhoneModal({ isOpen: true, onClose: () => {}, children: null }) as Element
  expect(sheet.type).toBe(ResponsiveOverlay); expect(sheet.props.open).toBe(true); expect(sheet.props.className).toBe('phone-sheet border-b-[calc(2rem+env(safe-area-inset-bottom))] border-brand-950 pb-0 sm:border-b-0')
})

it('TUI·RPG 테마가 시트 테두리를 바꿔도 시스템 내비게이션 높이를 비운다', () => {
  expect(readFileSync(`${PHONE}phone.css`, 'utf8')).toMatch(/@media \(width < 40rem\) \{\s*:root:is\(\[data-theme='terminal'\], \[data-theme='rpg'\]\) \.phone-sheet \{\s*padding-bottom: calc\(2rem \+ env\(safe-area-inset-bottom\)\);/)
})

it('폰 화면의 창은 모두 이 시트를 쓴다', () => {
  const direct = readdirSync(PHONE, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.tsx') && /\buseConfirm\((?!PhoneModal\))|<MicSettings\b(?![^>]*frame=\{PhoneModal\})|<(?:Modal|ResponsiveOverlay|BottomSheet)\b/.test(readFileSync(PHONE + name, 'utf8')))
  expect(direct).toEqual(['PhoneModal.tsx'])
})

it('곡은 확인한 뒤에만 지운다', async () => {
  expect(modal().props.isOpen).toBe(false)
  await askRemove(); expect(modal().props.isOpen).toBe(true)
  await press('취소'); expect(modal().props.isOpen).toBe(false); expect(library.remove).not.toHaveBeenCalled()
  await askRemove(); await press('삭제')
  expect(library.remove).toHaveBeenCalledExactlyOnceWith('a'); expect(modal().props.isOpen).toBe(false)
})
