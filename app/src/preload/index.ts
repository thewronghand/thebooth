import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { ErrorSharing } from '@shared/errorReport'
import type { UsageSharing } from '@shared/usageSharing'
import type { ProjectCommand, RuntimeState, SidecarState, TheboothApi, UpdateState } from '@shared/ipc'
import type { PhoneAppState } from '@shared/phoneApp'
import type { PhoneSendState } from '@shared/phoneSend'

const api: TheboothApi = {
  platform: process.platform === 'darwin' || process.platform === 'win32' ? process.platform : 'other',
  getRuntime: () => ipcRenderer.invoke('runtime:get'),
  onRuntime(callback) {
    const listener = (_event: Electron.IpcRendererEvent, state: RuntimeState) => callback(state)
    ipcRenderer.on('runtime:state', listener)
    return () => ipcRenderer.removeListener('runtime:state', listener)
  },
  retryRuntime: (variant) => variant === undefined ? ipcRenderer.invoke('runtime:retry') : ipcRenderer.invoke('runtime:retry', variant),
  cancelRuntime: () => ipcRenderer.invoke('runtime:cancel'),
  rebuildRuntime: () => ipcRenderer.invoke('runtime:rebuild'),
  reconfigureRuntime: (variant) => ipcRenderer.invoke('runtime:reconfigure', variant),
  changeRuntimeDevice: (device) => ipcRenderer.invoke('runtime:device', device),
  getSidecar: () => ipcRenderer.invoke('sidecar:get'),
  onSidecar(callback) {
    const listener = (_event: Electron.IpcRendererEvent, state: SidecarState) => callback(state)
    ipcRenderer.on('sidecar:state', listener)
    return () => ipcRenderer.removeListener('sidecar:state', listener)
  },
  restartSidecar: () => ipcRenderer.invoke('sidecar:restart'),
  recoverSidecar: (baseUrl) => ipcRenderer.invoke('sidecar:recover', baseUrl),
  getUpdate: () => ipcRenderer.invoke('update:get'),
  onUpdate(callback) {
    const listener = (_event: Electron.IpcRendererEvent, state: UpdateState) => callback(state)
    ipcRenderer.on('update:state', listener)
    return () => ipcRenderer.removeListener('update:state', listener)
  },
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  dismissUpdate: () => ipcRenderer.invoke('update:dismiss'),
  openFile: (options) => ipcRenderer.invoke('file:open', options),
  openFolder: () => ipcRenderer.invoke('folder:open'),
  getSongBackground: (id) => ipcRenderer.invoke('song:background', id),
  trashSong: (id) => ipcRenderer.invoke('song:trash', id),
  showInFolder: (path) => ipcRenderer.invoke('file:show', path),
  showAlignmentLog: (path) => ipcRenderer.invoke('alignment-log:show', path),
  startPhoneSend: (path) => ipcRenderer.invoke('phone-send:start', path),
  stopPhoneSend: () => ipcRenderer.invoke('phone-send:stop'),
  startRecording: () => ipcRenderer.invoke('recording:start'),
  appendRecording: (id, part) => ipcRenderer.invoke('recording:append', id, part),
  discardRecording: (id) => ipcRenderer.invoke('recording:discard', id),
  onPhoneSend(callback) {
    const listener = (_event: Electron.IpcRendererEvent, state: PhoneSendState) => callback(state)
    ipcRenderer.on('phone-send:state', listener)
    return () => ipcRenderer.removeListener('phone-send:state', listener)
  },
  startPhoneApp: () => ipcRenderer.invoke('phone-app:start'),
  stopPhoneApp: () => ipcRenderer.invoke('phone-app:stop'),
  onPhoneApp(callback) {
    const listener = (_event: Electron.IpcRendererEvent, state: PhoneAppState) => callback(state)
    ipcRenderer.on('phone-app:state', listener)
    return () => ipcRenderer.removeListener('phone-app:state', listener)
  },
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  reportError: (report) => ipcRenderer.invoke('errors:report', report),
  copyErrorInfo: () => ipcRenderer.invoke('errors:copy'),
  openFeedback: (withErrors) => ipcRenderer.invoke('feedback:open', withErrors),
  getErrorSharing: () => ipcRenderer.invoke('errors:get-sharing'),
  setErrorSharing: (on) => ipcRenderer.invoke('errors:set-sharing', on),
  onErrorSharing(callback) {
    const listener = (_event: Electron.IpcRendererEvent, state: ErrorSharing) => callback(state)
    ipcRenderer.on('errors:sharing', listener)
    return () => ipcRenderer.removeListener('errors:sharing', listener)
  },
  getUsageSharing: () => ipcRenderer.invoke('usage:get-sharing'),
  setUsageSharing: (on) => ipcRenderer.invoke('usage:set-sharing', on),
  onUsageSharing(callback) {
    const listener = (_event: Electron.IpcRendererEvent, state: UsageSharing) => callback(state)
    ipcRenderer.on('usage:sharing', listener)
    return () => ipcRenderer.removeListener('usage:sharing', listener)
  },
  screenLost: () => ipcRenderer.invoke('window:screen-lost'),
  reloadWindow: () => ipcRenderer.invoke('window:reload'),
  pathForFile: (file) => webUtils.getPathForFile(file),
  openProjectDialog: () => ipcRenderer.invoke('project:open-dialog'),
  saveProjectDialog: (options) => ipcRenderer.invoke('project:save-dialog', options),
  defaultProjectFolder: () => ipcRenderer.invoke('project:default-folder'),
  prepareProjectFolder: (path) => ipcRenderer.invoke('project:prepare-folder', path),
  getFolderSettings: () => ipcRenderer.invoke('folders:get'),
  setFolderSettings: (patch) => ipcRenderer.invoke('folders:set', patch),
  probeFolder: (path, options) => ipcRenderer.invoke('folder:probe', path, options),
  setMigrating: (running) => ipcRenderer.invoke('app:migrating', running),
  setProjectWindow: (state) => ipcRenderer.invoke('project:window', state),
  addRecentProject: (path) => ipcRenderer.invoke('project:add-recent', path),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  proceedClose: () => ipcRenderer.invoke('project:close-proceed'),
  cancelClose: () => ipcRenderer.invoke('project:close-cancel'),
  onProjectCommand(callback) {
    const listener = (_event: Electron.IpcRendererEvent, command: ProjectCommand) => callback(command)
    ipcRenderer.on('project:command', listener)
    return () => ipcRenderer.removeListener('project:command', listener)
  },
  projectReady: () => ipcRenderer.invoke('project:ready'),
  setAppIcon: (theme) => ipcRenderer.invoke('app:icon', theme),
  setWindowColors: (colors) => ipcRenderer.invoke('window:colors', colors),
  openAppMenu: () => ipcRenderer.invoke('window:menu'),
  onFullScreen(callback) {
    const listener = (_event: Electron.IpcRendererEvent, on: boolean) => callback(on)
    ipcRenderer.on('window:full-screen', listener)
    return () => ipcRenderer.removeListener('window:full-screen', listener)
  },
  onWindowTitle(callback) {
    const listener = (_event: Electron.IpcRendererEvent, title: string) => callback(title)
    ipcRenderer.on('window:title', listener)
    return () => ipcRenderer.removeListener('window:title', listener)
  },
  setWindowLayout: (layout) => ipcRenderer.invoke('window:layout', layout),
  fitWindow: (layout, contentHeight) => ipcRenderer.invoke('window:fit', layout, contentHeight)
}

contextBridge.exposeInMainWorld('thebooth', api)
