import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Menu, Tooltip, type MenuEntry } from '@thewrong/ui'
import { ApiError, type Api, type FlattenedNotes, type FlattenRequest, type TimingBlock, type VocalNote } from '@/lib/api'
import { timingBlock } from './fixtures'
import { noPitch } from './fixtures/pitch'
import { findElement, HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { PitchTools } from '@/features/editor/PitchTools'
import { usePitchEditor, type PitchEditor } from '@/features/editor/usePitchEditor'
import { usePitchFlatten, type PitchFlatten } from '@/features/editor/usePitchFlatten'
import { IconAction } from '@/features/songs/IconAction'

const START: VocalNote[] = [[1, 2, 60], [2, 3, 62], [5, 6, 64]]
const FLAT: FlattenedNotes = { notes: [[1, 3, 61], [5, 6, 64]], picked: [0] }
const row = (start: number): TimingBlock => timingBlock({ text: '가', chars: [{ text: '가', start, end: start + 1 }] })
let harness: HookHarness
let editor: PitchEditor
let flatten: PitchFlatten
let state: { notes: VocalNote[]; blocks: TimingBlock[]; editable: boolean; shown: boolean; lock: string | null; songId: string }
let answers: { resolve: (value: FlattenedNotes) => void; reject: (reason: unknown) => void; signal: AbortSignal }[]
const onChange = vi.fn()
const onReport = vi.fn()
const flattenNotes = vi.fn((_id: string, _body: FlattenRequest, signal: AbortSignal) => new Promise<FlattenedNotes>((resolve, reject) => { answers.push({ resolve, reject, signal }) }))

beforeEach(async () => {
  state = { notes: START, blocks: [row(1)], editable: true, shown: true, lock: null, songId: 's' }
  answers = []
  flattenNotes.mockClear(); onReport.mockReset()
  onChange.mockReset().mockImplementation((next: VocalNote[]) => { state.notes = next; harness.rerender() })
  const body = {}
  vi.stubGlobal('document', { body, activeElement: body })
  const api = { flattenNotes } as unknown as Api
  harness = new HookHarness(() => {
    const { notes, blocks, editable, ...rest } = state
    editor = usePitchEditor({ ...noPitch, notes, editable, onChange, onReport })
    flatten = usePitchFlatten(editor, { api, blocks, ...rest })
    return null
  })
  await harness.flush()
})
afterEach(() => { harness.unmount(); vi.unstubAllGlobals() })

async function settle(): Promise<void> { for (let turn = 0; turn < 4; turn += 1) await harness.flush() }
async function change(next: Partial<typeof state>): Promise<void> { Object.assign(state, next); harness.rerender(); await settle() }
async function pick(...indices: number[]): Promise<void> { editor.select(new Set(indices)); await settle() }
async function start(strength: Parameters<PitchFlatten['run']>[0] = 'normal'): Promise<void> { void flatten.run(strength); await settle() }
async function answer(value: FlattenedNotes = FLAT): Promise<void> { answers.at(-1)!.resolve(value); await settle() }
const sent = () => flattenNotes.mock.lastCall![1]

describe('평탄화', () => {
  it('고른 음의 범위와 화면의 음표·가사를 보내고, 받은 음표를 한 번에 적용해 그 음을 고른다', async () => {
    await pick(0, 1); await start('light')
    expect(sent()).toEqual({ notes: START, ranges: [[1, 3]], strength: 'light', lyrics: [['가', [1]]] })
    expect(flatten.lock).toBe('평탄화하는 중입니다.')
    await answer()
    expect(onChange.mock.calls).toEqual([[FLAT.notes]])
    expect([...editor.picked]).toEqual([0]); expect(flatten.lock).toBeNull()
  })

  it('이어서 다른 세기를 고르면 처음 범위를 다시 보내고, 다른 음을 고른 뒤에는 새 범위를 보낸다', async () => {
    await pick(0, 1); await start(); await answer({ notes: [[1.2, 2.8, 61], START[2]], picked: [0] })
    await start('strong'); expect(sent()).toMatchObject({ ranges: [[1, 3]], strength: 'strong' })
    await answer({ notes: [[1.2, 2.8, 61], START[2]], picked: [0] })
    await pick(1); await start('strong'); expect(sent().ranges).toEqual([[5, 6]])
  })

  it('고른 음이 없으면 곡 전체를 보낸다', async () => {
    await start('none'); expect(sent().ranges).toBeNull()
  })

  it.each([
    ['음표', () => change({ notes: [[1, 2, 70], ...START.slice(1)] })],
    ['선택', () => pick(2)],
    ['가사 타이밍', () => change({ blocks: [row(1.5)] })]
  ])('기다리는 동안 %s이 바뀌었으면 받은 결과를 버린다', async (_name, disturb) => {
    await pick(0); await start(); await disturb(); onReport.mockClear(); await answer()
    expect(onChange).not.toHaveBeenCalled(); expect(onReport).not.toHaveBeenCalled(); expect(flatten.lock).toBeNull()
  })

  it.each([
    ['편집할 수 없게 되면', { editable: false }],
    ['화면을 떠나면', { shown: false }],
    ['다른 곡으로 가면', { songId: 't' }]
  ])('%s 요청을 멈추고 되돌아와도 적용하지 않는다', async (_name, next) => {
    await start(); const before = { ...state }
    await change(next); expect(answers[0].signal.aborted).toBe(true); expect(flatten.lock).toBeNull()
    await change(before); await answer()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('막대를 끄는 동안에는 시작하지 않고, 기다리다 끌기 시작했으면 결과를 버린다', async () => {
    editor.hold(true); await start(); expect(flattenNotes).not.toHaveBeenCalled()
    editor.hold(false); await start(); editor.hold(true); await answer()
    expect(onChange).not.toHaveBeenCalled()
    editor.hold(false)
  })

  it('기다리는 동안 한 번 더 시작하지 않는다', async () => {
    await start(); await start('strong'); expect(flattenNotes).toHaveBeenCalledTimes(1)
  })

  it('실패하면 이유를 알리고 음표는 그대로이며 다시 누를 수 있다', async () => {
    await start(); expect(onReport.mock.calls).toEqual([[null]])
    answers[0].reject(new ApiError(400, '보컬 결과가 없습니다.')); await settle()
    expect(onReport).toHaveBeenLastCalledWith('보컬 결과가 없습니다.'); expect(onChange).not.toHaveBeenCalled(); expect(flatten.lock).toBeNull()
    await start(); await answer(); expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('가사 타이밍을 모르면 이유를 달아 잠그고 시작하지 않는다', async () => {
    await change({ lock: '가사 타이밍을 불러오는 중입니다.' }); await start()
    expect(flatten.lock).toBe('가사 타이밍을 불러오는 중입니다.'); expect(flattenNotes).not.toHaveBeenCalled()
  })
})

describe('평탄화 버튼', () => {
  const button = () => findElement(PitchTools({ editor, flatten, position: 4, duration: 10 }), (item) => item.type === IconAction && item.props.label === '평탄화')!.props
  it('세기 네 가지와 설명을 메뉴로 열고, 고른 세기로 시작한다', async () => {
    const menu = button().menu as { label: string; description: string; onSelect: () => void }[]
    expect(menu.map(({ label, description }) => [label, description])).toEqual([
      ['없음', '부른 그대로 음절로만 나눕니다.'], ['약하게', '짧은 꾸밈음을 남깁니다.'], ['보통', '만들 때 쓰는 세기입니다.'], ['강하게', '음절마다 음 하나로 폅니다.']
    ])
    menu[3].onSelect(); await settle(); expect(sent().strength).toBe('strong')
  })

  it('편집할 수 없거나 기다리는 동안 이유를 달아 잠근다', async () => {
    expect(button()).toMatchObject({ disabled: false, reason: null })
    await start(); expect(button()).toMatchObject({ disabled: true, reason: expect.stringContaining('평탄화하는 중입니다.') })
    await change({ editable: false }); expect(button()).toMatchObject({ disabled: true, reason: expect.stringContaining('작업하는 중') })
  })

  it('메뉴를 여는 동안 툴팁을 감추고, 잠기면 메뉴를 닫은 채로 둔다', async () => {
    let disabled = false
    const items: MenuEntry[] = [{ label: '보통', onSelect: () => {} }]
    const action = new HookHarness(() => IconAction({ label: '평탄화', icon: 'flatten', menu: items, disabled, reason: '잠김' }))
    const menu = () => findElement(action.tree, (item) => item.type === Menu)!.props
    const tip = () => findElement(action.tree, (item) => item.type === Tooltip)!.props.content
    await action.flush(); expect(menu().open).toBe(false); expect(tip()).not.toBeNull()
    ;(menu().onOpenChange as (open: boolean) => void)(true); await action.flush()
    expect(menu().open).toBe(true); expect(tip()).toBeNull()
    disabled = true; action.rerender(); await action.flush(); expect(menu().open).toBe(false)
    disabled = false; action.rerender(); await action.flush(); expect(menu().open).toBe(false)
    action.unmount()
  })
})
