import { realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, net, protocol, session, systemPreferences } from 'electron'
import type { AppWindow } from './appWindow'
import { allowsPermission } from './permissions'
import { isWithinRendererRoot, rendererFilePath } from './rendererProtocol'

export function serveRendererFiles(): void {
  const rendererRoot = join(app.getAppPath(), 'out/renderer')
  protocol.handle('app', async (request) => {
    const path = rendererFilePath(request.url, rendererRoot)
    if (!path || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 404 })
    try {
      const [root, file, info] = await Promise.all([realpath(rendererRoot), realpath(path), stat(path)])
      if (!info.isFile() || !isWithinRendererRoot(root, file)) return new Response(null, { status: 404 })
      return await net.fetch(pathToFileURL(file).toString(), { method: request.method })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
}

export function limitPermissions(window: AppWindow): void {
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
    const allowed = allowsPermission(permission, details.requestingUrl, window.rendererUrl, 'mediaTypes' in details ? details.mediaTypes : undefined)
    if (!allowed || permission !== 'media' || process.platform !== 'darwin') { callback(allowed); return }
    void systemPreferences.askForMediaAccess('microphone').then(callback, () => callback(false))
  })
  session.defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin, details) => allowsPermission(permission, requestingOrigin, window.rendererUrl, [details.mediaType]))
}
