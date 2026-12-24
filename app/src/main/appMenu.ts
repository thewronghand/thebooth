import type { MenuItemConstructorOptions } from 'electron'
import type { ProjectMenuCommand } from '@shared/ipc'

// 외부 제약: Electron role 메뉴 항목의 기본 라벨은 영어다.
export function appMenuTemplate(platform: NodeJS.Platform, packaged: boolean, send: (command: ProjectMenuCommand) => void, sendFeedback: () => void, checkUpdate?: () => void): MenuItemConstructorOptions[] {
  const item = (label: string, accelerator: string, command: ProjectMenuCommand): MenuItemConstructorOptions =>
    ({ label, accelerator, click: () => send(command) })
  const separator: MenuItemConstructorOptions = { type: 'separator' }
  const darwin = platform === 'darwin'
  const updateItems: MenuItemConstructorOptions[] = checkUpdate ? [{ label: '업데이트 확인…', click: checkUpdate }, separator] : []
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
      ...(darwin ? [] : [separator, ...updateItems, { role: 'quit', label: '끝내기' } as const])
    ]
  }
  // 외부 제약: macOS는 첫 메뉴를 이름과 상관없이 앱 메뉴로 보이고, role 'appMenu'는 submenu를 영어 기본값으로 채운다.
  const appMenu: MenuItemConstructorOptions = {
    label: 'thebooth',
    submenu: [
      { role: 'about', label: 'thebooth에 관하여' },
      separator,
      ...updateItems,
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
    // 외부 제약: Electron 기본 windowMenu는 Windows에서 Ctrl+W 창 닫기(role close)를 넣어 파일 > 닫기와 겹친다.
    {
      role: 'window',
      label: '창',
      submenu: darwin
        ? [{ role: 'minimize', label: '최소화' }, { role: 'zoom', label: '확대/축소' }, separator, { role: 'front', label: '모두 앞으로 가져오기' }]
        : [{ role: 'minimize', label: '최소화' }]
    },
    { role: 'help', label: '도움말', submenu: [{ label: '의견 보내기…', click: sendFeedback }] }
  ]
}
