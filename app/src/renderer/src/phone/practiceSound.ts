import './stretch'
import { PracticeEngine, type PracticeOptions, type PracticeTrack } from '@/features/practice/engine/practiceEngine'
import { RECORDED_RATE } from '@/features/practice/recording/songRecorder'
import { decodedStart, type PracticeAudio, type PracticeFile, type PracticeSound } from '@/features/practice/file/practiceFile'

const BUFFER_SECONDS = 0.1

export function trimmed(decoded: AudioBuffer, audio: Pick<PracticeAudio, 'sampleRate' | 'frames' | 'priming'>): AudioBuffer {
  const start = decodedStart(decoded, audio)
  const length = Math.round(audio.frames * decoded.sampleRate / audio.sampleRate)
  if (start === 0 && decoded.length === length) return decoded
  const cut = new AudioBuffer({ length, numberOfChannels: decoded.numberOfChannels, sampleRate: decoded.sampleRate })
  for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) cut.copyToChannel(decoded.getChannelData(channel).subarray(start, start + length), channel)
  return cut
}

async function decode(context: BaseAudioContext, audio: PracticeAudio, { data, gain }: PracticeSound): Promise<PracticeTrack> {
  return { buffer: trimmed(await context.decodeAudioData(data.slice().buffer), audio), gain }
}

export async function decodeOffline(audio: PracticeAudio, sound: PracticeSound): Promise<PracticeTrack> {
  return decode(new OfflineAudioContext(2, 1, RECORDED_RATE), audio, sound)
}

export async function openPracticeSound({ audio, notes, guideDb }: PracticeFile, options: PracticeOptions, signal: AbortSignal): Promise<PracticeEngine> {
  const context = new AudioContext({ latencyHint: BUFFER_SECONDS, sampleRate: RECORDED_RATE })
  try {
    const [mr, vocals] = await Promise.all([decode(context, audio, audio.mr), decode(context, audio, audio.vocals)])
    signal.throwIfAborted()
    return await PracticeEngine.create(context, { mr, vocals, notes, guideDb }, { ...options }, { restVocals: true })
  } catch (reason) {
    await context.close()
    throw reason
  }
}
