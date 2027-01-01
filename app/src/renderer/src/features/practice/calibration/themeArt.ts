import type { Theme } from '@/features/theme/theme'
import { AKIRA_ART } from './akiraArt'
import { DEFAULT_ART } from './defaultArt'
import { DITHER_ART } from './ditherArt'
import { JELLY_ART } from './jellyArt'
import { RISO_ART } from './risoArt'
import { RPG_ART } from './rpgArt'
import type { DotArt } from './shapes'
import type { SmoothArt } from './smoothStyle'
import { SYNTH_ART } from './synthArt'
import { TERMINAL_ART } from './terminalArt'

type Art = { dots: DotArt<string>; smooth?: undefined } | { smooth: SmoothArt; dots?: undefined }

export const THEME_ART: Readonly<Record<Theme, Art>> = {
  default: { smooth: DEFAULT_ART },
  terminal: { dots: TERMINAL_ART },
  rpg: { dots: RPG_ART },
  synth: { smooth: SYNTH_ART },
  dither: { dots: DITHER_ART },
  akira: { smooth: AKIRA_ART },
  jelly: { smooth: JELLY_ART },
  riso: { smooth: RISO_ART }
}
