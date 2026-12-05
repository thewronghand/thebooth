import type { MenuItemConstructorOptions } from 'electron'
import type { ProjectMenuCommand } from '@shared/ipc'

/**
 * 앱 메뉴 템플릿. 파일 메뉴만 프로젝트 명령으로 바꾸고, 앱(macOS)·편집·보기·창 메뉴는 Electron 기본 역할을 그대로 쓴다.
 * 파일 메뉴 클릭은 send로 렌더러에 명령만 보낸다. 실제 저장·열기는 렌더러가 한다.
 * Cmd/Ctrl+W는 창 닫기가 아니라 '프로젝트 닫기' 명령이다(열린 프로젝트가 없을 때 창을 닫을지는 렌더러가 정한다).
 * 보기 메뉴: 배포 빌드(packaged)는 확대·축소·전체 화면만 둔다. 새로고침은 저장 안 된 편집 상태를 경고 없이 날리므로 개발 빌드에만 둔다.
 */
export function appMenuTemplate(platform: NodeJS.Platform, packaged: boolean, send: (command: ProjectMenuCommand) => void): MenuItemConstructorOptions[] {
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
    {
      label: '보기',
      submenu: [
        ...(packaged ? [] : [{ role: 'reload' } as const, { role: 'forceReload' } as const, { role: 'toggleDevTools' } as const, { type: 'separator' } as const]),
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    // 기본 windowMenu는 Windows에서 Ctrl+W 창 닫기(role close)를 넣어 파일 > 닫기와 겹치므로 직접 구성한다.
    {
      role: 'window',
      submenu: platform === 'darwin'
        ? [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }]
        : [{ role: 'minimize' }]
    }
  ]
}
