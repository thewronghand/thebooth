import { createEncoder } from 'wasm-media-encoders/esnext'
import wasmUrl from 'wasm-media-encoders/wasm/mp3?url'
import { RECORDED_RATE } from '@/features/practice/recording/songRecorder'

const BITRATE = 256

const opened = createEncoder('audio/mpeg', wasmUrl).then((encoder) => {
  encoder.configure({ sampleRate: RECORDED_RATE, channels: 2, bitrate: BITRATE })
  return encoder
})

onmessage = ({ data }: MessageEvent<[Float32Array, Float32Array] | null>) => {
  opened.then((encoder) => {
    const encoded = (data ? encoder.encode(data) : encoder.finalize()).slice()
    postMessage(encoded, { transfer: [encoded.buffer] })
  }).catch(reportError)
}
