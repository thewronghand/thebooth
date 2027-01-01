import { allOf, around, bayer, box, DotGrid, disc, edgeOf } from './dotGrid'
import { BADGE_X, BADGE_Y, budShapes, CHECK, MIC, MIC_TOP, MIC_X, PHONE, type DotArt } from './shapes'

type Tone = 'paper' | 'haze' | 'line' | 'deep' | 'mid' | 'pale' | 'bud' | 'live' | 'lamp' | 'loud' | 'quiet' | 'arrow'

const SUN = disc(45, 28, 25)

const across = (x: number, y: number, left: number, width: number, near: Tone, far: Tone): Tone => bayer(x, y, (x - left) / width) ? far : near

function body(x: number, y: number): Tone {
  const depth = (x - MIC_X + 8) / 17
  if (y < MIC_TOP + 17) return bayer(x, y, 0.15 + depth * 0.7) ? 'mid' : 'pale'
  return bayer(x, y, 0.1 + depth) ? 'deep' : 'mid'
}

export const DITHER_ART: DotArt<Tone> = {
  colors: {
    light: { paper: '#f1edf8', haze: '#d6c9ec', line: '#311f4a', deep: '#5a4480', mid: '#9a84c6', pale: '#e4dcf2', bud: '#ffffff', live: '#16877a', lamp: '#311f4a', loud: '#5a4480', quiet: '#b3a3d3', arrow: '#5a4480' },
    dark: { paper: '#221f27', haze: '#4a3d63', line: '#0f0d12', deep: '#6b5298', mid: '#a58fd0', pale: '#dccff2', bud: '#ffffff', live: '#6fd0c0', lamp: '#221f27', loud: '#dccff2', quiet: '#7a68a3', arrow: '#cfc2ea' }
  },
  paper: 'paper',
  arrow: 'arrow',
  wave: { quiet: 'quiet', loud: 'loud' },
  backdrop: () => new DotGrid<Tone>()
    .fill((x, y) => bayer(x, y, (y - 34) / 30), 'haze')
    .fill((x, y) => SUN(x, y) && bayer(x, y, 0.75 - (y - 3) / 60), 'haze'),
  mic: (live) => new DotGrid<Tone>()
    .fill(around(MIC.all), 'line')
    .fill(MIC.stand, (x, y) => across(x, y, MIC_X - 12, 25, 'mid', 'line'))
    .fill(around(MIC.head), 'line')
    .fill(MIC.head, body)
    .fill(allOf(MIC.head, (_, y) => y === MIC_TOP + 17 || y === MIC_TOP + 19), 'line')
    .fill(MIC.lamp, 'line')
    .fill(box(MIC_X - 1, MIC_TOP + 24, 3, 3), live ? 'live' : 'lamp'),
  phone: () => new DotGrid<Tone>()
    .fill(around(PHONE.shell), 'line')
    .fill(PHONE.shell, 'pale')
    .fill(edgeOf(PHONE.screen), 'line')
    .fill(allOf(PHONE.screen, (x, y) => !edgeOf(PHONE.screen)(x, y)), (x, y) => bayer(x, y, (x + y - 30) / 52) ? 'deep' : 'mid')
    .fill(PHONE.bar, 'pale')
    .fill(PHONE.port, 'line')
    .fill(PHONE.mic, 'bud')
    .dot(...PHONE.hole, 'line'),
  bud: (place) => {
    const { all, body: shell, tip, slit, sensorCross } = budShapes(place)
    const depth = (x: number, y: number) => place.up ? (y - place.y + 7) / 15 : (x - place.x + 7) / 15
    return new DotGrid<Tone>()
      .fill(around(all), 'line')
      .fill(around(shell), 'line')
      .fill(tip, (x, y) => bayer(x, y, 0.5) ? 'deep' : 'mid')
      .fill(shell, (x, y) => bayer(x, y, depth(x, y) - 0.35) ? 'mid' : 'bud')
      .fill(slit, 'deep')
      .fill(sensorCross, 'deep')
  },
  badge: () => new DotGrid<Tone>()
    .fill(disc(BADGE_X, BADGE_Y, 15.4), 'paper')
    .fill(disc(BADGE_X, BADGE_Y, 13.4), 'line')
    .fill(disc(BADGE_X, BADGE_Y, 12.4), (x, y) => bayer(x, y, (x - BADGE_X + y - BADGE_Y + 20) / 44) ? 'line' : 'deep')
    .stamp(CHECK, BADGE_X - 5, BADGE_Y - 4, 'bud')
}
