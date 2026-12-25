import { showNotice } from '@/components/notice'
import { droppedSourceNotice, FOLDER_SETUP_QUEUED, FOLDER_SETUP_QUEUED_WITH_SOURCE, FOLDER_SETUP_RESUME } from './notices'

export class WaitingFiles {
  private projects: string[] = []
  private source: string | null = null

  hasProject(path: string): boolean { return this.projects.includes(path) }
  addProject(path: string): void { if (!this.hasProject(path)) this.projects.push(path) }
  nextProject(): string | undefined { return this.projects.shift() }

  keepSource(path: string): void { this.source = path }
  takeSource(): string | null {
    const { source } = this
    this.source = null
    return source
  }
  dropSource(): void {
    const source = this.takeSource()
    if (source) showNotice(droppedSourceNotice(source))
  }

  announceSetup(): void {
    if (this.projects.length > 0) showNotice(this.source === null ? FOLDER_SETUP_QUEUED : FOLDER_SETUP_QUEUED_WITH_SOURCE)
    else if (this.source !== null) showNotice(FOLDER_SETUP_RESUME)
  }
}
