export const PHONE_APP_MIME = 'application/vnd.android.package-archive'

export function phoneAppAssetName(version: string): string {
  return `thebooth-${version}-android.apk`
}

export type PhoneAppProblem = 'offline' | 'limited' | 'unavailable' | 'stalled' | 'missing' | 'mismatch' | 'disk' | 'write' | 'no-address' | 'listen' | 'expired'

export type PhoneAppState =
  | { status: 'fetching'; progress: number | null }
  | { status: 'waiting'; urls: string[]; last: 'none' | 'sent' | 'interrupted' }
  | { status: 'sending'; sent: number; total: number }
  | { status: 'done' }
  | { status: 'failed'; problem: PhoneAppProblem }
