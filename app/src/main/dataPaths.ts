import { posix, win32 } from 'node:path'

export function dataRoot(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string {
  if (platform === 'darwin') {
    const xdg = env.XDG_DATA_HOME
    const userHome = env.HOME && posix.isAbsolute(env.HOME) ? env.HOME : home
    const base = xdg && posix.isAbsolute(xdg) ? xdg : posix.join(userHome, 'Library', 'Application Support')
    return posix.join(base, 'thebooth')
  }
  if (platform === 'win32') {
    const override = env.WIN_PD_OVERRIDE_LOCAL_APPDATA?.trim()
    const fullyQualified = (path: string | undefined): path is string =>
      !!path && /^(?:[a-zA-Z]:\\|\\\\[^\\]+\\[^\\]+)/.test(path.replaceAll('/', '\\'))
    const base = fullyQualified(override) ? override
      : fullyQualified(env.LOCALAPPDATA) ? env.LOCALAPPDATA
        : win32.join(home, 'AppData', 'Local')
    return win32.join(base, 'thebooth')
  }
  throw new Error('지원하지 않는 운영체제입니다.')
}

export function cacheRoot(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string {
  if (platform === 'darwin') {
    const userHome = env.HOME && posix.isAbsolute(env.HOME) ? env.HOME : home
    const base = env.XDG_CACHE_HOME && posix.isAbsolute(env.XDG_CACHE_HOME)
      ? env.XDG_CACHE_HOME : posix.join(userHome, 'Library', 'Caches')
    return posix.join(base, 'thebooth')
  }
  if (platform === 'win32') return win32.join(dataRoot(platform, env, home), 'Cache')
  throw new Error('지원하지 않는 운영체제입니다.')
}

export function platformdirsEnv(platform: NodeJS.Platform, root: string): NodeJS.ProcessEnv {
  return platform === 'win32' ? { WIN_PD_OVERRIDE_LOCAL_APPDATA: win32.dirname(root) } : {}
}

export function electronDataPath(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string {
  const path = platform === 'win32' ? win32 : posix
  return path.join(dataRoot(platform, env, home), 'electron')
}

export function deletedSongPath(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string, id: unknown): string {
  if (typeof id !== 'string' || !/^[0-9]{8}-[0-9a-f]{6}$/.test(id)) throw new Error('곡 id가 올바르지 않습니다.')
  const path = platform === 'win32' ? win32 : posix
  return path.join(dataRoot(platform, env, home), 'songs', '.deleted', id)
}

export function alignmentLogDir(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string {
  if (platform === 'darwin') {
    if (env.XDG_DATA_HOME && posix.isAbsolute(env.XDG_DATA_HOME)) return posix.join(dataRoot(platform, env, home), 'Logs', 'align')
    const userHome = env.HOME && posix.isAbsolute(env.HOME) ? env.HOME : home
    return posix.join(userHome, 'Library', 'Logs', 'thebooth', 'align')
  }
  if (platform === 'win32') return win32.join(dataRoot(platform, env, home), 'Logs', 'align')
  throw new Error('지원하지 않는 운영체제입니다.')
}

export function alignmentLogPath(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string, input: unknown): string {
  if (typeof input !== 'string') throw new Error('정렬 기록 경로가 올바르지 않습니다.')
  const path = platform === 'win32' ? win32 : posix
  const folder = alignmentLogDir(platform, env, home)
  const name = path.basename(input)
  if (!path.isAbsolute(input) || path.resolve(path.dirname(input)) !== path.resolve(folder) || !/^align-\d{8}-\d{6}-(?:cli|\d{8}-[0-9a-f]{6})(?:-\d+)?\.log$/.test(name)) throw new Error('정렬 기록 경로가 올바르지 않습니다.')
  return path.join(folder, name)
}

export function writeFailureLogPath(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string {
  const path = platform === 'win32' ? win32 : posix
  return path.join(path.dirname(alignmentLogDir(platform, env, home)), 'write-failures.log')
}

export function errorLogPath(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string {
  const path = platform === 'win32' ? win32 : posix
  return path.join(path.dirname(alignmentLogDir(platform, env, home)), 'errors.log')
}
