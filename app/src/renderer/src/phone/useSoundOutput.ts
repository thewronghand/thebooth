import { useCallback, useState } from 'react'
import { MissedOutput } from './recording/missedOutput'
import { phoneMics } from './recording/phoneMics'
import { readSync, writeSync } from './syncMemory'

class SoundOutput {
  private name = ''
  readonly missed = new MissedOutput()
  readonly mics = phoneMics(() => this.name, (outputLatency) => this.missed.extra(outputLatency))

  switchTo(name: string, onSwitch: () => void): void {
    if (name !== this.name) onSwitch()
    this.name = name
    this.missed.follow(name)
  }
}

export function useSoundOutput() {
  const [output, setOutput] = useState('')
  const [sound] = useState(() => new SoundOutput())
  const [delay, setDelay] = useState(() => readSync(''))
  const follow = useCallback((name: string, onSwitch: () => void): void => {
    sound.switchTo(name, onSwitch)
    setOutput(name); setDelay(readSync(name))
  }, [sound])

  function changeDelay(value: number): void {
    setDelay(value)
    writeSync(output, value)
  }
  return { output, missed: sound.missed, mics: sound.mics, delay, changeDelay, follow }
}
