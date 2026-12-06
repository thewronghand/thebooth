import type { MenuItemConstructorOptions } from 'electron'
import type { ProjectMenuCommand } from '@shared/ipc'

/**
 * 앱 메뉴 템플릿. 파일 메뉴만 프로젝트 명령으로 바꾸고, 앱(macOS)·편집·보기·창 메뉴는 Electron 역할(role)을 쓴다.
 * role 항목은 Electron 기본 라벨이 영어라 한국어 label을 직접 붙인다(역할의 동작·단축키는 그대로).
 * 파일 메뉴 클릭은 send로 렌더러에 명령만 보낸다. 실제 저장·열기는 렌더러가 한다.
 * Cmd/Ctrl+W는 창 닫기가 아니라 '프로젝트 닫기' 명령이다(열린 프로젝트가 없을 때 창을 닫을지는 렌더러가 정한다).
 * 보기 메뉴: 배포 빌드(packaged)는 확대·축소·전체 화면만 둔다. 새로고침은 저장 안 된 편집 상태를 경고 없이 날리므로 개발 빌드에만 둔다.
 */
export function appMenuTemplate(platform: NodeJS.Platform, packaged: boolean, send: (command: ProjectMenuCommand) => void): MenuItemConstructorOptions[] {
  const item = (label: string, accelerator: string, command: ProjectMenuCommand): MenuItemConstructorOptions =>
    ({ label, accelerator, click: () => send(command) })
  const separator: MenuItemConstructorOptions = { type: 'separator' }
  const darwin = platform === 'darwin'
  const fileMenu: MenuItemConstructorOptions = {
    label: '파일',
    submenu: [
      item('새로 만들기', 'CmdOrCtrl+N', 'new'),
      item('열기…', 'CmdOrCtrl+O', 'open'),
      separator,
      item('저장', 'CmdOrCtrl+S', 'save'),
      item('다른 이름으로 저장…', 'Shift+CmdOrCtrl+S', 'save-as'),
      separator,
      item('닫기', 'CmdOrCtrl+W', 'close'),
      // macOS는 앱 메뉴에 종료가 있다. 다른 운영체제는 파일 메뉴 끝에 둔다.
      ...(darwin ? [] : [separator, { role: 'quit', label: '끝내기' } as const])
    ]
  }
  // macOS 첫 메뉴는 이름과 상관없이 앱 메뉴로 보인다. role 'appMenu'는 submenu를 영어 기본값으로 채우므로 직접 구성한다.
  const appMenu: MenuItemConstructorOptions = {
    label: 'thebooth',
    submenu: [
      { role: 'about', label: 'thebooth에 관하여' },
      separator,
      { role: 'services', label: '서비스' },
      separator,
      { role: 'hide', label: 'thebooth 가리기' },
      { role: 'hideOthers', label: '기타 가리기' },
      { role: 'unhide', label: '모두 보기' },
      separator,
      { role: 'quit', label: 'thebooth 종료' }
    ]
  }
  const editMenu: MenuItemConstructorOptions = {
    label: '편집',
    submenu: [
      { role: 'undo', label: '실행 취소' },
      { role: 'redo', label: '다시 실행' },
      separator,
      { role: 'cut', label: '잘라내기' },
      { role: 'copy', label: '복사하기' },
      { role: 'paste', label: '붙여넣기' },
      ...(darwin ? [{ role: 'pasteAndMatchStyle', label: '붙여넣기 및 스타일 일치' } as const] : []),
      { role: 'delete', label: '삭제' },
      separator,
      { role: 'selectAll', label: '모두 선택' }
    ]
  }
  return [
    ...(darwin ? [appMenu] : []),
    fileMenu,
    editMenu,
    {
      label: '보기',
      submenu: [
        ...(packaged ? [] : [
          { role: 'reload', label: '새로고침' } as const, { role: 'forceReload', label: '강제 새로고침' } as const,
          { role: 'toggleDevTools', label: '개발자 도구' } as const, separator
        ]),
        { role: 'resetZoom', label: '실제 크기' }, { role: 'zoomIn', label: '확대' }, { role: 'zoomOut', label: '축소' },
        separator,
        { role: 'togglefullscreen', label: '전체 화면' }
      ]
    },
    // 기본 windowMenu는 Windows에서 Ctrl+W 창 닫기(role close)를 넣어 파일 > 닫기와 겹치므로 직접 구성한다.
    {
      role: 'window',
      label: '창',
      submenu: darwin
        ? [{ role: 'minimize', label: '최소화' }, { role: 'zoom', label: '확대/축소' }, separator, { role: 'front', label: '모두 앞으로 가져오기' }]
        : [{ role: 'minimize', label: '최소화' }]
    }
  ]
}
