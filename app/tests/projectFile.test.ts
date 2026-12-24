import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'
import { appMenuTemplate } from '@main/appMenu'
import { CloseGuard } from '@main/closeGuard'
import { boothPathsFromArgv, ensureBoothExtension, isProjectWindowState, needsOverwriteConfirm, OpenRequestQueue, sanitizeFileName, windowTitle } from '@main/projectFile'
import type { ProjectMenuCommand } from '@shared/ipc'

describe('.booth 파일 이름', () => {
  it('금지 문자를 _로 바꾸고 끝의 점·공백을 지운다', () => {
    expect(sanitizeFileName('a/b\\c:d*e?f"g<h>i|j')).toBe('a_b_c_d_e_f_g_h_i_j')
    expect(sanitizeFileName('  노래 - 가수.. ')).toBe('노래 - 가수')
    expect(sanitizeFileName('줄\n바꿈')).toBe('줄_바꿈')
  })
  it('제어 문자 U+0000–U+001F만 _로 바꾼다', () => {
    expect(sanitizeFileName('a\u0000b\u001fc d\u007fe')).toBe('a_b_c d\u007fe')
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
    expect(boothPathsFromArgv(['.', '--flag', '/x/a.booth', 'b.Booth', 'c.mp3'], '/cwd')).toEqual(['/x/a.booth', resolve('/cwd', 'b.Booth')])
  })
})

describe('창 제목', () => {
  it('파일 이름과 저장 안 됨 표시를 쓴다', () => {
    expect(windowTitle(null)).toBe('thebooth')
    expect(windowTitle({ path: null, title: null, dirty: false, unsaved: true })).toBe('thebooth')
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
  const allow = { action: 'allow' }
  it('dirty가 아니면 통과시킨다', () => {
    const guard = new CloseGuard()
    expect(guard.intercept('close')).toEqual(allow)
    expect(guard.intercept('quit')).toEqual(allow)
  })
  it('dirty면 처음엔 렌더러에 묻고, 진행하면 이유를 돌려준 뒤 통과시킨다', () => {
    const guard = new CloseGuard()
    guard.setDirty(true)
    expect(guard.intercept('close')).toEqual({ action: 'ask-renderer', reason: 'close' })
    expect(guard.proceed()).toBe('close')
    expect(guard.intercept('quit')).toEqual(allow)
  })
  it('답을 기다리는 중 다시 시도하면 네이티브 확인으로 넘기고, 닫기 대기 중 종료면 종료로 올린다', () => {
    const guard = new CloseGuard()
    guard.setDirty(true)
    expect(guard.intercept('close')).toEqual({ action: 'ask-renderer', reason: 'close' })
    expect(guard.intercept('close')).toEqual({ action: 'ask-native', reason: 'close' })
    expect(guard.intercept('quit')).toEqual({ action: 'ask-native', reason: 'quit' })
    expect(guard.intercept('close')).toEqual({ action: 'ask-native', reason: 'quit' })
    expect(guard.proceed()).toBe('quit')
  })
  it('요청 없는 진행은 무시하고, 취소하면 요청을 비워 다음 시도 때 다시 렌더러에 묻는다', () => {
    const guard = new CloseGuard()
    guard.setDirty(true)
    expect(guard.proceed()).toBeNull()
    guard.intercept('close')
    guard.cancel()
    expect(guard.proceed()).toBeNull()
    expect(guard.intercept('close')).toEqual({ action: 'ask-renderer', reason: 'close' })
  })
  it('저장 후 dirty:false가 진행보다 먼저 와도 진행하면 닫는다', () => {
    const guard = new CloseGuard()
    guard.setDirty(true)
    guard.intercept('quit')
    guard.setDirty(false)
    expect(guard.proceed()).toBe('quit')
  })
  it('렌더러가 다시 읽히면(reset) dirty와 기다리던 요청을 모두 비운다', () => {
    const guard = new CloseGuard()
    guard.setDirty(true)
    guard.intercept('close')
    guard.reset()
    expect(guard.proceed()).toBeNull()
    expect(guard.intercept('close')).toEqual(allow)
  })
})

describe('덮어쓰기 확인 판단', () => {
  it('메인이 확장자를 덧붙여 경로가 바뀌었고 그 파일이 있을 때만 확인한다', () => {
    expect(needsOverwriteConfirm('/a/노래', '/a/노래.booth', true)).toBe(true)
    expect(needsOverwriteConfirm('/a/노래', '/a/노래.booth', false)).toBe(false)
    expect(needsOverwriteConfirm('/a/노래.booth', '/a/노래.booth', true)).toBe(false)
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
  function fileItems(platform: NodeJS.Platform, packaged = true) {
    const sent: ProjectMenuCommand[] = []
    const sendFeedback = vi.fn()
    const template = appMenuTemplate(platform, packaged, (command) => sent.push(command), sendFeedback)
    const file = template.find((item) => item.label === '파일')
    const items = (file?.submenu ?? []) as MenuItemConstructorOptions[]
    return { template, items, sent, sendFeedback }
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
    expect(fileItems('darwin').template[0].label).toBe('thebooth')
    const win = fileItems('win32')
    expect(win.template.some((item) => item.label === 'thebooth')).toBe(false)
    expect(win.items.at(-1)).toEqual({ role: 'quit', label: '끝내기' })
    const windowMenu = win.template.find((item) => item.role === 'window')
    const winRoles = (windowMenu?.submenu as MenuItemConstructorOptions[]).map((item) => item.role)
    expect(winRoles).toEqual(['minimize'])
  })
  it.each([['darwin', 'thebooth'], ['win32', '파일']] as const)('업데이트를 받을 수 있는 앱에만 %s의 %s 메뉴에 업데이트 확인을 둔다', (platform, label) => {
    const checkUpdate = vi.fn()
    const find = (check?: () => void) => {
      const menu = appMenuTemplate(platform, true, () => {}, () => {}, check).find((item) => item.label === label)
      return (menu?.submenu as MenuItemConstructorOptions[]).find((item) => item.label === '업데이트 확인…')
    }
    expect(find()).toBeUndefined()
    ;(find(checkUpdate)?.click as () => void)()
    expect(checkUpdate).toHaveBeenCalledOnce()
  })
  it.each(['darwin', 'win32'] as const)('%s 도움말 메뉴에서 의견 보내기를 연다', (platform) => {
    const { template, sendFeedback } = fileItems(platform)
    const help = template.at(-1)!
    expect(help.label).toBe('도움말')
    const item = (help.submenu as MenuItemConstructorOptions[]).find(({ label }) => label === '의견 보내기…')
    ;(item?.click as () => void)()
    expect(sendFeedback).toHaveBeenCalledOnce()
  })
  it('보기 메뉴: 배포 빌드는 새로고침·개발자 도구를 빼고, 개발 빌드는 유지한다', () => {
    const viewRoles = (packaged: boolean) => {
      const view = fileItems('darwin', packaged).template.find((item) => item.label === '보기')
      return (view?.submenu as MenuItemConstructorOptions[]).map((item) => item.role).filter(Boolean)
    }
    expect(viewRoles(true)).toEqual(['resetZoom', 'zoomIn', 'zoomOut', 'togglefullscreen'])
    expect(viewRoles(false)).toEqual(['reload', 'forceReload', 'toggleDevTools', 'resetZoom', 'zoomIn', 'zoomOut', 'togglefullscreen'])
  })
  it.each(['darwin', 'win32'] as const)('편집·창·보기·앱 메뉴는 한국어 라벨이고, role 항목은 모두 label이 있다(%s)', (platform) => {
    const { template } = fileItems(platform)
    expect(template.map((item) => item.label)).toEqual([...(platform === 'darwin' ? ['thebooth'] : []), '파일', '편집', '보기', '창', '도움말'])
    const edit = (template.find((item) => item.label === '편집')?.submenu ?? []) as MenuItemConstructorOptions[]
    expect(edit.filter((item) => item.role).map((item) => item.label)).toEqual(['실행 취소', '다시 실행', '잘라내기', '복사하기', '붙여넣기', ...(platform === 'darwin' ? ['붙여넣기 및 스타일 일치'] : []), '삭제', '모두 선택'])
    const roleItems = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
      items.flatMap((item) => [item, ...roleItems(Array.isArray(item.submenu) ? item.submenu : [])]).filter((item) => item.role)
    const unlabeled = roleItems(template).filter((item) => !item.label || !/[가-힣]/.test(item.label))
    expect(unlabeled).toEqual([])
    expect(roleItems(template).some((item) => item.role === 'editMenu' || item.role === 'windowMenu' || item.role === 'appMenu')).toBe(false)
  })
})
