import type { Api, JobSnapshot, Song } from '@/lib/api'
import { isTerminal } from '@/lib/jobEvents'

interface Kept { api: Api; job: JobSnapshot }

export class FinishedJobs {
  private main: Kept | null = null
  private proxy: Kept | null = null

  remember(api: Api, job: JobSnapshot | null | undefined): void {
    if (!job || !isTerminal(job.status)) return
    if (job.kind === 'proxy') this.proxy = { api, job }
    else this.main = { api, job }
  }

  restore(api: Api, song: Song): Song {
    this.remember(api, song.last_job)
    this.remember(api, song.last_proxy_job)
    const main = !song.last_job && this.main?.api !== api ? this.main : null
    const proxy = !song.last_proxy_job && this.proxy?.api !== api ? this.proxy : null
    if (!main && !proxy) return song
    return { ...song, ...(main ? { last_job: main.job } : {}), ...(proxy ? { last_proxy_job: proxy.job } : {}) }
  }
}
