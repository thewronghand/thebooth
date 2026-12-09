import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HookHarness } from './hookHarness'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))
import { playbackKey, usePlaybackKeys, type PlaybackHandlers } from '@/features/editor/playbackKeys'

const key = (value: string, extra: Record<string, unknown> = {}) => ({ key: value, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, defaultPrevented: false, isComposing: false, target: null, ...extra })
const inside = (match: string) => ({ tagName: 'BUTTON', closest: (selector: string) => selector.includes(match) ? {} : null })

describe('재생 단축키 판정', () => {
  it('Space는 재생·일시 정지, ←/→는 뒤로·앞으로다', () => {
    expect(playbackKey(key(' '))).toBe('toggle')
    expect(playbackKey(key('ArrowLeft'))).toBe('back')
    expect(playbackKey(key('ArrowRight'))).toBe('forward')
    expect(playbackKey(key('ArrowUp'))).toBeNull()
    expect(playbackKey(key('Enter'))).toBeNull()
  })
  it.each(['metaKey', 'ctrlKey', 'altKey', 'shiftKey', 'defaultPrevented', 'isComposing'])('%s이면 받지 않는다', (flag) => {
    expect(playbackKey(key(' ', { [flag]: true }))).toBeNull()
    expect(playbackKey(key('ArrowRight', { [flag]: true }))).toBeNull()
  })
  it('글자 입력 칸에서는 받지 않고, 탐색 바(range)에서는 Space만 받는다', () => {
    for (const target of [{ tagName: 'TEXTAREA' }, { tagName: 'SELECT' }, { tagName: 'INPUT', type: 'text' }, { tagName: 'INPUT', type: 'number' }, { tagName: 'INPUT', type: 'checkbox' }, { tagName: 'DIV', isContentEditable: true }]) {
      expect(playbackKey(key(' ', { target }))).toBeNull()
      expect(playbackKey(key('ArrowLeft', { target }))).toBeNull()
    }
    expect(playbackKey(key(' ', { target: { tagName: 'INPUT', type: 'range' } }))).toBe('toggle')
    expect(playbackKey(key('ArrowLeft', { target: { tagName: 'INPUT', type: 'range' } }))).toBeNull()
  })
  it('대화 상자 안에서는 받지 않는다', () => {
    for (const match of ['[role="dialog"]', '[role="alertdialog"]', '[aria-modal="true"]']) {
      expect(playbackKey(key(' ', { target: inside(match) }))).toBeNull()
      expect(playbackKey(key('ArrowRight', { target: inside(match) }))).toBeNull()
    }
  })
  it('선택 위젯은 Space를, 화살표를 쓰는 위젯은 ←/→를 그대로 둔다', () => {
    for (const role of ['switch', 'option', 'combobox', 'radio']) expect(playbackKey(key(' ', { target: inside(`[role="${role}"]`) }))).toBeNull()
    for (const role of ['tab', 'slider', 'separator', 'radiogroup']) {
      expect(playbackKey(key('ArrowRight', { target: inside(`[role="${role}"]`) }))).toBeNull()
      expect(playbackKey(key(' ', { target: inside(`[role="${role}"]`) }))).toBe('toggle')
    }
    expect(playbackKey(key(' ', { target: { tagName: 'BUTTON', closest: () => null } }))).toBe('toggle')
  })
})

describe('재생 단축키 훅', () => {
  let harness: HookHarness | undefined
  let listeners: Map<string, Set<(event: object) => void>>
  let handlers: PlaybackHandlers
  let enabled = true
  const fire = (name: string, event: object = {}) => { for (const handler of [...(listeners.get(name) ?? [])]) handler(event) }
  const down = (value: string, extra: Record<string, unknown> = {}) => { const event = { ...key(value), repeat: false, preventDefault: vi.fn(), ...extra }; fire('keydown', event); return event.preventDefault }
  async function mount(): Promise<void> {
    const latest = { current: { playback: handlers } }
    harness = new HookHarness(() => { latest.current = { playback: handlers }; usePlaybackKeys(enabled, latest); return null })
    await harness.flush()
  }
  beforeEach(() => {
    enabled = true; listeners = new Map()
    handlers = { playable: true, duration: 12, now: () => 3, toggle: vi.fn(), beginSeek: vi.fn(), moveSeek: vi.fn(), endSeek: vi.fn() }
    vi.stubGlobal('window', { addEventListener: (name: string, handler: (event: object) => void) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name)!.add(handler) }, removeEventListener: (name: string, handler: (event: object) => void) => { listeners.get(name)?.delete(handler) } })
  })
  afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

  it('Space는 한 번만 토글하고, 눌러 둔 반복이나 재생할 수 없을 때는 막기만 한다', async () => {
    await mount()
    expect(down(' ')).toHaveBeenCalled()
    expect(handlers.toggle).toHaveBeenCalledTimes(1)
    down(' ', { repeat: true })
    expect(handlers.toggle).toHaveBeenCalledTimes(1)
    handlers.playable = false
    expect(down(' ')).toHaveBeenCalled()
    expect(handlers.toggle).toHaveBeenCalledTimes(1)
  })
  it('화살표를 누르고 있는 동안 한 번의 탐색으로 5초씩 옮기고, 떼면 끝낸다', async () => {
    await mount()
    down('ArrowRight'); down('ArrowRight', { repeat: true }); down('ArrowRight', { repeat: true })
    expect(handlers.beginSeek).toHaveBeenCalledTimes(1)
    expect(vi.mocked(handlers.moveSeek).mock.calls.map(([time]) => time)).toEqual([8, 12, 12])
    down(' ')
    expect(handlers.toggle).not.toHaveBeenCalled()
    fire('keyup', { key: 'ArrowRight' })
    expect(handlers.endSeek).toHaveBeenCalledWith(12)
    down('ArrowLeft')
    expect(handlers.beginSeek).toHaveBeenCalledTimes(2)
    expect(handlers.moveSeek).toHaveBeenLastCalledWith(0)
  })
  it('창이 포커스를 잃거나 꺼지면 누르던 탐색을 끝낸다', async () => {
    await mount()
    down('ArrowLeft'); fire('blur')
    expect(handlers.endSeek).toHaveBeenCalledWith(0)
    down('ArrowRight')
    enabled = false; harness!.rerender(); await harness!.flush()
    expect(handlers.endSeek).toHaveBeenLastCalledWith(8)
    expect(down(' ')).not.toHaveBeenCalled()
    expect(listeners.get('keydown')?.size ?? 0).toBe(0)
  })
  it('곡 길이가 없으면 화살표를 막기만 하고 옮기지 않는다', async () => {
    handlers.duration = 0
    await mount()
    expect(down('ArrowRight')).toHaveBeenCalled()
    expect(handlers.beginSeek).not.toHaveBeenCalled()
  })
})
