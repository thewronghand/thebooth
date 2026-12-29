import { allOf, around, box, disc, DotGrid, edgeOf, type Mask, type Point } from './dotGrid'
import { BADGE_X, BADGE_Y, budShapes, CHECK, MIC, MIC_TOP, MIC_X, PHONE, type DotArt } from './shapes'

type Tone = 'paper' | 'floor' | 'floorAlt' | 'star' | 'line' | 'light' | 'mid' | 'dark' | 'body' | 'bodyLight' | 'bodyDark' | 'gold' | 'goldLight' | 'goldDark' | 'bud' | 'budShade' | 'tip' | 'slit' | 'live' | 'lamp' | 'loud' | 'quiet' | 'check' | 'arrow'

const FLOOR = 50
const BAND = MIC_TOP + 17
const STARS: readonly Point[] = [[8, 8], [17, 20], [80, 12], [74, 26], [84, 36], [6, 34], [44, 5], [12, 46]]
const SPARKLES = [[24, 14, 3], [80, 18, 3], [78, 38, 2], [21, 37, 2]] as const

function gold(x: number, y: number): Tone {
  if (!MIC.all(x, y - 1) || (x === MIC_X - 1 && MIC.pole(x, y))) return 'goldLight'
  return !MIC.all(x, y + 1) || !MIC.all(x + 1, y) ? 'goldDark' : 'gold'
}

function grille(x: number, y: number): Tone {
  const row = y - MIC_TOP
  const side = x - MIC_X + (row < 5 ? (row - 5) * 1.2 : 0)
  const hole = row % 2 === 0 && (x + (row % 4) / 2) % 2 === 0
  if (side < -4) return hole ? 'mid' : 'light'
  if (side > 3) return hole ? 'bodyDark' : 'dark'
  return hole ? 'dark' : 'mid'
}

function micHead(x: number, y: number): Tone {
  const side = x - MIC_X
  if (y < BAND) return grille(x, y)
  if (y === BAND || y === BAND + 2) return 'line'
  if (y === BAND + 1) return side < -4 ? 'goldLight' : side > 4 ? 'goldDark' : 'gold'
  if (side === -7 || side === -6) return 'bodyLight'
  return side > 4 || y > MIC_TOP + 31 ? 'bodyDark' : 'body'
}

function lamp(live: boolean): (x: number, y: number) => Tone {
  if (!live) return () => 'lamp'
  return (x, y) => x === MIC_X - 1 && y === MIC_TOP + 24 ? 'light' : 'live'
}

function shell(x: number, y: number): Tone {
  if (!PHONE.shell(x + 1, y) || !PHONE.shell(x, y + 1)) return 'bodyDark'
  return PHONE.shell(x - 1, y) ? 'mid' : 'light'
}

const glare: Mask = (x, y) => (x + y > 42 && x + y < 49) || (x + y > 51 && x + y < 54)

function coin(x: number, y: number): Tone {
  const slope = x - BADGE_X + y - BADGE_Y
  return slope < -9 ? 'goldLight' : slope > 9 ? 'goldDark' : 'gold'
}

export const RPG_ART: DotArt<Tone> = {
  colors: {
    dark: { paper: '#0d1338', floor: '#2a3a96', floorAlt: '#33439f', star: '#8a9af0', line: '#060a22', light: '#dde4ff', mid: '#8a9af0', dark: '#4f63d2', body: '#4f63d2', bodyLight: '#8a9af0', bodyDark: '#2f3f9c', gold: '#ffd93b', goldLight: '#fff2be', goldDark: '#c08a1c', bud: '#ffffff', budShade: '#a9b8f8', tip: '#7486dc', slit: '#5b6ecb', live: '#5ee06a', lamp: '#1d2b7d', loud: '#ffd93b', quiet: '#4657b4', check: '#26348c', arrow: '#ffd93b' },
    light: { paper: '#d5dffc', floor: '#b8c7f8', floorAlt: '#a6b8f4', star: '#ffffff', line: '#161d4a', light: '#ffffff', mid: '#b8c7f8', dark: '#8fa5ee', body: '#4560d2', bodyLight: '#8fa5ee', bodyDark: '#2438b6', gold: '#ffd93b', goldLight: '#fff6cf', goldDark: '#c98a1e', bud: '#ffffff', budShade: '#b8c7f8', tip: '#8fa5ee', slit: '#6079dd', live: '#3ecf5c', lamp: '#1b2568', loud: '#2f49c7', quiet: '#b0c0f6', check: '#26348c', arrow: '#2f49c7' }
  },
  paper: 'paper',
  arrow: 'arrow',
  wave: { quiet: 'quiet', loud: 'loud' },
  backdrop: (phone) => {
    const grid = new DotGrid<Tone>()
    if (!phone) grid.fill((_, y) => y >= FLOOR, (x, y) => y === FLOOR ? 'star' : Math.floor((x + (y > FLOOR + 4 ? 5 : 0)) / 10) % 2 ? 'floor' : 'floorAlt')
    for (const star of STARS) grid.dot(...star, 'star')
    return grid
  },
  mic: (live) => new DotGrid<Tone>()
    .fill(around(MIC.all), 'line')
    .fill(MIC.stand, gold)
    .fill(around(MIC.head), 'line')
    .fill(MIC.head, micHead)
    .fill(MIC.lamp, 'line')
    .fill(box(MIC_X - 1, MIC_TOP + 24, 3, 3), lamp(live)),
  phone: () => new DotGrid<Tone>()
    .fill(around(PHONE.shell), 'line')
    .fill(PHONE.shell, shell)
    .fill(around(PHONE.screen), 'line')
    .fill(PHONE.screen, (x, y) => glare(x, y) ? 'bodyLight' : 'body')
    .fill(PHONE.bar, 'light')
    .fill(PHONE.port, 'line')
    .fill(PHONE.mic, 'gold')
    .dot(...PHONE.hole, 'line'),
  bud: (place) => {
    const { all, body, tip, slit, sensor, sensorCenter } = budShapes(place)
    const shaded: Mask = (x, y) => !body(x + 1, y) || !body(x, y + 1) || (place.up ? !body(x, y + 2) : !body(x + 2, y))
    return new DotGrid<Tone>()
      .fill(around(all), 'line')
      .fill(around(body), 'line')
      .fill(tip, (x, y) => !all(x + 1, y) || !all(x, y + 1) ? 'slit' : 'tip')
      .fill(body, 'bud')
      .fill(allOf(body, shaded), 'budShade')
      .fill(slit, 'slit')
      .fill(sensor, 'budShade')
      .fill(sensorCenter, 'slit')
  },
  badge: () => {
    const face = disc(BADGE_X, BADGE_Y, 9.4)
    const rim = disc(BADGE_X, BADGE_Y, 13.5)
    const grid = new DotGrid<Tone>().fill(rim, 'line').fill(around(rim), 'line').fill(disc(BADGE_X, BADGE_Y, 12.4), coin).fill(face, 'goldLight').fill(edgeOf(face), 'goldDark')
    for (const [x, y, reach] of SPARKLES) for (let step = -reach; step <= reach; step++) {
      const tone = Math.abs(step) < reach ? 'light' : 'star'
      grid.dot(x + step, y, tone).dot(x, y + step, tone)
    }
    return grid.stamp(CHECK, BADGE_X - 5, BADGE_Y - 4, 'check')
  }
}
