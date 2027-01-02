import { showNotice } from '@/components/notice'
import type { OpenProjectOptions } from '@/lib/api'
import { droppedSourceNotice, FOLDER_SETUP_QUEUED, FOLDER_SETUP_QUEUED_WITH_SOURCE, FOLDER_SETUP_RESUME, MODEL_SETUP_QUEUED, MODEL_SETUP_RESUME } from './notices'

interface WaitingSource { path: string; soundOnly: boolean }
interface WaitingProject { path: string; options?: OpenProjectOptions }

export class WaitingFiles {
  private projects: WaitingProject[] = []
  private source: WaitingSource | null = null

  hasProject(path: string): boolean { return this.projects.some((item) => item.path === path) }
  addProject(path: string, options?: OpenProjectOptions): void { if (!this.hasProject(path)) this.projects.push({ path, options }) }
  nextProject(): WaitingProject | undefined { return this.projects.shift() }

  keepSource(path: string, soundOnly = false): void { this.source = { path, soundOnly } }
  takeSource(): WaitingSource | null {
    const { source } = this
    this.source = null
    return source
  }
  dropSource(): void {
    const source = this.takeSource()
    if (source) showNotice(droppedSourceNotice(source.path))
  }

  announceSetup(): void {
    if (this.projects.length > 0) showNotice(this.source === null ? FOLDER_SETUP_QUEUED : FOLDER_SETUP_QUEUED_WITH_SOURCE)
    else if (this.source !== null) showNotice(FOLDER_SETUP_RESUME)
  }
  announceModels(): void {
    if (this.projects.length > 0) showNotice(MODEL_SETUP_QUEUED)
    else if (this.source !== null) showNotice(MODEL_SETUP_RESUME)
  }
}
