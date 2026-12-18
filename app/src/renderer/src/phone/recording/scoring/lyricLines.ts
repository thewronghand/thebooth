import type { Line } from '@/features/practice/recording/finalScore'

const DIALOGUE = /^Dialogue:\s*(.*)$/
const TEXT_FIELD = 9
const START_FIELD = 1
const STYLE_FIELD = 3
const LYRIC_STYLE = 'JP'
const KARAOKE = /\\k(f?)(\d+)/g
const TIME = /^(\d+):(\d{2}):(\d{2}\.\d{2})$/

function secondsOf(value: string): number | null {
  const [, hours, minutes, seconds] = TIME.exec(value.trim()) ?? []
  return seconds === undefined ? null : Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)
}

function leadOf(text: string): number {
  let lead = 0
  for (const [, filled, length] of text.matchAll(KARAOKE)) {
    if (filled) break
    lead += Number(length) / 100
  }
  return lead
}

export function lyricLines(subtitles: string | null): Line[] {
  return (subtitles ?? '').split('\n').flatMap((row) => {
    const fields = DIALOGUE.exec(row.trimEnd())?.[1].split(',')
    if (!fields || fields[STYLE_FIELD] !== LYRIC_STYLE) return []
    const shown = secondsOf(fields[START_FIELD])
    const content = fields.slice(TEXT_FIELD).join(',')
    const text = content.replace(/\{[^}]*\}/g, '').trim()
    return shown === null || !text ? [] : [{ start: shown + leadOf(content), text }]
  })
}
