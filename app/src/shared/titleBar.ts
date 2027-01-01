export interface WindowColors {
  surface: string
  titleBar: string
  titleBarText: string
}

const HEX_COLOR = /^#[0-9a-f]{6}$/
const isHexColor = (value: unknown): boolean => typeof value === 'string' && HEX_COLOR.test(value)

export function isWindowColors(value: unknown): value is WindowColors {
  return typeof value === 'object' && value !== null &&
    'surface' in value && isHexColor(value.surface) &&
    'titleBar' in value && isHexColor(value.titleBar) &&
    'titleBarText' in value && isHexColor(value.titleBarText)
}
