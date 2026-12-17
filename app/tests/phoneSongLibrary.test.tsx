import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HookHarness } from './hookHarness'

type Opened = (opened: { files: object[] }) => void
const phone = vi.hoisted(() => ({ opened: null as Opened | null, registerAll: vi.fn(), success: vi.fn() }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@thewrong/ui', async (original) => ({ ...await original<typeof import('@thewrong/ui')>(), toast: { success: phone.success } }))
vi.mock('@/phone/native', () => ({ songs: { addListener: async (event: string, listener: Opened) => { if (event === 'opened') phone.opened = listener; return { remove: async () => {} } } }, stopWith: () => {} }))
vi.mock('@/phone/bundled', () => ({ bundledFonts: async () => [] }))
vi.mock('@/phone/library', async (original) => ({ ...await original<typeof import('@/phone/library')>(), registerAll: phone.registerAll, listSongs: async () => [] }))
import { useSongLibrary } from '@/phone/useSongLibrary'

let library: ReturnType<typeof useSongLibrary>
let harness: HookHarness
const flush = async (): Promise<void> => { for (let i = 0; i < 4; i += 1) { await new Promise((resolve) => setTimeout(resolve, 0)); await harness.flush() } }
beforeEach(async () => { vi.clearAllMocks(); harness = new HookHarness(() => { library = useSongLibrary(() => {}); return null }); await flush() })
afterEach(() => harness.unmount())

it('QR로 받거나 파일로 열어 등록이 끝나면 잠깐 알린다', async () => {
  phone.registerAll.mockResolvedValue({ added: [{ title: '가을', replaced: false }], failures: [] })
  library.receive([{ name: 'QR로 받은 파일' }]); await flush()
  expect(phone.success).toHaveBeenCalledExactlyOnceWith('「가을」 등록 완료', { duration: 4000 })
  phone.registerAll.mockResolvedValue({ added: [{ title: '가을', replaced: true }], failures: [] })
  phone.opened!({ files: [{ name: '가을.boothplay' }] }); await flush()
  expect(phone.success).toHaveBeenLastCalledWith(expect.stringContaining('이미 있던 곡'), { duration: 4000 })
})

it('등록한 곡이 없으면 실패만 보인다', async () => {
  phone.registerAll.mockResolvedValue({ added: [], failures: [{ name: '메모', reason: '이유' }] })
  library.receive([{ name: '메모' }]); await flush()
  expect(phone.success).not.toHaveBeenCalled(); expect(library.failures).toEqual([{ name: '메모', reason: '이유' }])
})
