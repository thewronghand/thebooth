import { vi } from 'vitest'
import { ArtPainter } from '@/features/editor/live/art/artPainter'

export function skipArt() {
  return vi.spyOn(ArtPainter.prototype as unknown as { lay: () => void }, 'lay').mockImplementation(() => {})
}
