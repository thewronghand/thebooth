import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PhoneSendState } from '@shared/phoneSend'
import { snapshot } from './fixtures'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { Button, Modal } from '@thewrong/ui'
import { ProgressBar } from '@/components/ProgressBar'
import { QrCode } from '@/components/QrCode'
import { IconAction } from '@/features/songs/IconAction'
import { PhoneSendModal } from '@/features/songs/PhoneSendModal'
import { SongJobProgress } from '@/features/songs/SongJobProgress'

const FILE = '/내보내기/종이배.boothplay'
const harnesses: HookHarness[] = []
const listeners = new Set<(state: PhoneSendState) => void>()
const thebooth = {
  platform: 'darwin',
  startPhoneSend: vi.fn(async () => {}),
  stopPhoneSend: vi.fn(async () => {}),
  onPhoneSend: (callback: (state: PhoneSendState) => void) => { listeners.add(callback); return () => listeners.delete(callback) }
}
beforeEach(() => { vi.clearAllMocks(); listeners.clear(); vi.stubGlobal('window', { thebooth }) })
afterEach(() => { for (const harness of harnesses.splice(0)) harness.unmount(); vi.unstubAllGlobals() })

async function mount(render: () => ReactNode): Promise<HookHarness> {
  const harness = new HookHarness(render)
  harnesses.push(harness); await harness.flush()
  return harness
}
function body(harness: HookHarness): ReactNode {
  const part = findElement(harness.tree, (item) => typeof item.type === 'function' && item.type.name === 'SendState')!
  return (part.type as (props: object) => ReactNode)(part.props)
}
const footer = (harness: HookHarness, label: string) => findElement(findElement(harness.tree, (item) => item.type === Modal)!.props.footer as ReactNode, (item) => item.type === Button && item.props.children === label)
async function tell(harness: HookHarness, state: PhoneSendState): Promise<ReactNode> {
  for (const listener of listeners) listener(state)
  await harness.flush()
  return body(harness)
}

it('열면 보내기를 시작하고 QR, 진행률, 완료를 차례로 보이며, 닫으면 멈춘다', async () => {
  let path: string | null = FILE
  const harness = await mount(() => PhoneSendModal({ path, onClose: () => {} }))
  expect(thebooth.startPhoneSend).toHaveBeenCalledExactlyOnceWith(FILE)
  expect(findElement(await tell(harness, { status: 'waiting', ticket: 'thebooth://send/1', interrupted: false }), (item) => item.type === QrCode)?.props.text).toBe('thebooth://send/1')
  expect(findElement(body(harness), (item) => item.props.role === 'alert')).toBeUndefined()
  expect(findElement(await tell(harness, { status: 'sending', sent: 1, total: 4 }), (item) => item.type === ProgressBar)?.props.value).toBe(0.25)
  const again = await tell(harness, { status: 'waiting', ticket: 'thebooth://send/1', interrupted: true })
  expect(findElement(again, (item) => item.props.role === 'alert')?.props.children).toContain('끊겼습니다')
  expect(findElement(again, (item) => item.type === QrCode)).toBeDefined()
  expect(JSON.stringify(await tell(harness, { status: 'done' }))).toContain('폰으로 보냈습니다')
  expect(thebooth.stopPhoneSend).not.toHaveBeenCalled()
  path = null; harness.rerender(); await harness.flush()
  expect(thebooth.stopPhoneSend).toHaveBeenCalledOnce()
  expect(listeners.size).toBe(0)
})

it('실패하면 이유를 보이고 다시 시도할 수 있으며, 너무 큰 파일은 다시 시도하지 않는다', async () => {
  const harness = await mount(() => PhoneSendModal({ path: FILE, onClose: () => {} }))
  expect(footer(harness, '다시 시도')).toBeUndefined()
  for (const [problem, reason] of [['expired', '5분'], ['no-address', 'Wi-Fi'], ['listen', '네트워크'], ['file', '읽지 못했습니다']] as const) {
    expect((await tell(harness, { status: 'failed', problem }) as Element).props).toMatchObject({ role: 'alert', children: expect.stringContaining(reason) })
    expect(footer(harness, '다시 시도')).toBeDefined()
  }
  ;(footer(harness, '다시 시도')!.props.onClick as () => void)(); await harness.flush()
  expect(thebooth.stopPhoneSend).toHaveBeenCalledOnce()
  expect(thebooth.startPhoneSend).toHaveBeenCalledTimes(2)
  expect((body(harness) as Element).props.role).toBe('status')
  expect((await tell(harness, { status: 'failed', problem: 'large' }) as Element).props.children).toContain('1GB')
  expect(footer(harness, '다시 시도')).toBeUndefined()
})

it('내보내기가 끝나면 연습 파일 줄에만 폰으로 보내기를 두고, 누르면 그 파일로 창을 연다', async () => {
  const job = snapshot({ kind: 'export', status: 'done', result: { variants: [{ label: '원키', paths: { mp3: '/o/종이배.mp3' } }, { label: '폰용 연습 파일', paths: { boothplay: FILE } }] } })
  const harness = await mount(() => SongJobProgress({ state: { snapshot: job, error: null, lastSequence: 0 }, fallback: null, onCancel: () => {} }))
  const rows = ['원키', '폰용 연습 파일'].map((label) => findElement(harness.tree, (item) => item.type === 'li' && findElement(item.props.children as ReactNode, (child) => child.props.children === label) !== undefined)!)
  const send = (row: Element) => findElement(row, (item) => item.type === IconAction)
  expect(send(rows[0])).toBeUndefined()
  expect(send(rows[1])?.props).toMatchObject({ label: '폰으로 보내기', icon: 'qr' })
  const opened = () => findElement(harness.tree, (item) => item.type === PhoneSendModal)?.props.path
  expect(opened()).toBeNull()
  ;(send(rows[1])!.props.onClick as () => void)(); await harness.flush()
  expect(opened()).toBe(FILE)
})
