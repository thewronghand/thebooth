import createStretch from 'signalsmith-stretch'
import stretchModuleUrl from 'signalsmith-stretch?url'
import { PracticeEngine, type PracticeOptions, type PracticeTuning } from '@/features/practice/engine/practiceEngine'
import recorderUrl from './practiceAudioRecorder.js?url'

const RATE = 44100
const SECONDS = 30
const WINDOW = 44
const WINDOWS = 700
const SETTLE = 900
const TAIL = 900
const BEAT = 0.25
type Voice = 'mr' | 'vocals' | 'guide'

createStretch.moduleUrl = stretchModuleUrl
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })

function tone(level: number): AudioBuffer {
  const buffer = new AudioBuffer({ length: RATE * SECONDS, numberOfChannels: 2, sampleRate: RATE })
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel)
    for (let index = 0; index < data.length; index += 1) data[index] = level * Math.sin(2 * Math.PI * 1000 * index / RATE)
  }
  return buffer
}

function beats(): AudioBuffer {
  const buffer = tone(0.3)
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel)
    for (let index = 0; index < data.length; index += 1) if (Math.floor(index / RATE / BEAT) % 2) data[index] = 0
  }
  return buffer
}

async function open(voice: Voice, options: PracticeOptions, tuning?: PracticeTuning, vocals?: AudioBuffer) {
  const context = new AudioContext({ sampleRate: RATE })
  await context.audioWorklet.addModule(recorderUrl)
  await context.resume()
  const recorder = new AudioWorkletNode(context, 'practice-audio-recorder', { channelCount: 2, channelCountMode: 'explicit' })
  recorder.connect(new GainNode(context, { gain: 0 })).connect(context.destination)
  const blocks: { frame: number; block: Float32Array }[] = []
  recorder.port.onmessage = ({ data }) => { blocks.push(data) }
  Object.defineProperty(context, 'destination', { value: recorder })
  const closeContext = context.close.bind(context)
  let closedFrame = Infinity
  Object.defineProperty(context, 'close', { value: async () => { closedFrame = Math.round(context.currentTime * RATE) } })
  const engine = await PracticeEngine.create(context, {
    mr: { buffer: tone(voice === 'mr' ? 0.3 : 0), gain: 1 },
    vocals: { buffer: vocals ?? tone(voice === 'mr' ? 0 : 0.3), gain: 1 },
    notes: voice === 'guide' ? [[0, SECONDS, 81]] : [],
    guideDb: 0
  }, options, tuning)

  async function levels(act: () => void): Promise<number[]> {
    await pause(SETTLE)
    const at = Math.round(context.currentTime * RATE)
    act()
    await pause(TAIL)
    const samples = new Float32Array(WINDOW * WINDOWS)
    const from = at - RATE / 10
    for (const { frame, block } of blocks) block.forEach((value, index) => { if (frame + index < closedFrame) samples[frame + index - from] = value })
    return Array.from({ length: WINDOWS }, (_, index) => Math.sqrt(samples.subarray(index * WINDOW, (index + 1) * WINDOW).reduce((sum, value) => sum + value * value, 0) / WINDOW))
  }
  return { engine, context, levels, close: async () => { await engine.close(); await closeContext() } }
}

async function single(voice: Voice, act: (engine: PracticeEngine) => void): Promise<number[]> {
  const { engine, levels, close } = await open(voice, { semitones: 0, vocals: false, guide: voice === 'guide' })
  await engine.play(2)
  const result = await levels(() => act(engine))
  await close()
  return result
}

async function rested(on: boolean) {
  const { engine, context, levels, close } = await open('vocals', { semitones: 0, vocals: !on, guide: false }, { restVocals: true }, beats())
  await engine.play(2)
  let position = 0
  const values = await levels(() => {
    position = engine.currentTime + context.outputLatency - 0.1
    engine.setVocals(on)
  })
  await close()
  return { values, beat: values.map((_, index) => Math.floor((position + (index + 0.5) * WINDOW / RATE) / BEAT) % 2 === 0) }
}

Object.assign(window, {
  measurePractice: async () => {
    const pausing = await single('mr', (engine) => { engine.pause() })
    const closing = await single('mr', (engine) => { void engine.close() })
    const leaving = await single('mr', (engine) => { engine.pause(); void engine.close() })
    const seeking = await single('mr', (engine) => engine.seek(12))
    const key = { mr: await single('mr', (engine) => engine.setSemitones(1)), guide: await single('guide', (engine) => engine.setSemitones(1)), rapid: await single('guide', (engine) => { for (const semitones of [1, 2, 3]) engine.setSemitones(semitones) }) }
    const guide = { off: await single('guide', (engine) => engine.setGuide(false)) }
    const toggling = await open('vocals', { semitones: 0, vocals: false, guide: false })
    await toggling.engine.play(2)
    const vocals: number[][] = []
    for (const on of [true, false, true, false]) vocals.push(await toggling.levels(() => toggling.engine.setVocals(on)))
    await toggling.close()
    const resting = { on: await rested(true), off: await rested(false) }
    return { resting, pausing, closing, leaving, seeking, key, guide, vocals }
  }
})
