import { useRef } from 'react'
import { useUnmount } from '@/hooks/useUnmount'

const SECONDS = 0.25
const FADE = 0.02
const LEVEL = 0.2

export function usePitchSound(semitones: number, silent: boolean): (midi: number) => void {
  const context = useRef<AudioContext | null>(null)
  const tone = useRef<OscillatorNode | null>(null)
  useUnmount(() => { void context.current?.close(); context.current = null; tone.current = null })
  return (midi) => {
    if (silent) return
    const audio = context.current ??= new AudioContext()
    if (audio.state === 'suspended') void audio.resume()
    tone.current?.stop()
    const oscillator = audio.createOscillator(); const gain = audio.createGain()
    const at = audio.currentTime
    oscillator.type = 'triangle'
    oscillator.frequency.value = 440 * 2 ** ((midi + semitones - 69) / 12)
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(LEVEL, at + FADE)
    gain.gain.setValueAtTime(LEVEL, at + SECONDS - FADE)
    gain.gain.linearRampToValueAtTime(0, at + SECONDS)
    oscillator.connect(gain).connect(audio.destination)
    oscillator.start(at); oscillator.stop(at + SECONDS)
    tone.current = oscillator
  }
}
