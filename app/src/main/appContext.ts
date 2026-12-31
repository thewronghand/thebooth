import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { app, nativeImage, net } from 'electron'
import { errorReport } from '@shared/errorReport'
import { reportFailure, sendFailuresTo } from '@shared/reportFailure'
import { AppIcon } from './appIcon'
import { AppWindow } from './appWindow'
import { CloseFlow } from './closeFlow'
import { cacheRoot, errorLogPath } from './dataPaths'
import { Engine } from './engine'
import { ErrorDialogs } from './errorDialogs'
import { ErrorReporter } from './errorReporter'
import { PhoneAppShare } from './phoneAppShare'
import { PhoneSender } from './phoneSender'
import { physicalPrivateAddresses, privateAddresses } from './privateAddresses'
import { watchProcess } from './processErrors'
import { OpenRequestQueue } from './projectFile'
import { ProjectFolders } from './projectFolders'
import { RecordingStore } from './recordings'
import { createSentrySender, SENTRY_DSN, type SentrySender } from './sentry'
import { systemName, systemVersion } from './systemInfo'
import type { Updater } from './updater'
import { UsageStats } from './usageStats'

export interface AppContext {
  readonly window: AppWindow
  readonly closing: CloseFlow
  readonly engine: Engine
  readonly errors: ErrorReporter
  readonly usage: UsageStats
  readonly errorDialogs: ErrorDialogs
  readonly appIcon: AppIcon
  readonly phoneSender: PhoneSender
  readonly phoneAppShare: PhoneAppShare
  readonly openRequests: OpenRequestQueue
  readonly folders: ProjectFolders
  readonly recordings: RecordingStore
  readonly hasInstanceLock: boolean
  updater: Updater | undefined
}

function createSender(engine: Engine): SentrySender | null {
  const dsn = process.env.THEBOOTH_SENTRY_DSN ?? (app.isPackaged ? SENTRY_DSN : '')
  return dsn ? createSentrySender({
    dsn, version: app.getVersion(), platform: process.platform, osVersion: systemVersion(), arch: process.arch,
    variant: () => engine.variant(), fetch: (url, init) => net.fetch(url, init)
  }) : null
}

function createErrorReporter(window: AppWindow, engine: Engine, usage: UsageStats, sender: SentrySender | null): ErrorReporter {
  return new ErrorReporter({
    logPath: errorLogPath(process.platform, process.env, app.getPath('home')),
    settingsPath: join(app.getPath('userData'), 'error-sharing.json'),
    system: () => [`thebooth ${app.getVersion()}`, `${systemName(process.platform)} ${systemVersion()}`, process.arch, engine.variant()].filter(Boolean).join(' · '),
    send: sender && ((report) => { void usage.userId().then((userId) => sender.sendReport(report, userId)) }),
    onSharing: (state) => window.send('errors:sharing', state)
  })
}

export function createAppContext(): AppContext {
  const window = new AppWindow()
  const closing = new CloseFlow(window, () => context.updater?.cancelInstall())
  const quitting = () => closing.quitStarted
  const engine = new Engine({ window, quitting, record: (report) => errors.record(report) })
  const sender = createSender(engine)
  const usage = new UsageStats({
    settingsPath: join(app.getPath('userData'), 'usage-sharing.json'),
    sendLaunch: sender && sender.sendLaunch,
    onSharing: (state) => window.send('usage:sharing', state)
  })
  const errors = createErrorReporter(window, engine, usage, sender)
  const errorDialogs = new ErrorDialogs({ errors, variant: () => engine.variant(), quitting })
  sendFailuresTo((label, error) => errors.record(errorReport('main', 'warning', error, label)))
  watchProcess((report) => errors.record(report), () => { void errorDialogs.showMainError() })
  const cache = cacheRoot(process.platform, process.env, app.getPath('home'))
  const context: AppContext = {
    window, closing, engine, errors, usage, errorDialogs,
    appIcon: new AppIcon({
      platform: process.platform,
      packaged: app.isPackaged,
      images: nativeImage,
      dock: () => app.dock,
      window: () => window.live()
    }),
    phoneSender: new PhoneSender({
      addresses: () => privateAddresses(networkInterfaces()),
      onState: (state) => window.send('phone-send:state', state)
    }),
    phoneAppShare: new PhoneAppShare({
      version: app.getVersion(),
      folder: join(cache, 'phone-app'),
      fetch: (url, init) => net.fetch(url, init),
      addresses: () => physicalPrivateAddresses(networkInterfaces()),
      onState: (state) => window.send('phone-app:state', state)
    }),
    openRequests: new OpenRequestQueue(),
    folders: new ProjectFolders(),
    recordings: new RecordingStore(cache),
    hasInstanceLock: app.requestSingleInstanceLock(),
    updater: undefined
  }
  return context
}

export function stopPhoneTransfers({ phoneSender, phoneAppShare }: AppContext): void {
  phoneSender.stop()
  phoneAppShare.stop()
}

export async function clearRecordings({ hasInstanceLock, recordings }: AppContext): Promise<void> {
  if (hasInstanceLock) await recordings.clear().catch((error: unknown) => reportFailure('[recording] 임시 녹음을 지우지 못했습니다.', error))
}

export function resetForRenderer(context: AppContext): void {
  context.openRequests.reset()
  context.closing.reset()
  stopPhoneTransfers(context)
  void clearRecordings(context)
}
