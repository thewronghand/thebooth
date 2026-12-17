import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { findElement, HookHarness, type Element } from './hookHarness'

type Progress = { received: number; total: number }
const phone = vi.hoisted(() => ({
  download: vi.fn(), cancelDownload: vi.fn(async () => {}), discard: vi.fn(async () => {}), progress: null as ((next: Progress) => void) | null
}))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/phone/native', () => ({
  songs: { ...phone, addListener: async (_event: string, listener: (next: Progress) => void) => { phone.progress = listener; return { remove: async () => {} } } },
  stopWith: () => {}
}))
vi.mock('@/phone/useBackButton', () => ({ useBackButton: () => {} }))
import { ProgressBar } from '@/components/ProgressBar'
import { QrCamera } from '@/phone/QrCamera'
import { QrScreen } from '@/phone/QrScreen'
import { Button } from '@thewrong/ui'
import phoneTicket from './fixtures/phoneTicket.json'

let ticket: string | null = null
let paused = false
const props = { onTicket: (next: string | null) => { ticket = next; screen.rerender() }, onClose: vi.fn(), onReceived: vi.fn(), onPickFile: vi.fn() }
let screen: HookHarness
let receiving: HookHarness | undefined
let finish: (result: object) => void

const flush = async (): Promise<void> => { for (let i = 0; i < 4; i += 1) { await new Promise((resolve) => setTimeout(resolve, 0)); await screen.flush(); await receiving?.flush() } }
const camera = () => findElement(screen.tree, (item) => item.type === QrCamera)
const alert = () => findElement(screen.tree, (item) => item.props.role === 'alert')?.props.children
const button = (tree: unknown, label: string) => findElement(tree as never, (item: Element) => item.type === Button && item.props.children === label)
const press = (tree: unknown, label: string): void => (button(tree, label)!.props.onClick as () => void)()
const scan = async (text: string): Promise<void> => {
  (camera()!.props.onText as (value: string) => void)(text); await flush()
  const part = findElement(screen.tree, (item) => typeof item.type === 'function' && 'ticket' in item.props)
  if (part) { receiving = new HookHarness(() => (part.type as (value: object) => never)(part.props)); await flush() }
}

beforeEach(async () => {
  vi.clearAllMocks(); receiving = undefined; ticket = null; paused = false
  phone.download.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
  screen = new HookHarness(() => QrScreen({ ...props, ticket, paused })); await flush()
})
afterEach(() => { screen.unmount(); receiving?.unmount() })

it('다른 QR이면 알리고 계속 찍으며, 받기를 시작하지 않는다', async () => {
  await scan('https://example.com')
  expect(findElement(screen.tree, (item) => item.props.role === 'status')!.props.children).toBe('thebooth가 만든 QR이 아닙니다.')
  expect(camera()).toBeDefined(); expect(phone.download).not.toHaveBeenCalled()
})

it('찍으면 카메라를 닫고 진행률을 보이며, 다 받으면 등록으로 넘긴다', async () => {
  await scan(phoneTicket.text)
  expect(camera()).toBeUndefined(); expect(phone.download).toHaveBeenCalledWith({ ticket: phoneTicket.text })
  phone.progress!({ received: 50e6, total: 200e6 }); await flush()
  expect(findElement(receiving!.tree, (item) => item.type === ProgressBar)!.props.value).toBe(0.25)
  expect(findElement(receiving!.tree, (item) => item.props.children === '50.0MB / 200.0MB')).toBeDefined()
  finish({ token: 'a', path: '/a' }); await flush()
  expect(props.onReceived).toHaveBeenCalledExactlyOnceWith({ name: 'QR로 받은 파일', token: 'a', path: '/a' })
  expect(phone.discard).not.toHaveBeenCalled()
})

it('취소하면 네이티브 받기를 멈추고, 그 사이 다 받은 파일은 지운다', async () => {
  await scan(phoneTicket.text)
  press(receiving!.tree, '취소'); expect(props.onClose).toHaveBeenCalledOnce()
  receiving!.unmount(); expect(phone.cancelDownload).toHaveBeenCalledOnce()
  finish({ token: 'a', path: '/a' }); await flush()
  expect(phone.discard).toHaveBeenCalledWith({ token: 'a' }); expect(props.onReceived).not.toHaveBeenCalled()
})

it.each([
  ['unreachable', ['같은 Wi-Fi', '게스트 Wi-Fi', '방화벽']], ['expired', ['이미 쓴 QR', '새로 띄워']], ['interrupted', ['끊겼습니다']], ['damaged', ['버렸습니다']], ['newer', ['업데이트']], ['large', ['너무 큽니다']], [undefined, ['저장 공간']]
])('받지 못하면(%s) 이유를 알리고 다시 찍거나 파일로 등록할 수 있다', async (problem, words) => {
  await scan(phoneTicket.text); finish({ problem }); await flush()
  for (const word of words) expect(alert()).toContain(word)
  press(screen.tree, '파일로 등록'); expect(props.onPickFile).toHaveBeenCalledOnce()
  press(screen.tree, '다시 찍기'); await flush(); expect(camera()).toBeDefined()
})

it('카메라 권한이 없으면 이유와 파일로 등록하는 길을 알린다', async () => {
  (camera()!.props.onProblem as (problem: string) => void)('denied'); await flush()
  expect(alert()).toContain('카메라 권한'); expect(alert()).toContain('파일로 등록'); expect(button(screen.tree, '파일로 등록')).toBeDefined()
})

it('밖에서 온 링크를 물어보는 동안에는 찍은 QR로 받기를 시작하지 않는다', async () => {
  paused = true; screen.rerender(); await flush()
  await scan(phoneTicket.text)
  expect(ticket).toBeNull(); expect(phone.download).not.toHaveBeenCalled()
})
