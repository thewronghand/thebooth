import { beforeEach, expect, it, vi } from 'vitest'
import { RecordingDesk } from '@/features/practice/recording/recordingStore'

const api = { start: vi.fn(async () => 'one'), append: vi.fn(async () => {}), discard: vi.fn(async () => {}) }
let desk: RecordingDesk
const sound = () => ({ at: 0, pcm: new Int16Array(8192 * 3) })
const sing = (song = 'song') => desk.recorderFor(song, () => {}).add(sound(), 0, (from, until) => [{ from, until, position: 0, semitones: 0, vocals: false }])
beforeEach(() => { vi.clearAllMocks(); api.append.mockImplementation(async () => {}); desk = new RecordingDesk(api) })

it('부르는 동안과 끝낸 뒤 내보낼 때까지 저장하지 않은 녹음으로 본다', async () => {
  expect(desk.unsaved('song')).toBe(false)
  sing(); expect(desk.unsaved('song')).toBe(true); expect(desk.unsaved('other')).toBe(false)
  const heard = vi.fn(); desk.subscribe(heard)
  await desk.keep('song')
  expect(heard).toHaveBeenCalled(); expect(desk.keptFor('song')).toMatchObject({ id: 'one', exported: null }); expect(desk.unsaved('song')).toBe(true)
  desk.exported('one', '/a.mp3'); expect(desk.unsaved('song')).toBe(false); expect(desk.keptFor('song')?.exported).toBe('/a.mp3')
})
it('버리면 임시 파일을 지우고, 다른 곡 것은 건드리지 않는다', async () => {
  sing(); await desk.keep('song')
  desk.discard('other'); expect(api.discard).not.toHaveBeenCalled()
  desk.discard('song'); expect(api.discard).toHaveBeenCalledWith('one'); expect(desk.keptFor('song')).toBeNull()
})
it('새로 부르면 앞 녹음을 지운다', async () => {
  sing(); await desk.keep('song')
  sing(); expect(api.discard).toHaveBeenCalledWith('one'); expect(desk.keptFor('song')).toBeNull()
})
it('쓰지 못한 녹음은 남기지 않고 실패를 알린다', async () => {
  api.append.mockRejectedValue(new Error('공간 부족'))
  sing()
  await expect(desk.keep('song')).rejects.toThrow('공간 부족')
  expect(desk.keptFor('song')).toBeNull(); await vi.waitFor(() => expect(api.discard).toHaveBeenCalledWith('one'))
})
it('버린 뒤 화면이 내려가도 다시 남기지 않는다', async () => {
  sing(); desk.discard('song'); await desk.keep('song')
  expect(desk.keptFor('song')).toBeNull()
})
