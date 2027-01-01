import { CELL } from './dotCanvas'
import { registerFonts } from './fonts'
import { livePainters, lookOf } from './live'
import type { Look } from './look'
import type { Box } from './scene'
import { paintFrame, type FadeLayer, type SlotPainter } from './slot'
import type { SlotAnswer, SlotLook, SlotMessage, SlotPaint, SlotPicture, SlotScene } from './slotMessages'
import { trackerTints } from './trackerTint'

const SURFACE_FAILED = '비주얼라이저 그림판을 만들지 못했습니다.'

export interface SlotHost {
  fonts: Pick<FontFaceSet, 'add'>
  answer(answer: SlotAnswer, transfer: Transferable[]): void
}

interface Sheet { image: OffscreenCanvas; context: OffscreenCanvasRenderingContext2D }
interface Area { x: number; y: number; width: number; height: number }

export function pictureArea([left, top, right, bottom]: Box, scale: number): Area {
  const [x, y] = [Math.floor((left - CELL) * scale), Math.floor((top - CELL) * scale)]
  return { x, y, width: Math.ceil((right + CELL) * scale) - x, height: Math.ceil((bottom + CELL) * scale) - y }
}

function openSheet(width: number, height: number): Sheet {
  const image = new OffscreenCanvas(width, height)
  const context = image.getContext('2d')
  if (!context) throw new Error(SURFACE_FAILED)
  return { image, context }
}

export class SlotDrawing {
  private version = 0
  private scene: SlotScene | null = null
  private look: SlotLook | null = null
  private painters: readonly SlotPainter[] | null = null
  private painted: Look | null = null
  private sheet: Sheet | null = null
  private fade: Sheet | null = null
  private seconds = 0
  private lettered: Promise<void> = Promise.resolve()

  constructor(private readonly host: SlotHost) {}

  async receive(message: SlotMessage): Promise<void> {
    if (message.type === 'paint') {
      await this.lettered
      this.reply(message.paint)
      return
    }
    this.version = message.version
    if (message.type === 'fonts') this.lettered = registerFonts(message.fonts, this.host.fonts).catch(() => undefined)
    else if (message.type === 'look') { this.look = message.look; this.painted = null }
    else { this.scene = message.scene; this.painters = null; this.painted = null }
  }

  private reply(paint: SlotPaint): void {
    const { version } = this
    try {
      const picture = this.paint(paint)
      this.host.answer({ type: 'picture', version, picture }, picture ? [picture.image] : [])
    } catch (error) {
      this.sheet = null
      this.fade = null
      this.host.answer({ type: 'failed', version, reason: error instanceof Error ? error.message : String(error) }, [])
    }
  }

  private paint({ moment, scale, seconds }: SlotPaint): SlotPicture | null {
    const { scene } = this
    const box = scene?.data.boxes[scene.slot]
    if (!scene || !this.look || !box) return null
    this.seconds = seconds
    this.painters ??= this.make(scene)
    if (this.painters.length === 0) return null
    this.painted ??= lookOf(scene.data, this.look.opacity, this.look.style, this.look.outlinesOff)
    const { x, y, width, height } = pictureArea(box, scale)
    if (this.sheet?.image.width !== width || this.sheet.image.height !== height) this.sheet = openSheet(width, height)
    const { image, context } = this.sheet
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, width, height)
    context.setTransform(scale, 0, 0, scale, -x, -y)
    paintFrame(context, this.painters, this.painted, moment, scale, (wide, tall) => this.layer(wide, tall))
    return { image: image.transferToImageBitmap(), x, y, scale }
  }

  private make({ data, views, semitones, style, dots, tracker }: SlotScene): SlotPainter[] {
    const tints = tracker && trackerTints(data, { ...tracker, time: () => this.seconds })
    return livePainters(data, views.square, views.wide, semitones, style, { ...views.split, dots, tints })
  }

  private layer(width: number, height: number): FadeLayer {
    if (!this.fade || this.fade.image.width < width || this.fade.image.height < height) this.fade = openSheet(width, height)
    return this.fade
  }
}
