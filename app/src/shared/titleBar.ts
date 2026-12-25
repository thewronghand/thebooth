export interface WindowColors {
  surface: string
  text: string
}

const HEX_COLOR = /^#[0-9a-f]{6}$/

export function isWindowColors(value: unknown): value is WindowColors {
  if (typeof value !== 'object' || value === null) return false
  return 'surface' in value && typeof value.surface === 'string' && HEX_COLOR.test(value.surface) &&
    'text' in value && typeof value.text === 'string' && HEX_COLOR.test(value.text)
}
