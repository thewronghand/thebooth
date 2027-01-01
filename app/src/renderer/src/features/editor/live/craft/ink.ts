export type Rgb = readonly [red: number, green: number, blue: number]
type Role = 'ground' | 'quiet' | 'next' | 'accent' | 'aux' | 'ink'
export interface Ink { role: Role; depth: number; alpha: number; rgb: Rgb; swatch: Rgb }

interface Mark { role: Role; rgb: Rgb; depth: number }
interface Link { from: Mark; to: Mark }

export interface Inks { ground: string; ink: string; hues?: readonly string[]; next?: string; accent: string; quiet?: readonly string[]; aux?: string; plate?: string }

const MOST_KNOWN = 4096
const FAINT_DEPTH = 0.1
const HUE_DEPTHS = [0.3, 0.62, 1, 1] as const

export const hex = (color: string): Rgb => [parseInt(color.slice(1, 3), 16), parseInt(color.slice(3, 5), 16), parseInt(color.slice(5, 7), 16)]
export const css = ([red, green, blue]: Rgb, alpha = 1): string => `rgba(${Math.round(red)},${Math.round(green)},${Math.round(blue)},${alpha})`
export const blend = (from: Rgb, to: Rgb, amount: number): Rgb => [0, 1, 2].map((channel) => from[channel] + (to[channel] - from[channel]) * amount) as unknown as Rgb

export const isLight = ([red, green, blue]: Rgb): boolean => red + green + blue > 382

export function parse(color: string): readonly [Rgb, number] {
  if (color.startsWith('#')) return [hex(color), 1]
  const [red = 0, green = 0, blue = 0, alpha = 1] = color.slice(color.indexOf('(') + 1, -1).split(',').map(Number)
  return [[red, green, blue], alpha]
}

function along([red, green, blue]: Rgb, { from, to }: Link): { place: number; away: number } {
  const [dr, dg, db] = [to.rgb[0] - from.rgb[0], to.rgb[1] - from.rgb[1], to.rgb[2] - from.rgb[2]]
  const long = dr * dr + dg * dg + db * db
  const place = long === 0 ? 0 : Math.min(1, Math.max(0, ((red - from.rgb[0]) * dr + (green - from.rgb[1]) * dg + (blue - from.rgb[2]) * db) / long))
  return { place, away: Math.hypot(red - from.rgb[0] - dr * place, green - from.rgb[1] - dg * place, blue - from.rgb[2] - db * place) }
}

export class InkReader {
  readonly ground: Rgb
  readonly ink: Rgb
  readonly accent: Rgb
  readonly plate: Rgb
  private readonly links: readonly Link[]
  private readonly swatches: readonly Rgb[]
  private readonly known = new Map<string, Ink>()

  constructor({ ground, ink, hues = [], next, accent, quiet = [], aux, plate = ink }: Inks) {
    this.ground = hex(ground)
    this.ink = hex(ink)
    this.accent = hex(accent)
    this.plate = hex(plate)
    this.swatches = [this.ink, this.accent, ...[...hues, ...quiet, ...(next ? [next] : []), ...(aux ? [aux] : [])].map(hex)]
    const spot = (role: Role, color: string, depth: number): Link => { const mark = { role, rgb: hex(color), depth }; return { from: mark, to: mark } }
    const steps = hues.map((color, index): Mark => ({ role: index >= 2 ? 'accent' : 'next', rgb: hex(color), depth: HUE_DEPTHS[index] ?? 1 }))
    const base: Mark = { role: 'ink', rgb: this.ground, depth: 0 }
    this.links = [
      spot('accent', accent, 1),
      ...(next ? [spot('next', next, 0.7)] : []),
      ...(aux ? [spot('aux', aux, 0.85)] : []),
      ...quiet.map((color) => spot('quiet', color, 0.6)),
      ...steps.slice(1).map((to, index) => ({ from: steps[index], to })),
      { from: base, to: { role: 'ink', rgb: this.ink, depth: 1 } },
      ...(isLight(this.ground) ? [spot('ink', '#000000', 1)] : [])
    ]
  }

  read(color: string): Ink {
    const known = this.known.get(color)
    if (known) return known
    if (this.known.size >= MOST_KNOWN) this.known.clear()
    const [rgb, alpha] = parse(color)
    const found = { ...this.place(rgb), alpha, rgb, swatch: this.nearest(rgb) }
    this.known.set(color, found)
    return found
  }

  private nearest(rgb: Rgb): Rgb {
    const away = (swatch: Rgb) => Math.hypot(rgb[0] - swatch[0], rgb[1] - swatch[1], rgb[2] - swatch[2])
    return this.swatches.reduce((best, swatch) => away(swatch) < away(best) ? swatch : best)
  }

  private place(rgb: Rgb): Pick<Ink, 'role' | 'depth'> {
    let best = { link: this.links[0], place: 0, away: Infinity }
    for (const link of this.links) {
      const { place, away } = along(rgb, link)
      if (away < best.away - 1) best = { link, place, away }
    }
    const { link: { from, to }, place } = best
    const depth = from.depth + (to.depth - from.depth) * place
    if (depth < FAINT_DEPTH) return { role: 'ground', depth: 0 }
    return { role: place < 0.5 ? from.role : to.role, depth }
  }
}
