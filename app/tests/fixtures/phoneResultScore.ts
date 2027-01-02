import { VOCALS_HEARD } from '@/features/practice/recording/finalScore'
import type { SongResult } from '@/phone/recording/songResult'

const score = { value: 82, pitch: 0.8, rhythm: 0.9, heard: 20 }
const sections = Array.from({ length: 6 }, (_, index) => ({ start: index * 15, end: index * 15 + 15, text: '종이배를 접어 띄우네', score, leaning: null }))
const refused = new URLSearchParams(location.search).has('refused')
const result = {
  final: refused ? { refusal: VOCALS_HEARD } : { score, share: 0.9, sections, vocalsSkipped: false }, start: 0, duration: 725,
  mix: { backing: new Float32Array(2), voice: new Float32Array(1), gains: { backing: 1, voice: 1 } }
} as unknown as SongResult

export const useSongResult = () => ({ state: 'ready', result })
