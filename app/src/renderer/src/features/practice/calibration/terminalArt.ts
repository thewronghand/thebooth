import { allOf, around, box, checker, DotGrid, edgeOf } from './dotGrid'
import { BADGE_X, BADGE_Y, budShapes, CHECK, MIC, MIC_TOP, MIC_X, PHONE, type DotArt } from './shapes'

type Tone = 'paper' | 'grid' | 'line' | 'fill' | 'shade' | 'light' | 'bud' | 'budShade' | 'budLine' | 'slit' | 'tip' | 'live' | 'lamp' | 'loud' | 'quiet' | 'badge' | 'check' | 'arrow'

const mesh = (x: number, y: number): Tone => checker(x, y) ? 'fill' : 'shade'

export const TERMINAL_ART: DotArt<Tone> = {
  colors: {
    dark: { paper: '#16120a', grid: '#2a2112', line: '#ffb000', fill: '#2a2112', shade: '#a87400', light: '#ffd58a', bud: '#ffd58a', budShade: '#d99500', budLine: '#16120a', slit: '#7a5200', tip: '#a87400', live: '#8fce4a', lamp: '#6b5023', loud: '#ffb000', quiet: '#4a3510', badge: '#ffb000', check: '#16120a', arrow: '#d99500' },
    light: { paper: '#fdf4e7', grid: '#ffe3b8', line: '#402200', fill: '#ffd58a', shade: '#8f5200', light: '#ffffff', bud: '#ffffff', budShade: '#ffd58a', budLine: '#402200', slit: '#b37400', tip: '#d99500', live: '#2b8a3e', lamp: '#8f5200', loud: '#8f5200', quiet: '#ffd58a', badge: '#ffb000', check: '#402200', arrow: '#b37400' }
  },
  paper: 'paper',
  arrow: 'arrow',
  wave: { quiet: 'quiet', loud: 'loud' },
  backdrop: () => new DotGrid<Tone>().fill((x, y) => x % 5 === 2 && y % 5 === 2, 'grid'),
  mic: (live) => new DotGrid<Tone>()
    .fill(MIC.stand, 'line')
    .fill(MIC.head, (x, y) => y < MIC_TOP + 17 ? mesh(x, y) : 'fill')
    .fill(allOf(MIC.head, box(MIC_X + 3, MIC_TOP + 20, 5, 13), checker), 'shade')
    .fill(edgeOf(MIC.head), 'line')
    .fill(allOf(MIC.head, (_, y) => y === MIC_TOP + 17 || y === MIC_TOP + 19), 'line')
    .fill(MIC.lamp, live ? 'live' : 'lamp'),
  phone: () => new DotGrid<Tone>()
    .fill(PHONE.shell, 'fill')
    .fill(edgeOf(PHONE.shell), 'line')
    .fill(edgeOf(PHONE.screen), 'shade')
    .fill(allOf(PHONE.screen, checker, (x, y) => x + y > 55 && x < 59 && y < 26), 'shade')
    .fill(PHONE.bar, 'line')
    .fill(PHONE.port, 'shade')
    .fill(PHONE.mic, 'light')
    .dot(...PHONE.hole, 'line'),
  bud: (place) => {
    const { all, body, tip, slit, sensorCross } = budShapes(place)
    return new DotGrid<Tone>()
      .fill(around(all), 'budLine')
      .fill(around(body), 'budLine')
      .fill(tip, 'tip')
      .fill(body, 'bud')
      .fill(allOf(body, checker, (x, y) => place.up ? !body(x, y + 3) : !body(x + 3, y)), 'budShade')
      .fill(slit, 'slit')
      .fill(sensorCross, 'slit')
  },
  badge: () => new DotGrid<Tone>()
    .fill(box(BADGE_X - 15, BADGE_Y - 13, 31, 27), 'paper')
    .fill(box(BADGE_X - 13, BADGE_Y - 11, 27, 23), 'badge')
    .fill(edgeOf(box(BADGE_X - 12, BADGE_Y - 10, 25, 21)), 'check')
    .stamp(CHECK, BADGE_X - 5, BADGE_Y - 4, 'check')
}
