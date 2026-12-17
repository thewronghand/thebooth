import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { findElement, HookHarness, type Element } from './hookHarness'

const phone = vi.hoisted(() => ({ link: null as ((linked: object) => void) | null }))
const library = vi.hoisted(() => ({ receive: vi.fn(), pick: vi.fn() }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/phone/native', () => ({ songs: { addListener: async (event: string, listener: (linked: object) => void) => { if (event === 'linked') phone.link = listener; return { remove: async () => {} } } }, stopWith: () => {} }))
vi.mock('@/phone/useBackButton', () => ({ useBackButton: () => {} }))
vi.mock('@/phone/useSongLibrary', () => ({ useSongLibrary: () => library }))
import { Button } from '@thewrong/ui'
import { LinkedTicketModal } from '@/phone/LinkedTicketModal'
import { PhoneApp } from '@/phone/PhoneApp'
import { PhoneModal } from '@/phone/PhoneModal'
import { QrScreen } from '@/phone/QrScreen'
import { SingScreen } from '@/phone/SingScreen'
import { SongList } from '@/phone/SongList'

const first = { ticket: 'thebooth://send/1/첫째', size: 52.6e6, hosts: ['192.168.0.12', '10.0.0.5'] }
const second = { ...first, ticket: 'thebooth://send/1/둘째' }
const song = { id: 'a', title: '종이배', artist: null, duration: 1, path: '/a' }
let app: HookHarness

const find = (type: unknown) => findElement(app.tree, (item: Element) => item.type === type)
const call = async (type: unknown, name: string, ...args: unknown[]): Promise<void> => { (find(type)!.props[name] as (...values: unknown[]) => void)(...args); await app.flush() }
const link = async (linked: object): Promise<void> => { phone.link!(linked); await app.flush() }
const modal = () => LinkedTicketModal(find(LinkedTicketModal)!.props as never) as Element
const press = async (label: string): Promise<void> => {
  const footer = modal().props.footer as ReactNode
  ;(findElement(footer, (item) => item.type === Button && item.props.children === label)!.props.onClick as () => void)(); await app.flush()
}
const question = (): string => {
  const part = findElement(modal(), (item) => typeof item.type === 'function' && 'hosts' in item.props)!
  return JSON.stringify((part.type as (props: object) => unknown)(part.props))
}

beforeEach(async () => { vi.clearAllMocks(); app = new HookHarness(PhoneApp); await app.flush() })
afterEach(() => app.unmount())

it('밖에서 온 링크는 받기 전에 묻고, 거절하면 아무것도 하지 않는다', async () => {
  expect(modal().type).toBe(PhoneModal); expect(modal().props.isOpen).toBe(false)
  await link(first)
  expect(modal().props.isOpen).toBe(true); expect(question()).toContain('52.6MB'); expect(question()).toContain('192.168.0.12, 10.0.0.5')
  expect(find(QrScreen)).toBeUndefined()
  await press('취소')
  expect(modal().props.isOpen).toBe(false); expect(find(QrScreen)).toBeUndefined()
})

it('받기를 누르면 그 링크로 바로 받고, 끝나면 등록한다', async () => {
  await link(first); await press('받기')
  expect(find(QrScreen)!.props).toMatchObject({ ticket: first.ticket, paused: false }); expect(modal().props.isOpen).toBe(false)
  await call(QrScreen, 'onReceived', { name: 'QR로 받은 파일' })
  expect(find(QrScreen)).toBeUndefined(); expect(library.receive).toHaveBeenCalledWith([{ name: 'QR로 받은 파일' }])
})

it('부르는 중이면 물어보는 동안 그대로 두고, 받기를 눌러야 곡을 닫는다', async () => {
  await call(SongList, 'onOpen', song)
  await link(first); expect(find(SingScreen)).toBeDefined()
  await press('취소'); expect(find(SingScreen)).toBeDefined()
  await link(first); await press('받기')
  expect(find(SingScreen)).toBeUndefined(); expect(find(QrScreen)!.props.ticket).toBe(first.ticket)
})

it('받는 중에 같은 링크가 또 오면 무시하고, 다른 링크면 바꿀지 묻는다', async () => {
  await link(first); await press('받기')
  await link(first); expect(modal().props.isOpen).toBe(false)
  await link(second); expect(question()).toContain('지금 받고 있는 곡은 취소됩니다')
  expect(find(QrScreen)!.props.ticket).toBe(first.ticket)
  await press('받기'); expect(find(QrScreen)!.props.ticket).toBe(second.ticket)
})

it('앱 안에서 QR을 찍던 중이면 묻는 동안 찍기를 멈추고, 거절하면 이어서 찍는다', async () => {
  await call(SongList, 'onScan'); await link(first)
  expect(find(QrScreen)!.props).toMatchObject({ ticket: null, paused: true }); expect(question()).not.toContain('취소됩니다')
  await press('취소'); expect(find(QrScreen)!.props).toMatchObject({ ticket: null, paused: false })
  await call(QrScreen, 'onTicket', second.ticket); expect(find(QrScreen)!.props.ticket).toBe(second.ticket)
})

it('잘못된 링크는 묻지 않고 이유를 알린다', async () => {
  await link({ problem: 'foreign' })
  expect(findElement(modal(), (item) => item.props.role === 'alert')!.props.children).toBe('thebooth가 만든 QR이 아닙니다.')
  await press('확인'); expect(modal().props.isOpen).toBe(false); expect(find(QrScreen)).toBeUndefined()
})

it('묻는 동안 온 다른 링크는 무시해 읽은 그 링크만 받는다', async () => {
  await link(first); await link({ ...second, hosts: ['10.9.9.9'] }); await link({ problem: 'foreign' })
  expect(question()).toContain('192.168.0.12, 10.0.0.5'); expect(question()).not.toContain('10.9.9.9')
  await press('받기'); expect(find(QrScreen)!.props.ticket).toBe(first.ticket)
})

it('잘못된 링크를 알리는 중에 온 바른 링크는 묻는다', async () => {
  await link({ problem: 'foreign' }); await link(first)
  expect(question()).toContain('192.168.0.12')
})

it('받기에 실패한 뒤 같은 링크를 다시 열면 다시 묻고 받는다', async () => {
  await link(first); await press('받기')
  await call(QrScreen, 'onTicket', null)
  await link(first); expect(modal().props.isOpen).toBe(true); expect(question()).not.toContain('취소됩니다')
  await press('받기'); expect(find(QrScreen)!.props.ticket).toBe(first.ticket)
})
