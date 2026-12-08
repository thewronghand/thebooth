import { describe, expect, it, vi } from 'vitest'
import { centeredBounds, isWindowLayout, WindowLayoutController, type LayoutTarget, type Rect } from '@main/windowLayout'

const WORK_AREA: Rect = { x: 0, y: 25, width: 1440, height: 875 }

function fakeTarget(options: { fullScreen?: boolean } = {}) {
  let fullScreenListener: (() => void) | null = null
  const state = { bounds: { x: 490, y: 195, width: 460, height: 560 } as Rect, visible: false, maximized: false, fullScreen: options.fullScreen ?? false }
  const target: LayoutTarget & { leaveFullScreen: () => void } = {
    getBounds: () => state.bounds,
    getNormalBounds: () => state.bounds,
    isVisible: () => state.visible,
    isMaximized: () => state.maximized,
    isFullScreen: () => state.fullScreen,
    maximize: vi.fn(() => { state.maximized = true }),
    unmaximize: vi.fn(() => { state.maximized = false }),
    setFullScreen: vi.fn(),
    once: vi.fn((_event: 'leave-full-screen', listener: () => void) => { fullScreenListener = listener }),
    setMinimumSize: vi.fn(),
    setResizable: vi.fn(),
    setMaximizable: vi.fn(),
    setFullScreenable: vi.fn(),
    setBounds: vi.fn((bounds: Rect) => { state.bounds = bounds }),
    show: vi.fn(() => { state.visible = true }),
    leaveFullScreen: () => { state.fullScreen = false; fullScreenListener?.() }
  }
  return { target, state }
}

describe('창 배치 계산', () => {
  it('기준 창의 가운데에 맞추되 작업 영역 밖으로 나가지 않고, 작업 영역보다 크면 줄인다', () => {
    expect(centeredBounds({ width: 880, height: 580 }, WORK_AREA)).toEqual({ x: 280, y: 173, width: 880, height: 580 })
    expect(centeredBounds({ width: 1280, height: 820 }, WORK_AREA, { x: 1200, y: 600, width: 200, height: 200 })).toEqual({ x: 160, y: 80, width: 1280, height: 820 })
    expect(centeredBounds({ width: 1280, height: 820 }, { x: 0, y: 0, width: 1024, height: 700 })).toEqual({ x: 0, y: 0, width: 1024, height: 700 })
  })

  it('알려진 배치 이름만 받는다', () => {
    expect(['splash', 'setup', 'start', 'editor'].every(isWindowLayout)).toBe(true)
    expect(isWindowLayout('full')).toBe(false)
    expect(isWindowLayout(1)).toBe(false)
  })
})

describe('창 배치 전환', () => {
  it('splash는 창을 띄우지 않고, 처음 보일 화면에서 한 번 띄우며 그때 보였다고 알린다', () => {
    const { target } = fakeTarget()
    const shown = vi.fn()
    const controller = new WindowLayoutController(target, () => WORK_AREA, shown)
    controller.apply('splash')
    expect(target.show).not.toHaveBeenCalled()
    controller.apply('setup')
    expect(target.setResizable).toHaveBeenLastCalledWith(false)
    expect(target.show).toHaveBeenCalledOnce()
    expect(shown).toHaveBeenCalledOnce()
    controller.apply('splash')
    expect(controller.layout()).toBe('setup')
  })

  it('시작 화면에서 편집 화면으로 가면 창이 커지고, 돌아오면 작아지며, 다시 열면 사용자가 바꾼 편집 창 크기를 되살린다', () => {
    const { target, state } = fakeTarget()
    const controller = new WindowLayoutController(target, () => WORK_AREA, () => {})
    controller.apply('start')
    expect(state.bounds).toMatchObject({ width: 880, height: 580 })
    controller.apply('editor')
    expect(state.bounds).toMatchObject({ width: 1280, height: 820 })
    expect(target.setBounds).toHaveBeenLastCalledWith(state.bounds, true)
    state.bounds = { x: 100, y: 60, width: 1100, height: 700 }
    controller.apply('start')
    expect(state.bounds).toMatchObject({ width: 880, height: 580 })
    controller.apply('editor')
    expect(state.bounds).toEqual({ x: 100, y: 60, width: 1100, height: 700 })
  })

  it('최대화한 편집 창은 시작 화면으로 갈 때 풀고, 다시 열면 최대화로 되살린다', () => {
    const { target, state } = fakeTarget()
    const controller = new WindowLayoutController(target, () => WORK_AREA, () => {})
    controller.apply('editor')
    state.maximized = true
    controller.apply('start')
    expect(target.unmaximize).toHaveBeenCalledOnce()
    expect(state.bounds).toMatchObject({ width: 880, height: 580 })
    controller.apply('editor')
    expect(target.maximize).toHaveBeenCalledOnce()
  })

  it('전체 화면이면 먼저 빠져나온 뒤 마지막으로 요청된 배치를 적용한다', () => {
    const { target, state } = fakeTarget({ fullScreen: true })
    state.visible = true
    const controller = new WindowLayoutController(target, () => WORK_AREA, () => {})
    controller.apply('start')
    controller.apply('setup')
    expect(target.setFullScreen).toHaveBeenCalledOnce()
    expect(target.setBounds).not.toHaveBeenCalled()
    target.leaveFullScreen()
    expect(controller.layout()).toBe('setup')
    expect(state.bounds).toMatchObject({ width: 460, height: 560 })
  })

  it('전체 화면을 빠져나오는 동안 원래 배치로 되돌아오는 요청이 와도 그 요청을 마지막 값으로 따른다', () => {
    const { target, state } = fakeTarget()
    const controller = new WindowLayoutController(target, () => WORK_AREA, () => {})
    controller.apply('editor')
    state.fullScreen = true
    controller.apply('start')
    controller.apply('editor')
    controller.apply('splash')
    target.leaveFullScreen()
    expect(controller.layout()).toBe('editor')
    expect(state.bounds).toMatchObject({ width: 1280, height: 820 })
  })
})
