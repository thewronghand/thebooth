import { describe, expect, it } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'
import { appMenuTemplate } from '@main/appMenu'
import { CloseGuard } from '@main/closeGuard'
import { boothPathsFromArgv, ensureBoothExtension, isProjectWindowState, OpenRequestQueue, sanitizeFileName, windowTitle } from '@main/projectFile'
import type { ProjectMenuCommand } from '@shared/ipc'

describe('.booth 파일 이름', () => {
  it('금지 문자를 _로 바꾸고 끝의 점·공백을 지운다', () => {
    expect(sanitizeFileName('a/b\\c:d*e?f"g<h>i|j')).toBe('a_b_c_d_e_f_g_h_i_j')
    expect(sanitizeFileName('  노래 - 가수.. ')).toBe('노래 - 가수')
    expect(sanitizeFileName('줄\n바꿈')).toBe('줄_바꿈')
  })
  it('빈 이름은 "제목 없음"이 된다', () => {
    expect(sanitizeFileName('')).toBe('제목 없음')
    expect(sanitizeFileName(' . ')).toBe('제목 없음')
  })
  it('확장자가 없거나 다르면 .booth를 붙이고, 있으면 그대로 둔다', () => {
    expect(ensureBoothExtension('/a/노래')).toBe('/a/노래.booth')
    expect(ensureBoothExtension('/a/노래.json')).toBe('/a/노래.json.booth')
    expect(ensureBoothExtension('/a/노래.booth')).toBe('/a/노래.booth')
    expect(ensureBoothExtension('/a/노래.BOOTH')).toBe('/a/노래.BOOTH')
  })
  it('시작 인자에서 .booth만 골라 절대 경로로 만든다', () => {
    expect(boothPathsFromArgv(['.', '--flag', '/x/a.booth', 'b.Booth', 'c.mp3'], '/cwd')).toEqual(['/x/a.booth', '/cwd/b.Booth'])
  })
})

describe('창 제목', () => {
  it('파일 이름과 저장 안 됨 표시를 쓴다', () => {
    expect(windowTitle(null)).toBe('thebooth')
    expect(windowTitle({ path: '/x/노래 - 가수.booth', title: '무시', dirty: false })).toBe('노래 - 가수.booth - thebooth')
    expect(windowTitle({ path: null, title: '새 곡', dirty: true })).toBe('새 곡 • - thebooth')
    expect(windowTitle({ path: null, title: ' ', dirty: false })).toBe('제목 없음 - thebooth')
  })
  it('창 상태 값을 검사한다', () => {
    expect(isProjectWindowState({ path: null, title: null, dirty: false })).toBe(true)
    expect(isProjectWindowState({ path: 'rel.booth', title: null, dirty: false })).toBe(false)
    expect(isProjectWindowState({ path: null, title: null })).toBe(false)
  })
})

describe('닫기 가로채기 상태 기계', () => {
  it('dirty가 아니면 통과시킨다', () => {
    const guard = new CloseGuard()
    expect(guard.intercept('close')).toBeNull()
    expect(guard.intercept('quit')).toBeNull()
  })
  it('dirty면 막고, 진행하면 마지막 요청 이유를 돌려준 뒤 통과시킨다', () => {
    const guard = new CloseGuard()
    guard.setDirty(true)
    expect(guard.intercept('close')).toBe('close')
    expect(guard.intercept('quit')).toBe('quit')
    expect(guard.proceed()).toBe('quit')
    expect(guard.intercept('close')).toBeNull()
  })
  it('요청 없는 진행은 무시하고, 취소(무응답) 뒤에는 다시 묻는다', () => {
    const guard = new CloseGuard()
    guard.setDirty(true)
    expect(guard.proceed()).toBeNull()
    expect(guard.intercept('close')).toBe('close')
    expect(guard.intercept('close')).toBe('close')
  })
  it('저장해서 dirty가 풀리면 기다리던 요청을 지운다', () => {
    const guard = new CloseGuard()
    guard.setDirty(true)
    guard.intercept('close')
    guard.setDirty(false)
    expect(guard.proceed()).toBeNull()
    expect(guard.intercept('close')).toBeNull()
  })
})

describe('열기 요청 보관', () => {
  it('준비 전 요청은 중복 없이 모았다가 돌려주고, 다시 읽히면 또 보관한다', () => {
    const queue = new OpenRequestQueue()
    expect(queue.push('/a.booth')).toBe(false)
    expect(queue.push('/a.booth')).toBe(false)
    expect(queue.ready()).toEqual(['/a.booth'])
    expect(queue.push('/b.booth')).toBe(true)
    queue.reset()
    expect(queue.push('/c.booth')).toBe(false)
    expect(queue.ready()).toEqual(['/c.booth'])
  })
})

describe('파일 메뉴', () => {
  function fileItems(platform: NodeJS.Platform) {
    const sent: ProjectMenuCommand[] = []
    const template = appMenuTemplate(platform, (command) => sent.push(command))
    const file = template.find((item) => item.label === '파일')
    const items = (file?.submenu ?? []) as MenuItemConstructorOptions[]
    return { template, items, sent }
  }
  it('단축키와 명령을 렌더러로 보낸다', () => {
    const { items, sent } = fileItems('darwin')
    const accelerators = items.filter((item) => item.accelerator).map((item) => [item.label, item.accelerator])
    expect(accelerators).toEqual([
      ['새로 만들기', 'CmdOrCtrl+N'], ['열기…', 'CmdOrCtrl+O'], ['저장', 'CmdOrCtrl+S'],
      ['다른 이름으로 저장…', 'Shift+CmdOrCtrl+S'], ['닫기', 'CmdOrCtrl+W']
    ])
    for (const item of items) (item.click as (() => void) | undefined)?.()
    expect(sent).toEqual(['new', 'open', 'save', 'save-as', 'close'])
  })
  it('macOS는 앱 메뉴를, 다른 운영체제는 파일 메뉴 끝 종료를 두고 창 메뉴에 Ctrl+W 닫기를 넣지 않는다', () => {
    expect(fileItems('darwin').template[0]).toEqual({ role: 'appMenu' })
    const win = fileItems('win32')
    expect(win.template.some((item) => item.role === 'appMenu')).toBe(false)
    expect(win.items.at(-1)).toEqual({ role: 'quit' })
    const windowMenu = win.template.find((item) => item.role === 'window')
    expect((windowMenu?.submenu as MenuItemConstructorOptions[]).some((item) => item.role === 'close')).toBe(false)
  })
})
