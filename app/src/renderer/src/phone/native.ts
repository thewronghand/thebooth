import { Capacitor, registerPlugin, SystemBars, type PluginListenerHandle } from '@capacitor/core'

export interface SongRecord { id: string; title: string; artist: string | null; duration: number }
export interface StoredSong extends SongRecord { path: string }
export interface ReceivedFile { name: string; token?: string; path?: string; problem?: 'other' | 'large' }
export type DownloadProblem = 'unreachable' | 'expired' | 'interrupted' | 'damaged' | 'newer' | 'foreign' | 'large' | 'other'
export type LinkedTicket = { ticket: string; size: number; hosts: string[] } | { problem: DownloadProblem }
export interface SoundOutput { name: string }

interface SongsPlugin {
  pick(): Promise<{ files: ReceivedFile[] }>
  download(request: { ticket: string }): Promise<{ token?: string; path?: string; problem?: DownloadProblem | 'cancelled' }>
  cancelDownload(): Promise<void>
  list(): Promise<{ songs: StoredSong[] }>
  save(request: { token: string; song: SongRecord }): Promise<{ replaced: boolean }>
  discard(request: { token: string }): Promise<void>
  remove(request: { id: string }): Promise<void>
  addListener(event: 'opening', listener: () => void): Promise<PluginListenerHandle>
  addListener(event: 'downloading', listener: (progress: { received: number; total: number }) => void): Promise<PluginListenerHandle>
  addListener(event: 'linked', listener: (linked: LinkedTicket) => void): Promise<PluginListenerHandle>
  addListener(event: 'opened', listener: (opened: { files: ReceivedFile[] }) => void): Promise<PluginListenerHandle>
}
interface StagePlugin {
  enter(): Promise<void>
  leave(): Promise<void>
  claimSound(): Promise<{ granted: boolean }>
  getOutput(): Promise<SoundOutput>
  goHome(): Promise<void>
  addListener(event: 'interrupted' | 'back', listener: () => void): Promise<PluginListenerHandle>
  addListener(event: 'output', listener: (output: SoundOutput) => void): Promise<PluginListenerHandle>
}

export const songs = registerPlugin<SongsPlugin>('Songs')
export const stage = registerPlugin<StagePlugin>('Stage')

export function stopWith(signal: AbortSignal, listening: Promise<PluginListenerHandle>): void {
  signal.addEventListener('abort', () => { void listening.then((handle) => handle.remove()) })
}

export async function enterStage(): Promise<void> {
  await Promise.all([stage.enter(), SystemBars.hide({})])
}
export async function leaveStage(): Promise<void> {
  await Promise.all([stage.leave(), SystemBars.show({})])
}

export async function readFile(path: string): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(Capacitor.convertFileSrc(path))
  if (!response.ok) throw new Error('파일을 읽지 못했습니다.')
  return new Uint8Array(await response.arrayBuffer())
}
