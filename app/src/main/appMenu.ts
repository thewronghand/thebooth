import type { MenuItemConstructorOptions } from 'electron'
import type { ProjectMenuCommand } from '@shared/ipc'

/**
 * 앱 메뉴 템플릿. 파일 메뉴만 프로젝트 명령으로 바꾸고, 앱(macOS)·편집·보기·창 메뉴는 Electron 기본 역할을 그대로 쓴다.
 * 파일 메뉴 클릭은 send로 렌더러에 명령만 보낸다. 실제 저장·열기는 렌더러가 한다.
 */
export function appMenuTemplate(platform: NodeJS.Platform, send: (command: ProjectMenuCommand) => void): MenuItemConstructorOptions[] {
  const item = (label: string, accelerator: string, command: ProjectMenuCommand): MenuItemConstructorOptions =>
    ({ label, accelerator, click: () => send(command) })
  const fileMenu: MenuItemConstructorOptions = {
    label: '파일',
    submenu: [
      item('새로 만들기', 'CmdOrCtrl+N', 'new'),
      item('열기…', 'CmdOrCtrl+O', 'open'),
      { type: 'separator' },
      item('저장', 'CmdOrCtrl+S', 'save'),
      item('다른 이름으로 저장…', 'Shift+CmdOrCtrl+S', 'save-as'),
      { type: 'separator' },
      item('닫기', 'CmdOrCtrl+W', 'close'),
      // macOS는 앱 메뉴에 종료가 있다. 다른 운영체제는 파일 메뉴 끝에 둔다.
      ...(platform === 'darwin' ? [] : [{ type: 'separator' } as const, { role: 'quit' } as const])
    ]
  }
  return [
    ...(platform === 'darwin' ? [{ role: 'appMenu' } as const] : []),
    fileMenu,
    { role: 'editMenu' },
    { role: 'viewMenu' },
    // 기본 windowMenu는 Windows에서 Ctrl+W 창 닫기(role close)를 넣어 파일 > 닫기와 겹치므로 직접 구성한다.
    {
      role: 'window',
      submenu: platform === 'darwin'
        ? [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }]
        : [{ role: 'minimize' }, { role: 'zoom' }]
    }
  ]
}
