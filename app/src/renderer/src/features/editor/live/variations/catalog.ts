import type { Box, Scene } from '../scene'
import type { SlotPainter } from '../slot'
import * as melody from './melody'
import * as meters from './meters'
import * as pulse from './pulse'
import * as scenery from './scenery'

export type Family = 'meter' | 'beat' | 'melody' | 'scenery'
interface Entry { name: string; family: Family; Painter: new (scene: Scene, box: Box) => SlotPainter }

export const VARIATIONS = {
  mirror: { name: 'Mirror Bars', family: 'meter', Painter: meters.MirrorBars },
  sunburst: { name: 'Sunburst', family: 'meter', Painter: meters.Sunburst },
  waterfall: { name: 'Waterfall', family: 'meter', Painter: meters.Waterfall },
  led: { name: 'LED Stack', family: 'meter', Painter: meters.LedStack },
  loudness: { name: 'Loudness Tape', family: 'meter', Painter: meters.LoudnessTape },
  phase: { name: 'Phase Loop', family: 'meter', Painter: meters.PhaseLoop },
  halo: { name: 'Wave Halo', family: 'meter', Painter: meters.WaveHalo },
  needles: { name: 'Twin Needles', family: 'meter', Painter: meters.TwinNeedles },
  ripple: { name: 'Ripple', family: 'beat', Painter: pulse.Ripple },
  steps: { name: 'Step Grid', family: 'beat', Painter: pulse.StepGrid },
  pendulum: { name: 'Pendulum', family: 'beat', Painter: pulse.Pendulum },
  moons: { name: 'Moons', family: 'beat', Painter: pulse.Moons },
  sparks: { name: 'Sparks', family: 'beat', Painter: pulse.Sparks },
  spiral: { name: 'Spiral Stair', family: 'melody', Painter: melody.SpiralStair },
  arches: { name: 'Leap Arches', family: 'melody', Painter: melody.LeapArches },
  skyline: { name: 'Skyline', family: 'melody', Painter: melody.Skyline },
  rain: { name: 'Note Rain', family: 'melody', Painter: melody.NoteRain },
  keyboard: { name: 'Keyboard', family: 'melody', Painter: melody.Keyboard },
  harp: { name: 'Harp', family: 'melody', Painter: melody.Harp },
  count: { name: 'Pitch Count', family: 'melody', Painter: melody.PitchCount },
  songmap: { name: 'Song Map', family: 'melody', Painter: melody.SongMap },
  dial: { name: 'Step Dial', family: 'melody', Painter: melody.StepDial },
  petals: { name: 'Petals', family: 'scenery', Painter: scenery.Petals },
  terrain: { name: 'Terrain Grid', family: 'scenery', Painter: scenery.TerrainGrid },
  wind: { name: 'Windfield', family: 'scenery', Painter: scenery.Windfield },
  contour: { name: 'Contour Map', family: 'scenery', Painter: scenery.ContourMap },
  screen: { name: 'Dot Screen', family: 'scenery', Painter: scenery.DotScreen },
  tunnel: { name: 'Tunnel', family: 'scenery', Painter: scenery.Tunnel },
  branches: { name: 'Branches', family: 'scenery', Painter: scenery.Branches },
  ribbons: { name: 'Ribbons', family: 'scenery', Painter: scenery.Ribbons },
  pebble: { name: 'Pebble', family: 'scenery', Painter: scenery.Pebble },
  bubbles: { name: 'Bubbles', family: 'scenery', Painter: scenery.Bubbles },
  woven: { name: 'Woven', family: 'scenery', Painter: scenery.Woven }
} as const satisfies Readonly<Record<string, Entry>>
