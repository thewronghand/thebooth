import type { PrepareFolderResult, ProjectWindowState, WindowLayout } from '@shared/ipc'
import { bridge } from '@/lib/bridge'
import { fitBeforeLayout } from '@/lib/windowFit'

export function chooseProjectToOpen(): Promise<string | null> {
  return bridge().openProjectDialog()
}

export function chooseProjectSavePath(defaultName: string): Promise<string | null> {
  return bridge().saveProjectDialog({ defaultName })
}

export function defaultProjectName(title: string | null | undefined, artist: string | null | undefined): string {
  const parts = [title, artist].map((part) => part?.trim() ?? '').filter(Boolean)
  return parts.length > 0 ? parts.join(' - ') : '제목 없음'
}

export function syncProjectWindow(state: ProjectWindowState | null): Promise<void> {
  return bridge().setProjectWindow(state)
}

export function addRecentProject(path: string): Promise<void> {
  return bridge().addRecentProject(path)
}

export function closeWindow(): Promise<void> {
  return bridge().closeWindow()
}

export function isBoothFileName(name: string): boolean {
  return name.toLowerCase().endsWith('.booth')
}

export function proceedClose(): Promise<void> {
  return bridge().proceedClose()
}

export function cancelClose(): Promise<void> {
  return bridge().cancelClose()
}

export function defaultProjectFolder(): Promise<string> {
  return bridge().defaultProjectFolder()
}

export function prepareProjectFolder(path: string): Promise<PrepareFolderResult> {
  return bridge().prepareProjectFolder(path)
}

export function chooseFolder(): Promise<string | null> {
  return bridge().openFolder()
}

export function trashSongFolder(id: string): Promise<void> {
  return bridge().trashSong(id)
}

export function syncMigrating(running: boolean): Promise<void> {
  return bridge().setMigrating(running)
}

export function syncWindowLayout(layout: WindowLayout): Promise<void> {
  return Promise.all([fitBeforeLayout(layout), bridge().setWindowLayout(layout)]).then(() => undefined)
}
