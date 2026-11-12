import type { TheboothApi } from '@shared/ipc'

declare global {
  interface Window {
    thebooth: TheboothApi
  }
}
