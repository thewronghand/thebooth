import type { AppContext } from '@main/appContext'
import { registerEngineIpc } from './engineIpc'
import { registerErrorIpc } from './errorIpc'
import { registerFileIpc } from './fileIpc'
import { registerFolderIpc } from './folderIpc'
import { registerPhoneIpc } from './phoneIpc'
import { registerProjectIpc } from './projectIpc'
import { registerRecordingIpc } from './recordingIpc'
import { registerUpdateIpc } from './updateIpc'
import { registerUsageIpc } from './usageIpc'
import { registerWindowIpc } from './windowIpc'

export function registerIpc(context: AppContext): void {
  registerEngineIpc(context)
  registerUpdateIpc(context)
  registerFileIpc(context)
  registerPhoneIpc(context)
  registerRecordingIpc(context)
  registerErrorIpc(context)
  registerUsageIpc(context)
  registerProjectIpc(context)
  registerFolderIpc(context)
  registerWindowIpc(context)
}
