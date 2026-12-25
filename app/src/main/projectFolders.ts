import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'
import type { FolderSettingsState } from '@shared/ipc'
import type { FolderSettings } from '@shared/writeAccess'
import { readFolderSettings, writeFolderSettings } from './appSettings'
import { writeFailureLogPath } from './dataPaths'

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

export class ProjectFolders {
  private settingsWrite: Promise<void> = Promise.resolve()

  get projectHome(): string {
    return join(app.getPath('documents'), 'thebooth')
  }

  get exportHome(): string {
    return join(this.projectHome, '내보내기')
  }

  get writeLogPath(): string {
    return writeFailureLogPath(process.platform, process.env, app.getPath('home'))
  }

  private get settingsFile(): string {
    return join(app.getPath('userData'), 'settings.json')
  }

  async state(): Promise<FolderSettingsState> {
    return {
      ...await readFolderSettings(this.settingsFile),
      suggested: { projectFolder: this.projectHome, exportFolder: this.exportHome },
      appExecutable: process.execPath,
      logPath: this.writeLogPath
    }
  }

  update(patch: Partial<FolderSettings>): Promise<void> {
    const next = this.settingsWrite.then(async () => {
      await writeFolderSettings(this.settingsFile, { ...await readFolderSettings(this.settingsFile), ...patch })
    })
    this.settingsWrite = next.catch(() => {})
    return next
  }

  async projectFolder(): Promise<string> {
    return (await readFolderSettings(this.settingsFile)).projectFolder ?? this.projectHome
  }

  async saveDialogFolder(): Promise<string> {
    const configured = (await readFolderSettings(this.settingsFile)).projectFolder
    if (configured && await isDirectory(configured)) return configured
    return await isDirectory(this.projectHome) ? this.projectHome : app.getPath('documents')
  }
}
