import { Modal, Select } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...await import('./hookHarness')
}))

import { KeyModal } from '@/features/editor/KeyModal'
import { KeySwitcher } from '@/features/editor/KeySwitcher'
import { keyOptions, keyProgress, playableKeys } from '@/features/editor/keyLogic'
import type { useMixer } from '@/features/editor/useMixer'

type MixerApi = ReturnType<typeof useMixer>['mixer']

let harness: HookHarness | null = null
let frame: () => void = () => undefined
beforeEach(() => {
  frame = () => undefined
  vi.stubGlobal('window', { requestAnimationFrame: (callback: () => void) => { frame = callback; return 1 }, cancelAnimationFrame: () => { frame = () => undefined } })
})
afterEach(() => { harness?.unmount(); harness = null; vi.unstubAllGlobals() })

function mixerWith(patch: Partial<MixerApi> = {}): MixerApi {
  return {
    load: 'ready', guideLoading: false, preview: 'idle', keyLoading: null, reduction: 0, key: 0, gender: null, playKey: 0, readyKeys: [],
    errors: { load: null, preview: null, peak: null, guide: null, save: null, key: null, mixerSave: null },
    hearKey: vi.fn(), stopPreview: vi.fn(), makeKey: vi.fn(), cancelKey: vi.fn(), chooseReadyKey: vi.fn(), ...patch
  } as unknown as MixerApi
}

const named = (tree: ReactNode, name: string) => findElement(tree, (item) => item.props.label === name || item.props['aria-label'] === name)
const text = (tree: ReactNode, value: string) => findElement(tree, (item) => item.props.children === value)
const click = (element: Element) => (element.props.onClick as () => void)()

async function modal(mixer: MixerApi, atEnd = false) {
  harness = new HookHarness(() => KeyModal({ mixer, isOpen: true, atEnd, onClose: () => undefined }))
  await harness.flush()
  const dialog = () => findElement(harness!.tree, (item) => item.type === Modal)!
  return { body: () => dialog().props.children as ReactNode, footer: () => dialog().props.footer as ReactNode }
}

async function switcher(mixer: MixerApi) {
  let open = false
  harness = new HookHarness(() => KeySwitcher({ mixer, atEnd: false, open, onOpenChange: (next) => { open = next; harness!.rerender() } }))
  await harness.flush()
  return {
    select: () => findElement(harness!.tree, (item) => item.type === Select)!,
    modal: () => findElement(harness!.tree, (item) => item.type === KeyModal)!
  }
}

it('드롭다운은 만든 키만 보이고 원키밖에 없을 때만 키 생성하기를 더한다', () => {
  expect(keyOptions(playableKeys({ playKey: 0, readyKeys: [] }))).toEqual([{ value: '0', label: '원키' }, { value: 'make', label: '키 생성하기' }])
  expect(keyOptions(playableKeys({ playKey: 2, readyKeys: [5, -3, 2] })).map((option) => option.label)).toEqual(['-3', '원키', '+2', '+5'])
})

it('이미 만든 키는 불러오는 중, 새 키는 만드는 중으로 알린다', () => {
  expect(keyProgress(5, [0, 5])).toBe('키 +5 불러오는 중')
  expect(keyProgress(2, [0, 5])).toBe('키 +2 만드는 중')
  expect(keyProgress(0, [0, 5])).toBe('원키 불러오는 중')
})

it('드롭다운에서 만든 키를 고르면 그 키로 바꾸고 키 생성하기를 고르면 모달을 연다', async () => {
  const mixer = mixerWith({ readyKeys: [0, 5] })
  const view = await switcher(mixer)
  const choose = (value: string) => (view.select().props.onChange as (value: string) => void)(value)
  choose('5'); await harness!.flush()
  expect(mixer.chooseReadyKey).toHaveBeenCalledWith(5)
  expect(view.modal().props.isOpen).toBe(false)
  choose('make'); await harness!.flush()
  expect(view.modal().props.isOpen).toBe(false)
  frame(); await harness!.flush()
  expect(view.modal().props.isOpen).toBe(true)
  expect(mixer.chooseReadyKey).toHaveBeenCalledTimes(1)
})

it('키 전환 버튼은 모달을 열고, 미리듣기 중 닫으면 미리듣기를 멈춘다', async () => {
  const mixer = mixerWith()
  const view = await switcher(mixer)
  const first = view.modal().key
  click(text(harness!.tree, '키 전환')!); await harness!.flush()
  expect(view.modal().props.isOpen).toBe(true)
  expect(view.modal().key).not.toBe(first)
  ;(view.modal().props.onClose as () => void)(); await harness!.flush()
  expect(view.modal().props.isOpen).toBe(false)
  expect(mixer.stopPreview).not.toHaveBeenCalled()
  mixer.preview = 'playing'
  click(text(harness!.tree, '키 전환')!); await harness!.flush()
  ;(view.modal().props.onClose as () => void)(); await harness!.flush()
  expect(mixer.stopPreview).toHaveBeenCalledOnce()
})

it('모달에서 키를 올리고 내려도 만들기 전에는 아무것도 바꾸지 않고, 만들기와 미리듣기에 고른 키를 보낸다', async () => {
  const mixer = mixerWith()
  const view = await modal(mixer)
  click(named(view.body(), '키 한 반음 높이기')!); await harness!.flush()
  click(named(view.body(), '키 한 반음 높이기')!); await harness!.flush()
  click(named(view.body(), '키 한 반음 낮추기')!); await harness!.flush()
  ;(named(view.body(), '남녀 전환')!.props.onChange as (value: string) => void)('m2f'); await harness!.flush()
  expect(mixer.makeKey).not.toHaveBeenCalled(); expect(mixer.chooseReadyKey).not.toHaveBeenCalled()
  click(named(view.footer(), '미리듣기')!)
  expect(mixer.hearKey).toHaveBeenCalledWith({ key: 1, gender: 'm2f' })
  click(named(view.footer(), '키 생성하기')!)
  expect(mixer.makeKey).toHaveBeenCalledWith({ key: 1, gender: 'm2f' })
})

it('이미 만든 키를 맞추면 이 키로 전환이 되고 재생 중인 키에서는 이유와 함께 잠근다', async () => {
  const view = await modal(mixerWith({ readyKeys: [0, 1] }))
  expect(named(view.footer(), '이 키로 전환')!.props).toMatchObject({ disabled: true, reason: '지금 재생하는 키입니다.' })
  expect(named(view.footer(), '미리듣기')!.props).toMatchObject({ disabled: true, reason: '지금 재생하는 키입니다.' })
  click(named(view.body(), '키 한 반음 높이기')!); await harness!.flush()
  expect(named(view.footer(), '이 키로 전환')!.props).toMatchObject({ disabled: false, reason: null })
  expect(named(view.footer(), '키 생성하기')).toBeUndefined()
})

it('만든 키 목록은 재생 중인 키를 누른 상태로 보이고 다른 키를 누르면 바꾼다', async () => {
  const mixer = mixerWith({ readyKeys: [0, 5], playKey: 5, key: 5 })
  const view = await modal(mixer)
  const playing = named(view.body(), '+5 재생 중')!
  expect(playing.props['aria-pressed']).toBe(true)
  click(playing); expect(mixer.chooseReadyKey).not.toHaveBeenCalled()
  click(named(view.body(), '원키로 전환')!)
  expect(mixer.chooseReadyKey).toHaveBeenCalledWith(0)
})

it('키는 −12~+12에서 멈추고, 재생 키와 반음 합이 같아도 남녀 전환이 다르면 전환할 수 있다', async () => {
  const view = await modal(mixerWith({ key: 12, playKey: 12, readyKeys: [0, 12] }))
  expect(named(view.body(), '키 한 반음 높이기')!.props.disabled).toBe(true)
  expect(named(view.body(), '키 한 반음 낮추기')!.props.disabled).toBe(false)
  const mixer = mixerWith({ key: 5, playKey: 5, readyKeys: [0, 5] })
  const same = await modal(mixer)
  for (let step = 0; step < 5; step += 1) { click(named(same.body(), '키 한 반음 낮추기')!); await harness!.flush() }
  ;(named(same.body(), '남녀 전환')!.props.onChange as (value: string) => void)('m2f'); await harness!.flush()
  expect(named(same.footer(), '미리듣기')!.props.disabled).toBe(true)
  click(named(same.footer(), '이 키로 전환')!)
  expect(named(same.footer(), '이 키로 전환')!.props.disabled).toBe(false)
  expect(mixer.makeKey).toHaveBeenCalledWith({ key: 0, gender: 'm2f' })
})

it('저장된 키가 남녀 전환만 다르고 재생 키와 어긋나 있으면 재생 키로 맞춰 저장할 수 있다', async () => {
  const view = await modal(mixerWith({ key: 0, gender: 'm2f', playKey: 0, readyKeys: [0] }))
  ;(named(view.body(), '남녀 전환')!.props.onChange as (value: string) => void)('none'); await harness!.flush()
  expect(named(view.footer(), '이 키로 전환')!.props.disabled).toBe(false)
})

it('최종 키가 12반음을 넘으면 만들기와 미리듣기를 잠그고 이유를 보인다', async () => {
  const view = await modal(mixerWith({ key: 10, gender: 'm2f', playKey: 0 }))
  const reason = '최종 키는 −12~+12반음이어야 합니다.'
  expect(text(view.body(), reason)).toBeDefined()
  expect(named(view.footer(), '키 생성하기')!.props).toMatchObject({ disabled: true, reason })
  expect(named(view.footer(), '미리듣기')!.props).toMatchObject({ disabled: true, reason })
})

it('키를 만드는 중에는 나머지를 잠그고 취소할 수 있다', async () => {
  const mixer = mixerWith({ keyLoading: 2, key: 0 })
  const view = await modal(mixer)
  expect(named(view.body(), '키 한 반음 높이기')!.props.disabled).toBe(true)
  expect(named(view.body(), '남녀 전환')!.props.disabled).toBe(true)
  expect(named(view.footer(), '미리듣기')!.props.disabled).toBe(true)
  click(named(view.footer(), '취소')!)
  expect(mixer.cancelKey).toHaveBeenCalledOnce()
})

it('작업이 끝나 포커스를 잃으면 재생 중인 키 버튼으로 옮기고, 다른 곳에 있으면 그대로 둔다', async () => {
  const mixer = mixerWith({ readyKeys: [0, 2] })
  const view = await modal(mixer)
  const focus = vi.fn()
  const finish = async (selector: string | null) => {
    vi.stubGlobal('document', { activeElement: { matches: (list: string) => selector !== null && list.split(', ').includes(selector) } })
    ;(named(view.body(), '원키 재생 중')!.props.ref as { current: unknown }).current = { focus }
    mixer.keyLoading = 2; harness!.rerender(); await harness!.flush(); frame()
    expect(focus).not.toHaveBeenCalled()
    mixer.keyLoading = null; harness!.rerender(); await harness!.flush(); frame()
  }
  await finish(null); expect(focus).not.toHaveBeenCalled()
  await finish('body'); expect(focus).toHaveBeenCalledOnce()
  focus.mockClear()
  await finish(':disabled'); expect(focus).toHaveBeenCalledOnce()
})

it.each([
  ['믹서 준비 전', { load: 'loading' }, '믹서를 준비하는 중입니다.'],
  ['가이드를 불러오는 중', { guideLoading: true }, '가이드를 불러오는 중입니다.'],
  ['키를 만드는 중', { keyLoading: 5 }, null],
  ['미리듣기 중', { preview: 'playing' }, null]
] as const)('%s에는 드롭다운과 만든 키 버튼을 잠근다', async (_name, patch, reason) => {
  const mixer = mixerWith({ readyKeys: [0, 5], key: 2, ...patch } as Partial<MixerApi>)
  expect((await switcher(mixer)).select().props.disabled).toBe(true)
  harness!.unmount()
  const view = await modal(mixer)
  expect(named(view.body(), '+5로 전환')!.props.disabled).toBe(true)
  if (reason) for (const label of ['키 생성하기', '미리듣기']) expect(named(view.footer(), label)!.props).toMatchObject({ disabled: true, reason })
})

it('음량 계산에 실패했으면 계산하는 중이 아니라 실패를 미리듣기 이유로 보인다', async () => {
  const mixer = mixerWith({ key: 2, reduction: null })
  expect(named((await modal(mixer)).footer(), '미리듣기')!.props.reason).toBe('내보내기 음량을 계산하는 중입니다.')
  mixer.errors.peak = '내보내기 음량을 계산하지 못했습니다.'
  harness!.rerender(); await harness!.flush()
  expect(named((await modal(mixer)).footer(), '미리듣기')!.props.reason).toBe('내보내기 음량을 계산하지 못했습니다.')
})

it('키 만들기와 미리듣기가 모두 실패하면 둘 다 보인다', async () => {
  const mixer = mixerWith()
  mixer.errors.key = '이 키로 곡 전체를 만들지 못했습니다.'; mixer.errors.preview = '키 미리듣기를 만들지 못했습니다.'
  const view = await modal(mixer)
  for (const message of ['이 키로 곡 전체를 만들지 못했습니다.', '키 미리듣기를 만들지 못했습니다.']) expect(text(view.body(), message)!.props.role).toBe('alert')
})

it('곡 끝에서는 미리듣기만 잠그고 실패 사유는 모달 안에 보인다', async () => {
  const mixer = mixerWith({ key: 2, playKey: 0 })
  mixer.errors.preview = '키 미리듣기를 만들지 못했습니다.'
  const view = await modal(mixer, true)
  expect(named(view.footer(), '미리듣기')!.props.disabled).toBe(true)
  expect(named(view.footer(), '키 생성하기')!.props.disabled).toBe(false)
  expect(text(view.body(), '키 미리듣기를 만들지 못했습니다.')!.props.role).toBe('alert')
})
