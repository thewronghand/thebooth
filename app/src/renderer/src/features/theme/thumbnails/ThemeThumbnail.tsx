import { useId } from 'react'
import type { Look, Theme } from '@/features/theme/theme'
import { akiraThumbnail } from './akiraThumbnail'
import { defaultThumbnail } from './defaultThumbnail'
import { ditherThumbnail } from './ditherThumbnail'
import { SIZE, type Thumbnail } from './dots'
import { jellyThumbnail } from './jellyThumbnail'
import { risoThumbnail } from './risoThumbnail'
import { rpgThumbnail } from './rpgThumbnail'
import { synthThumbnail } from './synthThumbnail'
import { terminalThumbnail } from './terminalThumbnail'

const THUMBNAILS: Readonly<Record<Theme, Thumbnail>> = {
  default: defaultThumbnail, terminal: terminalThumbnail, rpg: rpgThumbnail, synth: synthThumbnail,
  dither: ditherThumbnail, akira: akiraThumbnail, jelly: jellyThumbnail, riso: risoThumbnail
}

export function ThemeThumbnail({ theme, mode, className }: Look & { className: string }) {
  const id = useId()
  return <svg aria-hidden="true" viewBox={`0 0 ${SIZE} ${SIZE}`} className={`isolate ${className}`}>{THUMBNAILS[theme](mode, id)}</svg>
}
