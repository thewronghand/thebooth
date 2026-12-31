import { describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({ parts: [] as Uint8Array[], published: null as { name: string; title: string } | null, broken: false, removed: [] as { id: string; name: string }[] }))
vi.mock('@/phone/stretch', () => ({}))
vi.mock('@/phone/native', () => ({ recordings: {
  append: async ({ data }: { data: string }) => { native.parts.push(Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))); return { path: '' } },
  publish: async (request: { name: string; title: string }) => { native.published = request; if (native.broken) throw new Error('꽉 참'); return { uri: 'content://1', saved: `${request.title}.mp3` } },
  remove: async (request: { id: string; name: string }) => { native.removed.push(request) }
} }))
import { RECORDED_RATE } from '@/features/practice/recording/songRecorder'
import { backingFor } from '@/phone/recording/backing'
import { id3, keyRuns, mixer, placeVoice, segmentsOf, voiceGain } from '@/phone/recording/mix'
import { lyricLines } from '@/phone/recording/scoring/lyricLines'
import { exportSong, fileTitle } from '@/phone/recording/songExport'
import type { SongResult } from '@/phone/recording/songResult'

const take = (frame: number, frames: number, position: number, semitones = 0) => ({ frame, frames, position, semitones, vocals: false })
const second = RECORDED_RATE

describe('부른 소리를 곡에 놓기', () => {
  it('같은 곳을 다시 부르면 나중 것만 남기고, 앞뒤는 먼저 부른 것을 쓴다', () => {
    expect(segmentsOf([take(0, 3 * second, 0), take(5 * second, second, 1)])).toEqual([
      { start: 0, end: second, frame: 0, semitones: 0 },
      { start: second, end: 2 * second, frame: 5 * second, semitones: 0 },
      { start: 2 * second, end: 3 * second, frame: 2 * second, semitones: 0 }
    ])
  })
  it('부르지 않은 사이는 앞에서 부르던 키로 잇는다', () => {
    expect(keyRuns(segmentsOf([take(0, second, 0), take(second, second, 2), take(2 * second, second, 4, -2)]))).toEqual([
      { start: 0, end: 4 * second, semitones: 0 }, { start: 4 * second, end: 5 * second, semitones: -2 }
    ])
  })
  it('이어 부른 자리는 그대로 두고 끊긴 자리만 줄인다', () => {
    const voice = new Int16Array(3 * second).fill(1000)
    const joined = placeVoice(voice, segmentsOf([take(0, second, 0), take(second, second, 1, 1)]), 0, 2 * second)
    expect(joined[second - 1]).toBe(1000); expect(joined[second]).toBe(1000); expect(joined[0]).toBe(0)
    const apart = placeVoice(voice, segmentsOf([take(0, second, 0), take(2 * second, second, 1)]), 0, 2 * second)
    expect(apart[second - 1]).toBe(0); expect(apart[second]).toBe(0); expect(apart[second / 2]).toBe(1000)
  })
  it('목소리를 원곡 목소리 크기로 맞추되 지나치게 키우지 않는다', () => {
    const sung = Int16Array.from({ length: second }, (_, index) => 3276.7 * Math.sin(index / 10))
    expect(voiceGain(sung, 0.1 / Math.SQRT2 * 2)).toBeCloseTo(2, 1)
    expect(20 * Math.log10(voiceGain(new Int16Array(second).fill(1), 1))).toBeCloseTo(36)
  })
})

describe('반주와 합치기', () => {
  const buffer = (fill: (index: number, channel: number) => number, length = 4 * second) => {
    const channels = [0, 1].map((channel) => Float32Array.from({ length }, (_, index) => fill(index, channel)))
    return { length, numberOfChannels: 2, getChannelData: (channel: number) => channels[channel] } as unknown as AudioBuffer
  }
  it('원래 키는 음원을 그대로 쓰고, 키가 바뀐 곳만 바꾼 소리로 넘어간다', async () => {
    const asked: number[][] = []
    const { sound, gain } = await backingFor(buffer((_, channel) => channel ? -0.25 : 0.5), 2, [{ start: second, end: 2 * second, semitones: 0 }, { start: 2 * second, end: 3 * second, semitones: 3 }], async (_track, first, count, semitones) => {
      asked.push([first, count, semitones]); return buffer(() => 0.1, count + second)
    })
    const at = (index: number) => [sound[index * 2], sound[index * 2 + 1]].map((value) => value / 32767 * gain)
    expect(at(0)[0]).toBeCloseTo(1, 3); expect(at(0)[1]).toBeCloseTo(-0.5, 3)
    expect(at(second + 5000)[0]).toBeCloseTo(0.2, 3)
    expect(asked).toEqual([[2 * second - 661, second + 661, 3]])
  })
  it('넘치는 소리는 -1dB 아래로 내리고, 작은 소리는 키우지 않는다', () => {
    const voice = new Int16Array(4 * second).fill(32767)
    const peak = (gains: { backing: number; voice: number }, db = 0) => Math.max(...mixer({ backing: new Int16Array(8 * second), voice, gains, fadeIn: true }, db)(2 * second, 10)[0])
    expect(peak({ backing: 1, voice: 2 })).toBeCloseTo(10 ** (-1 / 20), 4)
    expect(peak({ backing: 1, voice: 0.1 })).toBeCloseTo(0.1, 4)
    expect(peak({ backing: 1, voice: 0.1 }, 6)).toBeCloseTo(0.2, 2)
  })
  it('곡 처음부터 불렀으면 앞을 줄이지 않고 끝만 줄인다', () => {
    const shape = { backing: new Int16Array(8 * second), voice: new Int16Array(4 * second).fill(16384), gains: { backing: 1, voice: 1 } }
    expect(mixer({ ...shape, fadeIn: false }, 0)(0, 1)[0][0]).toBeCloseTo(0.5, 3)
    expect(mixer({ ...shape, fadeIn: true }, 0)(0, 1)[0][0]).toBe(0)
    expect(mixer({ ...shape, fadeIn: false }, 0)(4 * second - 1, 1)[0][0]).toBe(0)
  })
})

describe('MP3로 내보내기', () => {
  const result = { final: { refusal: '' }, lags: [], halves: [], start: 0, duration: 6, speaker: false, segments: [], mix: { backing: new Int16Array(12 * second), voice: new Int16Array(6 * second), gains: { backing: 1, voice: 1 }, fadeIn: false } } as SongResult
  const save = (signal = new AbortController().signal, onProgress = () => {}) => exportSong(result, { frames: 0, read: async () => new Int16Array() }, { id: 'a', title: '밤/노래', artist: '가수', voiceDb: 0 }, { run: async () => { throw new Error('이어폰 녹음은 다시 계산하지 않는다') }, encode: async (sound) => Uint8Array.of(sound ? sound[0].length / second : 0) }, onProgress, signal)

  it('태그 다음에 조각을 차례로 쓰고 제목으로 저장한다', async () => {
    native.parts = []
    expect(await save()).toEqual({ uri: 'content://1', name: '밤_노래 녹음.mp3' })
    expect(native.parts[0]).toEqual(id3('밤/노래', '가수')); expect(native.parts.slice(1).map(([value]) => value)).toEqual([5, 1, 0])
  })
  it('취소하면 음악 폴더에 넣지 않고 쓰던 조각을 지운다', async () => {
    Object.assign(native, { published: null, removed: [] })
    const controller = new AbortController(); controller.abort()
    await expect(save(controller.signal)).rejects.toThrow('aborted'); expect(native.published).toBeNull()
    const halfway = new AbortController()
    await expect(save(halfway.signal, () => halfway.abort())).rejects.toThrow('aborted')
    expect(native.published).toBeNull(); expect(native.removed).toEqual([{ id: 'a', name: expect.stringMatching(/\.mp3$/) }])
  })
  it('음악 폴더에 넣지 못하면 만든 파일을 지우고 실패를 알린다', async () => {
    Object.assign(native, { broken: true, removed: [], published: null })
    try { await expect(save()).rejects.toThrow('꽉 참') } finally { native.broken = false }
    expect(native.removed).toEqual([{ id: 'a', name: native.published!.name }])
  })
  it('태그는 PC와 같은 ID3v2.3 모양이다', () => {
    const tag = id3('가', null)
    expect([...tag]).toEqual([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 15, 0x54, 0x49, 0x54, 0x32, 0, 0, 0, 5, 0, 0, 1, 0xff, 0xfe, 0x00, 0xac])
  })
  it('파일 이름에 못 쓰는 글자를 바꾸고 빈 제목도 이름을 만든다', () => {
    expect(fileTitle(' a:b?. ')).toBe('a_b_ 녹음'); expect(fileTitle('..')).toBe('제목 없음 녹음')
  })
})

it('연습 파일의 자막에서 원어 가사 줄과 첫 글자를 부르는 시각을 뽑는다', () => {
  const subtitles = [
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 1,0:00:05.00,0:00:09.60,RUBY,,0,0,0,,{\\an8}{\\k100}{\\kf43}よ',
    'Dialogue: 1,0:00:05.00,0:00:09.60,JP,,0,0,0,,{\\an7\\pos(80,90)}{\\k100}{\\kf43}夜{\\kf43}明, {\\k27}{\\kf20}け',
    'Dialogue: 0,0:00:06.00,0:00:09.60,NEXT,,0,0,0,,{\\an7}窓',
    'Dialogue: 1,0:01:02.50,0:01:09.60,JP,,0,0,0,,{\\an7}{\\kf43}窓\r',
    'Dialogue: 1,0:00:05.00,0:00:09.60,TRANS,,0,0,0,,새벽'
  ].join('\n')
  expect(lyricLines(subtitles)).toEqual([{ start: 6, text: '夜明, け' }, { start: 62.5, text: '窓' }])
  expect(lyricLines(null)).toEqual([])
})
