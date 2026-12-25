import JASSUB from 'jassub'
import workerUrl from 'jassub/dist/worker/worker.js?worker&url'
import wasmUrl from 'jassub/dist/wasm/jassub-worker.wasm?url'
import modernWasmUrl from 'jassub/dist/wasm/jassub-worker-modern.wasm?url'
import type { Api, VisualizerStyle } from '@/lib/api'

export type SubtitleFonts = Pick<Api, 'getFonts' | 'getFont'>

export class SubtitleFontCache {
  private listing: ReturnType<SubtitleFonts['getFonts']> | null = null
  private readonly blobs = new Map<string, Promise<Blob>>()

  async load(api: SubtitleFonts, style: VisualizerStyle): Promise<{ defaultFont: string; fonts: Uint8Array[] }> {
    this.listing ??= api.getFonts().catch((error: unknown) => { this.listing = null; throw error })
    const { default_font: defaultFont, fonts } = await this.listing
    const needed = fonts.filter((font) => font.style === undefined || font.style === style)
    const blobs = await Promise.all(needed.map(({ key }) => this.blob(api, key)))
    return { defaultFont, fonts: await Promise.all(blobs.map(async (blob) => new Uint8Array(await blob.arrayBuffer()))) }
  }

  private blob(api: SubtitleFonts, key: string): Promise<Blob> {
    const kept = this.blobs.get(key)
    if (kept) return kept
    const loading = api.getFont(key).then((font) => new Blob([new Uint8Array(font).buffer]))
      .catch((error: unknown) => { this.blobs.delete(key); throw error })
    this.blobs.set(key, loading)
    return loading
  }
}

export async function createSubtitleRenderer(api: SubtitleFonts, canvas: HTMLCanvasElement, { ass, style }: { ass: string; style: VisualizerStyle }, onError: () => void, cache: SubtitleFontCache, signal?: AbortSignal): Promise<JASSUB> {
  const { fonts, defaultFont } = await cache.load(api, style)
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
