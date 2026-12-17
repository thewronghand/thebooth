import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PRACTICE_FILE_MESSAGES } from '@/features/practice/file/practiceFile'
import phoneFonts from '../../src/thebooth/phone_fonts.json'

const disk = vi.hoisted(() => new Map<string, Uint8Array<ArrayBuffer>>())
const bundle = vi.hoisted(() => ({ fonts: [] as object[] }))
const songs = vi.hoisted(() => ({ save: vi.fn<(request: object) => Promise<{ replaced: boolean }>>(async () => ({ replaced: false })), discard: vi.fn<(request: object) => Promise<void>>(async () => {}), list: vi.fn() }))
vi.mock('@/phone/native', () => ({ songs, readFile: async (path: string) => disk.get(path) ?? Promise.reject(new Error('없음')) }))
vi.mock('@/phone/bundled', () => ({ bundledFonts: async () => bundle.fonts }))
import { addedMessage, listSongs, registerAll } from '@/phone/library'

const good = new Uint8Array(readFileSync(resolve('tests/fixtures/practice.boothplay')))
const received = (name: string) => ({ name, token: `${name}-토큰`, path: name })

beforeEach(() => {
  vi.clearAllMocks(); disk.clear(); bundle.fonts = phoneFonts.fonts
  songs.save.mockImplementation(async () => ({ replaced: false }))
  disk.set('좋은 곡', good); disk.set('덜 받은 곡', good.slice(0, good.length / 2)); disk.set('메모', new TextEncoder().encode('메모'))
})

describe('폰에 곡 등록', () => {
  it('검사를 통과한 파일만 저장하고, 실패한 파일은 이유를 알리고 지우며 나머지는 계속한다', async () => {
    const progress: number[] = []
    const { added, failures } = await registerAll([received('덜 받은 곡'), { name: '복사 실패' }, { name: '그림', problem: 'other' }, { name: '영화', problem: 'large' }, received('메모'), received('좋은 곡')], (done) => progress.push(done))
    expect(added).toEqual([{ title: '종이배 놀이', replaced: false }])
    expect(failures).toEqual([
      { name: '덜 받은 곡', reason: PRACTICE_FILE_MESSAGES.incomplete },
      { name: '복사 실패', reason: expect.stringContaining('저장 공간') },
      { name: '그림', reason: PRACTICE_FILE_MESSAGES.other },
      { name: '영화', reason: expect.stringContaining('너무 큽니다') },
      { name: '메모', reason: PRACTICE_FILE_MESSAGES.other }
    ])
    expect(songs.discard.mock.calls).toEqual([[{ token: '덜 받은 곡-토큰' }], [{ token: '메모-토큰' }]])
    expect(songs.save.mock.calls).toEqual([[{ token: '좋은 곡-토큰', song: { id: '0123456789abcdef'.repeat(2), title: '종이배 놀이', artist: 'Sample Band', duration: 10 } }]])
    expect(progress).toEqual([0, 1, 2, 3, 4, 5])
  })

  it('앱에 없는 글꼴이 필요한 파일은 앱 업데이트를 안내한다', async () => {
    bundle.fonts = phoneFonts.fonts.map((font) => font.key === 'jp' ? { ...font, sha256: '0'.repeat(64) } : font)
    expect(await registerAll([received('좋은 곡')], () => {})).toEqual({ added: [], failures: [{ name: '좋은 곡', reason: PRACTICE_FILE_MESSAGES.newer }] })
    expect(songs.save).not.toHaveBeenCalled()
  })

  it('저장하지 못하면 복사본을 지운다', async () => {
    songs.save.mockRejectedValue(new Error('ENOSPC'))
    expect(await registerAll([received('좋은 곡')], () => {})).toEqual({ added: [], failures: [{ name: '좋은 곡', reason: expect.stringContaining('저장 공간') }] })
    expect(songs.discard).toHaveBeenCalledOnce()
  })

  it('목록은 제목순이다', async () => {
    songs.list.mockResolvedValue({ songs: [{ id: 'b', title: '하늘' }, { id: 'a', title: '가을' }] })
    expect((await listSongs()).map((song) => song.title)).toEqual(['가을', '하늘'])
  })

  it('새 곡과 이미 있던 곡을 나눠 알린다', async () => {
    songs.save.mockResolvedValue({ replaced: true })
    const { added } = await registerAll([received('좋은 곡')], () => {})
    expect(addedMessage(added)).toBe('「종이배 놀이」 교체 완료\n이미 있던 곡을 새 파일로 바꿨습니다.')
    const fresh = { title: '가을', replaced: false }
    expect(addedMessage([fresh])).toBe('「가을」 등록 완료')
    expect(addedMessage([fresh, fresh])).toBe('2곡 등록 완료')
    expect(addedMessage([fresh, ...added, fresh])).toBe('3곡 등록 완료\n1곡은 이미 있어 새 파일로 바꿨습니다.')
  })
})
