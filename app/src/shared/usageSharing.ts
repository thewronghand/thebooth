export interface UsageSharing {
  available: boolean
  consent: 'on' | 'off' | null
}

export const NO_USAGE_SHARING: UsageSharing = { available: false, consent: null }
