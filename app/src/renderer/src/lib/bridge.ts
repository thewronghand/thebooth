import type { TheboothApi } from '@shared/ipc'

export const bridge = (): TheboothApi => window.thebooth
