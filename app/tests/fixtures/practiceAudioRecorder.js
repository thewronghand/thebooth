const BLOCK = 2048
const { AudioWorkletProcessor, registerProcessor } = globalThis

class Recorder extends AudioWorkletProcessor {
  constructor() {
    super()
    this.start()
  }
  start() {
    this.frame = globalThis.currentFrame
    this.block = new Float32Array(BLOCK)
    this.filled = 0
  }
  process([input]) {
    if (input.length) this.block.set(input[0], this.filled)
    this.filled += 128
    if (this.filled === BLOCK) {
      this.port.postMessage({ frame: this.frame, block: this.block })
      this.start()
      this.frame += 128
    }
    return true
  }
}
registerProcessor('practice-audio-recorder', Recorder)
