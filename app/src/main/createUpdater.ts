import { join } from 'node:path'
import { app, net } from 'electron'
import type { AppContext } from './appContext'
import { cacheRoot } from './dataPaths'
import { activeJobsRefusal } from './sidecarJobs'
import { MacInstaller, WindowsInstaller } from './updateInstaller'
import { Updater } from './updater'
import { updateAssetName } from './updateRelease'

export function createUpdater({ engine, window }: AppContext): Updater | undefined {
  const version = app.getVersion()
  if (!app.isPackaged || !updateAssetName(version, process.platform, process.arch)) return undefined
  const folder = join(cacheRoot(process.platform, process.env, app.getPath('home')), 'updates')
  return new Updater({
    platform: process.platform, arch: process.arch, version, folder,
    installer: process.platform === 'darwin' ? new MacInstaller(process.execPath, folder) : new WindowsInstaller(),
    fetch: (url, init) => net.fetch(url, init),
    refusal: () => activeJobsRefusal(engine.sidecarState()),
    quit: () => app.quit(),
    onState: (state) => window.send('update:state', state)
  })
}
