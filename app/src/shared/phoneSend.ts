export const PRACTICE_FILE_EXTENSION = '.boothplay'
export const PHONE_FILE_MAX_BYTES = 1024 ** 3

const TICKET_NAME = 'theboothsend'
const TICKET_VERSION = 1

export interface PhoneTicket {
  size: number
  sha256: string
  token: string
  hosts: readonly string[]
}

export type PhoneSendProblem = 'expired' | 'no-address' | 'listen' | 'file' | 'large'

export type PhoneSendState =
  | { status: 'preparing' }
  | { status: 'waiting'; ticket: string; interrupted: boolean }
  | { status: 'sending'; sent: number; total: number }
  | { status: 'done' }
  | { status: 'failed'; problem: PhoneSendProblem }

export function writePhoneTicket({ size, sha256, token, hosts }: PhoneTicket): string {
  return [TICKET_NAME, TICKET_VERSION, size, sha256, token, ...hosts].join('/')
}

export function isPhoneTicket(text: string): boolean {
  return text.startsWith(`${TICKET_NAME}/`)
}
