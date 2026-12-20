const RELEASES_API = 'https://api.github.com/repos/thewronghand/thebooth/releases'
export const RELEASE_API = `${RELEASES_API}/latest`
const DOWNLOAD_ROOT = 'https://github.com/thewronghand/thebooth/releases/download/'

export interface UpdateRelease {
  version: string
  name: string
  url: string
  size: number
  sha256: string
}

type VersionParts = [number, number, number]

function versionParts(value: string): VersionParts | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(value)
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

export function isNewerVersion(candidate: string, current: string): boolean {
  const [next, now] = [versionParts(candidate), versionParts(current)]
  if (!next || !now) return false
  const index = next.findIndex((part, position) => part !== now[position])
  return index !== -1 && next[index] > now[index]
}

export function updateAssetName(version: string, platform: string, arch: string): string | null {
  if (platform === 'darwin' && arch === 'arm64') return `thebooth-${version}-mac-arm64.dmg`
  if (platform === 'win32' && arch === 'x64') return `thebooth-${version}-win-x64.exe`
  return null
}

export function releaseTagApi(version: string): string {
  return `${RELEASES_API}/tags/v${version}`
}

export class MissingAsset extends Error {}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : null
}

export function parseRelease(value: unknown, platform: string, arch: string): UpdateRelease {
  return parseReleaseAsset(value, (version) => updateAssetName(version, platform, arch))
}

export function parseReleaseAsset(value: unknown, assetName: (version: string) => string | null): UpdateRelease {
  const release = record(value)
  const tag = release?.tag_name
  if (!release || typeof tag !== 'string' || !versionParts(tag)) throw new Error('릴리스 버전을 읽지 못했습니다.')
  const version = tag.replace(/^v/, '')
  const name = assetName(version)
  const assets: unknown[] = Array.isArray(release.assets) ? release.assets : []
  const asset = assets.map(record).find((item) => item !== null && item.name === name)
  if (!name || !asset) throw new MissingAsset('받을 파일이 릴리스에 없습니다.')
  const { browser_download_url: url, digest, size } = asset
  const sha256 = typeof digest === 'string' ? /^sha256:([0-9a-f]{64})$/.exec(digest)?.[1] : undefined
  if (!sha256) throw new Error('설치 파일의 sha256이 릴리스에 없습니다.')
  if (url !== `${DOWNLOAD_ROOT}${tag}/${name}`) throw new Error('설치 파일 주소가 올바르지 않습니다.')
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0) throw new Error('설치 파일 크기가 올바르지 않습니다.')
  return { version, name, url, size, sha256 }
}
