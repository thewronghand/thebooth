import { createStackParser, createTransport, makeSession, type BaseTransportOptions, type Event } from '@sentry/core'
import { ServerRuntimeClient } from '@sentry/core/server'
import type { ErrorGpu, ErrorReport } from '@shared/errorReport'
import { systemName } from './systemInfo'

export const SENTRY_DSN = 'https://6715dd63ed92bd8e2324f62f6a4a1010@o4512653758693376.ingest.de.sentry.io/4512653769506896'

export interface SentryOptions {
  dsn: string
  version: string
  platform: string
  osVersion: string
  arch: string
  variant: () => string | null
  fetch: (url: string, init: RequestInit) => Promise<Response>
}

export interface SentrySender {
  sendReport: (report: ErrorReport, userId: string | null) => void
  sendLaunch: (userId: string) => void
}

function gpuContext({ name, memory_bytes: memory, driver }: ErrorGpu): Record<string, string | number> {
  return {
    ...(name ? { name } : {}),
    // 외부 제약: Sentry의 gpu.memory_size 단위는 MB다.
    ...(memory ? { memory_size: Math.round(memory / 2 ** 20) } : {}),
    ...(driver ? { driver_version: driver } : {})
  }
}

function sentryEvent(report: ErrorReport, userId: string | null, { platform, osVersion, arch, variant }: SentryOptions): Event {
  const runtime = variant()
  const code = report.code ?? report.gpu?.code?.toString() ?? null
  const value = [code, report.note].filter(Boolean).join(' · ')
  return {
    platform: report.source === 'engine' ? 'python' : 'javascript',
    level: report.level,
    // 외부 제약: Sentry 서버는 user.geo가 없으면 접속 IP로 국가·도시를 채워 저장한다.
    user: { geo: {}, ...(userId ? { id: userId } : {}) },
    tags: { source: report.source, arch, ...(code ? { code } : {}), ...(runtime ? { variant: runtime } : {}) },
    contexts: { os: { name: systemName(platform), version: osVersion }, ...(report.gpu ? { gpu: gpuContext(report.gpu) } : {}) },
    exception: {
      values: [{
        type: report.kind,
        value,
        ...(report.frames.length > 0 ? {
          stacktrace: { frames: report.frames.map((item) => ({ filename: item.file, function: item.call ?? '?', lineno: item.line ?? undefined, in_app: /^[\w.-]+$/.test(item.file) })).reverse() }
        } : {})
      }]
    }
  }
}

export function createSentrySender(options: SentryOptions): SentrySender {
  const release = `thebooth@${options.version}`
  const environment = 'production'
  const client = new ServerRuntimeClient({
    dsn: options.dsn,
    release,
    environment,
    integrations: [],
    stackParser: createStackParser(),
    sendClientReports: false,
    _metadata: { sdk: { name: 'sentry.javascript.core', settings: { infer_ip: 'never' } } },
    transport: (transport: BaseTransportOptions) => createTransport(transport, async (request) => {
      const response = await options.fetch(transport.url, { method: 'POST', body: request.body as RequestInit['body'], credentials: 'omit' })
      return {
        statusCode: response.status,
        headers: { 'x-sentry-rate-limits': response.headers.get('X-Sentry-Rate-Limits'), 'retry-after': response.headers.get('Retry-After') }
      }
    })
  })
  client.init()
  return {
    sendReport: (report, userId) => { client.captureEvent(sentryEvent(report, userId, options)) },
    sendLaunch: (userId) => { client.captureSession(makeSession({ did: userId, release, environment })) }
  }
}
