import type { JobSnapshot } from '@/lib/api'

export function snapshot(changes: Partial<JobSnapshot> = {}): JobSnapshot {
  return {
    id: 'job-1', kind: 'make', created_at: '2026-01-01T00:00:00Z', status: 'queued',
    stage: null, progress: null, message: null, result: null, error: null,
    cancel_requested: false, partial: null, ...changes
  }
}

export function screenText(html: string): string {
  return html.replace(/<(\w+)\b[^>]*\shidden=""[^>]*>.*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ')
}

export function tipOf(html: string, opening: RegExp): string | null {
  const id = html.match(opening)?.[0].match(/aria-describedby="([^"]+)"/)?.[1]
  return id ? html.match(new RegExp(`<span id="${id}" hidden="">([^<]*)</span>`))?.[1] ?? null : null
}
