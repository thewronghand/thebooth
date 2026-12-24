import { feedbackUrl } from '@shared/feedbackForm'
import { RecentErrors } from '@shared/recentErrors'
import { feedback } from './native'

export const phoneErrors = new RecentErrors()

export async function copyPhoneErrors(): Promise<void> {
  const { version, os } = await feedback.system()
  await navigator.clipboard.writeText(phoneErrors.copyText(`thebooth ${version} · ${os}`))
}

export async function openFeedback(withErrors: boolean): Promise<void> {
  const system = await feedback.system()
  await feedback.open({ url: feedbackUrl({ ...system, errors: withErrors ? phoneErrors.newestFirst() : [] }) })
}
