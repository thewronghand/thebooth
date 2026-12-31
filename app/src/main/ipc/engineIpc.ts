import { ipcMain } from 'electron'
import { runtimeChoices, type RuntimeChoice, type RuntimeReconfigureResult, type RuntimeState, type SidecarState } from '@shared/ipc'
import type { AppContext } from '@main/appContext'

const UNKNOWN_CHOICE = '지원하지 않는 실행 환경입니다.'

function isRuntimeChoice(value: unknown): value is RuntimeChoice {
  const choices: readonly unknown[] = runtimeChoices(process.platform)
  return choices.includes(value)
}

export function registerEngineIpc({ window, closing, engine }: AppContext): void {
  ipcMain.handle('runtime:get', (event): RuntimeState => {
    window.assertRenderer(event)
    return engine.runtimeState()
  })
  ipcMain.handle('runtime:retry', async (event, choice?: unknown): Promise<void> => {
    window.assertRenderer(event)
    if (choice !== undefined && !isRuntimeChoice(choice)) throw new Error(UNKNOWN_CHOICE)
    if (!closing.quitStarted) await engine.retry(choice)
  })
  ipcMain.handle('runtime:cancel', async (event): Promise<void> => {
    window.assertRenderer(event)
    await engine.cancelSetup()
  })
  ipcMain.handle('runtime:rebuild', async (event): Promise<void> => {
    window.assertRenderer(event)
    await engine.rebuild()
  })
  ipcMain.handle('runtime:reconfigure', async (event, choice: unknown): Promise<RuntimeReconfigureResult> => {
    window.assertRenderer(event)
    if (!isRuntimeChoice(choice)) throw new Error(UNKNOWN_CHOICE)
    return engine.reconfigure(choice)
  })
  ipcMain.handle('runtime:device', async (event, device: unknown): Promise<RuntimeReconfigureResult> => {
    window.assertRenderer(event)
    if (device !== 'auto' && device !== 'cpu') throw new Error('지원하지 않는 처리 장치입니다.')
    return engine.changeDevice(device)
  })
  ipcMain.handle('sidecar:get', (event): SidecarState => {
    window.assertRenderer(event)
    return engine.sidecarState() ?? { status: 'starting' }
  })
  ipcMain.handle('sidecar:restart', async (event): Promise<void> => {
    window.assertRenderer(event)
    await engine.restartSidecar()
  })
  ipcMain.handle('sidecar:recover', async (event, baseUrl: unknown): Promise<RuntimeReconfigureResult> => {
    window.assertRenderer(event)
    if (typeof baseUrl !== 'string') throw new Error('처리 엔진 주소가 올바르지 않습니다.')
    return engine.recoverSidecar(baseUrl)
  })
}
