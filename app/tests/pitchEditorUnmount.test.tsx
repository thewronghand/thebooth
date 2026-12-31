import { expect, it, vi } from 'vitest'
import { HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { usePitchEditor, type PitchEditor } from '@/features/editor/usePitchEditor'

it('막대를 끄는 도중에 타임라인이 사라지면 잡고 있던 것을 놓아 실행 취소가 막히지 않는다', async () => {
  const onHold = vi.fn()
  let editor!: PitchEditor
  const view = new HookHarness(() => { editor = usePitchEditor({ notes: [], edited: false, editable: true, shown: true, lock: null, error: null, semitones: 0, onChange: vi.fn(), onHold, onReport: vi.fn() }); return null })
  await view.flush()
  editor.hold(true)
  view.unmount()
  expect(onHold.mock.calls).toEqual([[true], [false]])
})
