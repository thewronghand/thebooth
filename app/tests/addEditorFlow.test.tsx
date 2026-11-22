import { afterEach, expect, it, vi } from 'vitest'
import { findElement, HookHarness } from './hookHarness'

const mocks = vi.hoisted(() => ({ addSong: vi.fn() }))
vi.mock('react', async (original) => { const harness = await import('./hookHarness'); return { ...await original<typeof import('react')>(), ...harness, useMemo: (factory: () => unknown, deps: unknown[]) => harness.useCallback(factory, deps)() } })
vi.mock('@/lib/sidecarContext', () => ({ useSidecar: () => ({ status: 'ready', baseUrl: 'http://localhost', token: 'token' }) }))
vi.mock('@/lib/runtimeContext', () => ({ useRuntime: () => ({ status: 'ready', variant: 'development' }) }))
vi.mock('@/lib/api', async (original) => ({ ...await original<typeof import('@/lib/api')>(), createApi: () => ({ addSong: mocks.addSong }) }))
import App from '@/App'
import { EditorContainer } from '@/features/editor/EditorContainer'

let harness: HookHarness | undefined
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals(); mocks.addSong.mockReset() })
it('파일 선택 후 이름을 제목으로 저장하고 편집기를 연다', async () => {
  const openFile = vi.fn(async () => '/tmp/새 노래.wav')
  vi.stubGlobal('window', { thebooth: { openFile }, addEventListener: () => {}, removeEventListener: () => {} })
  mocks.addSong.mockResolvedValue({ id: 'new-song' })
  harness = new HookHarness(() => App()); await harness.flush()
  const add = findElement(harness.tree, (item) => item.props.children === '추가')!
  ;(add.props.onClick as () => void)(); await harness.flush(); await harness.flush()
  expect(mocks.addSong).toHaveBeenCalledWith('/tmp/새 노래.wav', '새 노래')
  expect(findElement(harness.tree, (item) => item.type === EditorContainer)?.props.id).toBe('new-song')
})
it('끌어 놓은 파일도 곡을 추가하고 편집기를 연다', async () => {
  vi.stubGlobal('window', { thebooth: { pathForFile: () => 'C:\\노래\\이름.mp3' }, addEventListener: () => {}, removeEventListener: () => {} })
  mocks.addSong.mockResolvedValue({ id: 'dropped' })
  harness = new HookHarness(() => App()); await harness.flush()
  const main = findElement(harness.tree, (item) => item.type === 'main')!
  ;(main.props.onDrop as (event: object) => void)({ preventDefault: () => {}, dataTransfer: { files: [{ name: '이름.mp3' }] } })
  await harness.flush(); await harness.flush()
  expect(mocks.addSong).toHaveBeenCalledWith('C:\\노래\\이름.mp3', '이름')
  expect(findElement(harness.tree, (item) => item.type === EditorContainer)?.props.id).toBe('dropped')
})
