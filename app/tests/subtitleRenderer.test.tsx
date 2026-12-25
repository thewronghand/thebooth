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
  await createSubtitleRenderer(api, canvas, { ass: 'ass', style: 'smooth' }, () => {}, cache)
  expect(api.getFont).toHaveBeenCalledTimes(2)
  expect(state.options).toMatchObject({ canvas, subContent: 'ass', defaultFont: 'Korean', queryFonts: false, fonts: [new Uint8Array([1]), new Uint8Array([2])] })
  expect(state.options).toHaveProperty('workerUrl')
  expect(state.options).toHaveProperty('wasmUrl')
  expect(state.options).toHaveProperty('modernWasmUrl')
  expect(state.options).not.toHaveProperty('availableFonts')
  expect(state.errorListener).toHaveBeenCalledWith('error', expect.any(Function))
  await createSubtitleRenderer(api, canvas, { ass: 'next', style: 'smooth' }, () => {}, cache)
  expect(api.getFont).toHaveBeenCalledTimes(2)
})
it('초기화에 실패하면 인스턴스를 해제한다', async () => {
  state.ready = Promise.reject(new Error('worker'))
  const api = { getFonts: async () => ({ default_font: 'Korean', fonts: [] }) } as unknown as Api
  await expect(createSubtitleRenderer(api, {} as HTMLCanvasElement, { ass: 'ass', style: 'smooth' }, () => {}, new SubtitleFontCache())).rejects.toThrow('worker')
  expect(state.destroy).toHaveBeenCalledOnce()
  expect(state.terminate).toHaveBeenCalledOnce()
})
it('초기화 중 화면을 숨기면 준비 응답을 기다리지 않고 워커를 끝낸다', async () => {
  state.ready = new Promise(() => {})
  const controller = new AbortController()
  const api = { getFonts: async () => ({ default_font: 'Korean', fonts: [] }) } as unknown as Api
  const result = createSubtitleRenderer(api, {} as HTMLCanvasElement, { ass: 'ass', style: 'smooth' }, () => {}, new SubtitleFontCache(), controller.signal)
  for (let step = 0; step < 10 && !state.options; step += 1) await Promise.resolve()
  expect(state.options).not.toBeNull()
  controller.abort()
  await expect(result).rejects.toThrow('종료')
  expect(state.terminate).toHaveBeenCalledOnce()
  expect(state.destroy).toHaveBeenCalledOnce()
})
it('테마 글꼴은 그 테마에서만 받고, 받은 글꼴은 다시 받지 않는다', async () => {
  const fonts = [{ key: 'jp', family: 'JP' }, { key: 'tui', family: 'TUI', style: 'dots' }, { key: 'rpg', family: 'RPG', style: 'rpg' }]
  const api = { getFonts: vi.fn(async () => ({ default_font: 'Korean', fonts })), getFont: vi.fn(async (key: string) => new TextEncoder().encode(key)) } as unknown as Api
  const cache = new SubtitleFontCache()
  const loaded = async (style: 'smooth' | 'dots' | 'rpg') => (await cache.load(api, style)).fonts.map((font) => new TextDecoder().decode(font))
  expect(await loaded('smooth')).toEqual(['jp'])
  expect(await loaded('rpg')).toEqual(['jp', 'rpg'])
  expect(await loaded('dots')).toEqual(['jp', 'tui'])
  expect(await loaded('rpg')).toEqual(['jp', 'rpg'])
  expect(api.getFonts).toHaveBeenCalledOnce()
  expect(api.getFont).toHaveBeenCalledTimes(3)
})
it('글꼴을 받지 못하면 다음에 다시 받는다', async () => {
  const getFont = vi.fn().mockRejectedValueOnce(new Error('끊김')).mockResolvedValue(new Uint8Array([1]))
  const api = { getFonts: async () => ({ default_font: 'Korean', fonts: [{ key: 'jp', family: 'JP' }] }), getFont } as unknown as Api
  const cache = new SubtitleFontCache()
  await expect(cache.load(api, 'smooth')).rejects.toThrow('끊김')
  expect((await cache.load(api, 'smooth')).fonts).toEqual([new Uint8Array([1])])
})
