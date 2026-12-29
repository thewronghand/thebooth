import { lit, type Light } from './light'
import type { Drawing, Point } from './stage'
import { chance, clamp, noise, smooth, type Track } from './track'

const TURN = Math.PI * 2
const STEPS = 64
const DESIGN_PIXELS = 245_000
const DESIGN_SIDE = 224
const MOST_GAIN = 1.4

const PAPER_GAIN = 2.6

export function curtain(track: Track): Drawing {
  return lit(1.1, 1, (light, t) => {
    const { width, height } = light
    const spectrum = track.spectrum(t, STEPS)
    const horizon = height * 0.76
    light.gain = light.paper ? PAPER_GAIN : 1
    const [pitch, voice] = [track.height(track.top(t)), track.singing(t)]
    for (let star = 0; star < 260; star++) {
      light.ink(0.35 + 0.5 * chance(star + 9))
      light.put(chance(star) * width, chance(star + 500) * horizon * 0.9, (0.25 + 0.9 * chance(star + 70) ** 6) * (0.7 + 0.3 * Math.sin(t * 2 + star)))
    }
    for (let sheet = 0; sheet < 4; sheet++) fold(light, t, sheet, { spectrum, horizon, pitch, voice })
    for (let x = 0; x < width; x++) {
      const part = x / width
      const ridge = horizon - height * (0.035 + 0.05 * (noise(part * 5, 31) * 0.5 + 0.5) + 0.02 * noise(part * 17, 32) + 0.008 * noise(part * 50, 33))
      for (let y = Math.max(0, Math.floor(ridge)); y < horizon; y++) for (const channel of light.light) channel[y * width + x] *= 0.03
    }
  })
}

interface Sky { spectrum: Float32Array; horizon: number; pitch: number; voice: number }

function fold(light: Light, t: number, sheet: number, { spectrum, horizon, pitch, voice }: Sky): void {
  const { width, height } = light
  const depth = 1 - sheet * 0.16
  const drift = t * 0.12 + sheet * 3.1
  const rays = Math.round(width * 1.9)
  for (let index = 0; index < rays; index++) {
    const part = (index + chance(index + sheet * 999)) / rays
    const sway = noise(part * 2.6 + drift, sheet) * 0.12 + noise(part * 6 + drift * 1.7, sheet + 4) * 0.055 + Math.sin(part * 15 + t * 0.4 + sheet) * 0.02
    const x = (part * 1.3 - 0.15 + sway) * width
    const foot = height * (0.63 - 0.09 * sheet + noise(part * 2 - drift * 0.8, sheet + 9) * 0.09 + Math.sin(part * 9 + drift * 3 + sheet) * 0.03)
    const level = spectrum[Math.floor(clamp(part * 50 + sheet * 3, 0, STEPS))]
    const near = Math.exp(-(((part - 0.5 - (pitch - 0.5) * 0.7) * 5) ** 2)) * voice
    const ray = 0.12 + 0.88 * Math.abs(noise(part * 60 + t * 0.5, sheet + 20)) ** 1.5 + 0.35 * Math.max(0, noise(part * 190 - t * 0.8, sheet + 30))
    const tall = height * (0.2 + 0.36 * level + 0.2 * near) * depth * (0.55 + 0.75 * ray)
    const power = (0.07 + 0.36 * level + 0.42 * near) * ray * depth
    const grains = Math.max(8, Math.floor(tall / 1.7))
    const offset = chance(index * 3 + sheet)
    for (let grain = 0; grain < grains; grain++) {
      const up = (grain + offset) / grains
      const fade = (up < 0.07 ? up / 0.07 : Math.exp(-(up - 0.07) * 3.1)) * (1 - up)
      const [px, py] = [x + up * sway * width * 0.1, foot - up * tall]
      light.ink(0.1 + up * 1.15 + sheet * 0.05)
      light.put(px, py, power * fade * 0.62)
      if ((grain + index) % 3 !== 0) continue
      const mirror = horizon + (horizon - py) * 0.36 + (chance(index + grain * 7) - 0.5) * 5
      if (mirror > horizon && mirror < height) light.put(px + noise(mirror * 0.35 + t * 2, 3) * width * 0.018 * (1 + (mirror - horizon) / height * 5), mirror, power * fade * 0.55)
    }
  }
}

interface Body { squeeze: number; x: number; y: number; lean: number }

function bodyAt(track: Track, { width, height }: Light, moment: number): Body {
  const at = Math.max(0, moment)
  const side = Math.min(width, height)
  const beat = track.beat(at) / 2 % 1
  const squeeze = beat < 0.28 ? smooth(beat / 0.28) : 1 - smooth((beat - 0.28) / 0.72)
  return {
    squeeze, lean: 0.22 * Math.sin(moment * 0.33 + 1.2),
    x: width * 0.5 + side * (0.14 * Math.sin(moment * 0.33) + 0.04 * Math.sin(moment * 0.9)),
    y: height * 0.375 + side * (0.03 * Math.sin(moment * 0.5) - 0.035 * squeeze - (track.height(track.top(at)) - 0.5) * 0.05)
  }
}

interface Swim { side: number; bell: readonly [across: number, tall: number]; spectrum: Float32Array; voice: number; t: number; place(x: number, y: number): Point; at(moment: number): Body }

function bell(light: Light, { side, bell: [across, tall], spectrum, voice, t, place }: Swim): void {
  const skin = (part: number, angle: number): readonly [number, number, number] => {
    const reach = across * Math.sin(part * 1.72) ** 0.8 * (1 + 0.05 * Math.sin(angle * 8) * part ** 6)
    return [reach * Math.cos(angle), -tall * Math.cos(part * 1.66) + reach * Math.sin(angle) * 0.2, Math.sin(angle)]
  }
  for (let rib = 0; rib < 150; rib++) {
    const angle = rib / 150 * TURN + t * 0.12
    const level = spectrum[Math.abs(rib * 2 % 128 - STEPS)]
    const edge = Math.abs(Math.cos(angle)) ** 6
    for (let step = 2; step < 110; step++) {
      const part = step / 110
      const [x, y, front] = skin(part, angle)
      const wave = Math.exp(-(((part - (t * 1.1 + rib % 5 * 0.03) % 1.25) * 9) ** 2))
      light.ink(0.18 + 0.5 * part + 0.25 * level)
      light.put(...place(x, y), (0.035 + 0.13 * edge + 0.1 * part ** 8 + (0.12 + 0.5 * level) * wave * 0.55) * (front > 0 ? 1 : 0.6))
    }
  }
  for (let ring = 0; ring < 16; ring++) {
    light.ink(0.25 + ring * 0.035)
    for (let dot = 0; dot < 520; dot++) {
      const [x, y] = skin(0.12 + ring * 0.056, dot / 520 * TURN)
      light.put(...place(x, y), 0.05 + (ring === 15 ? 0.3 + 0.6 * spectrum[Math.floor(Math.abs(dot / 520 * 128 - STEPS))] : 0))
    }
  }
  light.ink(0.66 + 0.2 * voice)
  for (let organ = 0; organ < 4; organ++) {
    const turn = organ / 4 * TURN + t * 0.12 + 0.5
    const depth = Math.sin(turn)
    for (let dot = 0; dot < 900; dot++) {
      const angle = dot / 900 * TURN * 2
      const reach = across * 0.16 * Math.sqrt(chance(dot + organ * 7))
      const x = Math.cos(turn) * across * 0.3 + Math.cos(angle) * reach * (0.55 + 0.45 * Math.abs(depth))
      light.put(...place(x, -tall * 0.36 + depth * side * 0.018 + Math.sin(angle) * reach * 0.34), (0.04 + 0.13 * voice) * (depth > 0 ? 1 : 0.6))
    }
  }
}

function tentacles(light: Light, { side, bell: [, tall], spectrum, t, at }: Swim): void {
  const bodies = Array.from({ length: 230 }, (_, step) => at(t - step / 230 * 1.5))
  for (let strand = 0; strand < 64; strand++) {
    const angle = strand / 64 * TURN + t * 0.12
    const long = side * (0.34 + 0.34 * chance(strand + 7))
    const level = spectrum[Math.abs(strand * 2 - STEPS)]
    bodies.forEach((body, step) => {
      const part = step / 230
      const reach = side * (0.255 - 0.045 * body.squeeze) * (1 - 0.35 * part) * 0.97
      const [x, y] = [reach * Math.cos(angle), tall * 0.06 + reach * Math.sin(angle) * 0.2]
      const [across, up] = [Math.cos(body.lean), Math.sin(body.lean)]
      const wave = side * (0.03 * part * Math.sin(part * 9 - t * 2.2 + strand * 1.7) + 0.045 * part * part * noise(part * 3 - t * 0.6, strand))
      light.ink(0.62 - 0.5 * part + 0.3 * level * (1 - part))
      light.put(body.x + x * across - y * up + wave, body.y + x * up + y * across + part * long, (0.2 + 0.34 * level) * (1 - part) ** 1.3 * (0.55 + 0.45 * Math.max(0, Math.sin(part * 40 - t * 6 + strand))))
    })
  }
}

function arms(light: Light, { side, bell: [, tall], voice, t, at }: Swim): void {
  const bodies = Array.from({ length: 250 }, (_, step) => at(t - step / 250 * 1.1))
  for (let arm = 0; arm < 6; arm++) {
    bodies.forEach((body, step) => {
      const part = step / 250
      const wide = side * 0.026 * Math.sin(Math.min(1, part * 5) * 1.57) * (1 - part)
      const x = body.x + (arm - 2.5) * side * 0.02 * (1 + part) + side * 0.05 * part * Math.sin(part * 6 - t * 1.6 + arm * 1.1)
      const y = body.y + tall * 0.02 + part * side * 0.44
      for (let thread = -6; thread <= 6; thread++) {
        const off = thread / 6
        light.ink(0.72 - 0.3 * part + 0.12 * off)
        light.put(x + off * wide * (1 + 0.5 * Math.sin(part * 46 + arm * 2 - t * 3 + off * 2)), y + off * wide * 0.5 * Math.sin(part * 31 + arm), (0.075 + 0.09 * off ** 4) * (1 - part) * (1 + voice * 0.5))
      }
    })
  }
}

export function kurage(track: Track): Drawing {
  return lit(1.25, 1.05, (light, t) => {
    const { width, height } = light
    const side = Math.min(width, height)
    light.gain = Math.min(MOST_GAIN, side / DESIGN_SIDE)
    const at = (moment: number) => bodyAt(track, light, moment)
    const body = at(t)
    const [across, up] = [Math.cos(body.lean), Math.sin(body.lean)]
    const swim: Swim = {
      side, t, at, spectrum: track.spectrum(t, STEPS), voice: track.singing(t),
      bell: [side * (0.255 - 0.045 * body.squeeze), side * (0.205 + 0.035 * body.squeeze)],
      place: (x, y) => [body.x + x * across - y * up, body.y + x * up + y * across]
    }
    for (let dust = 0; dust < 420; dust++) {
      const far = chance(dust + 3)
      light.ink(0.2 + 0.5 * far)
      light.put((chance(dust) + t * 0.006 * (far + 0.3)) % 1 * width, (chance(dust + 99) + 1 - t * 0.012 * (far + 0.2) % 1) % 1 * height, 0.12 + 0.5 * far ** 5)
    }
    bell(light, swim)
    tentacles(light, swim)
    arms(light, swim)
  })
}

export function drift(track: Track): Drawing {
  return lit(0.7, 1, (light, t) => {
    const { width, height } = light
    const side = Math.min(width * 0.7, height)
    let pitch = 0
    for (let back = 0; back < 12; back++) pitch += track.height(track.top(Math.max(0, t - back * 0.12))) / 12
    const [a, b] = [-1.7 + 0.13 * Math.sin(t * 0.11) + 0.05 * (pitch - 0.5), 1.65 + 0.16 * Math.sin(t * 0.083 + 1)]
    const [c, d] = [-0.85 + 0.35 * Math.sin(t * 0.06) + 0.22 * (pitch - 0.5), -1.1 + 0.3 * Math.cos(t * 0.071)]
    const power = 0.16 * Math.sqrt(width * height / DESIGN_PIXELS) * (0.55 + 1.1 * track.loud(t))
    const spectrum = track.spectrum(t, STEPS)
    for (let seed = 0; seed < 450; seed++) {
      let [x, y] = [chance(seed) * 2 - 1, chance(seed + 900) * 2 - 1]
      for (let step = 0; step < 212; step++) {
        const nextX = Math.sin(a * y) + c * Math.cos(a * x)
        const nextY = Math.sin(b * x) + d * Math.cos(b * y)
        const speed = Math.hypot(nextX - x, nextY - y)
        x = nextX
        y = nextY
        if (step <= 12) continue
        light.ink(speed * 0.27 + 0.1 * Math.sin(x * 2 + t * 0.3))
        light.put(width * 0.5 + (x * 0.98 + y * 0.2) * side * 0.306, height * 0.47 + (y * 0.95 - x * 0.12) * side * 0.2, power * (0.45 + 1.5 * spectrum[Math.floor(clamp(speed * 18, 0, STEPS))]))
      }
    }
  })
}
