import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { findElement, HookHarness, type Element } from './hookHarness'

const phone = vi.hoisted(() => ({ link: null as ((linked: object) => void) | null, opening: null as (() => void) | null, discard: vi.fn(async () => {}) }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/phone/native', () => ({ songs: { addListener: async (event: string, listener: (linked: object) => void) => { if (event === 'linked') phone.link = listener; return { remove: async () => {} } } }, stopWith: () => {} }))
vi.mock('@/phone/useBackButton', () => ({ useBackButton: () => {} }))
vi.mock('@/phone/useSongLibrary', () => ({ useSongLibrary: (opening: () => void) => { phone.opening = opening; return {} } }))
vi.mock('@/phone/recording/phoneDesk', async () => ({ phoneDesk: new (await import('@/features/practice/recording/recordingStore')).RecordingDesk({ start: async () => 'one', append: async () => {}, discard: phone.discard }) }))
import { Button } from '@thewrong/ui'
import { LinkedTicketModal } from '@/phone/LinkedTicketModal'
import { PhoneApp } from '@/phone/PhoneApp'
import { PhoneModal } from '@/phone/PhoneModal'
import { QrScreen } from '@/phone/QrScreen'
import { phoneDesk } from '@/phone/recording/phoneDesk'
import { SingScreen } from '@/phone/SingScreen'
import { SongList } from '@/phone/SongList'

const song = { id: 'a', title: '종이배', artist: null, duration: 1, path: '/a' }
let app: HookHarness

const flush = async () => { for (let i = 0; i < 4; i += 1) { await new Promise((resolve) => setTimeout(resolve, 0)); await app.flush() } }
const find = (type: unknown) => findElement(app.tree, (item: Element) => item.type === type)
const asking = () => find(PhoneModal)!
const answer = async (label: string) => { (findElement(asking().props.footer as never, (item: Element) => item.type === Button && item.props.children === label)!.props.onClick as () => void)(); await flush() }
const record = () => phoneDesk.recorderFor(song.id, () => {}).add({ at: 1, pcm: new Int16Array(3 * 44100) }, 0, (from, until) => [{ from, until, position: from, semitones: 0, vocals: false }])
const openFile = async () => { phone.opening!(); await flush() }
const acceptLink = async () => {
  phone.link!({ ticket: 'thebooth://send/1/첫째', size: 1, hosts: [] }); await flush()
  ;(find(LinkedTicketModal)!.props.onAccept as (ticket: string) => void)('thebooth://send/1/첫째'); await flush()
}

beforeEach(async () => {
  phoneDesk.discard(song.id); await new Promise((resolve) => setTimeout(resolve, 0)); vi.clearAllMocks()
  app = new HookHarness(PhoneApp); await flush()
  ;(find(SongList)!.props.onOpen as (opened: object) => void)(song); await flush()
})
afterEach(() => app.unmount())

it('곡 목록·부르기·QR 화면을 모두 어두운 영역(stage) 안에 그린다', async () => {
  const stage = () => findElement(app.tree, (item: Element) => typeof item.props.className === 'string' && item.props.className.split(' ').includes('stage'))!
  const inside = (type: unknown) => findElement(stage() as never, (item: Element) => item.type === type)
  expect(inside(SingScreen)).toBeDefined()
  await openFile(); expect(inside(SongList)).toBeDefined()
  ;(find(SongList)!.props.onScan as () => void)(); await flush(); expect(inside(QrScreen)).toBeDefined()
})

const ways: [string, () => Promise<void>][] = [['연습 파일 열기', openFile], ['QR 링크 받기', acceptLink]]

it.each(ways)('%s: 녹음이 없으면 묻지 않고 곡을 닫는다', async (_name, arrive) => {
  await arrive()
  expect(asking().props.isOpen).toBe(false); expect(find(SingScreen)).toBeUndefined()
})
it.each(ways)('%s: 녹음하는 중이면 묻고, 거절하면 화면과 녹음을 그대로 둔다', async (_name, arrive) => {
  record(); await arrive()
  expect(asking().props).toMatchObject({ isOpen: true, title: '녹음 버리기' }); expect(find(SingScreen)).toBeDefined(); expect(find(QrScreen)).toBeUndefined()
  await answer('취소')
  expect(asking().props.isOpen).toBe(false); expect(find(SingScreen)).toBeDefined(); expect(find(QrScreen)).toBeUndefined()
  expect(phoneDesk.recorded(song.id)).toBe(true); expect(phone.discard).not.toHaveBeenCalled()
})
it.each(ways)('%s: 결과를 보는 중이어도 묻고, 버린다고 하면 지우고 닫는다', async (_name, arrive) => {
  record(); await phoneDesk.keep(song.id); await arrive()
  expect(asking().props.isOpen).toBe(true); expect(find(SingScreen)).toBeDefined()
  await answer('버리고 나가기')
  expect(find(SingScreen)).toBeUndefined(); expect(phone.discard).toHaveBeenCalledWith('one'); expect(phoneDesk.keptFor(song.id)).toBeNull()
})
it('내보내는 중이면 묻고, 다 내보낸 녹음은 묻지 않고 지운다', async () => {
  record(); await phoneDesk.keep(song.id)
  phoneDesk.exportStarted('one'); await openFile()
  expect(asking().props.isOpen).toBe(true); await answer('취소')
  phoneDesk.exportEnded('one', 'content://1'); await openFile()
  expect(asking().props.isOpen).toBe(false); expect(find(SingScreen)).toBeUndefined(); expect(phone.discard).toHaveBeenCalledWith('one')
})
it('QR 링크를 받겠다고 하고 녹음도 버린다고 하면 받기 시작한다', async () => {
  record(); await acceptLink(); await answer('버리고 나가기')
  expect(find(QrScreen)!.props.ticket).toBe('thebooth://send/1/첫째')
})
