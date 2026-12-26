import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PhoneAppState } from '@shared/phoneApp'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { Button, Modal, SegmentedControl } from '@thewrong/ui'
import { ProgressBar } from '@/components/ProgressBar'
import { QrCode } from '@/components/QrCode'
import { PhoneAppModal } from '@/features/start/PhoneAppModal'

const URL_TEXT = 'http://192.168.0.12:50123/token/thebooth-0.9.0-android.apk'
const OTHER_URL = 'http://10.0.0.5:50124/token/thebooth-0.9.0-android.apk'
const harnesses: HookHarness[] = []
const listeners = new Set<(state: PhoneAppState) => void>()
const thebooth = {
  platform: 'darwin',
  startPhoneApp: vi.fn(async () => {}),
  stopPhoneApp: vi.fn(async () => {}),
  onPhoneApp: (callback: (state: PhoneAppState) => void) => { listeners.add(callback); return () => listeners.delete(callback) }
}
beforeEach(() => { vi.clearAllMocks(); listeners.clear(); vi.stubGlobal('window', { thebooth }) })
afterEach(() => { for (const harness of harnesses.splice(0)) harness.unmount(); vi.unstubAllGlobals() })

async function mount(render: () => ReactNode): Promise<HookHarness> {
  const harness = new HookHarness(render)
  harnesses.push(harness); await harness.flush()
  return harness
}
function body(harness: HookHarness): ReactNode {
  const part = findElement(harness.tree, (item) => typeof item.type === 'function' && item.type.name === 'AppState')!
  return (part.type as (props: object) => ReactNode)(part.props)
}
const footer = (harness: HookHarness, label: string) => findElement(findElement(harness.tree, (item) => item.type === Modal)!.props.footer as ReactNode, (item) => item.type === Button && item.props.children === label)
async function tell(harness: HookHarness, state: PhoneAppState): Promise<ReactNode> {
  for (const listener of listeners) listener(state)
  await harness.flush()
  return body(harness)
}

it('열면 폰 앱 내주기를 시작해 받기 진행률, QR과 설치 안내, 보내기 결과를 차례로 보이고, 닫으면 멈춘다', async () => {
  let isOpen = false
  const harness = await mount(() => PhoneAppModal({ isOpen, onClose: () => {} }))
  expect(thebooth.startPhoneApp).not.toHaveBeenCalled()
  isOpen = true; harness.rerender(); await harness.flush()
  expect(thebooth.startPhoneApp).toHaveBeenCalledOnce()
  expect(JSON.stringify(body(harness))).toContain('확인하는 중')
  expect(findElement(await tell(harness, { status: 'fetching', progress: 0.5 }), (item) => item.type === ProgressBar)?.props.value).toBe(0.5)
  const waiting = await tell(harness, { status: 'waiting', urls: [URL_TEXT], last: 'none' })
  expect(findElement(waiting, (item) => item.type === QrCode)?.props.text).toBe(URL_TEXT)
  expect(JSON.stringify(waiting)).toContain('출처를 알 수 없는 앱 설치')
  expect(findElement(await tell(harness, { status: 'sending', sent: 1, total: 4 }), (item) => item.type === ProgressBar)?.props.value).toBe(0.25)
  const sent = await tell(harness, { status: 'waiting', urls: [URL_TEXT], last: 'sent' })
  expect(findElement(sent, (item) => item.type === QrCode)).toBeDefined()
  expect(findElement(sent, (item) => item.props.role === 'status')?.props.children).toContain('보냈습니다')
  expect(findElement(await tell(harness, { status: 'waiting', urls: [URL_TEXT], last: 'interrupted' }), (item) => item.props.role === 'alert')?.props.children).toContain('끊겼습니다')
  expect(JSON.stringify(await tell(harness, { status: 'done' }))).toContain('보냈습니다')
  expect(footer(harness, '다시 시도')).toBeUndefined()
  isOpen = false; harness.rerender(); await harness.flush()
  expect(thebooth.stopPhoneApp).toHaveBeenCalledOnce()
  expect(listeners.size).toBe(0)
  isOpen = true; harness.rerender(); await harness.flush()
  expect(JSON.stringify(body(harness))).toContain('확인하는 중')
})

it('실패하면 이유를 보이고 다시 시도할 수 있다', async () => {
  const harness = await mount(() => PhoneAppModal({ isOpen: true, onClose: () => {} }))
  for (const [problem, reason] of [['offline', '인터넷'], ['limited', '요청 한도'], ['unavailable', '제대로 내주지'], ['stalled', '멈춰'], ['missing', '릴리스에 없습니다'], ['mismatch', '원본과 다릅니다'], ['disk', '디스크'], ['write', '쓸 수 없습니다'], ['no-address', 'Wi-Fi'], ['listen', '네트워크'], ['expired', '5분']] as const) {
    expect((await tell(harness, { status: 'failed', problem }) as Element).props).toMatchObject({ role: 'alert', children: expect.stringContaining(reason) })
    expect(footer(harness, '다시 시도')).toBeDefined()
  }
  ;(footer(harness, '다시 시도')!.props.onClick as () => void)(); await harness.flush()
  expect(thebooth.stopPhoneApp).toHaveBeenCalledOnce()
  expect(thebooth.startPhoneApp).toHaveBeenCalledTimes(2)
  expect((body(harness) as Element).props.role).toBe('status')
})

it('시작 요청이 실패하면 인터넷 문제로 보인다', async () => {
  thebooth.startPhoneApp.mockRejectedValueOnce(new Error('ipc'))
  const harness = await mount(() => PhoneAppModal({ isOpen: true, onClose: () => {} }))
  await harness.flush()
  expect((body(harness) as Element).props).toMatchObject({ role: 'alert', children: expect.stringContaining('인터넷') })
})

it('가상이 아닌 주소가 여럿이면 주소를 골라 QR을 바꾸고, 하나면 고르기를 두지 않는다', async () => {
  const harness = await mount(() => PhoneAppModal({ isOpen: true, onClose: () => {} }))
  const single = await tell(harness, { status: 'waiting', urls: [URL_TEXT], last: 'none' })
  expect(findElement(single, (item) => item.type === SegmentedControl)).toBeUndefined()
  const many = await tell(harness, { status: 'waiting', urls: [URL_TEXT, OTHER_URL], last: 'none' })
  const control = findElement(many, (item) => item.type === SegmentedControl)!
  expect((control.props.options as { label: string }[]).map((option) => option.label)).toEqual(['192.168.0.12', '10.0.0.5'])
  expect(findElement(many, (item) => item.type === QrCode)?.props.text).toBe(URL_TEXT)
  ;(control.props.onValueChange as (value: string) => void)('1'); await harness.flush()
  expect(findElement(body(harness), (item) => item.type === QrCode)?.props.text).toBe(OTHER_URL)
})
