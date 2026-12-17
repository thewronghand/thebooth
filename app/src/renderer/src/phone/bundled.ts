import type { SubtitleFonts } from '@/features/editor/subtitleRenderer'
import type { PracticeFont } from '@/features/practice/file/practiceFile'

export interface BundledFont extends PracticeFont { file: string }
export interface License { name: string; file: string }

const DEFAULT_FONT = 'jp'

async function bundled(path: string): Promise<Response> {
  const response = await fetch(path)
  if (!response.ok) throw new Error('앱에 들어 있는 파일을 읽지 못했습니다.')
  return response
}

let listing: Promise<BundledFont[]> | null = null
export function bundledFonts(): Promise<BundledFont[]> {
  listing ??= bundled('/fonts/fonts.json').then((response) => response.json() as Promise<BundledFont[]>).catch((error: unknown) => { listing = null; throw error })
  return listing
}
async function fontOf(key: string): Promise<BundledFont> {
  const found = (await bundledFonts()).find((font) => font.key === key)
  if (!found) throw new Error('앱에 없는 글꼴입니다.')
  return found
}

export function phoneFonts(needed: readonly PracticeFont[]): SubtitleFonts {
  return {
    getFonts: async () => ({ default_font: (await fontOf(DEFAULT_FONT)).family, fonts: needed.map(({ key, family }) => ({ key, family })) }),
    getFont: async (key) => new Uint8Array(await (await bundled(`/fonts/${(await fontOf(key)).file}`)).arrayBuffer())
  }
}

export async function bundledLicenses(): Promise<License[]> {
  return await (await bundled('/licenses/licenses.json')).json() as License[]
}
export async function licenseText(file: string): Promise<string> {
  return await (await bundled(`/licenses/${file}`)).text()
}
