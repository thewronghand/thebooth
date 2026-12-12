import type { Api } from '@/lib/api'
import { FONT_FAMILY, forgetFontMetrics } from './look'

let loading: Promise<void> | null = null

export function loadVisualizerFonts(api: Api): Promise<void> {
  loading ??= (async () => {
    const faces = await Promise.all(([['mono', '400'], ['mono-bold', '700']] as const).map(async ([key, weight]) => {
      const face = new FontFace(FONT_FAMILY, await api.getFont(key), { weight })
      return await face.load()
    }))
    for (const face of faces) document.fonts.add(face)
    forgetFontMetrics()
  })().catch((error: unknown) => { loading = null; throw error })
  return loading
}
