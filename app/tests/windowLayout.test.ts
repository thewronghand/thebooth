import { describe, expect, it, vi } from 'vitest'
import { centeredBounds, FITTED_MAX_HEIGHT, isWindowLayout, ROUNDING_SLACK, WindowLayoutController, type LayoutTarget, type Rect } from '@main/windowLayout'

const WORK_AREA: Rect = { x: 0, y: 25, width: 1440, height: 875 }
const TITLE_BAR = 28
const EXTRA = ROUNDING_SLACK + TITLE_BAR

function fakeTarget(options: { fullScreen?: boolean } = {}) {
  let fullScreenListener: (() => void) | null = null
  const state = { bounds: { x: 490, y: 195, width: 460, height: 560 } as Rect, visible: false, maximized: false, fullScreen: options.fullScreen ?? false }
  const target: LayoutTarget & { leaveFullScreen: () => void } = {
    getBounds: () => state.bounds,
    getContentBounds: () => ({ ...state.bounds, y: state.bounds.y + TITLE_BAR, height: state.bounds.height - TITLE_BAR }),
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
    expect(['splash', 'setup', 'folders', 'start', 'editor'].every(isWindowLayout)).toBe(true)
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

describe('작은 창 높이를 내용에 맞추기', () => {
  it('띄우기 전에 받은 내용 높이로 제목 표시줄까지 더한 높이의 창을 가운데에 띄운다', () => {
    const { target, state } = fakeTarget()
    const controller = new WindowLayoutController(target, () => WORK_AREA, () => {})
    controller.apply('splash')
    controller.fit('folders', 331.4)
    expect(target.setBounds).not.toHaveBeenCalled()
    controller.apply('folders')
    expect(state.bounds).toEqual(centeredBounds({ width: 460, height: 332 + EXTRA }, WORK_AREA))
    expect(target.setResizable).toHaveBeenLastCalledWith(false)
    expect(target.show).toHaveBeenCalledOnce()
  })

  it('보이는 동안 내용 높이가 바뀌면 위쪽을 그대로 두고 높이만 바꾸며, 같은 높이면 건드리지 않는다', () => {
    const { target, state } = fakeTarget()
    const controller = new WindowLayoutController(target, () => WORK_AREA, () => {})
    controller.apply('setup')
    const top = state.bounds.y
    controller.fit('setup', 300)
    expect(state.bounds).toMatchObject({ y: top, width: 460, height: 300 + EXTRA })
    expect(target.setBounds).toHaveBeenLastCalledWith(state.bounds, true)
    controller.fit('setup', 452)
    expect(state.bounds).toMatchObject({ y: top, height: 452 + EXTRA })
    const calls = vi.mocked(target.setBounds).mock.calls.length
    controller.fit('setup', 452)
    expect(target.setBounds).toHaveBeenCalledTimes(calls)
  })

  it('내용이 아주 짧거나 길면 최소·최대 높이에서 멈추고, 늘어난 창이 작업 영역 아래로 나가면 위로 올린다', () => {
    const { target, state } = fakeTarget()
    const controller = new WindowLayoutController(target, () => WORK_AREA, () => {})
    controller.apply('setup')
    controller.fit('setup', 40)
    expect(state.bounds.height).toBe(200)
    state.bounds = { ...state.bounds, y: 600 }
    controller.fit('setup', 5000)
    expect(state.bounds.height).toBe(FITTED_MAX_HEIGHT)
    expect(state.bounds.y + state.bounds.height).toBe(WORK_AREA.y + WORK_AREA.height)
  })

  it('다른 배치가 보이는 동안 받은 높이는 기억만 하고, 그 배치로 돌아올 때 쓴다', () => {
    const { target, state } = fakeTarget()
    const controller = new WindowLayoutController(target, () => WORK_AREA, () => {})
    controller.apply('start')
    controller.fit('setup', 400)
    expect(state.bounds).toMatchObject({ width: 880, height: 580 })
    controller.apply('setup')
    expect(state.bounds).toMatchObject({ width: 460, height: 400 + EXTRA })
    controller.apply('editor')
    expect(state.bounds).toMatchObject({ width: 1280, height: 820 })
  })

  it('전체 화면을 빠져나오길 기다리는 동안 받은 높이는 기억만 하고, 빠져나온 뒤 그 배치를 띄울 때 쓴다', () => {
    const { target, state } = fakeTarget()
    const controller = new WindowLayoutController(target, () => WORK_AREA, () => {})
    controller.apply('editor')
    state.fullScreen = true
    controller.apply('setup')
    vi.mocked(target.setBounds).mockClear()
    controller.fit('setup', 300)
    expect(target.setBounds).not.toHaveBeenCalled()
    target.leaveFullScreen()
    expect(state.bounds).toMatchObject({ width: 460, height: 300 + EXTRA })
  })

  it('크기 조절 가능 여부를 먼저 바꾼 뒤 제목 표시줄 두께를 잰다', () => {
    const { target } = fakeTarget()
    const controller = new WindowLayoutController(target, () => WORK_AREA, () => {})
    controller.apply('start')
    controller.fit('folders', 300)
    vi.mocked(target.setResizable).mockClear()
    const measured = vi.spyOn(target, 'getContentBounds')
    controller.apply('folders')
    expect(vi.mocked(target.setResizable).mock.invocationCallOrder[0]).toBeLessThan(measured.mock.invocationCallOrder[0] ?? 0)
  })
})
