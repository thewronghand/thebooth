import { randomUUID } from 'node:crypto'
import type { UsageSharing } from '@shared/usageSharing'
import { readJsonObject, writeJson } from './jsonFile'

const USER_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

interface UsageStatsOptions {
  settingsPath: string
  sendLaunch: ((userId: string) => void) | null
  onSharing: (sharing: UsageSharing) => void
}

interface Answer { consent: UsageSharing['consent']; userId: string | null }

async function readAnswer(path: string): Promise<Answer> {
  const saved = await readJsonObject(path)
  if (saved?.consent === 'on' && typeof saved.user_id === 'string' && USER_ID.test(saved.user_id)) return { consent: 'on', userId: saved.user_id }
  return { consent: saved?.consent === 'off' ? 'off' : null, userId: null }
}

export class UsageStats {
  private answer: Answer = { consent: null, userId: null }
  private launchSent = false
  private work: Promise<void>

  constructor(private readonly options: UsageStatsOptions) {
    this.work = readAnswer(options.settingsPath).then((answer) => { this.answer = answer })
  }

  async countLaunch(): Promise<void> {
    await this.work
    const { userId } = this.answer
    if (!userId || !this.options.sendLaunch || this.launchSent) return
    this.launchSent = true
    this.options.sendLaunch(userId)
  }

  async sharing(): Promise<UsageSharing> {
    await this.work
    return this.current()
  }

  async userId(): Promise<string | null> {
    await this.work
    return this.answer.userId
  }

  async setConsent(on: boolean): Promise<UsageSharing> {
    const saving = this.work.then(async () => {
      if (on && this.answer.consent === 'on') return
      const answer: Answer = on ? { consent: 'on', userId: randomUUID() } : { consent: 'off', userId: null }
      await writeJson(this.options.settingsPath, answer.userId ? { consent: 'on', user_id: answer.userId } : { consent: 'off' })
      this.answer = answer
      this.options.onSharing(this.current())
    })
    this.work = saving.catch(() => undefined)
    await saving
    await this.countLaunch()
    return this.current()
  }

  private current(): UsageSharing {
    return { available: this.options.sendLaunch !== null, consent: this.answer.consent }
  }
}
