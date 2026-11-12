export interface Health {
  ok: boolean
  version: string
}

export interface Model {
  id: string
  arch: string
  purpose: string
  description: string
  license: string
  size: number
  installed: boolean
  supported: boolean
}

export interface MakeRequest {
  input_path: string
  output_path: string
  key?: number
  gender?: 'm2f' | 'f2m' | null
  vocals_output?: string | null
  mr_method?: 'stems' | 'subtract'
  model_id?: string
  guide?: boolean
  guide_level_db?: number
  pitch_extractor?: 'fcpe' | 'rmvpe'
  lyrics?: string | null
  lyrics_extra?: string | null
  lyrics_lang?: string
  video_output?: string | null
}

export interface MakeResult {
  output: string
  vocals_output: string | null
  cache_hit: boolean
  device: string | null
  guide: boolean
  note_count: number
  note_cache_hit: boolean
  video_output: string | null
  ass_output: string | null
  alignment_cache_hit: boolean
  ass_backup: string | null
  subtitle_overflow_count: number
}

export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
export type JobStage = 'load' | 'separate' | 'pitch' | 'align' | 'render' | 'write' | 'download'
export type PartialOutputs = Partial<Record<'output' | 'vocals_output' | 'video_output' | 'ass_output' | 'ass_backup', string>>

export interface JobSnapshot {
  id: string
  kind: 'make' | 'pull'
  created_at: string
  status: JobStatus
  stage: JobStage | null
  progress: number | null
  message: string | null
  result: MakeResult | string | null
  error: string | null
  cancel_requested: boolean
  partial: PartialOutputs | null
}

export class ApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message)
    this.name = 'ApiError'
  }
}

export class NetworkError extends Error {
  constructor(cause: unknown) {
    super('처리 엔진에 연결할 수 없습니다.', { cause })
    this.name = 'NetworkError'
  }
}

export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError || error instanceof NetworkError ? error.message : fallback
}

interface ApiOptions {
  baseUrl: string
  token: string
}

export function createApi({ baseUrl, token }: ApiOptions) {
  async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
    let response: Response
    try {
      response = await fetch(new URL(path, baseUrl), {
        ...options,
        headers: { ...options.headers, Authorization: `Bearer ${token}` }
      })
    } catch (error) {
      throw new NetworkError(error)
    }
    if (!response.ok) {
      let message = '요청을 처리하지 못했습니다.'
      try {
        const body: unknown = await response.json()
        if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') message = body.error
      } catch {
        // 형식이 다른 오류 응답은 기본 안내로 표시한다.
      }
      throw new ApiError(response.status, message)
    }
    return await response.json() as T
  }

  return {
    health: () => request<Health>('/health'),
    listModels: () => request<Model[]>('/models'),
    pullModel: (id: string) => request<{ job_id: string }>(`/models/${encodeURIComponent(id)}/pull`, { method: 'POST' }),
    makeJob: (body: MakeRequest) => request<{ job_id: string }>('/jobs/make', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    }),
    getJob: (id: string) => request<JobSnapshot>(`/jobs/${encodeURIComponent(id)}`),
    cancelJob: (id: string) => request<{ ok: boolean }>(`/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
    eventsUrl(id: string) {
      const url = new URL(`/jobs/${encodeURIComponent(id)}/events`, baseUrl)
      url.searchParams.set('token', token)
      return url.toString()
    }
  }
}

export type Api = ReturnType<typeof createApi>
