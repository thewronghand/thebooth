import JASSUB from 'jassub'
import workerUrl from 'jassub/dist/worker/worker.js?worker&url'
import wasmUrl from 'jassub/dist/wasm/jassub-worker.wasm?url'
import modernWasmUrl from 'jassub/dist/wasm/jassub-worker-modern.wasm?url'
import type { Api } from '@/lib/api'

export type SubtitleFonts = Pick<Api, 'getFonts' | 'getFont'>

export class SubtitleFontCache {
  private data: Promise<{ defaultFont: string; blobs: Blob[] }> | null = null

  async load(api: SubtitleFonts): Promise<{ defaultFont: string; fonts: Uint8Array[] }> {
    if (!this.data) {
      this.data = (async () => {
        const listing = await api.getFonts()
        const bytes = await Promise.all(listing.fonts.map((font) => api.getFont(font.key)))
        return { defaultFont: listing.default_font, blobs: bytes.map((font) => new Blob([new Uint8Array(font).buffer])) }
      })().catch((error: unknown) => { this.data = null; throw error })
    }
    const cached = await this.data
    return { defaultFont: cached.defaultFont, fonts: await Promise.all(cached.blobs.map(async (blob) => new Uint8Array(await blob.arrayBuffer()))) }
  }
}

export async function createSubtitleRenderer(api: SubtitleFonts, canvas: HTMLCanvasElement, ass: string, onError: () => void, cache: SubtitleFontCache, signal?: AbortSignal): Promise<JASSUB> {
  const { fonts, defaultFont } = await cache.load(api)
  signal?.throwIfAborted()
  const instance = new JASSUB({ canvas, subContent: ass, fonts, defaultFont, queryFonts: false, workerUrl, wasmUrl, modernWasmUrl })
  let rejectWorker: (reason: Error) => void = () => {}
  const workerFailure = new Promise<never>((_, reject) => { rejectWorker = reject })
  instance._worker.addEventListener('error', () => { onError(); rejectWorker(new Error('자막 워커 오류')) })
  let rejectAbort: (reason: Error) => void = () => {}
  const aborted = new Promise<never>((_, reject) => { rejectAbort = reject })
  const cancel = () => rejectAbort(new Error('자막 미리보기 종료'))
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    await Promise.race([instance.ready, workerFailure, aborted])
    return instance
  } catch (error) {
    instance._worker.terminate()
    void instance.destroy().catch(() => {})
    throw error
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}
