import { isAbsolute, relative, resolve, sep } from 'node:path'

export const PACKAGED_RENDERER_URL = 'app://thebooth/index.html'

// URL 파서의 점 경로 정규화 전에 입력을 검사한다. 파일 존재 여부는 호출자가 확인한다.
export function rendererFilePath(requestUrl: string, rendererRoot: string): string | null {
  const match = /^app:\/\/thebooth(\/[^?#]*)?(?:[?#].*)?$/i.exec(requestUrl)
  if (!match) return null
  let pathname: string
  try {
    pathname = decodeURIComponent(match[1] ?? '/')
  } catch {
    return null
  }
  if (!pathname.startsWith('/') || pathname.startsWith('//') || /[\\\0]/.test(pathname)) return null
  const parts = pathname.slice(1).split('/')
  if (parts.some((part) => part === '.' || part === '..' || part.includes(':'))) return null
  const target = resolve(rendererRoot, ...parts)
  const remainder = relative(rendererRoot, target)
  if (!remainder || remainder === '..' || remainder.startsWith(`..${sep}`) || isAbsolute(remainder)) return null
  return target
}

export function isWithinRendererRoot(rendererRoot: string, file: string): boolean {
  const remainder = relative(rendererRoot, file)
  return !!remainder && remainder !== '..' && !remainder.startsWith(`..${sep}`) && !isAbsolute(remainder)
}
