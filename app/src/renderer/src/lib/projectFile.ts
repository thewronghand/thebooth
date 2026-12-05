import type { PrepareFolderResult, ProjectWindowState } from '@shared/ipc'

// 메인 프로세스의 .booth 파일 IPC를 감싼 얇은 래퍼. 화면 상태·사이드카 저장은 호출부가 맡는다.

/** .booth 열기 대화상자. 취소면 null. */
export function chooseProjectToOpen(): Promise<string | null> {
  return window.thebooth.openProjectDialog()
}

/** 저장 위치를 고른다. defaultName은 확장자 없이(예: "<제목> - <가수>"). 취소면 null. */
export function chooseProjectSavePath(defaultName: string): Promise<string | null> {
  return window.thebooth.saveProjectDialog({ defaultName })
}

/** 저장 대화상자 기본 이름: "<제목> - <가수>", 빈 값은 빼고 둘 다 없으면 "제목 없음". */
export function defaultProjectName(title: string | null | undefined, artist: string | null | undefined): string {
  const parts = [title, artist].map((part) => part?.trim() ?? '').filter(Boolean)
  return parts.length > 0 ? parts.join(' - ') : '제목 없음'
}

/** 창 제목·저장 안 됨 표시·닫기 가로채기 상태를 맞춘다. 열린 프로젝트가 없으면 null. */
export function syncProjectWindow(state: ProjectWindowState | null): Promise<void> {
  return window.thebooth.setProjectWindow(state)
}

/** Dock·점프 목록 최근 항목에 등록한다(앱 안 최근 목록은 사이드카 /projects/recent가 정본). */
export function addRecentProject(path: string): Promise<void> {
  return window.thebooth.addRecentProject(path)
}

/** 창을 닫는다(창 닫기 가드를 거친다). 열린 프로젝트가 없을 때 'close' 명령에 쓴다. */
export function closeWindow(): Promise<void> {
  return window.thebooth.closeWindow()
}

/** 끌어다 놓은 파일 이름이 .booth인지(대소문자 무시). */
export function isBoothFileName(name: string): boolean {
  return name.toLowerCase().endsWith('.booth')
}

/** close-request를 받고 사용자가 저장 또는 저장 안 함을 고른 뒤 부른다. 취소면 부르지 않는다. */
export function proceedClose(): Promise<void> {
  return window.thebooth.proceedClose()
}

/** close-request를 받고 사용자가 취소를 고르면 부른다. */
export function cancelClose(): Promise<void> {
  return window.thebooth.cancelClose()
}

/** 이전 곡 옮기기의 기본 저장 폴더(문서/thebooth). 아직 없을 수 있다. */
export function defaultProjectFolder(): Promise<string> {
  return window.thebooth.defaultProjectFolder()
}

/** 옮기기 직전 저장 폴더를 확인한다(기본 폴더면 없을 때 메인이 만든다). 실패는 분류한 결과로 돌려준다. */
export function prepareProjectFolder(path: string): Promise<PrepareFolderResult> {
  return window.thebooth.prepareProjectFolder(path)
}

/** 폴더 선택 대화상자(새 폴더 만들기 가능). 취소면 null. */
export function chooseFolder(): Promise<string | null> {
  return window.thebooth.openFolder()
}

/** 보관함에서 지운 곡 폴더를 휴지통으로 보낸다(삭제 API 성공 뒤에 부른다). */
export function trashSongFolder(id: string): Promise<void> {
  return window.thebooth.trashSong(id)
}

/** 이전 곡을 옮기는 중인지 메인에 알린다. 그동안 메인은 창 닫기·앱 종료를 네이티브 확인으로 가로챈다. */
export function syncMigrating(running: boolean): Promise<void> {
  return window.thebooth.setMigrating(running)
}
