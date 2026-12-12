import { rendererOrigin } from './sidecarUtils'

export function sameOrigin(url: string, expected: string): boolean {
  try { return rendererOrigin(url) === rendererOrigin(expected) } catch { return false }
}

export function allowsPermission(permission: string, requestingUrl: string, rendererUrl: string | undefined): boolean {
  return permission === 'fullscreen' && rendererUrl !== undefined && sameOrigin(requestingUrl, rendererUrl)
}
