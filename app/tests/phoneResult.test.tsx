import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { findElement, HookHarness, type Element } from './hookHarness'

const phone = vi.hoisted(() => ({ allowed: true, granted: true, export: vi.fn(), releaseSound: vi.fn(async () => {}), share: vi.fn(async () => {}), exportStarted: vi.fn(), exportEnded: vi.fn() }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/phone/native', () => ({
  stage: { claimSound: async () => ({ granted: phone.granted }), releaseSound: phone.releaseSound, addListener: async () => ({ remove: async () => {} }) },
  recordings: { canPublish: async () => ({ allowed: phone.allowed }), share: phone.share },
  stopWith: () => {}
}))
vi.mock('@/phone/useBackButton', () => ({ useBackButton: () => {} }))
vi.mock('@/phone/recording/useSongResult', () => ({ useSongResult: () => ({ state: 'ready', result: { final: { refusal: '' }, start: 0, duration: 6, mix: {} } }) }))
vi.mock('@/phone/recording/phoneDesk', () => ({ phoneDesk: { exportStarted: phone.exportStarted, exportEnded: phone.exportEnded }, recordedSource: () => ({}) }))
vi.mock('@/phone/recording/openWorkers', () => ({ withJobs: (_signal: AbortSignal, work: (run: null) => unknown) => work(null), withEncoder: (_signal: AbortSignal, work: (encode: null) => unknown) => work(null) }))
vi.mock('@/phone/recording/songExport', () => ({ exportSong: phone.export }))
import type { PracticeFile } from '@/features/practice/file/practiceFile'
import type { KeptRecording } from '@/features/practice/recording/recordingStore'
import { IconAction } from '@/features/songs/IconAction'
import { PhoneResult } from '@/phone/recording/PhoneResult'

const file = { title: '종이배', artist: null } as PracticeFile
const recording: KeptRecording = { id: 'one', songId: 'a', takes: [], frames: 0, cut: false, exported: null, exporting: false, scoreError: null }
let screen: HookHarness

const flush = async () => { for (let i = 0; i < 4; i += 1) { await new Promise((resolve) => setTimeout(resolve, 0)); await screen.flush() } }
const find = (check: (item: Element) => boolean) => findElement(screen.tree, check)
const button = (label: string) => find((item) => item.type === IconAction && item.props.label === label)
const press = async (label: string) => { (button(label)!.props.onClick as () => void)(); await flush() }
const alert = () => find((item) => item.props.role === 'alert')?.props.children
const status = () => find((item) => item.props.role === 'status')?.props.children

beforeEach(async () => {
  vi.clearAllMocks(); Object.assign(phone, { allowed: true, granted: true })
  phone.export.mockResolvedValue({ uri: 'content://1', name: '종이배 녹음.mp3' })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('document', { hidden: false, addEventListener: () => {}, removeEventListener: () => {} })
  const outer = new HookHarness(() => PhoneResult({ file, recording, onBack: () => {}, onDiscard: () => {}, onAgain: () => {} })); await outer.flush()
  const ready = findElement(outer.tree, (item: Element) => typeof item.type === 'function' && 'result' in item.props)!
  screen = new HookHarness(() => (ready.type as (props: object) => Element)(ready.props)); await flush()
})
afterEach(() => { screen.unmount(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('내보낸 뒤 소리를 쓸 수 없거나 공유 창이 안 열려도 저장 안내와 공유 버튼이 남는다', async () => {
  await press('내보내기'); expect(status()).toBe('음악/thebooth에 저장: 종이배 녹음.mp3')
  phone.granted = false; await press('다시 듣기')
  expect(alert()).toContain('다른 앱이 소리를 쓰고 있어'); expect(status()).toContain('종이배 녹음.mp3'); expect(button('공유')).toBeDefined()
  phone.share.mockRejectedValueOnce(new Error()); await press('공유')
  expect(alert()).toContain('공유 창을 열지 못했습니다'); expect(button('공유')).toBeDefined()
})
it('다시 내보내다 실패해도 먼저 저장한 파일은 공유할 수 있다', async () => {
  await press('내보내기')
  phone.export.mockRejectedValueOnce(new Error()); await press('내보내기')
  expect(alert()).toContain('녹음을 내보내지 못했습니다')
  await press('공유'); expect(phone.share).toHaveBeenCalledWith({ uri: 'content://1', name: '종이배 녹음.mp3' })
})
it('안드로이드 9 이하에서는 계산을 시작하지 않고 이유를 화면에 보인다', async () => {
  phone.allowed = false; await press('내보내기')
  expect(phone.export).not.toHaveBeenCalled(); expect(alert()).toBe('안드로이드 10 이상에서만 내보낼 수 있습니다.')
  expect(button('내보내기')!.props.disabled).toBe(false); expect(phone.exportEnded).toHaveBeenCalledWith('one', null)
})
it('결과 화면을 떠나면 내보내기를 멈추고 소리 우선권을 놓는다', async () => {
  phone.export.mockReturnValue(new Promise(() => {})); await press('내보내기')
  const signal = phone.export.mock.lastCall!.at(-1) as AbortSignal
  expect(signal.aborted).toBe(false); expect(phone.releaseSound).not.toHaveBeenCalled()
  screen.unmount(); expect(signal.aborted).toBe(true); expect(phone.releaseSound).toHaveBeenCalledOnce()
})
