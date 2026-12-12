import { createApi } from '@/lib/api'
import { runExport, type FrameCanvas } from './exportFrames'
import { addVisualizerFonts } from './fonts'

export interface ExportStart { baseUrl: string; token: string; id: string }
export interface ExportDone { id: string }

interface WorkerScope {
  fonts: FontFaceSet
  onmessage: ((event: MessageEvent<ExportStart>) => void) | null
  postMessage(message: ExportDone): void
}

const CANVAS_FAILED = '그리기 화면을 만들지 못했습니다.'
const scope = self as unknown as WorkerScope

function context2d(width: number, height: number, willReadFrequently: boolean): { context: FrameCanvas['context']; image: OffscreenCanvas } {
  const image = new OffscreenCanvas(width, height)
  const context = image.getContext('2d', { willReadFrequently })
  if (!context) throw new Error(CANVAS_FAILED)
  return { context, image }
}

function frameCanvas(width: number, height: number): FrameCanvas {
  let fade: ReturnType<typeof context2d> | null = null
  return {
    context: context2d(width, height, true).context,
    layer(layerWidth, layerHeight) {
      if (!fade || fade.image.width < layerWidth || fade.image.height < layerHeight) fade = context2d(layerWidth, layerHeight, false)
      return fade
    }
  }
}

async function run({ baseUrl, token, id }: ExportStart): Promise<void> {
  const api = createApi({ baseUrl, token })
  await runExport(id, {
    api,
    loadFonts: () => addVisualizerFonts(api, scope.fonts),
    canvas: (spec) => frameCanvas(spec.layer.width, spec.layer.height)
  })
  scope.postMessage({ id })
}

scope.onmessage = (event) => { void run(event.data) }
