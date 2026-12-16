import { rendererOrigin } from './sidecarUtils'

export function sameOrigin(url: string, expected: string): boolean {
  try { return rendererOrigin(url) === rendererOrigin(expected) } catch { return false }
}

export function allowsPermission(permission: string, requestingUrl: string, rendererUrl: string | undefined, media: readonly (string | undefined)[] = []): boolean {
  if (rendererUrl === undefined || !sameOrigin(requestingUrl, rendererUrl)) return false
  return permission === 'fullscreen' || (permission === 'media' && media.length > 0 && media.every((type) => type === 'audio'))
}
