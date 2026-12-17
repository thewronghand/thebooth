import { Capacitor } from '@capacitor/core'
import { RECORDED_CHANNELS } from '@/features/practice/mic/messages'
import { RecordingDesk } from '@/features/practice/recording/recordingStore'
import type { Recording } from '@/features/practice/recording/songRecorder'
import { recordings } from '@/phone/native'
import { base64 } from './base64'
import { readRange } from './readRange'
import type { RecordedSource } from './scoring/readVoice'

const INPUT = 'input.s16'
const FRAME_BYTES = RECORDED_CHANNELS * 2
const paths = new Map<string, string>()

export const phoneDesk = new RecordingDesk({
  start: async () => (await recordings.start()).id,
  append: async (id, part) => { paths.set(id, (await recordings.append({ id, name: INPUT, data: base64(part) })).path) },
  discard: async (id) => { paths.delete(id); await recordings.discard({ id }) }
})

export function recordedSource({ id, takes }: Pick<Recording, 'id' | 'takes'>): RecordedSource {
  return {
    frames: Math.max(0, ...takes.map(({ frame, frames }) => frame + frames)),
    read: async (first, count) => {
      const path = paths.get(id)
      if (!path) throw new Error('녹음 파일이 없습니다.')
      return new Int16Array((await readRange(Capacitor.convertFileSrc(path), first * FRAME_BYTES, count * FRAME_BYTES)).buffer)
    }
  }
}
