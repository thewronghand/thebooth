import { useSyncExternalStore } from 'react'
import { currentLook, subscribeLook } from '@/features/theme/theme'
import { DotCalibrationArt } from './calibration/DotCalibrationArt'
import { SmoothCalibrationArt } from './calibration/SmoothCalibrationArt'
import { THEME_ART } from './calibration/themeArt'

export type CalibrationScene = 'ready' | 'playing' | 'done'
export interface CalibrationArtProps { scene: CalibrationScene; beep: number; phone: boolean }

const FRAME = 'mx-auto block w-full max-w-90 [@media(max-height:560px)]:w-1/2 [@media(max-height:560px)]:shrink-0'

export function CalibrationArt(props: CalibrationArtProps) {
  const { theme, mode } = useSyncExternalStore(subscribeLook, currentLook, currentLook)
  const { dots, smooth } = THEME_ART[theme]
  return dots ? <DotCalibrationArt art={dots} mode={mode} className={FRAME} {...props} /> : <SmoothCalibrationArt art={smooth} mode={mode} className={FRAME} {...props} />
}
