import type { Api } from '@/lib/api'
import { FONT_FAMILY, forgetFontMetrics } from './look'

let loading: Promise<void> | null = null

export async function addVisualizerFonts(api: Pick<Api, 'getFont'>, fonts: FontFaceSet): Promise<void> {
  const faces = await Promise.all(([['mono', '400'], ['mono-bold', '700']] as const).map(async ([key, weight]) => {
    const face = new FontFace(FONT_FAMILY, await api.getFont(key), { weight })
    return await face.load()
  }))
  for (const face of faces) fonts.add(face)
  forgetFontMetrics()
}

export function loadVisualizerFonts(api: Pick<Api, 'getFont'>): Promise<void> {
  loading ??= addVisualizerFonts(api, document.fonts).catch((error: unknown) => { loading = null; throw error })
  return loading
}
