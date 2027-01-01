import type { Api } from '@/lib/api'
import { FONT_FAMILY, forgetFontMetrics } from './look'

export interface VisualizerFont { weight: string; bytes: Uint8Array<ArrayBuffer> }

let loading: Promise<readonly VisualizerFont[]> | null = null

function fetchFonts(api: Pick<Api, 'getFont'>): Promise<readonly VisualizerFont[]> {
  return Promise.all(([['mono', '400'], ['mono-bold', '700']] as const).map(async ([key, weight]) => ({ weight, bytes: await api.getFont(key) })))
}

export async function registerFonts(files: readonly VisualizerFont[], fonts: Pick<FontFaceSet, 'add'>): Promise<void> {
  const faces = await Promise.all(files.map(({ weight, bytes }) => new FontFace(FONT_FAMILY, bytes, { weight }).load()))
  for (const face of faces) fonts.add(face)
  forgetFontMetrics()
}

export async function addVisualizerFonts(api: Pick<Api, 'getFont'>, fonts: FontFaceSet): Promise<void> {
  await registerFonts(await fetchFonts(api), fonts)
}

export function loadVisualizerFonts(api: Pick<Api, 'getFont'>): Promise<readonly VisualizerFont[]> {
  loading ??= fetchFonts(api).catch((error: unknown) => { loading = null; throw error })
  return loading
}
