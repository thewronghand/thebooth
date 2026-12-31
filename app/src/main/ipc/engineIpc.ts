import { ipcMain } from 'electron'
import { runtimeVariantChoices, type RuntimeReconfigureResult, type RuntimeState, type RuntimeVariant, type SidecarState } from '@shared/ipc'
import type { AppContext } from '@main/appContext'

const UNKNOWN_VARIANT = '지원하지 않는 실행 환경입니다.'

function isRuntimeVariant(value: unknown): value is RuntimeVariant {
  const choices: readonly unknown[] = runtimeVariantChoices(process.platform)
  return choices.includes(value)
}

export function registerEngineIpc({ window, closing, engine }: AppContext): void {
  ipcMain.handle('runtime:get', (event): RuntimeState => {
    window.assertRenderer(event)
    return engine.runtimeState()
  })
  ipcMain.handle('runtime:retry', async (event, variant?: unknown): Promise<void> => {
    window.assertRenderer(event)
    if (variant !== undefined && !isRuntimeVariant(variant)) throw new Error(UNKNOWN_VARIANT)
    if (!closing.quitStarted) await engine.retry(variant)
  })
  ipcMain.handle('runtime:cancel', async (event): Promise<void> => {
    window.assertRenderer(event)
    await engine.cancelSetup()
  })
  ipcMain.handle('runtime:rebuild', async (event): Promise<void> => {
    window.assertRenderer(event)
    await engine.rebuild()
  })
  ipcMain.handle('runtime:reconfigure', async (event, variant: unknown): Promise<RuntimeReconfigureResult> => {
    window.assertRenderer(event)
    if (!isRuntimeVariant(variant)) throw new Error(UNKNOWN_VARIANT)
    return engine.reconfigure(variant)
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
