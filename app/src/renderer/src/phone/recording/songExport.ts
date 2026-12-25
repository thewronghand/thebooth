import { RECORDED_RATE } from '@/features/practice/recording/songRecorder'
import { recordings } from '@/phone/native'
import { base64 } from './base64'
import { id3, mixer, placeVoice } from './mix'
import type { RunJob } from './scoring/jobs'
import { cleanVoice, type RecordedSource } from './scoring/readVoice'
import type { SongResult } from './songResult'
import { reportFailure } from '@shared/reportFailure'

export type Encode = (sound: [Float32Array, Float32Array] | null) => Promise<Uint8Array<ArrayBuffer>>
interface Workers { run: RunJob; encode: Encode }
export interface Saved { uri: string; name: string }

const PART_FRAMES = RECORDED_RATE * 5
const CLEAN_SHARE = 0.8
const LONGEST_NAME = 80

export function fileTitle(title: string): string {
  const safe = title.normalize('NFC').replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').replace(/^[. ]+|[. ]+$/g, '')
  return `${[...safe].slice(0, LONGEST_NAME).join('').replace(/[. ]+$/, '') || '제목 없음'} 녹음`
}

async function voiceFor({ speaker, segments, start, mix }: SongResult, source: RecordedSource, run: RunJob, onProgress: (done: number) => void): Promise<Int16Array> {
  return speaker ? placeVoice(await cleanVoice(source, run, onProgress), segments, Math.round(start * RECORDED_RATE), mix.voice.length) : mix.voice
}

interface Request { id: string; title: string; artist: string | null; voiceDb: number }

export async function exportSong(result: SongResult, source: RecordedSource, { id, title, artist, voiceDb }: Request, { run, encode }: Workers, onProgress: (done: number) => void, signal: AbortSignal): Promise<Saved> {
  const cleaning = result.speaker ? CLEAN_SHARE : 0
  const voice = await voiceFor(result, source, run, (done) => onProgress(done * cleaning))
  signal.throwIfAborted()
  const cut = mixer({ ...result.mix, voice }, voiceDb)
  const name = `${crypto.randomUUID()}.mp3`
  const write = async (data: Uint8Array) => {
    signal.throwIfAborted()
    if (data.length) await recordings.append({ id, name, data: base64(data) })
  }
  try {
    await write(id3(title, artist))
    for (let first = 0; first < voice.length; first += PART_FRAMES) {
      await write(await encode(cut(first, Math.min(PART_FRAMES, voice.length - first))))
      onProgress(cleaning + (1 - cleaning) * Math.min(1, (first + PART_FRAMES) / voice.length))
    }
    await write(await encode(null))
    signal.throwIfAborted()
    const { uri, saved } = await recordings.publish({ id, name, title: fileTitle(title) })
    return { uri, name: saved }
  } catch (reason) {
    await recordings.remove({ id, name }).catch((failure: unknown) => reportFailure('[recording] 만들다 만 MP3를 지우지 못했습니다.', failure))
    throw reason
  }
}
