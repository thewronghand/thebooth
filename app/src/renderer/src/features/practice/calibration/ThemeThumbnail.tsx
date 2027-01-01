import type { Look } from '@/features/theme/theme'
import { DotThumbnail } from './DotCalibrationArt'
import { SmoothThumbnail } from './SmoothCalibrationArt'
import { THEME_ART } from './themeArt'

export function ThemeThumbnail({ theme, mode, className }: Look & { className: string }) {
  const { dots, smooth } = THEME_ART[theme]
  return dots ? <DotThumbnail art={dots} mode={mode} className={className} /> : <SmoothThumbnail art={smooth} mode={mode} className={className} />
}
