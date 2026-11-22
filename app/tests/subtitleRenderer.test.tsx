import { beforeEach, expect, it, vi } from 'vitest'
import type { Api } from '@/lib/api'

const state = vi.hoisted(() => ({ options: null as Record<string, unknown> | null, errorListener: vi.fn(), terminate: vi.fn(), destroy: vi.fn(), ready: Promise.resolve() }))
vi.mock('jassub', () => ({ default: class {
  ready = state.ready
  _worker = { addEventListener: state.errorListener, terminate: state.terminate }
  destroy = state.destroy
  constructor(options: Record<string, unknown>) { state.options = options }
} }))
import { createSubtitleRenderer, SubtitleFontCache } from '@/features/editor/subtitleRenderer'

beforeEach(() => { state.options = null; state.errorListener.mockClear(); state.terminate.mockClear(); state.destroy.mockReset().mockResolvedValue(undefined); state.ready = Promise.resolve() })
it('생성 전에 모든 글꼴을 받아 로컬 워커와 두 wasm을 지정한다', async () => {
  const api = { getFonts: vi.fn().mockResolvedValue({ default_font: 'Korean', fonts: [{ key: 'a' }, { key: 'b' }] }), getFont: vi.fn().mockImplementation(async (key: string) => new Uint8Array([key === 'a' ? 1 : 2])) } as unknown as Api
  const canvas = {} as HTMLCanvasElement
  const cache = new SubtitleFontCache()
  await createSubtitleRenderer(api, canvas, 'ass', () => {}, cache)
  expect(api.getFont).toHaveBeenCalledTimes(2)
  expect(state.options).toMatchObject({ canvas, subContent: 'ass', defaultFont: 'Korean', queryFonts: false, fonts: [new Uint8Array([1]), new Uint8Array([2])] })
  expect(state.options).toHaveProperty('workerUrl')
  expect(state.options).toHaveProperty('wasmUrl')
  expect(state.options).toHaveProperty('modernWasmUrl')
  expect(state.options).not.toHaveProperty('availableFonts')
  expect(state.errorListener).toHaveBeenCalledWith('error', expect.any(Function))
  await createSubtitleRenderer(api, canvas, 'next', () => {}, cache)
  expect(api.getFont).toHaveBeenCalledTimes(2)
})
it('초기화에 실패하면 인스턴스를 해제한다', async () => {
  state.ready = Promise.reject(new Error('worker'))
  const api = { getFonts: async () => ({ default_font: 'Korean', fonts: [] }) } as unknown as Api
  await expect(createSubtitleRenderer(api, {} as HTMLCanvasElement, 'ass', () => {}, new SubtitleFontCache())).rejects.toThrow('worker')
  expect(state.destroy).toHaveBeenCalledOnce()
  expect(state.terminate).toHaveBeenCalledOnce()
})
it('초기화 중 화면을 숨기면 준비 응답을 기다리지 않고 워커를 끝낸다', async () => {
  state.ready = new Promise(() => {})
  const controller = new AbortController()
  const api = { getFonts: async () => ({ default_font: 'Korean', fonts: [] }) } as unknown as Api
  const result = createSubtitleRenderer(api, {} as HTMLCanvasElement, 'ass', () => {}, new SubtitleFontCache(), controller.signal)
  for (let step = 0; step < 10 && !state.options; step += 1) await Promise.resolve()
  expect(state.options).not.toBeNull()
  controller.abort()
  await expect(result).rejects.toThrow('종료')
  expect(state.terminate).toHaveBeenCalledOnce()
  expect(state.destroy).toHaveBeenCalledOnce()
})
