export function systemVersion(): string {
  return process.getSystemVersion()
}

export function systemName(platform: string): string {
  return platform === 'darwin' ? 'macOS' : platform === 'win32' ? 'Windows' : platform
}
