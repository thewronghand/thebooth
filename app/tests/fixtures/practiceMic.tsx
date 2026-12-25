import { createRef } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { ko, LocaleProvider } from '@thewrong/ui'
import '@thewrong/ui/styles.css'
import '@/styles.css'
import { MIC_KEY } from '@/features/practice/mic/micMemory'
import { PracticeScreen } from '@/features/practice/PracticeScreen'
import { RECORDED_CHANNELS } from '@/features/practice/mic/messages'
import { RECORDED_RATE, type Take } from '@/features/practice/recording/songRecorder'
import { SongScore, type SungFrame } from '@/features/practice/scoring/score'
import type { Api, Song } from '@/lib/api'
import { hzOf, voice } from '../voice'

const RATE = 44100
const SECONDS = 6
const LOOP_DELAY = 0.12
const MELODY: [number, number, number][] = [[0.5, 1.1, 60], [1.1, 1.6, 64], [1.6, 2.2, 67], [2.6, 3.4, 65], [3.4, 3.9, 62], [4.2, 5.4, 60]]
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
const until = async (test: () => boolean) => { for (let turn = 0; turn < 1000; turn += 1) { if (test()) return; await pause(20) } throw new Error(`기다리는 중: ${String(test)}`) }

let jitter: readonly number[] = [0]
let asked = 0
let loop: { input: GainNode; stream: MediaStream } | null = null
let opened: MediaStreamTrack[] = []
const NativeContext = window.AudioContext
class LoopContext extends NativeContext {
  private readonly room: GainNode
  constructor(options?: AudioContextOptions) {
    super(options)
    this.room = new GainNode(this)
    const ear = new MediaStreamAudioDestinationNode(this, { channelCount: 1 })
    this.room.connect(new DelayNode(this, { delayTime: LOOP_DELAY })).connect(ear)
    this.room.connect(new GainNode(this, { gain: 0 })).connect(super.destination)
    loop = { input: this.room, stream: ear.stream }
  }
  get outputLatency(): number { return super.outputLatency + jitter[(asked += 1) % jitter.length] }
  get destination(): AudioDestinationNode { return this.room as unknown as AudioDestinationNode }
}
let refusal: string | null = null
let constraints: MediaStreamConstraints | undefined
async function loopCapture(asked?: MediaStreamConstraints): Promise<MediaStream> {
  constraints = asked
  if (refusal) throw new DOMException('', refusal)
  const track = loop!.stream.getAudioTracks()[0].clone()
  Object.defineProperty(track, 'getSettings', { value: () => ({ deviceId: 'loop', latency: 0.01 }) })
  opened.push(track)
  return new MediaStream([track])
}

function wav(samples: Float32Array): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const text = (at: number, value: string) => [...value].forEach((letter, index) => view.setUint8(at + index, letter.charCodeAt(0)))
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, samples.length * 2, true)
  samples.forEach((value, index) => view.setInt16(44 + index * 2, Math.max(-1, Math.min(1, value)) * 32767, true))
  return view.buffer as ArrayBuffer
}
function sung(shift: number | null): Float32Array {
  const samples = new Float32Array(SECONDS * RATE)
  if (shift !== null) for (const [start, end, midi] of MELODY) samples.set(voice(hzOf(midi + shift), end - start, RATE, 0.15), Math.round(start * RATE))
  return samples
}

const song = { id: 'song', title: '시험 곡', artist: '시험', status: { separation: 'ready', notes: 'ready', alignment: 'none' }, note_count: MELODY.length, export_defaults: null, job: null } as unknown as Song
const lyrics = <div className="flex aspect-video h-full max-w-full flex-col items-center justify-center gap-3 bg-brand-900 text-center font-bold"><span className="text-3xl">지금 부르는 가사 한 줄</span><span className="text-xl text-brand-300">다음에 부를 가사 한 줄</span></div>
const files = new Map<string, Uint8Array[]>()
const discarded: string[] = []
const analyzed: { recording: string; takes: Take[] }[] = []
Object.assign(window, { thebooth: {
  platform: 'darwin',
  startRecording: async () => { const id = `recording-${files.size}`; files.set(id, []); return id },
  appendRecording: async (id: string, part: Uint8Array) => { files.get(id)!.push(part) },
  discardRecording: async (id: string) => { discarded.push(id) }
} })
const root = createRoot(document.getElementById('root')!)
let visit = 0
export function open(shift: number | null, notes = MELODY): void {
  const api = { mixerTrack: async (_id: string, track: string) => ({ data: wav(sung(track === 'vocals' ? shift : null)), gain: 1 }), getNotes: async () => ({ notes }), analyzeRecording: async (_id: string, recording: string, { takes }: { takes: Take[] }) => { analyzed.push({ recording, takes }); throw new Error('엔진이 바쁩니다.') } } as unknown as Api
  const item = { ...song, id: `song-${visit += 1}`, note_count: notes.length }
  flushSync(() => root.render(<LocaleProvider messages={ko}><PracticeScreen key={visit} api={api} song={item} keysEnabled modeSwitch={null} rootRef={createRef()} pauseRef={{ current: null }} onBack={() => {}} renderMonitor={() => lyrics} /></LocaleProvider>))
}
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.getAttribute('aria-label') === label || item.textContent === label)
export async function click(label: string): Promise<void> { await until(() => button(label)?.disabled === false).catch(() => { throw new Error(`누를 수 없음: ${label}`) }); button(label)!.click(); await pause(50) }
const shown = (selector: string) => document.querySelector(selector)?.textContent ?? null
const score = () => shown('[aria-label="실시간 점수"]')

let frames: SungFrame[] = []
const sing = SongScore.prototype.sing
SongScore.prototype.sing = function (frame) { frames.push(frame); sing.call(this, frame) }

async function perform(shift: number | null): Promise<{ score: string | null; frames: SungFrame[] }> {
  open(shift)
  await click('원곡 보컬'); await click('마이크'); await until(() => score() !== null)
  frames = []
  await click('재생')
  let last = score()
  await until(() => { last = score() ?? last; return button('다시 계산') !== undefined })
  return { score: last, frames }
}
const nameOf = (item: Element | null) => item?.getAttribute('aria-label') ?? item?.textContent ?? null
const focused = () => nameOf(document.activeElement)
const dialogButton = () => document.querySelector<HTMLButtonElement>('[role="dialog"] button.size-11')
const litSegments = () => document.querySelectorAll('[role="dialog"] [role="meter"] > [data-lit]').length
async function heardPeak(enough: number, longestMs: number): Promise<number> {
  const meter = new AnalyserNode(loop!.input.context, { fftSize: 32768 })
  loop!.input.connect(meter)
  const samples = new Float32Array(meter.fftSize)
  let peak = 0
  for (const until = performance.now() + longestMs; peak <= enough && performance.now() < until;) {
    await pause(50)
    meter.getFloatTimeDomainData(samples)
    peak = Math.max(...samples.map(Math.abs))
  }
  loop!.input.disconnect(meter)
  return peak
}
async function tryMic() {
  localStorage.removeItem(MIC_KEY)
  opened = []
  open(null, [])
  await click('마이크 설정'); await pause(400)
  await click('마이크 테스트')
  await until(() => opened.length === 1); await pause(500)
  const quiet = litSegments()
  const { context } = loop!.input
  const mouth = new OscillatorNode(context, { frequency: 220 })
  const loud = new GainNode(context, { gain: 0.1 })
  mouth.connect(loud).connect(loop!.input); mouth.start()
  await pause(900)
  const speaking = litSegments()
  mouth.stop(); loud.disconnect(); await pause(300)
  dialogButton()!.focus()
  await click('멈추고 듣기')
  const replay = { label: nameOf(dialogButton()), focus: focused(), peak: await heardPeak(0.4, 3000), bar: litSegments() }
  await until(() => button('마이크 테스트') !== undefined)
  const ended = { track: opened[0].readyState, alert: shown('[role="alert"]') }
  await click('마이크 테스트'); await until(() => opened.length === 2); await pause(200)
  await click('닫기'); await pause(100)
  const closed = opened[1].readyState
  await click('마이크 설정'); await pause(400)
  await click('마이크 테스트'); await until(() => opened.length === 3); await pause(200)
  Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); await pause(100)
  Reflect.deleteProperty(document, 'hidden')
  const hidden = { track: opened[2].readyState, label: nameOf(dialogButton()) }
  refuse('NotAllowedError')
  await click('마이크 테스트'); await until(() => shown('[role="alert"]') !== null)
  const denied = shown('[role="dialog"] [role="alert"]')
  refuse(null)
  return { quiet, speaking, replay, ended, closed, hidden, denied }
}
async function calibrate() {
  open(null)
  await click('마이크 설정'); await pause(400)
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })); await pause(300)
  const playing = button('일시 정지') !== undefined
  await click('시간차 맞추기')
  const focus = [focused()]
  const beeps = new Set<number>()
  const lit = () => { beeps.add(document.querySelectorAll('[role="dialog"] .h-2.bg-brand-600').length) }
  await click('시작'); focus.push(focused()); lit()
  const watching = new MutationObserver(lit)
  watching.observe(document.querySelector('[role="dialog"]')!, { subtree: true, attributes: true })
  await until(() => document.querySelector('[role="dialog"] [role="status"]')?.textContent?.includes('ms') === true || document.querySelector('[role="dialog"] [role="alert"]') !== null)
  const result = shown('[role="dialog"] [role="alert"]') ?? shown('[role="dialog"] [role="status"]')
  focus.push(focused()); watching.disconnect()
  await click('확인'); focus.push(focused())
  await until(() => shown('[role="dialog"] .tabular-nums') !== null)
  const badge = shown('[role="dialog"] .tabular-nums')
  await click('닫기'); await pause(400)
  await click('마이크 설정'); await until(() => shown('[role="dialog"] .tabular-nums') !== null)
  const reopened = shown('[role="dialog"] .tabular-nums')
  await click('닫기')
  return { result, focus, playing, beeps: [...beeps], badge, reopened }
}
export function refuse(name: string | null): void { refusal = name }
window.AudioContext = LoopContext
// 외부 제약: macOS에서는 Chromium 가짜 장치 옵션을 켜도 Electron의 getUserMedia가 실제 입력을 열어 시스템 권한 창을 띄운다.
Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: loopCapture })
Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', { value: async () => [{ kind: 'audioinput', deviceId: 'default', groupId: 'a', label: 'Default' }, { kind: 'audioinput', deviceId: 'loop', groupId: 'a', label: '시험 마이크' }] })

function sungOnsets({ recording, takes }: { recording: string; takes: Take[] }): { onsets: number[]; heard: number } {
  const pcm = new Int16Array(new Uint8Array(files.get(recording)!.flatMap((part) => [...part])).buffer)
  const placed = new Float32Array(SECONDS * RECORDED_RATE)
  let heard = 0
  for (const { frame, frames, position } of takes) for (let index = 0; index < frames; index += 1) {
    const at = Math.round(position * RECORDED_RATE) + index
    if (at < placed.length) placed[at] = pcm[(frame + index) * RECORDED_CHANNELS] / 32767
    heard = Math.max(heard, Math.abs(pcm[(frame + index) * RECORDED_CHANNELS + 1]))
  }
  const onsets = MELODY.filter(([start]) => MELODY.every(([, end]) => Math.abs(end - start) > 0.05)).map(([start]) => {
    const from = Math.round((start - 0.1) * RECORDED_RATE)
    return (placed.subarray(from, from + RECORDED_RATE * 0.4).findIndex((value) => Math.abs(value) > 0.02) / RECORDED_RATE - 0.1) * 1000
  })
  return { onsets, heard }
}
async function restarting() {
  open(0)
  await click('원곡 보컬'); await click('마이크'); await until(() => score() !== null); await click('재생'); await until(() => Number(score()) > 0)
  await click('처음부터')
  return score()
}
async function recording() {
  analyzed.length = 0
  jitter = [0, 0.0025, 0.008, 0.005]
  open(0)
  await until(() => button('재생')?.disabled === false)
  const locked = document.querySelector('[role="button"][aria-label="끝내기"][aria-disabled="true"]') !== null
  await click('원곡 보컬'); await click('마이크'); await until(() => score() !== null)
  await click('재생'); await pause(2300); await click('일시 정지'); await pause(60); await click('재생'); await pause(700); await click('키 높이기')
  await until(() => analyzed.length === 1)
  jitter = [0]
  await until(() => button('다시 계산') !== undefined)
  const failed = { alert: shown('[role="alert"]'), kept: !discarded.includes(analyzed[0].recording) }
  await click('다시 계산'); await until(() => analyzed.length === 2)
  await until(() => button('다시 계산') !== undefined)
  await click('버리기'); await pause(300)
  const asked = shown('[role="dialog"] p')
  ;[...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((item) => item.textContent === '버리기')!.click()
  await until(() => discarded.includes(analyzed[0].recording))
  const [first, again] = analyzed
  return { locked, failed, asked, retried: again.recording === first.recording, dropped: discarded.at(-1) === first.recording, keys: [...new Set(first.takes.map(({ semitones }) => semitones))], takes: first.takes.length, track: opened.at(-1)!.readyState, ...sungOnsets(first) }
}

async function toEnd() {
  for (let turn = 0; turn < 2; turn += 1) for (const type of ['keydown', 'keyup']) { document.body.dispatchEvent(new KeyboardEvent(type, { key: 'ArrowRight', bubbles: true, cancelable: true })); await pause(50) }
}
async function replayingAtEnd() {
  open(0)
  await click('원곡 보컬'); await click('마이크'); await until(() => score() !== null)
  await click('재생'); await pause(1500); await click('일시 정지'); await pause(300)
  const before = { analyzed: analyzed.length, discarded: discarded.length }
  await toEnd()
  const position = shown('[aria-label="연습 조작"] span')
  await click('재생')
  await until(() => button('다시 계산') !== undefined || button('일시 정지') !== undefined)
  const atEnd = { position, result: analyzed.length - before.analyzed, lost: discarded.length - before.discarded }
  open(0)
  await click('원곡 보컬'); await click('마이크'); await until(() => score() !== null)
  await click('재생'); await pause(1500); await toEnd(); await pause(300)
  return { ...atEnd, stopped: button('재생') !== undefined && button('다시 계산') === undefined }
}

async function losing() {
  opened = []
  open(null)
  await click('마이크'); await until(() => score() !== null); await click('재생'); await until(() => button('일시 정지') !== undefined)
  opened[0].dispatchEvent(new Event('ended'))
  await pause(300)
  const lost = { track: opened[0].readyState, alert: shown('[role="alert"]'), playing: button('일시 정지') !== undefined, score: score() !== null }
  refuse('NotAllowedError')
  await click('마이크')
  const denied = { alert: shown('[role="alert"]'), playing: button('일시 정지') !== undefined, pressed: button('마이크')!.getAttribute('aria-pressed') }
  refuse(null)
  return { lost, denied }
}

async function leaving() {
  opened = []
  open(0)
  await click('마이크'); await until(() => score() !== null)
  const on = opened.map((track) => track.readyState)
  await click('마이크')
  const off = opened.map((track) => track.readyState)
  await click('마이크'); await until(() => score() !== null)
  open(0); await pause(100)
  return { on, off, left: opened.map((track) => track.readyState) }
}

Object.assign(window, {
  tryMic,
  fixture: { open, click, refuse, pause },
  measureMic: async () => {
    localStorage.removeItem(MIC_KEY)
    const untuned = await perform(0)
    const calibrated = await calibrate()
    const right = await perform(0)
    const restarted = await restarting()
    const octave = await perform(-12)
    const wrong = await perform(3)
    const silent = await perform(null)
    return { constraints, untuned, calibrated, right, restarted, octave, wrong, silent, melody: MELODY, recording: await recording(), atEnd: await replayingAtEnd(), leaving: await leaving(), losing: await losing() }
  }
})
